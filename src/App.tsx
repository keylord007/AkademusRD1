import React from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FamilyPortal } from './components/FamilyPortal';
import { LandingAuth } from './components/LandingAuth';
import { OfflineIndicator } from './components/PWAInstallButton';
import { SchoolsDashboard } from './components/SchoolsDashboard';
import { AuthProvider, useAuth } from './context/AuthContext';

const AppRouter: React.FC = () => {
  const {
    user,
    authReady,
    isSuperAdmin,
    memberships,
    activeSchoolId,
    setActiveSchoolId,
    isSchoolAdmin,
    isSchoolStaff,
  } = useAuth();

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <p className="text-sm font-medium text-slate-500">Iniciando Eduflow...</p>
      </div>
    );
  }

  if (!user) {
    return <LandingAuth />;
  }

  // Super-admin without selected school, or user with multiple assigned schools without selection
  if ((isSuperAdmin || memberships.length > 1) && !activeSchoolId) {
    return <SchoolsDashboard onSelectSchool={(id) => setActiveSchoolId(id)} />;
  }

  // Entering an authorized independent school dashboard
  if (activeSchoolId && isSchoolStaff) {
    return (
      <AdminDashboard
        schoolId={activeSchoolId}
        isAdmin={isSchoolAdmin}
        onBackToSchools={
          isSuperAdmin || memberships.length > 1
            ? () => setActiveSchoolId(null)
            : undefined
        }
      />
    );
  }

  // Tutors & students (no administrative school memberships)
  return <FamilyPortal />;
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppRouter />
        <OfflineIndicator />
      </AuthProvider>
    </ErrorBoundary>
  );
}
