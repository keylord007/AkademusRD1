import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  ReferenceLine,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  Award,
  Download,
  FileDown,
  RotateCcw,
  Search,
  SlidersHorizontal,
  TrendingDown,
  Wrench,
} from 'lucide-react';
import {
  AcademicSubjectRow,
  TechModuleSummaryData,
  TechRaeRow,
  buildAcademicSubjectRow,
  buildTechModuleData,
  getStudentAttendancePct,
} from '../../lib/gradeMath';
import { generateCustomReportPDF } from '../../lib/pdfGenerator';
import { formatTitleDisplayName, getSubjectsForStudent } from '../../lib/curriculum';
import {
  AttendanceRecord,
  Grade,
  GradeEntry,
  Level,
  SchoolSettings,
  Section,
  Student,
  Subject,
  isTechnicalSubject,
} from '../../types';

interface ReportsViewProps {
  school: SchoolSettings;
  levels: Level[];
  grades: Grade[];
  sections: Section[];
  subjects: Subject[];
  students: Student[];
  gradeEntries: GradeEntry[];
  attendanceRecords: AttendanceRecord[];
  onNotify: (msg: string) => void;
}

type ReportTab = 'top' | 'range' | 'belowAvg' | 'acadUnder' | 'techUnder';
type GroupByMode = 'titulo' | 'grado' | 'nivel' | 'general';
type RangeTarget = 'promedio' | 'academica' | 'ra';
type AvgBaseMode = 'alcance' | 'titulo' | 'grado';

interface ComputedStudent {
  student: Student;
  levelName: string;
  gradeName: string;
  sectionName: string;
  attendancePct: number | null;
  academicRows: AcademicSubjectRow[];
  evaluatedAcadRows: AcademicSubjectRow[];
  academicAvg: number | null;
  techModules: TechModuleSummaryData[];
  techRaeItems: Array<{ mod: TechModuleSummaryData; ra: TechRaeRow; pct: number }>;
  techAvgPct: number | null;
  raesLogrados: number;
  raesEvaluados: number;
  overallScore: number | null;
}

