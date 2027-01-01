import React from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { DEFAULT_CAMPUS_HERO_URL, DEFAULT_SCHOOL_EMBLEM_URL } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

const FEATURES = [
  'Niveles, grados, secciones y matrícula sin límite',
  'Gestión de docentes y personal administrativo',
  'Asistencia diaria con reportes y gráficos',
  'Calificaciones por competencias y períodos',
  'Seguimiento de recuperación académica',
  'Boletines oficiales en PDF con tu logo',
  'Portal web y app móvil en tiempo real para familias',
];

export const LandingAuth: React.FC = () => {
  const { signInWithGoogle, authError } = useAuth();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Clean 3-zone top bar */}
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <img
              src={DEFAULT_SCHOOL_EMBLEM_URL}
              alt="Emblema Eduflow"
              referrerPolicy="no-referrer"
              className="h-8 w-8 rounded-md object-cover border border-slate-200"
            />
            <span className="font-display text-lg font-bold tracking-tight text-[#0F2942]">
              Eduflow
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#funciones" className="hover:text-[#0F2942] transition-colors whitespace-nowrap shrink-0">
              Módulos
            </a>
            <a href="#portal" className="hover:text-[#0F2942] transition-colors whitespace-nowrap shrink-0">
              Portal Familiar
            </a>
            <a href="#boletines" className="hover:text-[#0F2942] transition-colors whitespace-nowrap shrink-0">
              Boletines PDF
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={signInWithGoogle}
              className="rounded-lg bg-[#0F2942] px-4 py-2 text-sm font-medium text-white hover:bg-[#163A5A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Ingresar
            </button>
          </div>
        </div>
      </header>

      {/* Main split hero */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-6 py-10 lg:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-sm font-medium text-[#0F766E]">
              Gestión escolar · Portal web y móvil
            </p>
            <h1 className="mt-3 font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-[#0F2942] leading-tight [text-wrap:balance]">
              Control académico claro para dirección, docentes y familias.
            </h1>
            <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-xl">
              Organiza tu centro educativo sin límites de matrícula, registra asistencia y calificaciones por competencias y comparte boletines en PDF en tiempo real desde cualquier teléfono o computadora.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={signInWithGoogle}
                className="inline-flex items-center gap-2.5 rounded-lg bg-[#0F766E] px-5 py-3 text-sm font-semibold text-white hover:bg-[#0D625B] transition-colors cursor-pointer"
              >
                <span>Continuar con Google</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <PWAInstallButton />
            </div>

            {authError && (
              <p className="mt-3 text-sm text-red-700 font-medium">{authError}</p>
            )}

            <ul id="funciones" className="mt-10 grid grid-cols-1 sm:grid-cols-2 gap-y-2.5 gap-x-6 border-t border-slate-200 pt-6">
              {FEATURES.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm text-slate-700">
                  <Check className="h-4 w-4 text-[#0F766E] mt-0.5 shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-full min-h-[320px] lg:min-h-[480px] rounded-xl overflow-hidden border border-slate-200 bg-slate-900">
              <img
                src={DEFAULT_CAMPUS_HERO_URL}
                alt="Campus escolar moderno"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0F2942]/85 via-[#0F2942]/20 to-transparent" />
              <div className="absolute bottom-0 left-0 right-0 p-6 text-white">
                <p id="portal" className="text-sm font-medium text-teal-200">
                  Sincronización en tiempo real
                </p>
                <p className="mt-1 text-lg font-display font-semibold leading-snug">
                  Los tutores y alumnos consultan notas, asistencia y recuperación al instante.
                </p>
                <p id="boletines" className="mt-2 text-xs text-slate-200">
                  Compatible como app móvil instalable (Android, iOS y escritorio) · Boletines PDF con escudo institucional
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>Eduflow · Plataforma de Gestión Escolar</span>
          <span>Acceso seguro para administradores, docentes, tutores y estudiantes</span>
        </div>
      </footer>
    </div>
  );
};
