import { Component, createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import {
  deleteSavedPreset,
  recordAiRun,
  savePresetRecord,
  saveUserPreferences,
  subscribeAiRuns,
  subscribeSavedPresets,
  syncAuthenticatedUser,
} from '../services/firestorePersistence';
import type {
  StoredAiRun,
  StoredSavedPreset,
  StoredUserPreferences,
} from '../services/firestorePersistence';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  aiRuns: StoredAiRun[];
  savedPresets: StoredSavedPreset[];
  signInWithGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  persistPreferences: (prefs: StoredUserPreferences) => Promise<void>;
  persistAiRun: (run: Omit<StoredAiRun, 'id' | 'ownerId' | 'createdAt'>) => Promise<void>;
  persistPreset: (
    preset: Omit<StoredSavedPreset, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  removePreset: (presetId: string) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

interface FirebaseProviderProps {
  children: ReactNode;
  currentTheme: 'light' | 'dark';
  currentTimeRange: StoredUserPreferences['defaultTimeRange'];
  onLoadPreferences?: (prefs: StoredUserPreferences) => void;
}

export function FirebaseProvider({
  children,
  currentTheme,
  currentTimeRange,
  onLoadPreferences,
}: FirebaseProviderProps) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [aiRuns, setAiRuns] = useState<StoredAiRun[]>([]);
  const [savedPresets, setSavedPresets] = useState<StoredSavedPreset[]>([]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setAuthError(null);

      if (nextUser) {
        try {
          const loaded = await syncAuthenticatedUser(nextUser, {
            preferredTheme: currentTheme,
            defaultTimeRange: currentTimeRange,
          });
          onLoadPreferences?.(loaded);
        } catch (err) {
          setAuthError(
            err instanceof Error ? err.message : 'Nu am putut sincroniza profilul Firestore.'
          );
        }
      } else {
        setAiRuns([]);
        setSavedPresets([]);
      }
    });

    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Attach Firestore realtime listeners ONLY when auth is ready and user is authenticated
  useEffect(() => {
    if (!authReady || !user) return;

    const unsubRuns = subscribeAiRuns(
      user.uid,
      (runs) => setAiRuns(runs),
      (err) => setAuthError(err.message)
    );
    const unsubPresets = subscribeSavedPresets(
      user.uid,
      (presets) => setSavedPresets(presets),
      (err) => setAuthError(err.message)
    );

    return () => {
      unsubRuns();
      unsubPresets();
    };
  }, [authReady, user]);

  const signInWithGoogle = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Autentificarea Google a eșuat.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const signOutGoogle = async () => {
    setAuthBusy(true);
    try {
      await signOut(auth);
    } finally {
      setAuthBusy(false);
    }
  };

  const persistPreferences = async (prefs: StoredUserPreferences) => {
    if (!user) return;
    await saveUserPreferences(user.uid, user.displayName || 'Utilizator NextDNS', prefs);
  };

  const persistAiRun = async (run: Omit<StoredAiRun, 'id' | 'ownerId' | 'createdAt'>) => {
    if (!user) return;
    await recordAiRun(user.uid, run);
  };

  const persistPreset = async (
    preset: Omit<StoredSavedPreset, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => {
    if (!user) return;
    await savePresetRecord(user.uid, preset);
  };

  const removePreset = async (presetId: string) => {
    if (!user) return;
    await deleteSavedPreset(user.uid, presetId);
  };

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        authBusy,
        authError,
        aiRuns,
        savedPresets,
        signInWithGoogle,
        signOutGoogle,
        persistPreferences,
        persistAiRun,
        persistPreset,
        removePreset,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase() {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'A apărut o eroare neașteptată.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
          <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Eroare de aplicație
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
            >
              Reîncarcă aplicația
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
