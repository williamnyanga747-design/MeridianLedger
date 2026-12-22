import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

// In-memory only session token for username/password logins (never stored in localStorage/sessionStorage).
let memorySessionToken: string | null = null;

export function setCustomSessionToken(token: string | null) {
  memorySessionToken = token;
}

export function getCustomSessionToken(): string | null {
  return memorySessionToken;
}

export class PendingVerificationError extends Error {
  code = 'PENDING_COMPANY_VERIFICATION' as const;
  pendingSubscription: Record<string, unknown>;
  constructor(message: string, pendingSubscription: Record<string, unknown>) {
    super(message);
    this.name = 'PendingVerificationError';
    this.pendingSubscription = pendingSubscription;
  }
}

export async function loginWithUsernamePassword(identifier: string, password: string) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: identifier.trim(), password }),
  });
  const json = await res.json();
  if (!res.ok) {
    if (res.status === 403 && json?.code === 'PENDING_COMPANY_VERIFICATION' && json?.pendingSubscription) {
      throw new PendingVerificationError(
        json.error || 'Subscription payment verification required.',
        json.pendingSubscription as Record<string, unknown>,
      );
    }
    throw new Error(json.error || 'Invalid username or password.');
  }
  memorySessionToken = json.token as string;
  return json as { token: string; user: Record<string, unknown> };
}

export const signInWithGoogle = () => {
  memorySessionToken = null;
  return signInWithPopup(auth, googleAuthProvider);
};

export async function signUpWithEmailPassword(
  email: string,
  password: string,
  displayName: string,
) {
  memorySessionToken = null;
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (displayName.trim()) {
    await updateProfile(credential.user, { displayName: displayName.trim() });
    await credential.user.getIdToken(true);
  }
  return credential;
}

export const signInWithEmailPassword = (email: string, password: string) => {
  memorySessionToken = null;
  return signInWithEmailAndPassword(auth, email.trim(), password);
};

export const logOut = async () => {
  const hadCustom = Boolean(memorySessionToken);
  memorySessionToken = null;
  if (hadCustom) {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors on stateless logout
    }
  }
  if (auth.currentUser) {
    await signOut(auth);
  }
};

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (memorySessionToken) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  } else {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) {
      throw new Error('User must be signed in.');
    }
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
