import React, { useEffect, useMemo, useState } from 'react';
import { serverTimestamp, writeBatch } from 'firebase/firestore';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { FileDown, Save } from 'lucide-react';
import {
  db,
  handleFirestoreError,
  OperationType,
  schoolDocRef,
  schoolPath,
} from '../../lib/firebase';
import { generateAttendanceReportPDF } from '../../lib/pdfGenerator';
import { formatTitleDisplayName } from '../../lib/curriculum';
import {
  ATTENDANCE_LABELS,
  AttendanceCode,
  AttendanceRecord,
  FIELD_LIMITS,
  Grade,
  SchoolSettings,
  Section,
  Student,
  formatShortDate,
  todayIsoDate,
} from '../../types';

interface AttendanceViewProps {
  schoolId: string;
  uid: string;
  school: SchoolSettings;
  grades: Grade[];
  sections: Section[];
  students: Student[];
  attendanceRecords: AttendanceRecord[];
  onNotify: (msg: string) => void;
}

const CODES: AttendanceCode[] = ['P', 'A', 'T', 'J'];

export const AttendanceView: React.FC<AttendanceViewProps> = ({
  schoolId,
  uid,
  school,
  grades,
  sections,
  students,
  attendanceRecords,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'daily' | 'reports'>('daily');
  const [selectedSectionId, setSelectedSectionId] = useState(sections[0]?.id || '');
  const [date, setDate] = useState(todayIsoDate());
  const [draft, setDraft] = useState<Record<string, { status: AttendanceCode; note: string }>>({});
  const [saving, setSaving] = useState(false);

  const gradeMap = Object.fromEntries(grades.map((g) => [g.id, g]));
  const sectionMap = Object.fromEntries(sections.map((s) => [s.id, s]));

  useEffect(() => {
    if (!selectedSectionId && sections[0]?.id) {
      setSelectedSectionId(sections[0].id);
    }
  }, [sections, selectedSectionId]);

  const sectionStudents = useMemo(
    () =>
      students
        .filter((s) => s.sectionId === selectedSectionId && s.status === 'Activo')
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [students, selectedSectionId]
  );

  // Sync draft with Firestore records whenever section or date changes
  useEffect(() => {
    const next: Record<string, { status: AttendanceCode; note: string }> = {};
    sectionStudents.forEach((st) => {
      const existing = attendanceRecords.find(
        (r) => r.studentId === st.id && r.date === date
      );
      next[st.id] = {
        status: existing?.status || 'P',
        note: existing?.note || '',
      };
    });
    setDraft(next);
  }, [sectionStudents, attendanceRecords, date]);

  const saveRollCall = async () => {
    if (!selectedSectionId || sectionStudents.length === 0) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      const now = serverTimestamp();

      sectionStudents.forEach((st) => {
        const recordId = `${st.id}_${date}`.replace(/[^a-zA-Z0-9_-]/g, '');
        const existing = attendanceRecords.find((r) => r.id === recordId);
        const entry = draft[st.id] || { status: 'P' as AttendanceCode, note: '' };
        const ref = schoolDocRef(schoolId, 'attendanceRecords', recordId);

        if (existing) {
          batch.update(ref, {
            studentName: st.fullName.slice(0, FIELD_LIMITS.nameLong),
            status: entry.status,
            note: entry.note.trim().slice(0, FIELD_LIMITS.description),
            tutorEmail: st.tutorEmail,
            studentEmail: st.studentEmail,
            updatedAt: now,
          });
        } else {
          batch.set(ref, {
            studentId: st.id,
            studentName: st.fullName.slice(0, FIELD_LIMITS.nameLong),
            sectionId: st.sectionId,
            gradeId: st.gradeId,
            date,
            status: entry.status,
            note: entry.note.trim().slice(0, FIELD_LIMITS.description),
            tutorEmail: st.tutorEmail,
            studentEmail: st.studentEmail,
            ownerId: uid,
            createdAt: now,
            updatedAt: now,
          });
        }
      });

      await batch.commit();
      onNotify(`Asistencia guardada para ${sectionStudents.length} alumnos (${formatShortDate(date)}).`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'attendanceRecords'));
    } finally {
      setSaving(false);
    }
  };

  const markAll = (status: AttendanceCode) => {
    const next: Record<string, { status: AttendanceCode; note: string }> = {};
    sectionStudents.forEach((st) => {
      next[st.id] = { status, note: draft[st.id]?.note || '' };
    });
    setDraft(next);
  };

  // Analytics data
  const sectionRecords = useMemo(
    () => attendanceRecords.filter((r) => !selectedSectionId || r.sectionId === selectedSectionId),
    [attendanceRecords, selectedSectionId]
  );

  const dailyChartData = useMemo(() => {
    const byDate = new Map<string, { date: string; label: string; Presente: number; Ausente: number; Tardanza: number; Excusa: number }>();
    sectionRecords.forEach((r) => {
      if (!byDate.has(r.date)) {
        byDate.set(r.date, {
          date: r.date,
          label: r.date.slice(5),
          Presente: 0,
          Ausente: 0,
          Tardanza: 0,
          Excusa: 0,
        });
      }
      const bucket = byDate.get(r.date)!;
      if (r.status === 'P') bucket.Presente += 1;
      else if (r.status === 'A') bucket.Ausente += 1;
      else if (r.status === 'T') bucket.Tardanza += 1;
      else if (r.status === 'J') bucket.Excusa += 1;
    });
    return Array.from(byDate.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14);
  }, [sectionRecords]);

  const handleExportPdf = async () => {
    const sec = sectionMap[selectedSectionId];
    const label = sec ? `${gradeMap[sec.gradeId]?.name || ''} ${formatTitleDisplayName(sec.name)}`.trim() : 'Todas las secciones';
    await generateAttendanceReportPDF({
      school,
      sectionLabel: label,
      students: selectedSectionId ? sectionStudents : students,
      records: sectionRecords,
      dateLabel: dailyChartData.length
        ? `${formatShortDate(dailyChartData[0].date)} al ${formatShortDate(dailyChartData[dailyChartData.length - 1].date)}`
        : formatShortDate(date),
    });
    onNotify('Reporte de asistencia PDF descargado.');
  };

  const todaySummary = useMemo(() => {
    const vals = Object.values(draft);
    return {
      P: vals.filter((v) => v.status === 'P').length,
      A: vals.filter((v) => v.status === 'A').length,
      T: vals.filter((v) => v.status === 'T').length,
      J: vals.filter((v) => v.status === 'J').length,
    };
  }, [draft]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0F2942]">
            Control de asistencia diaria
          </h2>
          <p className="text-sm text-slate-600">
            Registra la asistencia por sección, analiza gráficos y exporta reportes oficiales en PDF.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70">
          <button
            type="button"
            onClick={() => setSubTab('daily')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subTab === 'daily' ? 'bg-white text-[#0F2942] shadow-sm' : 'text-slate-600 hover:text-[#0F2942]'
            }`}
          >
            Pase de lista
          </button>
          <button
            type="button"
            onClick={() => setSubTab('reports')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subTab === 'reports' ? 'bg-white text-[#0F2942] shadow-sm' : 'text-slate-600 hover:text-[#0F2942]'
            }`}
          >
            Reportes y gráficos
          </button>
        </div>
      </div>

      {/* Controls bar */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="min-w-[200px] flex-1">
          <label className="block text-xs font-medium text-slate-600 mb-1">Sección</label>
          <select
            value={selectedSectionId}
            onChange={(e) => setSelectedSectionId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
          >
            {sections.length === 0 && <option value="">Sin secciones</option>}
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {gradeMap[s.gradeId]?.name || ''} · {formatTitleDisplayName(s.name)}
              </option>
            ))}
          </select>
        </div>

        {subTab === 'daily' ? (
          <>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Fecha</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => markAll('P')}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Marcar todos presentes
            </button>
            <button
              type="button"
              onClick={saveRollCall}
              disabled={saving || sectionStudents.length === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Guardando...' : 'Guardar lista'}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2 text-sm font-semibold text-white hover:bg-[#163A5A] cursor-pointer"
          >
            <FileDown className="h-4 w-4" />
            Exportar reporte PDF
          </button>
        )}
      </div>

      {subTab === 'daily' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 px-1">
            <span>Presentes: <strong className="font-mono tabular-nums text-emerald-700">{todaySummary.P}</strong></span>
            <span>·</span>
            <span>Ausentes: <strong className="font-mono tabular-nums text-red-700">{todaySummary.A}</strong></span>
            <span>·</span>
            <span>Tardanzas: <strong className="font-mono tabular-nums text-amber-700">{todaySummary.T}</strong></span>
            <span>·</span>
            <span>Excusas: <strong className="font-mono tabular-nums text-slate-700">{todaySummary.J}</strong></span>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Matrícula</th>
                  <th className="px-4 py-3">Estudiante</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Observación</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sectionStudents.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                      No hay estudiantes activos en esta sección.
                    </td>
                  </tr>
                ) : (
                  sectionStudents.map((st) => {
                    const entry = draft[st.id] || { status: 'P' as AttendanceCode, note: '' };
                    return (
                      <tr key={st.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                          {st.code}
                        </td>
                        <td className="px-4 py-3 font-medium text-[#0F2942] whitespace-nowrap">
                          {st.fullName}
                          {st.groupSection && (
                            <span className="ml-2 inline-flex items-center rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                              Sec. {st.groupSection}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100">
                            {CODES.map((c) => {
                              const active = entry.status === c;
                              const activeStyle =
                                c === 'P'
                                  ? 'bg-emerald-700 text-white'
                                  : c === 'A'
                                    ? 'bg-red-700 text-white'
                                    : c === 'T'
                                      ? 'bg-amber-600 text-white'
                                      : 'bg-[#0F2942] text-white';
                              return (
                                <button
                                  key={c}
                                  type="button"
                                  onClick={() =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      [st.id]: { ...entry, status: c },
                                    }))
                                  }
                                  title={ATTENDANCE_LABELS[c]}
                                  className={`min-w-[36px] h-8 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                                    active ? activeStyle : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  {c === 'J' ? 'E' : c}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="text"
                            value={entry.note}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                [st.id]: { ...entry, note: e.target.value },
                              }))
                            }
                            placeholder="Opcional"
                            className="w-full min-w-[160px] rounded-md border border-slate-200 px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-semibold text-[#0F2942] mb-4">
              Tendencia de asistencia diaria (últimos 14 registros)
            </h3>
            {dailyChartData.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-500">
                Registra al menos un pase de lista para visualizar el gráfico de asistencia.
              </p>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dailyChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        borderColor: '#E2E8F0',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="Presente" stackId="a" fill="#15803D" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="Tardanza" stackId="a" fill="#D97706" />
                    <Bar dataKey="Excusa" stackId="a" fill="#0F2942" />
                    <Bar dataKey="Ausente" stackId="a" fill="#B91C1C" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Estudiante</th>
                  <th className="px-4 py-3 text-right">Presentes</th>
                  <th className="px-4 py-3 text-right">Ausentes</th>
                  <th className="px-4 py-3 text-right">Tardanzas</th>
                  <th className="px-4 py-3 text-right">Excusas</th>
                  <th className="px-4 py-3 text-right">Tasa asistencia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sectionStudents.map((st) => {
                  const mine = sectionRecords.filter((r) => r.studentId === st.id);
                  const p = mine.filter((r) => r.status === 'P').length;
                  const a = mine.filter((r) => r.status === 'A').length;
                  const t = mine.filter((r) => r.status === 'T').length;
                  const j = mine.filter((r) => r.status === 'J').length;
                  const rate = mine.length ? (((p + t + j) / mine.length) * 100).toFixed(1) : null;
                  return (
                    <tr key={st.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-medium text-[#0F2942]">{st.fullName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">{p}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-red-700">{a}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700">{t}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">{j}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#0F2942]">
                        {rate !== null ? `${rate}%` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
