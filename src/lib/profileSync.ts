import { MAX_DISPLAY_NAME, MAX_EMAIL, sanitizePhotoUrl } from './firestoreValidation';

export interface UserProfileFields {
  displayName: string;
  email: string;
  photoURL: string;
}

export interface UserProfileCreatePayload extends UserProfileFields {
  uid: string;
}

/**
 * Normalizes Google profile metadata so outgoing writes match
 * firebase-blueprint.json and firestore.rules verbatim.
 * Prefers the verified ID token email claim so exact equality against
 * request.auth.token.email never fails due to casing or stale profile fields.
 */
export function buildUserProfilePayload(input: {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  tokenEmail?: string | null;
  photoURL?: string | null;
}): UserProfileCreatePayload | null {
  const uid = input.uid.trim();
  const rawEmail = (input.tokenEmail ?? input.email ?? '').trim();
  if (!uid || rawEmail.length < 3) return null;

  const email = rawEmail.slice(0, MAX_EMAIL);
  const fallbackName = email.split('@')[0] || 'Investor';
  const displayName = (input.displayName?.trim() || fallbackName).slice(0, MAX_DISPLAY_NAME);
  const photoURL = sanitizePhotoUrl(input.photoURL);

  return {
    uid,
    displayName,
    email,
    photoURL,
  };
}

/**
 * Returns true only when mutable profile fields differ from the stored document,
 * skipping redundant updates on every reload to conserve write quota.
 */
export function hasProfileChanged(
  existing: Partial<Record<string, unknown>> | null | undefined,
  next: UserProfileFields
): boolean {
  if (!existing) return true;
  const curName = typeof existing.displayName === 'string' ? existing.displayName : '';
  const curEmail = typeof existing.email === 'string' ? existing.email : '';
  const curPhoto = typeof existing.photoURL === 'string' ? existing.photoURL : '';
  return curName !== next.displayName || curEmail !== next.email || curPhoto !== next.photoURL;
}

/**
 * Detects Firestore permission-denied failures across SDK errors and
 * JSON-wrapped handleFirestoreError messages.
 */
export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return typeof err === 'string' && /permission[-_\s]?denied|insufficient permissions/i.test(err);
  }
  const code = 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
  if (code.includes('permission-denied')) return true;
  const message = 'message' in err ? String((err as { message?: unknown }).message ?? '') : '';
  return /permission[-_\s]?denied|insufficient permissions/i.test(message);
}

/**
 * Converts structured Firestore or Auth sync errors into plain-language UI copy.
 * Raw diagnostic JSON must remain in console logs, never in end-user banners.
 */
export function mapProfileSyncError(err: unknown): string {
  if (isPermissionDeniedError(err)) {
    return 'Signed in, but cloud profile sync was blocked by permissions. Click Retry Sync or sign out and back in.';
  }
  if (err instanceof Error) {
    const trimmed = err.message.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed) as { error?: string };
        if (parsed.error && /permission|insufficient/i.test(parsed.error)) {
          return 'Signed in, but cloud profile sync was blocked by permissions. Click Retry Sync or sign out and back in.';
        }
        if (parsed.error && /offline|network|unavailable/i.test(parsed.error)) {
          return 'Signed in, but could not reach cloud sync right now. Check your connection and retry.';
        }
      } catch {
        // Fall through to generic message
      }
      return 'Signed in, but could not sync your profile right now. Click Retry Sync to try again.';
    }
    if (/offline|network|unavailable/i.test(trimmed)) {
      return 'Signed in, but could not reach cloud sync right now. Check your connection and retry.';
    }
  }
  return 'Signed in, but could not sync your profile right now. Click Retry Sync to try again.';
}

/**
 * Serializes and deduplicates async tasks per key (e.g. Firebase UID) so
 * overlapping auth callbacks never issue competing first-time creates.
 */
export function createDeduplicatedRunner() {
  const inFlight = new Map<string, Promise<void>>();
  return {
    run(key: string, task: () => Promise<void>): Promise<void> {
      const existing = inFlight.get(key);
      if (existing) return existing;
      const promise = task().finally(() => {
        if (inFlight.get(key) === promise) {
          inFlight.delete(key);
        }
      });
      inFlight.set(key, promise);
      return promise;
    },
    isRunning(key: string): boolean {
      return inFlight.has(key);
    },
  };
}
