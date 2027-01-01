import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    let message = 'Ocurrió un error inesperado al cargar la vista.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed.error) {
        if (parsed.error.toLowerCase().includes('quota')) {
          message = 'Se alcanzó el límite diario gratuito de operaciones en la base de datos. Inténtalo mañana.';
        } else if (parsed.error.toLowerCase().includes('permission')) {
          message = `Permiso denegado al acceder a ${parsed.path || 'los datos'}. Verifica tu cuenta o permisos de acceso.`;
        } else {
          message = parsed.error;
        }
      }
    } catch {
      if (error.message) message = error.message;
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary capturó un error:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center gap-3 text-red-700">
            <AlertTriangle className="h-6 w-6 shrink-0" />
            <h1 className="text-lg font-semibold text-slate-900">No se pudo completar la acción</h1>
          </div>
          <p className="mt-3 text-sm text-slate-600 leading-relaxed">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2 text-sm font-medium text-white hover:bg-[#163A5A] transition-colors cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" />
            Recargar aplicación
          </button>
        </div>
      </div>
    );
  }
}
