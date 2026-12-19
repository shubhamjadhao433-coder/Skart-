import * as crypto from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getServerIntegrationStatuses } from './config/secrets';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  FUNCTIONS_REGION,
  getAdminDb,
} from './config/firebaseAdmin';
import { verifyWebhookSignature } from './cjCore';

/**
 * Cloud Functions — SKART Multi-Supplier & Admin Backend (Phase 5G)
 *
 * SECURITY:
 * - All production supplier API calls execute server-side in Cloud Functions.
 * - Uses explicit SKART Firestore database ID (`getAdminDb()`).
 * - No plaintext API keys are stored in Firestore or returned to clients.
 * - Webhook signatures are verified with HMAC-SHA256 + timingSafeEqual.
 * - Duplicate supplier orders are blocked via idempotencyKey lookup.
 * - Placeholder adapters honestly reject until authorized credentials are configured.
 */

export { verifyWebhookSignature };

const CALLABLE_OPTS = { region: FUNCTIONS_REGION, maxInstances: 10 };

async function assertVerifiedAdmin(request: {
  auth?: { uid: string; token: { email?: string; email_verified?: boolean } };
}): Promise<{ uid: string; email: string }> {
  if (!request.auth || request.auth.token.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Verified admin sign-in required.');
  }
  const email = request.auth.token.email ?? '';
  const adminSnap = await getAdminDb().doc(`admins/${request.auth.uid}`).get();
  if (!adminSnap.exists && email !== BOOTSTRAP_ADMIN_EMAIL) {
    throw new HttpsError('permission-denied', 'Admin role required.');
  }
  return { uid: request.auth.uid, email };
}

const ALLOWED_STATUS_TRANSITIONS: Record<string, string[]> = {
  pending_verification: ['awaiting_fulfilment', 'cancelled'],
  awaiting_fulfilment: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: ['return_requested'],
  cancelled: [],
  return_requested: ['cancelled'],
};

