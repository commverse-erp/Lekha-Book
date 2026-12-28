import { getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
} from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function createFirestoreDb(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreDb();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function isFirestoreOfflineError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  return (
    code === 'unavailable' ||
    lower.includes('the client is offline') ||
    lower.includes('could not reach cloud firestore') ||
    lower.includes('failed to get document because the client is offline')
  );
}

export async function ensureFirestoreOnline(): Promise<void> {
  try {
    await enableNetwork(db);
  } catch {
    // Ignore; caller will handle connectivity errors
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await ensureFirestoreOnline();
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      console.warn('Firestore connection check: backend temporarily unreachable.');
      return false;
    }
    return true;
  }
}

export function isSyntheticStaffEmail(email?: string | null): boolean {
  return Boolean(email && email.toLowerCase().endsWith('@staff.lekhabooks.local'));
}

export function staffLoginIdToEmail(loginId: string): { normalizedLoginId: string; authEmail: string } {
  const raw = loginId.trim().toLowerCase();
  if (!raw) throw new Error('Please enter a Login ID or Email address.');
  if (raw.includes('@')) {
    return { normalizedLoginId: raw, authEmail: raw };
  }
  const clean = raw.replace(/[^a-z0-9._-]/g, '');
  if (clean.length < 3) {
    throw new Error('Login ID must be at least 3 characters (letters, numbers, dot, underscore, or hyphen).');
  }
  return {
    normalizedLoginId: clean,
    authEmail: `${clean}@staff.lekhabooks.local`,
  };
}

function formatStaffAuthError(error: unknown): string {
  const code = (error as { code?: string } | null)?.code || '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled yet in Firebase Console. Go to Authentication → Sign-in method → enable Email/Password.';
    case 'auth/email-already-in-use':
      return 'That Login ID or Email is already registered. Please choose a different one.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 6 characters (8+ with letters & numbers recommended).';
    case 'auth/invalid-email':
      return 'Please enter a valid Login ID or Email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid Login ID / Email or password.';
    case 'auth/user-disabled':
      return 'This staff account has been disabled.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Network error while contacting authentication server.';
    default:
      return error instanceof Error ? error.message : 'Authentication request failed.';
  }
}

export async function createStaffAuthAccount(
  loginId: string,
  password: string,
  displayName: string
): Promise<{ uid: string; authEmail: string; normalizedLoginId: string }> {
  const { normalizedLoginId, authEmail } = staffLoginIdToEmail(loginId);
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  const secondaryName = 'staff-provisioning';
  const secondaryApp =
    getApps().find((a) => a.name === secondaryName) || initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, authEmail, password);
    if (displayName.trim()) {
      await updateProfile(cred.user, { displayName: displayName.trim() });
    }
    return { uid: cred.user.uid, authEmail, normalizedLoginId };
  } catch (err) {
    throw new Error(formatStaffAuthError(err));
  } finally {
    await signOut(secondaryAuth).catch(() => undefined);
  }
}

export async function signInWithStaffCredentials(loginId: string, password: string) {
  const { authEmail } = staffLoginIdToEmail(loginId);
  try {
    return await signInWithEmailAndPassword(auth, authEmail, password);
  } catch (err) {
    throw new Error(formatStaffAuthError(err));
  }
}

export async function sendStaffPasswordReset(email: string): Promise<void> {
  if (isSyntheticStaffEmail(email)) {
    throw new Error('This account uses a username Login ID without a real email inbox. The staff member can change their password after signing in.');
  }
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (err) {
    throw new Error(formatStaffAuthError(err));
  }
}

export async function changeOwnPassword(currentPassword: string, newPassword: string): Promise<void> {
  const u = auth.currentUser;
  if (!u || !u.email) throw new Error('You must be signed in to change your password.');
  if (newPassword.length < 6) throw new Error('New password must be at least 6 characters long.');
  try {
    const cred = EmailAuthProvider.credential(u.email, currentPassword);
    await reauthenticateWithCredential(u, cred);
    await updatePassword(u, newPassword);
  } catch (err) {
    throw new Error(formatStaffAuthError(err));
  }
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  return signOut(auth);
}

export { firebaseConfig };
