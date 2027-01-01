import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  CompetencyConfig,
  DEFAULT_COMPETENCIES,
  DEFAULT_PERIODS,
  normalizeEmail,
} from '../types';
import {
  SchoolSubcollection,
  db,
  handleFirestoreError,
  OperationType,
  schoolCol,
  schoolDocRef,
} from './firebase';
import { KNOWN_TITLE_META } from './curriculum';
import {
  ACADEMIC_SUBJECT_DEFS,
  OFFICIAL_CURRICULUMS,
  OfficialCurriculumDef,
  getOfficialCurriculumByCode,
} from './curriculumCatalog';

function pastIsoDays(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function getExistingIdSet(schoolId: string, collectionName: SchoolSubcollection): Promise<Set<string>> {
  const snap = await getDocs(query(schoolCol(schoolId, collectionName), limit(2000)));
  return new Set(snap.docs.map((d) => d.id));
}

type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;

async function commitOpsInChunks(ops: BatchOp[], chunkSize = 400): Promise<void> {
  for (let i = 0; i < ops.length; i += chunkSize) {
    const chunk = ops.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    chunk.forEach((fn) => fn(batch));
    await batch.commit();
  }
}

function upsert(
  batch: ReturnType<typeof writeBatch>,
  schoolId: string,
  collectionName: SchoolSubcollection,
  id: string,
  existing: Set<string>,
  data: Record<string, unknown>,
  immutableOnUpdate: string[],
  ownerId: string,
  now: ReturnType<typeof serverTimestamp>
) {
  const ref = schoolDocRef(schoolId, collectionName, id);
  if (existing.has(id)) {
    const updatePayload: Record<string, unknown> = { updatedAt: now };
    Object.entries(data).forEach(([k, v]) => {
      if (!immutableOnUpdate.includes(k)) {
        updatePayload[k] = v;
      }
    });
    batch.update(ref, updatePayload);
  } else {
    batch.set(ref, {
      ...data,
      ownerId,
      createdAt: now,
      updatedAt: now,
    });
  }
}

export async function ensureSchoolRegistryDoc(
  schoolId: string,
  ownerId: string,
  data: {
    name: string;
    code: string;
    address: string;
    schoolPhone: string;
    principalName: string;
    academicYear: string;
    passingScore: number;
    status?: 'Activo' | 'Inactivo';
  }
): Promise<void> {
  const now = serverTimestamp();
  const ref = doc(db, 'schools', schoolId);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    await updateDoc(ref, {
      name: data.name,
      code: data.code,
      address: data.address,
      schoolPhone: data.schoolPhone,
      principalName: data.principalName,
      academicYear: data.academicYear,
      passingScore: data.passingScore,
      status: data.status || snap.data().status || 'Activo',
      updatedAt: now,
    });
  } else {
    await setDoc(ref, {
      name: data.name,
      code: data.code,
      address: data.address,
      schoolPhone: data.schoolPhone,
      principalName: data.principalName,
      academicYear: data.academicYear,
      passingScore: data.passingScore,
      status: data.status || 'Activo',
      ownerId,
      createdAt: now,
      updatedAt: now,
    });
  }
}