function csvEscape(val: string | number): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function downloadCsvFile(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) => r.map(csvEscape).join(',')),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename.replace(/[^a-zA-Z0-9_-]+/g, '_')}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function fmtNum(val: number | null, suffix = ''): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${round1(val).toFixed(1)}${suffix}`;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  school,
  levels,
  grades,
  sections,
  subjects,
  students,
  gradeEntries,
  attendanceRecords,
  onNotify,
}) => {
  const passingThreshold = Number(school.passingScore) || 70;

  // Navigation
  const [activeTab, setActiveTab] = useState<ReportTab>('top');

  // Shared scope filters
  const [levelFilter, setLevelFilter] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Tab-specific controls
  const [groupBy, setGroupBy] = useState<GroupByMode>('titulo');
  const [topLimit, setTopLimit] = useState<'3' | '5' | '10' | 'all'>('5');

  const [rangeTarget, setRangeTarget] = useState<RangeTarget>('promedio');
  const [rangeMin, setRangeMin] = useState('85');
  const [rangeMax, setRangeMax] = useState('100');

  const [avgBase, setAvgBase] = useState<AvgBaseMode>('alcance');
  const [acadSubjectFilter, setAcadSubjectFilter] = useState('');
  const [techModuleFilter, setTechModuleFilter] = useState('');
  const [includeUnevaluatedRa, setIncludeUnevaluatedRa] = useState(false);

  const [exportingPdf, setExportingPdf] = useState(false);

  const levelMap = useMemo(() => new Map(levels.map((l) => [l.id, l])), [levels]);
  const gradeMap = useMemo(() => new Map(grades.map((g) => [g.id, g])), [grades]);
  const sectionMap = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections]);

  // Cascade filter options
  const availableGrades = useMemo(
    () =>
      [...grades]
        .filter((g) => !levelFilter || g.levelId === levelFilter)
        .sort((a, b) => a.order - b.order),
    [grades, levelFilter]
  );

  const availableSections = useMemo(
    () =>
      sections.filter((s) => {
        if (levelFilter && s.levelId !== levelFilter) return false;
        if (gradeFilter && s.gradeId !== gradeFilter) return false;
        return true;
      }),
    [sections, levelFilter, gradeFilter]
  );

  // Full computed dataset per active student
  const allComputedStudents = useMemo<ComputedStudent[]>(() => {
    const activeStudents = students.filter((s) => s.status === 'Activo');
    return activeStudents.map((st) => {
      const levelName = levelMap.get(st.levelId)?.name || 'Sin nivel';
      const gradeName = gradeMap.get(st.gradeId)?.name || 'Sin grado';
      const rawSectionName = sectionMap.get(st.sectionId)?.name;
      const baseSectionName = rawSectionName ? formatTitleDisplayName(rawSectionName) : 'Sin título';
      const sectionName = st.groupSection ? `${baseSectionName} · Sec. ${st.groupSection}` : baseSectionName;
      const attPct = getStudentAttendancePct(st.id, attendanceRecords);
      const stSubjects = getSubjectsForStudent(st, sectionMap.get(st.sectionId), subjects);

      const academicRows = stSubjects
        .filter((sub) => !isTechnicalSubject(sub))
        .map((sub) => buildAcademicSubjectRow(st, sub, gradeEntries, attPct, passingThreshold));
      const evaluatedAcadRows = academicRows.filter((r) => r.hasAllPeriods);
      const academicAvg = evaluatedAcadRows.length
        ? round1(evaluatedAcadRows.reduce((sum, r) => sum + r.cf, 0) / evaluatedAcadRows.length)
        : null;

      const techModules = stSubjects
        .filter((sub) => isTechnicalSubject(sub))
        .map((sub) => buildTechModuleData(st, sub, gradeEntries, attPct));

      const techRaeItems: Array<{ mod: TechModuleSummaryData; ra: TechRaeRow; pct: number }> = [];
      techModules.forEach((mod) => {
        mod.raes.forEach((ra) => {
          const safeMax = ra.maxScore > 0 ? ra.maxScore : 100;
          const pct = round1((ra.valorObtenido / safeMax) * 100);
          techRaeItems.push({ mod, ra, pct });
        });
      });

      const evaluatedRaes = techRaeItems.filter((item) => item.ra.valorObtenido > 0);
      const raesLogrados = evaluatedRaes.filter((item) => item.pct >= 70).length;
      const techAvgPct = evaluatedRaes.length
        ? round1(evaluatedRaes.reduce((sum, item) => sum + item.pct, 0) / evaluatedRaes.length)
        : null;

      const overallScore = academicAvg !== null ? academicAvg : techAvgPct;

      return {
        student: st,
        levelName,
        gradeName,
        sectionName,
        attendancePct: attPct,
        academicRows,
        evaluatedAcadRows,
        academicAvg,
        techModules,
        techRaeItems,
        techAvgPct,
        raesLogrados,
        raesEvaluados: evaluatedRaes.length,
        overallScore,
      };
    });
  }, [students, levelMap, gradeMap, sectionMap, subjects, gradeEntries, attendanceRecords, passingThreshold]);

  // Scoped students matching top filter bar
  const scopedStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allComputedStudents.filter((cs) => {
      if (levelFilter && cs.student.levelId !== levelFilter) return false;
      if (gradeFilter && cs.student.gradeId !== gradeFilter) return false;
      if (sectionFilter && cs.student.sectionId !== sectionFilter) return false;
      if (q) {
        const hit =
          cs.student.fullName.toLowerCase().includes(q) ||
          cs.student.code.toLowerCase().includes(q) ||
          cs.sectionName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [allComputedStudents, levelFilter, gradeFilter, sectionFilter, searchQuery]);

  // Average across current scope
  const scopeAverage = useMemo(() => {
    const withScore = scopedStudents.filter((cs) => cs.overallScore !== null);
    if (!withScore.length) return null;
    return round1(withScore.reduce((s, c) => s + (c.overallScore as number), 0) / withScore.length);
  }, [scopedStudents]);

  // Group averages for belowAvg comparison modes
  const groupAverages = useMemo(() => {
    const byTitulo = new Map<string, number[]>();
    const byGrado = new Map<string, number[]>();
    allComputedStudents.forEach((cs) => {
      if (cs.overallScore === null) return;
      const tArr = byTitulo.get(cs.student.sectionId) || [];
      tArr.push(cs.overallScore);
      byTitulo.set(cs.student.sectionId, tArr);

      const gArr = byGrado.get(cs.student.gradeId) || [];
      gArr.push(cs.overallScore);
      byGrado.set(cs.student.gradeId, gArr);
    });

    const avgOf = (arr: number[] | undefined): number | null => {
      if (!arr || !arr.length) return null;
      return round1(arr.reduce((a, b) => a + b, 0) / arr.length);
    };

    return {
      titulo: (id: string) => avgOf(byTitulo.get(id)),
      grado: (id: string) => avgOf(byGrado.get(id)),
    };
  }, [allComputedStudents]);

  // ====== REPORT 1: HIGHEST GRADES BY TITLE / GRADE / LEVEL / GENERAL ======
  const topGroups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; sublabel: string; items: ComputedStudent[] }>();
    const evaluated = scopedStudents.filter((cs) => cs.overallScore !== null);

    evaluated.forEach((cs) => {
      let key = 'general';
      let label = 'Ranking general del centro';
      let sublabel = `${evaluated.length} estudiantes evaluados`;

      if (groupBy === 'titulo') {
        key = cs.student.sectionId || 'sin-titulo';
        label = sectionMap.get(cs.student.sectionId)?.name || 'Sin título / sección';
        sublabel = `${cs.gradeName} · ${cs.levelName}`;
      } else if (groupBy === 'grado') {
        key = cs.student.gradeId || 'sin-grado';
        label = cs.gradeName;
        sublabel = cs.levelName;
      } else if (groupBy === 'nivel') {
        key = cs.student.levelId || 'sin-nivel';
        label = cs.levelName;
        sublabel = 'Agrupado por nivel educativo';
      }

      const existing = map.get(key) || { key, label, sublabel, items: [] };
      existing.items.push(cs);
      map.set(key, existing);
    });

    const cap = topLimit === 'all' ? Infinity : Number(topLimit);
    return Array.from(map.values())
      .map((g) => {
        const sorted = [...g.items].sort((a, b) => (b.overallScore ?? 0) - (a.overallScore ?? 0));
        const maxScore = sorted[0]?.overallScore ?? 0;
        const avgScore = round1(
          sorted.reduce((sum, x) => sum + (x.overallScore ?? 0), 0) / sorted.length
        );
        return {
          ...g,
          totalCount: sorted.length,
          maxScore,
          avgScore,
          topItems: sorted.slice(0, cap),
        };
      })
      .sort((a, b) => b.maxScore - a.maxScore);
  }, [scopedStudents, groupBy, topLimit, sectionMap]);

  const topChartData = useMemo(
    () =>
      topGroups.slice(0, 10).map((g) => ({
        name: g.label.length > 22 ? `${g.label.slice(0, 22)}…` : g.label,
        Máxima: g.maxScore,
        Promedio: g.avgScore,
      })),
    [topGroups]
  );

  // ====== REPORT 2: CUSTOM RANGE X–Y ======
  const parsedRange = useMemo(() => {
    const a = Number(rangeMin);
    const b = Number(rangeMax);
    const rawMin = Number.isFinite(a) ? Math.max(0, Math.min(100, a)) : 0;
    const rawMax = Number.isFinite(b) ? Math.max(0, Math.min(100, b)) : 100;
    return {
      min: Math.min(rawMin, rawMax),
      max: Math.max(rawMin, rawMax),
      inverted: a > b,
    };
  }, [rangeMin, rangeMax]);

  const rangeResults = useMemo(() => {
    const { min, max } = parsedRange;
    if (rangeTarget === 'promedio') {
      return scopedStudents
        .filter((cs) => cs.overallScore !== null && cs.overallScore >= min && cs.overallScore <= max)
        .sort((a, b) => (b.overallScore ?? 0) - (a.overallScore ?? 0))
        .map((cs) => ({
          id: cs.student.id,
          studentName: cs.student.fullName,
          studentCode: cs.student.code,
          sectionName: cs.sectionName,
          gradeName: cs.gradeName,
          detail: `${cs.evaluatedAcadRows.length} mat. académicas · ${cs.raesLogrados}/${cs.raesEvaluados} RA logrados`,
          score: cs.overallScore as number,
          scoreLabel: fmtNum(cs.overallScore, ' pts'),
          status: (cs.overallScore as number) >= passingThreshold ? 'En aprobación' : 'Bajo mínimo',
        }));
    }

    if (rangeTarget === 'academica') {
      const list: Array<{
        id: string;
        studentName: string;
        studentCode: string;
        sectionName: string;
        gradeName: string;
        detail: string;
        score: number;
        scoreLabel: string;
        status: string;
      }> = [];
      scopedStudents.forEach((cs) => {
        cs.evaluatedAcadRows.forEach((row) => {
          if (row.cf >= min && row.cf <= max) {
            list.push({
              id: `${cs.student.id}_${row.subject.id}`,
              studentName: cs.student.fullName,
              studentCode: cs.student.code,
              sectionName: cs.sectionName,
              gradeName: cs.gradeName,
              detail: row.subject.name,
              score: row.cf,
              scoreLabel: `${row.cf} pts`,
              status: row.status,
            });
          }
        });
      });
      return list.sort((a, b) => b.score - a.score);
    }

    const raList: Array<{
      id: string;
      studentName: string;
      studentCode: string;
      sectionName: string;
      gradeName: string;
      detail: string;
      score: number;
      scoreLabel: string;
      status: string;
    }> = [];
    scopedStudents.forEach((cs) => {
      cs.techRaeItems.forEach(({ mod, ra, pct }) => {
        if (ra.valorObtenido <= 0) return;
        if (pct >= min && pct <= max) {
          raList.push({
            id: `${cs.student.id}_${mod.subject.id}_${ra.compId}`,
            studentName: cs.student.fullName,
            studentCode: cs.student.code,
            sectionName: cs.sectionName,
            gradeName: cs.gradeName,
            detail: `${mod.subject.code || mod.subject.name} · ${ra.code} (${ra.valorObtenido}/${ra.maxScore})`,
            score: pct,
            scoreLabel: `${pct.toFixed(1)}%`,
            status: ra.estadoRae,
          });
        }
      });
    });
    return raList.sort((a, b) => b.score - a.score);
  }, [scopedStudents, parsedRange, rangeTarget, passingThreshold]);

  // ====== REPORT 3: BELOW AVERAGE ======
  const belowAvgRows = useMemo(() => {
    return scopedStudents
      .map((cs) => {
        if (cs.overallScore === null) return null;
        const reference =
          avgBase === 'titulo'
            ? groupAverages.titulo(cs.student.sectionId)
            : avgBase === 'grado'
              ? groupAverages.grado(cs.student.gradeId)
              : scopeAverage;
        if (reference === null || cs.overallScore >= reference) return null;
        const lowSubjects = cs.evaluatedAcadRows
          .filter((r) => r.cf < reference)
          .sort((a, b) => a.cf - b.cf)
          .slice(0, 3)
          .map((r) => `${r.subject.name} (${r.cf})`);
        return {
          cs,
          score: cs.overallScore,
          reference,
          diff: round1(cs.overallScore - reference),
          lowSubjects,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.diff - b.diff);
  }, [scopedStudents, avgBase, groupAverages, scopeAverage]);

  // ====== REPORT 4: ACADEMIC SUBJECTS BELOW 70 ======
  const academicSubjectOptions = useMemo(() => {
    const map = new Map<string, string>();
    scopedStudents.forEach((cs) => {
      cs.academicRows.forEach((r) => map.set(r.subject.id, r.subject.name));
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [scopedStudents]);

  const acadUnderRows = useMemo(() => {
    const list: Array<{
      id: string;
      cs: ComputedStudent;
      row: AcademicSubjectRow;
      gap: number;
    }> = [];
    scopedStudents.forEach((cs) => {
      cs.evaluatedAcadRows.forEach((row) => {
        if (acadSubjectFilter && row.subject.id !== acadSubjectFilter) return;
        if (row.cf < passingThreshold) {
          list.push({
            id: `${cs.student.id}_${row.subject.id}`,
            cs,
            row,
            gap: round1(row.cf - passingThreshold),
          });
        }
      });
    });
    return list.sort((a, b) => a.row.cf - b.row.cf);
  }, [scopedStudents, acadSubjectFilter, passingThreshold]);

  const acadUnderStats = useMemo(() => {
    const uniqueStudents = new Set(acadUnderRows.map((x) => x.cs.student.id)).size;
    const bySubj = new Map<string, number>();
    acadUnderRows.forEach((x) => {
      bySubj.set(x.row.subject.name, (bySubj.get(x.row.subject.name) || 0) + 1);
    });
    const topSubj = Array.from(bySubj.entries()).sort((a, b) => b[1] - a[1])[0] || null;
    return { uniqueStudents, topSubj };
  }, [acadUnderRows]);

  // ====== REPORT 5: TECHNICAL RAs BELOW 70% ======
  const techModuleOptions = useMemo(() => {
    const map = new Map<string, string>();
    scopedStudents.forEach((cs) => {
      cs.techModules.forEach((m) =>
        map.set(m.subject.id, m.subject.code ? `${m.subject.code} · ${m.subject.name}` : m.subject.name)
      );
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [scopedStudents]);

  const techUnderRows = useMemo(() => {
    const list: Array<{
      id: string;
      cs: ComputedStudent;
      mod: TechModuleSummaryData;
      ra: TechRaeRow;
      pct: number;
      ptsGapTo70: number;
    }> = [];
    scopedStudents.forEach((cs) => {
      cs.techRaeItems.forEach(({ mod, ra, pct }) => {
        if (techModuleFilter && mod.subject.id !== techModuleFilter) return;
        if (!includeUnevaluatedRa && ra.valorObtenido <= 0) return;
        if (pct < 70) {
          const targetPts = round1(ra.maxScore * 0.7);
          list.push({
            id: `${cs.student.id}_${mod.subject.id}_${ra.compId}`,
            cs,
            mod,
            ra,
            pct,
            ptsGapTo70: round1(ra.valorObtenido - targetPts),
          });
        }
      });
    });
    return list.sort((a, b) => a.pct - b.pct);
  }, [scopedStudents, techModuleFilter, includeUnevaluatedRa]);

  const techUnderStats = useMemo(() => {
    const uniqueStudents = new Set(techUnderRows.map((x) => x.cs.student.id)).size;
    const byMod = new Map<string, number>();
    techUnderRows.forEach((x) => {
      const label = x.mod.subject.code || x.mod.subject.name;
      byMod.set(label, (byMod.get(label) || 0) + 1);
    });
    const topMod = Array.from(byMod.entries()).sort((a, b) => b[1] - a[1])[0] || null;
    return { uniqueStudents, topMod };
  }, [techUnderRows]);

  // Global summary KPIs for current scope
  const globalKpis = useMemo(() => {
    const totalUnderAcad = scopedStudents.reduce(
      (sum, cs) => sum + cs.evaluatedAcadRows.filter((r) => r.cf < passingThreshold).length,
      0
    );
    const totalUnderRa = scopedStudents.reduce(
      (sum, cs) => sum + cs.techRaeItems.filter((it) => it.ra.valorObtenido > 0 && it.pct < 70).length,
      0
    );
    const highest = scopedStudents.reduce<number | null>(
      (best, cs) => (cs.overallScore !== null && (best === null || cs.overallScore > best) ? cs.overallScore : best),
      null
    );
    return {
      totalStudents: scopedStudents.length,
      avg: scopeAverage,
      highest,
      totalUnderAcad,
      totalUnderRa,
    };
  }, [scopedStudents, scopeAverage, passingThreshold]);

  // Current filter text summary for PDF/CSV
  const filterSummary = useMemo(() => {
    const parts = [
      `Nivel: ${levelFilter ? levelMap.get(levelFilter)?.name || '—' : 'Todos'}`,
      `Grado: ${gradeFilter ? gradeMap.get(gradeFilter)?.name || '—' : 'Todos'}`,
      `Título/Sección: ${sectionFilter ? sectionMap.get(sectionFilter)?.name || '—' : 'Todos'}`,
    ];
    if (searchQuery.trim()) parts.push(`Búsqueda: "${searchQuery.trim()}"`);
    return parts.join('  ·  ');
  }, [levelFilter, gradeFilter, sectionFilter, searchQuery, levelMap, gradeMap, sectionMap]);

  // Unified export builder for active tab
  const buildCurrentExport = (): {
    title: string;
    subtitle: string;
    fileName: string;
    landscape: boolean;
    kpis: Array<{ label: string; value: string }>;
    headers: string[];
    rows: string[][];
  } => {
    if (activeTab === 'top') {
      const groupLabel =
        groupBy === 'titulo' ? 'Título' : groupBy === 'grado' ? 'Grado' : groupBy === 'nivel' ? 'Nivel' : 'Centro';
      const rows: string[][] = [];
      topGroups.forEach((g) => {
        g.topItems.forEach((cs, idx) => {
          rows.push([
            g.label,
            `#${idx + 1}`,
            cs.student.code,
            cs.student.fullName,
            cs.gradeName,
            fmtNum(cs.academicAvg),
            cs.raesEvaluados > 0 ? `${cs.raesLogrados}/${cs.raesEvaluados} (${fmtNum(cs.techAvgPct, '%')})` : '—',
            fmtNum(cs.overallScore),
          ]);
        });
      });
      return {
        title: `Calificaciones más altas por ${groupLabel}`,
        subtitle: `Año escolar ${school.academicYear}`,
        fileName: `Reporte_Mas_Altas_${groupBy}`,
        landscape: true,
        kpis: [
          { label: 'Estudiantes en alcance', value: String(globalKpis.totalStudents) },
          { label: 'Grupos evaluados', value: String(topGroups.length) },
          { label: 'Calificación más alta', value: fmtNum(globalKpis.highest) },
          { label: 'Promedio del alcance', value: fmtNum(globalKpis.avg) },
        ],
        headers: ['Grupo', 'Pos.', 'Matrícula', 'Estudiante', 'Grado', 'Prom. Acad.', 'RA Técnicos', 'Puntaje'],
        rows,
      };
    }

    if (activeTab === 'range') {
      const targetName =
        rangeTarget === 'promedio'
          ? 'Promedio del estudiante'
          : rangeTarget === 'academica'
            ? 'Asignatura académica (CF)'
            : 'RA técnico (%)';
      return {
        title: `Consulta por rango (${parsedRange.min} – ${parsedRange.max})`,
        subtitle: `${targetName} · Año ${school.academicYear}`,
        fileName: `Reporte_Rango_${parsedRange.min}_${parsedRange.max}_${rangeTarget}`,
        landscape: true,
        kpis: [
          { label: 'Rango consultado', value: `${parsedRange.min} – ${parsedRange.max}` },
          { label: 'Criterio', value: targetName },
          { label: 'Coincidencias', value: String(rangeResults.length) },
        ],
        headers: ['Matrícula', 'Estudiante', 'Título / Sección', 'Grado', 'Detalle', 'Nota', 'Estado'],
        rows: rangeResults.map((r) => [
          r.studentCode,
          r.studentName,
          r.sectionName,
          r.gradeName,
          r.detail,
          r.scoreLabel,
          r.status,
        ]),
      };
    }

    if (activeTab === 'belowAvg') {
      const refName =
        avgBase === 'titulo' ? 'Promedio de su título' : avgBase === 'grado' ? 'Promedio de su grado' : 'Promedio del alcance';
      return {
        title: 'Estudiantes por debajo del promedio',
        subtitle: `Referencia: ${refName} · Año ${school.academicYear}`,
        fileName: `Reporte_Bajo_Promedio_${avgBase}`,
        landscape: true,
        kpis: [
          { label: 'Promedio base', value: avgBase === 'alcance' ? fmtNum(scopeAverage) : 'Por grupo' },
          { label: 'Estudiantes bajo promedio', value: String(belowAvgRows.length) },
          { label: 'Estudiantes evaluados', value: String(scopedStudents.filter((s) => s.overallScore !== null).length) },
        ],
        headers: ['Matrícula', 'Estudiante', 'Título / Sección', 'Grado', 'Promedio', 'Ref.', 'Dif.', 'Materias más bajas'],
        rows: belowAvgRows.map((x) => [
          x.cs.student.code,
          x.cs.student.fullName,
          x.cs.sectionName,
          x.cs.gradeName,
          fmtNum(x.score),
          fmtNum(x.reference),
          `${x.diff > 0 ? '+' : ''}${x.diff.toFixed(1)}`,
          x.lowSubjects.join(', ') || '—',
        ]),
      };
    }

    if (activeTab === 'acadUnder') {
      return {
        title: `Materias académicas por debajo de ${passingThreshold}`,
        subtitle: `Año escolar ${school.academicYear}`,
        fileName: `Reporte_Academicas_Bajo_${passingThreshold}`,
        landscape: true,
        kpis: [
          { label: `Casos < ${passingThreshold}`, value: String(acadUnderRows.length) },
          { label: 'Estudiantes afectados', value: String(acadUnderStats.uniqueStudents) },
          { label: 'Materia más frecuente', value: acadUnderStats.topSubj ? `${acadUnderStats.topSubj[0]} (${acadUnderStats.topSubj[1]})` : '—' },
        ],
        headers: ['Matrícula', 'Estudiante', 'Título / Sección', 'Asignatura', 'PC1', 'PC2', 'PC3', 'PC4', 'C.F.', 'Brecha', 'Estado'],
        rows: acadUnderRows.map(({ cs, row, gap }) => [
          cs.student.code,
          cs.student.fullName,
          cs.sectionName,
          row.subject.name,
          row.competencies[0]?.avg ? String(row.competencies[0].avg) : '—',
          row.competencies[1]?.avg ? String(row.competencies[1].avg) : '—',
          row.competencies[2]?.avg ? String(row.competencies[2].avg) : '—',
          row.competencies[3]?.avg ? String(row.competencies[3].avg) : '—',
          String(row.cf),
          gap.toFixed(1),
          row.status,
        ]),
      };
    }

    return {
      title: 'RA de módulos técnicos por debajo del 70%',
      subtitle: `Año escolar ${school.academicYear}`,
      fileName: 'Reporte_RA_Tecnicos_Bajo_70',
      landscape: true,
      kpis: [
        { label: 'RA < 70%', value: String(techUnderRows.length) },
        { label: 'Estudiantes afectados', value: String(techUnderStats.uniqueStudents) },
        { label: 'Módulo más frecuente', value: techUnderStats.topMod ? `${techUnderStats.topMod[0]} (${techUnderStats.topMod[1]})` : '—' },
      ],
      headers: ['Matrícula', 'Estudiante', 'Título / Sección', 'Módulo (MF)', 'RA', 'Obtenido', 'Máx.', '% Logro', 'Falta 70%', 'Estado'],
      rows: techUnderRows.map(({ cs, mod, ra, pct, ptsGapTo70 }) => [
        cs.student.code,
        cs.student.fullName,
        cs.sectionName,
        mod.subject.code || mod.subject.name,
        ra.code,
        String(ra.valorObtenido),
        String(ra.maxScore),
        `${pct.toFixed(1)}%`,
        ptsGapTo70.toFixed(1),
        ra.estadoRae,
      ]),
    };
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const payload = buildCurrentExport();
      await generateCustomReportPDF({
        school,
        title: payload.title,
        subtitle: payload.subtitle,
        filterSummary,
        kpis: payload.kpis,
        headers: payload.headers,
        rows: payload.rows,
        fileName: payload.fileName,
        landscape: payload.landscape,
      });
      onNotify('Reporte en PDF descargado correctamente.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportCsv = () => {
    const payload = buildCurrentExport();
    downloadCsvFile(payload.fileName, payload.headers, payload.rows);
    onNotify('Reporte en CSV descargado correctamente.');
  };

  const resetFilters = () => {
    setLevelFilter('');
    setGradeFilter('');
    setSectionFilter('');
    setSearchQuery('');
    setAcadSubjectFilter('');
    setTechModuleFilter('');
  };

  const hasFilters = Boolean(levelFilter || gradeFilter || sectionFilter || searchQuery.trim());

  const tabs: Array<{ id: ReportTab; label: string; count?: number; icon: React.ReactNode }> = [
    { id: 'top', label: 'Más altas', icon: <Award className="h-4 w-4 shrink-0" /> },
    { id: 'range', label: 'Por rango', count: rangeResults.length, icon: <SlidersHorizontal className="h-4 w-4 shrink-0" /> },
    { id: 'belowAvg', label: 'Bajo promedio', count: belowAvgRows.length, icon: <TrendingDown className="h-4 w-4 shrink-0" /> },
    { id: 'acadUnder', label: `Académicas < ${passingThreshold}`, count: acadUnderRows.length, icon: <AlertTriangle className="h-4 w-4 shrink-0" /> },
    { id: 'techUnder', label: 'Técnicas RA < 70%', count: techUnderRows.length, icon: <Wrench className="h-4 w-4 shrink-0" /> },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#0F2942]">
            Reportes académicos y técnicos
          </h1>
          <p className="text-sm text-slate-600">
            Consulta rankings, rangos personalizados, promedios y alertas por materias académicas o RA técnicos.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F2942] hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={exportingPdf}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileDown className="h-4 w-4" />
            {exportingPdf ? 'Generando...' : 'Exportar PDF'}
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Calificación más alta</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-bold text-[#0F766E]">
            {fmtNum(globalKpis.highest)}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">En {globalKpis.totalStudents} estudiantes activos</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Promedio del alcance</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-bold text-[#0F2942]">
            {fmtNum(globalKpis.avg)}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Base para comparar rendimiento</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Académicas &lt; {passingThreshold}</p>
          <p className={`mt-1 font-mono tabular-nums text-2xl font-bold ${globalKpis.totalUnderAcad > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
            {globalKpis.totalUnderAcad}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Calificaciones finales bajo mínimo</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">RA técnicos &lt; 70%</p>
          <p className={`mt-1 font-mono tabular-nums text-2xl font-bold ${globalKpis.totalUnderRa > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {globalKpis.totalUnderRa}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Resultados de aprendizaje en proceso</p>
        </div>
      </div>

      {/* Shared Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Nivel</label>
            <select
              value={levelFilter}
              onChange={(e) => {
                setLevelFilter(e.target.value);
                setGradeFilter('');
                setSectionFilter('');
              }}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0F2942] focus:border-[#0F766E] focus:bg-white focus:outline-none"
            >
              <option value="">Todos los niveles ({levels.length})</option>
              {[...levels].sort((a, b) => a.order - b.order).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Grado</label>
            <select
              value={gradeFilter}
              onChange={(e) => {
                setGradeFilter(e.target.value);
                setSectionFilter('');
              }}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0F2942] focus:border-[#0F766E] focus:bg-white focus:outline-none"
            >
              <option value="">Todos los grados ({availableGrades.length})</option>
              {availableGrades.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Título / Sección</label>
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0F2942] focus:border-[#0F766E] focus:bg-white focus:outline-none"
            >
              <option value="">Todos los títulos ({availableSections.length})</option>
              {availableSections.map((s) => (
                <option key={s.id} value={s.id}>
                  {formatTitleDisplayName(s.name)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Buscar estudiante</label>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Nombre o matrícula..."
                className="w-full rounded-lg border border-slate-300 bg-slate-50 pl-8 pr-3 py-2 text-xs text-[#0F2942] focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
            </div>
          </div>
        </div>

        {hasFilters && (
          <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-xs text-slate-600">
            <span>{filterSummary}</span>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 font-medium text-[#0F766E] hover:underline cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              Limpiar filtros
            </button>
          </div>
        )}
      </div>

      {/* Report Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/70 w-fit max-w-full overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === t.id
                ? 'bg-white text-[#0F2942] shadow-sm'
                : 'text-slate-600 hover:text-[#0F2942]'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
            {typeof t.count === 'number' && (
              <span className="font-mono tabular-nums text-slate-400">{t.count}</span>
            )}
          </button>
        ))}
      </div>

      {/* ==================== TAB 1: MÁS ALTAS ==================== */}
      {activeTab === 'top' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-600">Agrupar por:</span>
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100">
                {(
                  [
                    { id: 'titulo', label: 'Por título' },
                    { id: 'grado', label: 'Por grado' },
                    { id: 'nivel', label: 'Por nivel' },
                    { id: 'general', label: 'General' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setGroupBy(opt.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      groupBy === opt.id
                        ? 'bg-white text-[#0F2942] shadow-sm'
                        : 'text-slate-600 hover:text-[#0F2942]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-600 font-medium">Mostrar:</span>
              <select
                value={topLimit}
                onChange={(e) => setTopLimit(e.target.value as '3' | '5' | '10' | 'all')}
                className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-[#0F2942] focus:border-[#0F766E] focus:bg-white focus:outline-none"
              >
                <option value="3">Top 3 por grupo</option>
                <option value="5">Top 5 por grupo</option>
                <option value="10">Top 10 por grupo</option>
                <option value="all">Todos</option>
              </select>
            </div>
          </div>

          {topGroups.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              No hay estudiantes con calificaciones registradas para los filtros actuales.
            </div>
          ) : (
            <>
              {topChartData.length > 1 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h2 className="text-sm font-semibold text-[#0F2942] mb-4">
                    Comparativa de calificación máxima vs. promedio
                  </h2>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={topChartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                        <Tooltip contentStyle={{ borderRadius: '8px', borderColor: '#E2E8F0', fontSize: '12px' }} />
                        <ReferenceLine y={passingThreshold} stroke="#D97706" strokeDasharray="4 4" />
                        <Bar dataKey="Máxima" fill="#0F766E" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="Promedio" fill="#0F2942" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              <div className="space-y-5">
                {topGroups.map((group) => (
                  <div key={group.key} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="px-5 py-3.5 bg-[#0F2942] text-white flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-display font-bold text-sm sm:text-base truncate">{group.label}</h3>
                        <p className="text-xs text-slate-300">{group.sublabel}</p>
                      </div>
                      <div className="flex items-center gap-4 text-xs font-mono tabular-nums shrink-0">
                        <span>Máxima: <strong className="text-teal-300">{group.maxScore.toFixed(1)}</strong></span>
                        <span aria-hidden="true">·</span>
                        <span>Promedio: <strong>{group.avgScore.toFixed(1)}</strong></span>
                        <span aria-hidden="true">·</span>
                        <span>{group.totalCount} est.</span>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <tr>
                            <th className="px-4 py-2.5 w-14 text-center">Pos.</th>
                            <th className="px-4 py-2.5">Estudiante</th>
                            <th className="px-4 py-2.5">Grado · Título</th>
                            <th className="px-4 py-2.5 text-right">Prom. Académico</th>
                            <th className="px-4 py-2.5 text-right">RA Técnicos</th>
                            <th className="px-4 py-2.5 text-right">Asistencia</th>
                            <th className="px-4 py-2.5 text-right">Puntaje</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {group.topItems.map((cs, idx) => (
                            <tr key={cs.student.id} className="hover:bg-slate-50/70">
                              <td className="px-4 py-2.5 text-center font-mono tabular-nums font-bold text-[#0F2942]">
                                #{idx + 1}
                              </td>
                              <td className="px-4 py-2.5">
                                <p className="font-semibold text-[#0F2942]">{cs.student.fullName}</p>
                                <p className="font-mono text-[11px] text-slate-500">{cs.student.code}</p>
                              </td>
                              <td className="px-4 py-2.5 text-slate-600">
                                {cs.gradeName} · {cs.sectionName}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                                {fmtNum(cs.academicAvg)}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                                {cs.raesEvaluados > 0
                                  ? `${cs.raesLogrados}/${cs.raesEvaluados} (${fmtNum(cs.techAvgPct, '%')})`
                                  : '—'}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                                {cs.attendancePct !== null ? `${cs.attendancePct}%` : '—'}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-[#0F766E]">
                                {fmtNum(cs.overallScore)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== TAB 2: RANGO PERSONALIZADO ==================== */}
      {activeTab === 'range' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Desde (mín.)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  value={rangeMin}
                  onChange={(e) => setRangeMin(e.target.value)}
                  className="w-28 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:border-[#0F766E] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Hasta (máx.)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  value={rangeMax}
                  onChange={(e) => setRangeMax(e.target.value)}
                  className="w-28 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:border-[#0F766E] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Evaluar sobre</label>
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100">
                  {(
                    [
                      { id: 'promedio', label: 'Promedio est.' },
                      { id: 'academica', label: 'Materia acad.' },
                      { id: 'ra', label: 'RA técnico (%)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRangeTarget(opt.id)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        rangeTarget === opt.id
                          ? 'bg-white text-[#0F2942] shadow-sm'
                          : 'text-slate-600 hover:text-[#0F2942]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span>Rangos rápidos:</span>
              {[
                { label: '90 – 100', min: '90', max: '100' },
                { label: '80 – 89', min: '80', max: '89' },
                { label: '70 – 79', min: '70', max: '79' },
                { label: '0 – 69', min: '0', max: '69' },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setRangeMin(preset.min);
                    setRangeMax(preset.max);
                  }}
                  className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 font-mono tabular-nums text-[#0F2942] hover:bg-slate-100 cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
              <span className="ml-auto font-medium text-[#0F2942]">
                {rangeResults.length} resultado{rangeResults.length === 1 ? '' : 's'} entre {parsedRange.min} y {parsedRange.max}
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Estudiante</th>
                  <th className="px-4 py-3">Grado · Título</th>
                  <th className="px-4 py-3">Detalle</th>
                  <th className="px-4 py-3 text-right">
                    <span className="inline-flex items-center gap-1">
                      <ArrowDownWideNarrow className="h-3.5 w-3.5" />
                      Calificación
                    </span>
                  </th>
                  <th className="px-4 py-3 text-center">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rangeResults.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                      No hay calificaciones entre {parsedRange.min} y {parsedRange.max} para estos filtros.
                    </td>
                  </tr>
                ) : (
                  rangeResults.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-[#0F2942]">{r.studentName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{r.studentCode}</p>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {r.gradeName} · {r.sectionName}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{r.detail}</td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono tabular-nums font-bold ${
                          r.score < passingThreshold ? 'text-red-700' : 'text-[#0F766E]'
                        }`}
                      >
                        {r.scoreLabel}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-center font-semibold whitespace-nowrap ${
                          r.status === 'Aprobado' || r.status === 'Logrado' || r.status === 'En aprobación'
                            ? 'text-emerald-700'
                            : r.status === 'Reprobado' || r.status === 'Reprobado (RI)' || r.status === 'Bajo mínimo'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {r.status}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: BAJO EL PROMEDIO ==================== */}
      {activeTab === 'belowAvg' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-600">Comparar contra:</span>
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100">
                {(
                  [
                    { id: 'alcance', label: 'Promedio del alcance' },
                    { id: 'grado', label: 'Promedio de su grado' },
                    { id: 'titulo', label: 'Promedio de su título' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAvgBase(opt.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      avgBase === opt.id
                        ? 'bg-white text-[#0F2942] shadow-sm'
                        : 'text-slate-600 hover:text-[#0F2942]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-slate-600">
              Promedio general del alcance: <strong className="font-mono text-[#0F2942]">{fmtNum(scopeAverage)}</strong>
              <span aria-hidden="true"> · </span>
              Bajo el promedio: <strong className="font-mono text-amber-700">{belowAvgRows.length}</strong>
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Estudiante</th>
                  <th className="px-4 py-3">Grado · Título</th>
                  <th className="px-4 py-3 text-right">Promedio Est.</th>
                  <th className="px-4 py-3 text-right">Promedio Base</th>
                  <th className="px-4 py-3 text-right">Diferencia</th>
                  <th className="px-4 py-3">Asignaturas por debajo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {belowAvgRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      Ningún estudiante está por debajo del promedio seleccionado.
                    </td>
                  </tr>
                ) : (
                  belowAvgRows.map(({ cs, score, reference, diff, lowSubjects }) => (
                    <tr key={cs.student.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-[#0F2942]">{cs.student.fullName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{cs.student.code}</p>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {cs.gradeName} · {cs.sectionName}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-amber-700">
                        {score.toFixed(1)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {reference.toFixed(1)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-red-700">
                        {diff.toFixed(1)}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {lowSubjects.length > 0 ? lowSubjects.join(' · ') : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: ACADÉMICAS < 70 ==================== */}
      {activeTab === 'acadUnder' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-3">
              <label className="text-xs font-medium text-slate-600">Filtrar asignatura:</label>
              <select
                value={acadSubjectFilter}
                onChange={(e) => setAcadSubjectFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-[#0F2942] focus:border-[#0F766E] focus:bg-white focus:outline-none"
              >
                <option value="">Todas las académicas ({academicSubjectOptions.length})</option>
                {academicSubjectOptions.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-xs text-slate-600">
              Casos &lt; {passingThreshold}: <strong className="font-mono text-red-700">{acadUnderRows.length}</strong>
              <span aria-hidden="true"> · </span>
              Estudiantes: <strong className="font-mono text-[#0F2942]">{acadUnderStats.uniqueStudents}</strong>
              {acadUnderStats.topSubj && (
                <>
                  <span aria-hidden="true"> · </span>
                  Mayor incidencia: <strong className="text-[#0F2942]">{acadUnderStats.topSubj[0]}</strong>
                </>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Estudiante</th>
                  <th className="px-4 py-3">Título / Sección</th>
                  <th className="px-4 py-3">Asignatura</th>
                  <th className="px-2 py-3 text-center">PC1</th>
                  <th className="px-2 py-3 text-center">PC2</th>
                  <th className="px-2 py-3 text-center">PC3</th>
                  <th className="px-2 py-3 text-center">PC4</th>
                  <th className="px-3 py-3 text-center">C.F.</th>
                  <th className="px-3 py-3 text-center">Brecha</th>
                  <th className="px-4 py-3 text-center">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {acadUnderRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-10 text-center text-slate-500">
                      No hay materias académicas con calificación final por debajo de {passingThreshold}.
                    </td>
                  </tr>
                ) : (
                  acadUnderRows.map(({ id, cs, row, gap }) => (
                    <tr key={id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-[#0F2942]">{cs.student.fullName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{cs.student.code}</p>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{cs.sectionName}</td>
                      <td className="px-4 py-2.5 font-medium text-[#0F2942]">{row.subject.name}</td>
                      {[0, 1, 2, 3].map((i) => (
                        <td key={i} className="px-2 py-2.5 text-center font-mono tabular-nums text-slate-700">
                          {row.competencies[i]?.avg ? row.competencies[i].avg : '—'}
                        </td>
                      ))}
                      <td className="px-3 py-2.5 text-center font-mono tabular-nums font-bold text-red-700 bg-red-50/60">
                        {row.cf}
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono tabular-nums text-red-700">
                        {gap.toFixed(1)}
                      </td>
                      <td className="px-4 py-2.5 text-center font-semibold text-amber-700 whitespace-nowrap">
                        {row.status}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 5: TÉCNICAS RA < 70% ==================== */}
      {activeTab === 'techUnder' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600">Módulo:</label>
                <select
                  value={techModuleFilter}
                  onChange={(e) => setTechModuleFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-[#0F2942] focus:border-[#0F766E] focus:bg-white focus:outline-none max-w-xs"
                >
                  <option value="">Todos los módulos ({techModuleOptions.length})</option>
                  {techModuleOptions.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeUnevaluatedRa}
                  onChange={(e) => setIncludeUnevaluatedRa(e.target.checked)}
                  className="rounded border-slate-300 text-[#0F766E] focus:ring-[#0F766E]"
                />
                Incluir RA no evaluados (0 pts)
              </label>
            </div>
            <div className="text-xs text-slate-600">
              RA &lt; 70%: <strong className="font-mono text-amber-700">{techUnderRows.length}</strong>
              <span aria-hidden="true"> · </span>
              Estudiantes: <strong className="font-mono text-[#0F2942]">{techUnderStats.uniqueStudents}</strong>
              {techUnderStats.topMod && (
                <>
                  <span aria-hidden="true"> · </span>
                  Módulo crítico: <strong className="text-[#0F2942]">{techUnderStats.topMod[0]}</strong>
                </>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Estudiante</th>
                  <th className="px-4 py-3">Título / Sección</th>
                  <th className="px-4 py-3">Módulo Técnico (MF)</th>
                  <th className="px-4 py-3">Resultado de Aprendizaje (RA)</th>
                  <th className="px-3 py-3 text-center">1ª / 2ª / 3ª</th>
                  <th className="px-3 py-3 text-right">Puntos</th>
                  <th className="px-3 py-3 text-right">% Logro</th>
                  <th className="px-3 py-3 text-right">Falta al 70%</th>
                  <th className="px-4 py-3 text-center">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {techUnderRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                      No hay resultados de aprendizaje técnicos por debajo del 70% en esta selección.
                    </td>
                  </tr>
                ) : (
                  techUnderRows.map(({ id, cs, mod, ra, pct, ptsGapTo70 }) => (
                    <tr key={id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-[#0F2942]">{cs.student.fullName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{cs.student.code}</p>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{cs.sectionName}</td>
                      <td className="px-4 py-2.5">
                        <p className="font-mono font-bold text-[#0F2942]">{mod.subject.code || mod.subject.id}</p>
                        <p className="text-[11px] text-slate-500 max-w-[190px] truncate">{mod.subject.name}</p>
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-slate-800">{ra.code}</p>
                        {ra.description && (
                          <p className="text-[11px] text-slate-500 max-w-[210px] truncate">{ra.description}</p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {ra.op1 ?? '—'} / {ra.op2 ?? '—'} / {ra.op3 ?? '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {ra.valorObtenido} / {ra.maxScore}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-red-700 bg-red-50/60">
                        {pct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-800">
                        {ptsGapTo70.toFixed(1)} pts
                      </td>
                      <td className="px-4 py-2.5 text-center font-semibold text-amber-700 whitespace-nowrap">
                        {ra.estadoRae}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
