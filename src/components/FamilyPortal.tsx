import React, { useEffect, useMemo, useState } from 'react';
import {
  collectionGroup,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  CalendarCheck,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileDown,
  Home,
  LogOut,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  db,
  handleFirestoreError,
  OperationType,
  schoolCol,
  schoolDocRef,
  schoolPath,
} from '../lib/firebase';
import {
  buildAcademicSubjectRow,
  buildTechModuleData,
  getStudentAttendancePct,
} from '../lib/gradeMath';
import { generateStudentReportCardPDF } from '../lib/pdfGenerator';
import { formatTitleDisplayName, getSubjectsForStudent } from '../lib/curriculum';
import {
  ATTENDANCE_LABELS,
  AttendanceRecord,
  COMP_META,
  DEFAULT_PERIODS,
  DEFAULT_SCHOOL_EMBLEM_URL,
  Grade,
  GradeEntry,
  Level,
  SchoolSettings,
  Section,
  Student,
  Subject,
  formatShortDate,
  isMetaGradeEntry,
  isTechnicalSubject,
  normalizeEmail,
  scoreBandLabel,
} from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface FamilyPortalProps {
  previewStudent?: Student | null;
  previewData?: {
    school: SchoolSettings;
    levels: Level[];
    grades: Grade[];
    sections: Section[];
    subjects: Subject[];
    gradeEntries: GradeEntry[];
    attendanceRecords: AttendanceRecord[];
  };
  onExitPreview?: () => void;
}

type PortalTab = 'home' | 'grades' | 'attendance';

const FALLBACK_SCHOOL: SchoolSettings = {
  id: 'school',
  name: 'Eduflow',
  code: '',
  address: '',
  schoolPhone: '',
  principalName: '',
  academicYear: '2026-2027',
  passingScore: 70,
  periods: DEFAULT_PERIODS,
  logoDataUrl: '',
  ownerId: '',
};