export async function seedDemoSchoolData(
  schoolId: string,
  ownerId: string,
  ownerEmail: string,
  overrideSchoolName?: string
): Promise<{ studentsCount: number }> {
  const now = serverTimestamp();
  const safeTutor = normalizeEmail(ownerEmail);
  const schoolName = overrideSchoolName || 'Politécnico Instituto Tecnológico San Ignacio de Loyola';

  try {
    // 0. Ensure root school registry document exists
    await ensureSchoolRegistryDoc(schoolId, ownerId, {
      name: schoolName,
      code: schoolId,
      address: 'Modalidad Técnico Profesional · República Dominicana',
      schoolPhone: '',
      principalName: 'Lic. Roberto Santana',
      academicYear: '2025-2026',
      passingScore: 70,
      status: 'Activo',
    });

    // Load existing IDs once per subcollection so updates never violate immutable createdAt/ownerId rules
    const [
      existingSettings,
      existingLevels,
      existingGrades,
      existingStaff,
      existingSections,
      existingSubjects,
      existingStudents,
      existingGradeEntries,
      existingAttendance,
    ] = await Promise.all([
      getExistingIdSet(schoolId, 'settings'),
      getExistingIdSet(schoolId, 'levels'),
      getExistingIdSet(schoolId, 'grades'),
      getExistingIdSet(schoolId, 'staff'),
      getExistingIdSet(schoolId, 'sections'),
      getExistingIdSet(schoolId, 'subjects'),
      getExistingIdSet(schoolId, 'students'),
      getExistingIdSet(schoolId, 'gradeEntries'),
      getExistingIdSet(schoolId, 'attendanceRecords'),
    ]);

    // 1. Settings + Levels
    const b1 = writeBatch(db);
    upsert(
      b1,
      schoolId,
      'settings',
      'school',
      existingSettings,
      {
        name: schoolName,
        code: schoolId,
        address: 'Modalidad Técnico Profesional · República Dominicana',
        schoolPhone: '',
        principalName: 'Lic. Roberto Santana',
        academicYear: '2025-2026',
        passingScore: 70,
        periods: DEFAULT_PERIODS,
        logoDataUrl: '',
      },
      [],
      ownerId,
      now
    );
    upsert(
      b1,
      schoolId,
      'levels',
      'lvl_tp',
      existingLevels,
      {
        name: 'Secundaria Técnico Profesional',
        order: 1,
        description: 'Modalidad Técnico Profesional (4to, 5to y 6to Grado · MINERD).',
      },
      [],
      ownerId,
      now
    );
    await b1.commit();

    // 2. Grades (depends on level)
    const b2 = writeBatch(db);
    [
      { id: 'grd_4to', name: '4to Grado', order: 1 },
      { id: 'grd_5to', name: '5to Grado', order: 2 },
      { id: 'grd_6to', name: '6to Grado', order: 3 },
    ].forEach((g) => {
      upsert(
        b2,
        schoolId,
        'grades',
        g.id,
        existingGrades,
        { levelId: 'lvl_tp', name: g.name, order: g.order },
        [],
        ownerId,
        now
      );
    });
    await b2.commit();

    // 3. Staff, Sections, Academic Subjects & Technical Modules (depends on grades)
    const b3 = writeBatch(db);

    [
      { id: 'stf_santana', fullName: 'Lic. Roberto Santana', role: 'director', specialty: '', email: 'admin@itm.edu.do', phone: '', status: 'Activo' },
      { id: 'stf_garcia', fullName: 'Prof. Carlos García', role: 'docente', specialty: '', email: 'prof.garcia@itm.edu.do', phone: '', status: 'Activo' },
      { id: 'stf_martinez', fullName: 'Ing. María Martínez', role: 'docente', specialty: '', email: 'prof.martinez@itm.edu.do', phone: '', status: 'Activo' },
    ].forEach((st) => {
      upsert(
        b3,
        schoolId,
        'staff',
        st.id,
        existingStaff,
        {
          fullName: st.fullName,
          role: st.role,
          specialty: st.specialty,
          email: st.email,
          phone: st.phone,
          status: st.status,
        },
        [],
        ownerId,
        now
      );
    });

    const sections = [
      { id: 'SEC-6A-DEV', gradeId: 'grd_6to', name: '6to · Desarrollo de Aplicaciones', shift: 'Extendida', room: 'Lab. Software', teacherStaffId: 'stf_martinez', teacherName: 'Ing. María Martínez' },
      { id: 'SEC-5B-RED', gradeId: 'grd_5to', name: '5to · Soporte de Redes', shift: 'Extendida', room: 'Lab. Redes', teacherStaffId: 'stf_garcia', teacherName: 'Prof. Carlos García' },
      { id: 'SEC-6A-ADM', gradeId: 'grd_6to', name: '6to · Gestión Administrativa', shift: 'Extendida', room: 'Aula ADM', teacherStaffId: 'stf_santana', teacherName: 'Lic. Roberto Santana' },
      { id: 'SEC-6A-GAS', gradeId: 'grd_6to', name: '6to · Gastronomía', shift: 'Extendida', room: 'Taller Cocina', teacherStaffId: 'stf_santana', teacherName: 'Lic. Roberto Santana' },
      { id: 'SEC-5B-ENF', gradeId: 'grd_5to', name: '5to · Auxiliar de Enfermería', shift: 'Extendida', room: 'Lab. Salud', teacherStaffId: 'stf_santana', teacherName: 'Lic. Roberto Santana' },
      { id: 'SEC-6A-ELE', gradeId: 'grd_6to', name: '6to · Electrónica Industrial', shift: 'Extendida', room: 'Taller ELE', teacherStaffId: 'stf_santana', teacherName: 'Lic. Roberto Santana' },
      { id: 'SEC-6A-MEC', gradeId: 'grd_6to', name: '6to · Mecánica Automotriz', shift: 'Extendida', room: 'Taller MEC', teacherStaffId: 'stf_santana', teacherName: 'Lic. Roberto Santana' },
    ];
    sections.forEach((s) => {
      const meta = KNOWN_TITLE_META[s.id];
      upsert(
        b3,
        schoolId,
        'sections',
        s.id,
        existingSections,
        {
          levelId: 'lvl_tp',
          gradeId: s.gradeId,
          name: s.name,
          shift: s.shift,
          room: s.room,
          capacity: 35,
          teacherStaffId: s.teacherStaffId,
          teacherName: s.teacherName,
          ...(meta
            ? {
                titleCode: meta.code,
                familia: meta.familia,
                description: meta.descripcion,
                academicSubjectIds: meta.academicIds || [],
                moduleIds: meta.moduleCodes || [],
              }
            : {}),
        },
        [],
        ownerId,
        now
      );
    });

    const academic6to = [
      { id: 'ASIG_LEN_6', name: 'Lengua Española', code: 'LEN-6' },
      { id: 'ASIG_MAT_6', name: 'Matemática', code: 'MAT-6' },
      { id: 'ASIG_SOC_6', name: 'Ciencias Sociales', code: 'SOC-6' },
      { id: 'ASIG_NAT_6', name: 'Ciencias de la Naturaleza', code: 'NAT-6' },
      { id: 'ASIG_ING_6', name: 'Inglés Técnico para Informática', code: 'ING-6' },
      { id: 'ASIG_FHR_6', name: 'Formación Humana Integral', code: 'FHR-6' },
      { id: 'ASIG_EDF_6', name: 'Educación Física', code: 'EDF-6' },
      { id: 'ASIG_ART_6', name: 'Educación Artística', code: 'ART-6' },
      { id: 'ASIG_MATCOM_6', name: 'Matemática Comercial', code: 'MATC-6' },
      { id: 'ASIG_INGGAS_6', name: 'Inglés Gastronómico', code: 'INGG-6' },
      { id: 'ASIG_FIS_6', name: 'Física Industrial', code: 'FIS-6' },
      { id: 'ASIG_MATMEC_6', name: 'Matemática Aplicada a la Mecánica', code: 'MATM-6' },
    ];
    academic6to.forEach((a) => {
      upsert(
        b3,
        schoolId,
        'subjects',
        a.id,
        existingSubjects,
        {
          gradeId: 'grd_6to',
          name: a.name,
          code: a.code,
          kind: 'academica',
          competencies: DEFAULT_COMPETENCIES,
        },
        [],
        ownerId,
        now
      );
    });

    const academic5to = [
      { id: 'ASIG_MATA_5', name: 'Matemática Aplicada', code: 'MATA-5' },
      { id: 'ASIG_ANAT_5', name: 'Anatomía y Biología Humana', code: 'ANAT-5' },
    ];
    academic5to.forEach((a) => {
      upsert(
        b3,
        schoolId,
        'subjects',
        a.id,
        existingSubjects,
        {
          gradeId: 'grd_5to',
          name: a.name,
          code: a.code,
          kind: 'academica',
          competencies: DEFAULT_COMPETENCIES,
        },
        [],
        ownerId,
        now
      );
    });

    const techModules = [
      {
        id: 'MF_048_3',
        gradeId: 'grd_6to',
        name: 'Programación Orientada a Objetos y Bases de Datos',
        code: 'MF_048_3',
        competencies: [
          { id: 'RA1_1', name: 'RA1.1 · Modelos entidad-relación', weight: 25 },
          { id: 'RA1_2', name: 'RA1.2 · Bases de datos SQL', weight: 25 },
          { id: 'RA2_1', name: 'RA2.1 · POO en TypeScript / C#', weight: 25 },
          { id: 'RA2_2', name: 'RA2.2 · Interfaces gráficas y APIs REST', weight: 25 },
        ],
      },
      {
        id: 'MF_049_3',
        gradeId: 'grd_6to',
        name: 'Desarrollo Web Frontend y Frameworks Modernos',
        code: 'MF_049_3',
        competencies: [
          { id: 'RA1_1', name: 'RA1.1 · Maquetación HTML5 y CSS3', weight: 50 },
          { id: 'RA1_2', name: 'RA1.2 · React y servicios asíncronos', weight: 50 },
        ],
      },
      {
        id: 'MF_052_3',
        gradeId: 'grd_6to',
        name: 'Contabilidad Financiera y Comprobantes Fiscales NCF',
        code: 'MF_052_3',
        competencies: [
          { id: 'RA1_1', name: 'RA1.1 · Reportes 606 y 607 DGII', weight: 50 },
          { id: 'RA1_2', name: 'RA1.2 · Estados financieros básicos', weight: 50 },
        ],
      },
      {
        id: 'MF_095_3',
        gradeId: 'grd_6to',
        name: 'Técnicas Culinarias Básicas e Internacionales',
        code: 'MF_095_3',
        competencies: [
          { id: 'RA1_1', name: 'RA1.1 · Técnicas de corte y normas HACCP', weight: 100 },
        ],
      },
      {
        id: 'MF_060_3',
        gradeId: 'grd_6to',
        name: 'Circuitos Electrónicos Análogos y Digitales',
        code: 'MF_060_3',
        competencies: [
          { id: 'RA1_1', name: 'RA1.1 · Circuitos PCB y microcontroladores', weight: 100 },
        ],
      },
      {
        id: 'MF_122_3',
        gradeId: 'grd_6to',
        name: 'Diagnóstico y Reparación de Motores de Combustión',
        code: 'MF_122_3',
        competencies: [
          { id: 'RA1_1', name: 'RA1.1 · Escáner OBD-II e inyección electrónica', weight: 100 },
        ],
      },
      {
        id: 'MF_050_3',
        gradeId: 'grd_5to',
        name: 'Instalación y Configuración de Redes LAN/WAN',
        code: 'MF_050_3',
        competencies: [
          { id: 'RA1_1', name: 'RA1.1 · Cableado estructurado UTP T568B', weight: 100 },
        ],
      },
      {
        id: 'MF_105_3',
        gradeId: 'grd_5to',
        name: 'Cuidados Básicos de Enfermería e Higiene del Paciente',
        code: 'MF_105_3',
        competencies: [
          { id: 'RA1_1', name: 'RA1.1 · Toma y registro de signos vitales', weight: 100 },
        ],
      },
    ];
    techModules.forEach((m) => {
      upsert(
        b3,
        schoolId,
        'subjects',
        m.id,
        existingSubjects,
        {
          gradeId: m.gradeId,
          name: m.name,
          code: m.code,
          kind: 'tecnica',
          competencies: m.competencies,
        },
        [],
        ownerId,
        now
      );
    });
    await b3.commit();

    // 4. Students (depends on sections)
    const students = [
      { id: 'EST-001', code: '2026-SIG-004821', fullName: 'Juan Carlos Pérez Familia', gradeId: 'grd_6to', sectionId: 'SEC-6A-DEV', groupSection: 'A', tutorName: 'Sr. José Pérez (Padre/Tutor)', tutorEmail: safeTutor, studentEmail: 'juan.perez@itm.edu.do', guardianPhone: '' },
      { id: 'EST-002', code: '2026-SIG-005102', fullName: 'María Altagracia Rodríguez Santos', gradeId: 'grd_6to', sectionId: 'SEC-6A-DEV', groupSection: 'A', tutorName: 'Tutor Rodríguez', tutorEmail: 'tutor.rodriguez@itm.edu.do', studentEmail: '', guardianPhone: '' },
      { id: 'EST-003', code: '2026-SIG-003890', fullName: 'Carlos José Mateo Marte', gradeId: 'grd_5to', sectionId: 'SEC-5B-RED', groupSection: 'B', tutorName: 'Tutor Mateo', tutorEmail: 'tutor.mateo@itm.edu.do', studentEmail: '', guardianPhone: '' },
      { id: 'EST-101', code: '2026-SIG-100201', fullName: 'Ana Patricia Jiménez Morales', gradeId: 'grd_6to', sectionId: 'SEC-6A-ADM', groupSection: 'A', tutorName: 'Tutor Jiménez', tutorEmail: '', studentEmail: '', guardianPhone: '' },
      { id: 'EST-102', code: '2026-SIG-100202', fullName: 'Emmanuel De Jesús Reyes Castro', gradeId: 'grd_6to', sectionId: 'SEC-6A-GAS', groupSection: 'A', tutorName: 'Tutor Reyes', tutorEmail: '', studentEmail: '', guardianPhone: '' },
      { id: 'EST-103', code: '2026-SIG-100203', fullName: 'Sofía Elizabeth Peralta Cruz', gradeId: 'grd_5to', sectionId: 'SEC-5B-ENF', groupSection: 'B', tutorName: 'Tutor Peralta', tutorEmail: '', studentEmail: '', guardianPhone: '' },
      { id: 'EST-201', code: '2026-SIG-200301', fullName: 'Fernando Luis Espinal Tavárez', gradeId: 'grd_6to', sectionId: 'SEC-6A-ELE', groupSection: 'A', tutorName: 'Tutor Espinal', tutorEmail: '', studentEmail: '', guardianPhone: '' },
      { id: 'EST-202', code: '2026-SIG-200302', fullName: 'Camila Beatriz Almánzar Pichardo', gradeId: 'grd_6to', sectionId: 'SEC-6A-MEC', groupSection: 'A', tutorName: 'Tutor Almánzar', tutorEmail: '', studentEmail: '', guardianPhone: '' },
    ];
    const stuMap = Object.fromEntries(students.map((s) => [s.id, s]));

    const b4 = writeBatch(db);
    students.forEach((s) => {
      upsert(
        b4,
        schoolId,
        'students',
        s.id,
        existingStudents,
        {
          code: s.code,
          fullName: s.fullName,
          levelId: 'lvl_tp',
          gradeId: s.gradeId,
          sectionId: s.sectionId,
          groupSection: s.groupSection,
          status: 'Activo',
          tutorName: s.tutorName,
          tutorEmail: s.tutorEmail,
          studentEmail: s.studentEmail,
          guardianPhone: s.guardianPhone,
        },
        [],
        ownerId,
        now
      );
    });
    await b4.commit();

    // 5. Grades & Attendance (depends on students)
    const b5 = writeBatch(db);

    const addAcadPeriods = (
      studentId: string,
      subjectId: string,
      subjectName: string,
      scores: [number, number, number, number],
      rpNotes: Record<string, string> = {},
      rpScores: Record<string, number> = {}
    ) => {
      const st = stuMap[studentId];
      ['P1', 'P2', 'P3', 'P4'].forEach((pId, idx) => {
        const val = scores[idx];
        const rpVal = rpScores[pId];
        const competencyScores: Record<string, number> = {
          COMP_1: val,
          COMP_2: val,
          COMP_3: val,
          COMP_4: val,
        };
        if (typeof rpVal === 'number') {
          competencyScores.RP_1 = rpVal;
          competencyScores.RP_2 = rpVal;
          competencyScores.RP_3 = rpVal;
          competencyScores.RP_4 = rpVal;
        }
        const entryId = `${studentId}_${subjectId}_${pId}`;
        upsert(
          b5,
          schoolId,
          'gradeEntries',
          entryId,
          existingGradeEntries,
          {
            studentId,
            studentName: st.fullName,
            sectionId: st.sectionId,
            gradeId: st.gradeId,
            subjectId,
            subjectName,
            periodId: pId,
            competencyScores,
            finalScore: typeof rpVal === 'number' ? Math.max(val, rpVal) : val,
            comment: rpNotes[pId] || '',
            tutorEmail: st.tutorEmail,
            studentEmail: st.studentEmail,
          },
          ['studentId', 'sectionId', 'gradeId', 'subjectId', 'periodId'],
          ownerId,
          now
        );
      });
    };

    const addTechModule = (
      studentId: string,
      subjectId: string,
      subjectName: string,
      raes: Record<string, number>,
      comment = ''
    ) => {
      const st = stuMap[studentId];
      const vals = Object.values(raes);
      const avg = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
      const entryId = `${studentId}_${subjectId}_P1`;
      upsert(
        b5,
        schoolId,
        'gradeEntries',
        entryId,
        existingGradeEntries,
        {
          studentId,
          studentName: st.fullName,
          sectionId: st.sectionId,
          gradeId: st.gradeId,
          subjectId,
          subjectName,
          periodId: 'P1',
          competencyScores: raes,
          finalScore: avg,
          comment,
          tutorEmail: st.tutorEmail,
          studentEmail: st.studentEmail,
        },
        ['studentId', 'sectionId', 'gradeId', 'subjectId', 'periodId'],
        ownerId,
        now
      );
    };

    addAcadPeriods('EST-001', 'ASIG_LEN_6', 'Lengua Española', [88, 92, 85, 90]);
    addAcadPeriods('EST-001', 'ASIG_MAT_6', 'Matemática', [85, 89, 91, 87]);
    addAcadPeriods('EST-001', 'ASIG_SOC_6', 'Ciencias Sociales', [90, 94, 91, 93]);
    addAcadPeriods('EST-001', 'ASIG_ING_6', 'Inglés Técnico para Informática', [95, 96, 94, 98]);
    addTechModule('EST-001', 'MF_048_3', 'Programación Orientada a Objetos y Bases de Datos', { RA1_1: 92, RA1_2: 88, RA2_1: 85, RA2_2: 90 }, 'Todos los RA logrados.');
    addTechModule('EST-001', 'MF_049_3', 'Desarrollo Web Frontend y Frameworks Modernos', { RA1_1: 94, RA1_2: 91 }, 'Todos los RA logrados.');

    addAcadPeriods('EST-002', 'ASIG_LEN_6', 'Lengua Española', [75, 80, 78, 82]);
    addAcadPeriods(
      'EST-002',
      'ASIG_MAT_6',
      'Matemática',
      [62, 70, 65, 72],
      {
        P1: 'Recuperación pedagógica RP1: 78 pts',
        P3: 'Recuperación pedagógica RP3: 74 pts',
      },
      { P1: 78, P3: 74 }
    );
    addTechModule('EST-002', 'MF_048_3', 'Programación Orientada a Objetos y Bases de Datos', { RA1_1: 85, RA1_2: 78, RA2_1: 64, RA2_2: 82 }, 'RA2.1 en proceso (64 pts).');

    addAcadPeriods('EST-003', 'ASIG_MATA_5', 'Matemática Aplicada', [72, 78, 80, 85]);
    addTechModule('EST-003', 'MF_050_3', 'Instalación y Configuración de Redes LAN/WAN', { RA1_1: 88 }, 'RA1.1 logrado.');

    addAcadPeriods('EST-101', 'ASIG_LEN_6', 'Lengua Española', [90, 92, 95, 94]);
    addAcadPeriods('EST-101', 'ASIG_MATCOM_6', 'Matemática Comercial', [88, 90, 92, 91]);
    addTechModule('EST-101', 'MF_052_3', 'Contabilidad Financiera y Comprobantes Fiscales NCF', { RA1_1: 96, RA1_2: 92 }, 'Todos los RA logrados.');

    addAcadPeriods('EST-102', 'ASIG_INGGAS_6', 'Inglés Gastronómico', [82, 85, 88, 90]);
    addTechModule('EST-102', 'MF_095_3', 'Técnicas Culinarias Básicas e Internacionales', { RA1_1: 90 }, 'RA1.1 logrado.');

    addAcadPeriods('EST-103', 'ASIG_ANAT_5', 'Anatomía y Biología Humana', [89, 91, 93, 95]);
    addTechModule('EST-103', 'MF_105_3', 'Cuidados Básicos de Enfermería e Higiene del Paciente', { RA1_1: 95 }, 'RA1.1 logrado.');

    addAcadPeriods('EST-201', 'ASIG_FIS_6', 'Física Industrial', [92, 94, 90, 95]);
    addTechModule('EST-201', 'MF_060_3', 'Circuitos Electrónicos Análogos y Digitales', { RA1_1: 94 }, 'RA1.1 logrado.');

    addAcadPeriods('EST-202', 'ASIG_MATMEC_6', 'Matemática Aplicada a la Mecánica', [85, 88, 90, 89]);
    addTechModule('EST-202', 'MF_122_3', 'Diagnóstico y Reparación de Motores de Combustión', { RA1_1: 91 }, 'RA1.1 logrado.');

    const days = [4, 3, 2, 1, 0].map(pastIsoDays);
    ['EST-001', 'EST-002'].forEach((sid, sIdx) => {
      const st = stuMap[sid];
      days.forEach((dt, dIdx) => {
        const status = sIdx === 1 && dIdx === 2 ? 'T' : 'P';
        const recId = `${sid}_${dt}`;
        upsert(
          b5,
          schoolId,
          'attendanceRecords',
          recId,
          existingAttendance,
          {
            studentId: sid,
            studentName: st.fullName,
            sectionId: st.sectionId,
            gradeId: st.gradeId,
            date: dt,
            status,
            note: status === 'T' ? 'Llegada tardía reportada' : '',
            tutorEmail: st.tutorEmail,
            studentEmail: st.studentEmail,
          },
          ['studentId', 'sectionId', 'gradeId', 'date'],
          ownerId,
          now
        );
      });
    });

    await b5.commit();

    // Also include the official ELEA-01_3 curriculum in fresh demo seeds
    await seedRefrigeracionCurriculum(schoolId, ownerId);

    return { studentsCount: students.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `schools/${schoolId}/seedDemoSchoolData`);
  }
}

