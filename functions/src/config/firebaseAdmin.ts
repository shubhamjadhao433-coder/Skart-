import * as admin from 'firebase-admin';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

/**
 * Shared Firebase Admin SDK initializer for SKART Cloud Functions.
 *
 * CRITICAL: Passes explicit non-default Firestore database ID
 * (`ai-studio-skart-8b545c61-e9b4-4b03-8b8c-15582ab2b248`) so production
 * Cloud Functions NEVER read or write the wrong `(default)` database.
 */
export const SKART_PROJECT_ID =
  process.env.SKART_FIREBASE_PROJECT_ID?.trim() || 'gen-lang-client-0899325634';
export const SKART_FIRESTORE_DATABASE_ID =
  process.env.SKART_FIRESTORE_DATABASE_ID?.trim() ||
  'ai-studio-skart-8b545c61-e9b4-4b03-8b8c-15582ab2b248';
export const BOOTSTRAP_ADMIN_EMAIL = 'shubhamjadhao433@gmail.com';
export const FUNCTIONS_REGION = 'asia-south1';

let cachedDb: Firestore | null = null;

export function getAdminApp(): admin.app.App {
  if (!admin.apps.length) {
    admin.initializeApp({ projectId: SKART_PROJECT_ID });
  }
  return admin.app();
}

export function getAdminDb(): Firestore {
  if (!cachedDb) {
    const app = getAdminApp();
    cachedDb =
      SKART_FIRESTORE_DATABASE_ID && SKART_FIRESTORE_DATABASE_ID !== '(default)'
        ? getFirestore(app, SKART_FIRESTORE_DATABASE_ID)
        : getFirestore(app);
  }
  return cachedDb;
}
