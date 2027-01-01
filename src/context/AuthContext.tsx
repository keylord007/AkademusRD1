import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { BOOTSTRAPPED_ADMIN_EMAIL, auth, db, googleProvider } from '../lib/firebase';
import { SchoolMembership, normalizeEmail } from '../types';

const ACTIVE_SCHOOL_STORAGE_KEY = 'eduflow_active_school_id';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isSuperAdmin: boolean;
  memberships: SchoolMembership[];
  activeSchoolId: string | null;
  setActiveSchoolId: (schoolId: string | null) => void;
  activeMembership: SchoolMembership | null;
  isSchoolAdmin: boolean;
  isSchoolStaff: boolean;
  refreshMemberships: () => Promise<void>;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  logOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [memberships, setMemberships] = useState<SchoolMembership[]>([]);
  const [activeSchoolId, setActiveSchoolIdState] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(ACTIVE_SCHOOL_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const setActiveSchoolId = useCallback((schoolId: string | null) => {
    setActiveSchoolIdState(schoolId);
    try {
      if (schoolId) {
        window.localStorage.setItem(ACTIVE_SCHOOL_STORAGE_KEY, schoolId);
      } else {
        window.localStorage.removeItem(ACTIVE_SCHOOL_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }, []);

  const loadMemberships = useCallback(async (uid: string, verified: boolean) => {
    if (!verified) {
      setMemberships([]);
      return [];
    }
    try {
      const snap = await getDocs(
        query(collection(db, 'schoolMembers'), where('uid', '==', uid), limit(50))
      );
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<SchoolMembership, 'id'>),
      }));
      setMemberships(list);
      return list;
    } catch (err) {
      console.warn('No se pudieron cargar las membresías de centros:', err);
      setMemberships([]);
      return [];
    }
  }, []);

  const refreshMemberships = useCallback(async () => {
    if (!user) return;
    await loadMemberships(user.uid, user.emailVerified);
  }, [user, loadMemberships]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthError(null);

      if (!currentUser) {
        setIsSuperAdmin(false);
        setMemberships([]);
        setActiveSchoolId(null);
        setAuthReady(true);
        return;
      }

      try {
        const emailLower = normalizeEmail(currentUser.email || '');
        const userRef = doc(db, 'users', currentUser.uid);

        // Ensure private user profile doc exists
        try {
          const profileSnap = await getDoc(userRef);
          if (!profileSnap.exists() && currentUser.emailVerified) {
            await setDoc(userRef, {
              uid: currentUser.uid,
              email: emailLower,
              displayName: (currentUser.displayName || emailLower || 'Usuario').slice(0, 120),
              role: 'family',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          console.warn('No se pudo sincronizar el perfil de usuario:', err);
        }

        // Resolve global super-admin status
        let resolvedSuper = false;
        if (currentUser.emailVerified && emailLower === BOOTSTRAPPED_ADMIN_EMAIL) {
          resolvedSuper = true;
        } else {
          try {
            const adminSnap = await getDoc(doc(db, 'admins', currentUser.uid));
            resolvedSuper = adminSnap.exists();
          } catch {
            resolvedSuper = false;
          }
        }
        setIsSuperAdmin(resolvedSuper);

        // Load independent school memberships for this user
        const list = await loadMemberships(currentUser.uid, currentUser.emailVerified);

        const storedId = (() => {
          try {
            return window.localStorage.getItem(ACTIVE_SCHOOL_STORAGE_KEY);
          } catch {
            return null;
          }
        })();

        if (resolvedSuper) {
          // Keep previously selected school if set, otherwise open master dashboard (null)
          setActiveSchoolIdState(storedId || null);
        } else if (list.length === 1) {
          setActiveSchoolId(list[0].schoolId);
        } else if (list.length > 1) {
          const validStored = storedId && list.some((m) => m.schoolId === storedId);
          setActiveSchoolId(validStored ? storedId : null);
        } else {
          setActiveSchoolId(null);
        }
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, [loadMemberships, setActiveSchoolId]);

  const activeMembership = useMemo(() => {
    if (!activeSchoolId) return null;
    return memberships.find((m) => m.schoolId === activeSchoolId) || null;
  }, [memberships, activeSchoolId]);

  const isSchoolAdmin = useMemo(() => {
    if (isSuperAdmin) return true;
    return activeMembership?.role === 'admin' || activeMembership?.role === 'director';
  }, [isSuperAdmin, activeMembership]);

  const isSchoolStaff = useMemo(() => {
    if (isSuperAdmin) return true;
    return Boolean(activeMembership);
  }, [isSuperAdmin, activeMembership]);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const code = (error as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') return;
      if (code === 'auth/popup-blocked') {
        setAuthError(
          'El navegador bloqueó la ventana de inicio de sesión. Permite ventanas emergentes e inténtalo de nuevo.'
        );
        return;
      }
      setAuthError('No fue posible iniciar sesión con Google. Inténtalo nuevamente.');
    }
  };

  const logOut = async () => {
    setActiveSchoolId(null);
    await signOut(auth);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        isSuperAdmin,
        memberships,
        activeSchoolId,
        setActiveSchoolId,
        activeMembership,
        isSchoolAdmin,
        isSchoolStaff,
        refreshMemberships,
        authError,
        signInWithGoogle,
        logOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
}
