import {
  AcademicFinalStatus,
  AttendanceRecord,
  GradeEntry,
  Student,
  Subject,
  calcAcademicStatus,
  calcCompletivoCC,
  calcExtraordinarioCE,
  calcPeriodEffective,
  calcRaeStatusMax,
  calcTechModuleSummary,
} from '../types';

export interface CompPeriodBreakdown {
  compId: string;
  name: string;
  p1: number | null;
  rp1: number | null;
  p2: number | null;
  rp2: number | null;
  p3: number | null;
  rp3: number | null;
  p4: number | null;
  rp4: number | null;
  avg: number;
  hasAllPeriods: boolean;
  periodsEnteredCount: number;
}

export interface AcademicSubjectRow {
  subject: Subject;
  competencies: CompPeriodBreakdown[];
  cf: number;
  hasAnyGrade: boolean;
  hasAllPeriods: boolean;
  periodsEnteredCount: number;
  exCompletivo: number | null;
  exExtraordinario: number | null;
  exEspecial: number | null;
  cc: number | null;
  ce: number | null;
  attendancePct: number | null;
  status: AcademicFinalStatus;
}

export interface TechRaeRow {
  compId: string;
  code: string;
  description: string;
  maxScore: number;
  op1: number | null;
  op2: number | null;
  op3: number | null;
  valorObtenido: number;
  estadoRae: 'Logrado' | 'En proceso' | 'No evaluado';
}

export interface TechModuleSummaryData {
  subject: Subject;
  raes: TechRaeRow[];
  status: 'Aprobado' | 'En proceso' | 'Reprobado (RI)';
  raesLogrados: number;
  totalRaes: number;
  pctLogro: number;
  puntosObtenidos: number;
  puntosTotales: number;
  attendancePct: number | null;
}

export function getStudentAttendancePct(
  studentId: string,
  attendanceRecords: AttendanceRecord[]
): number | null {
  const mine = attendanceRecords.filter((a) => a.studentId === studentId);
  if (mine.length === 0) return null;
  const ok = mine.filter((a) => a.status !== 'A').length;
  return Math.round((ok / mine.length) * 100);
}

function readOptionalNum(map: Record<string, number> | undefined, key: string): number | null {
  if (!map || !(key in map)) return null;
  const val = Number(map[key]);
  return Number.isFinite(val) ? val : null;
}

