import React, { useEffect, useState } from 'react';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Upload, Trash2, Save } from 'lucide-react';
import { db, handleFirestoreError, OperationType, schoolDocRef, schoolPath } from '../../lib/firebase';
import { compressLogoFile } from '../../lib/pdfGenerator';
import {
  DEFAULT_PERIODS,
  DEFAULT_SCHOOL_EMBLEM_URL,
  FIELD_LIMITS,
  PeriodConfig,
  SchoolSettings,
} from '../../types';

interface SettingsViewProps {
  schoolId: string;
  uid: string;
  isAdmin: boolean;
  school: SchoolSettings;
  onUpdated: (next: SchoolSettings) => void;
  onNotify: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  schoolId,
  uid,
  isAdmin,
  school,
  onUpdated,
  onNotify,
}) => {
  const [name, setName] = useState(school.name);
  const [code, setCode] = useState(school.code);
  const [address, setAddress] = useState(school.address);
  const [schoolPhone, setSchoolPhone] = useState(school.schoolPhone);
  const [principalName, setPrincipalName] = useState(school.principalName);
  const [academicYear, setAcademicYear] = useState(school.academicYear);
  const [passingScore, setPassingScore] = useState(String(school.passingScore || 70));
  const [periods, setPeriods] = useState<PeriodConfig[]>(
    school.periods?.length ? school.periods : DEFAULT_PERIODS
  );
  const [logoDataUrl, setLogoDataUrl] = useState(school.logoDataUrl || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(school.name);
    setCode(school.code);
    setAddress(school.address);
    setSchoolPhone(school.schoolPhone);
    setPrincipalName(school.principalName);
    setAcademicYear(school.academicYear);
    setPassingScore(String(school.passingScore || 70));
    setPeriods(school.periods?.length ? school.periods : DEFAULT_PERIODS);
    setLogoDataUrl(school.logoDataUrl || '');
  }, [school]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressLogoFile(file);
      if (compressed.length > FIELD_LIMITS.logoDataUrl) {
        onNotify('La imagen es demasiado grande incluso tras comprimirla. Usa un logo más simple.');
        return;
      }
      setLogoDataUrl(compressed);
      onNotify('Logo listo. Pulsa Guardar configuración para aplicarlo en los PDF.');
    } catch {
      onNotify('No se pudo cargar la imagen del logo.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || name.trim().length < 2) return;
    setSaving(true);
    const cleanPeriods = periods
      .filter((p) => p.id.trim() && p.name.trim())
      .slice(0, 8)
      .map((p) => ({
        id: p.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12),
        name: p.name.trim().slice(0, 40),
      }));

    const payload = {
      name: name.trim().slice(0, FIELD_LIMITS.schoolName),
      code: code.trim().slice(0, FIELD_LIMITS.code),
      address: address.trim().slice(0, FIELD_LIMITS.address),
      schoolPhone: schoolPhone.trim().slice(0, FIELD_LIMITS.phone),
      principalName: principalName.trim().slice(0, FIELD_LIMITS.nameLong),
      academicYear: academicYear.trim().slice(0, 24),
      passingScore: Math.max(0, Math.min(100, Number(passingScore) || 70)),
      periods: cleanPeriods.length ? cleanPeriods : DEFAULT_PERIODS,
      logoDataUrl: logoDataUrl.slice(0, FIELD_LIMITS.logoDataUrl),
    };

    try {
      const ref = schoolDocRef(schoolId, 'settings', 'school');
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, { ...payload, updatedAt: serverTimestamp() });
      } else {
        await setDoc(ref, {
          ...payload,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Sync lightweight summary doc in /schools/{schoolId}
      const regRef = doc(db, 'schools', schoolId);
      const regSnap = await getDoc(regRef);
      if (regSnap.exists()) {
        await updateDoc(regRef, {
          name: payload.name,
          code: payload.code,
          address: payload.address,
          schoolPhone: payload.schoolPhone,
          principalName: payload.principalName,
          academicYear: payload.academicYear,
          passingScore: payload.passingScore,
          updatedAt: serverTimestamp(),
        });
      }

      onUpdated({ ...school, ...payload, id: 'school' });
      onNotify('Configuración y logo del centro guardados.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, schoolPath(schoolId, 'settings', 'school'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="font-display text-xl font-bold text-[#0F2942]">
          Configuración del centro y logo PDF
        </h2>
        <p className="text-sm text-slate-600">
          Esta información y el logotipo aparecen automáticamente en todos los boletines y reportes en PDF.
        </p>
      </div>

      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
        {/* Logo upload */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5 border-b border-slate-100 pb-6">
          <div className="h-24 w-24 rounded-xl border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center p-2">
            <img
              src={logoDataUrl || DEFAULT_SCHOOL_EMBLEM_URL}
              alt="Logo del centro educativo"
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain"
            />
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-[#0F2942]">Logo oficial del centro</h3>
            <p className="text-xs text-slate-500">
              Se optimiza automáticamente para incrustarse en el encabezado de cada boletín PDF.
            </p>
            {isAdmin && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                  <Upload className="h-3.5 w-3.5" />
                  Subir logo (PNG/JPG)
                  <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
                </label>
                {logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setLogoDataUrl('')}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Usar escudo base
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 mb-1">Nombre del centro educativo</label>
            <input
              type="text"
              required
              disabled={!isAdmin}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50 focus:border-[#0F766E] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Código institucional</label>
            <input
              type="text"
              disabled={!isAdmin}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Ej. MIN-2026-01"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-50 focus:border-[#0F766E] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Teléfono del centro</label>
            <input
              type="text"
              disabled={!isAdmin}
              value={schoolPhone}
              onChange={(e) => setSchoolPhone(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50 focus:border-[#0F766E] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 mb-1">Dirección</label>
            <input
              type="text"
              disabled={!isAdmin}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50 focus:border-[#0F766E] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Director / Responsable</label>
            <input
              type="text"
              disabled={!isAdmin}
              value={principalName}
              onChange={(e) => setPrincipalName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50 focus:border-[#0F766E] focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Año escolar</label>
              <input
                type="text"
                disabled={!isAdmin}
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-50 focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nota mínima</label>
              <input
                type="number"
                min={0}
                max={100}
                disabled={!isAdmin}
                value={passingScore}
                onChange={(e) => setPassingScore(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums disabled:bg-slate-50 focus:border-[#0F766E] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Periods */}
        <div className="border-t border-slate-100 pt-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-700">Períodos académicos</h3>
            {isAdmin && periods.length < 8 && (
              <button
                type="button"
                onClick={() => setPeriods([...periods, { id: `P${periods.length + 1}`, name: `Período ${periods.length + 1}` }])}
                className="text-xs font-medium text-[#0F766E] hover:underline cursor-pointer"
              >
                + Agregar período
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {periods.map((p, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={p.id}
                  onChange={(e) => {
                    const next = [...periods];
                    next[idx] = { ...next[idx], id: e.target.value };
                    setPeriods(next);
                  }}
                  className="w-16 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono disabled:bg-slate-50"
                />
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={p.name}
                  onChange={(e) => {
                    const next = [...periods];
                    next[idx] = { ...next[idx], name: e.target.value };
                    setPeriods(next);
                  }}
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs disabled:bg-slate-50"
                />
              </div>
            ))}
          </div>
        </div>

        {isAdmin && (
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Guardando...' : 'Guardar configuración'}
            </button>
          </div>
        )}
      </form>
    </div>
  );
};
