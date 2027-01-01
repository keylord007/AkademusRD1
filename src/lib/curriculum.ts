import { Section, Student, Subject, isTechnicalSubject } from '../types';
import { OFFICIAL_CURRICULUMS } from './curriculumCatalog';

export interface TitleCurriculumMeta {
  code: string;
  familia: string;
  descripcion: string;
  academicIds?: string[];
  moduleCodes?: string[];
}

export const PROFESSIONAL_FAMILIES = [
  'Electricidad y Electrónica',
  'Informática y Comunicaciones',
  'Administración y Comercio',
  'Administración, Finanzas y Derecho',
  'Comercio',
  'Turismo y Hostelería',
  'Salud y Servicios',
  'Salud y Bienestar',
  'Mecanización y Automoción',
  'Formación Técnico Profesional',
] as const;

const CATALOG_TITLE_META: Record<string, TitleCurriculumMeta> = Object.fromEntries(
  OFFICIAL_CURRICULUMS.flatMap((curr) =>
    curr.grades.map((g) => [
      g.sectionId,
      {
        code: curr.code,
        familia: curr.familia,
        descripcion: g.description,
        academicIds: g.academicIds,
        moduleCodes: g.moduleIds,
      },
    ])
  )
);

export const KNOWN_TITLE_META: Record<string, TitleCurriculumMeta> = {
  'SEC-6A-DEV': {
    code: 'INF-601-2026',
    familia: 'Informática y Comunicaciones',
    descripcion: 'Ingeniería de software, bases de datos relacionales, desarrollo web frontend y APIs REST.',
    academicIds: ['ASIG_LEN_6', 'ASIG_MAT_6', 'ASIG_SOC_6', 'ASIG_NAT_6', 'ASIG_ING_6', 'ASIG_FHR_6', 'ASIG_EDF_6', 'ASIG_ART_6'],
    moduleCodes: ['MF_048_3', 'MF_049_3'],
  },
  'SEC-5B-RED': {
    code: 'INF-502-2026',
    familia: 'Informática y Comunicaciones',
    descripcion: 'Cableado estructurado, instalación y configuración de redes LAN/WAN y soporte técnico.',
    academicIds: ['ASIG_LEN_5', 'ASIG_INGT_5', 'ASIG_MAT_5', 'ASIG_SOC_5', 'ASIG_NAT_5', 'ASIG_ART_5', 'ASIG_EDF_5', 'ASIG_FIHR_5', 'ASIG_MATA_5'],
    moduleCodes: ['MF_050_3'],
  },
  'SEC-6A-ADM': {
    code: 'ADM-605-2026',
    familia: 'Administración y Comercio',
    descripcion: 'Contabilidad financiera, comprobantes fiscales NCF/DGII y gestión administrativa.',
    academicIds: ['ASIG_LEN_6', 'ASIG_MATCOM_6', 'ASIG_SOC_6', 'ASIG_NAT_6', 'ASIG_INGT_6', 'ASIG_FHR_6', 'ASIG_EDF_6', 'ASIG_ART_6'],
    moduleCodes: ['MF_052_3'],
  },
  'SEC-6A-GAS': {
    code: 'GAS-609-2026',
    familia: 'Turismo y Hostelería',
    descripcion: 'Técnicas culinarias nacionales e internacionales e higiene y manipulación segura HACCP.',
    academicIds: ['ASIG_LEN_6', 'ASIG_MAT_6', 'ASIG_SOC_6', 'ASIG_NAT_6', 'ASIG_INGGAS_6', 'ASIG_FHR_6', 'ASIG_EDF_6', 'ASIG_ART_6'],
    moduleCodes: ['MF_095_3'],
  },
  'SEC-5B-ENF': {
    code: 'ENF-612-2026',
    familia: 'Salud y Servicios',
    descripcion: 'Cuidados básicos del paciente, registro de signos vitales e higiene hospitalaria.',
    academicIds: ['ASIG_LEN_5', 'ASIG_INGT_5', 'ASIG_MAT_5', 'ASIG_SOC_5', 'ASIG_ANAT_5', 'ASIG_ART_5', 'ASIG_EDF_5', 'ASIG_FIHR_5'],
    moduleCodes: ['MF_105_3'],
  },
  'SEC-6A-ELE': {
    code: 'ELE-615-2026',
    familia: 'Electricidad y Electrónica',
    descripcion: 'Circuitos electrónicos análogos y digitales, diseño PCB y microcontroladores.',
    academicIds: ['ASIG_LEN_6', 'ASIG_MAT_6', 'ASIG_SOC_6', 'ASIG_FIS_6', 'ASIG_INGT_6', 'ASIG_FHR_6', 'ASIG_EDF_6', 'ASIG_ART_6'],
    moduleCodes: ['MF_060_3'],
  },
  'SEC-6A-MEC': {
    code: 'AUT-618-2026',
    familia: 'Mecanización y Automoción',
    descripcion: 'Diagnóstico y reparación de motores de combustión, escáner OBD-II e inyección electrónica.',
    academicIds: ['ASIG_LEN_6', 'ASIG_MATMEC_6', 'ASIG_SOC_6', 'ASIG_NAT_6', 'ASIG_INGT_6', 'ASIG_FHR_6', 'ASIG_EDF_6', 'ASIG_ART_6'],
    moduleCodes: ['MF_122_3'],
  },
  ...CATALOG_TITLE_META,
};

