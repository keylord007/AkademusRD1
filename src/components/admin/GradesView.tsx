import React, { useEffect, useMemo, useState } from 'react';
import { serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit2,
  Lock,
  Save,
  Search,
  X,
} from 'lucide-react';
import {
  db,
  handleFirestoreError,
  OperationType,
  schoolDocRef,
  schoolPath,
} from '../../lib/firebase';
import {
  AcademicSubjectRow,
  TechModuleSummaryData,
  buildAcademicSubjectRow,
  buildTechModuleData,
  getStudentAttendancePct,
  raMetaPeriodId,
} from '../../lib/gradeMath';
import {
  formatTitleDisplayName,
  getSplitSubjectsForStudent,
  resolveTitleMeta,
} from '../../lib/curriculum';
import {
  AttendanceRecord,
  COMP_META,
  FIELD_LIMITS,
  Grade,
  GradeEntry,
  SchoolSettings,
  Section,
  SECTION_LETTERS,
  Student,
  Subject,
  SubjectKind,
  calcCompletivoCC,
  calcExtraordinarioCE,
  calcPeriodEffective,
  calcRaeStatusMax,
  clampScore,
  toSubjectAccessKey,
} from '../../types';

interface GradesViewProps {
  schoolId: string;
  uid: string;
  school: SchoolSettings;
  grades: Grade[];
  sections: Section[];
  subjects: Subject[];
  students: Student[];
  gradeEntries: GradeEntry[];
  attendanceRecords: AttendanceRecord[];
  isRestrictedTeacher?: boolean;
  assignedSubjectKeys?: string[];
  onNotify: (msg: string) => void;
}

interface AcademicEditDraft {
  row: AcademicSubjectRow;
  matrix: Array<{
    compId: string;
    name: string;
    p1: string;
    rp1: string;
    p2: string;
    rp2: string;
    p3: string;
    rp3: string;
    p4: string;
    rp4: string;
  }>;
  ec: string;
  ee: string;
  es: string;
}

interface TechRaeDraftItem {
  compId: string;
  maxScore: string;
  op1: string;
  op2: string;
  op3: string;
}

function parseOptionalInput(val: string, max = 100): number | null {
  const t = val.trim();
  if (t === '') return null;
  const n = parseFloat(t);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(max, Math.round(n * 10) / 10));
}

function numToStr(n: number | null): string {
  return n === null || n === undefined ? '' : String(n);
}

