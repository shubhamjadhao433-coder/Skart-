# Razorpay Payment Gateway Configuration Guide (SKART)

This guide covers configuring the SKART Razorpay Standard Checkout integration safely in **TEST MODE** first, and what is required before enabling live production payments.

## 1. Environment Variables (Server-Side Only)

Add these variables to your server environment (AI Studio Secrets, Cloud Run environment variables, or Firebase Secret Manager for Cloud Functions). **Never** prefix any of these with `VITE_` and **never** commit real secrets to Git or place them in frontend files.

```env
RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxxxxxx
RAZORPAY_KEY_SECRET=xxxxxxxxxxxxxxxxxxxxxxxx
RAZORPAY_WEBHOOK_SECRET=xxxxxxxxxxxxxxxxxxxxxxxx
RAZORPAY_MODE=test
ENABLE_LIVE_REFUNDS=false
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `RAZORPAY_KEY_ID` | Yes | Razorpay API Key ID (`rzp_test_...` for sandbox/test mode, `rzp_live_...` for live). Returned dynamically to Checkout only from `POST /api/payments/create-order`. |
| `RAZORPAY_KEY_SECRET` | Yes | Server-only secret used for Basic Auth API calls (`POST /v1/orders`, refunds) and HMAC SHA-256 payment signature verification. Never sent to the browser. |
| `RAZORPAY_WEBHOOK_SECRET` | Yes (for webhooks) | Server-only secret configured on your Razorpay webhook endpoint to verify `X-Razorpay-Signature` over the raw request body. |
| `RAZORPAY_MODE` | Safety guard | Defaults to `test`. A `rzp_live_` key is intentionally blocked unless `RAZORPAY_MODE=live` is explicitly set. |
| `ENABLE_LIVE_REFUNDS` | Safety guard | Defaults to `false`. Blocks live refund calls even for admins until explicitly set to `true`. |

## 2. Backend API Endpoints Implemented

All endpoints enforce strict input validation, rate limiting, and server-side authority:

| Method & Path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/payments/config` | Public (non-sensitive) | Returns `{ configured, mode, checkoutEnabled, liveRefundsEnabled, currency, supportedMethods }` without any keys or secrets. |
| `POST /api/payments/create-order` | Firebase Customer Bearer Token | Validates products/variants/stock/shipping against Firestore, recalculates INR total & paise on the server, rejects mismatched client totals, checks idempotency, creates Razorpay order, returns `keyId` + `razorpayOrderId`. |
| `POST /api/payments/verify` | Firebase Customer Bearer Token | Checks ownership, internal order reference, Razorpay order ID, and HMAC SHA-256 signature. Idempotent for duplicate callbacks. Marks confirmed paid order **only** on valid verification. Never triggers CJ supplier orders automatically. |
| `POST /api/payments/webhook` | Raw-body HMAC SHA-256 (`X-Razorpay-Signature`) | Mounted **before** `express.json()`. Processes `payment.authorized`, `payment.captured`, `payment.failed`, `refund.created`, `refund.processed`, and `refund.failed` with `X-Razorpay-Event-Id` idempotency. |
| `GET /api/payments/mine` | Firebase Customer Bearer Token | Lists only the signed-in customer's own payment records. |
| `GET /api/payments/:paymentId/status` | Firebase Customer or Admin Bearer Token | Returns sanitized payment & refund status; returns `403` if a customer attempts to read another customer's payment. |
| `GET /api/payments/admin/list` | Verified Admin Bearer Token | Returns all transactions, refunds, and summary totals from the server ledger. |
| `POST /api/payments/refund` | Verified Admin Bearer Token | Validates refundable balance, prevents duplicate refunds, blocks live refunds unless `ENABLE_LIVE_REFUNDS=true`, calls Razorpay Refund API. |

## 3. Razorpay Dashboard Setup (Test Mode)

1. Sign in to the [Razorpay Dashboard](https://dashboard.razorpay.com/) and switch to **Test Mode**.
2. Go to **Account & Settings → API Keys → Generate Test Key**. Copy the Key ID (`rzp_test_...`) and Key Secret into your server environment.
3. Go to **Account & Settings → Webhooks → Add New Webhook**:
   - **Webhook URL**: `https://<YOUR_PUBLIC_BACKEND_DOMAIN>/api/payments/webhook`
   - **Secret**: Generate a strong random secret and store it as `RAZORPAY_WEBHOOK_SECRET` on the server.
   - **Active Events**:
     - `payment.authorized`
     - `payment.captured`
     - `payment.failed`
     - `order.paid`
     - `refund.created`
     - `refund.processed`
     - `refund.failed`
4. Keep **Payment Capture** enabled (`payment_capture: 1` is also sent per order).

## 4. CJdropshipping & Supplier Safety

- CJdropshipping and cross-border products remain **strictly prepaid-only** (COD disabled in both client and server checks).
- Verifying a payment or receiving `payment.captured` sets `supplierFulfilmentStatus: 'awaiting_server_review'` — it **never** places a CJ supplier order from the browser or automatically from a webhook.

## 5. Production Durability & Go-Live Checklist

1. **Multi-Instance Durable Persistence**: The Express server currently tracks verified payment/webhook state in an in-memory server ledger (`PaymentLedgerStore`) and does **not** weaken `firestore.rules` or add unverified `firebase-admin` IAM code. Before accepting real live payments in production across multiple instances or restarts, deploy these handlers as **Firebase Cloud Functions** (or on a user-owned backend with scoped IAM `roles/datastore.user` and Secret Manager) so verified `payments`, `orders`, `refunds`, and `webhookEvents` are written durably in Firestore transactions.
2. Complete at least one end-to-end **Test Mode** payment (UPI / card / net banking test instrument), verify signature validation, confirm webhook delivery returns `200`, and test one partial/full test refund.
3. Only after explicit owner approval: switch to `rzp_live_` keys, set `RAZORPAY_MODE=live`, configure the live webhook URL/secret, and keep `ENABLE_LIVE_REFUNDS=false` until refund workflows are approved.
