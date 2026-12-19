// ============================================================================
// FIREBASE AUTHENTICATION CLIENT WRAPPER (SPARK-ONLY)
// Supports:
//   - Google Sign-In (popup with select_account prompt & cancellation handling)
//   - Email & Password Login / Registration
//   - Password Reset emails (Forgot Password)
//   - Cross-provider Account Linking (Email/Password <-> Google)
//   - Non-disruptive Admin provisioning of new Email/Password accounts via secondary app
// ============================================================================

import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  linkWithCredential,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type AuthError,
  type OAuthCredential,
  type User as FirebaseUser,
} from 'firebase/auth';
import { getPendingFirebaseHandles, withSecondaryAuthApp } from './firebase';

export type GoogleSignInOutcome =
  | { status: 'SUCCESS'; user: FirebaseUser; email: string; displayName: string; uid: string }
  | { status: 'CANCELLED' }
  | {
      status: 'NEEDS_LINKING';
      email: string;
      pendingCredential: OAuthCredential;
      message: string;
    };

export function isFirebaseAuthReady(): boolean {
  const { auth, status } = getPendingFirebaseHandles();
  return Boolean(auth && status.isConfigured);
}

function getAuthOrThrow() {
  const { auth, status } = getPendingFirebaseHandles();
  if (!auth || !status.isConfigured) {
    throw new Error('Firebase Authentication is not configured in this environment.');
  }
  return auth;
}

export function mapFirebaseAuthError(err: unknown): {
  code: string;
  message: string;
} {
  const authErr = err as Partial<AuthError> | undefined;
  const code = typeof authErr?.code === 'string' ? authErr.code : 'unknown';

  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return { code, message: 'Google sign-in was cancelled.' };
    case 'auth/popup-blocked':
      return {
        code,
        message: 'Sign-in popup was blocked by your browser. Allow popups for this site and try again.',
      };
    case 'auth/unauthorized-domain':
      return {
        code,
        message:
          'This domain is not authorized in Firebase Authentication yet. Ask the Administrator to add it under Authentication -> Settings -> Authorized domains.',
      };
    case 'auth/operation-not-allowed':
      return {
        code,
        message:
          'This sign-in provider is not enabled yet in Firebase Console (Authentication -> Sign-in method).',
      };
    case 'auth/email-already-in-use':
      return {
        code,
        message:
          'An account with this email already exists. Sign in with your password or Continue with Google.',
      };
    case 'auth/invalid-email':
      return { code, message: 'Please enter a valid email address.' };
    case 'auth/weak-password':
      return { code, message: 'Password must be at least 8 characters with a strong mix of characters.' };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return { code, message: 'Invalid email or password.' };
    case 'auth/too-many-requests':
      return {
        code,
        message: 'Too many sign-in attempts. Please wait a moment or reset your password.',
      };
    case 'auth/user-disabled':
      return {
        code,
        message: 'This account has been disabled by an Administrator.',
      };
    case 'auth/account-exists-with-different-credential':
      return {
        code,
        message:
          'An account already exists with this email using Email & Password. Sign in with your password below to link Google Sign-In.',
      };
    case 'auth/network-request-failed':
      return {
        code,
        message:
          'Connection to the authentication service was interrupted. Please check your internet connection and try again.',
      };
    case 'auth/internal-error':
      return {
        code,
        message:
          'A temporary authentication error occurred. Please wait a moment and try signing in again.',
      };
    case 'auth/web-storage-unsupported':
      return {
        code,
        message:
          'Your browser blocked session storage needed for sign-in. Enable cookies/storage and reload.',
      };
    case 'auth/credential-already-in-use':
      return {
        code,
        message: 'This Google account is already linked to another user profile.',
      };
    default:
      return {
        code,
        message:
          err instanceof Error && err.message
            ? err.message
            : 'Authentication could not be completed. Please try again.',
      };
  }
}

