import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import {
  getFirestore,
  doc,
  setDoc,
  onSnapshot,
  collection,
  query,
  where,
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';
import { apiUrl } from './api.js';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

let initPromise = null;
let authInstance = null;
let dbInstance = null;
let appInstance = null;

function ensureLocalhostForAuth() {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return true;
  }
  return false;
}

export async function getFirebase() {
  if (!initPromise) {
    initPromise = (async () => {
      const res = await fetch(apiUrl('/api/config'), { cache: 'no-store' });
      if (!res.ok) throw new Error('Unable to load application configuration.');
      const config = await res.json();
      appInstance = initializeApp(config);
      authInstance = getAuth(appInstance);
      dbInstance = getFirestore(appInstance, config.firestoreDatabaseId);
      return { app: appInstance, auth: authInstance, db: dbInstance, config };
    })();
  }
  return initPromise;
}

export function handleFirestoreError(error, operationType, path) {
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
      providerInfo: u?.providerData?.map((p) => ({
        providerId: p.providerId,
        email: p.email,
      })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isEmbeddedFrame() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function signInWithGoogle() {
  if (ensureLocalhostForAuth()) {
    return { redirected: true, user: null };
  }
  const { auth } = await getFirebase();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(auth, provider);
    return { redirected: false, user: result.user };
  } catch (err) {
    const code = err?.code || '';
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
      );
      wrapped.code = code;
      wrapped.openInBrowserUrl = window.location.href;
      throw wrapped;
    }
    throw err;
  }
}

export async function signOutUser() {
  const { auth } = await getFirebase();
  await signOut(auth);
}

export async function getIdToken(forceRefresh = false) {
  const { auth } = await getFirebase();
  if (!auth.currentUser) return null;
  return auth.currentUser.getIdToken(forceRefresh);
}

export async function authedFetch(url, options = {}) {
  const token = await getIdToken();
  if (!token) {
    const err = new Error('Please sign in with Google to continue.');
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

export {
  onAuthStateChanged,
  doc,
  setDoc,
  onSnapshot,
  collection,
  query,
  where,
};
