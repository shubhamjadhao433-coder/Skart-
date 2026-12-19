"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FUNCTIONS_REGION = exports.BOOTSTRAP_ADMIN_EMAIL = exports.SKART_FIRESTORE_DATABASE_ID = exports.SKART_PROJECT_ID = void 0;
exports.getAdminApp = getAdminApp;
exports.getAdminDb = getAdminDb;
const admin = require("firebase-admin");
const firestore_1 = require("firebase-admin/firestore");
/**
 * Shared Firebase Admin SDK initializer for SKART Cloud Functions.
 *
 * CRITICAL: Passes explicit non-default Firestore database ID
 * (`ai-studio-skart-8b545c61-e9b4-4b03-8b8c-15582ab2b248`) so production
 * Cloud Functions NEVER read or write the wrong `(default)` database.
 */
exports.SKART_PROJECT_ID = process.env.SKART_FIREBASE_PROJECT_ID?.trim() || 'gen-lang-client-0899325634';
exports.SKART_FIRESTORE_DATABASE_ID = process.env.SKART_FIRESTORE_DATABASE_ID?.trim() ||
    'ai-studio-skart-8b545c61-e9b4-4b03-8b8c-15582ab2b248';
exports.BOOTSTRAP_ADMIN_EMAIL = 'shubhamjadhao433@gmail.com';
exports.FUNCTIONS_REGION = 'asia-south1';
let cachedDb = null;
function getAdminApp() {
    if (!admin.apps.length) {
        admin.initializeApp({ projectId: exports.SKART_PROJECT_ID });
    }
    return admin.app();
}
function getAdminDb() {
    if (!cachedDb) {
        const app = getAdminApp();
        cachedDb =
            exports.SKART_FIRESTORE_DATABASE_ID && exports.SKART_FIRESTORE_DATABASE_ID !== '(default)'
                ? (0, firestore_1.getFirestore)(app, exports.SKART_FIRESTORE_DATABASE_ID)
                : (0, firestore_1.getFirestore)(app);
    }
    return cachedDb;
}
//# sourceMappingURL=firebaseAdmin.js.map