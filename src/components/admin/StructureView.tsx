import React, { useMemo, useState } from 'react';
import { deleteDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  GraduationCap,
  Grid3X3,
  Layers,
  Library,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import {
  SchoolSubcollection,
  createSafeId,
  db,
  handleFirestoreError,
  OperationType,
  schoolDocRef,
  schoolPath,
} from '../../lib/firebase';
import {
  seedAllOfficialCurriculums,
  seedCurriculumByCode,
} from '../../lib/seedData';
import {
  OFFICIAL_CURRICULUMS,
  OfficialCurriculumDef,
  buildEqualCompetencies,
  getCatalogSummary,
  getCurriculumStats,
} from '../../lib/curriculumCatalog';
import {
  PROFESSIONAL_FAMILIES,
  formatTitleDisplayName,
  resolveSubjectsForSection,
  resolveTitleMeta,
} from '../../lib/curriculum';
import {
  CompetencyConfig,
  DEFAULT_COMPETENCIES,
  DEFAULT_TECHNICAL_RAS,
  FIELD_LIMITS,
  Grade,
  Level,
  Section,
  ShiftType,
  StaffMember,
  Student,
  Subject,
  SubjectKind,
  isTechnicalSubject,
} from '../../types';

interface StructureViewProps {
  schoolId: string;
  uid: string;
  isAdmin: boolean;
  levels: Level[];
  grades: Grade[];
  sections: Section[];
  subjects: Subject[];
  staff: StaffMember[];
  students: Student[];
  onNotify: (msg: string) => void;
}

type SubTab = 'titulos' | 'levels' | 'grades' | 'sections' | 'subjects';
type PlanFilter = 'all' | 'vigente' | 'legacy';

interface CustomModuleDraft {
  key: string;
  name: string;
  code: string;
  raCount: number;
}

interface GradeMallaDraft {
  acadIds: string[];
  existingModIds: string[];
  newModules: CustomModuleDraft[];
}

function splitEvenWeights(count: number): number[] {
  const safe = Math.max(1, Math.min(16, count));
  const base = Math.floor(100 / safe);
  const rem = 100 - base * safe;
  return Array.from({ length: safe }, (_, i) => base + (i < rem ? 1 : 0));
}

function gradeBadgeTone(gradeLabel: string): string {
  if (gradeLabel.includes('4to')) return 'bg-blue-50 text-blue-800 border-blue-200';
  if (gradeLabel.includes('5to')) return 'bg-purple-50 text-purple-800 border-purple-200';
  return 'bg-amber-50 text-amber-900 border-amber-200';
}

function shortGradePrefix(gradeName: string): string {
  const first = gradeName.trim().split(/\s+/)[0] || gradeName.trim();
  return first;
}

function stripGradePrefix(sectionName: string, gradeName: string): string {
  const shortG = shortGradePrefix(gradeName);
  const escaped = shortG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return sectionName
    .replace(new RegExp(`^${escaped}(\\s+Grado)?(\\s+[A-H])?\\s*[·\\-–]\\s*`, 'i'), '')
    .trim();
}

export const StructureView: React.FC<StructureViewProps> = ({
  schoolId,
  uid,
  isAdmin,
  levels,
  grades,
  sections,
  subjects,
  staff,
  students,
  onNotify,
}) => {
  const [tab, setTab] = useState<SubTab>('titulos');
  const [saving, setSaving] = useState(false);

  // Official Catalog modal state
  const [showCatalog, setShowCatalog] = useState(false);
  const [importingCode, setImportingCode] = useState<string | null>(null);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogPlanFilter, setCatalogPlanFilter] = useState<PlanFilter>('all');

  // Títulos y Malla state
  const [titleSearch, setTitleSearch] = useState('');
  const [familyFilter, setFamilyFilter] = useState('');
  const [planFilter, setPlanFilter] = useState<PlanFilter>('all');
  const [expandedTitleCodes, setExpandedTitleCodes] = useState<Record<string, boolean>>({});
  const [showNewTitle, setShowNewTitle] = useState(false);
  const [newTitleName, setNewTitleName] = useState('');
  const [newTitleCode, setNewTitleCode] = useState('');
  const [newTitleFamilia, setNewTitleFamilia] = useState<string>(PROFESSIONAL_FAMILIES[0]);
  const [newTitleDesc, setNewTitleDesc] = useState('');
  const [newTitleGradeIds, setNewTitleGradeIds] = useState<string[]>([]);
  const [activeNewGradeId, setActiveNewGradeId] = useState('');
  const [newTitleGradeDrafts, setNewTitleGradeDrafts] = useState<Record<string, GradeMallaDraft>>({});
  const [newModCodeInput, setNewModCodeInput] = useState('');
  const [newModNameInput, setNewModNameInput] = useState('');
  const [newModRaInput, setNewModRaInput] = useState('5');
  const [newTitleRoom, setNewTitleRoom] = useState('');
  const [newTitleShift, setNewTitleShift] = useState<ShiftType>('Extendida');
  const [newTitleTeacherId, setNewTitleTeacherId] = useState('');
  const [configSection, setConfigSection] = useState<Section | null>(null);

  // Edit title curriculum draft inside config modal
  const [cfgName, setCfgName] = useState('');
  const [cfgCode, setCfgCode] = useState('');
  const [cfgFamilia, setCfgFamilia] = useState<string>(PROFESSIONAL_FAMILIES[0]);
  const [cfgDesc, setCfgDesc] = useState('');
  const [cfgShift, setCfgShift] = useState<ShiftType>('Extendida');
  const [cfgRoom, setCfgRoom] = useState('');
  const [cfgTeacherId, setCfgTeacherId] = useState('');
  const [cfgAcadIds, setCfgAcadIds] = useState<string[]>([]);
  const [cfgModIds, setCfgModIds] = useState<string[]>([]);
  const [quickAcadName, setQuickAcadName] = useState('');
  const [quickAcadCode, setQuickAcadCode] = useState('');
  const [quickModName, setQuickModName] = useState('');
  const [quickModCode, setQuickModCode] = useState('');
  const [quickModRaCount, setQuickModRaCount] = useState('5');
  const [savingQuick, setSavingQuick] = useState(false);

  // Level form
  const [lvlName, setLvlName] = useState('');
  const [lvlOrder, setLvlOrder] = useState('1');
  const [lvlDesc, setLvlDesc] = useState('');

  // Grade form
  const [grdLevelId, setGrdLevelId] = useState('');
  const [grdName, setGrdName] = useState('');
  const [grdOrder, setGrdOrder] = useState('1');

  // Section form
  const [secGradeId, setSecGradeId] = useState('');
  const [secName, setSecName] = useState('');
  const [secShift, setSecShift] = useState<ShiftType>('Matutina');
  const [secRoom, setSecRoom] = useState('');
  const [secCapacity, setSecCapacity] = useState('30');
  const [secTeacherId, setSecTeacherId] = useState('');

  // Subject / technical module form
  const [subGradeId, setSubGradeId] = useState('');
  const [subName, setSubName] = useState('');
  const [subCode, setSubCode] = useState('');
  const [subKind, setSubKind] = useState<SubjectKind>('academica');
  const [subComps, setSubComps] = useState<CompetencyConfig[]>(DEFAULT_COMPETENCIES);
  const [editingSubId, setEditingSubId] = useState<string | null>(null);

  const levelMap = Object.fromEntries(levels.map((l) => [l.id, l]));
  const gradeMap = Object.fromEntries(grades.map((g) => [g.id, g]));

  const catalogSummary = useMemo(() => getCatalogSummary(), []);
  const catalogByCode = useMemo(
    () => new Map<string, OfficialCurriculumDef>(OFFICIAL_CURRICULUMS.map((c) => [c.code, c])),
    []
  );
  const sortedGrades = useMemo(
    () => [...grades].sort((a, b) => a.order - b.order),
    [grades]
  );

  const titleCards = useMemo(() => {
    const q = titleSearch.trim().toLowerCase();
    return sections
      .map((sec) => {
        const gradeObj = gradeMap[sec.gradeId];
        const gradeName = gradeObj?.name || '—';
        const gradeOrder = gradeObj?.order ?? 999;
        const meta = resolveTitleMeta(sec, gradeName);
        const resolved = resolveSubjectsForSection(sec, sec.gradeId, subjects);
        const enrolledCount = students.filter((st) => st.sectionId === sec.id && st.status === 'Activo').length;
        const catalogDef = catalogByCode.get(meta.code);
        const isLegacy = Boolean(catalogDef?.isLegacy);

        return {
          section: sec,
          gradeName,
          gradeOrder,
          meta,
          isLegacy,
          planLabel: catalogDef?.planLabel || 'Personalizado',
          acadSubjects: resolved.academic,
          techModules: resolved.technical,
          totalRaes: resolved.totalRaes,
          enrolledCount,
        };
      })
      .filter((card) => {
        if (familyFilter && card.meta.familia !== familyFilter) return false;
        if (planFilter === 'vigente' && card.isLegacy) return false;
        if (planFilter === 'legacy' && !card.isLegacy) return false;
        if (!q) return true;
        return (
          card.section.name.toLowerCase().includes(q) ||
          card.meta.code.toLowerCase().includes(q) ||
          card.meta.familia.toLowerCase().includes(q) ||
          card.gradeName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.gradeOrder - b.gradeOrder || a.section.name.localeCompare(b.section.name));
  }, [sections, gradeMap, subjects, students, titleSearch, familyFilter, planFilter, catalogByCode]);

  const titleGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        code: string;
        title: string;
        familia: string;
        isLegacy: boolean;
        planLabel: string;
        cards: typeof titleCards;
        enrolledCount: number;
        uniqueModuleIds: Set<string>;
        totalRaes: number;
      }
    >();

    titleCards.forEach((card) => {
      const code = card.meta.code || card.section.id;
      const catalogDef = catalogByCode.get(code);
      const groupKey = catalogDef ? catalogDef.code : code;
      const existing = map.get(groupKey);
      if (existing) {
        existing.cards.push(card);
        existing.enrolledCount += card.enrolledCount;
        card.techModules.forEach((m) => {
          if (!existing.uniqueModuleIds.has(m.id)) {
            existing.uniqueModuleIds.add(m.id);
            existing.totalRaes += m.competencies.length;
          }
        });
      } else {
        const uniqueModuleIds = new Set<string>();
        let totalRaes = 0;
        card.techModules.forEach((m) => {
          uniqueModuleIds.add(m.id);
          totalRaes += m.competencies.length;
        });
        map.set(groupKey, {
          key: groupKey,
          code,
          title: catalogDef?.shortName || stripGradePrefix(card.section.name, card.gradeName) || card.section.name,
          familia: card.meta.familia,
          isLegacy: card.isLegacy,
          planLabel: catalogDef?.planLabel || 'Personalizado',
          cards: [card],
          enrolledCount: card.enrolledCount,
          uniqueModuleIds,
          totalRaes,
        });
      }
    });

    return Array.from(map.values())
      .map((g) => ({
        ...g,
        cards: [...g.cards].sort((a, b) => a.gradeOrder - b.gradeOrder),
        uniqueModulesCount: g.uniqueModuleIds.size,
      }))
      .sort((a, b) => {
        if (a.isLegacy !== b.isLegacy) return a.isLegacy ? 1 : -1;
        return a.code.localeCompare(b.code);
      });
  }, [titleCards, catalogByCode]);

  const availableFamilies = useMemo(() => {
    const set = new Set<string>();
    sections.forEach((sec) => {
      const gName = gradeMap[sec.gradeId]?.name || '';
      set.add(resolveTitleMeta(sec, gName).familia);
    });
    return Array.from(set).sort();
  }, [sections, gradeMap]);

  const curriculumLoadedMap = useMemo(() => {
    const secMap = new Map<string, Section>(sections.map((s) => [s.id, s]));
    const subIds = new Set(subjects.map((s) => s.id));
    const statusMap = new Map<string, { loaded: boolean; partial: boolean; secsLoaded: number; modsLoaded: number }>();

    OFFICIAL_CURRICULUMS.forEach((def) => {
      const secsLoaded = def.grades.filter((g) => {
        const existing = secMap.get(g.sectionId);
        return (
          existing &&
          Array.isArray(existing.academicSubjectIds) &&
          existing.academicSubjectIds.length > 0 &&
          Array.isArray(existing.moduleIds) &&
          existing.moduleIds.length > 0
        );
      }).length;
      const modsLoaded = def.modules.filter((m) => subIds.has(m.id)).length;
      const acadIds = new Set<string>();
      def.grades.forEach((g) => g.academicIds.forEach((id) => acadIds.add(id)));
      const acadLoaded = Array.from(acadIds).filter((id) => subIds.has(id)).length;
      const loaded =
        secsLoaded === def.grades.length &&
        modsLoaded === def.modules.length &&
        acadLoaded === acadIds.size;
      const partial = !loaded && (secsLoaded > 0 || modsLoaded > 0);
      statusMap.set(def.code, { loaded, partial, secsLoaded, modsLoaded });
    });

    return statusMap;
  }, [sections, subjects]);

  const loadedCatalogCount = useMemo(() => {
    let count = 0;
    curriculumLoadedMap.forEach((st) => {
      if (st.loaded) count += 1;
    });
    return count;
  }, [curriculumLoadedMap]);

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return OFFICIAL_CURRICULUMS.filter((def) => {
      if (catalogPlanFilter === 'vigente' && def.isLegacy) return false;
      if (catalogPlanFilter === 'legacy' && !def.isLegacy) return false;
      if (!q) return true;
      return (
        def.code.toLowerCase().includes(q) ||
        def.shortName.toLowerCase().includes(q) ||
        def.title.toLowerCase().includes(q) ||
        def.familia.toLowerCase().includes(q)
      );
    });
  }, [catalogSearch, catalogPlanFilter]);

  const makeDefaultDraftForGrade = (gradeId: string): GradeMallaDraft => ({
    acadIds: subjects
      .filter((s) => s.gradeId === gradeId && !isTechnicalSubject(s))
      .map((s) => s.id),
    existingModIds: [],
    newModules: [],
  });

  const openNewTitleModal = () => {
    const secondaryDefaults = sortedGrades.filter(
      (g) => /4to|5to|6to/i.test(g.name)
    );
    const initialGrades =
      secondaryDefaults.length > 0
        ? secondaryDefaults.map((g) => g.id)
        : sortedGrades[0]
          ? [sortedGrades[0].id]
          : [];
    const drafts: Record<string, GradeMallaDraft> = {};
    initialGrades.forEach((gid) => {
      drafts[gid] = makeDefaultDraftForGrade(gid);
    });
    setNewTitleGradeIds(initialGrades);
    setActiveNewGradeId(initialGrades[0] || '');
    setNewTitleGradeDrafts(drafts);
    setNewModCodeInput('');
    setNewModNameInput('');
    setNewModRaInput('5');
    setNewTitleName('');
    setNewTitleCode('');
    setNewTitleFamilia(PROFESSIONAL_FAMILIES[0]);
    setNewTitleDesc('');
    setNewTitleRoom('');
    setNewTitleShift('Extendida');
    setNewTitleTeacherId('');
    setShowNewTitle(true);
  };

  const toggleNewTitleGrade = (gradeId: string) => {
    if (newTitleGradeIds.includes(gradeId)) {
      const next = newTitleGradeIds.filter((id) => id !== gradeId);
      setNewTitleGradeIds(next);
      if (activeNewGradeId === gradeId) {
        setActiveNewGradeId(next[0] || '');
      }
      return;
    }
    const next = sortedGrades
      .map((g) => g.id)
      .filter((id) => id === gradeId || newTitleGradeIds.includes(id));
    setNewTitleGradeIds(next);
    if (!newTitleGradeDrafts[gradeId]) {
      setNewTitleGradeDrafts((prev) => ({
        ...prev,
        [gradeId]: makeDefaultDraftForGrade(gradeId),
      }));
    }
    setActiveNewGradeId(gradeId);
  };

  const updateGradeDraft = (gradeId: string, updater: (draft: GradeMallaDraft) => GradeMallaDraft) => {
    setNewTitleGradeDrafts((prev) => {
      const base = prev[gradeId] || makeDefaultDraftForGrade(gradeId);
      return { ...prev, [gradeId]: updater(base) };
    });
  };

  const addDraftModuleForActiveGrade = () => {
    const gid = activeNewGradeId;
    const modName = newModNameInput.trim();
    if (!gid || modName.length < 2) return;
    const raCount = Math.max(1, Math.min(16, Number(newModRaInput) || 4));
    const modCode = newModCodeInput.trim().slice(0, 24);
    const key = `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    updateGradeDraft(gid, (draft) => ({
      ...draft,
      newModules: [...draft.newModules, { key, name: modName.slice(0, 100), code: modCode, raCount }],
    }));
    setNewModCodeInput('');
    setNewModNameInput('');
    setNewModRaInput('5');
  };

  const openConfigModal = (sec: Section) => {
    const gradeName = gradeMap[sec.gradeId]?.name || '';
    const meta = resolveTitleMeta(sec, gradeName);
    const resolved = resolveSubjectsForSection(sec, sec.gradeId, subjects);
    setCfgName(formatTitleDisplayName(sec.name));
    setCfgCode(meta.code);
    setCfgFamilia(meta.familia);
    setCfgDesc(meta.descripcion);
    setCfgShift(sec.shift);
    setCfgRoom(sec.room);
    setCfgTeacherId(sec.teacherStaffId || '');
    setCfgAcadIds(resolved.academic.map((s) => s.id));
    setCfgModIds(resolved.technical.map((m) => m.id));
    setQuickAcadName('');
    setQuickAcadCode('');
    setQuickModName('');
    setQuickModCode('');
    setQuickModRaCount('5');
    setConfigSection(sec);
  };

  const handleImportSingleCurriculum = async (def: OfficialCurriculumDef) => {
    if (!isAdmin || importingCode) return;
    setImportingCode(def.code);
    try {
      const res = await seedCurriculumByCode(schoolId, uid, def.code);
      if (
        res.sectionsAdded === 0 &&
        res.academicAdded === 0 &&
        res.techModulesAdded === 0 &&
        res.techModulesUpdated === 0 &&
        res.sectionsUpdated === 0
      ) {
        onNotify(`La malla ${def.code} (${def.shortName}) ya estaba completa en este centro.`);
      } else {
        const updatedSuffix = res.techModulesUpdated > 0 ? ` (${res.techModulesUpdated} act. con RA faltantes)` : '';
        onNotify(
          `Malla ${def.code} sincronizada: ${res.sectionsAdded} secciones nuevas (${res.sectionsUpdated} act.), ${res.academicAdded} asignaturas y ${res.techModulesAdded} módulos técnicos nuevos${updatedSuffix} (${res.totalRaes} RA).`
        );
      }
      setExpandedTitleCodes((prev) => ({ ...prev, [def.code]: true }));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'sections'));
    } finally {
      setImportingCode(null);
    }
  };

  const handleImportAllCurriculums = async () => {
    if (!isAdmin || importingCode) return;
    setImportingCode('ALL');
    try {
      const res = await seedAllOfficialCurriculums(schoolId, uid);
      if (
        res.sectionsAdded === 0 &&
        res.academicAdded === 0 &&
        res.techModulesAdded === 0 &&
        res.techModulesUpdated === 0 &&
        res.sectionsUpdated === 0
      ) {
        onNotify(`Los ${res.titlesProcessed} títulos oficiales ya están completamente cargados en este centro.`);
      } else {
        const updatedSuffix = res.techModulesUpdated > 0 ? ` (${res.techModulesUpdated} act. con RA faltantes)` : '';
        onNotify(
          `Catálogo oficial importado (${res.titlesProcessed} títulos): ${res.sectionsAdded} secciones nuevas (${res.sectionsUpdated} act.), ${res.academicAdded} asignaturas y ${res.techModulesAdded} módulos únicos nuevos${updatedSuffix} (${res.totalRaes} RA).`
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'sections'));
    } finally {
      setImportingCode(null);
    }
  };

  const createTitleSection = async (e: React.FormEvent) => {
    e.preventDefault();
    const baseName = newTitleName.trim();
    const selectedGrades = newTitleGradeIds
      .map((gid) => gradeMap[gid])
      .filter((g): g is Grade => Boolean(g))
      .sort((a, b) => a.order - b.order);

    if (selectedGrades.length === 0 || baseName.length < 2) {
      onNotify('Selecciona al menos un grado y escribe el nombre del título.');
      return;
    }

    const teacher = staff.find((st) => st.id === newTitleTeacherId);
    const titleCode = newTitleCode.trim().slice(0, 32);
    const familia = newTitleFamilia.trim().slice(0, 80);
    const description = newTitleDesc.trim().slice(0, 240);
    const room = newTitleRoom.trim().slice(0, 40);
    const now = serverTimestamp();

    const ops: { path: SchoolSubcollection; id: string; data: Record<string, unknown> }[] = [];
    let createdModulesCount = 0;

    selectedGrades.forEach((gradeObj, gIdx) => {
      const draft = newTitleGradeDrafts[gradeObj.id] || makeDefaultDraftForGrade(gradeObj.id);
      const createdModIds: string[] = [];

      draft.newModules.forEach((m, mIdx) => {
        const modId = createSafeId(`MF${gIdx}${mIdx}`);
        const comps = buildEqualCompetencies(
          Array.from({ length: Math.max(1, Math.min(16, m.raCount)) }, (_, i) => ({
            id: `RA${i + 1}`,
            name: `RA${i + 1} · Resultado de aprendizaje ${i + 1}`,
          }))
        );
        ops.push({
          path: 'subjects',
          id: modId,
          data: {
            gradeId: gradeObj.id,
            name: m.name.trim().slice(0, 100),
            code: (m.code.trim() || `MF-${mIdx + 1}`).slice(0, 24),
            kind: 'tecnica',
            competencies: comps,
            ownerId: uid,
            createdAt: now,
            updatedAt: now,
          },
        });
        createdModIds.push(modId);
        createdModulesCount += 1;
      });

      const secId = createSafeId(`SEC${gIdx}`);
      const shortG = shortGradePrefix(gradeObj.name);
      const sectionName =
        selectedGrades.length > 1 && !baseName.toLowerCase().startsWith(shortG.toLowerCase())
          ? formatTitleDisplayName(`${shortG} · ${baseName}`).slice(0, 80)
          : formatTitleDisplayName(baseName).slice(0, 80);

      ops.push({
        path: 'sections',
        id: secId,
        data: {
          levelId: gradeObj.levelId,
          gradeId: gradeObj.id,
          name: sectionName,
          shift: newTitleShift,
          room,
          capacity: 35,
          teacherStaffId: teacher?.id || '',
          teacherName: teacher?.fullName || '',
          titleCode,
          familia,
          description,
          academicSubjectIds: draft.acadIds.slice(0, 40),
          moduleIds: Array.from(new Set([...draft.existingModIds, ...createdModIds])).slice(0, 40),
          ownerId: uid,
          createdAt: now,
          updatedAt: now,
        },
      });
    });

    setSaving(true);
    try {
      for (let i = 0; i < ops.length; i += 400) {
        const chunk = ops.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((op) => {
          batch.set(schoolDocRef(schoolId, op.path, op.id), op.data);
        });
        await batch.commit();
      }
      setShowNewTitle(false);
      if (titleCode) {
        setExpandedTitleCodes((prev) => ({ ...prev, [titleCode]: true }));
      }
      onNotify(
        `Título creado en ${selectedGrades.length} grado(s) con ${createdModulesCount} módulo(s) técnico(s) nuevo(s).`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'sections'));
    } finally {
      setSaving(false);
    }
  };

  const saveConfigCurriculum = async () => {
    if (!configSection || !cfgName.trim()) return;
    const teacher = staff.find((st) => st.id === cfgTeacherId);
    setSaving(true);
    try {
      await updateDoc(schoolDocRef(schoolId, 'sections', configSection.id), {
        name: formatTitleDisplayName(cfgName).slice(0, 80),
        shift: cfgShift,
        room: cfgRoom.trim().slice(0, 40),
        teacherStaffId: teacher?.id || '',
        teacherName: teacher?.fullName || '',
        titleCode: cfgCode.trim().slice(0, 32),
        familia: cfgFamilia.trim().slice(0, 80),
        description: cfgDesc.trim().slice(0, 240),
        academicSubjectIds: cfgAcadIds.slice(0, 40),
        moduleIds: cfgModIds.slice(0, 40),
        updatedAt: serverTimestamp(),
      });
      setConfigSection(null);
      onNotify('Malla curricular del título actualizada. Se aplicará automáticamente a sus estudiantes.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, schoolPath(schoolId, 'sections', configSection.id));
    } finally {
      setSaving(false);
    }
  };

  const handleQuickAddAcademic = async () => {
    if (!configSection || quickAcadName.trim().length < 2) return;
    setSavingQuick(true);
    const id = createSafeId('ASIG');
    try {
      await setDoc(schoolDocRef(schoolId, 'subjects', id), {
        gradeId: configSection.gradeId,
        name: quickAcadName.trim().slice(0, 100),
        code: quickAcadCode.trim().slice(0, 24),
        kind: 'academica',
        competencies: DEFAULT_COMPETENCIES,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const nextAcad = Array.from(new Set([...cfgAcadIds, id])).slice(0, 40);
      setCfgAcadIds(nextAcad);
      await updateDoc(schoolDocRef(schoolId, 'sections', configSection.id), {
        academicSubjectIds: nextAcad,
        updatedAt: serverTimestamp(),
      });
      setQuickAcadName('');
      setQuickAcadCode('');
      onNotify('Asignatura creada y asignada automáticamente a este título.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, schoolPath(schoolId, 'subjects', id));
    } finally {
      setSavingQuick(false);
    }
  };

  const handleQuickAddModule = async () => {
    if (!configSection || quickModName.trim().length < 2) return;
    const raCount = Math.max(1, Math.min(16, Number(quickModRaCount) || 4));
    const weights = splitEvenWeights(raCount);
    const competencies: CompetencyConfig[] = weights.map((w, i) => ({
      id: `RA${i + 1}`,
      name: `RA${i + 1} · Resultado de aprendizaje ${i + 1}`,
      weight: w,
    }));
    setSavingQuick(true);
    const id = createSafeId('MF');
    try {
      await setDoc(schoolDocRef(schoolId, 'subjects', id), {
        gradeId: configSection.gradeId,
        name: quickModName.trim().slice(0, 100),
        code: (quickModCode.trim() || id).slice(0, 24),
        kind: 'tecnica',
        competencies,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const nextMods = Array.from(new Set([...cfgModIds, id])).slice(0, 40);
      setCfgModIds(nextMods);
      await updateDoc(schoolDocRef(schoolId, 'sections', configSection.id), {
        moduleIds: nextMods,
        updatedAt: serverTimestamp(),
      });
      setQuickModName('');
      setQuickModCode('');
      onNotify(`Módulo técnico creado (${raCount} RA) y asignado a este título.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, schoolPath(schoolId, 'subjects', id));
    } finally {
      setSavingQuick(false);
    }
  };

  const addLevel = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = lvlName.trim().slice(0, FIELD_LIMITS.nameShort);
    if (name.length < 2) return;
    setSaving(true);
    const id = createSafeId('lvl');
    try {
      await setDoc(schoolDocRef(schoolId, 'levels', id), {
        name,
        order: Math.max(0, Math.min(999, Number(lvlOrder) || levels.length + 1)),
        description: lvlDesc.trim().slice(0, FIELD_LIMITS.description),
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setLvlName('');
      setLvlDesc('');
      setLvlOrder(String(levels.length + 2));
      onNotify('Nivel educativo creado.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, schoolPath(schoolId, 'levels', id));
    } finally {
      setSaving(false);
    }
  };

  const addGrade = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetLvl = grdLevelId || levels[0]?.id;
    const name = grdName.trim().slice(0, FIELD_LIMITS.nameShort);
    if (!targetLvl || !name) return;
    setSaving(true);
    const id = createSafeId('grd');
    try {
      await setDoc(schoolDocRef(schoolId, 'grades', id), {
        levelId: targetLvl,
        name,
        order: Math.max(0, Math.min(999, Number(grdOrder) || grades.length + 1)),
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setGrdName('');
      setGrdOrder(String(grades.length + 2));
      onNotify('Grado académico creado.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, schoolPath(schoolId, 'grades', id));
    } finally {
      setSaving(false);
    }
  };

  const addSection = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetGrade = gradeMap[secGradeId || grades[0]?.id || ''];
    const name = formatTitleDisplayName(secName).slice(0, 80);
    if (!targetGrade || !name) return;
    const teacher = staff.find((s) => s.id === secTeacherId);
    setSaving(true);
    const id = createSafeId('sec');
    try {
      await setDoc(schoolDocRef(schoolId, 'sections', id), {
        levelId: targetGrade.levelId,
        gradeId: targetGrade.id,
        name,
        shift: secShift,
        room: secRoom.trim().slice(0, 40),
        capacity: Math.max(1, Math.min(500, Number(secCapacity) || 30)),
        teacherStaffId: teacher?.id || '',
        teacherName: teacher?.fullName || '',
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSecName('');
      setSecRoom('');
      onNotify('Sección creada correctamente.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, schoolPath(schoolId, 'sections', id));
    } finally {
      setSaving(false);
    }
  };

  const saveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetGradeId = subGradeId || grades[0]?.id;
    const name = subName.trim().slice(0, 100);
    if (!targetGradeId || name.length < 2) return;
    const cleanComps = subComps
      .filter((c) => c.name.trim().length > 0)
      .slice(0, 16)
      .map((c, idx) => ({
        id: (c.id || `C${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, ''),
        name: c.name.trim().slice(0, 96),
        weight: Math.max(0, Math.min(100, Number(c.weight) || 0)),
      }));
    if (cleanComps.length === 0) return;

    setSaving(true);
    try {
      if (editingSubId) {
        await updateDoc(schoolDocRef(schoolId, 'subjects', editingSubId), {
          gradeId: targetGradeId,
          name,
          code: subCode.trim().slice(0, 24),
          kind: subKind,
          competencies: cleanComps,
          updatedAt: serverTimestamp(),
        });
        onNotify(subKind === 'tecnica' ? 'Módulo técnico actualizado.' : 'Asignatura académica actualizada.');
      } else {
        const id = createSafeId(subKind === 'tecnica' ? 'MF' : 'sub');
        await setDoc(schoolDocRef(schoolId, 'subjects', id), {
          gradeId: targetGradeId,
          name,
          code: subCode.trim().slice(0, 24),
          kind: subKind,
          competencies: cleanComps,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        onNotify(subKind === 'tecnica' ? 'Módulo técnico creado.' : 'Asignatura académica creada.');
      }
      setEditingSubId(null);
      setSubName('');
      setSubCode('');
      setSubComps(subKind === 'tecnica' ? DEFAULT_TECHNICAL_RAS : DEFAULT_COMPETENCIES);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'subjects'));
    } finally {
      setSaving(false);
    }
  };

  const removeDoc = async (collectionName: SchoolSubcollection, id: string, label: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(schoolDocRef(schoolId, collectionName, id));
      onNotify(`${label} eliminado.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, schoolPath(schoolId, collectionName, id));
    }
  };

  const startEditSubject = (sub: Subject) => {
    const kind: SubjectKind = isTechnicalSubject(sub) ? 'tecnica' : 'academica';
    setEditingSubId(sub.id);
    setSubGradeId(sub.gradeId);
    setSubName(sub.name);
    setSubCode(sub.code);
    setSubKind(kind);
    setSubComps(
      sub.competencies.length
        ? sub.competencies
        : kind === 'tecnica'
          ? DEFAULT_TECHNICAL_RAS
          : DEFAULT_COMPETENCIES
    );
    setConfigSection(null);
    setTab('subjects');
  };

  const addCompetencyRow = () => {
    if (subComps.length >= 16) return;
    const nextIdx = subComps.length + 1;
    const prefix = subKind === 'tecnica' ? 'RA' : 'C';
    setSubComps([...subComps, { id: `${prefix}${nextIdx}`, name: '', weight: 0 }]);
  };

  const tabs: { id: SubTab; label: string; count: number; icon: React.ReactNode }[] = [
    { id: 'titulos', label: 'Títulos y Malla', count: sections.length, icon: <GraduationCap className="h-4 w-4" /> },
    { id: 'levels', label: 'Niveles', count: levels.length, icon: <Layers className="h-4 w-4" /> },
    { id: 'grades', label: 'Grados', count: grades.length, icon: <Grid3X3 className="h-4 w-4" /> },
    { id: 'sections', label: 'Secciones', count: sections.length, icon: <Grid3X3 className="h-4 w-4" /> },
    { id: 'subjects', label: 'Materias y módulos', count: subjects.length, icon: <BookOpen className="h-4 w-4" /> },
  ];

  const activeConfigCard = configSection
    ? titleCards.find((c) => c.section.id === configSection.id) || null
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0F2942]">
            {tab === 'titulos' ? 'Títulos Técnicos y Malla Curricular' : 'Estructura académica ilimitada'}
          </h2>
          <p className="text-sm text-slate-600">
            {tab === 'titulos'
              ? 'Especialidades técnico-profesionales organizadas por familia, materias académicas y módulos técnicos (MF).'
              : 'Administra niveles, grados, secciones y asignaturas con competencias o RAEs evaluables.'}
          </p>
        </div>

        {tab === 'titulos' && isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCatalog(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F2942] hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Library className="h-3.5 w-3.5 text-[#0F766E]" />
              Catálogo oficial ({OFFICIAL_CURRICULUMS.length})
              <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                loadedCatalogCount === OFFICIAL_CURRICULUMS.length
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}>
                {loadedCatalogCount}/{OFFICIAL_CURRICULUMS.length}
              </span>
            </button>
            <button
              type="button"
              onClick={openNewTitleModal}
              disabled={grades.length === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Crear nuevo título ETP
            </button>
          </div>
        )}
      </div>

      {/* Interactive segmented tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/70 w-fit">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === t.id
                ? 'bg-white text-[#0F2942] shadow-sm'
                : 'text-slate-600 hover:text-[#0F2942]'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
            <span className="font-mono tabular-nums text-slate-400">{t.count}</span>
          </button>
        ))}
      </div>

      {/* ==================== TÍTULOS Y MALLA VIEW ==================== */}
      {tab === 'titulos' && (
        <div className="space-y-5">
          {/* Search + Family + Plan Filter toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
              <div className="relative flex-1 sm:max-w-xs">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={titleSearch}
                  onChange={(e) => setTitleSearch(e.target.value)}
                  placeholder="Buscar por código, título o familia..."
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 pl-9 pr-3 py-2 text-xs focus:border-[#0F766E] focus:bg-white focus:outline-none"
                />
              </div>
              <select
                value={familyFilter}
                onChange={(e) => setFamilyFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0F2942] focus:border-[#0F766E] focus:bg-white focus:outline-none sm:max-w-[230px]"
              >
                <option value="">Todas las familias ({availableFamilies.length})</option>
                {availableFamilies.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              <select
                value={planFilter}
                onChange={(e) => setPlanFilter(e.target.value as PlanFilter)}
                className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0F2942] focus:border-[#0F766E] focus:bg-white focus:outline-none"
              >
                <option value="all">Todos los planes</option>
                <option value="vigente">Plan vigente / propios</option>
                <option value="legacy">Plan anterior (anexos)</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 shrink-0">
              <span>
                Títulos: <strong className="font-mono text-[#0F2942]">{titleGroups.length}</strong>
                {' · '}
                Grados/Secciones: <strong className="font-mono text-[#0F2942]">{titleCards.length}/{sections.length}</strong>
              </span>
              {titleGroups.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const allOpen = titleGroups.every((g) => expandedTitleCodes[g.key]);
                    const next: Record<string, boolean> = {};
                    titleGroups.forEach((g) => {
                      next[g.key] = !allOpen;
                    });
                    setExpandedTitleCodes(next);
                  }}
                  className="text-[11px] font-semibold text-[#0F766E] hover:underline cursor-pointer"
                >
                  {titleGroups.every((g) => expandedTitleCodes[g.key]) ? 'Contraer todo' : 'Expandir todo'}
                </button>
              )}
            </div>
          </div>

          {titleGroups.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-3 text-sm text-slate-500">
              <p>
                Aún no hay títulos o secciones que coincidan con el filtro.
              </p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowCatalog(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0D625B] cursor-pointer"
                >
                  <Library className="h-4 w-4" />
                  Abrir catálogo oficial ({OFFICIAL_CURRICULUMS.length} títulos)
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {titleGroups.map((group, gIdx) => {
                const hasFilter = Boolean(titleSearch.trim() || familyFilter || planFilter !== 'all');
                const isExpanded =
                  hasFilter ||
                  expandedTitleCodes[group.key] === true ||
                  (expandedTitleCodes[group.key] === undefined && (titleGroups.length <= 3 || gIdx === 0));

                return (
                  <div
                    key={group.key}
                    className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                  >
                    {/* Collapsible title group header */}
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTitleCodes((prev) => ({
                          ...prev,
                          [group.key]: !isExpanded,
                        }))
                      }
                      className="w-full px-5 py-3.5 bg-slate-50/90 hover:bg-slate-100/80 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left cursor-pointer transition-colors"
                    >
                      <div className="flex items-start sm:items-center gap-3 min-w-0">
                        <span className="mt-0.5 sm:mt-0 text-slate-500 shrink-0">
                          {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-[#0F2942] bg-amber-100/90 border border-amber-200 px-2 py-0.5 rounded">
                              {group.code}
                            </span>
                            <h3 className="font-display font-bold text-sm text-[#0F2942] truncate">
                              {group.title}
                            </h3>
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                                group.isLegacy
                                  ? 'bg-slate-100 text-slate-600 border-slate-200'
                                  : 'bg-teal-50 text-[#0F766E] border-teal-200'
                              }`}
                            >
                              {group.planLabel}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Familia: {group.familia}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pl-7 sm:pl-0 text-[11px] text-slate-600 shrink-0">
                        <span className="font-mono">
                          <strong className="text-[#0F2942]">{group.cards.length}</strong> grado{group.cards.length === 1 ? '' : 's'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          <strong className="text-indigo-800">{group.uniqueModulesCount}</strong> mód.
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          <strong className="text-[#0F766E]">{group.totalRaes}</strong> RA
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          <strong className="text-emerald-800">{group.enrolledCount}</strong> est.
                        </span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 bg-white">
                        {group.cards.map((card) => (
                          <div
                            key={card.section.id}
                            className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col"
                          >
                            {/* Dark institutional header */}
                            <div className="bg-[#0F2942] text-white p-4 space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-mono font-bold text-amber-300">
                                  {card.meta.code}
                                </span>
                                <span className="text-slate-200 font-semibold">
                                  {card.gradeName}
                                </span>
                              </div>
                              <h4 className="font-display font-bold text-sm leading-snug text-white">
                                {formatTitleDisplayName(card.section.name)}
                              </h4>
                              <p className="text-[11px] text-teal-200 truncate">
                                {card.section.room ? `Espacio: ${card.section.room} · ` : ''}
                                {card.section.shift}
                              </p>
                            </div>

                            {/* Body */}
                            <div className="p-4 space-y-3 flex-1 text-xs">
                              <p className="text-slate-600 leading-relaxed line-clamp-2">
                                {card.meta.descripcion}
                              </p>

                              {/* 3-metric summary strip */}
                              <div className="grid grid-cols-3 gap-2 text-center">
                                <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-2">
                                  <div className="font-mono tabular-nums text-sm font-bold text-blue-900">
                                    {card.acadSubjects.length}
                                  </div>
                                  <div className="text-[10px] font-medium text-blue-800">
                                    Académicas
                                  </div>
                                </div>
                                <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-2">
                                  <div className="font-mono tabular-nums text-sm font-bold text-indigo-900">
                                    {card.techModules.length}
                                  </div>
                                  <div className="text-[10px] font-medium text-indigo-800">
                                    Módulos
                                  </div>
                                </div>
                                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2">
                                  <div className="font-mono tabular-nums text-sm font-bold text-emerald-900">
                                    {card.enrolledCount}
                                  </div>
                                  <div className="text-[10px] font-medium text-emerald-800">
                                    Alumnos
                                  </div>
                                </div>
                              </div>

                              {/* Módulos ETP list */}
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                                  <span>Módulos técnicos y comunes</span>
                                  <span className="font-mono text-[#0F766E]">
                                    {card.techModules.reduce((acc, m) => acc + m.competencies.length, 0)} RA
                                  </span>
                                </div>
                                <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                                  {card.techModules.length === 0 ? (
                                    <p className="text-[11px] text-slate-400">Sin módulos asignados aún.</p>
                                  ) : (
                                    card.techModules.map((mod) => (
                                      <div
                                        key={mod.id}
                                        className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                                      >
                                        <div className="min-w-0 flex items-center gap-1.5">
                                          <span className={`px-1 py-0.5 rounded border text-[9px] font-bold shrink-0 ${gradeBadgeTone(card.gradeName)}`}>
                                            {shortGradePrefix(card.gradeName)}
                                          </span>
                                          <span className="font-mono font-bold text-indigo-700 shrink-0 text-[10px]">
                                            {mod.code || mod.id}
                                          </span>
                                          <span className="text-slate-800 font-medium truncate">
                                            {mod.name}
                                          </span>
                                        </div>
                                        <span className="font-mono text-[10px] text-slate-600 shrink-0">
                                          {mod.competencies.length} RA
                                        </span>
                                      </div>
                                    ))
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Footer */}
                            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
                              {isAdmin ? (
                                <button
                                  type="button"
                                  onClick={() => removeDoc('sections', card.section.id, 'Título / Sección')}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Eliminar
                                </button>
                              ) : (
                                <span className="text-xs text-slate-500 truncate">{card.section.teacherName || 'Sin docente'}</span>
                              )}
                              <button
                                type="button"
                                onClick={() => openConfigModal(card.section)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2942] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163A5A] cursor-pointer whitespace-nowrap"
                              >
                                <Settings2 className="h-3.5 w-3.5 text-amber-300" />
                                Configurar
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'levels' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={addLevel} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[#0F2942]">Agregar nivel</h3>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nombre del nivel</label>
              <input
                type="text"
                required
                value={lvlName}
                onChange={(e) => setLvlName(e.target.value)}
                placeholder="Ej. Inicial, Primaria, Secundaria"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Orden</label>
              <input
                type="number"
                min={0}
                max={999}
                value={lvlOrder}
                onChange={(e) => setLvlOrder(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Descripción</label>
              <input
                type="text"
                value={lvlDesc}
                onChange={(e) => setLvlDesc(e.target.value)}
                placeholder="Opcional"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#163A5A] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Guardar nivel
            </button>
          </form>

          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Orden</th>
                  <th className="px-4 py-3">Nivel</th>
                  <th className="px-4 py-3">Descripción</th>
                  <th className="px-4 py-3 text-right">Grados</th>
                  {isAdmin && <th className="px-4 py-3 text-right">Acción</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {levels.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Aún no hay niveles registrados. Crea el primero en el formulario.
                    </td>
                  </tr>
                ) : (
                  [...levels].sort((a, b) => a.order - b.order).map((lvl) => (
                    <tr key={lvl.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-500">{lvl.order}</td>
                      <td className="px-4 py-3 font-medium text-[#0F2942]">{lvl.name}</td>
                      <td className="px-4 py-3 text-slate-600">{lvl.description || '—'}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        {grades.filter((g) => g.levelId === lvl.id).length}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => removeDoc('levels', lvl.id, 'Nivel')}
                            aria-label={`Eliminar ${lvl.name}`}
                            className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'grades' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={addGrade} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[#0F2942]">Agregar grado</h3>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nivel educativo</label>
              <select
                value={grdLevelId || levels[0]?.id || ''}
                onChange={(e) => setGrdLevelId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F766E] focus:outline-none"
              >
                {levels.length === 0 && <option value="">Crea un nivel primero</option>}
                {levels.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nombre del grado</label>
              <input
                type="text"
                required
                value={grdName}
                onChange={(e) => setGrdName(e.target.value)}
                placeholder="Ej. 4to Grado, 5to Grado, 6to Grado"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Orden</label>
              <input
                type="number"
                min={0}
                max={999}
                value={grdOrder}
                onChange={(e) => setGrdOrder(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={saving || levels.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#163A5A] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Guardar grado
            </button>
          </form>

          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Grado</th>
                  <th className="px-4 py-3">Nivel</th>
                  <th className="px-4 py-3 text-right">Secciones</th>
                  <th className="px-4 py-3 text-right">Asignaturas</th>
                  {isAdmin && <th className="px-4 py-3 text-right">Acción</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {grades.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Sin grados registrados todavía.
                    </td>
                  </tr>
                ) : (
                  [...grades].sort((a, b) => a.order - b.order).map((g) => (
                    <tr key={g.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-medium text-[#0F2942]">{g.name}</td>
                      <td className="px-4 py-3 text-slate-600">{levelMap[g.levelId]?.name || '—'}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        {sections.filter((s) => s.gradeId === g.id).length}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        {subjects.filter((s) => s.gradeId === g.id).length}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => removeDoc('grades', g.id, 'Grado')}
                            className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'sections' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={addSection} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-3.5">
            <h3 className="text-sm font-semibold text-[#0F2942]">Agregar sección</h3>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Grado</label>
              <select
                value={secGradeId || grades[0]?.id || ''}
                onChange={(e) => setSecGradeId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F766E] focus:outline-none"
              >
                {grades.length === 0 && <option value="">Crea un grado primero</option>}
                {grades.map((g) => (
                  <option key={g.id} value={g.id}>
                    {levelMap[g.levelId]?.name ? `${levelMap[g.levelId].name} · ` : ''}{g.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Sección</label>
                <input
                  type="text"
                  required
                  value={secName}
                  onChange={(e) => setSecName(e.target.value)}
                  placeholder="Ej. 6to · Software"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Tanda / Turno</label>
                <select
                  value={secShift}
                  onChange={(e) => setSecShift(e.target.value as ShiftType)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F766E] focus:outline-none"
                >
                  <option value="Matutina">Matutina</option>
                  <option value="Vespertina">Vespertina</option>
                  <option value="Extendida">Extendida</option>
                  <option value="Nocturna">Nocturna</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Aula / Taller</label>
                <input
                  type="text"
                  value={secRoom}
                  onChange={(e) => setSecRoom(e.target.value)}
                  placeholder="Lab. Software"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Capacidad</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={secCapacity}
                  onChange={(e) => setSecCapacity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:border-[#0F766E] focus:outline-none"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Docente guía</label>
              <select
                value={secTeacherId}
                onChange={(e) => setSecTeacherId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F766E] focus:outline-none"
              >
                <option value="">Sin asignar</option>
                {staff.map((st) => (
                  <option key={st.id} value={st.id}>{st.fullName}</option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={saving || grades.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#163A5A] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Guardar sección
            </button>
          </form>

          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Sección</th>
                  <th className="px-4 py-3">Grado</th>
                  <th className="px-4 py-3">Turno / Aula</th>
                  <th className="px-4 py-3">Docente guía</th>
                  <th className="px-4 py-3 text-right">Cupo</th>
                  {isAdmin && <th className="px-4 py-3 text-right">Acción</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sections.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      Sin secciones registradas todavía.
                    </td>
                  </tr>
                ) : (
                  sections.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-medium text-[#0F2942]">{formatTitleDisplayName(s.name)}</td>
                      <td className="px-4 py-3 text-slate-600">{gradeMap[s.gradeId]?.name || '—'}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {s.shift}{s.room ? ` · ${s.room}` : ''}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{s.teacherName || 'Sin asignar'}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">{s.capacity}</td>
                      {isAdmin && (
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => removeDoc('sections', s.id, 'Sección')}
                            className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'subjects' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={saveSubject} className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F2942]">
                {editingSubId ? 'Editar asignatura / módulo' : 'Nueva asignatura o módulo técnico'}
              </h3>
              {editingSubId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingSubId(null);
                    setSubName('');
                    setSubCode('');
                    setSubComps(DEFAULT_COMPETENCIES);
                  }}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 w-full">
              <button
                type="button"
                onClick={() => {
                  setSubKind('academica');
                  if (!editingSubId) setSubComps(DEFAULT_COMPETENCIES);
                }}
                className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  subKind === 'academica' ? 'bg-white text-[#0F2942] shadow-sm' : 'text-slate-600'
                }`}
              >
                Académica
              </button>
              <button
                type="button"
                onClick={() => {
                  setSubKind('tecnica');
                  if (!editingSubId) setSubComps(DEFAULT_TECHNICAL_RAS);
                }}
                className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  subKind === 'tecnica' ? 'bg-white text-[#0F766E] shadow-sm' : 'text-slate-600'
                }`}
              >
                Módulo técnico
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Grado</label>
              <select
                value={subGradeId || grades[0]?.id || ''}
                onChange={(e) => setSubGradeId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F766E] focus:outline-none"
              >
                {grades.length === 0 && <option value="">Crea un grado primero</option>}
                {grades.map((g) => (
                  <option key={g.id} value={g.id}>
                    {levelMap[g.levelId]?.name ? `${levelMap[g.levelId].name} · ` : ''}{g.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {subKind === 'tecnica' ? 'Nombre del módulo técnico' : 'Asignatura académica'}
                </label>
                <input
                  type="text"
                  required
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder={subKind === 'tecnica' ? 'Ej. Desarrollo Web Frontend' : 'Ej. Matemática'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Código</label>
                <input
                  type="text"
                  value={subCode}
                  onChange={(e) => setSubCode(e.target.value)}
                  placeholder={subKind === 'tecnica' ? 'MF_049_3' : 'MAT-6'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-[#0F766E] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  {subKind === 'tecnica' ? 'Resultados de Aprendizaje — RAE (peso %)' : 'Competencias fundamentales (peso %)'}{' '}
                  <span className="font-mono text-[11px] font-normal text-slate-500">({subComps.length}/16)</span>
                </span>
                {subComps.length < 16 && (
                  <button
                    type="button"
                    onClick={addCompetencyRow}
                    className="text-xs font-medium text-[#0F766E] hover:underline cursor-pointer"
                  >
                    + Agregar
                  </button>
                )}
              </div>
              {subComps.map((c, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={c.name}
                    onChange={(e) => {
                      const next = [...subComps];
                      next[idx] = { ...next[idx], name: e.target.value };
                      setSubComps(next);
                    }}
                    placeholder={subKind === 'tecnica' ? `RA1.${idx + 1} · Descripción` : `Competencia ${idx + 1}`}
                    className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                  />
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={c.weight}
                    onChange={(e) => {
                      const next = [...subComps];
                      next[idx] = { ...next[idx], weight: Number(e.target.value) };
                      setSubComps(next);
                    }}
                    className="w-16 rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-right font-mono tabular-nums focus:border-[#0F766E] focus:outline-none"
                  />
                  {subComps.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSubComps(subComps.filter((_, i) => i !== idx))}
                      className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={saving || grades.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#163A5A] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              {editingSubId ? 'Actualizar' : subKind === 'tecnica' ? 'Guardar módulo técnico' : 'Guardar asignatura'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-5">
            {(['academica', 'tecnica'] as const).map((group) => {
              const items = subjects.filter((s) =>
                group === 'tecnica' ? isTechnicalSubject(s) : !isTechnicalSubject(s)
              );
              return (
                <div key={group} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className={`px-4 py-2.5 border-b border-slate-200 flex items-center justify-between text-xs font-bold ${group === 'tecnica' ? 'bg-indigo-50/70 text-indigo-950' : 'bg-blue-50/70 text-blue-950'}`}>
                    <span>
                      {group === 'tecnica' ? 'Módulos técnicos (MF / RAE)' : 'Asignaturas académicas'}
                    </span>
                    <span className="font-mono">{items.length}</span>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {items.length === 0 ? (
                      <p className="px-4 py-6 text-center text-xs text-slate-500">
                        Sin {group === 'tecnica' ? 'módulos técnicos' : 'asignaturas académicas'} registrados.
                      </p>
                    ) : (
                      items.map((sub) => (
                        <div key={sub.id} className="p-4 flex items-start justify-between gap-4 hover:bg-slate-50/70">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-[#0F2942] text-sm">{sub.name}</span>
                              <span className="text-xs text-slate-400">·</span>
                              <span className="text-xs font-mono text-slate-500">{sub.code || 'Sin código'}</span>
                              <span className="text-xs text-slate-400">·</span>
                              <span className="text-xs text-slate-600">{gradeMap[sub.gradeId]?.name || '—'}</span>
                              {group === 'tecnica' && (
                                <>
                                  <span className="text-xs text-slate-400">·</span>
                                  <span className="text-xs font-mono font-semibold text-indigo-700">
                                    {sub.competencies.length} RA
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="mt-1 text-xs text-slate-600">
                              {sub.competencies.map((c) => `${c.name} (${c.weight}%)`).join(' · ')}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => startEditSubject(sub)}
                              className="text-xs font-medium text-[#0F766E] hover:underline cursor-pointer"
                            >
                              Editar
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => removeDoc('subjects', sub.id, 'Asignatura')}
                                className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== MODAL: CREAR NUEVO TÍTULO ETP (MULTI-GRADO) ==================== */}
      {showNewTitle && (() => {
        const activeGradeObj = gradeMap[activeNewGradeId] || null;
        const activeDraft = activeNewGradeId
          ? newTitleGradeDrafts[activeNewGradeId] || makeDefaultDraftForGrade(activeNewGradeId)
          : null;
        const gradeAcadSubjects = activeNewGradeId
          ? subjects.filter((s) => !isTechnicalSubject(s) && s.gradeId === activeNewGradeId)
          : [];
        const gradeTechModules = activeNewGradeId
          ? subjects.filter((s) => isTechnicalSubject(s) && s.gradeId === activeNewGradeId)
          : [];

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <form
              onSubmit={createTitleSection}
              className="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
            >
              <div className="bg-[#0F2942] text-white px-5 py-4 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <GraduationCap className="h-5 w-5 text-amber-300" />
                  <div>
                    <h3 className="font-display font-bold text-base">
                      Crear nuevo título técnico y su malla curricular
                    </h3>
                    <p className="text-[11px] text-teal-200">
                      Configura todos los grados, materias académicas y módulos técnicos con su cantidad exacta de RA.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewTitle(false)}
                  className="p-1 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">Nombre base del título *</label>
                    <input
                      type="text"
                      required
                      maxLength={72}
                      value={newTitleName}
                      onChange={(e) => setNewTitleName(e.target.value)}
                      placeholder="Ej. Desarrollo y Administración de Aplicaciones"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Código oficial</label>
                    <input
                      type="text"
                      maxLength={32}
                      value={newTitleCode}
                      onChange={(e) => setNewTitleCode(e.target.value)}
                      placeholder="Ej. INFO-01_3"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-[#0F766E] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Familia profesional</label>
                    <select
                      value={newTitleFamilia}
                      onChange={(e) => setNewTitleFamilia(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                    >
                      {PROFESSIONAL_FAMILIES.map((f) => (
                        <option key={f} value={f}>{f}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Tanda</label>
                    <select
                      value={newTitleShift}
                      onChange={(e) => setNewTitleShift(e.target.value as ShiftType)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                    >
                      <option value="Extendida">Extendida</option>
                      <option value="Matutina">Matutina</option>
                      <option value="Vespertina">Vespertina</option>
                      <option value="Nocturna">Nocturna</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Taller / Aula base</label>
                    <input
                      type="text"
                      maxLength={40}
                      value={newTitleRoom}
                      onChange={(e) => setNewTitleRoom(e.target.value)}
                      placeholder="Ej. Lab. Informática 1"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">Descripción curricular</label>
                    <input
                      type="text"
                      maxLength={240}
                      value={newTitleDesc}
                      onChange={(e) => setNewTitleDesc(e.target.value)}
                      placeholder="Resumen del perfil profesional, horas anuales y competencias..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Docente guía</label>
                    <select
                      value={newTitleTeacherId}
                      onChange={(e) => setNewTitleTeacherId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                    >
                      <option value="">Sin asignar</option>
                      {staff.map((st) => (
                        <option key={st.id} value={st.id}>{st.fullName}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Multi-grade selector */}
                <div className="border-t border-slate-200 pt-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#0F2942]">
                      Grados que incluye este título ({newTitleGradeIds.length}) *
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Se creará la malla independiente para cada grado seleccionado.
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {sortedGrades.map((g) => {
                      const selected = newTitleGradeIds.includes(g.id);
                      return (
                        <label
                          key={g.id}
                          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                            selected
                              ? 'border-[#0F766E] bg-teal-50 text-[#0F2942]'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => toggleNewTitleGrade(g.id)}
                          />
                          <span>{g.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Per-grade curriculum editor */}
                {newTitleGradeIds.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 overflow-hidden">
                    {/* Grade tabs */}
                    <div className="flex flex-wrap items-center gap-1 p-2 bg-slate-100 border-b border-slate-200">
                      {newTitleGradeIds.map((gid) => {
                        const gObj = gradeMap[gid];
                        const d = newTitleGradeDrafts[gid] || makeDefaultDraftForGrade(gid);
                        const modCount = d.existingModIds.length + d.newModules.length;
                        const isActive = activeNewGradeId === gid;
                        return (
                          <button
                            key={gid}
                            type="button"
                            onClick={() => setActiveNewGradeId(gid)}
                            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-white text-[#0F2942] shadow-sm border border-slate-200'
                                : 'text-slate-600 hover:text-[#0F2942]'
                            }`}
                          >
                            <span>{gObj?.name || gid}</span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {d.acadIds.length} ac. · {modCount} mód.
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {activeGradeObj && activeDraft && (
                      <div className="p-4 space-y-4">
                        {/* Academic subjects for active grade */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[#0F2942]">
                              Materias académicas de {activeGradeObj.name} ({activeDraft.acadIds.length})
                            </span>
                            <div className="flex items-center gap-3 text-[11px]">
                              <button
                                type="button"
                                onClick={() =>
                                  updateGradeDraft(activeGradeObj.id, (d) => ({
                                    ...d,
                                    acadIds: gradeAcadSubjects.map((s) => s.id),
                                  }))
                                }
                                className="text-[#0F766E] font-semibold hover:underline cursor-pointer"
                              >
                                Todas las del grado
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateGradeDraft(activeGradeObj.id, (d) => ({ ...d, acadIds: [] }))
                                }
                                className="text-slate-500 hover:underline cursor-pointer"
                              >
                                Limpiar
                              </button>
                            </div>
                          </div>
                          {gradeAcadSubjects.length === 0 ? (
                            <p className="text-[11px] text-slate-500">
                              No hay materias académicas creadas en este grado todavía. Puedes agregarlas en la pestaña Asignaturas o desde Configurar.
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto pr-1">
                              {gradeAcadSubjects.map((sub) => {
                                const checked = activeDraft.acadIds.includes(sub.id);
                                return (
                                  <label
                                    key={sub.id}
                                    className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 cursor-pointer ${
                                      checked ? 'border-blue-400 bg-blue-50/70' : 'border-slate-200 bg-white'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) =>
                                        updateGradeDraft(activeGradeObj.id, (d) => ({
                                          ...d,
                                          acadIds: e.target.checked
                                            ? Array.from(new Set([...d.acadIds, sub.id]))
                                            : d.acadIds.filter((id) => id !== sub.id),
                                        }))
                                      }
                                    />
                                    <span className="truncate font-medium text-[#0F2942]">{sub.name}</span>
                                    <span className="ml-auto font-mono text-[10px] text-slate-500 shrink-0">{sub.code}</span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* New technical modules builder for active grade */}
                        <div className="border-t border-slate-200 pt-3 space-y-2.5">
                          <span className="block font-semibold text-[#0F2942]">
                            Nuevos módulos técnicos / comunes para {activeGradeObj.name} ({activeDraft.newModules.length})
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              maxLength={24}
                              value={newModCodeInput}
                              onChange={(e) => setNewModCodeInput(e.target.value)}
                              placeholder="Código (ej. MF01_3)"
                              className="w-32 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-[#0F766E] focus:outline-none"
                            />
                            <input
                              type="text"
                              maxLength={100}
                              value={newModNameInput}
                              onChange={(e) => setNewModNameInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  addDraftModuleForActiveGrade();
                                }
                              }}
                              placeholder="Nombre del módulo técnico o común"
                              className="flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                            />
                            <select
                              value={newModRaInput}
                              onChange={(e) => setNewModRaInput(e.target.value)}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-[#0F766E] focus:outline-none"
                            >
                              {Array.from({ length: 16 }, (_, i) => i + 1).map((n) => (
                                <option key={n} value={String(n)}>{n} RA</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={newModNameInput.trim().length < 2}
                              onClick={addDraftModuleForActiveGrade}
                              className="rounded-lg bg-[#0F2942] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163A5A] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              + Agregar
                            </button>
                          </div>

                          {activeDraft.newModules.length > 0 && (
                            <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                              {activeDraft.newModules.map((m) => (
                                <div
                                  key={m.key}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="font-mono font-bold text-indigo-800 shrink-0 text-[11px]">
                                      {m.code || 'MF'}
                                    </span>
                                    <span className="truncate font-medium text-[#0F2942]">{m.name}</span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="font-mono text-[10px] font-semibold text-indigo-800">
                                      {m.raCount} RA
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateGradeDraft(activeGradeObj.id, (d) => ({
                                          ...d,
                                          newModules: d.newModules.filter((item) => item.key !== m.key),
                                        }))
                                      }
                                      className="text-red-600 hover:text-red-800 cursor-pointer"
                                      title="Quitar módulo"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Existing technical/common modules to link */}
                        {gradeTechModules.length > 0 && (
                          <div className="border-t border-slate-200 pt-3 space-y-2">
                            <span className="block font-semibold text-[#0F2942]">
                              Módulos existentes de {activeGradeObj.name} ({activeDraft.existingModIds.length})
                            </span>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-32 overflow-y-auto pr-1">
                              {gradeTechModules.map((mod) => {
                                const checked = activeDraft.existingModIds.includes(mod.id);
                                return (
                                  <label
                                    key={mod.id}
                                    className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 cursor-pointer ${
                                      checked ? 'border-indigo-400 bg-indigo-50/70' : 'border-slate-200 bg-white'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) =>
                                        updateGradeDraft(activeGradeObj.id, (d) => ({
                                          ...d,
                                          existingModIds: e.target.checked
                                            ? Array.from(new Set([...d.existingModIds, mod.id]))
                                            : d.existingModIds.filter((id) => id !== mod.id),
                                        }))
                                      }
                                    />
                                    <span className="font-mono font-bold text-indigo-700 text-[10px] shrink-0">{mod.code}</span>
                                    <span className="truncate text-[#0F2942]">{mod.name}</span>
                                    <span className="ml-auto font-mono text-[10px] text-indigo-700 shrink-0">{mod.competencies.length} RA</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 bg-slate-50 border-t border-slate-200 shrink-0">
                <span className="text-[11px] text-slate-500">
                  Al matricular un estudiante y elegir grado + título, se asignará automáticamente esta malla.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewTitle(false)}
                    className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving || newTitleGradeIds.length === 0}
                    className="rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer"
                  >
                    {saving ? 'Creando...' : `Crear título en ${newTitleGradeIds.length} grado(s)`}
                  </button>
                </div>
              </div>
            </form>
          </div>
        );
      })()}

      {/* ==================== MODAL: CONFIGURAR MATERIAS & MÓDULOS ==================== */}
      {activeConfigCard && configSection && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4">
          <div className="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
            <div className="bg-[#0F2942] text-white px-6 py-4 flex items-center justify-between shrink-0">
              <div>
                <div className="flex items-center gap-2 text-xs text-amber-300 font-mono font-bold">
                  <span>{cfgCode || activeConfigCard.meta.code}</span>
                  <span className="text-slate-400">·</span>
                  <span className="font-sans text-teal-200 font-medium">{cfgFamilia}</span>
                  <span className="text-slate-400">·</span>
                  <span className="font-sans text-slate-300 font-normal">{activeConfigCard.gradeName}</span>
                </div>
                <h3 className="font-display text-lg font-bold text-white mt-0.5">
                  {cfgName || formatTitleDisplayName(activeConfigCard.section.name)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConfigSection(null)}
                className="p-1.5 text-slate-300 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6 text-xs flex-1">
              {/* 0. Datos generales del título */}
              {isAdmin && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <h4 className="font-display font-bold text-sm text-[#0F2942]">
                    Datos del título y sección
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-600 mb-1">Nombre del título / sección</label>
                      <input
                        type="text"
                        maxLength={80}
                        value={cfgName}
                        onChange={(e) => setCfgName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Código del título</label>
                      <input
                        type="text"
                        maxLength={32}
                        value={cfgCode}
                        onChange={(e) => setCfgCode(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono focus:border-[#0F766E] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Familia profesional</label>
                      <select
                        value={cfgFamilia}
                        onChange={(e) => setCfgFamilia(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                      >
                        {PROFESSIONAL_FAMILIES.map((f) => (
                          <option key={f} value={f}>{f}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Tanda</label>
                      <select
                        value={cfgShift}
                        onChange={(e) => setCfgShift(e.target.value as ShiftType)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                      >
                        <option value="Extendida">Extendida</option>
                        <option value="Matutina">Matutina</option>
                        <option value="Vespertina">Vespertina</option>
                        <option value="Nocturna">Nocturna</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Taller / Aula</label>
                      <input
                        type="text"
                        maxLength={40}
                        value={cfgRoom}
                        onChange={(e) => setCfgRoom(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Docente guía</label>
                      <select
                        value={cfgTeacherId}
                        onChange={(e) => setCfgTeacherId(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                      >
                        <option value="">Sin asignar</option>
                        {staff.map((st) => (
                          <option key={st.id} value={st.id}>{st.fullName}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Descripción curricular</label>
                    <input
                      type="text"
                      maxLength={240}
                      value={cfgDesc}
                      onChange={(e) => setCfgDesc(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* 1. Asignaturas Académicas */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-display font-bold text-sm text-[#0F2942]">
                    1. Asignaturas Académicas asignadas ({cfgAcadIds.length})
                  </h4>
                  <div className="flex items-center gap-3 text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setCfgAcadIds(
                          subjects.filter((s) => s.gradeId === configSection.gradeId && !isTechnicalSubject(s)).map((s) => s.id)
                        )
                      }
                      className="text-[#0F766E] font-semibold hover:underline cursor-pointer"
                    >
                      Marcar todas del grado
                    </button>
                    <button
                      type="button"
                      onClick={() => setCfgAcadIds([])}
                      className="text-slate-500 hover:underline cursor-pointer"
                    >
                      Desmarcar
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {subjects
                    .filter((s) => !isTechnicalSubject(s) && s.gradeId === configSection.gradeId)
                    .map((sub) => {
                      const checked = cfgAcadIds.includes(sub.id);
                      return (
                        <div
                          key={sub.id}
                          className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 ${
                            checked ? 'border-blue-300 bg-blue-50/60' : 'border-slate-200 bg-white'
                          }`}
                        >
                          <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!isAdmin}
                              onChange={(e) => {
                                if (e.target.checked) setCfgAcadIds([...cfgAcadIds, sub.id]);
                                else setCfgAcadIds(cfgAcadIds.filter((id) => id !== sub.id));
                              }}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0F2942] truncate">{sub.name}</div>
                              <div className="text-[10px] font-mono text-slate-500">
                                {sub.code} · {sub.competencies.length} comp.
                              </div>
                            </div>
                          </label>
                          <button
                            type="button"
                            onClick={() => startEditSubject(sub)}
                            className="text-[11px] font-semibold text-[#0F766E] hover:underline shrink-0 cursor-pointer"
                          >
                            Editar
                          </button>
                        </div>
                      );
                    })}
                </div>
                {isAdmin && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={quickAcadName}
                      onChange={(e) => setQuickAcadName(e.target.value)}
                      placeholder="Nueva asignatura académica (ej. Física Aplicada)"
                      className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={quickAcadCode}
                      onChange={(e) => setQuickAcadCode(e.target.value)}
                      placeholder="Código"
                      className="w-28 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:border-[#0F766E] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={savingQuick || quickAcadName.trim().length < 2}
                      onClick={handleQuickAddAcademic}
                      className="rounded-lg bg-[#0F2942] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163A5A] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      + Crear y asignar
                    </button>
                  </div>
                )}
              </div>

              {/* 2. Módulos Técnicos (MF) y RAEs */}
              <div className="space-y-3 border-t border-slate-200 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-display font-bold text-sm text-[#0F2942]">
                    2. Módulos Técnicos (MF) y RA asignados ({cfgModIds.length})
                  </h4>
                  <span className="font-mono text-xs font-semibold text-indigo-700">
                    Total RA:{' '}
                    {subjects
                      .filter((s) => isTechnicalSubject(s) && cfgModIds.includes(s.id))
                      .reduce((sum, m) => sum + m.competencies.length, 0)}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {subjects
                    .filter((s) => isTechnicalSubject(s) && s.gradeId === configSection.gradeId)
                    .map((mod) => {
                      const checked = cfgModIds.includes(mod.id);
                      return (
                        <div
                          key={mod.id}
                          className={`rounded-xl border p-3 space-y-2 ${
                            checked ? 'border-indigo-300 bg-indigo-50/40' : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!isAdmin}
                                onChange={(e) => {
                                  if (e.target.checked) setCfgModIds([...cfgModIds, mod.id]);
                                  else setCfgModIds(cfgModIds.filter((id) => id !== mod.id));
                                }}
                              />
                              <span className="font-mono font-bold text-indigo-700 shrink-0">
                                {mod.code || mod.id}
                              </span>
                              <span className="font-semibold text-[#0F2942] truncate">
                                {mod.name}
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-indigo-700 shrink-0">
                                · {mod.competencies.length} RA
                              </span>
                            </label>
                            <button
                              type="button"
                              onClick={() => startEditSubject(mod)}
                              className="text-[11px] font-semibold text-[#0F766E] hover:underline shrink-0 cursor-pointer"
                            >
                              Editar RAEs
                            </button>
                          </div>
                          {checked && (
                            <div className="space-y-1 pl-6">
                              {mod.competencies.map((ra) => (
                                <div
                                  key={ra.id}
                                  className="rounded-md bg-white border border-slate-200 px-2.5 py-1 flex items-center justify-between gap-2 text-[11px]"
                                >
                                  <span className="text-slate-800">{ra.name}</span>
                                  <span className="font-mono text-amber-800 shrink-0">
                                    {ra.weight}% · ≥ 70%
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
                {isAdmin && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={quickModCode}
                      onChange={(e) => setQuickModCode(e.target.value)}
                      placeholder="Código (MF)"
                      className="w-28 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:border-[#0F766E] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={quickModName}
                      onChange={(e) => setQuickModName(e.target.value)}
                      placeholder="Nombre del nuevo módulo técnico"
                      className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                    />
                    <select
                      value={quickModRaCount}
                      onChange={(e) => setQuickModRaCount(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-[#0F766E] focus:outline-none"
                    >
                      {Array.from({ length: 16 }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={String(n)}>{n} RA</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={savingQuick || quickModName.trim().length < 2}
                      onClick={handleQuickAddModule}
                      className="rounded-lg bg-[#0F2942] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163A5A] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      + Crear y asignar
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between shrink-0">
              <span className="text-[11px] text-slate-500">
                Los estudiantes de este grado y título recibirán automáticamente esta malla.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfigSection(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cerrar
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={saveConfigCurriculum}
                    className="rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer"
                  >
                    {saving ? 'Guardando...' : 'Guardar malla del título'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: CATÁLOGO OFICIAL DE MALLAS (9) ==================== */}
      {showCatalog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4">
          <div className="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
            <div className="bg-[#0F2942] text-white px-6 py-4 flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <Library className="h-5 w-5 text-amber-300 shrink-0" />
                <div className="min-w-0">
                  <h3 className="font-display font-bold text-base truncate">
                    Catálogo oficial de mallas curriculares ({catalogSummary.titlesCount} títulos)
                  </h3>
                  <p className="text-[11px] text-teal-200">
                    {catalogSummary.sectionsCount} grado/título · {catalogSummary.academicUniqueCount} asignaturas académicas · {catalogSummary.modulesUniqueCount} módulos únicos · {catalogSummary.totalRaesUnique} RA
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCatalog(false)}
                className="p-1.5 text-slate-300 hover:text-white rounded-lg cursor-pointer shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Catalog toolbar */}
            <div className="px-6 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1">
                <div className="relative flex-1 sm:max-w-xs">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder="Buscar título, código o familia..."
                    className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
                <select
                  value={catalogPlanFilter}
                  onChange={(e) => setCatalogPlanFilter(e.target.value as PlanFilter)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#0F2942] focus:border-[#0F766E] focus:outline-none"
                >
                  <option value="all">Todos los planes ({OFFICIAL_CURRICULUMS.length})</option>
                  <option value="vigente">Plan vigente</option>
                  <option value="legacy">Plan anterior (anexos)</option>
                </select>
              </div>
              <button
                type="button"
                onClick={handleImportAllCurriculums}
                disabled={importingCode !== null}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0D625B] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                {importingCode === 'ALL' ? 'Importando todas...' : 'Importar todas las mallas'}
              </button>
            </div>

            {/* Catalog items */}
            <div className="p-5 overflow-y-auto flex-1 space-y-2.5">
              {filteredCatalog.map((def) => {
                const stats = getCurriculumStats(def);
                const status = curriculumLoadedMap.get(def.code);
                const isBusy = importingCode === def.code || importingCode === 'ALL';

                return (
                  <div
                    key={def.code}
                    className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:border-slate-300 transition-colors"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#0F2942] bg-amber-100 border border-amber-200 px-2 py-0.5 rounded">
                          {def.code}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                            def.isLegacy
                              ? 'bg-slate-100 text-slate-600 border-slate-200'
                              : 'bg-teal-50 text-[#0F766E] border-teal-200'
                          }`}
                        >
                          {def.planLabel}
                        </span>
                        {status?.loaded && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            <CheckCircle2 className="h-3 w-3" />
                            Cargada
                          </span>
                        )}
                        {status?.partial && (
                          <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                            Parcial
                          </span>
                        )}
                      </div>
                      <h4 className="font-display font-bold text-sm text-[#0F2942]">
                        {def.shortName}
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Familia: {def.familia} · Grados: {def.grades.map((g) => shortGradePrefix(g.gradeLabel)).join(' · ')}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] font-mono text-slate-600">
                        <span><strong className="text-blue-900">{stats.academicCount}</strong> asig. acad.</span>
                        <span aria-hidden="true">·</span>
                        <span><strong className="text-indigo-900">{stats.specificModulesCount}</strong> mód. esp.</span>
                        <span aria-hidden="true">·</span>
                        <span><strong className="text-slate-700">{stats.commonModulesCount}</strong> mód. com.</span>
                        <span aria-hidden="true">·</span>
                        <span><strong className="text-[#0F766E]">{stats.totalRaes}</strong> RA</span>
                        <span aria-hidden="true">·</span>
                        <span>{def.totalHours} h</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleImportSingleCurriculum(def)}
                      disabled={isBusy}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-60 ${
                        status?.loaded
                          ? 'border border-slate-300 bg-white text-[#0F2942] hover:bg-slate-50'
                          : 'bg-[#0F2942] text-white hover:bg-[#163A5A]'
                      }`}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {importingCode === def.code
                        ? 'Importando...'
                        : status?.loaded
                          ? 'Sincronizar'
                          : 'Importar'}
                    </button>
                  </div>
                );
              })}
              {filteredCatalog.length === 0 && (
                <div className="py-10 text-center text-xs text-slate-500">
                  No se encontraron mallas curriculares con ese filtro.
                </div>
              )}
            </div>

            <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500 shrink-0">
              <span>La importación es no destructiva: no borra estudiantes, calificaciones ni secciones existentes.</span>
              <button
                type="button"
                onClick={() => setShowCatalog(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