export function inferFamiliaFromName(name: string): string {
  const low = name.toLowerCase();
  if (low.includes('desarrollo') || low.includes('redes') || low.includes('inform') || low.includes('software') || low.includes('ciber')) {
    return 'Informática y Comunicaciones';
  }
  if (low.includes('marketing') || low.includes('mercadeo') || low.includes('comerc')) {
    return 'Comercio';
  }
  if (low.includes('contab') || low.includes('tribut') || low.includes('financ')) {
    return 'Administración, Finanzas y Derecho';
  }
  if (low.includes('admin')) {
    return 'Administración y Comercio';
  }
  if (low.includes('gastro') || low.includes('hotel') || low.includes('turis') || low.includes('cocina')) {
    return 'Turismo y Hostelería';
  }
  if (low.includes('enfer') || low.includes('salud') || low.includes('farmac')) {
    return 'Salud y Bienestar';
  }
  if (low.includes('electr') || low.includes('refrig') || low.includes('climat') || low.includes('telecom') || low.includes('mecatr')) {
    return 'Electricidad y Electrónica';
  }
  if (low.includes('mec') || low.includes('autom')) {
    return 'Mecanización y Automoción';
  }
  return 'Formación Técnico Profesional';
}

/**
 * Elimina cualquier letra de sección (ej. "4to A · ...", "5to B - ...")
 * del nombre visible de un título, conservando únicamente el grado y el título.
 */
export function formatTitleDisplayName(name: string): string {
  return name
    .trim()
    .replace(
      /^((?:1ro|2do|3ro|4to|5to|6to|\d+(?:ro|do|to|mo|vo|no))(?:\s+Grado)?)\s+[A-H](?=\s*[·\-–—:])/i,
      '$1'
    )
    .trim();
}

export function resolveTitleMeta(section: Section, gradeName = ''): TitleCurriculumMeta {
  const known = KNOWN_TITLE_META[section.id];
  const code = section.titleCode?.trim() || known?.code || section.id.toUpperCase().slice(0, 16);
  const familia = section.familia?.trim() || known?.familia || inferFamiliaFromName(section.name);
  const descripcion =
    section.description?.trim() ||
    known?.descripcion ||
    `Malla curricular de ${gradeName || 'Secundaria Técnico Profesional'} · ${section.shift}${section.room ? ` · ${section.room}` : ''}.`;

  return {
    code,
    familia,
    descripcion,
    academicIds: Array.isArray(section.academicSubjectIds)
      ? section.academicSubjectIds
      : known?.academicIds,
    moduleCodes: Array.isArray(section.moduleIds)
      ? section.moduleIds
      : known?.moduleCodes,
  };
}

/**
 * Resuelve automáticamente las asignaturas académicas y los módulos técnicos
 * correspondientes a un Título específico (por configuración guardada en Firestore,
 * metadatos de malla conocida o respaldo por grado).
 */
export function resolveSubjectsForSection(
  section: Section | undefined | null,
  gradeId: string,
  allSubjects: Subject[]
): { academic: Subject[]; technical: Subject[]; all: Subject[]; totalRaes: number } {
  const gradeAcad = allSubjects.filter((s) => s.gradeId === gradeId && !isTechnicalSubject(s));
  const gradeTech = allSubjects.filter((s) => s.gradeId === gradeId && isTechnicalSubject(s));

  if (!section) {
    const totalRaes = gradeTech.reduce((sum, m) => sum + m.competencies.length, 0);
    return {
      academic: gradeAcad,
      technical: gradeTech,
      all: [...gradeAcad, ...gradeTech],
      totalRaes,
    };
  }

  const known = KNOWN_TITLE_META[section.id];

  // 1. Academic subjects
  let academic: Subject[] = [];
  if (Array.isArray(section.academicSubjectIds) && section.academicSubjectIds.length > 0) {
    const idSet = new Set(section.academicSubjectIds);
    academic = allSubjects.filter(
      (s) => !isTechnicalSubject(s) && (idSet.has(s.id) || idSet.has(s.code))
    );
  }
  if (academic.length === 0 && known?.academicIds?.length) {
    const idSet = new Set(known.academicIds);
    academic = gradeAcad.filter((s) => idSet.has(s.id) || idSet.has(s.code));
  }
  if (academic.length === 0) {
    academic = gradeAcad;
  }

  // 2. Technical modules
  let technical: Subject[] = [];
  if (Array.isArray(section.moduleIds) && section.moduleIds.length > 0) {
    const idSet = new Set(section.moduleIds);
    technical = allSubjects.filter(
      (s) => isTechnicalSubject(s) && (idSet.has(s.id) || idSet.has(s.code))
    );
  }
  if (technical.length === 0 && known?.moduleCodes?.length) {
    const idSet = new Set(known.moduleCodes);
    technical = gradeTech.filter((s) => idSet.has(s.code) || idSet.has(s.id));
  }
  if (technical.length === 0) {
    technical = gradeTech;
  }

  const totalRaes = technical.reduce((sum, m) => sum + m.competencies.length, 0);
  return {
    academic,
    technical,
    all: [...academic, ...technical],
    totalRaes,
  };
}

export function getSubjectsForStudent(
  student: Student | null | undefined,
  section: Section | undefined | null,
  allSubjects: Subject[]
): Subject[] {
  if (!student) return [];
  return resolveSubjectsForSection(section, student.gradeId, allSubjects).all;
}

export function getSplitSubjectsForStudent(
  student: Student | null | undefined,
  section: Section | undefined | null,
  allSubjects: Subject[]
): { academic: Subject[]; technical: Subject[]; totalRaes: number } {
  if (!student) return { academic: [], technical: [], totalRaes: 0 };
  const res = resolveSubjectsForSection(section, student.gradeId, allSubjects);
  return {
    academic: res.academic,
    technical: res.technical,
    totalRaes: res.totalRaes,
  };
}
