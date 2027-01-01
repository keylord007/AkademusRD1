import React, { useMemo, useState } from 'react';
import { deleteDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { AlertTriangle, Award, CheckCircle2, Edit2, Eye, FileDown, Plus, Search, Trash2, X } from 'lucide-react';
import {
  createSafeId,
  db,
  handleFirestoreError,
  OperationType,
  schoolDocRef,
  schoolPath,
} from '../../lib/firebase';
import {
  AttendanceRecord,
  FIELD_LIMITS,
  Grade,
  GradeEntry,
  Level,
  SchoolSettings,
  Section,
  SECTION_LETTERS,
  Student,
  StudentStatus,
  Subject,
  normalizeEmail,
} from '../../types';
import { generateStudentReportCardPDF } from '../../lib/pdfGenerator';
import {
  formatTitleDisplayName,
  getSubjectsForStudent,
  resolveSubjectsForSection,
  resolveTitleMeta,
} from '../../lib/curriculum';

interface EnrollmentViewProps {
  schoolId: string;
  uid: string;
  isAdmin: boolean;
  school: SchoolSettings;
  levels: Level[];
  grades: Grade[];
  sections: Section[];
  subjects: Subject[];
  students: Student[];
  gradeEntries: GradeEntry[];
  attendanceRecords: AttendanceRecord[];
  onNotify: (msg: string) => void;
  onImportData?: () => void;
  importing?: boolean;
  onPreviewStudent: (student: Student) => void;
}

export const EnrollmentView: React.FC<EnrollmentViewProps> = ({
  schoolId,
  uid,
  isAdmin,
  school,
  levels,
  grades,
  sections,
  subjects,
  students,
  gradeEntries,
  attendanceRecords,
  onNotify,
  onImportData,
  importing = false,
  onPreviewStudent,
}) => {
  const [search, setSearch] = useState('');
  const [filterSection, setFilterSection] = useState('');
  const [filterGroupSection, setFilterGroupSection] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [assigningSections, setAssigningSections] = useState(false);
  const [showAssignTitles, setShowAssignTitles] = useState(false);
  const [titleDrafts, setTitleDrafts] = useState<Record<string, string>>({});
  const [assignFilter, setAssignFilter] = useState<'all' | 'issues'>('all');
  const [savingTitles, setSavingTitles] = useState(false);

  const [code, setCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [gradeId, setGradeId] = useState('');
  const [groupSection, setGroupSection] = useState('A');
  const [sectionId, setSectionId] = useState('');
  const [status, setStatus] = useState<StudentStatus>('Activo');
  const [tutorName, setTutorName] = useState('');
  const [tutorEmail, setTutorEmail] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');

  const levelMap = useMemo(() => Object.fromEntries(levels.map((l) => [l.id, l])), [levels]);
  const gradeMap = useMemo(() => Object.fromEntries(grades.map((g) => [g.id, g])), [grades]);
  const sectionMap = useMemo(() => Object.fromEntries(sections.map((s) => [s.id, s])), [sections]);
  const sortedGrades = useMemo(() => [...grades].sort((a, b) => a.order - b.order), [grades]);
  const sectionsForSelectedGrade = useMemo(
    () => sections.filter((s) => s.gradeId === gradeId),
    [sections, gradeId]
  );
  const selectedSection = sectionId ? sectionMap[sectionId] || null : null;
  const selectedTitleMeta = useMemo(
    () =>
      selectedSection
        ? resolveTitleMeta(selectedSection, gradeMap[selectedSection.gradeId]?.name || '')
        : null,
    [selectedSection, gradeMap]
  );
  const sortedSections = useMemo(() => {
    return [...sections].sort((a, b) => {
      const orderA = gradeMap[a.gradeId]?.order ?? 999;
      const orderB = gradeMap[b.gradeId]?.order ?? 999;
      if (orderA !== orderB) return orderA - orderB;
      return a.name.localeCompare(b.name, 'es');
    });
  }, [sections, gradeMap]);

  const studentsWithTitleIssue = useMemo(() => {
    return students.filter((st) => {
      const sec = sectionMap[st.sectionId];
      return !sec || sec.gradeId !== st.gradeId;
    });
  }, [students, sectionMap]);

  const curriculumSummaryMap = useMemo(() => {
    const map: Record<string, { academic: number; technical: number; totalRaes: number }> = {};
    sections.forEach((sec) => {
      const res = resolveSubjectsForSection(sec, sec.gradeId, subjects);
      map[sec.id] = {
        academic: res.academic.length,
        technical: res.technical.length,
        totalRaes: res.totalRaes,
      };
    });
    return map;
  }, [sections, subjects]);

  const gradesWithStudents = useMemo(() => {
    const ids = new Set(students.map((st) => st.gradeId));
    return sortedGrades.filter((g) => ids.has(g.id));
  }, [students, sortedGrades]);

  const assignedCurriculum = useMemo(
    () =>
      selectedSection
        ? resolveSubjectsForSection(selectedSection, selectedSection.gradeId, subjects)
        : null,
    [selectedSection, subjects]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((st) => {
      if (filterSection && st.sectionId !== filterSection) return false;
      if (filterGroupSection && (st.groupSection || '') !== filterGroupSection) return false;
      if (!q) return true;
      const sec = sectionMap[st.sectionId];
      const secMeta = sec ? resolveTitleMeta(sec, gradeMap[sec.gradeId]?.name || '') : null;
      return (
        st.fullName.toLowerCase().includes(q) ||
        st.code.toLowerCase().includes(q) ||
        st.tutorName.toLowerCase().includes(q) ||
        st.tutorEmail.toLowerCase().includes(q) ||
        (st.groupSection && `seccion ${st.groupSection}`.toLowerCase().includes(q)) ||
        Boolean(sec && sec.name.toLowerCase().includes(q)) ||
        Boolean(secMeta && secMeta.code.toLowerCase().includes(q))
      );
    });
  }, [students, search, filterSection, filterGroupSection, sectionMap, gradeMap]);

  const openNew = () => {
    const defaultGradeId =
      sortedGrades.find((g) => sections.some((s) => s.gradeId === g.id))?.id ||
      sortedGrades[0]?.id ||
      '';
    setEditing(null);
    setCode(`${new Date().getFullYear()}-${String(students.length + 1).padStart(3, '0')}`);
    setFullName('');
    setGradeId(defaultGradeId);
    setGroupSection('A');
    setSectionId('');
    setStatus('Activo');
    setTutorName('');
    setTutorEmail('');
    setStudentEmail('');
    setGuardianPhone('');
    setShowForm(true);
  };

  const openEdit = (st: Student) => {
    setEditing(st);
    setCode(st.code);
    setFullName(st.fullName);
    setGradeId(st.gradeId || sectionMap[st.sectionId]?.gradeId || '');
    setGroupSection(st.groupSection || '');
    setSectionId(st.sectionId);
    setStatus(st.status);
    setTutorName(st.tutorName);
    setTutorEmail(st.tutorEmail);
    setStudentEmail(st.studentEmail);
    setGuardianPhone(st.guardianPhone);
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const sec = sectionMap[sectionId];
    if (!sec || !fullName.trim() || !code.trim()) return;
    setSaving(true);

    const payload = {
      code: code.trim().slice(0, FIELD_LIMITS.code),
      fullName: fullName.trim().slice(0, FIELD_LIMITS.nameLong),
      levelId: sec.levelId,
      gradeId: sec.gradeId,
      sectionId: sec.id,
      groupSection: groupSection || '',
      status,
      tutorName: tutorName.trim().slice(0, FIELD_LIMITS.nameLong),
      tutorEmail: normalizeEmail(tutorEmail),
      studentEmail: normalizeEmail(studentEmail),
      guardianPhone: guardianPhone.trim().slice(0, FIELD_LIMITS.phone),
    };

    try {
      if (editing) {
        await updateDoc(schoolDocRef(schoolId, 'students', editing.id), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
        onNotify('Matrícula actualizada.');
      } else {
        const id = createSafeId('stu');
        await setDoc(schoolDocRef(schoolId, 'students', id), {
          ...payload,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        onNotify('Estudiante matriculado.');
      }
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'students'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (st: Student) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(schoolDocRef(schoolId, 'students', st.id));
      onNotify(`Estudiante ${st.fullName} eliminado.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, schoolPath(schoolId, 'students', st.id));
    }
  };

  const handlePdf = async (st: Student) => {
    setExportingId(st.id);
    try {
      const sec = sectionMap[st.sectionId];
      await generateStudentReportCardPDF({
        school,
        student: st,
        levelName: levelMap[st.levelId]?.name || '—',
        gradeName: gradeMap[st.gradeId]?.name || '—',
        sectionName: st.groupSection
          ? `${sec ? formatTitleDisplayName(sec.name) : '—'} · Sección ${st.groupSection}`
          : sec
            ? formatTitleDisplayName(sec.name)
            : '—',
        subjects: getSubjectsForStudent(st, sec, subjects),
        gradeEntries,
        attendanceRecords,
      });
      onNotify(`Boletín PDF generado para ${st.fullName}.`);
    } finally {
      setExportingId(null);
    }
  };

  const studentsWithoutSection = useMemo(
    () => students.filter((st) => !st.groupSection),
    [students]
  );

  const inferSectionLetter = (st: Student): string => {
    const idMatch = st.sectionId.match(/SEC-\d([A-H])-/i);
    if (idMatch) return idMatch[1].toUpperCase();
    const secName = sectionMap[st.sectionId]?.name || '';
    const nameMatch = secName.match(/\b\d(?:ro|do|to|mo|vo|no)?\s*([A-H])\b/i);
    if (nameMatch) return nameMatch[1].toUpperCase();
    return 'A';
  };

  const handleAutoAssignSections = async () => {
    if (studentsWithoutSection.length === 0) return;
    setAssigningSections(true);
    try {
      const now = serverTimestamp();
      for (let i = 0; i < studentsWithoutSection.length; i += 400) {
        const chunk = studentsWithoutSection.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((st) => {
          batch.update(schoolDocRef(schoolId, 'students', st.id), {
            groupSection: inferSectionLetter(st),
            updatedAt: now,
          });
        });
        await batch.commit();
      }
      onNotify(`Se asignó sección a ${studentsWithoutSection.length} estudiante(s).`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'students'));
    } finally {
      setAssigningSections(false);
    }
  };

  const openAssignTitlesModal = (onlyIssues = false) => {
    const initialDrafts: Record<string, string> = {};
    students.forEach((st) => {
      initialDrafts[st.id] = sectionMap[st.sectionId] ? st.sectionId : '';
    });
    setTitleDrafts(initialDrafts);
    setAssignFilter(onlyIssues && studentsWithTitleIssue.length > 0 ? 'issues' : 'all');
    setShowAssignTitles(true);
  };

  const handleApplyTitleToGrade = (targetGradeId: string, nextSectionId: string) => {
    if (!nextSectionId) return;
    setTitleDrafts((prev) => {
      const next = { ...prev };
      students.forEach((st) => {
        if (st.gradeId === targetGradeId) {
          next[st.id] = nextSectionId;
        }
      });
      return next;
    });
  };

  const pendingTitleChanges = useMemo(() => {
    return students
      .map((st) => {
        const targetId = titleDrafts[st.id];
        if (!targetId) return null;
        const targetSec = sectionMap[targetId];
        if (!targetSec) return null;
        if (
          st.sectionId === targetSec.id &&
          st.gradeId === targetSec.gradeId &&
          st.levelId === targetSec.levelId
        ) {
          return null;
        }
        return { student: st, section: targetSec };
      })
      .filter((item): item is { student: Student; section: Section } => item !== null);
  }, [students, titleDrafts, sectionMap]);

  const studentsInAssignModal = useMemo(() => {
    const base = assignFilter === 'issues' ? studentsWithTitleIssue : students;
    return [...base].sort((a, b) => {
      const orderA = gradeMap[a.gradeId]?.order ?? 999;
      const orderB = gradeMap[b.gradeId]?.order ?? 999;
      if (orderA !== orderB) return orderA - orderB;
      return a.fullName.localeCompare(b.fullName, 'es');
    });
  }, [assignFilter, students, studentsWithTitleIssue, gradeMap]);

  const handleSaveTitles = async () => {
    if (pendingTitleChanges.length === 0) return;
    setSavingTitles(true);
    try {
      const now = serverTimestamp();
      for (let i = 0; i < pendingTitleChanges.length; i += 400) {
        const chunk = pendingTitleChanges.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach(({ student, section }) => {
          batch.update(schoolDocRef(schoolId, 'students', student.id), {
            levelId: section.levelId,
            gradeId: section.gradeId,
            sectionId: section.id,
            updatedAt: now,
          });
        });
        await batch.commit();
      }
      onNotify(`Se actualizó el título de ${pendingTitleChanges.length} estudiante(s).`);
      setShowAssignTitles(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'students'));
    } finally {
      setSavingTitles(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0F2942]">
            Matrícula ilimitada
          </h2>
          <p className="text-sm text-slate-600">
            Vincula el correo de Google del tutor o estudiante para habilitar su acceso en tiempo real.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {studentsWithoutSection.length > 0 && (
            <button
              type="button"
              onClick={handleAutoAssignSections}
              disabled={assigningSections}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-[#0F2942] hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {assigningSections
                ? 'Asignando secciones...'
                : `Asignar sección (${studentsWithoutSection.length})`}
            </button>
          )}
          {students.length > 0 && (
            <button
              type="button"
              onClick={() => openAssignTitlesModal(studentsWithTitleIssue.length > 0)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors cursor-pointer ${
                studentsWithTitleIssue.length > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-300 bg-white text-[#0F2942] hover:bg-slate-50'
              }`}
            >
              <Award className="h-4 w-4" />
              {studentsWithTitleIssue.length > 0
                ? `Asignar títulos (${studentsWithTitleIssue.length})`
                : 'Asignar títulos'}
            </button>
          )}
          <button
            type="button"
            onClick={openNew}
            disabled={sections.length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Matricular alumno
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, matrícula, tutor o título..."
            className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
          />
        </div>
        <select
          value={filterSection}
          onChange={(e) => setFilterSection(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
        >
          <option value="">Todos los títulos</option>
          {sortedSections.map((s) => {
            const meta = resolveTitleMeta(s, gradeMap[s.gradeId]?.name || '');
            return (
              <option key={s.id} value={s.id}>
                {gradeMap[s.gradeId]?.name || ''} · {meta.code} · {formatTitleDisplayName(s.name)}
              </option>
            );
          })}
        </select>
        <select
          value={filterGroupSection}
          onChange={(e) => setFilterGroupSection(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
        >
          <option value="">Todas las secciones (A–H)</option>
          {SECTION_LETTERS.map((letter) => (
            <option key={letter} value={letter}>
              Sección {letter}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">Matrícula</th>
              <th className="px-4 py-3">Estudiante</th>
              <th className="px-4 py-3">Grado</th>
              <th className="px-4 py-3">Sección</th>
              <th className="px-4 py-3">Título / Especialidad</th>
              <th className="px-4 py-3">Tutor / Acceso portal</th>
              <th className="px-4 py-3">Estado</th>
              <th className="px-4 py-3 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-slate-500">
                  <div className="space-y-3">
                    <p>
                      {students.length === 0
                        ? 'Aún no hay alumnos matriculados en la base de datos.'
                        : 'No se encontraron alumnos con ese criterio.'}
                    </p>
                    {students.length === 0 && onImportData && (
                      <button
                        type="button"
                        onClick={onImportData}
                        disabled={importing}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer"
                      >
                        {importing ? 'Importando alumnos...' : 'Cargar los 8 alumnos del Politécnico'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              filtered.map((st) => (
                <tr key={st.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                    {st.code}
                  </td>
                  <td className="px-4 py-3 font-medium text-[#0F2942] whitespace-nowrap">
                    {st.fullName}
                  </td>
                  <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                    {gradeMap[st.gradeId]?.name || '—'}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {st.groupSection ? (
                      <span className="inline-flex items-center justify-center rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 font-mono text-xs font-bold text-[#0F2942]">
                        {st.groupSection}
                      </span>
                    ) : (
                      <span className="text-slate-400 text-xs">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {(() => {
                      const sec = sectionMap[st.sectionId];
                      if (!sec) {
                        return (
                          <button
                            type="button"
                            onClick={() => openAssignTitlesModal(true)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-1 hover:bg-amber-100 cursor-pointer"
                          >
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Sin título asignado
                          </button>
                        );
                      }
                      const meta = resolveTitleMeta(sec, gradeMap[sec.gradeId]?.name || '');
                      const gradeMismatch = sec.gradeId !== st.gradeId;
                      return (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-[11px] font-semibold text-[#0F766E]">
                              {meta.code}
                            </span>
                            <span className="text-slate-700 font-medium">{formatTitleDisplayName(sec.name)}</span>
                          </div>
                          {gradeMismatch && (
                            <button
                              type="button"
                              onClick={() => openAssignTitlesModal(true)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:underline cursor-pointer"
                            >
                              <AlertTriangle className="h-3 w-3" />
                              Grado distinto al título ({gradeMap[sec.gradeId]?.name || '—'})
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    <div className="font-medium text-slate-700">{st.tutorName || 'Sin tutor'}</div>
                    <div className="text-slate-500">
                      {st.tutorEmail || st.studentEmail || 'Sin correo vinculado'}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                    <span className={st.status === 'Activo' ? 'text-emerald-700' : 'text-amber-700'}>
                      {st.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onPreviewStudent(st)}
                        title="Vista previa portal familiar"
                        className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 hover:text-[#0F2942] cursor-pointer"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePdf(st)}
                        disabled={exportingId === st.id}
                        title="Descargar boletín PDF"
                        className="p-1.5 rounded-md text-[#0F766E] hover:bg-teal-50 cursor-pointer disabled:opacity-50"
                      >
                        <FileDown className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(st)}
                        title="Editar"
                        className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 hover:text-[#0F2942] cursor-pointer"
                      >
                        <Edit2 className="h-4 w-4" />
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleDelete(st)}
                          title="Eliminar"
                          className="p-1.5 rounded-md text-slate-400 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Form */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-xl p-6 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#0F2942]">
                {editing ? 'Editar matrícula' : 'Matricular estudiante'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Matrícula</label>
                <input
                  type="text"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-[#0F766E] focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">Nombre completo</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nombre y apellidos"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Grado *</label>
                <select
                  value={gradeId}
                  onChange={(e) => {
                    const nextGid = e.target.value;
                    setGradeId(nextGid);
                    setSectionId('');
                  }}
                  required
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F766E] focus:outline-none"
                >
                  {sortedGrades.length === 0 && <option value="">Crea un grado primero</option>}
                  {sortedGrades.map((g) => (
                    <option key={g.id} value={g.id}>
                      {levelMap[g.levelId]?.name ? `${levelMap[g.levelId].name} · ` : ''}{g.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Sección *</label>
                <select
                  value={groupSection}
                  onChange={(e) => setGroupSection(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white font-semibold text-[#0F2942] focus:border-[#0F766E] focus:outline-none"
                >
                  <option value="">Selecciona</option>
                  {SECTION_LETTERS.map((letter) => (
                    <option key={letter} value={letter}>
                      Sección {letter}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Estado</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as StudentStatus)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F766E] focus:outline-none"
                >
                  <option value="Activo">Activo</option>
                  <option value="Retirado">Retirado</option>
                  <option value="Trasladado">Trasladado</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Título / Especialidad *</label>
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                required
                disabled={sectionsForSelectedGrade.length === 0}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F766E] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
              >
                {sectionsForSelectedGrade.length === 0 ? (
                  <option value="">No hay títulos en este grado</option>
                ) : (
                  <>
                    <option value="">Selecciona un título...</option>
                    {sectionsForSelectedGrade.map((s) => {
                      const meta = resolveTitleMeta(s, gradeMap[s.gradeId]?.name || '');
                      return (
                        <option key={s.id} value={s.id}>
                          {meta.code ? `${meta.code} · ` : ''}{formatTitleDisplayName(s.name)}
                        </option>
                      );
                    })}
                  </>
                )}
              </select>
              {gradeId && sectionsForSelectedGrade.length === 0 && (
                <p className="mt-1 text-[11px] text-amber-700">
                  Agrega primero un título o sección para este grado en Estructura → Títulos y Malla.
                </p>
              )}
            </div>

            {selectedSection && assignedCurriculum && (
              <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[#0F2942]">
                      Malla curricular del título ({gradeMap[selectedSection.gradeId]?.name || 'Grado'}{groupSection ? ` · Sección ${groupSection}` : ''})
                    </p>
                    {selectedTitleMeta && (
                      <p className="text-[11px] text-slate-600">
                        <span className="font-mono font-semibold text-[#0F766E]">{selectedTitleMeta.code}</span>
                        {' · '}
                        {selectedTitleMeta.familia}
                      </p>
                    )}
                  </div>
                  <div className="font-mono text-[11px] font-semibold text-[#0F2942] bg-white border border-teal-200 rounded-md px-2 py-1">
                    {assignedCurriculum.academic.length} acad. · {assignedCurriculum.technical.length} mód. · {assignedCurriculum.totalRaes} RA
                  </div>
                </div>

                {assignedCurriculum.academic.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold text-blue-900">
                      Materias académicas ({assignedCurriculum.academic.length})
                    </p>
                    <p className="text-[11px] text-slate-700 leading-relaxed">
                      {assignedCurriculum.academic.map((s) => s.name).join(' · ')}
                    </p>
                  </div>
                )}

                {assignedCurriculum.technical.length > 0 && (
                  <div className="space-y-1 border-t border-teal-200/70 pt-2">
                    <p className="text-[11px] font-semibold text-indigo-900">
                      Módulos técnicos y comunes ({assignedCurriculum.technical.length})
                    </p>
                    <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                      {assignedCurriculum.technical.map((m) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between gap-2 text-[11px] text-slate-700 bg-white/80 rounded border border-slate-200/80 px-2 py-1"
                        >
                          <span className="truncate">
                            <span className="font-mono font-semibold text-indigo-700 mr-1.5">
                              {m.code || m.id}
                            </span>
                            {m.name}
                          </span>
                          <span className="font-mono text-[10px] font-semibold text-indigo-700 shrink-0">
                            {m.competencies.length} RA
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {assignedCurriculum.academic.length === 0 && assignedCurriculum.technical.length === 0 && (
                  <p className="text-[11px] text-amber-800">
                    Este título aún no tiene asignaturas ni módulos asignados. Configúralos en Estructura → Títulos y Malla.
                  </p>
                )}
              </div>
            )}

            <div className="border-t border-slate-100 pt-3 space-y-3">
              <p className="text-xs font-semibold text-slate-700">
                Datos del tutor y acceso al portal web / móvil
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Nombre del tutor</label>
                  <input
                    type="text"
                    value={tutorName}
                    onChange={(e) => setTutorName(e.target.value)}
                    placeholder="Madre, padre o tutor"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Teléfono</label>
                  <input
                    type="text"
                    value={guardianPhone}
                    onChange={(e) => setGuardianPhone(e.target.value)}
                    placeholder="809-555-0000"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Correo Google del tutor</label>
                  <input
                    type="email"
                    value={tutorEmail}
                    onChange={(e) => setTutorEmail(e.target.value)}
                    placeholder="tutor@gmail.com"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Correo Google del alumno</label>
                  <input
                    type="email"
                    value={studentEmail}
                    onChange={(e) => setStudentEmail(e.target.value)}
                    placeholder="alumno@gmail.com"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving || !sectionId}
                className="rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Guardando...' : editing ? 'Guardar cambios' : 'Registrar matrícula'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Modal Asignación Masiva / Individual de Títulos */}
      {showAssignTitles && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-5xl rounded-xl bg-white border border-slate-200 shadow-xl flex flex-col max-h-[92vh] overflow-hidden">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F2942]">
                  Asignar título a alumnos registrados
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Asigna o actualiza el título técnico de cada estudiante. Las materias académicas, módulos y RA se vinculan automáticamente según el título elegido.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAssignTitles(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {sortedSections.length === 0 ? (
              <div className="p-8 text-center space-y-2 text-sm text-slate-600">
                <AlertTriangle className="h-8 w-8 text-amber-500 mx-auto" />
                <p className="font-semibold text-[#0F2942]">Aún no hay títulos registrados</p>
                <p className="text-xs text-slate-500">
                  Carga primero las mallas curriculares en <span className="font-semibold">Estructura → Catálogo oficial (9)</span> para poder asignar un título a cada alumno.
                </p>
              </div>
            ) : (
              <>
                <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setAssignFilter('all')}
                        className={`rounded-lg px-3 py-1.5 font-semibold border transition-colors cursor-pointer ${
                          assignFilter === 'all'
                            ? 'bg-[#0F2942] text-white border-[#0F2942]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        Todos ({students.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setAssignFilter('issues')}
                        className={`rounded-lg px-3 py-1.5 font-semibold border transition-colors cursor-pointer ${
                          assignFilter === 'issues'
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        Sin título o desajustado ({studentsWithTitleIssue.length})
                      </button>
                    </div>
                  </div>

                  {gradesWithStudents.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200/70">
                      <span className="text-[11px] font-semibold text-slate-500">
                        Aplicar título por grado:
                      </span>
                      {gradesWithStudents.map((g) => {
                        const gradeSecs = sortedSections.filter((s) => s.gradeId === g.id);
                        const pool = gradeSecs.length > 0 ? gradeSecs : sortedSections;
                        return (
                          <select
                            key={g.id}
                            defaultValue=""
                            onChange={(e) => {
                              handleApplyTitleToGrade(g.id, e.target.value);
                              e.target.value = '';
                            }}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 focus:border-[#0F766E] focus:outline-none max-w-[240px]"
                          >
                            <option value="">{g.name}: elegir título...</option>
                            {pool.map((s) => {
                              const meta = resolveTitleMeta(s, gradeMap[s.gradeId]?.name || '');
                              return (
                                <option key={s.id} value={s.id}>
                                  {meta.code} · {formatTitleDisplayName(s.name)}
                                </option>
                              );
                            })}
                          </select>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex-1 overflow-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <tr>
                        <th className="px-4 py-2.5">Estudiante</th>
                        <th className="px-4 py-2.5 whitespace-nowrap">Grado · Secc.</th>
                        <th className="px-4 py-2.5 whitespace-nowrap">Estado actual</th>
                        <th className="px-4 py-2.5">Título / Especialidad a asignar</th>
                        <th className="px-4 py-2.5 whitespace-nowrap text-right">Malla</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {studentsInAssignModal.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-500">
                            Todos los alumnos registrados tienen un título válido asignado para su grado.
                          </td>
                        </tr>
                      ) : (
                        studentsInAssignModal.map((st) => {
                          const currentSec = sectionMap[st.sectionId];
                          const isMissing = !currentSec;
                          const isMismatch = Boolean(currentSec && currentSec.gradeId !== st.gradeId);
                          const draftId = titleDrafts[st.id] || '';
                          const draftSec = draftId ? sectionMap[draftId] : undefined;
                          const changed = Boolean(
                            draftSec &&
                              (draftSec.id !== st.sectionId ||
                                draftSec.gradeId !== st.gradeId ||
                                draftSec.levelId !== st.levelId)
                          );
                          const matchingGradeSecs = sortedSections.filter((s) => s.gradeId === st.gradeId);
                          const otherGradeSecs = sortedSections.filter((s) => s.gradeId !== st.gradeId);
                          const summary = draftSec ? curriculumSummaryMap[draftSec.id] : null;

                          return (
                            <tr
                              key={st.id}
                              className={changed ? 'bg-teal-50/50' : 'hover:bg-slate-50/60'}
                            >
                              <td className="px-4 py-2.5">
                                <div className="font-medium text-[#0F2942]">{st.fullName}</div>
                                <div className="font-mono text-[11px] text-slate-500">{st.code}</div>
                              </td>
                              <td className="px-4 py-2.5 whitespace-nowrap text-xs text-slate-700">
                                <span>{gradeMap[st.gradeId]?.name || '—'}</span>
                                {st.groupSection && (
                                  <span className="ml-1.5 inline-flex items-center rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0F2942]">
                                    {st.groupSection}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 whitespace-nowrap text-xs">
                                {isMissing ? (
                                  <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                    Sin título
                                  </span>
                                ) : isMismatch ? (
                                  <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                    Grado distinto
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Asignado
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 min-w-[260px]">
                                <select
                                  value={draftId}
                                  onChange={(e) =>
                                    setTitleDrafts((prev) => ({
                                      ...prev,
                                      [st.id]: e.target.value,
                                    }))
                                  }
                                  className={`w-full rounded-lg border px-2.5 py-1.5 text-xs bg-white focus:border-[#0F766E] focus:outline-none ${
                                    changed
                                      ? 'border-teal-400 ring-1 ring-teal-200'
                                      : 'border-slate-300'
                                  }`}
                                >
                                  <option value="">Selecciona un título...</option>
                                  {matchingGradeSecs.length > 0 && (
                                    <optgroup label={`Títulos de ${gradeMap[st.gradeId]?.name || 'este grado'}`}>
                                      {matchingGradeSecs.map((s) => {
                                        const meta = resolveTitleMeta(s, gradeMap[s.gradeId]?.name || '');
                                        return (
                                          <option key={s.id} value={s.id}>
                                            {meta.code} · {formatTitleDisplayName(s.name)}
                                          </option>
                                        );
                                      })}
                                    </optgroup>
                                  )}
                                  {otherGradeSecs.length > 0 && (
                                    <optgroup label="Otros grados (actualiza el grado del alumno)">
                                      {otherGradeSecs.map((s) => {
                                        const meta = resolveTitleMeta(s, gradeMap[s.gradeId]?.name || '');
                                        return (
                                          <option key={s.id} value={s.id}>
                                            {gradeMap[s.gradeId]?.name || ''} · {meta.code} · {formatTitleDisplayName(s.name)}
                                          </option>
                                        );
                                      })}
                                    </optgroup>
                                  )}
                                </select>
                              </td>
                              <td className="px-4 py-2.5 whitespace-nowrap text-right font-mono text-[11px] text-slate-600">
                                {summary
                                  ? `${summary.academic} acad. · ${summary.technical} mód. · ${summary.totalRaes} RA`
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
                  <div className="text-xs text-slate-600">
                    <span className="font-semibold text-[#0F2942]">{students.length}</span> alumnos registrados
                    {' · '}
                    <span className="font-semibold text-[#0F766E]">
                      {pendingTitleChanges.length} cambio(s) por guardar
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAssignTitles(false)}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveTitles}
                      disabled={savingTitles || pendingTitleChanges.length === 0}
                      className="rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer"
                    >
                      {savingTitles
                        ? 'Guardando títulos...'
                        : `Guardar asignaciones (${pendingTitleChanges.length})`}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