export const FamilyPortal: React.FC<FamilyPortalProps> = ({
  previewStudent = null,
  previewData,
  onExitPreview,
}) => {
  const { user, authReady, logOut } = useAuth();
  const [tab, setTab] = useState<PortalTab>('home');
  const [loading, setLoading] = useState(!previewData);
  const [exporting, setExporting] = useState(false);
  const [expandedSubj, setExpandedSubj] = useState<Record<string, boolean>>({});

  const [school, setSchool] = useState<SchoolSettings>(previewData?.school || FALLBACK_SCHOOL);
  const [levels, setLevels] = useState<Level[]>(previewData?.levels || []);
  const [grades, setGrades] = useState<Grade[]>(previewData?.grades || []);
  const [sections, setSections] = useState<Section[]>(previewData?.sections || []);
  const [subjects, setSubjects] = useState<Subject[]>(previewData?.subjects || []);
  const [students, setStudents] = useState<Student[]>(previewStudent ? [previewStudent] : []);
  const [studentSchools, setStudentSchools] = useState<Record<string, string>>({});
  const [gradeEntries, setGradeEntries] = useState<GradeEntry[]>(previewData?.gradeEntries || []);
  const [gradeEntrySchools, setGradeEntrySchools] = useState<Record<string, string>>({});
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>(previewData?.attendanceRecords || []);
  const [attendanceSchools, setAttendanceSchools] = useState<Record<string, string>>({});
  const [selectedStudentKey, setSelectedStudentKey] = useState<string>(previewStudent?.id || '');

  const userEmail = normalizeEmail(user?.email || '');
  const uid = user?.uid || '';

  // Discover linked students and records across all independent schools via collectionGroup
  useEffect(() => {
    if (previewData || !authReady || !uid || !userEmail) return;
    setLoading(true);
    const unsubs: Array<() => void> = [];

    const studentMap = new Map<string, { student: Student; schoolId: string }>();
    const syncStudents = () => {
      const entries = Array.from(studentMap.entries());
      const nextSchools: Record<string, string> = {};
      const list = entries.map(([key, val]) => {
        nextSchools[key] = val.schoolId;
        return val.student;
      });
      setStudents(list);
      setStudentSchools(nextSchools);
      setSelectedStudentKey((prev) =>
        prev && studentMap.has(prev) ? prev : entries[0]?.[0] || ''
      );
      setLoading(false);
    };

    const gradeMap = new Map<string, { entry: GradeEntry; schoolId: string }>();
    const attMap = new Map<string, { rec: AttendanceRecord; schoolId: string }>();

    const extractSchoolId = (ref: { parent: { parent: { id: string } | null } }): string =>
      ref.parent.parent?.id || '';

    const attachScoped = (field: 'tutorEmail' | 'studentEmail') => {
      unsubs.push(
        onSnapshot(
          query(collectionGroup(db, 'students'), where(field, '==', userEmail), limit(20)),
          (snap) => {
            snap.docChanges().forEach((chg) => {
              const sId = extractSchoolId(chg.doc.ref);
              if (!sId) return;
              const compositeKey = `${sId}::${chg.doc.id}`;
              if (chg.type === 'removed') {
                studentMap.delete(compositeKey);
              } else {
                studentMap.set(compositeKey, {
                  schoolId: sId,
                  student: { id: chg.doc.id, ...(chg.doc.data() as Omit<Student, 'id'>) },
                });
              }
            });
            syncStudents();
          },
          (err) => {
            console.warn(`students (${field}) error:`, err);
            setLoading(false);
          }
        )
      );

      unsubs.push(
        onSnapshot(
          query(collectionGroup(db, 'gradeEntries'), where(field, '==', userEmail), limit(200)),
          (snap) => {
            snap.docChanges().forEach((chg) => {
              const sId = extractSchoolId(chg.doc.ref);
              if (!sId) return;
              const compositeKey = `${sId}::${chg.doc.id}`;
              if (chg.type === 'removed') {
                gradeMap.delete(compositeKey);
              } else {
                gradeMap.set(compositeKey, {
                  schoolId: sId,
                  entry: { id: chg.doc.id, ...(chg.doc.data() as Omit<GradeEntry, 'id'>) },
                });
              }
            });
            const nextMap: Record<string, string> = {};
            const vals = Array.from(gradeMap.entries()).map(([k, v]) => {
              nextMap[k] = v.schoolId;
              return v.entry;
            });
            setGradeEntrySchools(nextMap);
            setGradeEntries(vals);
          },
          (err) => console.warn(`gradeEntries (${field}) error:`, err)
        )
      );

      unsubs.push(
        onSnapshot(
          query(collectionGroup(db, 'attendanceRecords'), where(field, '==', userEmail), limit(200)),
          (snap) => {
            snap.docChanges().forEach((chg) => {
              const sId = extractSchoolId(chg.doc.ref);
              if (!sId) return;
              const compositeKey = `${sId}::${chg.doc.id}`;
              if (chg.type === 'removed') {
                attMap.delete(compositeKey);
              } else {
                attMap.set(compositeKey, {
                  schoolId: sId,
                  rec: { id: chg.doc.id, ...(chg.doc.data() as Omit<AttendanceRecord, 'id'>) },
                });
              }
            });
            const nextMap: Record<string, string> = {};
            const vals = Array.from(attMap.entries()).map(([k, v]) => {
              nextMap[k] = v.schoolId;
              return v.rec;
            });
            setAttendanceSchools(nextMap);
            setAttendanceRecords(vals);
          },
          (err) => console.warn(`attendanceRecords (${field}) error:`, err)
        )
      );
    };

    attachScoped('tutorEmail');
    attachScoped('studentEmail');

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [previewData, authReady, uid, userEmail]);

  const activeSchoolId = previewData ? '' : studentSchools[selectedStudentKey] || '';

  // Subscribe to school metadata & academic catalog strictly inside the active student's school
  useEffect(() => {
    if (previewData || !authReady || !uid || !activeSchoolId) return;
    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        schoolDocRef(activeSchoolId, 'settings', 'school'),
        (snap) => {
          if (snap.exists()) {
            setSchool({ id: snap.id, ...(snap.data() as Omit<SchoolSettings, 'id'>) });
          }
        },
        (err) => console.warn('settings snapshot:', err)
      )
    );

    unsubs.push(
      onSnapshot(query(schoolCol(activeSchoolId, 'levels'), limit(50)), (snap) => {
        setLevels(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Level, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(activeSchoolId, 'levels')))
    );
    unsubs.push(
      onSnapshot(query(schoolCol(activeSchoolId, 'grades'), limit(100)), (snap) => {
        setGrades(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Grade, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(activeSchoolId, 'grades')))
    );
    unsubs.push(
      onSnapshot(query(schoolCol(activeSchoolId, 'sections'), limit(150)), (snap) => {
        setSections(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Section, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(activeSchoolId, 'sections')))
    );
    unsubs.push(
      onSnapshot(query(schoolCol(activeSchoolId, 'subjects'), limit(200)), (snap) => {
        setSubjects(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Subject, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(activeSchoolId, 'subjects')))
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [previewData, authReady, uid, activeSchoolId]);

  const studentKeyFor = (st: Student) => {
    if (previewData) return st.id;
    const match = Object.entries(studentSchools).find(
      ([k]) => k.endsWith(`::${st.id}`) && k === selectedStudentKey
    );
    if (match) return match[0];
    const anyMatch = Object.keys(studentSchools).find((k) => k.endsWith(`::${st.id}`));
    return anyMatch || st.id;
  };

  const selectedStudentId = previewData
    ? selectedStudentKey
    : selectedStudentKey.includes('::')
      ? selectedStudentKey.split('::')[1]
      : selectedStudentKey;

  const setSelectedStudentId = (id: string) => {
    if (previewData) {
      setSelectedStudentKey(id);
      return;
    }
    const found = Object.keys(studentSchools).find((k) => k.endsWith(`::${id}`));
    setSelectedStudentKey(found || id);
  };

  const activeStudent =
    students.find((s) => s.id === selectedStudentId && (!activeSchoolId || studentKeyFor(s) === selectedStudentKey)) ||
    students[0] ||
    null;
  const passing = Number(school.passingScore) || 70;

  const studentGrades = useMemo(
    () =>
      activeStudent
        ? gradeEntries.filter((g) => {
            if (g.studentId !== activeStudent.id) return false;
            if (!previewData && activeSchoolId) {
              return gradeEntrySchools[`${activeSchoolId}::${g.id}`] === activeSchoolId;
            }
            return true;
          })
        : [],
    [gradeEntries, gradeEntrySchools, activeStudent, activeSchoolId, previewData]
  );

  const studentAttendance = useMemo(
    () =>
      activeStudent
        ? attendanceRecords
            .filter((a) => {
              if (a.studentId !== activeStudent.id) return false;
              if (!previewData && activeSchoolId) {
                return attendanceSchools[`${activeSchoolId}::${a.id}`] === activeSchoolId;
              }
              return true;
            })
            .sort((a, b) => b.date.localeCompare(a.date))
        : [],
    [attendanceRecords, attendanceSchools, activeStudent, activeSchoolId, previewData]
  );

  const studentSubjects = useMemo(
    () =>
      activeStudent
        ? getSubjectsForStudent(
            activeStudent,
            sections.find((sec) => sec.id === activeStudent.sectionId),
            subjects
          )
        : [],
    [subjects, sections, activeStudent]
  );

  const regularStudentGrades = useMemo(
    () => studentGrades.filter((g) => !isMetaGradeEntry(g)),
    [studentGrades]
  );

  const studentAttPct = useMemo(
    () => (activeStudent ? getStudentAttendancePct(activeStudent.id, studentAttendance) : null),
    [activeStudent, studentAttendance]
  );

  const academicRows = useMemo(() => {
    if (!activeStudent) return [];
    return studentSubjects
      .filter((s) => !isTechnicalSubject(s))
      .map((s) => buildAcademicSubjectRow(activeStudent, s, studentGrades, studentAttPct, passing));
  }, [activeStudent, studentSubjects, studentGrades, studentAttPct, passing]);

  const techModules = useMemo(() => {
    if (!activeStudent) return [];
    return studentSubjects
      .filter((s) => isTechnicalSubject(s))
      .map((s) => buildTechModuleData(activeStudent, s, studentGrades, studentAttPct));
  }, [activeStudent, studentSubjects, studentGrades, studentAttPct]);

  const stats = useMemo(() => {
    const withCF = academicRows.filter((r) => r.hasAllPeriods);
    const avg = withCF.length
      ? withCF.reduce((sum, r) => sum + r.cf, 0) / withCF.length
      : null;
    const totalAtt = studentAttendance.length;
    const presentish = studentAttendance.filter((a) => a.status !== 'A').length;
    const attPct = totalAtt ? (presentish / totalAtt) * 100 : null;
    return {
      avg,
      attPct,
      absences: studentAttendance.filter((a) => a.status === 'A').length,
      tardies: studentAttendance.filter((a) => a.status === 'T').length,
    };
  }, [academicRows, studentAttendance]);

  const levelName = activeStudent ? levels.find((l) => l.id === activeStudent.levelId)?.name || '—' : '—';
  const gradeName = activeStudent ? grades.find((g) => g.id === activeStudent.gradeId)?.name || '—' : '—';
  const rawSectionName = activeStudent ? sections.find((s) => s.id === activeStudent.sectionId)?.name : undefined;
  const baseSectionName = rawSectionName ? formatTitleDisplayName(rawSectionName) : '—';
  const sectionName = activeStudent?.groupSection
    ? `${baseSectionName} · Sección ${activeStudent.groupSection}`
    : baseSectionName;

  const handleDownloadPdf = async () => {
    if (!activeStudent) return;
    setExporting(true);
    try {
      await generateStudentReportCardPDF({
        school,
        student: activeStudent,
        levelName,
        gradeName,
        sectionName,
        subjects: studentSubjects,
        gradeEntries: studentGrades,
        attendanceRecords: studentAttendance,
      });
    } finally {
      setExporting(false);
    }
  };

  const navItems: { id: PortalTab; label: string; icon: React.ReactNode }[] = [
    { id: 'home', label: 'Inicio', icon: <Home className="h-5 w-5" /> },
    { id: 'grades', label: 'Notas', icon: <ClipboardList className="h-5 w-5" /> },
    { id: 'attendance', label: 'Asistencia', icon: <CalendarCheck className="h-5 w-5" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col pb-20 md:pb-8">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 h-14 bg-[#0F2942] text-white border-b border-white/10">
        <div className="mx-auto max-w-6xl h-full px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            {onExitPreview && (
              <button
                type="button"
                onClick={onExitPreview}
                className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/20 shrink-0 cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Panel admin</span>
              </button>
            )}
            <img
              src={school.logoDataUrl || DEFAULT_SCHOOL_EMBLEM_URL}
              alt={school.name}
              referrerPolicy="no-referrer"
              className="h-8 w-8 rounded-md bg-white object-contain p-0.5 shrink-0"
            />
            <span className="font-display font-bold text-sm sm:text-base truncate">
              {school.name || 'Eduflow'}
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-5 text-sm font-medium text-slate-200">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  tab === item.id ? 'text-teal-300 border-b-2 border-teal-300' : 'hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton variant="dark" />
            {!onExitPreview && (
              <button
                type="button"
                onClick={logOut}
                title="Cerrar sesión"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/10 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Salir</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-6 space-y-6">
        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            Cargando información en tiempo real...
          </div>
        ) : !activeStudent ? (
          <div className="max-w-lg mx-auto rounded-xl border border-slate-200 bg-white p-8 text-center space-y-4">
            <img
              src={school.logoDataUrl || DEFAULT_SCHOOL_EMBLEM_URL}
              alt="Escudo escolar"
              referrerPolicy="no-referrer"
              className="h-16 w-16 mx-auto rounded-xl border border-slate-200 object-contain p-1.5"
            />
            <h1 className="font-display text-xl font-bold text-[#0F2942]">
              Aún no hay alumnos vinculados a esta cuenta
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Pide al administrador del centro que vincule tu correo <strong className="text-slate-900">{userEmail}</strong> en la ficha del estudiante como tutor o alumno.
            </p>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-left text-xs text-slate-600">
              <p className="font-medium text-slate-800 mb-1">¿Eres docente o administrativo?</p>
              <p>Comparte este código UID con dirección para activar tu panel docente:</p>
              <p className="mt-1.5 font-mono text-[11px] text-[#0F2942] break-all select-all">{uid}</p>
            </div>
          </div>
        ) : (
          <>
            {/* Student header + multi-child selector */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
              <div>
                <p className="text-xs font-medium text-[#0F766E]">
                  {onExitPreview ? 'Vista previa del portal familiar' : 'Portal en tiempo real'} · Año {school.academicYear}
                </p>
                <h1 className="mt-0.5 font-display text-xl sm:text-2xl font-bold text-[#0F2942]">
                  {activeStudent.fullName}
                </h1>
                <p className="text-sm text-slate-600">
                  {levelName} · {gradeName}
                  {activeStudent.groupSection ? ` · Sección ${activeStudent.groupSection}` : ''} · {baseSectionName} · Matrícula{' '}
                  <span className="font-mono tabular-nums">{activeStudent.code}</span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {students.length > 1 && (
                  <select
                    value={activeStudent.id}
                    onChange={(e) => setSelectedStudentId(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  >
                    {students.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.fullName}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={exporting}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FileDown className="h-4 w-4" />
                  {exporting ? 'Generando...' : 'Boletín PDF'}
                </button>
              </div>
            </div>

            {tab === 'home' && (
              <div className="space-y-6">
                {/* Summary KPIs */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">Promedio general</p>
                    <p className="mt-1 font-mono tabular-nums text-2xl font-bold text-[#0F2942]">
                      {stats.avg !== null ? stats.avg.toFixed(1) : '—'}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {stats.avg !== null
                        ? scoreBandLabel(stats.avg, passing)
                        : regularStudentGrades.length > 0
                          ? 'Pendiente (requiere P1–P4)'
                          : 'Sin calificaciones'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">Asistencia</p>
                    <p className="mt-1 font-mono tabular-nums text-2xl font-bold text-[#0F766E]">
                      {stats.attPct !== null ? `${stats.attPct.toFixed(1)}%` : '—'}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {stats.absences} ausencias · {stats.tardies} tardanzas
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">Asignaturas evaluadas</p>
                    <p className="mt-1 font-mono tabular-nums text-2xl font-bold text-[#0F2942]">
                      {studentSubjects.length}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">{regularStudentGrades.length} registros</p>
                  </div>
                </div>

                {/* Recent grades + attendance */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-[#0F2942]">Notas recientes</h2>
                      <button type="button" onClick={() => setTab('grades')} className="text-xs font-medium text-[#0F766E] hover:underline cursor-pointer">
                        Ver todo
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {regularStudentGrades.length === 0 ? (
                        <p className="px-4 py-8 text-center text-sm text-slate-500">
                          Aún no se han publicado calificaciones.
                        </p>
                      ) : (
                        regularStudentGrades.slice(0, 8).map((g) => {
                          const subj = studentSubjects.find((s) => s.id === g.subjectId);
                          const isPeriodDoc = ['P1', 'P2', 'P3', 'P4'].includes(g.periodId);
                          const compPairs = isPeriodDoc && subj && g.competencyScores
                            ? subj.competencies
                                .slice(0, 4)
                                .map((c, idx) => {
                                  const v = g.competencyScores?.[c.id];
                                  if (v === undefined || v === null || Number(v) <= 0) return null;
                                  const rp = g.competencyScores?.[`RP_${idx + 1}`];
                                  const rpTxt = rp !== undefined && rp !== null && Number(rp) > 0 ? ` (RP ${rp})` : '';
                                  return `C${idx + 1}: ${v}${rpTxt}`;
                                })
                                .filter((x): x is string => Boolean(x))
                            : [];
                          const compDetail = compPairs.join(' · ');
                          return (
                            <div key={g.id} className="px-4 py-3 flex items-center justify-between gap-4">
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-[#0F2942] truncate">{g.subjectName}</p>
                                <p className="text-xs text-slate-500">
                                  <span className="font-semibold text-[#0F766E]">{g.periodId}</span>
                                  {compDetail ? ` · ${compDetail}` : g.comment ? ` · ${g.comment}` : ''}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                {isPeriodDoc ? (
                                  <>
                                    <p className="font-mono tabular-nums text-xs font-semibold text-[#0F2942]">
                                      {compPairs.length}/4 comp.
                                    </p>
                                    <p className="text-[11px] text-slate-500">Período</p>
                                  </>
                                ) : (
                                  <>
                                    <p className={`font-mono tabular-nums text-sm font-bold ${g.finalScore < passing ? 'text-red-700' : 'text-[#0F2942]'}`}>
                                      {g.finalScore.toFixed(1)}
                                    </p>
                                    <p className="text-[11px] text-slate-500">{scoreBandLabel(g.finalScore, passing)}</p>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-[#0F2942]">Asistencia reciente</h2>
                      <button type="button" onClick={() => setTab('attendance')} className="text-xs font-medium text-[#0F766E] hover:underline cursor-pointer">
                        Ver historial
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {studentAttendance.length === 0 ? (
                        <p className="px-4 py-8 text-center text-sm text-slate-500">
                          Sin registros de asistencia todavía.
                        </p>
                      ) : (
                        studentAttendance.slice(0, 6).map((a) => (
                          <div key={a.id} className="px-4 py-3 flex items-center justify-between gap-4">
                            <div>
                              <p className="text-sm font-mono text-slate-700">{formatShortDate(a.date)}</p>
                              {a.note && <p className="text-xs text-slate-500">{a.note}</p>}
                            </div>
                            <span
                              className={`text-xs font-semibold ${
                                a.status === 'P'
                                  ? 'text-emerald-700'
                                  : a.status === 'A'
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {ATTENDANCE_LABELS[a.status]}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === 'grades' && (
              <div className="space-y-6">
                {regularStudentGrades.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                    Todavía no hay calificaciones publicadas para este estudiante.
                  </div>
                ) : (
                  <>
                    {/* 1. Asignaturas Académicas */}
                    {academicRows.length > 0 && (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h2 className="font-display text-base font-bold text-[#0F2942]">
                              1. Asignaturas Académicas (Notas P1–P4, RP y Competencias)
                            </h2>
                            <p className="text-xs text-slate-500">
                              Los promedios y la C.F. se calculan únicamente cuando están digitados los 4 períodos (P1–P4).
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const anyOpen = academicRows.some((r) => expandedSubj[r.subject.id] ?? r.hasAnyGrade);
                              const next: Record<string, boolean> = {};
                              academicRows.forEach((r) => {
                                next[r.subject.id] = !anyOpen;
                              });
                              setExpandedSubj(next);
                            }}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2942] hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                          >
                            {academicRows.some((r) => expandedSubj[r.subject.id] ?? r.hasAnyGrade)
                              ? 'Ocultar detalle P1–P4'
                              : 'Ver todas las notas P1–P4'}
                          </button>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                          <table className="w-full text-xs text-left border-collapse">
                            <thead className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200">
                              <tr>
                                <th className="py-2.5 px-2 w-8" />
                                <th className="py-2.5 px-3 min-w-[170px]">Asignatura</th>
                                {COMP_META.map((cm) => (
                                  <th key={cm.id} title={cm.full} className="py-2.5 px-2 text-center min-w-[54px]">
                                    {cm.code}
                                  </th>
                                ))}
                                <th className="py-2.5 px-2 text-center bg-teal-100/80 text-teal-950 font-bold">C.F.</th>
                                <th className="py-2.5 px-2 text-center bg-purple-50 text-purple-950">C.C.F.</th>
                                <th className="py-2.5 px-2 text-center bg-orange-50 text-orange-950">C.E.F.</th>
                                <th className="py-2.5 px-2 text-center bg-blue-50 text-blue-950">C.E.</th>
                                <th className="py-2.5 px-3 text-center">Estado</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {academicRows.map((row) => {
                                const open = expandedSubj[row.subject.id] ?? row.hasAnyGrade;
                                return (
                                  <React.Fragment key={row.subject.id}>
                                    <tr
                                      className={`transition-colors ${
                                        open
                                          ? 'bg-teal-50/85 hover:bg-teal-50 border-t border-teal-200'
                                          : 'hover:bg-slate-50/80'
                                      }`}
                                    >
                                      <td className={`py-2.5 px-2 text-center ${open ? 'border-l-4 border-l-[#0F766E]' : ''}`}>
                                        <button
                                          type="button"
                                          onClick={() => setExpandedSubj((prev) => ({ ...prev, [row.subject.id]: !open }))}
                                          className={`p-1 rounded transition-colors cursor-pointer ${
                                            open
                                              ? 'bg-[#0F766E] text-white hover:bg-[#0D625B]'
                                              : 'text-slate-500 hover:text-[#0F766E] hover:bg-slate-100'
                                          }`}
                                          aria-label="Ver detalle por períodos"
                                        >
                                          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                        </button>
                                      </td>
                                      <td className={`py-2.5 px-3 font-semibold ${open ? 'text-[#0F766E] font-bold' : 'text-[#0F2942]'}`}>
                                        {row.subject.name}
                                      </td>
                                      {[0, 1, 2, 3].map((i) => {
                                        const comp = row.competencies[i];
                                        const hasAllComp = !!comp?.hasAllPeriods;
                                        const avg = hasAllComp ? comp.avg : 0;
                                        return (
                                          <td
                                            key={i}
                                            className={`py-2.5 px-2 text-center font-mono tabular-nums font-semibold ${!hasAllComp ? 'text-slate-400' : avg < passing ? 'text-red-700' : 'text-slate-800'}`}
                                          >
                                            {hasAllComp ? avg : '—'}
                                          </td>
                                        );
                                      })}
                                      <td className={`py-2.5 px-2 text-center font-mono tabular-nums font-bold ${row.hasAllPeriods ? (row.cf >= passing ? 'bg-teal-50 text-teal-950' : 'bg-red-50 text-red-900') : 'text-slate-400'}`}>
                                        {row.hasAllPeriods ? row.cf : ''}
                                      </td>
                                      <td className="py-2.5 px-2 text-center font-mono tabular-nums text-purple-900">{row.cc ?? '—'}</td>
                                      <td className="py-2.5 px-2 text-center font-mono tabular-nums text-orange-900">{row.ce ?? '—'}</td>
                                      <td className="py-2.5 px-2 text-center font-mono tabular-nums text-blue-900">{row.exEspecial ?? '—'}</td>
                                      <td className={`py-2.5 px-3 text-center font-semibold whitespace-nowrap ${row.status === 'Aprobado' ? 'text-emerald-700' : row.status === 'Reprobado' || row.status === 'Reprobado (RI)' ? 'text-red-700' : 'text-amber-700'}`}>
                                        {row.status}
                                      </td>
                                    </tr>
                                    {open && (
                                      <tr className="bg-teal-50/45 border-b-2 border-teal-200">
                                        <td colSpan={11} className="p-3 border-l-4 border-l-[#0F766E]">
                                          <div className="overflow-x-auto rounded-lg border border-teal-300 bg-white shadow-xs">
                                            <table className="w-full text-[11px] border-collapse">
                                              <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                                                <tr>
                                                  <th className="py-1.5 px-2 text-left">Competencia</th>
                                                  <th className="py-1.5 px-1.5 text-center">P1</th>
                                                  <th className="py-1.5 px-1.5 text-center bg-amber-50">RP1</th>
                                                  <th className="py-1.5 px-1.5 text-center">P2</th>
                                                  <th className="py-1.5 px-1.5 text-center bg-amber-50">RP2</th>
                                                  <th className="py-1.5 px-1.5 text-center">P3</th>
                                                  <th className="py-1.5 px-1.5 text-center bg-amber-50">RP3</th>
                                                  <th className="py-1.5 px-1.5 text-center">P4</th>
                                                  <th className="py-1.5 px-1.5 text-center bg-amber-50">RP4</th>
                                                  <th className="py-1.5 px-2 text-center bg-teal-50 font-bold">Prom.</th>
                                                </tr>
                                              </thead>
                                              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                                                {row.competencies.map((c, idx) => {
                                                  const pCls = (v: number | null) =>
                                                    v === null
                                                      ? 'text-slate-400'
                                                      : v < passing
                                                        ? 'bg-red-50/90 text-red-700 font-bold'
                                                        : 'text-slate-800';
                                                  const rpCls = (v: number | null) =>
                                                    v === null
                                                      ? 'bg-amber-50/40 text-amber-900/50'
                                                      : v >= passing
                                                        ? 'bg-emerald-50/70 text-emerald-800 font-bold'
                                                        : 'bg-red-50/70 text-red-700 font-bold';
                                                  return (
                                                    <tr key={c.compId}>
                                                      <td className="py-1.5 px-2 font-sans text-slate-800">C{idx + 1}. {c.name}</td>
                                                      <td className={`py-1.5 px-1.5 text-center ${pCls(c.p1)}`}>{c.p1 ?? '—'}</td>
                                                      <td className={`py-1.5 px-1.5 text-center ${rpCls(c.rp1)}`}>{c.rp1 ?? '—'}</td>
                                                      <td className={`py-1.5 px-1.5 text-center ${pCls(c.p2)}`}>{c.p2 ?? '—'}</td>
                                                      <td className={`py-1.5 px-1.5 text-center ${rpCls(c.rp2)}`}>{c.rp2 ?? '—'}</td>
                                                      <td className={`py-1.5 px-1.5 text-center ${pCls(c.p3)}`}>{c.p3 ?? '—'}</td>
                                                      <td className={`py-1.5 px-1.5 text-center ${rpCls(c.rp3)}`}>{c.rp3 ?? '—'}</td>
                                                      <td className={`py-1.5 px-1.5 text-center ${pCls(c.p4)}`}>{c.p4 ?? '—'}</td>
                                                      <td className={`py-1.5 px-1.5 text-center ${rpCls(c.rp4)}`}>{c.rp4 ?? '—'}</td>
                                                      <td className={`py-1.5 px-2 text-center font-bold bg-teal-50/50 ${c.hasAllPeriods && c.avg < passing ? 'text-red-700' : c.hasAllPeriods ? 'text-teal-950' : 'text-slate-400'}`}>
                                                        {c.hasAllPeriods ? c.avg : '—'}
                                                      </td>
                                                    </tr>
                                                  );
                                                })}
                                              </tbody>
                                            </table>
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* 2. Módulos Técnicos (RAE) */}
                    {techModules.some((m) => m.raes.some((r) => r.valorObtenido > 0)) && (
                      <div className="space-y-3">
                        <h2 className="font-display text-base font-bold text-[#0F2942]">
                          2. Módulos Técnicos (Resultados de Aprendizaje — RAE)
                        </h2>
                        {techModules
                          .filter((m) => m.raes.some((r) => r.valorObtenido > 0))
                          .map((mod) => (
                            <div key={mod.subject.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                              <div className="bg-[#0F2942] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <span className="font-mono text-xs font-bold text-teal-300 mr-2">{mod.subject.code}</span>
                                  <span className="text-sm font-bold">{mod.subject.name}</span>
                                </div>
                                <div className="text-xs font-semibold">
                                  <span className="text-slate-300 mr-3 font-mono">
                                    {mod.raesLogrados}/{mod.totalRaes} RAEs · {mod.puntosObtenidos}/{mod.puntosTotales} pts
                                  </span>
                                  <span className={mod.status === 'Aprobado' ? 'text-emerald-300' : mod.status === 'Reprobado (RI)' ? 'text-red-300' : 'text-amber-300'}>
                                    {mod.status}
                                  </span>
                                </div>
                              </div>
                              <div className="overflow-x-auto">
                                <table className="w-full text-xs text-left border-collapse">
                                  <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                                    <tr>
                                      <th className="py-2 px-3">RAE</th>
                                      <th className="py-2 px-2 text-center bg-amber-50/70">Valor Max</th>
                                      <th className="py-2 px-2 text-center">1ª Op.</th>
                                      <th className="py-2 px-2 text-center">2ª Op.</th>
                                      <th className="py-2 px-2 text-center">3ª Op.</th>
                                      <th className="py-2 px-2 text-center bg-emerald-50/60">Nota</th>
                                      <th className="py-2 px-3 text-center">Estado</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {mod.raes.map((ra) => (
                                      <tr key={ra.compId}>
                                        <td className="py-2.5 px-3">
                                          <div className="font-mono font-bold text-[#0F2942]">{ra.code}</div>
                                          {ra.description && <div className="text-[11px] text-slate-600">{ra.description}</div>}
                                        </td>
                                        <td className="py-2.5 px-2 text-center font-mono bg-amber-50/25">{ra.maxScore} pts</td>
                                        <td className="py-2.5 px-2 text-center font-mono">{ra.op1 ?? '—'}</td>
                                        <td className="py-2.5 px-2 text-center font-mono">{ra.op2 ?? '—'}</td>
                                        <td className="py-2.5 px-2 text-center font-mono">{ra.op3 ?? '—'}</td>
                                        <td className="py-2.5 px-2 text-center font-mono font-bold bg-emerald-50/30">
                                          {ra.valorObtenido > 0 ? ra.valorObtenido : '—'}
                                        </td>
                                        <td className={`py-2.5 px-3 text-center font-semibold ${ra.estadoRae === 'Logrado' ? 'text-emerald-700' : ra.estadoRae === 'En proceso' ? 'text-amber-700' : 'text-slate-400'}`}>
                                          {ra.estadoRae}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {tab === 'attendance' && (
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Fecha</th>
                      <th className="px-4 py-3">Estado</th>
                      <th className="px-4 py-3">Observación</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {studentAttendance.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-4 py-10 text-center text-slate-500">
                          No hay registros de asistencia todavía.
                        </td>
                      </tr>
                    ) : (
                      studentAttendance.map((a) => (
                        <tr key={a.id}>
                          <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">{formatShortDate(a.date)}</td>
                          <td className="px-4 py-3 font-semibold text-xs whitespace-nowrap">
                            <span
                              className={
                                a.status === 'P'
                                  ? 'text-emerald-700'
                                  : a.status === 'A'
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                              }
                            >
                              {ATTENDANCE_LABELS[a.status]}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600">{a.note || '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

          </>
        )}
      </main>

      {/* Mobile thumb-zone bottom navigation bar */}
      <nav
        aria-label="Navegación móvil"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-3"
      >
        {navItems.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] cursor-pointer ${
                active ? 'text-[#0F766E]' : 'text-slate-500'
              }`}
            >
              {item.icon}
              <span className="text-[11px] font-medium tracking-tight">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
