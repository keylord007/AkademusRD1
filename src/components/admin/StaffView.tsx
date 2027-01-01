import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { Plus, Trash2, Edit2, KeyRound, X, Search, BookOpen, Layers } from 'lucide-react';
import {
  db,
  createSafeId,
  handleFirestoreError,
  OperationType,
  schoolDocRef,
  schoolPath,
} from '../../lib/firebase';
import { resolveSubjectsForSection, resolveTitleMeta } from '../../lib/curriculum';
import { getOfficialCurriculumByCode } from '../../lib/curriculumCatalog';
import {
  FIELD_LIMITS,
  Grade,
  ROLE_LABELS,
  SchoolMemberRole,
  Section,
  StaffAccessEntry,
  StaffMember,
  StaffRole,
  StaffStatus,
  StaffTeachingAssignment,
  Subject,
  SubjectKind,
  isTechnicalSubject,
  normalizeEmail,
  toSubjectAccessKey,
} from '../../types';

const MAX_ASSIGNMENTS = 80;

interface StaffViewProps {
  schoolId: string;
  schoolName: string;
  uid: string;
  isAdmin: boolean;
  staff: StaffMember[];
  staffAccessList: StaffAccessEntry[];
  grades: Grade[];
  sections: Section[];
  subjects: Subject[];
  onNotify: (msg: string) => void;
}

interface TitleSectionEntry {
  section: Section;
  gradeName: string;
  gradeOrder: number;
  titleCode: string;
  familia: string;
  academic: Subject[];
  technical: Subject[];
}

interface TitleOptionGroup {
  code: string;
  label: string;
  familia: string;
  sections: TitleSectionEntry[];
}

function shortGradePrefix(gradeName: string): string {
  return gradeName.trim().split(/\s+/)[0] || gradeName.trim();
}

function stripGradePrefix(sectionName: string, gradeName: string): string {
  const shortG = shortGradePrefix(gradeName);
  const escaped = shortG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return sectionName
    .replace(new RegExp(`^${escaped}\\s+[A-H]\\s*[-·–—]\\s*`, 'i'), '')
    .replace(new RegExp(`^${escaped}\\s*[-·–—]\\s*`, 'i'), '')
    .trim();
}

function assignmentKey(sectionId: string, subjectId: string): string {
  return `${sectionId}::${subjectId}`;
}