export const ELEA_01_3_CURRICULUM = {
  code: 'ELEA-01_3',
  title: 'Bachillerato Técnico en Instalación y Mantenimiento de Sistemas de Refrigeración y Climatización',
  familia: 'Electricidad y Electrónica',
  totalHours: 4680,
  sections: [
    { id: 'SEC-4A-REF', gradeId: 'grd_4to', name: '4to · Instalación y Mantenimiento de Sistemas de Refrigeración y Climatización', shift: 'Extendida', room: 'Taller Térmico' },
    { id: 'SEC-5A-REF', gradeId: 'grd_5to', name: '5to · Instalación y Mantenimiento de Sistemas de Refrigeración y Climatización', shift: 'Extendida', room: 'Taller Térmico' },
    { id: 'SEC-6A-REF', gradeId: 'grd_6to', name: '6to · Instalación y Mantenimiento de Sistemas de Refrigeración y Climatización', shift: 'Extendida', room: 'Taller Térmico' },
  ],
  academicSubjects: [
    // 4to Grado (8 asignaturas · Pág. 7)
    { id: 'ASIG_LEN_4', gradeId: 'grd_4to', name: 'Lengua Española', code: 'LEN-4' },
    { id: 'ASIG_ING_4', gradeId: 'grd_4to', name: 'Lenguas Extranjeras (Inglés)', code: 'ING-4' },
    { id: 'ASIG_MAT_4', gradeId: 'grd_4to', name: 'Matemática', code: 'MAT-4' },
    { id: 'ASIG_SOC_4', gradeId: 'grd_4to', name: 'Ciencias Sociales', code: 'SOC-4' },
    { id: 'ASIG_NAT_4', gradeId: 'grd_4to', name: 'Ciencias de la Naturaleza', code: 'NAT-4' },
    { id: 'ASIG_ART_4', gradeId: 'grd_4to', name: 'Educación Artística', code: 'ART-4' },
    { id: 'ASIG_EDF_4', gradeId: 'grd_4to', name: 'Educación Física', code: 'EDF-4' },
    { id: 'ASIG_FIHR_4', gradeId: 'grd_4to', name: 'Formación Integral, Humana y Religiosa', code: 'FIHR-4' },
    // 5to Grado (8 asignaturas · Pág. 7)
    { id: 'ASIG_LEN_5', gradeId: 'grd_5to', name: 'Lengua Española', code: 'LEN-5' },
    { id: 'ASIG_INGT_5', gradeId: 'grd_5to', name: 'Inglés Técnico', code: 'INGT-5' },
    { id: 'ASIG_MAT_5', gradeId: 'grd_5to', name: 'Matemática', code: 'MAT-5' },
    { id: 'ASIG_SOC_5', gradeId: 'grd_5to', name: 'Ciencias Sociales', code: 'SOC-5' },
    { id: 'ASIG_NAT_5', gradeId: 'grd_5to', name: 'Ciencias de la Naturaleza', code: 'NAT-5' },
    { id: 'ASIG_ART_5', gradeId: 'grd_5to', name: 'Educación Artística', code: 'ART-5' },
    { id: 'ASIG_EDF_5', gradeId: 'grd_5to', name: 'Educación Física', code: 'EDF-5' },
    { id: 'ASIG_FIHR_5', gradeId: 'grd_5to', name: 'Formación Integral, Humana y Religiosa', code: 'FIHR-5' },
    // 6to Grado (8 asignaturas · reutiliza IDs base de 6to existentes para evitar duplicados)
    { id: 'ASIG_LEN_6', gradeId: 'grd_6to', name: 'Lengua Española', code: 'LEN-6' },
    { id: 'ASIG_INGT_6', gradeId: 'grd_6to', name: 'Inglés Técnico', code: 'INGT-6' },
    { id: 'ASIG_MAT_6', gradeId: 'grd_6to', name: 'Matemática', code: 'MAT-6' },
    { id: 'ASIG_SOC_6', gradeId: 'grd_6to', name: 'Ciencias Sociales', code: 'SOC-6' },
    { id: 'ASIG_NAT_6', gradeId: 'grd_6to', name: 'Ciencias de la Naturaleza', code: 'NAT-6' },
    { id: 'ASIG_ART_6', gradeId: 'grd_6to', name: 'Educación Artística', code: 'ART-6' },
    { id: 'ASIG_EDF_6', gradeId: 'grd_6to', name: 'Educación Física', code: 'EDF-6' },
    { id: 'ASIG_FHR_6', gradeId: 'grd_6to', name: 'Formación Integral, Humana y Religiosa', code: 'FHR-6' },
  ],
  techModules: [
    // 4to Grado (3 módulos · 18 RA)
    {
      id: 'MFC004_3',
      gradeId: 'grd_4to',
      name: 'Tecnologías Digitales',
      code: 'MFC004_3',
      competencies: [
        { id: 'RA1', name: 'RA1 · Búsqueda, almacenamiento y gestión de información digital', weight: 13 },
        { id: 'RA2', name: 'RA2 · Comprobación y operatividad del equipo informático', weight: 13 },
        { id: 'RA3', name: 'RA3 · Protección de dispositivos electrónicos y salud personal', weight: 13 },
        { id: 'RA4', name: 'RA4 · Elaboración de documentos con procesadores de texto', weight: 13 },
        { id: 'RA5', name: 'RA5 · Utilización de hojas de cálculo y gráficos', weight: 12 },
        { id: 'RA6', name: 'RA6 · Elaboración de presentaciones digitales multimedia', weight: 12 },
        { id: 'RA7', name: 'RA7 · Herramientas digitales y plataformas de comunicación', weight: 12 },
        { id: 'RA8', name: 'RA8 · Herramientas colaborativas en línea y en la nube', weight: 12 },
      ],
    },
    {
      id: 'ELEA-MF013_3',
      gradeId: 'grd_4to',
      name: 'Fundamentos y Tecnología de Sistemas de Climatización',
      code: 'ELEA-MF013_3',
      competencies: [
        { id: 'RA1_1', name: 'RA1.1 · Magnitudes termodinámicas y comportamiento de los fluidos', weight: 20 },
        { id: 'RA1_2', name: 'RA1.2 · Fundamentos de electricidad y magnetismo en climatización', weight: 20 },
        { id: 'RA1_3', name: 'RA1.3 · Ciclo de refrigeración por compresión y tecnología Inverter', weight: 20 },
        { id: 'RA1_4', name: 'RA1.4 · Esquemas de instalaciones, cuadros eléctricos y CAD', weight: 20 },
        { id: 'RA1_5', name: 'RA1.5 · Cálculo de cargas térmicas y redes de distribución', weight: 20 },
      ],
    },
    {
      id: 'ELEA-MF014_3',
      gradeId: 'grd_4to',
      name: 'Gestión Integral de Sistemas de Refrigeración Comercial e Inverter',
      code: 'ELEA-MF014_3',
      competencies: [
        { id: 'RA2_1', name: 'RA2.1 · Montaje de sistemas de refrigeración doméstica y comercial', weight: 20 },
        { id: 'RA2_2', name: 'RA2.2 · Elementos eléctricos de control, domótica y Reglamento R-017', weight: 20 },
        { id: 'RA2_3', name: 'RA2.3 · Puesta en marcha, vacío y carga de refrigerante', weight: 20 },
        { id: 'RA2_4', name: 'RA2.4 · Diagnóstico y reparación de averías en refrigeración', weight: 20 },
        { id: 'RA2_5', name: 'RA2.5 · Seguridad laboral e impacto ambiental (Ley 64-00)', weight: 20 },
      ],
    },
    // 5to Grado (3 módulos · 14 RA)
    {
      id: 'MFC005_3',
      gradeId: 'grd_5to',
      name: 'Formación y Orientación Laboral',
      code: 'MFC005_3',
      competencies: [
        { id: 'RA1', name: 'RA1 · Procesar datos e información para toma de decisiones', weight: 20 },
        { id: 'RA2', name: 'RA2 · Identificación y solución de problemas laborales', weight: 20 },
        { id: 'RA3', name: 'RA3 · Normas de seguridad, higiene y protección ambiental', weight: 20 },
        { id: 'RA4', name: 'RA4 · Principios éticos, respeto y actividad social y cívica', weight: 20 },
        { id: 'RA5', name: 'RA5 · Aprendizaje permanente y mejora del desempeño', weight: 20 },
      ],
    },
    {
      id: 'ELEA-MF015_3',
      gradeId: 'grd_5to',
      name: 'Instalación de Plantas y Centrales de Frío Industrial de Alta Eficiencia',
      code: 'ELEA-MF015_3',
      competencies: [
        { id: 'RA3_1', name: 'RA3.1 · Montaje de equipos y centrales de frío industrial', weight: 25 },
        { id: 'RA3_2', name: 'RA3.2 · Pruebas de estanqueidad y resistencia mecánica', weight: 25 },
        { id: 'RA3_3', name: 'RA3.3 · Cuadros eléctricos, automatización industrial y BMS/SCADA', weight: 25 },
        { id: 'RA3_4', name: 'RA3.4 · Puesta en marcha y balanceo térmico de la central', weight: 25 },
      ],
    },
    {
      id: 'ELEA-MF016_3',
      gradeId: 'grd_5to',
      name: 'Mantenimiento Predictivo y Operación de Sistemas Industriales',
      code: 'ELEA-MF016_3',
      competencies: [
        { id: 'RA4_1', name: 'RA4.1 · Mantenimiento preventivo y predictivo industrial', weight: 20 },
        { id: 'RA4_2', name: 'RA4.2 · Estado operativo y eficiencia energética del sistema', weight: 20 },
        { id: 'RA4_3', name: 'RA4.3 · Diagnóstico de averías complejas en sistemas industriales', weight: 20 },
        { id: 'RA4_4', name: 'RA4.4 · Reparación y mantenimiento correctivo de frío industrial', weight: 20 },
        { id: 'RA4_5', name: 'RA4.5 · Seguridad industrial y gestión ambiental (Ley 64-00)', weight: 20 },
      ],
    },
    // 6to Grado (4 módulos · 28 RA)
    {
      id: 'MFC006_3',
      gradeId: 'grd_6to',
      name: 'Emprendimiento',
      code: 'MFC006_3',
      competencies: [
        { id: 'RA1', name: 'RA1 · Principios, características e importancia del emprendimiento', weight: 12 },
        { id: 'RA2', name: 'RA2 · Observación de mercado e ideas de negocio viables', weight: 11 },
        { id: 'RA3', name: 'RA3 · Estrategias de marketing digital para el emprendimiento', weight: 11 },
        { id: 'RA4', name: 'RA4 · Metodologías ágiles en proyectos de emprendimiento', weight: 11 },
        { id: 'RA5', name: 'RA5 · Herramientas administrativas, financieras y fiscales', weight: 11 },
        { id: 'RA6', name: 'RA6 · Modelo de negocio y propuesta de valor (Canvas)', weight: 11 },
        { id: 'RA7', name: 'RA7 · Producción de prototipo del producto o servicio', weight: 11 },
        { id: 'RA8', name: 'RA8 · Constitución legal del emprendimiento en Rep. Dom.', weight: 11 },
        { id: 'RA9', name: 'RA9 · Presentación y defensa del proyecto en feria', weight: 11 },
      ],
    },
    {
      id: 'ELEA-MF017_3',
      gradeId: 'grd_6to',
      name: 'Montaje de Sistemas de Climatización y Confort Térmico Inteligente',
      code: 'ELEA-MF017_3',
      competencies: [
        { id: 'RA5_1', name: 'RA5.1 · Análisis de procesos de montaje y documentación técnica', weight: 13 },
        { id: 'RA5_2', name: 'RA5.2 · Montaje de circuito de expansión directa (VRF/Inverter)', weight: 13 },
        { id: 'RA5_3', name: 'RA5.3 · Montaje de redes de agua y sistemas hidrónicos', weight: 13 },
        { id: 'RA5_4', name: 'RA5.4 · Instalación de red de conductos de aire y compuertas', weight: 13 },
        { id: 'RA5_5', name: 'RA5.5 · Pruebas de estanqueidad, presión y vacío', weight: 12 },
        { id: 'RA5_6', name: 'RA5.6 · Cuadros eléctricos, control inteligente y monitoreo (R-017)', weight: 12 },
        { id: 'RA5_7', name: 'RA5.7 · Puesta en marcha, equilibrado (TAB) y validación energética', weight: 12 },
        { id: 'RA5_8', name: 'RA5.8 · Prevención de riesgos y manejo de refrigerantes (Ley 64-00)', weight: 12 },
      ],
    },
    {
      id: 'ELEA-MF018_3',
      gradeId: 'grd_6to',
      name: 'Optimización y Mantenimiento de Sistemas de Climatización',
      code: 'ELEA-MF018_3',
      competencies: [
        { id: 'RA6_1', name: 'RA6.1 · Mantenimiento preventivo higiénico-sanitario y operativo (IAQ)', weight: 17 },
        { id: 'RA6_2', name: 'RA6.2 · Mantenimiento preventivo sistemático y predictivo', weight: 17 },
        { id: 'RA6_3', name: 'RA6.3 · Diagnóstico de averías en sistemas multizona e inteligentes', weight: 17 },
        { id: 'RA6_4', name: 'RA6.4 · Corrección de averías mediante mantenimiento correctivo', weight: 17 },
        { id: 'RA6_5', name: 'RA6.5 · Prevención de riesgos en operaciones de mantenimiento', weight: 16 },
        { id: 'RA6_6', name: 'RA6.6 · Normas de prevención laboral, ambiental y residuos (Ley 64-00)', weight: 16 },
      ],
    },
    {
      id: 'ELEA-MF019_3',
      gradeId: 'grd_6to',
      name: 'Formación en Centros de Trabajo',
      code: 'ELEA-MF019_3',
      competencies: [
        { id: 'RAP1', name: 'RAP1 · Construcción o armado de cámaras frigoríficas', weight: 20 },
        { id: 'RAP2', name: 'RAP2 · Instalación de tuberías de refrigerante y drenaje', weight: 20 },
        { id: 'RAP3', name: 'RAP3 · Mantenimiento preventivo de equipos mecánicos', weight: 20 },
        { id: 'RAP4', name: 'RAP4 · Integración en la estructura organizacional y servicio', weight: 20 },
        { id: 'RAP5', name: 'RAP5 · Normas éticas, responsabilidad y seguridad en el trabajo', weight: 20 },
      ],
    },
  ],
};

