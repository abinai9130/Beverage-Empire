// @ts-expect-error External CDN ESM module intercepted by offline E2E stubs and loaded in production
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
// @ts-expect-error External CDN ESM module intercepted by offline E2E stubs and loaded in production
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import {
  getFirestore,
  doc,
  setDoc,
  onSnapshot,
  collection,
  query,
  where,
// @ts-expect-error External CDN ESM module intercepted by offline E2E stubs and loaded in production
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';
import { apiUrl } from './api';
import type { AppConfig, FirebaseUserLike } from './types';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationTypeValue = (typeof OperationType)[keyof typeof OperationType];

export interface FirebaseBundle {
  app: unknown;
  auth: { currentUser: FirebaseUserLike | null } & Record<string, unknown>;
  db: unknown;
  config: AppConfig;
}

let initPromise: Promise<FirebaseBundle> | null = null;
let authInstance: FirebaseBundle['auth'] | null = null;

function ensureLocalhostForAuth(): boolean {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return true;
  }
  return false;
}

export async function getFirebase(): Promise<FirebaseBundle> {
  if (!initPromise) {
    initPromise = (async () => {
      const res = await fetch(apiUrl('/api/config'), { cache: 'no-store' });
      if (!res.ok) throw new Error('Unable to load application configuration.');
      const config = (await res.json()) as AppConfig;
      const app = initializeApp(config);
      const auth = getAuth(app) as FirebaseBundle['auth'];
      const db = getFirestore(app, config.firestoreDatabaseId);
      authInstance = auth;
      return { app, auth, db, config };
    })();
  }
  return initPromise;
}

export function handleFirestoreError(error: unknown, operationType: OperationTypeValue, path: string): never {
  const u = authInstance?.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid ?? null,
      email: u?.email ?? null,
      emailVerified: u?.emailVerified ?? null,
      isAnonymous: u?.isAnonymous ?? null,
      tenantId: u?.tenantId ?? null,
      providerInfo:
        u?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isEmbeddedFrame(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function signInWithGoogle(): Promise<{ redirected: boolean; user: FirebaseUserLike | null }> {
  if (ensureLocalhostForAuth()) {
    return { redirected: true, user: null };
  }
  const { auth } = await getFirebase();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = (await signInWithPopup(auth, provider)) as { user: FirebaseUserLike };
    return { redirected: false, user: result.user };
  } catch (err: unknown) {
    const e = err as { code?: string; message?: string };
    const code = e?.code || '';
    const needsExternal =
      isEmbeddedFrame() ||
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain';
    if (needsExternal) {
      const wrapped = new Error(
        code === 'auth/unauthorized-domain'
          ? 'Sign-in domain is still propagating. Please reload in a moment or open in a new tab.'
          : 'Sign-in popup was blocked or closed. Open this page in a browser tab to sign in with Google.'
      ) as Error & { code?: string; openInBrowserUrl?: string };
      wrapped.code = code;
      wrapped.openInBrowserUrl = window.location.href;
      throw wrapped;
    }
    throw err;
  }
}

export async function signOutUser(): Promise<void> {
  const { auth } = await getFirebase();
  await signOut(auth);
}

export async function getIdToken(forceRefresh = false): Promise<string | null> {
  const { auth } = await getFirebase();
  if (!auth.currentUser) return null;
  return auth.currentUser.getIdToken(forceRefresh);
}

export async function authedFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const token = await getIdToken();
  if (!token) {
    const err = new Error('Please sign in with Google to continue.') as Error & { status?: number };
    err.status = 401;
    throw err;
  }
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(apiUrl(url), { ...options, headers });
}

export { onAuthStateChanged, doc, setDoc, onSnapshot, collection, query, where };
