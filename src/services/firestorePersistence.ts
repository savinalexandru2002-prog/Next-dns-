import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../lib/firebase';
import type { TimeRangeOption } from '../types/nextdns';

export interface StoredUserPreferences {
  preferredTheme: 'light' | 'dark';
  defaultTimeRange: TimeRangeOption;
}

export interface StoredAiRun {
  id: string;
  ownerId: string;
  profileId: string;
  profileName: string;
  preset: 'echilibrat' | 'fortareata' | 'familie';
  aiPolicy: 'allow-known' | 'neutral' | 'block-all';
  overallStrategy: string;
  appliedCount: number;
  createdAt?: unknown;
}

export interface StoredSavedPreset {
  id: string;
  ownerId: string;
  title: string;
  goal: string;
  preset: 'echilibrat' | 'fortareata' | 'familie';
  aiPolicy: 'allow-known' | 'neutral' | 'block-all';
  createdAt?: unknown;
  updatedAt?: unknown;
}

function sanitizeId(raw: string, maxLen: number): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : 'default';
}

function clampText(raw: string, maxLen: number, fallback: string): string {
  const trimmed = raw.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : fallback;
}

export async function syncAuthenticatedUser(
  user: User,
  defaults: StoredUserPreferences
): Promise<StoredUserPreferences> {
  const userPath = `users/${user.uid}`;
  const privatePath = `users/${user.uid}/private/info`;

  try {
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);

    const safeName = clampText(user.displayName || 'Utilizator NextDNS', 120, 'Utilizator NextDNS');
    let activePrefs = defaults;

    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName: safeName,
        preferredTheme: defaults.preferredTheme,
        defaultTimeRange: defaults.defaultTimeRange,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const data = snap.data();
      activePrefs = {
        preferredTheme: data.preferredTheme === 'dark' ? 'dark' : 'light',
        defaultTimeRange:
          data.defaultTimeRange === '-1h' ||
          data.defaultTimeRange === '-24h' ||
          data.defaultTimeRange === '-7d' ||
          data.defaultTimeRange === '-30d'
            ? data.defaultTimeRange
            : defaults.defaultTimeRange,
      };
    }

    if (user.email) {
      const privateRef = doc(db, 'users', user.uid, 'private', 'info');
      const privateSnap = await getDoc(privateRef);
      const safeEmail = clampText(user.email, 254, 'user@example.com');
      if (!privateSnap.exists()) {
        await setDoc(privateRef, {
          uid: user.uid,
          email: safeEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (privateSnap.data().email !== safeEmail) {
        await updateDoc(privateRef, {
          email: safeEmail,
          updatedAt: serverTimestamp(),
        });
      }
    }

    return activePrefs;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${userPath} / ${privatePath}`);
  }
}

export async function saveUserPreferences(
  userId: string,
  displayName: string,
  prefs: StoredUserPreferences
): Promise<void> {
  const path = `users/${userId}`;
  try {
    const userRef = doc(db, 'users', userId);
    await updateDoc(userRef, {
      displayName: clampText(displayName, 120, 'Utilizator NextDNS'),
      preferredTheme: prefs.preferredTheme,
      defaultTimeRange: prefs.defaultTimeRange,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordAiRun(
  userId: string,
  run: Omit<StoredAiRun, 'id' | 'ownerId' | 'createdAt'>
): Promise<void> {
  const runId = sanitizeId(`run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, 128);
  const path = `users/${userId}/aiRuns/${runId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'aiRuns', runId), {
      id: runId,
      ownerId: userId,
      profileId: sanitizeId(run.profileId, 64),
      profileName: clampText(run.profileName, 120, 'Profil'),
      preset: run.preset,
      aiPolicy: run.aiPolicy,
      overallStrategy: clampText(run.overallStrategy, 2000, 'Configurare aplicată'),
      appliedCount: Math.max(0, Math.min(1000, Math.trunc(run.appliedCount))),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeAiRuns(
  userId: string,
  onData: (runs: StoredAiRun[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${userId}/aiRuns`;
  const q = query(
    collection(db, 'users', userId, 'aiRuns'),
    where('ownerId', '==', userId),
    orderBy('createdAt', 'desc')
  );

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as StoredAiRun);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function savePresetRecord(
  userId: string,
  preset: Omit<StoredSavedPreset, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const presetId = sanitizeId(`preset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, 128);
  const path = `users/${userId}/savedPresets/${presetId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'savedPresets', presetId), {
      id: presetId,
      ownerId: userId,
      title: clampText(preset.title, 100, 'Preset NextDNS'),
      goal: clampText(preset.goal, 600, 'Configurare optimă NextDNS'),
      preset: preset.preset,
      aiPolicy: preset.aiPolicy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeSavedPresets(
  userId: string,
  onData: (presets: StoredSavedPreset[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${userId}/savedPresets`;
  const q = query(
    collection(db, 'users', userId, 'savedPresets'),
    where('ownerId', '==', userId),
    orderBy('updatedAt', 'desc')
  );

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as StoredSavedPreset);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function deleteSavedPreset(userId: string, presetId: string): Promise<void> {
  const path = `users/${userId}/savedPresets/${presetId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'savedPresets', presetId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