function buildAssignedSubjectKeys(list?: StaffTeachingAssignment[]): string[] {
  if (!Array.isArray(list) || list.length === 0) return [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const a of list) {
    if (!a.sectionId || !a.subjectId) continue;
    const key = toSubjectAccessKey(a.sectionId, a.subjectId);
    if (!seen.has(key) && keys.length < MAX_ASSIGNMENTS) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

export const StaffView: React.FC<StaffViewProps> = ({
  schoolId,
  schoolName,
  uid,
  isAdmin,
  staff,
  staffAccessList,
  grades,
  sections,
  subjects,
  onNotify,
}) => {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [saving, setSaving] = useState(false);

  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<StaffRole>('docente');
  const [assignments, setAssignments] = useState<StaffTeachingAssignment[]>([]);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [status, setStatus] = useState<StaffStatus>('Activo');
  const [clearingLegacy, setClearingLegacy] = useState(false);

  // Picker state inside modal
  const [selectedTitleCode, setSelectedTitleCode] = useState('');
  const [selectedSectionId, setSelectedSectionId] = useState('ALL');
  const [subjectSearch, setSubjectSearch] = useState('');

  // Access control by UID
  const [accessUid, setAccessUid] = useState('');
  const [accessEmail, setAccessEmail] = useState('');
  const [accessRole, setAccessRole] = useState<SchoolMemberRole>('docente');
  const [accessLinkedStaffId, setAccessLinkedStaffId] = useState('');

  const staffMap = useMemo(
    () => Object.fromEntries(staff.map((s) => [s.id, s])),
    [staff]
  );

  const gradeMap = useMemo(
    () => Object.fromEntries(grades.map((g) => [g.id, g])),
    [grades]
  );

  const sectionMap = useMemo(
    () => Object.fromEntries(sections.map((s) => [s.id, s])),
    [sections]
  );

  const subjectMap = useMemo(
    () => Object.fromEntries(subjects.map((s) => [s.id, s])),
    [subjects]
  );

  // Build live title groups from current Firestore sections + subjects + grades
  const titleGroups = useMemo<TitleOptionGroup[]>(() => {
    const map = new Map<string, TitleOptionGroup>();

    const entries: TitleSectionEntry[] = sections
      .map((section) => {
        const grade = gradeMap[section.gradeId];
        const gradeName = grade?.name || 'Sin grado';
        const gradeOrder = grade?.order ?? 999;
        const meta = resolveTitleMeta(section, gradeName);
        const resolved = resolveSubjectsForSection(section, section.gradeId, subjects);
        return {
          section,
          gradeName,
          gradeOrder,
          titleCode: meta.code || section.id,
          familia: meta.familia,
          academic: resolved.academic,
          technical: resolved.technical,
        };
      })
      .sort((a, b) => a.gradeOrder - b.gradeOrder || a.section.name.localeCompare(b.section.name));

    entries.forEach((entry) => {
      const existing = map.get(entry.titleCode);
      if (existing) {
        existing.sections.push(entry);
      } else {
        const catalogDef = getOfficialCurriculumByCode(entry.titleCode);
        const cleanLabel =
          catalogDef?.shortName ||
          stripGradePrefix(entry.section.name, entry.gradeName) ||
          entry.section.name;
        map.set(entry.titleCode, {
          code: entry.titleCode,
          label: cleanLabel,
          familia: entry.familia,
          sections: [entry],
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [sections, gradeMap, subjects]);

  const titleGroupMap = useMemo(
    () => Object.fromEntries(titleGroups.map((g) => [g.code, g])),
    [titleGroups]
  );

  const effectiveTitleCode = useMemo(() => {
    if (selectedTitleCode && titleGroupMap[selectedTitleCode]) return selectedTitleCode;
    return titleGroups[0]?.code || '';
  }, [selectedTitleCode, titleGroupMap, titleGroups]);

  const activeTitleGroup = effectiveTitleCode ? titleGroupMap[effectiveTitleCode] || null : null;

  const effectiveSectionId = useMemo(() => {
    if (!activeTitleGroup) return 'ALL';
    if (selectedSectionId === 'ALL') return 'ALL';
    if (activeTitleGroup.sections.some((s) => s.section.id === selectedSectionId)) {
      return selectedSectionId;
    }
    return 'ALL';
  }, [activeTitleGroup, selectedSectionId]);

  const visiblePickerSections = useMemo(() => {
    if (!activeTitleGroup) return [];
    if (effectiveSectionId === 'ALL') return activeTitleGroup.sections;
    return activeTitleGroup.sections.filter((s) => s.section.id === effectiveSectionId);
  }, [activeTitleGroup, effectiveSectionId]);

  const filteredPickerItems = useMemo(() => {
    const term = subjectSearch.trim().toLowerCase();
    const technical: { entry: TitleSectionEntry; subject: Subject }[] = [];
    const academic: { entry: TitleSectionEntry; subject: Subject }[] = [];

    visiblePickerSections.forEach((entry) => {
      entry.technical.forEach((sub) => {
        if (
          !term ||
          sub.name.toLowerCase().includes(term) ||
          sub.code.toLowerCase().includes(term) ||
          entry.gradeName.toLowerCase().includes(term)
        ) {
          technical.push({ entry, subject: sub });
        }
      });
      entry.academic.forEach((sub) => {
        if (
          !term ||
          sub.name.toLowerCase().includes(term) ||
          sub.code.toLowerCase().includes(term) ||
          entry.gradeName.toLowerCase().includes(term)
        ) {
          academic.push({ entry, subject: sub });
        }
      });
    });

    return { technical, academic };
  }, [visiblePickerSections, subjectSearch]);

  const assignmentKeySet = useMemo(
    () => new Set(assignments.map((a) => assignmentKey(a.sectionId, a.subjectId))),
    [assignments]
  );

  const assignmentCountByTitle = useMemo(() => {
    const counts: Record<string, number> = {};
    assignments.forEach((a) => {
      const sec = sectionMap[a.sectionId];
      const liveCode = sec ? resolveTitleMeta(sec, gradeMap[sec.gradeId]?.name || '').code : a.titleCode;
      counts[liveCode] = (counts[liveCode] || 0) + 1;
    });
    return counts;
  }, [assignments, sectionMap, gradeMap]);

  const groupedModalAssignments = useMemo(() => {
    const map = new Map<
      string,
      {
        titleCode: string;
        titleLabel: string;
        items: {
          assignment: StaffTeachingAssignment;
          subjectName: string;
          subjectCode: string;
          gradeLabel: string;
          kind: SubjectKind;
          isOrphaned: boolean;
        }[];
      }
    >();

    assignments.forEach((a) => {
      const sec = sectionMap[a.sectionId];
      const sub = subjectMap[a.subjectId];
      const gradeName = sec ? gradeMap[sec.gradeId]?.name || '' : '';
      const liveTitleCode = sec ? resolveTitleMeta(sec, gradeName).code : a.titleCode;
      const titleLabel = titleGroupMap[liveTitleCode]?.label || liveTitleCode;

      const resolved = sec ? resolveSubjectsForSection(sec, sec.gradeId, subjects) : null;
      const stillInTitle = resolved
        ? resolved.all.some((s) => s.id === a.subjectId)
        : Boolean(sub);

      const kind: SubjectKind = sub
        ? isTechnicalSubject(sub)
          ? 'tecnica'
          : 'academica'
        : a.subjectKind;

      const item = {
        assignment: a,
        subjectName: sub?.name || a.subjectId,
        subjectCode: sub?.code || '',
        gradeLabel: gradeName ? shortGradePrefix(gradeName) : '',
        kind,
        isOrphaned: !sub || !sec || !stillInTitle,
      };

      const existing = map.get(liveTitleCode);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(liveTitleCode, { titleCode: liveTitleCode, titleLabel, items: [item] });
      }
    });

    return Array.from(map.values()).sort((a, b) => a.titleCode.localeCompare(b.titleCode));
  }, [assignments, sectionMap, subjectMap, gradeMap, titleGroupMap, subjects]);

  const staffWithLegacySpecialty = useMemo(
    () => staff.filter((s) => Boolean(s.specialty && s.specialty.trim().length > 0)),
    [staff]
  );

  const handleClearLegacySpecialties = async () => {
    if (!isAdmin || staffWithLegacySpecialty.length === 0) return;
    setClearingLegacy(true);
    try {
      const batch = writeBatch(db);
      const now = serverTimestamp();
      staffWithLegacySpecialty.forEach((s) => {
        batch.update(schoolDocRef(schoolId, 'staff', s.id), {
          specialty: '',
          updatedAt: now,
        });
      });
      await batch.commit();
      onNotify(`Se borró la información previa de Especialidad / Área en ${staffWithLegacySpecialty.length} registro(s).`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'staff'));
    } finally {
      setClearingLegacy(false);
    }
  };

  const toggleAssignment = (entry: TitleSectionEntry, subject: Subject) => {
    const key = assignmentKey(entry.section.id, subject.id);
    const kind: SubjectKind = isTechnicalSubject(subject) ? 'tecnica' : 'academica';
    setAssignments((prev) => {
      if (prev.some((a) => assignmentKey(a.sectionId, a.subjectId) === key)) {
        return prev.filter((a) => assignmentKey(a.sectionId, a.subjectId) !== key);
      }
      if (prev.length >= MAX_ASSIGNMENTS) {
        onNotify(`Máximo ${MAX_ASSIGNMENTS} asignaciones por docente.`);
        return prev;
      }
      return [
        ...prev,
        {
          titleCode: entry.titleCode,
          sectionId: entry.section.id,
          subjectId: subject.id,
          subjectKind: kind,
        },
      ];
    });
  };

  const removeAssignment = (target: StaffTeachingAssignment) => {
    const key = assignmentKey(target.sectionId, target.subjectId);
    setAssignments((prev) => prev.filter((a) => assignmentKey(a.sectionId, a.subjectId) !== key));
  };

  const selectAllVisible = (items: { entry: TitleSectionEntry; subject: Subject }[]) => {
    if (items.length === 0) return;
    setAssignments((prev) => {
      const existingKeys = new Set(prev.map((a) => assignmentKey(a.sectionId, a.subjectId)));
      const next = [...prev];
      let reachedLimit = false;
      for (const { entry, subject } of items) {
        const key = assignmentKey(entry.section.id, subject.id);
        if (existingKeys.has(key)) continue;
        if (next.length >= MAX_ASSIGNMENTS) {
          reachedLimit = true;
          break;
        }
        next.push({
          titleCode: entry.titleCode,
          sectionId: entry.section.id,
          subjectId: subject.id,
          subjectKind: isTechnicalSubject(subject) ? 'tecnica' : 'academica',
        });
        existingKeys.add(key);
      }
      if (reachedLimit) {
        onNotify(`Se alcanzó el límite de ${MAX_ASSIGNMENTS} asignaciones por docente.`);
      }
      return next;
    });
  };

  const clearVisible = (items: { entry: TitleSectionEntry; subject: Subject }[]) => {
    if (items.length === 0) return;
    const keysToRemove = new Set(items.map(({ entry, subject }) => assignmentKey(entry.section.id, subject.id)));
    setAssignments((prev) => prev.filter((a) => !keysToRemove.has(assignmentKey(a.sectionId, a.subjectId))));
  };

  const openNew = () => {
    setEditing(null);
    setFullName('');
    setRole('docente');
    setAssignments([]);
    setEmail('');
    setPhone('');
    setStatus('Activo');
    setSelectedTitleCode(titleGroups[0]?.code || '');
    setSelectedSectionId('ALL');
    setSubjectSearch('');
    setShowForm(true);
  };

  const openEdit = (st: StaffMember) => {
    setEditing(st);
    setFullName(st.fullName);
    setRole(st.role);
    const savedAssignments = Array.isArray(st.teachingAssignments) ? st.teachingAssignments : [];
    setAssignments(savedAssignments);
    setEmail(st.email);
    setPhone(st.phone);
    setStatus(st.status);
    const firstCode = savedAssignments[0]
      ? (() => {
          const sec = sectionMap[savedAssignments[0].sectionId];
          return sec
            ? resolveTitleMeta(sec, gradeMap[sec.gradeId]?.name || '').code
            : savedAssignments[0].titleCode;
        })()
      : titleGroups[0]?.code || '';
    setSelectedTitleCode(titleGroupMap[firstCode] ? firstCode : titleGroups[0]?.code || '');
    setSelectedSectionId('ALL');
    setSubjectSearch('');
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || fullName.trim().length < 2) return;
    setSaving(true);

    // Deduplicate and normalize assignments with live title codes
    const dedupMap = new Map<string, StaffTeachingAssignment>();
    assignments.forEach((a) => {
      const sec = sectionMap[a.sectionId];
      const sub = subjectMap[a.subjectId];
      const liveTitleCode = sec
        ? resolveTitleMeta(sec, gradeMap[sec.gradeId]?.name || '').code
        : a.titleCode;
      const liveKind: SubjectKind = sub
        ? isTechnicalSubject(sub)
          ? 'tecnica'
          : 'academica'
        : a.subjectKind;
      const key = assignmentKey(a.sectionId, a.subjectId);
      if (!dedupMap.has(key) && dedupMap.size < MAX_ASSIGNMENTS) {
        dedupMap.set(key, {
          titleCode: liveTitleCode.slice(0, 32),
          sectionId: a.sectionId.slice(0, 128),
          subjectId: a.subjectId.slice(0, 128),
          subjectKind: liveKind,
        });
      }
    });
    const cleanAssignments = Array.from(dedupMap.values());

    const payload = {
      fullName: fullName.trim().slice(0, FIELD_LIMITS.nameLong),
      role,
      specialty: '',
      email: normalizeEmail(email),
      phone: phone.trim().slice(0, FIELD_LIMITS.phone),
      status,
      teachingAssignments: cleanAssignments,
    };
    try {
      const savedStaffId = editing ? editing.id : createSafeId('stf');
      if (editing) {
        await updateDoc(schoolDocRef(schoolId, 'staff', savedStaffId), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(schoolDocRef(schoolId, 'staff', savedStaffId), {
          ...payload,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const assignedSubjectKeys = buildAssignedSubjectKeys(cleanAssignments);
      const matchingAccess = staffAccessList.filter(
        (entry) =>
          entry.linkedStaffId === savedStaffId ||
          (Boolean(payload.email) &&
            Boolean(entry.email) &&
            normalizeEmail(entry.email) === payload.email)
      );

      if (matchingAccess.length > 0) {
        const batch = writeBatch(db);
        matchingAccess.forEach((entry) => {
          batch.update(schoolDocRef(schoolId, 'staffAccess', entry.id), {
            linkedStaffId: savedStaffId,
            assignedSubjectKeys,
          });
        });
        await batch.commit();
      }

      if (editing) {
        onNotify(
          matchingAccess.length > 0
            ? `Personal actualizado y permisos sincronizados en ${matchingAccess.length} cuenta(s).`
            : 'Registro de personal actualizado.'
        );
      } else {
        onNotify(
          matchingAccess.length > 0
            ? `Integrante agregado y permisos sincronizados en ${matchingAccess.length} cuenta(s).`
            : 'Integrante agregado.'
        );
      }
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'staff'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(schoolDocRef(schoolId, 'staff', id));
      onNotify('Registro eliminado.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, schoolPath(schoolId, 'staff', id));
    }
  };

  const grantAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUid = accessUid.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!isAdmin || !cleanUid) return;
    setSaving(true);
    try {
      const cleanEmail = normalizeEmail(accessEmail);
      const linkedStaff =
        (accessLinkedStaffId ? staffMap[accessLinkedStaffId] : undefined) ||
        (cleanEmail
          ? staff.find((s) => s.email && normalizeEmail(s.email) === cleanEmail)
          : undefined);
      const linkedStaffId = linkedStaff?.id || '';
      const assignedSubjectKeys = buildAssignedSubjectKeys(linkedStaff?.teachingAssignments);

      const accessRef = schoolDocRef(schoolId, 'staffAccess', cleanUid);
      const memberRef = doc(db, 'schoolMembers', `${schoolId}_${cleanUid}`);
      const now = serverTimestamp();

      const existingAccess = await getDoc(accessRef);
      if (existingAccess.exists()) {
        await updateDoc(accessRef, {
          email: cleanEmail,
          role: accessRole,
          linkedStaffId,
          assignedSubjectKeys,
        });
      } else {
        await setDoc(accessRef, {
          uid: cleanUid,
          email: cleanEmail,
          role: accessRole,
          linkedStaffId,
          assignedSubjectKeys,
          ownerId: uid,
          createdAt: now,
        });
      }

      const existingMember = await getDoc(memberRef);
      if (existingMember.exists()) {
        await updateDoc(memberRef, {
          schoolName: schoolName.slice(0, FIELD_LIMITS.schoolName),
          email: cleanEmail,
          role: accessRole,
        });
      } else {
        await setDoc(memberRef, {
          schoolId,
          schoolName: schoolName.slice(0, FIELD_LIMITS.schoolName),
          uid: cleanUid,
          email: cleanEmail,
          role: accessRole,
          ownerId: uid,
          createdAt: now,
        });
      }

      setAccessUid('');
      setAccessEmail('');
      setAccessLinkedStaffId('');
      onNotify(
        linkedStaff && accessRole === 'docente'
          ? `Permiso asignado y vinculado con ${linkedStaff.fullName} (${assignedSubjectKeys.length} materias/módulos).`
          : 'Permiso asignado exclusivamente a este centro.'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, schoolPath(schoolId, 'staffAccess', cleanUid));
    } finally {
      setSaving(false);
    }
  };

  const revokeAccess = async (id: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(schoolDocRef(schoolId, 'staffAccess', id));
      await deleteDoc(doc(db, 'schoolMembers', `${schoolId}_${id}`)).catch(() => {});
      onNotify('Permiso revocado.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, schoolPath(schoolId, 'staffAccess', id));
    }
  };

  const renderStaffSpecialtyCell = (st: StaffMember) => {
    const list = Array.isArray(st.teachingAssignments) ? st.teachingAssignments : [];
    if (list.length === 0) {
      return <span className="text-slate-400 text-xs">—</span>;
    }

    const byTitle = new Map<
      string,
      { label: string; kind: SubjectKind; grade: string; key: string; fullTitle: string }[]
    >();
    list.forEach((a) => {
      const sec = sectionMap[a.sectionId];
      const sub = subjectMap[a.subjectId];
      const gradeName = sec ? gradeMap[sec.gradeId]?.name || '' : '';
      const code = sec ? resolveTitleMeta(sec, gradeName).code : a.titleCode;
      const kind: SubjectKind = sub
        ? isTechnicalSubject(sub)
          ? 'tecnica'
          : 'academica'
        : a.subjectKind;
      const label = sub
        ? isTechnicalSubject(sub)
          ? (sub.code ? `${sub.code} · ${sub.name}` : sub.name)
          : sub.name
        : a.subjectId;
      const item = {
        key: assignmentKey(a.sectionId, a.subjectId),
        label,
        kind,
        grade: gradeName ? shortGradePrefix(gradeName) : '',
        fullTitle: sub?.name || a.subjectId,
      };
      const arr = byTitle.get(code);
      if (arr) arr.push(item);
      else byTitle.set(code, [item]);
    });

    return (
      <div className="space-y-1.5 min-w-[260px] max-w-xl">
        {Array.from(byTitle.entries()).map(([code, items]) => (
          <div key={code} className="flex flex-wrap items-center gap-1">
            <span className="font-mono text-[10px] font-bold text-[#0F2942] bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 shrink-0">
              {code}
            </span>
            {items.map((item) => (
              <span
                key={item.key}
                title={item.fullTitle}
                className={`inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                  item.kind === 'tecnica'
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                    : 'bg-blue-50 text-blue-800 border-blue-200'
                }`}
              >
                {item.grade && <span className="opacity-70">{item.grade}</span>}
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        ))}
      </div>
    );
  };

  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm text-slate-600">
          La gestión de personal y permisos administrativos está disponible únicamente para administradores del centro.
        </p>
      </div>
    );
  }

  const totalUniqueTitlesSelected = groupedModalAssignments.length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0F2942]">
            Docentes y personal administrativo
          </h2>
          <p className="text-sm text-slate-600">
            Directorio completo del equipo educativo, asignación por título y control de acceso al panel.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {staffWithLegacySpecialty.length > 0 && (
            <button
              type="button"
              disabled={clearingLegacy}
              onClick={handleClearLegacySpecialties}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5 text-slate-500" />
              {clearingLegacy ? 'Borrando...' : `Borrar textos previos (${staffWithLegacySpecialty.length})`}
            </button>
          )}
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] transition-colors cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Agregar personal
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">Nombre</th>
              <th className="px-4 py-3">Rol</th>
              <th className="px-4 py-3">Especialidad / Área</th>
              <th className="px-4 py-3">Contacto</th>
              <th className="px-4 py-3">Estado</th>
              <th className="px-4 py-3 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {staff.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                  Aún no hay docentes o personal registrado.
                </td>
              </tr>
            ) : (
              staff.map((st) => (
                <tr key={st.id} className="hover:bg-slate-50/70 align-top">
                  <td className="px-4 py-3 font-medium text-[#0F2942] whitespace-nowrap">{st.fullName}</td>
                  <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{ROLE_LABELS[st.role]}</td>
                  <td className="px-4 py-3">{renderStaffSpecialtyCell(st)}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    <div>{st.email || '—'}</div>
                    <div className="text-slate-500">{st.phone || ''}</div>
                  </td>
                  <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                    <span className={st.status === 'Activo' ? 'text-emerald-700' : 'text-amber-700'}>
                      {st.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(st)}
                        className="p-1.5 text-slate-500 hover:text-[#0F2942] cursor-pointer"
                      >
                        <Edit2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(st.id)}
                        className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* UID Access Management */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={grantAccess} className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-3.5">
          <div className="flex items-center gap-2 text-[#0F2942]">
            <KeyRound className="h-4 w-4 text-[#0F766E]" />
            <h3 className="text-sm font-semibold">Autorizar acceso de docente al sistema</h3>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Cuando un docente o administrativo inicia sesión por primera vez con Google, ve su identificador (UID) en pantalla. Ingresa ese UID aquí para darle acceso a asistencia, calificaciones y recuperación.
          </p>
          <input
            type="text"
            required
            value={accessUid}
            onChange={(e) => setAccessUid(e.target.value)}
            placeholder="UID del usuario"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono focus:border-[#0F766E] focus:outline-none"
          />
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Vincular con docente del directorio (opcional)
            </label>
            <select
              value={accessLinkedStaffId}
              onChange={(e) => {
                const nextId = e.target.value;
                setAccessLinkedStaffId(nextId);
                const selected = nextId ? staffMap[nextId] : undefined;
                if (selected) {
                  if (selected.email) setAccessEmail(selected.email);
                  setAccessRole(selected.role);
                }
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white focus:border-[#0F766E] focus:outline-none"
            >
              <option value="">— Sin vincular (auto-emparejar por correo) —</option>
              {staff.map((st) => {
                const count = Array.isArray(st.teachingAssignments) ? st.teachingAssignments.length : 0;
                return (
                  <option key={st.id} value={st.id}>
                    {st.fullName} · {ROLE_LABELS[st.role]} ({count} asign.)
                  </option>
                );
              })}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="email"
              value={accessEmail}
              onChange={(e) => setAccessEmail(e.target.value)}
              placeholder="Correo (referencia)"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
            />
            <select
              value={accessRole}
              onChange={(e) => setAccessRole(e.target.value as SchoolMemberRole)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white focus:border-[#0F766E] focus:outline-none"
            >
              <option value="docente">Docente</option>
              <option value="coordinador">Coordinador</option>
              <option value="administrativo">Administrativo</option>
              <option value="director">Director (admin)</option>
              <option value="admin">Administrador</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-[#0F2942] py-2 text-sm font-medium text-white hover:bg-[#163A5A] cursor-pointer"
          >
            Otorgar acceso
          </button>
        </form>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            Cuentas autorizadas ({staffAccessList.length})
          </div>
          <div className="divide-y divide-slate-100">
            {staffAccessList.length === 0 ? (
              <p className="px-4 py-6 text-sm text-slate-500 text-center">
                Solo el administrador principal tiene acceso al panel en este momento.
              </p>
            ) : (
              staffAccessList.map((entry) => {
                const linked =
                  (entry.linkedStaffId ? staffMap[entry.linkedStaffId] : undefined) ||
                  (entry.email
                    ? staff.find(
                        (s) => s.email && normalizeEmail(s.email) === normalizeEmail(entry.email)
                      )
                    : undefined);
                const keyCount = Array.isArray(entry.assignedSubjectKeys)
                  ? entry.assignedSubjectKeys.length
                  : 0;
                return (
                  <div key={entry.id} className="px-4 py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-[#0F2942] truncate">
                          {entry.email || entry.uid}
                        </p>
                        {entry.role === 'docente' && (
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${
                              keyCount > 0
                                ? 'bg-teal-50 text-teal-800 border-teal-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {keyCount > 0
                              ? `${keyCount} materias/módulos`
                              : 'Sin materias asignadas'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 font-mono truncate">
                        {ROLE_LABELS[entry.role]}
                        {linked ? ` · ${linked.fullName}` : ''} · {entry.uid}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => revokeAccess(entry.id)}
                      className="text-xs font-medium text-red-700 hover:underline shrink-0 cursor-pointer"
                    >
                      Revocar
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Add / Edit Staff Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-3xl max-h-[92vh] rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 bg-[#0F2942] text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-lg font-bold">
                  {editing ? 'Editar personal' : 'Agregar docente / personal'}
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Asigna uno o varios módulos y asignaturas académicas de distintos títulos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="p-1.5 text-slate-300 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-6">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Nombre completo</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Rol</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as StaffRole)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F766E] focus:outline-none"
                  >
                    <option value="docente">Docente</option>
                    <option value="coordinador">Coordinador</option>
                    <option value="administrativo">Administrativo</option>
                    <option value="director">Director</option>
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Estado</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as StaffStatus)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F766E] focus:outline-none"
                  >
                    <option value="Activo">Activo</option>
                    <option value="Licencia">Licencia</option>
                    <option value="Inactivo">Inactivo</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Correo</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Teléfono</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
              </div>

              {/* Specialty / Area: Dynamic selector synced live with titles */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-[#0F2942] uppercase tracking-wide">
                      Especialidad o área · Módulos y materias por título
                    </h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Sincronizado automáticamente con la malla de Títulos. Puedes cambiar de título sin perder lo seleccionado.
                    </p>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-[#0F766E] bg-teal-50 border border-teal-200 rounded px-2 py-0.5">
                    {assignments.length}/{MAX_ASSIGNMENTS} · {totalUniqueTitlesSelected} título{totalUniqueTitlesSelected === 1 ? '' : 's'}
                  </span>
                </div>

                {/* Selected assignments summary grouped by title */}
                {groupedModalAssignments.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-700">
                        Seleccionados para este docente
                      </span>
                      <button
                        type="button"
                        onClick={() => setAssignments([])}
                        className="text-[11px] font-medium text-red-700 hover:underline cursor-pointer"
                      >
                        Quitar todos
                      </button>
                    </div>
                    <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                      {groupedModalAssignments.map((group) => (
                        <div key={group.titleCode} className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="font-mono font-bold text-[10px] text-[#0F2942] bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 shrink-0">
                            {group.titleCode}
                          </span>
                          {group.items.map((item) => (
                            <span
                              key={assignmentKey(item.assignment.sectionId, item.assignment.subjectId)}
                              title={`${group.titleLabel}${item.gradeLabel ? ` · ${item.gradeLabel}` : ''}${item.isOrphaned ? ' (ya no figura en la malla del título)' : ''}`}
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-medium ${
                                item.isOrphaned
                                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                                  : item.kind === 'tecnica'
                                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                    : 'bg-blue-50 text-blue-800 border-blue-200'
                              }`}
                            >
                              {item.gradeLabel && (
                                <span className="text-[10px] opacity-75">{item.gradeLabel}</span>
                              )}
                              <span>
                                {item.subjectCode ? `${item.subjectCode} · ` : ''}
                                {item.subjectName}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeAssignment(item.assignment)}
                                className="hover:text-red-700 cursor-pointer ml-0.5"
                                aria-label={`Quitar ${item.subjectName}`}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {titleGroups.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center bg-white rounded-lg border border-dashed border-slate-300">
                    Aún no hay títulos o secciones creadas en Estructura Académica.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {/* Title selector + grade filter + search */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <div className="sm:col-span-6">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Título / Especialidad
                        </label>
                        <select
                          value={effectiveTitleCode}
                          onChange={(e) => {
                            setSelectedTitleCode(e.target.value);
                            setSelectedSectionId('ALL');
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-[#0F2942] focus:border-[#0F766E] focus:outline-none"
                        >
                          {titleGroups.map((g) => {
                            const count = assignmentCountByTitle[g.code] || 0;
                            return (
                              <option key={g.code} value={g.code}>
                                {g.code} — {g.label}{count > 0 ? ` (${count} sel.)` : ''}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Grado / Sección
                        </label>
                        <select
                          value={effectiveSectionId}
                          onChange={(e) => setSelectedSectionId(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
                        >
                          <option value="ALL">Todos los grados</option>
                          {(activeTitleGroup?.sections || []).map((entry) => (
                            <option key={entry.section.id} value={entry.section.id}>
                              {entry.gradeName}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Buscar
                        </label>
                        <div className="relative">
                          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={subjectSearch}
                            onChange={(e) => setSubjectSearch(e.target.value)}
                            placeholder="Código o nombre..."
                            className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Two columns: Technical modules & Academic subjects */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {/* Technical Modules */}
                      <div className="rounded-lg border border-indigo-200 bg-white overflow-hidden flex flex-col">
                        <div className="px-3 py-2 bg-indigo-50/80 border-b border-indigo-200 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-950">
                            <Layers className="h-3.5 w-3.5 text-indigo-700" />
                            Módulos técnicos ({filteredPickerItems.technical.length})
                          </span>
                          {filteredPickerItems.technical.length > 0 && (
                            <div className="flex items-center gap-2 text-[10px] font-semibold">
                              <button
                                type="button"
                                onClick={() => selectAllVisible(filteredPickerItems.technical)}
                                className="text-indigo-700 hover:underline cursor-pointer"
                              >
                                Todos
                              </button>
                              <button
                                type="button"
                                onClick={() => clearVisible(filteredPickerItems.technical)}
                                className="text-slate-500 hover:underline cursor-pointer"
                              >
                                Ninguno
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                          {filteredPickerItems.technical.length === 0 ? (
                            <p className="px-3 py-5 text-center text-[11px] text-slate-400">
                              Sin módulos técnicos para este filtro.
                            </p>
                          ) : (
                            filteredPickerItems.technical.map(({ entry, subject }) => {
                              const checked = assignmentKeySet.has(
                                assignmentKey(entry.section.id, subject.id)
                              );
                              return (
                                <label
                                  key={assignmentKey(entry.section.id, subject.id)}
                                  className={`flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer transition-colors ${
                                    checked ? 'bg-indigo-50/60' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleAssignment(entry, subject)}
                                    className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600 cursor-pointer shrink-0"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-mono text-[10px] font-bold text-indigo-800">
                                        {subject.code || subject.id}
                                      </span>
                                      <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 rounded px-1">
                                        {shortGradePrefix(entry.gradeName)}
                                      </span>
                                      <span className="font-mono text-[10px] text-slate-400 ml-auto">
                                        {subject.competencies.length} RA
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-800 leading-snug mt-0.5">
                                      {subject.name}
                                    </div>
                                  </div>
                                </label>
                              );
                            })
                          )}
                        </div>
                      </div>

                      {/* Academic Subjects */}
                      <div className="rounded-lg border border-blue-200 bg-white overflow-hidden flex flex-col">
                        <div className="px-3 py-2 bg-blue-50/80 border-b border-blue-200 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-blue-950">
                            <BookOpen className="h-3.5 w-3.5 text-blue-700" />
                            Materias académicas ({filteredPickerItems.academic.length})
                          </span>
                          {filteredPickerItems.academic.length > 0 && (
                            <div className="flex items-center gap-2 text-[10px] font-semibold">
                              <button
                                type="button"
                                onClick={() => selectAllVisible(filteredPickerItems.academic)}
                                className="text-blue-700 hover:underline cursor-pointer"
                              >
                                Todas
                              </button>
                              <button
                                type="button"
                                onClick={() => clearVisible(filteredPickerItems.academic)}
                                className="text-slate-500 hover:underline cursor-pointer"
                              >
                                Ninguna
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                          {filteredPickerItems.academic.length === 0 ? (
                            <p className="px-3 py-5 text-center text-[11px] text-slate-400">
                              Sin materias académicas para este filtro.
                            </p>
                          ) : (
                            filteredPickerItems.academic.map(({ entry, subject }) => {
                              const checked = assignmentKeySet.has(
                                assignmentKey(entry.section.id, subject.id)
                              );
                              return (
                                <label
                                  key={assignmentKey(entry.section.id, subject.id)}
                                  className={`flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer transition-colors ${
                                    checked ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleAssignment(entry, subject)}
                                    className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer shrink-0"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-mono text-[10px] font-bold text-blue-800">
                                        {subject.code || subject.id}
                                      </span>
                                      <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 rounded px-1">
                                        {shortGradePrefix(entry.gradeName)}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-800 leading-snug mt-0.5">
                                      {subject.name}
                                    </div>
                                  </div>
                                </label>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
