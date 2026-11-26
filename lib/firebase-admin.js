/**
 * lib/firebase-admin.js
 *
 * Shared Firebase Admin SDK singleton.
 * Supports Auth, Firestore, and Realtime Database.
 *
 * SECURITY: Credentials are read exclusively from the
 * FIREBASE_SERVICE_ACCOUNT_JSON Vercel environment variable.
 */

import { initializeApp, getApps, getApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const DEFAULT_DATABASE_URL =
  process.env.FIREBASE_DATABASE_URL ||
  process.env.VITE_FIREBASE_DATABASE_URL ||
  'https://kcet-app-c0457-default-rtdb.asia-southeast1.firebasedatabase.app';

/**
 * Initialise the Firebase Admin SDK once.
 * Subsequent calls return the existing app.
 * @returns {import('firebase-admin/app').App}
 */
export function initAdmin() {
  if (getApps().length > 0) {
    return getApp();
  }

  const serviceAccountJson =
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY;

  if (!serviceAccountJson) {
    console.warn(
      '[firebase-admin] FIREBASE_SERVICE_ACCOUNT_JSON not set. Initializing default app.'
    );
    return initializeApp({
      databaseURL: DEFAULT_DATABASE_URL,
    });
  }

  let serviceAccount;
  try {
    serviceAccount =
      typeof serviceAccountJson === 'object'
        ? serviceAccountJson
        : JSON.parse(serviceAccountJson);
    if (serviceAccount.private_key) {
      serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
    }
  } catch (err) {
    console.error('[firebase-admin] JSON parse error:', err.message);
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON. Ensure the value is the complete service-account JSON object.'
    );
  }

  return initializeApp({
    credential: cert(serviceAccount),
    databaseURL: DEFAULT_DATABASE_URL,
  });
}

/**
 * Returns the Firebase Admin Auth instance.
 * @returns {Promise<import('firebase-admin/auth').Auth>}
 */
export async function getAdminAuth() {
  initAdmin();
  const { getAuth } = await import('firebase-admin/auth');
  return getAuth();
}

/**
 * Returns the Firebase Admin Firestore instance.
 * @returns {import('firebase-admin/firestore').Firestore}
 */
export function getAdminFirestore() {
  initAdmin();
  return getFirestore();
}

/**
 * Returns the Firebase Admin Realtime Database instance.
 * @returns {Promise<import('firebase-admin/database').Database>}
 */
export async function getAdminDatabase() {
  const app = initAdmin();
  const { getDatabase } = await import('firebase-admin/database');
  return getDatabase(app);
}