export interface SeedCurriculumResult {
  titlesProcessed: number;
  sectionsAdded: number;
  sectionsUpdated: number;
  academicAdded: number;
  techModulesAdded: number;
  techModulesUpdated: number;
  totalRaes: number;
}

/**
 * Siembra de forma no destructiva uno o varios títulos oficiales del catálogo
 * (nivel Técnico Profesional, grados 4to-6to, asignaturas académicas, módulos
 * comunes deduplicados, módulos específicos y secciones vinculadas).
 */
export async function seedCurriculums(
  schoolId: string,
  ownerId: string,
  defs: OfficialCurriculumDef[]
): Promise<SeedCurriculumResult> {
  if (defs.length === 0) {
    return {
      titlesProcessed: 0,
      sectionsAdded: 0,
      sectionsUpdated: 0,
      academicAdded: 0,
      techModulesAdded: 0,
      techModulesUpdated: 0,
      totalRaes: 0,
    };
  }

  const now = serverTimestamp();

  try {
    const [existingLevels, existingGrades, existingSections, existingSubjectsSnap] = await Promise.all([
      getExistingIdSet(schoolId, 'levels'),
      getExistingIdSet(schoolId, 'grades'),
      getExistingIdSet(schoolId, 'sections'),
      getDocs(query(schoolCol(schoolId, 'subjects'), limit(2000))),
    ]);
    const existingSubjects = new Set(existingSubjectsSnap.docs.map((d) => d.id));
    const existingSubjectCompetencies = new Map<string, CompetencyConfig[]>();
    existingSubjectsSnap.docs.forEach((d) => {
      const raw = d.data()?.competencies;
      existingSubjectCompetencies.set(d.id, Array.isArray(raw) ? (raw as CompetencyConfig[]) : []);
    });

    const levelGradeOps: BatchOp[] = [];

    // 1. Ensure level lvl_tp exists
    if (!existingLevels.has('lvl_tp')) {
      levelGradeOps.push((batch) => {
        batch.set(schoolDocRef(schoolId, 'levels', 'lvl_tp'), {
          name: 'Secundaria Técnico Profesional',
          order: 1,
          description: 'Modalidad Técnico Profesional (4to, 5to y 6to Grado · MINERD).',
          ownerId,
          createdAt: now,
          updatedAt: now,
        });
      });
    }

    // 2. Ensure required grades exist
    const neededGradeIds = new Set<string>();
    defs.forEach((def) => def.grades.forEach((g) => neededGradeIds.add(g.gradeId)));

    const gradeDefs = [
      { id: 'grd_4to', name: '4to Grado', order: 1 },
      { id: 'grd_5to', name: '5to Grado', order: 2 },
      { id: 'grd_6to', name: '6to Grado', order: 3 },
    ].filter((g) => neededGradeIds.has(g.id) && !existingGrades.has(g.id));

    gradeDefs.forEach((g) => {
      levelGradeOps.push((batch) => {
        batch.set(schoolDocRef(schoolId, 'grades', g.id), {
          levelId: 'lvl_tp',
          name: g.name,
          order: g.order,
          ownerId,
          createdAt: now,
          updatedAt: now,
        });
      });
    });

    if (levelGradeOps.length > 0) {
      await commitOpsInChunks(levelGradeOps);
    }

    // 3. Collect unique academic subjects and modules across selected defs
    const acadById = new Map(ACADEMIC_SUBJECT_DEFS.map((a) => [a.id, a]));
    const requiredAcadIds = new Set<string>();
    const uniqueModules = new Map<string, OfficialCurriculumDef['modules'][number]>();

    defs.forEach((def) => {
      def.grades.forEach((g) => g.academicIds.forEach((id) => requiredAcadIds.add(id)));
      def.modules.forEach((m) => {
        if (!uniqueModules.has(m.id)) uniqueModules.set(m.id, m);
      });
    });

    const dataOps: BatchOp[] = [];
    let sectionsAdded = 0;
    let sectionsUpdated = 0;
    let academicAdded = 0;
    let techModulesAdded = 0;
    let techModulesUpdated = 0;

    // 4. Create missing academic subjects
    requiredAcadIds.forEach((id) => {
      if (existingSubjects.has(id)) return;
      const a = acadById.get(id);
      if (!a) return;
      dataOps.push((batch) => {
        batch.set(schoolDocRef(schoolId, 'subjects', a.id), {
          gradeId: a.gradeId,
          name: a.name,
          code: a.code,
          kind: 'academica',
          competencies: DEFAULT_COMPETENCIES,
          ownerId,
          createdAt: now,
          updatedAt: now,
        });
      });
      academicAdded += 1;
    });

    // 5. Create missing technical & common modules (deduplicated) or append missing official RAs (up to 16)
    uniqueModules.forEach((m) => {
      if (!existingSubjects.has(m.id)) {
        dataOps.push((batch) => {
          batch.set(schoolDocRef(schoolId, 'subjects', m.id), {
            gradeId: m.gradeId,
            name: m.name.slice(0, 100),
            code: m.code.slice(0, 24),
            kind: 'tecnica',
            competencies: m.competencies,
            ownerId,
            createdAt: now,
            updatedAt: now,
          });
        });
        techModulesAdded += 1;
        return;
      }

      const currentComps = existingSubjectCompetencies.get(m.id) || [];
      if (currentComps.length < m.competencies.length && m.competencies.length <= 16) {
        const currentIds = new Set(currentComps.map((c) => c.id));
        const missing = m.competencies.filter((c) => !currentIds.has(c.id));
        if (missing.length > 0 && currentComps.length + missing.length <= 16) {
          const allOfficial = currentComps.every((c) => m.competencies.some((mc) => mc.id === c.id));
          let nextComps: CompetencyConfig[];
          if (allOfficial) {
            nextComps = m.competencies;
          } else {
            const merged = [...currentComps, ...missing];
            const base = Math.floor(100 / merged.length);
            const rem = 100 - base * merged.length;
            nextComps = merged.map((c, idx) => ({
              ...c,
              weight: base + (idx < rem ? 1 : 0),
            }));
          }
          dataOps.push((batch) => {
            batch.update(schoolDocRef(schoolId, 'subjects', m.id), {
              competencies: nextComps,
              updatedAt: now,
            });
          });
          techModulesUpdated += 1;
        }
      }
    });

    // 6. Create missing sections or sync metadata on existing catalog sections
    defs.forEach((def) => {
      def.grades.forEach((g) => {
        if (existingSections.has(g.sectionId)) {
          dataOps.push((batch) => {
            batch.update(schoolDocRef(schoolId, 'sections', g.sectionId), {
              name: g.sectionName.slice(0, 80),
              titleCode: def.code.slice(0, 32),
              familia: def.familia.slice(0, 80),
              description: g.description.slice(0, 240),
              academicSubjectIds: g.academicIds.slice(0, 40),
              moduleIds: g.moduleIds.slice(0, 40),
              updatedAt: now,
            });
          });
          sectionsUpdated += 1;
        } else {
          dataOps.push((batch) => {
            batch.set(schoolDocRef(schoolId, 'sections', g.sectionId), {
              levelId: 'lvl_tp',
              gradeId: g.gradeId,
              name: g.sectionName.slice(0, 80),
              shift: g.shift,
              room: g.room.slice(0, 40),
              capacity: 35,
              teacherStaffId: '',
              teacherName: '',
              titleCode: def.code.slice(0, 32),
              familia: def.familia.slice(0, 80),
              description: g.description.slice(0, 240),
              academicSubjectIds: g.academicIds.slice(0, 40),
              moduleIds: g.moduleIds.slice(0, 40),
              ownerId,
              createdAt: now,
              updatedAt: now,
            });
          });
          sectionsAdded += 1;
        }
      });
    });

    if (dataOps.length > 0) {
      await commitOpsInChunks(dataOps, 400);
    }

    let totalRaes = 0;
    uniqueModules.forEach((m) => {
      totalRaes += m.competencies.length;
    });

    return {
      titlesProcessed: defs.length,
      sectionsAdded,
      sectionsUpdated,
      academicAdded,
      techModulesAdded,
      techModulesUpdated,
      totalRaes,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `schools/${schoolId}/seedCurriculums`);
  }
}