async function writeApiLog(entry: {
  supplierId: string;
  operation: string;
  status: 'ok' | 'warning' | 'error' | 'blocked';
  errorCode: string;
  message: string;
}): Promise<void> {
  const safeSupplierId = entry.supplierId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || 'unknown';
  const logId = `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  await getAdminDb().doc(`apiLogs/${logId}`).set({
    supplierId: safeSupplierId,
    operation: entry.operation.slice(0, 80),
    status: entry.status,
    errorCode: entry.errorCode.slice(0, 60),
    message: entry.message.slice(0, 400),
    timestamp: FieldValue.serverTimestamp(),
  });
}

export const verifyAdminSession = onCall(CALLABLE_OPTS, async (request) => {
  const { uid, email } = await assertVerifiedAdmin(request);
  return {
    authorized: true,
    uid,
    email,
    checkedAt: new Date().toISOString(),
  };
});

export const getDashboardSummaryAdmin = onCall(CALLABLE_OPTS, async (request) => {
  await assertVerifiedAdmin(request);
  const db = getAdminDb();

  const [productsSnap, categoriesSnap, usersSnap, ordersSnap] = await Promise.all([
    db.collection('products').limit(500).get(),
    db.collection('categories').limit(100).get(),
    db.collection('users').limit(500).get(),
    db.collection('orders').limit(500).get(),
  ]);

  let activeProducts = 0;
  productsSnap.forEach((docSnap) => {
    if (docSnap.data().isActive === true) activeProducts += 1;
  });

  let totalCustomers = 0;
  usersSnap.forEach((docSnap) => {
    if (docSnap.data().role === 'customer') totalCustomers += 1;
  });

  let pendingOrders = 0;
  let cancelledOrders = 0;
  let verifiedPaidRevenue = 0;
  let verifiedPaidOrderCount = 0;

  ordersSnap.forEach((docSnap) => {
    const d = docSnap.data();
    if (d.orderStatus === 'pending_verification' || d.orderStatus === 'awaiting_fulfilment') {
      pendingOrders += 1;
    }
    if (d.orderStatus === 'cancelled') {
      cancelledOrders += 1;
    }
    if (d.paymentStatus === 'paid' && d.serverVerified === true && typeof d.totalAmount === 'number') {
      verifiedPaidRevenue += d.totalAmount;
      verifiedPaidOrderCount += 1;
    }
  });

  return {
    totalProducts: productsSnap.size,
    activeProducts,
    totalCategories: categoriesSnap.size,
    totalCustomers,
    totalOrders: ordersSnap.size,
    pendingOrders,
    cancelledOrders,
    verifiedPaidRevenue,
    verifiedPaidOrderCount,
    computedAt: new Date().toISOString(),
  };
});

export const updateOrderStatusAdmin = onCall(CALLABLE_OPTS, async (request) => {
  const { uid } = await assertVerifiedAdmin(request);
  const data = (request.data ?? {}) as { orderId?: string; nextStatus?: string };
  const orderId = typeof data.orderId === 'string' ? data.orderId.trim() : '';
  const nextStatus = typeof data.nextStatus === 'string' ? data.nextStatus.trim() : '';

  if (!orderId || !/^[a-zA-Z0-9_-]{1,128}$/.test(orderId)) {
    throw new HttpsError('invalid-argument', 'A valid orderId is required.');
  }
  if (!nextStatus || !(nextStatus in ALLOWED_STATUS_TRANSITIONS)) {
    throw new HttpsError('invalid-argument', 'Unsupported order status.');
  }

  const ref = getAdminDb().doc(`orders/${orderId}`);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError('not-found', 'Order not found.');
  }

  const existing = snap.data() ?? {};
  const currentStatus = String(existing.orderStatus ?? 'pending_verification');
  const allowed = ALLOWED_STATUS_TRANSITIONS[currentStatus] ?? [];
  if (!allowed.includes(nextStatus)) {
    throw new HttpsError(
      'failed-precondition',
      `Transition from ${currentStatus} to ${nextStatus} is not permitted.`
    );
  }

  await ref.update({
    orderStatus: nextStatus,
    updatedAt: FieldValue.serverTimestamp(),
    lastUpdatedByAdminUid: uid,
  });

  return {
    orderId,
    orderStatus: nextStatus,
    paymentStatus: existing.paymentStatus,
    serverVerified: Boolean(existing.serverVerified),
  };
});

/**
 * Server-side supplier operation gateway with idempotency check and API audit logging.
 * Refuses execution honestly until valid credentials are configured in Secret Manager.
 */
export const executeSupplierOperationAdmin = onCall(CALLABLE_OPTS, async (request) => {
  await assertVerifiedAdmin(request);
  const payload = (request.data ?? {}) as {
    supplierId?: string;
    operation?: string;
    idempotencyKey?: string;
  };
  const supplierId = typeof payload.supplierId === 'string' ? payload.supplierId.trim() : '';
  const operation = typeof payload.operation === 'string' ? payload.operation.trim() : '';

  if (!supplierId || !operation) {
    throw new HttpsError('invalid-argument', 'supplierId and operation are required.');
  }

  if (operation === 'createOrder' && payload.idempotencyKey) {
    const dupSnap = await getAdminDb()
      .collection('supplierOrders')
      .where('idempotencyKey', '==', payload.idempotencyKey)
      .limit(1)
      .get();
    if (!dupSnap.empty) {
      await writeApiLog({
        supplierId,
        operation,
        status: 'blocked',
        errorCode: 'DUPLICATE_ORDER',
        message: 'Blocked duplicate supplier order using idempotencyKey.',
      });
      throw new HttpsError('already-exists', 'Duplicate supplier order prevented by idempotency key.');
    }
  }

  await writeApiLog({
    supplierId,
    operation,
    status: 'blocked',
    errorCode: 'NOT_CONFIGURED',
    message: 'External supplier API credentials are not configured; live call skipped.',
  });

  throw new HttpsError(
    'failed-precondition',
    `Supplier "${supplierId}" is not configured with live API credentials. No external call was sent.`
  );
});

export const getIntegrationStatusesAdmin = onCall(CALLABLE_OPTS, async (request) => {
  await assertVerifiedAdmin(request);

  return {
    integrations: getServerIntegrationStatuses(process.env),
    checkedAt: new Date().toISOString(),
  };
});

export const verifyCodEligibilityServer = onCall(CALLABLE_OPTS, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in required to verify COD eligibility.');
  }

  return {
    status: 'ELIGIBILITY_UNKNOWN',
    displayCodOption: false,
    defaultPaymentMethod: 'upi',
    integrations: getServerIntegrationStatuses(process.env).map(({ key, state, badgeLabel }) => ({
      key,
      state,
      badgeLabel,
    })),
    message:
      'External supplier and payment integrations are disabled until valid credentials are configured.',
  };
});

export const validateAndCreateOrderServer = onCall(CALLABLE_OPTS, async (request) => {
  if (!request.auth || !request.auth.token.email_verified) {
    throw new HttpsError('unauthenticated', 'Verified user session required.');
  }

  throw new HttpsError(
    'failed-precondition',
    'Order fulfilment and live payment capture are disabled until valid credentials are configured.'
  );
});

export const syncSupplierCatalogScheduled = onCall(CALLABLE_OPTS, async (request) => {
  await assertVerifiedAdmin(request);

  const statuses = getServerIntegrationStatuses(process.env).filter(
    (s) => s.category === 'supplier'
  );
  const enabledSuppliers = statuses.filter((s) => s.enabled);

  if (enabledSuppliers.length === 0) {
    return {
      syncedCount: 0,
      connected: false,
      statuses,
      message: 'No supplier integrations are configured or enabled. Skipping sync cleanly.',
    };
  }

  return {
    syncedCount: 0,
    connected: false,
    statuses,
    message: 'Enabled supplier adapters detected, awaiting live API handler configuration.',
  };
});

export {
  cjGetStatusAdmin,
  cjTestAuthAdmin,
  cjRunDiscoveryDiagnosticAdmin,
  cjGetCategoriesAdmin,
  cjSyncCategoriesAdmin,
  cjListProductsAdmin,
  cjSyncProductsAdmin,
  cjGetProductDetailsAdmin,
  cjGetProductVariantsAdmin,
  cjGetInventoryAdmin,
  cjSyncInventoryAdmin,
  cjGetAvailableLogisticsAdmin,
  cjGetReachableCountriesAdmin,
  cjCalculateFreightAdmin,
  cjCalculateFreightTipAdmin,
  cjCheckIndiaShippingAdmin,
  cjImportProductAdmin,
  cjImageProxyAdmin,
  cjPreviewOrderDryRunAdmin,
  cjWebhookHandler,
} from './cjDropshipping';
