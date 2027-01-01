import React, { useEffect, useMemo, useState } from 'react';
import {
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
} from 'firebase/firestore';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import {
  ArrowLeft,
  BarChart3,
  CalendarCheck,
  ClipboardList,
  Database,
  LayoutDashboard,
  Layers,
  LogOut,
  Menu,
  Settings,
  Smartphone,
  UserCheck,
  Users,
  X,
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
import { seedDemoSchoolData } from '../lib/seedData';
import {
  AttendanceRecord,
  DEFAULT_PERIODS,
  DEFAULT_SCHOOL_EMBLEM_URL,
  Grade,
  GradeEntry,
  Level,
  SchoolSettings,
  Section,
  StaffAccessEntry,
  StaffMember,
  Student,
  Subject,
  isMetaGradeEntry,
} from '../types';
import { AttendanceView } from './admin/AttendanceView';
import { EnrollmentView } from './admin/EnrollmentView';
import { GradesView } from './admin/GradesView';
import { ReportsView } from './admin/ReportsView';
import { SettingsView } from './admin/SettingsView';
import { StaffView } from './admin/StaffView';
import { StructureView } from './admin/StructureView';
import { FamilyPortal } from './FamilyPortal';
import { PWAInstallButton } from './PWAInstallButton';

type AdminTab =
  | 'overview'
  | 'structure'
  | 'enrollment'
  | 'staff'
  | 'attendance'
  | 'grades'
  | 'reports'
  | 'settings';

const DEFAULT_SCHOOL: SchoolSettings = {
  id: 'school',
  name: 'Eduflow Centro Educativo',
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

interface AdminDashboardProps {
  schoolId: string;
  isAdmin: boolean;
  onBackToSchools?: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  schoolId,
  isAdmin,
  onBackToSchools,
}) => {
  const { user, authReady, isSuperAdmin, logOut } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [previewStudent, setPreviewStudent] = useState<Student | null>(null);
  const [showFamilyPreview, setShowFamilyPreview] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  const [school, setSchool] = useState<SchoolSettings>({ ...DEFAULT_SCHOOL, code: schoolId });
  const [levels, setLevels] = useState<Level[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [staffAccessList, setStaffAccessList] = useState<StaffAccessEntry[]>([]);
  const [myStaffAccess, setMyStaffAccess] = useState<StaffAccessEntry | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [gradeEntries, setGradeEntries] = useState<GradeEntry[]>([]);

  const uid = user?.uid || '';

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  useEffect(() => {
    if (!authReady || !uid || !schoolId) return;

    // Reset state cleanly when switching schools
    setSchool({ ...DEFAULT_SCHOOL, code: schoolId });
    setLevels([]);
    setGrades([]);
    setSections([]);
    setSubjects([]);
    setStaff([]);
    setStaffAccessList([]);
    setMyStaffAccess(null);
    setStudents([]);
    setAttendanceRecords([]);
    setGradeEntries([]);

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        schoolDocRef(schoolId, 'settings', 'school'),
        (snap) => {
          if (snap.exists()) {
            setSchool({ id: snap.id, ...(snap.data() as Omit<SchoolSettings, 'id'>) });
          } else {
            getDoc(doc(db, 'schools', schoolId))
              .then((regSnap) => {
                if (regSnap.exists()) {
                  const r = regSnap.data();
                  setSchool((prev) => ({
                    ...prev,
                    name: r.name || prev.name,
                    code: r.code || schoolId,
                    address: r.address || '',
                    schoolPhone: r.schoolPhone || '',
                    principalName: r.principalName || '',
                    academicYear: r.academicYear || prev.academicYear,
                    passingScore: typeof r.passingScore === 'number' ? r.passingScore : 70,
                  }));
                }
              })
              .catch(() => {});
          }
        },
        (err) => console.warn('settings err:', err)
      )
    );

    unsubs.push(
      onSnapshot(query(schoolCol(schoolId, 'levels'), limit(100)), (s) => {
        setLevels(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Level, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(schoolId, 'levels')))
    );
    unsubs.push(
      onSnapshot(query(schoolCol(schoolId, 'grades'), limit(200)), (s) => {
        setGrades(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Grade, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(schoolId, 'grades')))
    );
    unsubs.push(
      onSnapshot(query(schoolCol(schoolId, 'sections'), limit(300)), (s) => {
        setSections(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Section, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(schoolId, 'sections')))
    );
    unsubs.push(
      onSnapshot(query(schoolCol(schoolId, 'subjects'), limit(300)), (s) => {
        setSubjects(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Subject, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(schoolId, 'subjects')))
    );
    unsubs.push(
      onSnapshot(query(schoolCol(schoolId, 'students'), limit(500)), (s) => {
        setStudents(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Student, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(schoolId, 'students')))
    );
    unsubs.push(
      onSnapshot(query(schoolCol(schoolId, 'attendanceRecords'), limit(500)), (s) => {
        setAttendanceRecords(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(schoolId, 'attendanceRecords')))
    );
    unsubs.push(
      onSnapshot(query(schoolCol(schoolId, 'gradeEntries'), limit(500)), (s) => {
        setGradeEntries(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GradeEntry, 'id'>) })));
      }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(schoolId, 'gradeEntries')))
    );

    if (isAdmin) {
      unsubs.push(
        onSnapshot(query(schoolCol(schoolId, 'staff'), limit(200)), (s) => {
          setStaff(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) })));
        }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(schoolId, 'staff')))
      );
      unsubs.push(
        onSnapshot(query(schoolCol(schoolId, 'staffAccess'), limit(100)), (s) => {
          setStaffAccessList(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffAccessEntry, 'id'>) })));
        }, (err) => handleFirestoreError(err, OperationType.LIST, schoolPath(schoolId, 'staffAccess')))
      );
    } else {
      unsubs.push(
        onSnapshot(
          schoolDocRef(schoolId, 'staffAccess', uid),
          (snap) => {
            if (snap.exists()) {
              setMyStaffAccess({ id: snap.id, ...(snap.data() as Omit<StaffAccessEntry, 'id'>) });
            } else {
              setMyStaffAccess(null);
            }
          },
          (err) => console.warn('myStaffAccess err:', err)
        )
      );
    }

    return () => unsubs.forEach((u) => u());
  }, [authReady, uid, schoolId, isAdmin]);

  const isRestrictedTeacher = !isAdmin && (!myStaffAccess || myStaffAccess.role === 'docente');
  const assignedSubjectKeys = myStaffAccess?.assignedSubjectKeys || [];

  const overviewStats = useMemo(() => {
    const activeStudents = students.filter((s) => s.status === 'Activo').length;
    const totalAtt = attendanceRecords.length;
    const presentish = attendanceRecords.filter((r) => r.status !== 'A').length;
    const attPct = totalAtt ? ((presentish / totalAtt) * 100).toFixed(1) : '—';
    const regularGrades = gradeEntries.filter((g) => !isMetaGradeEntry(g));
    const avgScore = regularGrades.length
      ? (regularGrades.reduce((sum, g) => sum + g.finalScore, 0) / regularGrades.length).toFixed(1)
      : '—';

    const byDate = new Map<string, { label: string; Asistencia: number }>();
    const counts = new Map<string, { total: number; ok: number }>();
    attendanceRecords.forEach((r) => {
      const curr = counts.get(r.date) || { total: 0, ok: 0 };
      curr.total += 1;
      if (r.status !== 'A') curr.ok += 1;
      counts.set(r.date, curr);
    });
    Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-10)
      .forEach(([dt, c]) => {
        byDate.set(dt, { label: dt.slice(5), Asistencia: Math.round((c.ok / c.total) * 100) });
      });

    return {
      activeStudents,
      attPct,
      avgScore,
      chart: Array.from(byDate.values()),
    };
  }, [students, attendanceRecords, gradeEntries]);

  const handleSeedDemo = async () => {
    if (!isSuperAdmin || !user?.email) return;
    setSeeding(true);
    try {
      const res = await seedDemoSchoolData(schoolId, uid, user.email, school.name !== DEFAULT_SCHOOL.name ? school.name : undefined);
      notify(`Importación completada: ${res.studentsCount} alumnos, asignaturas académicas y módulos técnicos listos.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron importar los datos.';
      notify(msg.includes('permission') ? 'Permiso denegado al escribir en Firestore. Verifica que tu correo sea administrador verificado.' : 'Ocurrió un error al importar los datos. Reintenta en unos segundos.');
    } finally {
      setSeeding(false);
    }
  };

  if (showFamilyPreview) {
    return (
      <FamilyPortal
        previewStudent={previewStudent || students[0] || null}
        previewData={{
          school,
          levels,
          grades,
          sections,
          subjects,
          gradeEntries,
          attendanceRecords,
        }}
        onExitPreview={() => {
          setShowFamilyPreview(false);
          setPreviewStudent(null);
        }}
      />
    );
  }

  const navItems: { id: AdminTab; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Resumen', icon: <LayoutDashboard className="h-4 w-4 shrink-0" /> },
    { id: 'structure', label: 'Estructura', icon: <Layers className="h-4 w-4 shrink-0" /> },
    { id: 'enrollment', label: 'Matrícula', icon: <Users className="h-4 w-4 shrink-0" /> },
    { id: 'staff', label: 'Personal', icon: <UserCheck className="h-4 w-4 shrink-0" /> },
    { id: 'attendance', label: 'Asistencia', icon: <CalendarCheck className="h-4 w-4 shrink-0" /> },
    { id: 'grades', label: 'Calificaciones', icon: <ClipboardList className="h-4 w-4 shrink-0" /> },
    { id: 'reports', label: 'Reportes', icon: <BarChart3 className="h-4 w-4 shrink-0" /> },
    { id: 'settings', label: 'Configuración', icon: <Settings className="h-4 w-4 shrink-0" /> },
  ];

  const activeLabel = navItems.find((n) => n.id === activeTab)?.label || 'Resumen';

  const SidebarContent = (
    <div className="flex flex-col h-full bg-[#0F2942] text-slate-200">
      <div className="h-16 px-5 flex items-center gap-3 border-b border-white/10 shrink-0">
        <img
          src={school.logoDataUrl || DEFAULT_SCHOOL_EMBLEM_URL}
          alt="Logo"
          referrerPolicy="no-referrer"
          className="h-8 w-8 rounded-md bg-white object-contain p-0.5 shrink-0"
        />
        <div className="min-w-0">
          <span className="block font-display font-bold text-white truncate text-sm leading-tight">
            {school.name || 'Eduflow'}
          </span>
          <span className="block font-mono text-[10px] text-slate-400 truncate">
            {school.code || schoolId}
          </span>
        </div>
      </div>

      {onBackToSchools && (
        <div className="px-3 pt-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onBackToSchools();
            }}
            className="w-full flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Todos los centros</span>
          </button>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[#0F766E] text-white'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/10 space-y-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            setPreviewStudent(students[0] || null);
            setShowFamilyPreview(true);
            setMobileMenuOpen(false);
          }}
          className="w-full flex items-center gap-2.5 rounded-lg bg-white/10 px-3 py-2 text-xs font-medium text-white hover:bg-white/15 transition-colors cursor-pointer"
        >
          <Smartphone className="h-4 w-4 shrink-0" />
          <span>Ver portal familiar</span>
        </button>

        <div className="px-2 py-1.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-white truncate">{user?.displayName || 'Administrador'}</p>
            <p className="text-[11px] text-slate-400 truncate">{isAdmin ? 'Administrador' : 'Docente'}</p>
          </div>
          <button
            type="button"
            onClick={logOut}
            title="Cerrar sesión"
            className="p-1.5 rounded-md text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full shadow-2xl">{SidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          >
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Cerrar menú"
              className="m-4 p-2 rounded-lg bg-white/90 text-slate-900"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menú"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">Eduflow</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-[#0F2942] truncate">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={() => {
                setPreviewStudent(students[0] || null);
                setShowFamilyPreview(true);
              }}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#0F2942] hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Smartphone className="h-3.5 w-3.5" />
              Portal familiar
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#0F2942]">
                    {school.name || 'Panel Escolar'}
                  </h1>
                  <p className="text-sm text-slate-600">
                    Año escolar {school.academicYear} · {levels.length} niveles · {grades.length} grados · {sections.length} secciones
                  </p>
                </div>

                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={handleSeedDemo}
                    disabled={seeding}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <Database className="h-4 w-4" />
                    {seeding ? 'Importando datos...' : levels.length === 0 ? 'Cargar datos de ejemplo' : 'Actualizar datos de ejemplo'}
                  </button>
                )}
              </div>

              {/* KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <p className="text-xs font-medium text-slate-500">Matrícula activa</p>
                  <p className="mt-1.5 font-mono tabular-nums text-3xl font-bold text-[#0F2942]">
                    {overviewStats.activeStudents}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Sin límite de registros</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <p className="text-xs font-medium text-slate-500">Personal registrado</p>
                  <p className="mt-1.5 font-mono tabular-nums text-3xl font-bold text-[#0F2942]">
                    {staff.length}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Docentes y administrativos</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <p className="text-xs font-medium text-slate-500">Tasa de asistencia</p>
                  <p className="mt-1.5 font-mono tabular-nums text-3xl font-bold text-[#0F766E]">
                    {overviewStats.attPct === '—' ? '—' : `${overviewStats.attPct}%`}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">{attendanceRecords.length} registros</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-slate-500">Promedio global</p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('reports')}
                      className="text-xs font-medium text-[#0F766E] hover:underline cursor-pointer"
                    >
                      Reportes
                    </button>
                  </div>
                  <p className="mt-1.5 font-mono tabular-nums text-3xl font-bold text-[#0F2942]">
                    {overviewStats.avgScore}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Escala 0–100</p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-sm font-semibold text-[#0F2942]">Asistencia diaria (%)</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('attendance')}
                      className="text-xs font-medium text-[#0F766E] hover:underline cursor-pointer"
                    >
                      Abrir pase de lista
                    </button>
                  </div>
                  {overviewStats.chart.length === 0 ? (
                    <div className="h-60 flex flex-col items-center justify-center text-center text-sm text-slate-500 gap-3">
                      <p>Registra asistencia diaria o carga los datos de ejemplo para ver gráficos.</p>
                    </div>
                  ) : (
                    <div className="h-60 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={overviewStats.chart}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                          <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} />
                          <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                          <Tooltip
                            formatter={(val) => [`${val}%`, 'Asistencia']}
                            contentStyle={{ borderRadius: '8px', borderColor: '#E2E8F0', fontSize: '12px' }}
                          />
                          <Bar dataKey="Asistencia" fill="#0F766E" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'structure' && (
            <StructureView
              schoolId={schoolId}
              uid={uid}
              isAdmin={isAdmin}
              levels={levels}
              grades={grades}
              sections={sections}
              subjects={subjects}
              staff={staff}
              students={students}
              onNotify={notify}
            />
          )}

          {activeTab === 'enrollment' && (
            <EnrollmentView
              schoolId={schoolId}
              uid={uid}
              isAdmin={isAdmin}
              school={school}
              levels={levels}
              grades={grades}
              sections={sections}
              subjects={subjects}
              students={students}
              gradeEntries={gradeEntries}
              attendanceRecords={attendanceRecords}
              onNotify={notify}
              onImportData={isSuperAdmin ? handleSeedDemo : undefined}
              importing={seeding}
              onPreviewStudent={(st) => {
                setPreviewStudent(st);
                setShowFamilyPreview(true);
              }}
            />
          )}

          {activeTab === 'staff' && (
            <StaffView
              schoolId={schoolId}
              schoolName={school.name}
              uid={uid}
              isAdmin={isAdmin}
              staff={staff}
              staffAccessList={staffAccessList}
              grades={grades}
              sections={sections}
              subjects={subjects}
              onNotify={notify}
            />
          )}

          {activeTab === 'attendance' && (
            <AttendanceView
              schoolId={schoolId}
              uid={uid}
              school={school}
              grades={grades}
              sections={sections}
              students={students}
              attendanceRecords={attendanceRecords}
              onNotify={notify}
            />
          )}

          {activeTab === 'grades' && (
            <GradesView
              schoolId={schoolId}
              uid={uid}
              school={school}
              grades={grades}
              sections={sections}
              subjects={subjects}
              students={students}
              gradeEntries={gradeEntries}
              attendanceRecords={attendanceRecords}
              isRestrictedTeacher={isRestrictedTeacher}
              assignedSubjectKeys={assignedSubjectKeys}
              onNotify={notify}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              school={school}
              levels={levels}
              grades={grades}
              sections={sections}
              subjects={subjects}
              students={students}
              gradeEntries={gradeEntries}
              attendanceRecords={attendanceRecords}
              onNotify={notify}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              schoolId={schoolId}
              uid={uid}
              isAdmin={isAdmin}
              school={school}
              onUpdated={setSchool}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Transient toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 rounded-lg bg-[#0F2942] px-4 py-2.5 text-sm font-medium text-white shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
};