export async function seedCurriculumByCode(
  schoolId: string,
  ownerId: string,
  code: string
): Promise<SeedCurriculumResult> {
  const def = getOfficialCurriculumByCode(code);
  if (!def) {
    return {
      titlesProcessed: 0,
      sectionsAdded: 0,
      sectionsUpdated: 0,
      academicAdded: 0,
      techModulesAdded: 0,
      techModulesUpdated: 0,
      totalRaes: 0,
    };
  }
  return seedCurriculums(schoolId, ownerId, [def]);
}

export async function seedAllOfficialCurriculums(
  schoolId: string,
  ownerId: string
): Promise<SeedCurriculumResult> {
  return seedCurriculums(schoolId, ownerId, OFFICIAL_CURRICULUMS);
}

export async function seedRefrigeracionCurriculum(
  schoolId: string,
  ownerId: string
): Promise<{
  sectionsAdded: number;
  academicAdded: number;
  techModulesAdded: number;
  totalRaes: number;
}> {
  const res = await seedCurriculumByCode(schoolId, ownerId, 'ELEA-01_3');
  return {
    sectionsAdded: res.sectionsAdded,
    academicAdded: res.academicAdded,
    techModulesAdded: res.techModulesAdded,
    totalRaes: res.totalRaes,
  };
}

