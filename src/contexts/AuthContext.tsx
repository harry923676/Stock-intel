import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  buildUserProfilePayload,
  createDeduplicatedRunner,
  hasProfileChanged,
  isPermissionDeniedError,
  mapProfileSyncError,
} from '../lib/profileSync';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  signingIn: boolean;
  profileSyncing: boolean;
  authError: string | null;
  profileSyncError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  retryProfileSync: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// Module-level deduplicator ensures overlapping auth events or React StrictMode mounts
// never race two concurrent getDoc -> setDoc creates for the same user UID.
const profileSyncRunner = createDeduplicatedRunner();

async function upsertUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);

  let tokenEmail: string | null = null;
  try {
    const tokenResult = await user.getIdTokenResult();
    if (typeof tokenResult.claims.email === 'string') {
      tokenEmail = tokenResult.claims.email;
    }
    if (tokenResult.claims.email_verified === false) {
      throw new Error('Your Google account email must be verified to sync cloud data.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('must be verified')) {
      throw err;
    }
    // Fall back to user.email when token claims cannot be read locally.
  }

  const payload = buildUserProfilePayload({
    uid: user.uid,
    displayName: user.displayName,
    email: user.email,
    tokenEmail,
    photoURL: user.photoURL,
  });
  if (!payload) return;

  const mutableFields = {
    displayName: payload.displayName,
    email: payload.email,
    photoURL: payload.photoURL,
  };

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!snap.exists()) {
    try {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    } catch (err) {
      // If another tab or device created the profile milliseconds earlier,
      // re-read once and fall through to a targeted update instead of failing.
      if (isPermissionDeniedError(err)) {
        try {
          const retrySnap = await getDoc(ref);
          if (retrySnap.exists()) {
            if (!hasProfileChanged(retrySnap.data(), mutableFields)) return;
            await updateDoc(ref, {
              ...mutableFields,
              updatedAt: serverTimestamp(),
            });
            return;
          }
        } catch (retryErr) {
          handleFirestoreError(retryErr, OperationType.UPDATE, path);
        }
      }
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  if (!hasProfileChanged(snap.data(), mutableFields)) {
    return;
  }

  try {
    await updateDoc(ref, {
      ...mutableFields,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

function mapAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return '';
  }
  if (code === 'auth/popup-blocked') {
    return 'Browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not authorized in Firebase Authentication yet. Add it under Authentication → Settings → Authorized domains.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while signing in with Google. Please check your connection.';
  }
  if (err instanceof Error && err.message.trim().startsWith('{')) {
    return mapProfileSyncError(err);
  }
  return err instanceof Error ? err.message : 'Google sign-in failed. Please try again.';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [profileSyncing, setProfileSyncing] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [profileSyncError, setProfileSyncError] = useState<string | null>(null);
  const lastSyncedUidRef = useRef<string | null>(null);

  const syncUserProfile = useCallback(async (targetUser: User, force = false) => {
    if (!force && lastSyncedUidRef.current === targetUser.uid) {
      return;
    }
    setProfileSyncing(true);
    try {
      await profileSyncRunner.run(targetUser.uid, () => upsertUserProfile(targetUser));
      lastSyncedUidRef.current = targetUser.uid;
      setProfileSyncError(null);
    } catch (err) {
      setProfileSyncError(mapProfileSyncError(err));
    } finally {
      setProfileSyncing(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        void syncUserProfile(nextUser);
      } else {
        lastSyncedUidRef.current = null;
        setProfileSyncError(null);
      }
    });
    return unsubscribe;
  }, [syncUserProfile]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    setProfileSyncError(null);
    setSigningIn(true);
    try {
      // Profile sync is driven solely by onAuthStateChanged to prevent competing concurrent writes.
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = mapAuthError(err);
      if (msg) setAuthError(msg);
    } finally {
      setSigningIn(false);
    }
  }, []);

  const retryProfileSync = useCallback(async () => {
    const active = auth.currentUser ?? user;
    if (!active) return;
    setProfileSyncError(null);
    await syncUserProfile(active, true);
  }, [user, syncUserProfile]);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    setProfileSyncError(null);
    lastSyncedUidRef.current = null;
    try {
      await signOut(auth);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to sign out.');
    }
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
    setProfileSyncError(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authReady,
      signingIn,
      profileSyncing,
      authError,
      profileSyncError,
      signInWithGoogle,
      signOutUser,
      retryProfileSync,
      clearAuthError,
    }),
    [
      user,
      authReady,
      signingIn,
      profileSyncing,
      authError,
      profileSyncError,
      signInWithGoogle,
      signOutUser,
      retryProfileSync,
      clearAuthError,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