export const GradesView: React.FC<GradesViewProps> = ({
  schoolId,
  uid,
  school,
  grades,
  sections,
  subjects,
  students,
  gradeEntries,
  attendanceRecords,
  isRestrictedTeacher = false,
  assignedSubjectKeys = [],
  onNotify,
}) => {
  const passing = Number(school.passingScore) || 70;
  const assignedKeySet = useMemo(() => new Set(assignedSubjectKeys), [assignedSubjectKeys]);
  const canEditSubject = (sectionId: string, subjectId: string) =>
    !isRestrictedTeacher || assignedKeySet.has(toSubjectAccessKey(sectionId, subjectId));

  const [kindFilter, setKindFilter] = useState<SubjectKind>('academica');
  const [gradeFilter, setGradeFilter] = useState('');
  const [titleFilter, setTitleFilter] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [studentId, setStudentId] = useState('');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [editDraft, setEditDraft] = useState<AcademicEditDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const pInputRefs = React.useRef<Record<string, HTMLInputElement | null>>({});
  const rpInputRefs = React.useRef<Record<string, HTMLInputElement | null>>({});

  // Per-module technical RAE drafts keyed by module subjectId
  const [techDrafts, setTechDrafts] = useState<Record<string, Record<string, TechRaeDraftItem>>>({});
  const [savingModuleId, setSavingModuleId] = useState<string | null>(null);

  const sectionMap = useMemo(
    () => Object.fromEntries(sections.map((s) => [s.id, s])),
    [sections]
  );
  const gradeMap = useMemo(
    () => Object.fromEntries(grades.map((g) => [g.id, g])),
    [grades]
  );

  const sortedGrades = useMemo(
    () =>
      [...grades].sort((a, b) =>
        (a.order ?? 0) !== (b.order ?? 0)
          ? (a.order ?? 0) - (b.order ?? 0)
          : a.name.localeCompare(b.name)
      ),
    [grades]
  );

  const activeStudents = useMemo(
    () =>
      students
        .filter((s) => s.status === 'Activo')
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [students]
  );

  const titleOptions = useMemo(() => {
    const base = gradeFilter
      ? sections.filter((sec) => sec.gradeId === gradeFilter)
      : sections;
    return [...base].sort((a, b) =>
      formatTitleDisplayName(a.name).localeCompare(formatTitleDisplayName(b.name))
    );
  }, [sections, gradeFilter]);

  const studentsByGradeAndTitle = useMemo(
    () =>
      activeStudents.filter((st) => {
        if (gradeFilter && st.gradeId !== gradeFilter) return false;
        if (titleFilter === '__NONE__') {
          if (st.sectionId && sectionMap[st.sectionId]) return false;
        } else if (titleFilter && st.sectionId !== titleFilter) {
          return false;
        }
        return true;
      }),
    [activeStudents, gradeFilter, titleFilter, sectionMap]
  );

  const hasUntypedTitleStudents = useMemo(
    () =>
      activeStudents.some(
        (st) => (!gradeFilter || st.gradeId === gradeFilter) && (!st.sectionId || !sectionMap[st.sectionId])
      ),
    [activeStudents, gradeFilter, sectionMap]
  );

  const groupSectionOptions = useMemo(() => {
    const set = new Set<string>(SECTION_LETTERS);
    studentsByGradeAndTitle.forEach((st) => {
      const grp = st.groupSection?.trim();
      if (grp) set.add(grp);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [studentsByGradeAndTitle]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return studentsByGradeAndTitle.filter((st) => {
      if (groupFilter === '__NONE__') {
        if (st.groupSection?.trim()) return false;
      } else if (groupFilter && (st.groupSection?.trim() || '') !== groupFilter) {
        return false;
      }
      if (!q) return true;
      return (
        st.fullName.toLowerCase().includes(q) ||
        st.code.toLowerCase().includes(q)
      );
    });
  }, [studentsByGradeAndTitle, groupFilter, studentSearch]);

  const hasAnyStudentFilter = !!(gradeFilter || titleFilter || groupFilter || studentSearch.trim());

  const clearStudentFilters = () => {
    setGradeFilter('');
    setTitleFilter('');
    setGroupFilter('');
    setStudentSearch('');
  };

  useEffect(() => {
    if (!filteredStudents.some((s) => s.id === studentId)) {
      setStudentId(filteredStudents[0]?.id || '');
    }
  }, [filteredStudents, studentId]);

  const activeStudent = filteredStudents.find((s) => s.id === studentId) || null;
  const activeSection = activeStudent ? sectionMap[activeStudent.sectionId] || null : null;
  const activeTitleMeta = useMemo(
    () =>
      activeSection
        ? resolveTitleMeta(activeSection, gradeMap[activeSection.gradeId]?.name || '')
        : null,
    [activeSection, gradeMap]
  );
  const studentAttPct = useMemo(
    () => (activeStudent ? getStudentAttendancePct(activeStudent.id, attendanceRecords) : null),
    [activeStudent, attendanceRecords]
  );

  const { academic: academicSubjects, technical: technicalSubjects } = useMemo(
    () =>
      activeStudent
        ? getSplitSubjectsForStudent(
            activeStudent,
            sectionMap[activeStudent.sectionId],
            subjects
          )
        : { academic: [], technical: [] },
    [subjects, activeStudent, sectionMap]
  );

  const academicRows = useMemo(() => {
    if (!activeStudent) return [];
    const q = search.trim().toLowerCase();
    return academicSubjects
      .map((sub) =>
        buildAcademicSubjectRow(activeStudent, sub, gradeEntries, studentAttPct, passing)
      )
      .filter((r) => {
        if (!q) return true;
        return (
          r.subject.name.toLowerCase().includes(q) ||
          r.subject.code.toLowerCase().includes(q)
        );
      });
  }, [activeStudent, academicSubjects, gradeEntries, studentAttPct, passing, search]);

  const techModules: TechModuleSummaryData[] = useMemo(() => {
    if (!activeStudent) return [];
    return technicalSubjects.map((sub) =>
      buildTechModuleData(activeStudent, sub, gradeEntries, studentAttPct)
    );
  }, [activeStudent, technicalSubjects, gradeEntries, studentAttPct]);

  // Sync technical RAE drafts when student or module data updates
  useEffect(() => {
    const next: Record<string, Record<string, TechRaeDraftItem>> = {};
    techModules.forEach((mod) => {
      const modMap: Record<string, TechRaeDraftItem> = {};
      mod.raes.forEach((ra) => {
        modMap[ra.compId] = {
          compId: ra.compId,
          maxScore: String(ra.maxScore),
          op1: numToStr(ra.op1),
          op2: numToStr(ra.op2),
          op3: numToStr(ra.op3),
        };
      });
      next[mod.subject.id] = modMap;
    });
    setTechDrafts(next);
  }, [techModules]);

  const kpis = useMemo(() => {
    const total = academicRows.length;
    const aprobadas = academicRows.filter((r) => r.status === 'Aprobado').length;
    const compExtra = academicRows.filter(
      (r) =>
        r.status === 'Completivo' ||
        r.status === 'Extraordinario' ||
        r.status === 'Especial'
    ).length;
    const reprobRI = academicRows.filter((r) => r.status === 'Reprobado (RI)').length;
    const withCF = academicRows.filter((r) => r.hasAllPeriods);
    const avgCF = withCF.length
      ? Math.round(withCF.reduce((s, r) => s + r.cf, 0) / withCF.length)
      : null;
    return { total, aprobadas, compExtra, reprobRI, avgCF };
  }, [academicRows]);

  const openAcademicEditor = (row: AcademicSubjectRow) => {
    if (!activeStudent || !canEditSubject(activeStudent.sectionId, row.subject.id)) {
      onNotify('Solo puedes editar calificaciones de las materias o módulos que impartes.');
      return;
    }
    setEditDraft({
      row,
      matrix: row.competencies.map((c) => ({
        compId: c.compId,
        name: c.name,
        p1: numToStr(c.p1),
        rp1: numToStr(c.rp1),
        p2: numToStr(c.p2),
        rp2: numToStr(c.rp2),
        p3: numToStr(c.p3),
        rp3: numToStr(c.rp3),
        p4: numToStr(c.p4),
        rp4: numToStr(c.rp4),
      })),
      ec: numToStr(row.exCompletivo),
      ee: numToStr(row.exExtraordinario),
      es: numToStr(row.exEspecial),
    });
  };

  // Live calculations inside academic edit modal
  const editPreview = useMemo(() => {
    if (!editDraft) return null;
    const periodFields = ['p1', 'p2', 'p3', 'p4'] as const;
    const periodComplete = periodFields.map((pf) =>
      editDraft.matrix.length > 0 &&
      editDraft.matrix.every((m) => {
        const v = parseOptionalInput(m[pf]);
        return v !== null && v > 0;
      })
    );
    const periodsEnteredCount = periodComplete.filter(Boolean).length;
    const hasAllPeriods = editDraft.matrix.length > 0 && periodsEnteredCount === 4;

    const compAvgs = editDraft.matrix.map((m) => {
      const pairs = [
        [parseOptionalInput(m.p1), parseOptionalInput(m.rp1)],
        [parseOptionalInput(m.p2), parseOptionalInput(m.rp2)],
        [parseOptionalInput(m.p3), parseOptionalInput(m.rp3)],
        [parseOptionalInput(m.p4), parseOptionalInput(m.rp4)],
      ] as const;
      const eff = pairs
        .map(([p, rp]) => (p === null || p <= 0 ? null : calcPeriodEffective(p, rp, passing)));
      const allFour = eff.length === 4 && eff.every((v): v is number => v !== null);
      return allFour ? Math.round((eff as number[]).reduce((a, b) => a + b, 0) / 4) : 0;
    });

    const cf = hasAllPeriods
      ? Math.round(compAvgs.reduce((a, b) => a + b, 0) / compAvgs.length)
      : null;
    const ecVal = parseOptionalInput(editDraft.ec);
    const eeVal = parseOptionalInput(editDraft.ee);
    const esVal = parseOptionalInput(editDraft.es);
    const canTakeComp = hasAllPeriods && cf !== null && cf < passing;
    const cc = canTakeComp && ecVal !== null ? calcCompletivoCC(cf, ecVal) : null;
    const canTakeExtra = canTakeComp && (cc === null || cc < passing);
    const ce = canTakeExtra && eeVal !== null ? calcExtraordinarioCE(cf, eeVal) : null;
    const canTakeEsp = canTakeExtra && (ce === null || ce < passing);

    return {
      compAvgs,
      periodComplete,
      periodsEnteredCount,
      hasAllPeriods,
      cf,
      ecVal,
      eeVal,
      esVal,
      cc,
      ce,
      canTakeComp,
      canTakeExtra,
      canTakeEsp,
    };
  }, [editDraft, passing]);

  const upsertGradeEntry = (
    batch: ReturnType<typeof writeBatch>,
    student: Student,
    subject: Subject,
    periodId: string,
    competencyScores: Record<string, number>,
    finalScore: number,
    comment = ''
  ) => {
    const entryId = `${student.id}_${subject.id}_${periodId}`.replace(/[^a-zA-Z0-9_-]/g, '');
    const existing = gradeEntries.find((g) => g.id === entryId);
    const ref = schoolDocRef(schoolId, 'gradeEntries', entryId);
    const now = serverTimestamp();

    if (existing) {
      batch.update(ref, {
        studentName: student.fullName.slice(0, FIELD_LIMITS.nameLong),
        subjectName: subject.name.slice(0, 100),
        competencyScores,
        finalScore: clampScore(finalScore),
        comment: comment.slice(0, FIELD_LIMITS.comment),
        tutorEmail: student.tutorEmail,
        studentEmail: student.studentEmail,
        updatedAt: now,
      });
    } else {
      batch.set(ref, {
        studentId: student.id,
        studentName: student.fullName.slice(0, FIELD_LIMITS.nameLong),
        sectionId: student.sectionId,
        gradeId: student.gradeId,
        subjectId: subject.id,
        subjectName: subject.name.slice(0, 100),
        periodId,
        competencyScores,
        finalScore: clampScore(finalScore),
        comment: comment.slice(0, FIELD_LIMITS.comment),
        tutorEmail: student.tutorEmail,
        studentEmail: student.studentEmail,
        ownerId: uid,
        createdAt: now,
        updatedAt: now,
      });
    }
  };

  const handleSaveAcademic = async () => {
    if (!editDraft || !editPreview || !activeStudent) return;
    if (!canEditSubject(activeStudent.sectionId, editDraft.row.subject.id)) {
      onNotify('No tienes permiso para modificar las calificaciones de esta asignatura.');
      return;
    }
    setSaving(true);
    try {
      const batch = writeBatch(db);
      const subject = editDraft.row.subject;
      const periodKeys = ['P1', 'P2', 'P3', 'P4'] as const;

      periodKeys.forEach((pid, pIdx) => {
        const compScores: Record<string, number> = {};
        const effectiveList: number[] = [];
        const rpNotes: string[] = [];

        editDraft.matrix.forEach((m, cIdx) => {
          const pField = (['p1', 'p2', 'p3', 'p4'] as const)[pIdx];
          const rpField = (['rp1', 'rp2', 'rp3', 'rp4'] as const)[pIdx];
          const pVal = parseOptionalInput(m[pField]);
          const rpVal = parseOptionalInput(m[rpField]);
          if (pVal !== null && pVal > 0) {
            compScores[m.compId] = pVal;
            effectiveList.push(calcPeriodEffective(pVal, rpVal, passing));
            if (pVal < passing && rpVal !== null && rpVal > 0) {
              compScores[`RP_${cIdx + 1}`] = rpVal;
              rpNotes.push(`C${cIdx + 1} RP: ${rpVal}`);
            }
          }
        });

        const entryId = `${activeStudent.id}_${subject.id}_${pid}`.replace(/[^a-zA-Z0-9_-]/g, '');
        const hasExisting = gradeEntries.some((g) => g.id === entryId);
        if (Object.keys(compScores).length === 0 && !hasExisting) {
          return;
        }

        const periodFinal = effectiveList.length
          ? Math.round(effectiveList.reduce((a, b) => a + b, 0) / effectiveList.length)
          : 0;

        upsertGradeEntry(
          batch,
          activeStudent,
          subject,
          pid,
          compScores,
          periodFinal,
          rpNotes.join(', ')
        );
      });

      // Save Completivo / Extraordinario / Especial meta entry only when all 4 periods are entered
      const finalEntryId = `${activeStudent.id}_${subject.id}_FINAL`.replace(/[^a-zA-Z0-9_-]/g, '');
      const hasExistingFinal = gradeEntries.some((g) => g.id === finalEntryId);
      if (editPreview.hasAllPeriods && editPreview.cf !== null) {
        const metaScores: Record<string, number> = {};
        if (editPreview.canTakeComp && editPreview.ecVal !== null) metaScores.EC = editPreview.ecVal;
        if (editPreview.canTakeExtra && editPreview.eeVal !== null) metaScores.EE = editPreview.eeVal;
        if (editPreview.canTakeEsp && editPreview.esVal !== null) metaScores.ES = editPreview.esVal;
        upsertGradeEntry(
          batch,
          activeStudent,
          subject,
          'FINAL',
          metaScores,
          editPreview.cf,
          ''
        );
      } else if (hasExistingFinal) {
        upsertGradeEntry(batch, activeStudent, subject, 'FINAL', {}, 0, '');
      }

      await batch.commit();
      setEditDraft(null);
      onNotify(`Calificaciones de ${subject.name} actualizadas en tiempo real.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'gradeEntries'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTechModule = async (mod: TechModuleSummaryData) => {
    if (!activeStudent) return;
    if (!canEditSubject(activeStudent.sectionId, mod.subject.id)) {
      onNotify('No tienes permiso para modificar las calificaciones de este módulo.');
      return;
    }
    const modDraft = techDrafts[mod.subject.id];
    if (!modDraft) return;
    setSavingModuleId(mod.subject.id);

    try {
      const batch = writeBatch(db);
      const summaryScores: Record<string, number> = {};
      const pctValues: number[] = [];
      let achievedCount = 0;

      mod.raes.forEach((ra) => {
        const d = modDraft[ra.compId];
        const maxNum = Math.max(1, Math.min(100, parseOptionalInput(d?.maxScore ?? '100', 100) ?? 100));
        const op1 = parseOptionalInput(d?.op1 ?? '', maxNum);
        const op2 = parseOptionalInput(d?.op2 ?? '', maxNum);
        const op3 = parseOptionalInput(d?.op3 ?? '', maxNum);
        const vals = [op1, op2, op3].filter((v): v is number => v !== null);
        const best = vals.length > 0 ? Math.max(...vals) : 0;

        summaryScores[ra.compId] = best;
        const pct = Math.min(100, Math.round((best / maxNum) * 100));
        pctValues.push(pct);
        if (calcRaeStatusMax(best, maxNum) === 'Logrado') achievedCount += 1;

        const metaMap: Record<string, number> = { max: maxNum };
        if (op1 !== null) metaMap.op1 = op1;
        if (op2 !== null) metaMap.op2 = op2;
        if (op3 !== null) metaMap.op3 = op3;

        upsertGradeEntry(
          batch,
          activeStudent,
          mod.subject,
          raMetaPeriodId(ra.compId),
          metaMap,
          pct,
          ''
        );
      });

      const pctAchieved = mod.raes.length
        ? Math.round((achievedCount / mod.raes.length) * 100)
        : 0;
      const summaryComment =
        achievedCount === mod.raes.length && mod.raes.length > 0
          ? 'Todos los RA logrados.'
          : `${achievedCount} de ${mod.raes.length} RA logrados.`;

      upsertGradeEntry(
        batch,
        activeStudent,
        mod.subject,
        'P1',
        summaryScores,
        pctAchieved,
        summaryComment
      );

      await batch.commit();
      onNotify(`Módulo técnico ${mod.subject.code || mod.subject.name} guardado (${achievedCount}/${mod.raes.length} RA logrados).`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'gradeEntries'));
    } finally {
      setSavingModuleId(null);
    }
  };

  const statusTextClass = (status: AcademicSubjectRow['status']) => {
    switch (status) {
      case 'Aprobado':
        return 'text-emerald-800';
      case 'Completivo':
        return 'text-purple-800';
      case 'Extraordinario':
        return 'text-orange-800';
      case 'Especial':
        return 'text-blue-800';
      case 'Reprobado':
      case 'Reprobado (RI)':
        return 'text-red-800';
      default:
        return 'text-slate-600';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Student Selector + Segmented Switch */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0F2942]">
            {kindFilter === 'academica'
              ? 'Calificaciones de Asignaturas Académicas'
              : 'Evaluación Técnica por RAE'}
          </h2>
          <p className="text-sm text-slate-600">
            {activeStudent ? (
              <>
                {activeStudent.fullName} · {gradeMap[activeStudent.gradeId]?.name || '—'}
                {activeStudent.groupSection ? ` · Sección ${activeStudent.groupSection}` : ''} ·{' '}
                {activeSection ? (
                  <>
                    {activeTitleMeta?.code ? (
                      <span className="font-mono font-semibold text-[#0F766E] mr-1">
                        {activeTitleMeta.code}
                      </span>
                    ) : null}
                    {formatTitleDisplayName(activeSection.name)}
                  </>
                ) : (
                  <span className="text-amber-700 font-medium">Sin título asignado</span>
                )}{' '}
                · <span className="font-mono text-slate-700">{activeStudent.code}</span>
              </>
            ) : (
              'Selecciona un estudiante matriculado para gestionar sus calificaciones.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70">
            <button
              type="button"
              onClick={() => setKindFilter('academica')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                kindFilter === 'academica'
                  ? 'bg-white text-[#0F2942] shadow-sm'
                  : 'text-slate-600 hover:text-[#0F2942]'
              }`}
            >
              Asignaturas académicas{activeStudent ? ` (${academicSubjects.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setKindFilter('tecnica')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                kindFilter === 'tecnica'
                  ? 'bg-white text-[#0F766E] shadow-sm'
                  : 'text-slate-600 hover:text-[#0F2942]'
              }`}
            >
              Módulos técnicos (RAE){activeStudent ? ` (${technicalSubjects.length})` : ''}
            </button>
          </div>
        </div>
      </div>

      {/* Cascading Student Search Bar: Grado, Título, Sección, Nombre/Matrícula */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[#0F2942]">
            Buscar estudiante por grado, título y sección
            <span className="ml-2 font-mono font-normal text-slate-500">
              ({filteredStudents.length} {filteredStudents.length === 1 ? 'resultado' : 'resultados'})
            </span>
          </p>
          {hasAnyStudentFilter && (
            <button
              type="button"
              onClick={clearStudentFilters}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-3 w-3" />
              Limpiar filtros
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600">Grado</span>
            <select
              value={gradeFilter}
              onChange={(e) => {
                const nextGrade = e.target.value;
                setGradeFilter(nextGrade);
                if (
                  titleFilter &&
                  titleFilter !== '__NONE__' &&
                  nextGrade &&
                  sectionMap[titleFilter]?.gradeId !== nextGrade
                ) {
                  setTitleFilter('');
                }
                setGroupFilter('');
              }}
              aria-label="Filtrar por grado"
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-[#0F2942] focus:border-[#0F766E] focus:outline-none"
            >
              <option value="">Todos los grados</option>
              {sortedGrades.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600">Título</span>
            <select
              value={titleFilter}
              onChange={(e) => {
                setTitleFilter(e.target.value);
                setGroupFilter('');
              }}
              aria-label="Filtrar por título"
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-[#0F2942] focus:border-[#0F766E] focus:outline-none"
            >
              <option value="">Todos los títulos</option>
              {titleOptions.map((sec) => {
                const meta = resolveTitleMeta(sec, gradeMap[sec.gradeId]?.name || '');
                return (
                  <option key={sec.id} value={sec.id}>
                    {meta?.code ? `${meta.code} · ` : ''}{formatTitleDisplayName(sec.name)}
                    {!gradeFilter && gradeMap[sec.gradeId]?.name ? ` (${gradeMap[sec.gradeId].name})` : ''}
                  </option>
                );
              })}
              {hasUntypedTitleStudents && <option value="__NONE__">Sin título asignado</option>}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600">Sección</span>
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              aria-label="Filtrar por sección"
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-[#0F2942] focus:border-[#0F766E] focus:outline-none"
            >
              <option value="">Todas las secciones</option>
              {groupSectionOptions.map((grp) => (
                <option key={grp} value={grp}>
                  Sección {grp}
                </option>
              ))}
              {studentsByGradeAndTitle.some((st) => !st.groupSection?.trim()) && (
                <option value="__NONE__">Sin sección</option>
              )}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600">Buscar alumno</span>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Nombre o matrícula..."
                aria-label="Buscar estudiante por nombre o matrícula"
                className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 py-2 text-xs text-[#0F2942] focus:border-[#0F766E] focus:outline-none"
              />
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600">Estudiante</span>
            <select
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              aria-label="Seleccionar estudiante"
              className="w-full rounded-lg border border-teal-300 bg-teal-50/40 px-2.5 py-2 text-xs font-semibold text-[#0F2942] focus:border-[#0F766E] focus:bg-white focus:outline-none"
            >
              {filteredStudents.length === 0 && (
                <option value="">
                  {activeStudents.length === 0 ? 'Sin alumnos matriculados' : 'Sin coincidencias'}
                </option>
              )}
              {filteredStudents.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.fullName}{st.groupSection ? ` · Sec. ${st.groupSection}` : ''} ({st.code})
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {isRestrictedTeacher && (
        <div
          className={`rounded-xl border p-3.5 flex items-start gap-3 text-xs leading-relaxed ${
            assignedKeySet.size > 0
              ? 'border-blue-200 bg-blue-50 text-blue-950'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <Lock
            className={`h-4 w-4 shrink-0 mt-0.5 ${
              assignedKeySet.size > 0 ? 'text-blue-700' : 'text-amber-700'
            }`}
          />
          <p>
            {assignedKeySet.size > 0
              ? 'Permisos de docente: solo puedes registrar y editar calificaciones de las materias o módulos que impartes.'
              : 'Aún no tienes materias ni módulos asignados. Solicita al administrador vincular tus asignaturas en Personal.'}
          </p>
        </div>
      )}

      {activeStudent && (!activeSection || activeSection.gradeId !== activeStudent.gradeId) && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 flex items-start gap-3 text-xs text-amber-950 leading-relaxed">
          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
          <p>
            {!activeSection
              ? 'Este estudiante aún no tiene un título asignado. Asígnalo manualmente en Matrícula → Asignar títulos para mostrar exactamente sus asignaturas y módulos.'
              : `El título asignado (${formatTitleDisplayName(activeSection.name)}) pertenece a ${gradeMap[activeSection.gradeId]?.name || 'otro grado'}. Verifica su asignación en Matrícula → Asignar títulos.`}
          </p>
        </div>
      )}

      {!activeStudent ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 space-y-3">
          <p>
            {activeStudents.length === 0
              ? 'Aún no hay alumnos activos matriculados. Regístralos o impórtalos en la pestaña Matrícula.'
              : 'No hay estudiantes que coincidan con los filtros de grado, título, sección o búsqueda.'}
          </p>
          {activeStudents.length > 0 && hasAnyStudentFilter && (
            <button
              type="button"
              onClick={clearStudentFilters}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2942] hover:bg-slate-50 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              Limpiar filtros
            </button>
          )}
        </div>
      ) : kindFilter === 'academica' ? (
        /* ==================== ACADEMIC MATRIX VIEW ==================== */
        <div className="space-y-5">
          {/* 4-column KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Aprobadas</p>
              <p className="mt-1 font-mono tabular-nums text-2xl font-bold text-emerald-800">
                {kpis.aprobadas} / {kpis.total}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Completivo / Extraord.</p>
              <p className="mt-1 font-mono tabular-nums text-2xl font-bold text-purple-800">
                {kpis.compExtra}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Promedio C.F.</p>
              <p className="mt-1 font-mono tabular-nums text-2xl font-bold text-[#0F2942]">
                {kpis.avgCF !== null ? kpis.avgCF : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Reprobado inasistencia</p>
              <p className="mt-1 font-mono tabular-nums text-2xl font-bold text-red-800">
                {kpis.reprobRI}
              </p>
            </div>
          </div>

          {/* Search toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="relative w-full sm:w-80">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Buscar asignatura o código..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 py-1.5 text-xs focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
            </div>
            <p className="text-xs text-slate-500">
              Nota mínima aprobatoria: <strong className="font-mono text-slate-800">{passing}</strong> pts · Asistencia actual:{' '}
              <strong className="font-mono text-slate-800">
                {studentAttPct !== null ? `${studentAttPct}%` : '—'}
              </strong>
            </p>
          </div>

          {/* Academic Matrix Table */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200">
                    <th className="py-3 px-2 w-8 text-center" aria-label="Detalle" />
                    <th className="py-3 px-3 min-w-[180px]">Asignatura</th>
                    {COMP_META.map((cm) => {
                      const bgMap: Record<string, string> = {
                        blue: 'bg-blue-50/70 text-blue-800',
                        purple: 'bg-purple-50/70 text-purple-800',
                        amber: 'bg-amber-50/70 text-amber-800',
                        emerald: 'bg-emerald-50/70 text-emerald-800',
                      };
                      return (
                        <th
                          key={cm.id}
                          title={cm.full}
                          className={`py-2.5 px-2 text-center border-l border-slate-200 min-w-[92px] ${bgMap[cm.tone]}`}
                        >
                          <div className="text-[10px] font-bold tracking-wide">{cm.code}</div>
                          <div className="text-[10px] font-medium text-slate-700 truncate">{cm.short}</div>
                        </th>
                      );
                    })}
                    <th
                      className="py-3 px-2 text-center bg-teal-100/80 text-teal-950 font-bold border-x border-slate-300 min-w-[56px]"
                      title="Calificación Final (C.F.)"
                    >
                      C.F.
                    </th>
                    <th className="py-2 px-1.5 text-center bg-purple-50/60 text-purple-950 font-medium text-[10px] min-w-[50px]">50% C.F.</th>
                    <th className="py-2 px-1.5 text-center bg-purple-50/60 text-purple-950 font-medium text-[10px] min-w-[52px]">Ex. Comp.</th>
                    <th className="py-2 px-1.5 text-center bg-purple-50/60 text-purple-950 font-medium text-[10px] min-w-[50px]">50% Ex.</th>
                    <th className="py-2 px-1.5 text-center bg-purple-100/80 text-purple-950 font-bold border-r border-slate-300 min-w-[52px]">C.C.F.</th>
                    <th className="py-2 px-1.5 text-center bg-orange-50/60 text-orange-950 font-medium text-[10px] min-w-[50px]">30% C.F.</th>
                    <th className="py-2 px-1.5 text-center bg-orange-50/60 text-orange-950 font-medium text-[10px] min-w-[52px]">Ex. Extra.</th>
                    <th className="py-2 px-1.5 text-center bg-orange-50/60 text-orange-950 font-medium text-[10px] min-w-[50px]">70% Ex.</th>
                    <th className="py-2 px-1.5 text-center bg-orange-100/80 text-orange-950 font-bold border-r border-slate-300 min-w-[52px]">C.E.F.</th>
                    <th className="py-2 px-1.5 text-center bg-blue-100/80 text-blue-950 font-bold border-r border-slate-300 min-w-[46px]" title="Evaluación Especial">C.E.</th>
                    <th className="py-3 px-2 text-center min-w-[56px]">Asist.</th>
                    <th className="py-3 px-2.5 text-center min-w-[96px]">Estado final</th>
                    <th className="py-3 px-2.5 text-center min-w-[74px]">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {academicRows.length === 0 ? (
                    <tr>
                      <td colSpan={18} className="px-4 py-10 text-center text-slate-500">
                        No se encontraron asignaturas académicas para este grado.
                      </td>
                    </tr>
                  ) : (
                    academicRows.map((row) => {
                      const isOpen = !!expanded[row.subject.id];
                      const needsComp = row.hasAllPeriods && row.cf < passing;
                      const needsExtra = needsComp && (row.cc === null || row.cc < passing);
                      const needsEsp = needsExtra && (row.ce === null || row.ce < passing);

                      return (
                        <React.Fragment key={row.subject.id}>
                          <tr
                            className={`transition-colors ${
                              isOpen
                                ? 'bg-teal-50/85 hover:bg-teal-50 border-t border-teal-200'
                                : 'hover:bg-slate-50/90'
                            }`}
                          >
                            <td className={`py-2.5 px-2 text-center ${isOpen ? 'border-l-4 border-l-[#0F766E]' : ''}`}>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpanded((prev) => ({
                                    ...prev,
                                    [row.subject.id]: !prev[row.subject.id],
                                  }))
                                }
                                title="Ver detalle P1–P4 y RP"
                                className={`p-1 rounded transition-colors cursor-pointer ${
                                  isOpen
                                    ? 'bg-[#0F766E] text-white hover:bg-[#0D625B]'
                                    : 'text-slate-500 hover:text-[#0F766E] hover:bg-slate-100'
                                }`}
                              >
                                {isOpen ? (
                                  <ChevronDown className="h-4 w-4" />
                                ) : (
                                  <ChevronRight className="h-4 w-4" />
                                )}
                              </button>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className={`font-semibold ${isOpen ? 'text-[#0F766E] font-bold' : 'text-[#0F2942]'}`}>
                                {row.subject.name}
                              </div>
                              <div className={`text-[11px] font-mono ${isOpen ? 'text-teal-800/80' : 'text-slate-500'}`}>
                                {row.subject.code}
                              </div>
                            </td>
                            {[0, 1, 2, 3].map((i) => {
                              const comp = row.competencies[i];
                              const hasAllComp = !!comp?.hasAllPeriods;
                              const avg = hasAllComp ? comp.avg : 0;
                              const failingCell = hasAllComp && avg > 0 && avg < passing;
                              return (
                                <td
                                  key={i}
                                  className="py-2.5 px-2 text-center font-mono tabular-nums font-semibold border-l border-slate-100"
                                >
                                  <span className={!hasAllComp ? 'text-slate-400' : failingCell ? 'text-red-700' : 'text-[#0F2942]'}>
                                    {hasAllComp ? avg : '—'}
                                  </span>
                                </td>
                              );
                            })}
                            <td
                              title={row.hasAllPeriods ? 'Calificación Final' : undefined}
                              className={`py-2.5 px-2 text-center font-mono tabular-nums font-bold text-sm border-x border-slate-300 ${
                                !row.hasAllPeriods
                                  ? 'bg-slate-50 text-slate-400'
                                  : row.cf >= passing
                                    ? 'bg-teal-100/70 text-teal-950'
                                    : 'bg-red-100/80 text-red-900'
                              }`}
                            >
                              {row.hasAllPeriods ? row.cf : ''}
                            </td>
                            <td className="py-2.5 px-1.5 text-center font-mono tabular-nums bg-purple-50/25 text-slate-700">
                              {needsComp ? Math.round(row.cf * 0.5) : '—'}
                            </td>
                            <td className="py-2.5 px-1.5 text-center font-mono tabular-nums bg-purple-50/25 font-semibold text-purple-900">
                              {needsComp && row.exCompletivo !== null ? row.exCompletivo : '—'}
                            </td>
                            <td className="py-2.5 px-1.5 text-center font-mono tabular-nums bg-purple-50/25 text-purple-900">
                              {needsComp && row.exCompletivo !== null ? Math.round(row.exCompletivo * 0.5) : '—'}
                            </td>
                            <td
                              className={`py-2.5 px-1.5 text-center font-mono tabular-nums font-bold border-r border-slate-300 ${
                                needsComp && row.cc !== null
                                  ? row.cc >= passing
                                    ? 'bg-purple-100/80 text-purple-950'
                                    : 'bg-red-100/80 text-red-900'
                                  : 'bg-slate-50 text-slate-400'
                              }`}
                            >
                              {needsComp && row.cc !== null ? row.cc : '—'}
                            </td>
                            <td className="py-2.5 px-1.5 text-center font-mono tabular-nums bg-orange-50/25 text-slate-700">
                              {needsExtra ? Math.round(row.cf * 0.3) : '—'}
                            </td>
                            <td className="py-2.5 px-1.5 text-center font-mono tabular-nums bg-orange-50/25 font-semibold text-orange-900">
                              {needsExtra && row.exExtraordinario !== null ? row.exExtraordinario : '—'}
                            </td>
                            <td className="py-2.5 px-1.5 text-center font-mono tabular-nums bg-orange-50/25 text-orange-900">
                              {needsExtra && row.exExtraordinario !== null ? Math.round(row.exExtraordinario * 0.7) : '—'}
                            </td>
                            <td
                              className={`py-2.5 px-1.5 text-center font-mono tabular-nums font-bold border-r border-slate-300 ${
                                needsExtra && row.ce !== null
                                  ? row.ce >= passing
                                    ? 'bg-orange-100/80 text-orange-950'
                                    : 'bg-red-100/80 text-red-900'
                                  : 'bg-slate-50 text-slate-400'
                              }`}
                            >
                              {needsExtra && row.ce !== null ? row.ce : '—'}
                            </td>
                            <td
                              className={`py-2.5 px-1.5 text-center font-mono tabular-nums font-bold border-r border-slate-300 ${
                                needsEsp && row.exEspecial !== null
                                  ? row.exEspecial >= passing
                                    ? 'bg-blue-100/80 text-blue-950'
                                    : 'bg-red-100/80 text-red-900'
                                  : 'bg-slate-50 text-slate-400'
                              }`}
                            >
                              {needsEsp && row.exEspecial !== null ? row.exEspecial : '—'}
                            </td>
                            <td className="py-2.5 px-2 text-center font-mono tabular-nums text-slate-700">
                              {row.attendancePct !== null ? `${row.attendancePct}%` : '—'}
                            </td>
                            <td className={`py-2.5 px-2.5 text-center font-semibold whitespace-nowrap ${statusTextClass(row.status)}`}>
                              {row.status}
                            </td>
                            <td className="py-2.5 px-2.5 text-center">
                              {canEditSubject(activeStudent.sectionId, row.subject.id) ? (
                                <button
                                  type="button"
                                  onClick={() => openAcademicEditor(row)}
                                  className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-[#0F766E] hover:bg-teal-100 cursor-pointer whitespace-nowrap"
                                >
                                  <Edit2 className="h-3 w-3" />
                                  Editar
                                </button>
                              ) : (
                                <span
                                  title="No tienes esta asignatura asignada"
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-500 whitespace-nowrap"
                                >
                                  <Lock className="h-3 w-3" />
                                  Solo lectura
                                </span>
                              )}
                            </td>
                          </tr>

                          {/* Expandable P1..P4 + RP1..RP4 breakdown */}
                          {isOpen && (
                            <tr className="bg-teal-50/45 border-b-2 border-teal-200">
                              <td colSpan={18} className="p-3 border-l-4 border-l-[#0F766E]">
                                <div className="rounded-lg border border-teal-300 bg-white p-3 space-y-2 shadow-xs">
                                  <p className="text-[11px] font-bold text-[#0F766E]">
                                    Detalle por Competencias Fundamentales y Períodos (P1–P4 y RP) — {row.subject.name}
                                  </p>
                                  <div className="overflow-x-auto">
                                    <table className="w-full text-xs border-collapse">
                                      <thead>
                                        <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                                          <th className="py-1.5 px-2.5 text-left">Competencia Fundamental</th>
                                          <th className="py-1.5 px-2 text-center w-12">P1</th>
                                          <th className="py-1.5 px-2 text-center w-12 bg-amber-50 text-amber-900">RP1</th>
                                          <th className="py-1.5 px-2 text-center w-12">P2</th>
                                          <th className="py-1.5 px-2 text-center w-12 bg-amber-50 text-amber-900">RP2</th>
                                          <th className="py-1.5 px-2 text-center w-12">P3</th>
                                          <th className="py-1.5 px-2 text-center w-12 bg-amber-50 text-amber-900">RP3</th>
                                          <th className="py-1.5 px-2 text-center w-12">P4</th>
                                          <th className="py-1.5 px-2 text-center w-12 bg-amber-50 text-amber-900">RP4</th>
                                          <th className="py-1.5 px-2 text-center w-16 bg-teal-50 text-teal-950 font-bold">Prom.</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                                        {row.competencies.map((comp, idx) => {
                                          const pCell = (val: number | null) =>
                                            val === null
                                              ? 'text-slate-400'
                                              : val < passing
                                                ? 'bg-red-50/90 text-red-700 font-bold'
                                                : 'text-slate-800';
                                          const rpCell = (val: number | null) =>
                                            val === null
                                              ? 'bg-amber-50/40 text-amber-900/50'
                                              : val >= passing
                                                ? 'bg-emerald-50/70 text-emerald-800 font-bold'
                                                : 'bg-red-50/70 text-red-700 font-bold';
                                          return (
                                            <tr key={comp.compId}>
                                              <td className="py-1.5 px-2.5 font-sans font-medium text-slate-800">
                                                C{idx + 1}. {comp.name}
                                              </td>
                                              <td className={`py-1.5 px-2 text-center ${pCell(comp.p1)}`}>{comp.p1 ?? '—'}</td>
                                              <td className={`py-1.5 px-2 text-center ${rpCell(comp.rp1)}`}>{comp.rp1 ?? '—'}</td>
                                              <td className={`py-1.5 px-2 text-center ${pCell(comp.p2)}`}>{comp.p2 ?? '—'}</td>
                                              <td className={`py-1.5 px-2 text-center ${rpCell(comp.rp2)}`}>{comp.rp2 ?? '—'}</td>
                                              <td className={`py-1.5 px-2 text-center ${pCell(comp.p3)}`}>{comp.p3 ?? '—'}</td>
                                              <td className={`py-1.5 px-2 text-center ${rpCell(comp.rp3)}`}>{comp.rp3 ?? '—'}</td>
                                              <td className={`py-1.5 px-2 text-center ${pCell(comp.p4)}`}>{comp.p4 ?? '—'}</td>
                                              <td className={`py-1.5 px-2 text-center ${rpCell(comp.rp4)}`}>{comp.rp4 ?? '—'}</td>
                                              <td
                                                title={comp.hasAllPeriods ? 'Promedio de la competencia' : undefined}
                                                className={`py-1.5 px-2 text-center font-bold bg-teal-50/50 ${comp.hasAllPeriods && comp.avg < passing ? 'text-red-700' : comp.hasAllPeriods ? 'text-teal-950' : 'text-slate-400'}`}
                                              >
                                                {comp.hasAllPeriods ? comp.avg : '—'}
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/70 text-[11px] text-slate-600">
              PFn = max(Pn, RPn) · C.F. = round((PC1 + PC2 + PC3 + PC4) / 4) · C.C.F. = 50% C.F. + 50% Ex. Comp. · C.E.F. = 30% C.F. + 70% Ex. Extra.
            </div>
          </div>
        </div>
      ) : (
        /* ==================== TECHNICAL MODULES (RAE) VIEW ==================== */
        <div className="space-y-5">
          {/* MINERD rule notice */}
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3 text-xs text-amber-950 leading-relaxed">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold text-amber-900">
                Evaluación por valor específico de RA y tres oportunidades (MINERD)
              </p>
              <p>
                Cada Resultado de Aprendizaje tiene un valor máximo personalizado en puntos (ej. 10, 25 o 100 pts) y se logra al obtener al menos el <strong>70% de su valor</strong>. Se evalúa en hasta <strong>3 oportunidades</strong> tomando automáticamente la nota más alta. <strong>Prohibido promediar entre RAEs:</strong> el módulo se aprueba únicamente con el 100% de sus RAEs en estado Logrado.
              </p>
            </div>
          </div>

          {techModules.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              No hay módulos técnicos registrados para este grado. Agrégalos en Estructura → Materias y módulos técnicos.
            </div>
          ) : (
            <div className="space-y-6">
              {techModules.map((mod) => {
                const modDraft = techDrafts[mod.subject.id] || {};
                // Compute live summary from draft
                const liveRaes = mod.raes.map((ra) => {
                  const d = modDraft[ra.compId];
                  const maxScore = Math.max(1, Math.min(100, parseOptionalInput(d?.maxScore ?? String(ra.maxScore), 100) ?? 100));
                  const op1 = parseOptionalInput(d?.op1 ?? '', maxScore);
                  const op2 = parseOptionalInput(d?.op2 ?? '', maxScore);
                  const op3 = parseOptionalInput(d?.op3 ?? '', maxScore);
                  const present = [op1, op2, op3].filter((v): v is number => v !== null);
                  const best = present.length > 0 ? Math.max(...present) : 0;
                  const state = calcRaeStatusMax(best, maxScore);
                  return { ...ra, maxScore, op1, op2, op3, best, state, passPts: Math.round(maxScore * 0.7 * 10) / 10 };
                });

                const logroCount = liveRaes.filter((r) => r.state === 'Logrado').length;
                const totalPts = Math.round(liveRaes.reduce((s, r) => s + r.maxScore, 0) * 10) / 10;
                const gotPts = Math.round(liveRaes.reduce((s, r) => s + r.best, 0) * 10) / 10;
                const pctLogro = liveRaes.length ? Math.round((logroCount / liveRaes.length) * 100) : 0;
                const liveStatus =
                  studentAttPct !== null && studentAttPct < 80
                    ? 'Reprobado (RI)'
                    : liveRaes.length > 0 && logroCount === liveRaes.length
                      ? 'Aprobado'
                      : 'En proceso';

                const editable = activeStudent
                  ? canEditSubject(activeStudent.sectionId, mod.subject.id)
                  : false;

                return (
                  <div key={mod.subject.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="bg-[#0F2942] text-white px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-teal-300">
                            {mod.subject.code || mod.subject.id}
                          </span>
                          <span className="text-slate-400">·</span>
                          <h3 className="text-sm font-bold text-white">{mod.subject.name}</h3>
                        </div>
                        <p className="mt-1 text-xs text-slate-300">
                          Puntos: <span className="font-mono tabular-nums">{gotPts} / {totalPts} pts</span>
                          <span className="mx-2">·</span>
                          Asistencia: <span className="font-mono tabular-nums">{studentAttPct !== null ? `${studentAttPct}%` : '—'}</span>
                          <span className="mx-2">·</span>
                          Progreso: <span className="font-mono tabular-nums">{logroCount} de {liveRaes.length} RAEs ({pctLogro}%)</span>
                        </p>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${
                            liveStatus === 'Aprobado'
                              ? 'text-emerald-300'
                              : liveStatus === 'Reprobado (RI)'
                                ? 'text-red-300'
                                : 'text-amber-300'
                          }`}
                        >
                          {liveStatus === 'Aprobado' ? (
                            <CheckCircle2 className="h-4 w-4" />
                          ) : (
                            <Clock className="h-4 w-4" />
                          )}
                          {liveStatus === 'Aprobado'
                            ? 'Módulo Aprobado (100% RAEs)'
                            : liveStatus === 'Reprobado (RI)'
                              ? 'Reprobado por Inasistencia'
                              : 'Módulo En Proceso'}
                        </span>
                        {editable ? (
                          <button
                            type="button"
                            onClick={() => handleSaveTechModule(mod)}
                            disabled={savingModuleId === mod.subject.id}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <Save className="h-3.5 w-3.5" />
                            {savingModuleId === mod.subject.id ? 'Guardando...' : 'Guardar módulo'}
                          </button>
                        ) : (
                          <span
                            title="No tienes este módulo asignado"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-300 whitespace-nowrap"
                          >
                            <Lock className="h-3.5 w-3.5" />
                            Solo lectura
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-semibold">
                            <th className="py-2.5 px-4 min-w-[230px]">Resultado de Aprendizaje (RAE)</th>
                            <th className="py-2.5 px-2 text-center bg-amber-50/80 border-x border-amber-200 text-amber-950 min-w-[100px]">Valor Max RA</th>
                            <th className="py-2.5 px-2 text-center bg-blue-50/70 border-r border-blue-200 text-blue-950 min-w-[82px]">1ª Op.</th>
                            <th className="py-2.5 px-2 text-center bg-indigo-50/70 border-r border-indigo-200 text-indigo-950 min-w-[82px]">2ª Op.</th>
                            <th className="py-2.5 px-2 text-center bg-purple-50/70 border-r border-purple-200 text-purple-950 min-w-[82px]">3ª Op.</th>
                            <th className="py-2.5 px-3 text-center bg-emerald-50 border-r border-emerald-200 text-emerald-950 min-w-[96px]">Nota obtenida</th>
                            <th className="py-2.5 px-3 text-center min-w-[100px]">Estado RAE</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {liveRaes.map((ra) => {
                            const draftItem = modDraft[ra.compId] || {
                              compId: ra.compId,
                              maxScore: String(ra.maxScore),
                              op1: '',
                              op2: '',
                              op3: '',
                            };
                            const updateField = (field: keyof Omit<TechRaeDraftItem, 'compId'>, val: string) => {
                              setTechDrafts((prev) => ({
                                ...prev,
                                [mod.subject.id]: {
                                  ...(prev[mod.subject.id] || {}),
                                  [ra.compId]: {
                                    ...draftItem,
                                    [field]: val,
                                  },
                                },
                              }));
                            };
                            return (
                              <tr key={ra.compId} className="hover:bg-slate-50/70">
                                <td className="py-3 px-4">
                                  <div className="font-mono font-bold text-[#0F2942]">{ra.code}</div>
                                  {ra.description && (
                                    <div className="text-[11px] text-slate-600 mt-0.5">{ra.description}</div>
                                  )}
                                </td>
                                <td className="py-2 px-2 text-center bg-amber-50/30 border-x border-amber-200/70">
                                  <input
                                    type="number"
                                    min={1}
                                    max={100}
                                    disabled={!editable}
                                    value={draftItem.maxScore}
                                    onChange={(e) => updateField('maxScore', e.target.value)}
                                    className="w-16 rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-center font-mono font-bold text-amber-950 focus:border-amber-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                                  />
                                  <div className="text-[10px] font-medium text-amber-900 mt-0.5">
                                    Pase ≥ {ra.passPts} pts
                                  </div>
                                </td>
                                <td className="py-2 px-2 text-center bg-blue-50/20 border-r border-blue-100">
                                  <input
                                    type="number"
                                    min={0}
                                    max={ra.maxScore}
                                    step="0.5"
                                    placeholder="—"
                                    disabled={!editable}
                                    value={draftItem.op1}
                                    onChange={(e) => updateField('op1', e.target.value)}
                                    className="w-16 rounded border border-blue-300 bg-white px-1.5 py-1 text-center font-mono font-bold text-slate-900 focus:border-blue-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                  />
                                </td>
                                <td className="py-2 px-2 text-center bg-indigo-50/20 border-r border-indigo-100">
                                  <input
                                    type="number"
                                    min={0}
                                    max={ra.maxScore}
                                    step="0.5"
                                    placeholder="—"
                                    disabled={!editable}
                                    value={draftItem.op2}
                                    onChange={(e) => updateField('op2', e.target.value)}
                                    className="w-16 rounded border border-indigo-300 bg-white px-1.5 py-1 text-center font-mono font-bold text-slate-900 focus:border-indigo-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                  />
                                </td>
                                <td className="py-2 px-2 text-center bg-purple-50/20 border-r border-purple-100">
                                  <input
                                    type="number"
                                    min={0}
                                    max={ra.maxScore}
                                    step="0.5"
                                    placeholder="—"
                                    disabled={!editable}
                                    value={draftItem.op3}
                                    onChange={(e) => updateField('op3', e.target.value)}
                                    className="w-16 rounded border border-purple-300 bg-white px-1.5 py-1 text-center font-mono font-bold text-slate-900 focus:border-purple-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                  />
                                </td>
                                <td className="py-2 px-3 text-center bg-emerald-50/40 border-r border-emerald-200/70">
                                  <div className={`font-mono tabular-nums font-bold text-sm ${ra.state === 'Logrado' ? 'text-emerald-800' : ra.state === 'En proceso' ? 'text-amber-800' : 'text-slate-400'}`}>
                                    {ra.best > 0 ? `${ra.best} / ${ra.maxScore}` : '—'}
                                  </div>
                                  {ra.best > 0 && (
                                    <div className="text-[10px] font-mono text-slate-500">
                                      {Math.round((ra.best / ra.maxScore) * 100)}%
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-3 text-center font-semibold">
                                  <span
                                    className={
                                      ra.state === 'Logrado'
                                        ? 'text-emerald-700'
                                        : ra.state === 'En proceso'
                                          ? 'text-amber-700'
                                          : 'text-slate-400'
                                    }
                                  >
                                    {ra.state}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== ACADEMIC EDIT MODAL ==================== */}
      {editDraft && editPreview && activeStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-5xl rounded-2xl bg-white border border-slate-200 shadow-2xl p-6 space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F2942]">
                  Editar calificaciones: {editDraft.row.subject.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Estudiante: {activeStudent.fullName} · {activeStudent.code}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditDraft(null)}
                aria-label="Cerrar"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Live CF Summary Bar */}
            <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3 font-semibold text-teal-950 font-mono tabular-nums">
                <span>C1: <strong className={editPreview.compAvgs[0] > 0 && editPreview.compAvgs[0] < passing ? 'text-red-700' : 'text-blue-800'}>{editPreview.compAvgs[0] || '—'}</strong></span>
                <span className="text-teal-300">|</span>
                <span>C2: <strong className={editPreview.compAvgs[1] > 0 && editPreview.compAvgs[1] < passing ? 'text-red-700' : 'text-purple-800'}>{editPreview.compAvgs[1] || '—'}</strong></span>
                <span className="text-teal-300">|</span>
                <span>C3: <strong className={editPreview.compAvgs[2] > 0 && editPreview.compAvgs[2] < passing ? 'text-red-700' : 'text-amber-800'}>{editPreview.compAvgs[2] || '—'}</strong></span>
                <span className="text-teal-300">|</span>
                <span>C4: <strong className={editPreview.compAvgs[3] > 0 && editPreview.compAvgs[3] < passing ? 'text-red-700' : 'text-emerald-800'}>{editPreview.compAvgs[3] || '—'}</strong></span>
              </div>
              {editPreview.hasAllPeriods && editPreview.cf !== null ? (
                <div
                  className={`rounded-lg px-3 py-1 font-mono tabular-nums font-bold text-white text-sm ${
                    editPreview.cf >= passing ? 'bg-[#0F2942]' : 'bg-red-700'
                  }`}
                >
                  C.F. Calculada: {editPreview.cf}
                </div>
              ) : (
                <div className="rounded-lg bg-amber-100 border border-amber-300 px-3 py-1 font-semibold text-amber-950 text-xs">
                  C.F. Pendiente · Completa todos los P y PC
                </div>
              )}
            </div>

            {/* P1..P4 & RP1..RP4 Table */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-slate-700">
                  Evaluaciones por Competencias Fundamentales (P1–P4 y Recuperación Pedagógica)
                </h4>
                <span className="text-[11px] text-slate-500">
                  Si un P es menor a <strong className="font-mono text-red-700">{passing}</strong>, se marca en rojo y se habilita su RP.
                </span>
              </div>
              <div className="rounded-xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200">
                    <tr>
                      <th className="p-2.5 min-w-[210px]">Competencia Fundamental</th>
                      <th className="p-2 text-center w-16">P1</th>
                      <th className="p-2 text-center w-16 bg-amber-100/70 text-amber-950">RP1</th>
                      <th className="p-2 text-center w-16">P2</th>
                      <th className="p-2 text-center w-16 bg-amber-100/70 text-amber-950">RP2</th>
                      <th className="p-2 text-center w-16">P3</th>
                      <th className="p-2 text-center w-16 bg-amber-100/70 text-amber-950">RP3</th>
                      <th className="p-2 text-center w-16">P4</th>
                      <th className="p-2 text-center w-16 bg-amber-100/70 text-amber-950">RP4</th>
                      <th className="p-2 text-center w-16 bg-teal-100/80 text-teal-950">Prom.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {editDraft.matrix.map((row, idx) => {
                      const periodPairs = [
                        { p: 'p1', rp: 'rp1' },
                        { p: 'p2', rp: 'rp2' },
                        { p: 'p3', rp: 'rp3' },
                        { p: 'p4', rp: 'rp4' },
                      ] as const;
                      return (
                        <tr key={row.compId} className="hover:bg-slate-50/70">
                          <td className="p-2.5 font-medium text-slate-800">
                            <span className="font-bold text-[#0F766E] mr-1">C{idx + 1}.</span>
                            {row.name}
                          </td>
                          {periodPairs.map(({ p, rp }, pairIdx) => {
                            const pNum = parseOptionalInput(row[p]);
                            const rpNum = parseOptionalInput(row[rp]);
                            const isFailingP = pNum !== null && pNum > 0 && pNum < passing;
                            const pKey = `${idx}_${p}`;
                            const rpKey = `${idx}_${rp}`;
                            const nextCompPKey =
                              idx + 1 < editDraft.matrix.length
                                ? `${idx + 1}_${p}`
                                : pairIdx + 1 < periodPairs.length
                                  ? `0_${periodPairs[pairIdx + 1].p}`
                                  : null;
                            const focusNextComp = () => {
                              if (!nextCompPKey) return;
                              requestAnimationFrame(() => pInputRefs.current[nextCompPKey]?.focus());
                            };
                            const rpEnabled = isFailingP || (rpNum !== null && rpNum > 0);
                            const pClass = isFailingP
                              ? 'border-red-500 bg-red-50 text-red-700 ring-1 ring-red-200 focus:border-red-600'
                              : 'border-slate-300 bg-white text-slate-900 focus:border-[#0F766E]';
                            const rpClass = !rpEnabled
                              ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                              : rpNum !== null && rpNum >= passing
                                ? 'border-emerald-400 bg-emerald-50 text-emerald-900 focus:border-emerald-600'
                                : rpNum !== null && rpNum > 0
                                  ? 'border-red-400 bg-red-50 text-red-700 focus:border-red-600'
                                  : 'border-amber-400 bg-amber-50 text-amber-950 ring-1 ring-amber-200 focus:border-amber-600';

                            return (
                              <React.Fragment key={p}>
                                <td className="p-1 text-center">
                                  <input
                                    ref={(el) => {
                                      pInputRefs.current[pKey] = el;
                                    }}
                                    type="number"
                                    min={0}
                                    max={100}
                                    step="1"
                                    placeholder="—"
                                    value={row[p]}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setEditDraft((prev) => {
                                        if (!prev) return prev;
                                        const matrix = [...prev.matrix];
                                        matrix[idx] = { ...matrix[idx], [p]: val };
                                        return { ...prev, matrix };
                                      });
                                    }}
                                    onBlur={() => {
                                      const current = parseOptionalInput(row[p]);
                                      if (current !== null && current > 0 && current < passing && !row[rp]) {
                                        requestAnimationFrame(() => rpInputRefs.current[rpKey]?.focus());
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        const current = parseOptionalInput(row[p]);
                                        if (current !== null && current > 0 && current < passing && !row[rp]) {
                                          requestAnimationFrame(() => rpInputRefs.current[rpKey]?.focus());
                                        } else {
                                          focusNextComp();
                                        }
                                      }
                                    }}
                                    className={`w-12 rounded border py-1 text-center font-mono tabular-nums font-semibold focus:outline-none ${pClass}`}
                                  />
                                </td>
                                <td className={`p-1 text-center ${isFailingP ? 'bg-amber-100/70' : 'bg-amber-50/40'}`}>
                                  <input
                                    ref={(el) => {
                                      rpInputRefs.current[rpKey] = el;
                                    }}
                                    type="number"
                                    min={0}
                                    max={100}
                                    step="1"
                                    placeholder={isFailingP ? 'RP' : '—'}
                                    disabled={!rpEnabled}
                                    value={row[rp]}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setEditDraft((prev) => {
                                        if (!prev) return prev;
                                        const matrix = [...prev.matrix];
                                        matrix[idx] = { ...matrix[idx], [rp]: val };
                                        return { ...prev, matrix };
                                      });
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        focusNextComp();
                                      }
                                    }}
                                    title={
                                      isFailingP
                                        ? `Recuperación pedagógica para ${p.toUpperCase()} (< ${passing})`
                                        : `Se habilita únicamente si ${p.toUpperCase()} es menor a ${passing}`
                                    }
                                    className={`w-12 rounded border py-1 text-center font-mono tabular-nums font-semibold focus:outline-none ${rpClass}`}
                                  />
                                </td>
                              </React.Fragment>
                            );
                          })}
                          <td className={`p-2 text-center font-mono tabular-nums font-bold text-sm bg-teal-50/60 ${editPreview.compAvgs[idx] > 0 && editPreview.compAvgs[idx] < passing ? 'text-red-700' : 'text-teal-950'}`}>
                            {editPreview.compAvgs[idx] || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Completivo / Extraordinario / Especial */}
            {!editPreview.hasAllPeriods && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11px] text-amber-950">
                Debes digitar las calificaciones de los <strong>4 períodos (P1, P2, P3 y P4)</strong> en todas las competencias antes de calcular la Calificación Final (C.F.), Completivo, Extraordinario o Evaluación Especial.
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-slate-100 pt-4">
              <div className={`rounded-xl border border-purple-200 p-3.5 space-y-2 ${editPreview.canTakeComp ? 'bg-purple-50/40' : 'bg-slate-50/70 opacity-75'}`}>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-purple-950">Examen Completivo (EC)</label>
                  <span className="font-mono text-xs font-bold text-purple-800">
                    C.C.F.: {editPreview.cc ?? '—'}
                  </span>
                </div>
                <p className="text-[11px] text-purple-900/80">
                  {!editPreview.hasAllPeriods
                    ? 'Completa P1–P4 para habilitar'
                    : editPreview.canTakeComp
                      ? '50% C.F. + 50% Examen Completivo'
                      : `No aplica (C.F. ≥ ${passing})`}
                </p>
                <input
                  type="number"
                  min={0}
                  max={100}
                  placeholder={editPreview.canTakeComp ? 'Sin nota' : 'Bloqueado'}
                  disabled={!editPreview.canTakeComp}
                  value={editPreview.canTakeComp ? editDraft.ec : ''}
                  onChange={(e) => setEditDraft({ ...editDraft, ec: e.target.value })}
                  className="w-full rounded-lg border border-purple-300 bg-white px-3 py-1.5 text-sm font-mono tabular-nums focus:border-purple-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                />
              </div>

              <div className={`rounded-xl border border-orange-200 p-3.5 space-y-2 ${editPreview.canTakeExtra ? 'bg-orange-50/40' : 'bg-slate-50/70 opacity-75'}`}>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-orange-950">Examen Extraordinario (EE)</label>
                  <span className="font-mono text-xs font-bold text-orange-800">
                    C.E.F.: {editPreview.ce ?? '—'}
                  </span>
                </div>
                <p className="text-[11px] text-orange-900/80">
                  {!editPreview.hasAllPeriods
                    ? 'Completa P1–P4 para habilitar'
                    : editPreview.canTakeExtra
                      ? '30% C.F. + 70% Examen Extraordinario'
                      : 'No aplica'}
                </p>
                <input
                  type="number"
                  min={0}
                  max={100}
                  placeholder={editPreview.canTakeExtra ? 'Sin nota' : 'Bloqueado'}
                  disabled={!editPreview.canTakeExtra}
                  value={editPreview.canTakeExtra ? editDraft.ee : ''}
                  onChange={(e) => setEditDraft({ ...editDraft, ee: e.target.value })}
                  className="w-full rounded-lg border border-orange-300 bg-white px-3 py-1.5 text-sm font-mono tabular-nums focus:border-orange-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                />
              </div>

              <div className={`rounded-xl border border-blue-200 p-3.5 space-y-2 ${editPreview.canTakeEsp ? 'bg-blue-50/40' : 'bg-slate-50/70 opacity-75'}`}>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-blue-950">Evaluación Especial (C.E.)</label>
                  <span className="font-mono text-xs font-bold text-blue-800">
                    {editPreview.canTakeEsp ? (editPreview.esVal ?? '—') : '—'}
                  </span>
                </div>
                <p className="text-[11px] text-blue-900/80">
                  {!editPreview.hasAllPeriods
                    ? 'Completa P1–P4 para habilitar'
                    : editPreview.canTakeEsp
                      ? 'Evaluación final extraordinaria especial'
                      : 'No aplica'}
                </p>
                <input
                  type="number"
                  min={0}
                  max={100}
                  placeholder={editPreview.canTakeEsp ? 'Sin nota' : 'Bloqueado'}
                  disabled={!editPreview.canTakeEsp}
                  value={editPreview.canTakeEsp ? editDraft.es : ''}
                  onChange={(e) => setEditDraft({ ...editDraft, es: e.target.value })}
                  className="w-full rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditDraft(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveAcademic}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