export async function migrateLegacyRootSchoolData(
  targetSchoolId: string,
  ownerId: string
): Promise<{ migratedDocs: number }> {
  const now = serverTimestamp();
  const subcollections: SchoolSubcollection[] = [
    'settings',
    'levels',
    'grades',
    'staff',
    'sections',
    'subjects',
    'students',
    'gradeEntries',
    'recoveries',
    'attendanceRecords',
    'staffAccess',
  ];

  let migratedDocs = 0;

  try {
    // Read legacy school settings to initialize the school registry doc
    const legacySettingsSnap = await getDoc(doc(db, 'settings', 'school'));
    const legacyData = legacySettingsSnap.exists() ? legacySettingsSnap.data() : {};

    await ensureSchoolRegistryDoc(targetSchoolId, ownerId, {
      name: String(legacyData.name || 'Centro Educativo Migrado').slice(0, 140),
      code: String(legacyData.code || targetSchoolId).slice(0, 40),
      address: String(legacyData.address || '').slice(0, 220),
      schoolPhone: String(legacyData.schoolPhone || '').slice(0, 40),
      principalName: String(legacyData.principalName || '').slice(0, 120),
      academicYear: String(legacyData.academicYear || '2025-2026').slice(0, 24),
      passingScore: typeof legacyData.passingScore === 'number' ? legacyData.passingScore : 70,
      status: 'Activo',
    });

    for (const colName of subcollections) {
      const legacySnap = await getDocs(query(collection(db, colName), limit(500)));
      if (legacySnap.empty) continue;

      const existingIds = await getExistingIdSet(targetSchoolId, colName);
      const chunks = [];
      for (let i = 0; i < legacySnap.docs.length; i += 200) {
        chunks.push(legacySnap.docs.slice(i, i + 200));
      }

      for (const chunk of chunks) {
        const batch = writeBatch(db);
        chunk.forEach((docSnap) => {
          if (existingIds.has(docSnap.id)) return;
          const raw = docSnap.data();
          const cleaned: Record<string, unknown> = { ...raw };
          delete cleaned.createdAt;
          delete cleaned.updatedAt;
          delete cleaned.ownerId;

          const payload: Record<string, unknown> = {
            ...cleaned,
            ownerId,
            createdAt: now,
          };
          if (colName !== 'staffAccess') {
            payload.updatedAt = now;
          }
          batch.set(schoolDocRef(targetSchoolId, colName, docSnap.id), payload);

          if (colName === 'staffAccess') {
            const memberId = `${targetSchoolId}_${docSnap.id}`;
            batch.set(doc(db, 'schoolMembers', memberId), {
              schoolId: targetSchoolId,
              schoolName: String(legacyData.name || targetSchoolId).slice(0, 140),
              uid: docSnap.id,
              email: String(raw.email || '').slice(0, 160),
              role: raw.role || 'docente',
              ownerId,
              createdAt: now,
            });
          }
          migratedDocs += 1;
        });
        await batch.commit();
      }
    }

    return { migratedDocs };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `migrateLegacy/${targetSchoolId}`);
  }
}

export async function deleteSchoolShallow(schoolId: string): Promise<void> {
  const subcollections: SchoolSubcollection[] = [
    'attendanceRecords',
    'gradeEntries',
    'recoveries',
    'students',
    'sections',
    'subjects',
    'grades',
    'levels',
    'staff',
    'staffAccess',
    'settings',
  ];

  // Delete memberships referencing this school
  const membersSnap = await getDocs(
    query(collection(db, 'schoolMembers'), where('schoolId', '==', schoolId), limit(500))
  );
  if (!membersSnap.empty) {
    const mb = writeBatch(db);
    membersSnap.docs.forEach((d) => mb.delete(d.ref));
    await mb.commit();
  }

  // Delete documents inside every subcollection
  for (const colName of subcollections) {
    const snap = await getDocs(query(schoolCol(schoolId, colName), limit(500)));
    if (snap.empty) continue;
    for (let i = 0; i < snap.docs.length; i += 200) {
      const batch = writeBatch(db);
      snap.docs.slice(i, i + 200).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }

  // Delete root school registry doc
  const delBatch = writeBatch(db);
  delBatch.delete(doc(db, 'schools', schoolId));
  await delBatch.commit();
}
