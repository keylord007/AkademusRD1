import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowRight,
  Building2,
  Database,
  Edit2,
  KeyRound,
  LogOut,
  Plus,
  Power,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  db,
  handleFirestoreError,
  OperationType,
  sanitizeSchoolCode,
  schoolCol,
  schoolDocRef,
} from '../lib/firebase';
import {
  deleteSchoolShallow,
  migrateLegacyRootSchoolData,
  seedDemoSchoolData,
} from '../lib/seedData';
import {
  DEFAULT_PERIODS,
  DEFAULT_SCHOOL_EMBLEM_URL,
  FIELD_LIMITS,
  ROLE_LABELS,
  SchoolMemberRole,
  SchoolRecord,
  SchoolStatus,
  StaffAccessEntry,
  normalizeEmail,
} from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface SchoolMetrics {
  students: number;
  staff: number;
  sections: number;
  subjects: number;
}

interface SchoolsDashboardProps {
  onSelectSchool: (schoolId: string) => void;
}

export const SchoolsDashboard: React.FC<SchoolsDashboardProps> = ({ onSelectSchool }) => {
  const { user, isSuperAdmin, memberships, logOut } = useAuth();
  const uid = user?.uid || '';

  const [schools, setSchools] = useState<SchoolRecord[]>([]);
  const [metricsBySchool, setMetricsBySchool] = useState<Record<string, SchoolMetrics>>({});
  const [loading, setLoading] = useState(true);
  const [hasLegacyData, setHasLegacyData] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'Todos' | SchoolStatus>('Todos');

  const [toast, setToast] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Create/Edit school modal
  const [showSchoolModal, setShowSchoolModal] = useState(false);
  const [editingSchool, setEditingSchool] = useState<SchoolRecord | null>(null);
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formPrincipal, setFormPrincipal] = useState('');
  const [formYear, setFormYear] = useState('2026-2027');
  const [formPhone, setFormPhone] = useState('');
  const [formAddress, setFormAddress] = useState('');
  const [formPassing, setFormPassing] = useState(70);
  const [formStatus, setFormStatus] = useState<SchoolStatus>('Activo');
  const [savingSchool, setSavingSchool] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<SchoolRecord | null>(null);

  // Per-school access modal
  const [accessSchool, setAccessSchool] = useState<SchoolRecord | null>(null);
  const [accessList, setAccessList] = useState<StaffAccessEntry[]>([]);
  const [loadingAccess, setLoadingAccess] = useState(false);
  const [accessUid, setAccessUid] = useState('');
  const [accessEmail, setAccessEmail] = useState('');
  const [accessRole, setAccessRole] = useState<SchoolMemberRole>('admin');

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3400);
  };

  const loadMetricsForSchools = useCallback(async (list: SchoolRecord[]) => {
    const entries = await Promise.all(
      list.map(async (school) => {
        try {
          const [stuSnap, secSnap, subSnap, stfSnap] = await Promise.all([
            getCountFromServer(schoolCol(school.id, 'students')),
            getCountFromServer(schoolCol(school.id, 'sections')),
            getCountFromServer(schoolCol(school.id, 'subjects')),
            getCountFromServer(schoolCol(school.id, 'staff')).catch(() => null),
          ]);
          return [
            school.id,
            {
              students: stuSnap.data().count,
              sections: secSnap.data().count,
              subjects: subSnap.data().count,
              staff: stfSnap ? stfSnap.data().count : 0,
            },
          ] as const;
        } catch {
          return [school.id, { students: 0, staff: 0, sections: 0, subjects: 0 }] as const;
        }
      })
    );
    setMetricsBySchool(Object.fromEntries(entries));
  }, []);

  const loadSchools = useCallback(async () => {
    if (!uid) return;
    setLoading(true);
    try {
      let list: SchoolRecord[] = [];
      if (isSuperAdmin) {
        const snap = await getDocs(query(collection(db, 'schools'), limit(100)));
        list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SchoolRecord, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name));

        // Check once if legacy single-tenant root data exists for migration
        try {
          const legacySnap = await getDocs(query(collection(db, 'levels'), limit(1)));
          setHasLegacyData(!legacySnap.empty);
        } catch {
          setHasLegacyData(false);
        }
      } else {
        const docs = await Promise.all(
          memberships.map(async (m) => {
            const snap = await getDoc(doc(db, 'schools', m.schoolId));
            if (!snap.exists()) return null;
            return { id: snap.id, ...(snap.data() as Omit<SchoolRecord, 'id'>) };
          })
        );
        list = docs.filter((d): d is SchoolRecord => Boolean(d));
      }

      setSchools(list);
      await loadMetricsForSchools(list);
    } catch (err) {
      console.error(err);
      notify('No se pudieron cargar los centros educativos.');
    } finally {
      setLoading(false);
    }
  }, [uid, isSuperAdmin, memberships, loadMetricsForSchools]);

  useEffect(() => {
    loadSchools();
  }, [loadSchools]);

  const roleBySchoolId = useMemo(() => {
    const map: Record<string, SchoolMemberRole> = {};
    memberships.forEach((m) => {
      map[m.schoolId] = m.role;
    });
    return map;
  }, [memberships]);

  const filteredSchools = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return schools.filter((s) => {
      if (statusFilter !== 'Todos' && s.status !== statusFilter) return false;
      if (!term) return true;
      return (
        s.name.toLowerCase().includes(term) ||
        s.code.toLowerCase().includes(term) ||
        s.principalName.toLowerCase().includes(term)
      );
    });
  }, [schools, searchTerm, statusFilter]);

  const globalTotals = useMemo(() => {
    const activeCount = schools.filter((s) => s.status === 'Activo').length;
    const totalStudents = Object.values(metricsBySchool).reduce((sum, m) => sum + m.students, 0);
    const totalStaff = Object.values(metricsBySchool).reduce((sum, m) => sum + m.staff, 0);
    return { activeCount, totalCount: schools.length, totalStudents, totalStaff };
  }, [schools, metricsBySchool]);

  const openCreateModal = () => {
    setEditingSchool(null);
    setFormName('');
    setFormCode(`CENTRO-${String(schools.length + 1).padStart(3, '0')}`);
    setFormPrincipal('');
    setFormYear('2026-2027');
    setFormPhone('');
    setFormAddress('');
    setFormPassing(70);
    setFormStatus('Activo');
    setShowSchoolModal(true);
  };

  const openEditModal = (school: SchoolRecord) => {
    setEditingSchool(school);
    setFormName(school.name);
    setFormCode(school.code);
    setFormPrincipal(school.principalName);
    setFormYear(school.academicYear);
    setFormPhone(school.schoolPhone);
    setFormAddress(school.address);
    setFormPassing(school.passingScore);
    setFormStatus(school.status);
    setShowSchoolModal(true);
  };

  const handleSaveSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || formName.trim().length < 2) return;
    setSavingSchool(true);
    const cleanCode = sanitizeSchoolCode(formCode || `CENTRO-${Date.now().toString(36)}`);
    const payload = {
      name: formName.trim().slice(0, FIELD_LIMITS.schoolName),
      code: cleanCode || 'CENTRO-001',
      principalName: formPrincipal.trim().slice(0, FIELD_LIMITS.nameLong),
      academicYear: formYear.trim().slice(0, 24) || '2026-2027',
      schoolPhone: formPhone.trim().slice(0, FIELD_LIMITS.phone),
      address: formAddress.trim().slice(0, FIELD_LIMITS.address),
      passingScore: Math.max(0, Math.min(100, Number(formPassing) || 70)),
      status: formStatus,
    };

    try {
      if (editingSchool) {
        const batch = writeBatch(db);
        batch.update(doc(db, 'schools', editingSchool.id), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
        const settingsRef = schoolDocRef(editingSchool.id, 'settings', 'school');
        const settingsSnap = await getDoc(settingsRef);
        if (settingsSnap.exists()) {
          batch.update(settingsRef, {
            name: payload.name,
            code: payload.code,
            principalName: payload.principalName,
            academicYear: payload.academicYear,
            schoolPhone: payload.schoolPhone,
            address: payload.address,
            passingScore: payload.passingScore,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        notify('Centro educativo actualizado.');
      } else {
        const schoolId = cleanCode || `CENTRO_${Date.now().toString(36).toUpperCase()}`;
        const existingSnap = await getDoc(doc(db, 'schools', schoolId));
        if (existingSnap.exists()) {
          notify(`Ya existe un centro con el código ${schoolId}. Elige otro código.`);
          setSavingSchool(false);
          return;
        }
        const batch = writeBatch(db);
        batch.set(doc(db, 'schools', schoolId), {
          ...payload,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(schoolDocRef(schoolId, 'settings', 'school'), {
          name: payload.name,
          code: payload.code,
          address: payload.address,
          schoolPhone: payload.schoolPhone,
          principalName: payload.principalName,
          academicYear: payload.academicYear,
          passingScore: payload.passingScore,
          periods: DEFAULT_PERIODS,
          logoDataUrl: '',
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        notify(`Centro "${payload.name}" creado de forma independiente.`);
      }
      setShowSchoolModal(false);
      await loadSchools();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'schools');
    } finally {
      setSavingSchool(false);
    }
  };

  const handleToggleStatus = async (school: SchoolRecord) => {
    if (!isSuperAdmin) return;
    const nextStatus: SchoolStatus = school.status === 'Activo' ? 'Inactivo' : 'Activo';
    try {
      await updateDoc(doc(db, 'schools', school.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      setSchools((prev) =>
        prev.map((s) => (s.id === school.id ? { ...s, status: nextStatus } : s))
      );
      notify(`Centro marcado como ${nextStatus.toLowerCase()}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `schools/${school.id}`);
    }
  };

  const handleConfirmDelete = async () => {
    if (!isSuperAdmin || !deleteTarget) return;
    setBusyAction(true);
    try {
      await deleteSchoolShallow(deleteTarget.id);
      setDeleteTarget(null);
      notify(`Centro "${deleteTarget.name}" eliminado.`);
      await loadSchools();
    } catch (err) {
      console.error(err);
      notify('No se pudo eliminar completamente el centro.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateDemoSchool = async () => {
    if (!isSuperAdmin || !user?.email) return;
    setBusyAction(true);
    try {
      const schoolId = 'CENTRO-001';
      await seedDemoSchoolData(schoolId, uid, user.email);
      notify('Centro Politécnico creado con datos iniciales en un espacio independiente.');
      await loadSchools();
    } catch (err) {
      console.error(err);
      notify('No se pudo crear el centro de ejemplo.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleMigrateLegacy = async () => {
    if (!isSuperAdmin) return;
    setBusyAction(true);
    try {
      const res = await migrateLegacyRootSchoolData('CENTRO-001', uid);
      notify(`Migración completada: ${res.migratedDocs} registros copiados al centro independiente.`);
      await loadSchools();
    } catch (err) {
      console.error(err);
      notify('Error al migrar los datos previos.');
    } finally {
      setBusyAction(false);
    }
  };

  const openAccessModal = async (school: SchoolRecord) => {
    setAccessSchool(school);
    setAccessUid('');
    setAccessEmail('');
    setAccessRole('admin');
    setLoadingAccess(true);
    try {
      const snap = await getDocs(query(schoolCol(school.id, 'staffAccess'), limit(100)));
      setAccessList(
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffAccessEntry, 'id'>) }))
      );
    } catch (err) {
      console.error(err);
      setAccessList([]);
    } finally {
      setLoadingAccess(false);
    }
  };

  const handleGrantSchoolAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessSchool) return;
    const cleanUid = accessUid.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanUid) return;
    setBusyAction(true);
    try {
      const memberId = `${accessSchool.id}_${cleanUid}`;
      const cleanEmail = normalizeEmail(accessEmail);
      const now = serverTimestamp();

      const accessRef = schoolDocRef(accessSchool.id, 'staffAccess', cleanUid);
      const memberRef = doc(db, 'schoolMembers', memberId);

      const existingAccess = await getDoc(accessRef);
      if (existingAccess.exists()) {
        await updateDoc(accessRef, { email: cleanEmail, role: accessRole });
      } else {
        await setDoc(accessRef, {
          uid: cleanUid,
          email: cleanEmail,
          role: accessRole,
          ownerId: uid,
          createdAt: now,
        });
      }

      const existingMember = await getDoc(memberRef);
      if (existingMember.exists()) {
        await updateDoc(memberRef, {
          schoolName: accessSchool.name.slice(0, FIELD_LIMITS.schoolName),
          email: cleanEmail,
          role: accessRole,
        });
      } else {
        await setDoc(memberRef, {
          schoolId: accessSchool.id,
          schoolName: accessSchool.name.slice(0, FIELD_LIMITS.schoolName),
          uid: cleanUid,
          email: cleanEmail,
          role: accessRole,
          ownerId: uid,
          createdAt: now,
        });
      }

      setAccessUid('');
      setAccessEmail('');
      notify(`Acceso de ${ROLE_LABELS[accessRole]} asignado a ${accessSchool.name}.`);
      await openAccessModal(accessSchool);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `schools/${accessSchool.id}/staffAccess`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevokeSchoolAccess = async (targetUid: string) => {
    if (!accessSchool) return;
    setBusyAction(true);
    try {
      await deleteDoc(schoolDocRef(accessSchool.id, 'staffAccess', targetUid));
      await deleteDoc(doc(db, 'schoolMembers', `${accessSchool.id}_${targetUid}`)).catch(() => {});
      setAccessList((prev) => prev.filter((item) => item.uid !== targetUid));
      notify('Acceso revocado para este centro.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `schools/${accessSchool.id}/staffAccess/${targetUid}`);
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 h-16 bg-[#0F2942] text-white border-b border-white/10 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={DEFAULT_SCHOOL_EMBLEM_URL}
            alt="Eduflow"
            referrerPolicy="no-referrer"
            className="h-8 w-8 rounded-md bg-white object-contain p-0.5 shrink-0"
          />
          <div className="min-w-0">
            <p className="font-display font-bold text-sm leading-tight truncate">
              Eduflow · Centros Educativos
            </p>
            <p className="text-[11px] text-slate-300 truncate">
              {isSuperAdmin ? 'Panel maestro de administración multi-centro' : 'Selecciona un centro asignado'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton variant="compact" />
          <div className="hidden sm:block text-right">
            <p className="text-xs font-medium text-white truncate max-w-[180px]">
              {user?.displayName || user?.email}
            </p>
            <p className="text-[11px] text-slate-300">
              {isSuperAdmin ? 'Superadministrador' : 'Gestión multi-centro'}
            </p>
          </div>
          <button
            type="button"
            onClick={logOut}
            title="Cerrar sesión"
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Salir</span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Heading + primary CTA */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-[#0F2942]">
              Gestión de centros independientes
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Cada centro mantiene sus propios estudiantes, docentes, calificaciones, asistencia, usuarios y logo por separado.
            </p>
          </div>
          {isSuperAdmin && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0D625B] cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Nuevo centro educativo
            </button>
          )}
        </div>

        {/* Global KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Centros activos</p>
            <p className="mt-1.5 font-mono tabular-nums text-3xl font-bold text-[#0F2942]">
              {globalTotals.activeCount}
              <span className="text-base font-normal text-slate-400"> / {globalTotals.totalCount}</span>
            </p>
            <p className="mt-1 text-xs text-slate-500">Instituciones registradas</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Estudiantes totales</p>
            <p className="mt-1.5 font-mono tabular-nums text-3xl font-bold text-[#0F766E]">
              {globalTotals.totalStudents}
            </p>
            <p className="mt-1 text-xs text-slate-500">Suma entre centros</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Personal registrado</p>
            <p className="mt-1.5 font-mono tabular-nums text-3xl font-bold text-[#0F2942]">
              {globalTotals.totalStaff}
            </p>
            <p className="mt-1 text-xs text-slate-500">Docentes y administrativos</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Nivel de acceso</p>
            <p className="mt-1.5 text-xl font-bold text-[#0F2942]">
              {isSuperAdmin ? 'Superadministrador' : 'Multi-centro'}
            </p>
            <p className="mt-1 text-xs text-slate-500 truncate">{user?.email}</p>
          </div>
        </div>

        {/* Search & Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por nombre, código o director..."
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-[#0F2942] focus:border-[#0F766E] focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1">
            {(['Todos', 'Activo', 'Inactivo'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  statusFilter === status
                    ? 'bg-[#0F2942] text-white'
                    : 'text-slate-600 hover:text-[#0F2942]'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>

        {/* Legacy Migration Banner (shown to super-admin if legacy root data exists and CENTRO-001 not yet migrated) */}
        {isSuperAdmin && hasLegacyData && !schools.some((s) => s.id === 'CENTRO-001') && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-amber-950">
                Se detectaron datos anteriores sin asignar a un centro independiente
              </p>
              <p className="text-xs text-amber-900/80 mt-0.5">
                Puedes migrarlos al espacio independiente <span className="font-mono font-semibold">CENTRO-001</span> sin perder ningún estudiante ni calificación.
              </p>
            </div>
            <button
              type="button"
              disabled={busyAction}
              onClick={handleMigrateLegacy}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-900 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Database className="h-3.5 w-3.5" />
              {busyAction ? 'Migrando...' : 'Migrar datos existentes'}
            </button>
          </div>
        )}

        {/* Schools Grid */}
        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            Cargando centros educativos...
          </div>
        ) : filteredSchools.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-[#0F2942]">
              <Building2 className="h-6 w-6" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-[#0F2942]">
                {schools.length === 0 ? 'Aún no hay centros creados' : 'Sin resultados para tu búsqueda'}
              </h2>
              <p className="text-sm text-slate-600 mt-1 max-w-md mx-auto">
                {schools.length === 0
                  ? 'Crea un nuevo centro educativo vacío o inicializa el Politécnico con los datos de ejemplo en su propio espacio independiente.'
                  : 'Prueba otro término de búsqueda o cambia el filtro de estado.'}
              </p>
            </div>
            {isSuperAdmin && schools.length === 0 && (
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Crear centro vacío
                </button>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleCreateDemoSchool}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#0F2942] hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <Database className="h-4 w-4" />
                  {busyAction ? 'Creando...' : 'Crear Politécnico con datos iniciales'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {filteredSchools.map((school) => {
              const m = metricsBySchool[school.id] || {
                students: 0,
                staff: 0,
                sections: 0,
                subjects: 0,
              };
              const myRole = isSuperAdmin ? 'admin' : roleBySchoolId[school.id];
              const canManageAccess = isSuperAdmin || myRole === 'admin' || myRole === 'director';

              return (
                <article
                  key={school.id}
                  className="rounded-xl border border-slate-200 bg-white flex flex-col overflow-hidden"
                >
                  <div className="p-5 flex-1 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[11px] font-mono font-semibold text-slate-500">
                          {school.code} · {school.academicYear}
                        </p>
                        <h3 className="mt-1 font-display text-base font-bold text-[#0F2942] leading-snug line-clamp-2">
                          {school.name}
                        </h3>
                      </div>
                      <span
                        className={`text-xs font-semibold shrink-0 ${
                          school.status === 'Activo' ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {school.status}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600 space-y-0.5">
                      <p className="truncate">
                        <span className="font-medium text-slate-700">Dirección:</span>{' '}
                        {school.principalName || 'Sin asignar'}
                      </p>
                      {!isSuperAdmin && myRole && (
                        <p className="text-[#0F766E] font-medium">
                          Tu rol: {ROLE_LABELS[myRole]}
                        </p>
                      )}
                      {school.address && (
                        <p className="text-slate-500 truncate">{school.address}</p>
                      )}
                    </div>

                    {/* Metrics */}
                    <div className="grid grid-cols-4 gap-2 border-t border-slate-100 pt-3 text-center">
                      <div>
                        <p className="font-mono tabular-nums text-base font-bold text-[#0F2942]">
                          {m.students}
                        </p>
                        <p className="text-[11px] text-slate-500">Alumnos</p>
                      </div>
                      <div>
                        <p className="font-mono tabular-nums text-base font-bold text-[#0F2942]">
                          {m.staff}
                        </p>
                        <p className="text-[11px] text-slate-500">Personal</p>
                      </div>
                      <div>
                        <p className="font-mono tabular-nums text-base font-bold text-[#0F2942]">
                          {m.sections}
                        </p>
                        <p className="text-[11px] text-slate-500">Secciones</p>
                      </div>
                      <div>
                        <p className="font-mono tabular-nums text-base font-bold text-[#0F2942]">
                          {m.subjects}
                        </p>
                        <p className="text-[11px] text-slate-500">Materias</p>
                      </div>
                    </div>
                  </div>

                  {/* Card actions */}
                  <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectSchool(school.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2942] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163A5A] cursor-pointer whitespace-nowrap"
                    >
                      Administrar centro
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>

                    <div className="flex items-center gap-1">
                      {canManageAccess && (
                        <button
                          type="button"
                          onClick={() => openAccessModal(school)}
                          title="Usuarios y accesos del centro"
                          className="p-1.5 rounded-md text-slate-600 hover:bg-white hover:text-[#0F766E] cursor-pointer"
                        >
                          <Users className="h-4 w-4" />
                        </button>
                      )}
                      {isSuperAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(school)}
                            title="Editar datos del centro"
                            className="p-1.5 rounded-md text-slate-600 hover:bg-white hover:text-[#0F2942] cursor-pointer"
                          >
                            <Edit2 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(school)}
                            title={school.status === 'Activo' ? 'Desactivar centro' : 'Activar centro'}
                            className="p-1.5 rounded-md text-slate-600 hover:bg-white hover:text-amber-700 cursor-pointer"
                          >
                            <Power className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(school)}
                            title="Eliminar centro"
                            className="p-1.5 rounded-md text-slate-400 hover:bg-white hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Create/Edit School Modal */}
      {showSchoolModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveSchool}
            className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#0F2942]">
                {editingSchool ? 'Editar centro educativo' : 'Registrar nuevo centro educativo'}
              </h2>
              <button
                type="button"
                onClick={() => setShowSchoolModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Nombre oficial del centro
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Ej. Colegio San Miguel"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Código único
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingSchool)}
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    placeholder="CENTRO-002"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase disabled:bg-slate-100 focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Año escolar
                  </label>
                  <input
                    type="text"
                    required
                    value={formYear}
                    onChange={(e) => setFormYear(e.target.value)}
                    placeholder="2026-2027"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Director / Responsable
                  </label>
                  <input
                    type="text"
                    value={formPrincipal}
                    onChange={(e) => setFormPrincipal(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Teléfono
                  </label>
                  <input
                    type="text"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Dirección</label>
                <input
                  type="text"
                  value={formAddress}
                  onChange={(e) => setFormAddress(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Nota mínima de aprobación
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={formPassing}
                    onChange={(e) => setFormPassing(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Estado</label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as SchoolStatus)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                  >
                    <option value="Activo">Activo</option>
                    <option value="Inactivo">Inactivo</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSchoolModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingSchool}
                className="rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer"
              >
                {savingSchool ? 'Guardando...' : editingSchool ? 'Guardar cambios' : 'Crear centro'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Per-School Access Modal */}
      {accessSchool && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white border border-slate-200 shadow-xl p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-[#0F2942]">
                  <ShieldCheck className="h-5 w-5 text-[#0F766E]" />
                  <h2 className="font-display text-lg font-bold">
                    Usuarios y accesos independientes
                  </h2>
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  {accessSchool.name} ({accessSchool.code}). Quienes agregues aquí únicamente verán y administrarán este centro.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAccessSchool(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={handleGrantSchoolAccess}
              className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0F2942]">
                <KeyRound className="h-3.5 w-3.5 text-[#0F766E]" />
                Asignar usuario por UID
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  required
                  value={accessUid}
                  onChange={(e) => setAccessUid(e.target.value)}
                  placeholder="UID del usuario"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono focus:border-[#0F766E] focus:outline-none"
                />
                <input
                  type="email"
                  value={accessEmail}
                  onChange={(e) => setAccessEmail(e.target.value)}
                  placeholder="Correo de referencia"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
                />
                <select
                  value={accessRole}
                  onChange={(e) => setAccessRole(e.target.value as SchoolMemberRole)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
                >
                  <option value="admin">Administrador del centro</option>
                  <option value="director">Director (admin)</option>
                  <option value="coordinador">Coordinador</option>
                  <option value="administrativo">Administrativo</option>
                  <option value="docente">Docente</option>
                </select>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busyAction}
                  className="rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5A] disabled:opacity-50 cursor-pointer"
                >
                  Autorizar en este centro
                </button>
              </div>
            </form>

            <div className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                Cuentas autorizadas ({accessList.length})
              </div>
              {loadingAccess ? (
                <p className="px-4 py-6 text-center text-xs text-slate-500">Cargando...</p>
              ) : accessList.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-slate-500">
                  Ningún usuario específico asignado todavía. Solo el superadministrador accede a este centro.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {accessList.map((entry) => (
                    <div key={entry.uid} className="px-4 py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#0F2942] truncate">
                          {entry.email || entry.uid}
                        </p>
                        <p className="text-xs font-mono text-slate-500 truncate">
                          {ROLE_LABELS[entry.role]} · {entry.uid}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleRevokeSchoolAccess(entry.uid)}
                        className="text-xs font-semibold text-red-700 hover:underline cursor-pointer shrink-0"
                      >
                        Revocar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete School Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 shadow-xl p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-[#0F2942]">
              Eliminar centro educativo
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Esta acción eliminará <strong>{deleteTarget.name}</strong> ({deleteTarget.code}) junto con sus estudiantes, calificaciones, asistencia, personal y permisos asociados. Esta operación no se puede deshacer.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={handleConfirmDelete}
                className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer"
              >
                {busyAction ? 'Eliminando...' : 'Eliminar definitivamente'}
              </button>
            </div>
          </div>
        </div>
      )}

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
