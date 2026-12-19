"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cjWebhookHandler = exports.cjPreviewOrderDryRunAdmin = exports.cjImageProxyAdmin = exports.cjImportProductAdmin = exports.cjCheckIndiaShippingAdmin = exports.cjCalculateFreightTipAdmin = exports.cjCalculateFreightAdmin = exports.cjGetReachableCountriesAdmin = exports.cjGetAvailableLogisticsAdmin = exports.cjSyncInventoryAdmin = exports.cjGetInventoryAdmin = exports.cjGetProductVariantsAdmin = exports.cjGetProductDetailsAdmin = exports.cjSyncProductsAdmin = exports.cjListProductsAdmin = exports.cjSyncCategoriesAdmin = exports.cjGetCategoriesAdmin = exports.cjRunDiscoveryDiagnosticAdmin = exports.cjTestAuthAdmin = exports.cjGetStatusAdmin = exports.syncSupplierCatalogScheduled = exports.validateAndCreateOrderServer = exports.verifyCodEligibilityServer = exports.getIntegrationStatusesAdmin = exports.executeSupplierOperationAdmin = exports.updateOrderStatusAdmin = exports.getDashboardSummaryAdmin = exports.verifyAdminSession = exports.verifyWebhookSignature = void 0;
const crypto = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const secrets_1 = require("./config/secrets");
const firebaseAdmin_1 = require("./config/firebaseAdmin");
const cjCore_1 = require("./cjCore");
Object.defineProperty(exports, "verifyWebhookSignature", { enumerable: true, get: function () { return cjCore_1.verifyWebhookSignature; } });
const CALLABLE_OPTS = { region: firebaseAdmin_1.FUNCTIONS_REGION, maxInstances: 10 };
async function assertVerifiedAdmin(request) {
    if (!request.auth || request.auth.token.email_verified !== true) {
        throw new https_1.HttpsError('permission-denied', 'Verified admin sign-in required.');
    }
    const email = request.auth.token.email ?? '';
    const adminSnap = await (0, firebaseAdmin_1.getAdminDb)().doc(`admins/${request.auth.uid}`).get();
    if (!adminSnap.exists && email !== firebaseAdmin_1.BOOTSTRAP_ADMIN_EMAIL) {
        throw new https_1.HttpsError('permission-denied', 'Admin role required.');
    }
    return { uid: request.auth.uid, email };
}
const ALLOWED_STATUS_TRANSITIONS = {
    pending_verification: ['awaiting_fulfilment', 'cancelled'],
    awaiting_fulfilment: ['confirmed', 'cancelled'],
    confirmed: ['shipped', 'cancelled'],
    shipped: ['delivered'],
    delivered: ['return_requested'],
    cancelled: [],
    return_requested: ['cancelled'],
};
async function writeApiLog(entry) {
    const safeSupplierId = entry.supplierId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || 'unknown';
    const logId = `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    await (0, firebaseAdmin_1.getAdminDb)().doc(`apiLogs/${logId}`).set({
        supplierId: safeSupplierId,
        operation: entry.operation.slice(0, 80),
        status: entry.status,
        errorCode: entry.errorCode.slice(0, 60),
        message: entry.message.slice(0, 400),
        timestamp: firestore_1.FieldValue.serverTimestamp(),
    });
}
exports.verifyAdminSession = (0, https_1.onCall)(CALLABLE_OPTS, async (request) => {
    const { uid, email } = await assertVerifiedAdmin(request);
    return {
        authorized: true,
        uid,
        email,
        checkedAt: new Date().toISOString(),
    };
});
exports.getDashboardSummaryAdmin = (0, https_1.onCall)(CALLABLE_OPTS, async (request) => {
    await assertVerifiedAdmin(request);
    const db = (0, firebaseAdmin_1.getAdminDb)();
    const [productsSnap, categoriesSnap, usersSnap, ordersSnap] = await Promise.all([
        db.collection('products').limit(500).get(),
        db.collection('categories').limit(100).get(),
        db.collection('users').limit(500).get(),
        db.collection('orders').limit(500).get(),
    ]);
    let activeProducts = 0;
    productsSnap.forEach((docSnap) => {
        if (docSnap.data().isActive === true)
            activeProducts += 1;
    });
    let totalCustomers = 0;
    usersSnap.forEach((docSnap) => {
        if (docSnap.data().role === 'customer')
            totalCustomers += 1;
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
exports.updateOrderStatusAdmin = (0, https_1.onCall)(CALLABLE_OPTS, async (request) => {
    const { uid } = await assertVerifiedAdmin(request);
    const data = (request.data ?? {});
    const orderId = typeof data.orderId === 'string' ? data.orderId.trim() : '';
    const nextStatus = typeof data.nextStatus === 'string' ? data.nextStatus.trim() : '';
    if (!orderId || !/^[a-zA-Z0-9_-]{1,128}$/.test(orderId)) {
        throw new https_1.HttpsError('invalid-argument', 'A valid orderId is required.');
    }
    if (!nextStatus || !(nextStatus in ALLOWED_STATUS_TRANSITIONS)) {
        throw new https_1.HttpsError('invalid-argument', 'Unsupported order status.');
    }
    const ref = (0, firebaseAdmin_1.getAdminDb)().doc(`orders/${orderId}`);
    const snap = await ref.get();
    if (!snap.exists) {
        throw new https_1.HttpsError('not-found', 'Order not found.');
    }
    const existing = snap.data() ?? {};
    const currentStatus = String(existing.orderStatus ?? 'pending_verification');
    const allowed = ALLOWED_STATUS_TRANSITIONS[currentStatus] ?? [];
    if (!allowed.includes(nextStatus)) {
        throw new https_1.HttpsError('failed-precondition', `Transition from ${currentStatus} to ${nextStatus} is not permitted.`);
    }
    await ref.update({
        orderStatus: nextStatus,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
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
exports.executeSupplierOperationAdmin = (0, https_1.onCall)(CALLABLE_OPTS, async (request) => {
    await assertVerifiedAdmin(request);
    const payload = (request.data ?? {});
    const supplierId = typeof payload.supplierId === 'string' ? payload.supplierId.trim() : '';
    const operation = typeof payload.operation === 'string' ? payload.operation.trim() : '';
    if (!supplierId || !operation) {
        throw new https_1.HttpsError('invalid-argument', 'supplierId and operation are required.');
    }
    if (operation === 'createOrder' && payload.idempotencyKey) {
        const dupSnap = await (0, firebaseAdmin_1.getAdminDb)()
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
            throw new https_1.HttpsError('already-exists', 'Duplicate supplier order prevented by idempotency key.');
        }
    }
    await writeApiLog({
        supplierId,
        operation,
        status: 'blocked',
        errorCode: 'NOT_CONFIGURED',
        message: 'External supplier API credentials are not configured; live call skipped.',
    });
    throw new https_1.HttpsError('failed-precondition', `Supplier "${supplierId}" is not configured with live API credentials. No external call was sent.`);
});
exports.getIntegrationStatusesAdmin = (0, https_1.onCall)(CALLABLE_OPTS, async (request) => {
    await assertVerifiedAdmin(request);
    return {
        integrations: (0, secrets_1.getServerIntegrationStatuses)(process.env),
        checkedAt: new Date().toISOString(),
    };
});
exports.verifyCodEligibilityServer = (0, https_1.onCall)(CALLABLE_OPTS, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Sign in required to verify COD eligibility.');
    }
    return {
        status: 'ELIGIBILITY_UNKNOWN',
        displayCodOption: false,
        defaultPaymentMethod: 'upi',
        integrations: (0, secrets_1.getServerIntegrationStatuses)(process.env).map(({ key, state, badgeLabel }) => ({
            key,
            state,
            badgeLabel,
        })),
        message: 'External supplier and payment integrations are disabled until valid credentials are configured.',
    };
});
exports.validateAndCreateOrderServer = (0, https_1.onCall)(CALLABLE_OPTS, async (request) => {
    if (!request.auth || !request.auth.token.email_verified) {
        throw new https_1.HttpsError('unauthenticated', 'Verified user session required.');
    }
    throw new https_1.HttpsError('failed-precondition', 'Order fulfilment and live payment capture are disabled until valid credentials are configured.');
});
exports.syncSupplierCatalogScheduled = (0, https_1.onCall)(CALLABLE_OPTS, async (request) => {
    await assertVerifiedAdmin(request);
    const statuses = (0, secrets_1.getServerIntegrationStatuses)(process.env).filter((s) => s.category === 'supplier');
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
var cjDropshipping_1 = require("./cjDropshipping");
Object.defineProperty(exports, "cjGetStatusAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjGetStatusAdmin; } });
Object.defineProperty(exports, "cjTestAuthAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjTestAuthAdmin; } });
Object.defineProperty(exports, "cjRunDiscoveryDiagnosticAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjRunDiscoveryDiagnosticAdmin; } });
Object.defineProperty(exports, "cjGetCategoriesAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjGetCategoriesAdmin; } });
Object.defineProperty(exports, "cjSyncCategoriesAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjSyncCategoriesAdmin; } });
Object.defineProperty(exports, "cjListProductsAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjListProductsAdmin; } });
Object.defineProperty(exports, "cjSyncProductsAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjSyncProductsAdmin; } });
Object.defineProperty(exports, "cjGetProductDetailsAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjGetProductDetailsAdmin; } });
Object.defineProperty(exports, "cjGetProductVariantsAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjGetProductVariantsAdmin; } });
Object.defineProperty(exports, "cjGetInventoryAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjGetInventoryAdmin; } });
Object.defineProperty(exports, "cjSyncInventoryAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjSyncInventoryAdmin; } });
Object.defineProperty(exports, "cjGetAvailableLogisticsAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjGetAvailableLogisticsAdmin; } });
Object.defineProperty(exports, "cjGetReachableCountriesAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjGetReachableCountriesAdmin; } });
Object.defineProperty(exports, "cjCalculateFreightAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjCalculateFreightAdmin; } });
Object.defineProperty(exports, "cjCalculateFreightTipAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjCalculateFreightTipAdmin; } });
Object.defineProperty(exports, "cjCheckIndiaShippingAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjCheckIndiaShippingAdmin; } });
Object.defineProperty(exports, "cjImportProductAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjImportProductAdmin; } });
Object.defineProperty(exports, "cjImageProxyAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjImageProxyAdmin; } });
Object.defineProperty(exports, "cjPreviewOrderDryRunAdmin", { enumerable: true, get: function () { return cjDropshipping_1.cjPreviewOrderDryRunAdmin; } });
Object.defineProperty(exports, "cjWebhookHandler", { enumerable: true, get: function () { return cjDropshipping_1.cjWebhookHandler; } });
//# sourceMappingURL=index.js.map