export function buildAcademicSubjectRow(
  student: Student,
  subject: Subject,
  gradeEntries: GradeEntry[],
  attendancePct: number | null,
  passing = 70
): AcademicSubjectRow {
  const periodIds = ['P1', 'P2', 'P3', 'P4'] as const;
  const subjEntries = gradeEntries.filter(
    (g) => g.studentId === student.id && g.subjectId === subject.id
  );

  const compList = subject.competencies.slice(0, 4);
  let hasAnyGrade = false;

  const competencies: CompPeriodBreakdown[] = compList.map((comp, idx) => {
    const rpKey = `RP_${idx + 1}`;
    const pVals: Array<number | null> = [];
    const rpVals: Array<number | null> = [];

    periodIds.forEach((pid) => {
      const entry = subjEntries.find((e) => e.periodId === pid);
      const rawP = entry?.competencyScores?.[comp.id];
      const numericP = rawP !== undefined && rawP !== null && Number.isFinite(Number(rawP))
        ? Number(rawP)
        : null;
      // Treat legacy blank-saved 0 values as not entered
      const pVal = numericP !== null && numericP > 0 ? numericP : null;
      if (pVal !== null) hasAnyGrade = true;

      const metaRp = readOptionalNum(entry?.competencyScores, rpKey);
      const rpVal = metaRp !== null && metaRp > 0 ? metaRp : null;

      pVals.push(pVal);
      rpVals.push(rpVal);
    });

    const effective = pVals.map((p, i) => {
      if (p === null) return null;
      return calcPeriodEffective(p, rpVals[i], passing);
    });

    const compPeriodsEnteredCount = effective.filter((v) => v !== null).length;
    const compHasAllPeriods = compPeriodsEnteredCount === 4;
    const avg = compHasAllPeriods
      ? Math.round((effective as number[]).reduce((a, b) => a + b, 0) / 4)
      : 0;

    return {
      compId: comp.id,
      name: comp.name,
      p1: pVals[0],
      rp1: rpVals[0],
      p2: pVals[1],
      rp2: rpVals[1],
      p3: pVals[2],
      rp3: rpVals[2],
      p4: pVals[3],
      rp4: rpVals[3],
      avg,
      hasAllPeriods: compHasAllPeriods,
      periodsEnteredCount: compPeriodsEnteredCount,
    };
  });

  const periodKeys = ['p1', 'p2', 'p3', 'p4'] as const;
  const periodsEnteredCount = competencies.length > 0
    ? periodKeys.filter((pk) => competencies.every((c) => c[pk] !== null)).length
    : 0;
  const hasAllPeriods = competencies.length > 0 && periodsEnteredCount === 4;

  const cf = hasAllPeriods
    ? Math.round(competencies.reduce((sum, c) => sum + c.avg, 0) / competencies.length)
    : 0;

  const finalMeta = subjEntries.find((e) => e.periodId === 'FINAL');
  const rawExCompletivo = readOptionalNum(finalMeta?.competencyScores, 'EC');
  const rawExExtraordinario = readOptionalNum(finalMeta?.competencyScores, 'EE');
  const rawExEspecial = readOptionalNum(finalMeta?.competencyScores, 'ES');

  const exCompletivo = hasAllPeriods && cf < passing ? rawExCompletivo : null;
  const exExtraordinario = hasAllPeriods && cf < passing ? rawExExtraordinario : null;
  const cc = hasAllPeriods && cf < passing && exCompletivo !== null
    ? calcCompletivoCC(cf, exCompletivo)
    : null;
  const ce = hasAllPeriods && cf < passing && (cc === null || cc < passing) && exExtraordinario !== null
    ? calcExtraordinarioCE(cf, exExtraordinario)
    : null;
  const exEspecial = hasAllPeriods && cf < passing && (cc === null || cc < passing) && (ce === null || ce < passing)
    ? rawExEspecial
    : null;

  const status = calcAcademicStatus({
    cf,
    hasAnyGrade,
    hasAllPeriods,
    cc,
    ce,
    ceEspecial: exEspecial,
    attendancePct,
    passing,
  });

  return {
    subject,
    competencies,
    cf,
    hasAnyGrade,
    hasAllPeriods,
    periodsEnteredCount,
    exCompletivo,
    exExtraordinario,
    exEspecial,
    cc,
    ce,
    attendancePct,
    status,
  };
}

export function splitRaeLabel(fullName: string): { code: string; description: string } {
  const parts = fullName.split('·');
  if (parts.length >= 2) {
    return {
      code: parts[0].trim(),
      description: parts.slice(1).join('·').trim(),
    };
  }
  return { code: fullName, description: '' };
}

export function buildTechModuleData(
  student: Student,
  subject: Subject,
  gradeEntries: GradeEntry[],
  attendancePct: number | null
): TechModuleSummaryData {
  const modEntries = gradeEntries.filter(
    (g) => g.studentId === student.id && g.subjectId === subject.id
  );
  const summaryEntry = modEntries.find((e) => e.periodId === 'P1');

  const raes: TechRaeRow[] = subject.competencies.map((comp) => {
    const meta = modEntries.find((e) => e.periodId === `RA_${comp.id}`);
    const rawMax = readOptionalNum(meta?.competencyScores, 'max');
    const maxScore = rawMax !== null && rawMax > 0 ? Math.min(100, rawMax) : 100;

    const metaOp1 = readOptionalNum(meta?.competencyScores, 'op1');
    const legacyScore = readOptionalNum(summaryEntry?.competencyScores, comp.id);
    const op1 = metaOp1 !== null ? metaOp1 : legacyScore !== null && legacyScore > 0 ? legacyScore : null;
    const op2 = readOptionalNum(meta?.competencyScores, 'op2');
    const op3 = readOptionalNum(meta?.competencyScores, 'op3');

    const present = [op1, op2, op3].filter((v): v is number => v !== null && Number.isFinite(v));
    const valorObtenido = present.length > 0 ? Math.max(...present) : 0;
    const estadoRae = calcRaeStatusMax(valorObtenido, maxScore);
    const { code, description } = splitRaeLabel(comp.name);

    return {
      compId: comp.id,
      code,
      description,
      maxScore,
      op1,
      op2,
      op3,
      valorObtenido,
      estadoRae,
    };
  });

  const summary = calcTechModuleSummary(
    raes.map((r) => ({ score: r.valorObtenido, maxScore: r.maxScore })),
    attendancePct
  );

  return {
    subject,
    raes,
    ...summary,
    attendancePct,
  };
}

export function raMetaPeriodId(compId: string): string {
  return `RA_${compId}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
}
