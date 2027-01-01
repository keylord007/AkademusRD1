import { Timestamp } from 'firebase/firestore';

export type StaffRole = 'docente' | 'coordinador' | 'administrativo' | 'director';
export type SchoolMemberRole = StaffRole | 'admin';
export type SchoolStatus = 'Activo' | 'Inactivo';
export type StaffStatus = 'Activo' | 'Licencia' | 'Inactivo';
export type StudentStatus = 'Activo' | 'Retirado' | 'Trasladado';
export type ShiftType = 'Matutina' | 'Vespertina' | 'Nocturna' | 'Extendida';
export type AttendanceCode = 'P' | 'A' | 'T' | 'J';
export type SubjectKind = 'academica' | 'tecnica';
export const SECTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
export type SectionLetter = (typeof SECTION_LETTERS)[number];

export interface PeriodConfig {
  id: string;
  name: string;
}

export interface CompetencyConfig {
  id: string;
  name: string;
  weight: number;
}

export interface SchoolSettings {
  id: string;
  name: string;
  code: string;
  address: string;
  schoolPhone: string;
  principalName: string;
  academicYear: string;
  passingScore: number;
  periods: PeriodConfig[];
  logoDataUrl: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Level {
  id: string;
  name: string;
  order: number;
  description: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Grade {
  id: string;
  levelId: string;
  name: string;
  order: number;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Section {
  id: string;
  levelId: string;
  gradeId: string;
  name: string;
  shift: ShiftType;
  room: string;
  capacity: number;
  teacherStaffId: string;
  teacherName: string;
  titleCode?: string;
  familia?: string;
  description?: string;
  academicSubjectIds?: string[];
  moduleIds?: string[];
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Subject {
  id: string;
  gradeId: string;
  name: string;
  code: string;
  kind?: SubjectKind;
  competencies: CompetencyConfig[];
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StaffTeachingAssignment {
  titleCode: string;
  sectionId: string;
  subjectId: string;
  subjectKind: SubjectKind;
}

export function toSubjectAccessKey(sectionId: string, subjectId: string): string {
  return `${sectionId}__${subjectId}`;
}

export interface StaffMember {
  id: string;
  fullName: string;
  role: StaffRole;
  specialty: string;
  email: string;
  phone: string;
  status: StaffStatus;
  teachingAssignments?: StaffTeachingAssignment[];
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SchoolRecord {
  id: string;
  name: string;
  code: string;
  address: string;
  schoolPhone: string;
  principalName: string;
  academicYear: string;
  passingScore: number;
  status: SchoolStatus;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SchoolMembership {
  id: string;
  schoolId: string;
  schoolName: string;
  uid: string;
  email: string;
  role: SchoolMemberRole;
  ownerId: string;
  createdAt?: Timestamp;
}

export interface StaffAccessEntry {
  id: string;
  uid: string;
  email: string;
  role: SchoolMemberRole;
  linkedStaffId?: string;
  assignedSubjectKeys?: string[];
  ownerId: string;
  createdAt?: Timestamp;
}

export interface Student {
  id: string;
  code: string;
  fullName: string;
  levelId: string;
  gradeId: string;
  sectionId: string;
  groupSection?: string;
  status: StudentStatus;
  tutorName: string;
  tutorEmail: string;
  studentEmail: string;
  guardianPhone: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AttendanceRecord {
  id: string;
  studentId: string;
  studentName: string;
  sectionId: string;
  gradeId: string;
  date: string;
  status: AttendanceCode;
  note: string;
  tutorEmail: string;
  studentEmail: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GradeEntry {
  id: string;
  studentId: string;
  studentName: string;
  sectionId: string;
  gradeId: string;
  subjectId: string;
  subjectName: string;
  periodId: string;
  competencyScores: Record<string, number>;
  finalScore: number;
  comment: string;
  tutorEmail: string;
  studentEmail: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const DEFAULT_SCHOOL_EMBLEM_URL = '/src/assets/images/school_emblem_default_1798236475958.jpg';
export const DEFAULT_CAMPUS_HERO_URL = '/src/assets/images/school_campus_hero_1798236475858.jpg';

export const DEFAULT_PERIODS: PeriodConfig[] = [
  { id: 'P1', name: 'Período 1' },
  { id: 'P2', name: 'Período 2' },
  { id: 'P3', name: 'Período 3' },
  { id: 'P4', name: 'Período 4' },
];

export const DEFAULT_COMPETENCIES: CompetencyConfig[] = [
  { id: 'COMP_1', name: 'Comunicativa', weight: 25 },
  { id: 'COMP_2', name: 'Pensamiento Lógico, Creativo y Crítico', weight: 25 },
  { id: 'COMP_3', name: 'Ética, Ciudadana y Desarrollo Personal', weight: 25 },
  { id: 'COMP_4', name: 'Científica, Tecnológica y Ambiental', weight: 25 },
];

export const DEFAULT_TECHNICAL_RAS: CompetencyConfig[] = [
  { id: 'RA1_1', name: 'RA1.1 · Diseño y fundamentos técnicos', weight: 25 },
  { id: 'RA1_2', name: 'RA1.2 · Implementación práctica', weight: 25 },
  { id: 'RA2_1', name: 'RA2.1 · Aplicación y procedimientos', weight: 25 },
  { id: 'RA2_2', name: 'RA2.2 · Calidad y buenas prácticas', weight: 25 },
];

export function isTechnicalSubject(subject: Subject): boolean {
  return subject.kind === 'tecnica';
}

// Fórmulas oficiales de Control Académico KD (MINERD Técnico Profesional)
export function calcPeriodEffective(score: number, rp?: number | null, passing = 70): number {
  const base = clampScore(score);
  if (base < passing && rp != null && rp > 0) {
    return Math.max(base, clampScore(rp));
  }
  return base;
}

export function calcFinalGradeCF(p1: number, p2: number, p3: number, p4: number): number {
  return Math.round((p1 + p2 + p3 + p4) / 4);
}

export function calcCompletivoCC(cf: number, exam: number): number {
  return Math.round(cf * 0.5 + clampScore(exam) * 0.5);
}

export function calcExtraordinarioCE(cf: number, exam: number): number {
  return Math.round(cf * 0.3 + clampScore(exam) * 0.7);
}

export function isMetaGradeEntry(entry: GradeEntry): boolean {
  return entry.periodId === 'FINAL' || entry.periodId.startsWith('RA_');
}

export const COMP_META = [
  { id: 'COMP_1', code: 'PC1', short: 'Comunicativa', full: 'Comunicativa', tone: 'blue' },
  { id: 'COMP_2', code: 'PC2', short: 'Pens. Lógico/Crítico', full: 'Pensamiento Lógico, Creativo y Crítico', tone: 'purple' },
  { id: 'COMP_3', code: 'PC3', short: 'Ética y Ciudadana', full: 'Ética, Ciudadana y Desarrollo Personal', tone: 'amber' },
  { id: 'COMP_4', code: 'PC4', short: 'Cient. y Tecnológica', full: 'Científica, Tecnológica y Ambiental', tone: 'emerald' },
] as const;

export type AcademicFinalStatus =
  | 'Aprobado'
  | 'Completivo'
  | 'Extraordinario'
  | 'Especial'
  | 'Reprobado'
  | 'Reprobado (RI)'
  | 'En curso';

export function calcAcademicStatus(params: {
  cf: number;
  hasAnyGrade: boolean;
  hasAllPeriods?: boolean;
  cc: number | null;
  ce: number | null;
  ceEspecial: number | null;
  attendancePct: number | null;
  passing?: number;
}): AcademicFinalStatus {
  const { cf, hasAnyGrade, hasAllPeriods = true, cc, ce, ceEspecial, attendancePct, passing = 70 } = params;
  if (!hasAnyGrade) return 'En curso';
  if (attendancePct !== null && attendancePct < 80) return 'Reprobado (RI)';
  if (!hasAllPeriods) return 'En curso';
  if (cf >= passing) return 'Aprobado';
  if (cc !== null) {
    if (cc >= passing) return 'Aprobado';
    if (ce !== null) {
      if (ce >= passing) return 'Aprobado';
      if (ceEspecial !== null) {
        return ceEspecial >= passing ? 'Aprobado' : 'Reprobado';
      }
      return 'Especial';
    }
    return 'Extraordinario';
  }
  return 'Completivo';
}

export function calcRaeStatus(score: number, passing = 70): 'Logrado' | 'En proceso' | 'No evaluado' {
  if (score >= passing) return 'Logrado';
  if (score > 0) return 'En proceso';
  return 'No evaluado';
}

export function calcRaeStatusMax(score: number, maxScore = 100): 'Logrado' | 'En proceso' | 'No evaluado' {
  const safeMax = maxScore > 0 ? maxScore : 100;
  const passingPts = safeMax * 0.7;
  if (score >= passingPts) return 'Logrado';
  if (score > 0) return 'En proceso';
  return 'No evaluado';
}

export function calcTechnicalModuleStatus(scores: number[], passing = 70): 'Aprobado' | 'En proceso' {
  if (scores.length === 0) return 'En proceso';
  return scores.every((s) => s >= passing) ? 'Aprobado' : 'En proceso';
}

export function calcTechModuleSummary(
  raes: Array<{ score: number; maxScore: number }>,
  attendancePct: number | null
): {
  status: 'Aprobado' | 'En proceso' | 'Reprobado (RI)';
  raesLogrados: number;
  totalRaes: number;
  pctLogro: number;
  puntosObtenidos: number;
  puntosTotales: number;
} {
  const totalRaes = raes.length;
  const raesLogrados = raes.filter((r) => calcRaeStatusMax(r.score, r.maxScore) === 'Logrado').length;
  const puntosObtenidos = Math.round(raes.reduce((s, r) => s + (r.score || 0), 0) * 10) / 10;
  const puntosTotales = Math.round(raes.reduce((s, r) => s + (r.maxScore > 0 ? r.maxScore : 100), 0) * 10) / 10;
  const pctLogro = totalRaes > 0 ? Math.round((raesLogrados / totalRaes) * 100) : 0;

  if (attendancePct !== null && attendancePct < 80) {
    return { status: 'Reprobado (RI)', raesLogrados, totalRaes, pctLogro, puntosObtenidos, puntosTotales };
  }
  return {
    status: totalRaes > 0 && raesLogrados === totalRaes ? 'Aprobado' : 'En proceso',
    raesLogrados,
    totalRaes,
    pctLogro,
    puntosObtenidos,
    puntosTotales,
  };
}

export const ATTENDANCE_LABELS: Record<AttendanceCode, string> = {
  P: 'Presente',
  A: 'Ausente',
  T: 'Tardanza',
  J: 'Excusa',
};

export const ROLE_LABELS: Record<SchoolMemberRole, string> = {
  admin: 'Administrador',
  director: 'Director',
  coordinador: 'Coordinador',
  administrativo: 'Administrativo',
  docente: 'Docente',
};

export const FIELD_LIMITS = {
  nameShort: 80,
  nameLong: 120,
  schoolName: 140,
  address: 220,
  description: 240,
  comment: 300,
  plan: 400,
  email: 160,
  phone: 40,
  code: 40,
  logoDataUrl: 180000,
} as const;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase().slice(0, FIELD_LIMITS.email);
}

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

export function computeWeightedFinal(
  competencies: CompetencyConfig[],
  scores: Record<string, number>
): number {
  if (!competencies.length) return 0;
  const totalWeight = competencies.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
  if (totalWeight <= 0) {
    const vals = competencies.map((c) => Number(scores[c.id] ?? 0));
    return clampScore(vals.reduce((a, b) => a + b, 0) / vals.length);
  }
  const weighted = competencies.reduce((sum, c) => {
    const s = Math.max(0, Math.min(100, Number(scores[c.id] ?? 0)));
    return sum + s * ((Number(c.weight) || 0) / totalWeight);
  }, 0);
  return clampScore(weighted);
}

export function scoreBandLabel(score: number, passingScore = 70): string {
  if (score >= 90) return 'Destacado';
  if (score >= 80) return 'Satisfactorio';
  if (score >= passingScore) return 'Aprobado';
  return 'En recuperación';
}

export function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}