export async function signInWithGooglePopup(): Promise<GoogleSignInOutcome> {
  const auth = getAuthOrThrow();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const result = await signInWithPopup(auth, provider);
    return {
      status: 'SUCCESS',
      user: result.user,
      email: result.user.email ?? '',
      displayName: result.user.displayName ?? '',
      uid: result.user.uid,
    };
  } catch (err) {
    const mapped = mapFirebaseAuthError(err);
    if (
      mapped.code === 'auth/popup-closed-by-user' ||
      mapped.code === 'auth/cancelled-popup-request'
    ) {
      return { status: 'CANCELLED' };
    }

    if (mapped.code === 'auth/account-exists-with-different-credential') {
      const authErr = err as AuthError & { customData?: { email?: string } };
      const pendingCredential = GoogleAuthProvider.credentialFromError(authErr);
      const email = typeof authErr.customData?.email === 'string' ? authErr.customData.email : '';
      if (pendingCredential && email) {
        return {
          status: 'NEEDS_LINKING',
          email,
          pendingCredential,
          message: mapped.message,
        };
      }
    }

    throw Object.assign(new Error(mapped.message), { code: mapped.code });
  }
}

export async function signInWithEmailPasswordFirebase(
  email: string,
  password: string,
  pendingGoogleCredential?: OAuthCredential | null
): Promise<{ user: FirebaseUser; uid: string; email: string; displayName: string }> {
  const auth = getAuthOrThrow();
  let cred;
  try {
    cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  } catch (firstErr) {
    const firstCode = (firstErr as Partial<AuthError> | undefined)?.code;
    if (firstCode === 'auth/network-request-failed' || firstCode === 'auth/internal-error') {
      await new Promise((resolve) => setTimeout(resolve, 450));
      cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    } else {
      throw firstErr;
    }
  }
  if (pendingGoogleCredential) {
    try {
      await linkWithCredential(cred.user, pendingGoogleCredential);
    } catch {
      // Ignore if already linked to the same provider
    }
  }
  return {
    user: cred.user,
    uid: cred.user.uid,
    email: cred.user.email ?? email.trim().toLowerCase(),
    displayName: cred.user.displayName ?? '',
  };
}

export async function registerWithEmailPasswordFirebase(
  email: string,
  password: string,
  fullName: string
): Promise<{ user: FirebaseUser; uid: string; email: string; displayName: string }> {
  const auth = getAuthOrThrow();
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (fullName.trim()) {
    await updateProfile(cred.user, { displayName: fullName.trim() });
  }
  return {
    user: cred.user,
    uid: cred.user.uid,
    email: cred.user.email ?? email.trim().toLowerCase(),
    displayName: fullName.trim(),
  };
}

/**
 * Provisions a Firebase Auth Email/Password user via a secondary FirebaseApp
 * so the active Admin stays signed in. Note: on Firebase Spark without Admin SDK,
 * changing or deleting existing Firebase Auth credentials for another user requires
 * sending a password reset email or managing them in Firebase Console Authentication.
 */
export async function provisionAuthUserViaSecondaryApp(
  email: string,
  password: string,
  fullName: string
): Promise<{ uid: string; email: string }> {
  return withSecondaryAuthApp(async (secondaryAuth) => {
    try {
      const cred = await createUserWithEmailAndPassword(
        secondaryAuth,
        email.trim().toLowerCase(),
        password
      );
      if (fullName.trim()) {
        await updateProfile(cred.user, { displayName: fullName.trim() });
      }
      const result = {
        uid: cred.user.uid,
        email: cred.user.email ?? email.trim().toLowerCase(),
      };
      await signOut(secondaryAuth);
      return result;
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      throw new Error(mapped.message);
    }
  });
}

export async function sendFirebasePasswordReset(email: string): Promise<void> {
  const auth = getAuthOrThrow();
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signOutFirebaseClient(): Promise<void> {
  const { auth } = getPendingFirebaseHandles();
  if (auth) {
    try {
      await signOut(auth);
    } catch {
      // Ignore client signOut errors
    }
  }
}
