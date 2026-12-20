# SKART — Shop Anything, Anywhere

[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue.svg)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61dafb.svg)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646cff.svg)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38bdf8.svg)](https://tailwindcss.com/)
[![Firebase](https://img.shields.io/badge/Firebase-Firestore_%26_Auth-ffca28.svg)](https://firebase.google.com/)
[![Razorpay](https://img.shields.io/badge/Razorpay-Standard_Checkout-072654.svg)](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/)
[![Tests](https://img.shields.io/badge/Tests-170_passing-success.svg)](#testing)

**SKART** is a production-oriented, multi-supplier e-commerce storefront and administrative platform built with React 19, TypeScript, Express, Firebase (Firestore, Auth, Storage), Razorpay Standard Checkout, and CJdropshipping API V2.0. It enforces server-authoritative pricing and shipping calculations, India-wide 6-digit PIN delivery checks, strict Cash on Delivery (COD) gating, and role-based admin controls.

---

## Key Capabilities

### Customer Storefront & Checkout
- **7 Curated Departments & Scalable Catalogue**: Cursor-based Firestore pagination with duplicate-ID prevention, category/search filters, and deterministic sorting across Electronics, Fashion, Shoes, Beauty, Home & Kitchen, Toys, and Lifestyle.
- **Canonical Product Identity & Stale Cart Recovery**: Enforces Firestore `doc.id` consistency across frontend cart storage, catalogue reads, and backend validation. Unavailable, draft, or deleted cart items are isolated with clear customer removal actions without dropping valid items or fabricating fallback products.
- **Transparent INR (`₹`) Pricing**: All customer-facing prices are rendered in Indian Rupees (`₹`), keeping supplier USD costs, margins, and FX internals isolated to Admin tools.
- **India-Wide 6-Digit PIN Serviceability**: Real-time 6-digit Indian PIN code validation (`/^[1-8]\d{5}$/`) across the Header, Product Detail, Cart, and Checkout views with Pan-India zone mapping, blocked-zone/PIN handling, and clear failure states.
- **Multi-Supplier & Mixed-Cart Shipping Splits**:
  - **CJdropshipping (Cross-Border)**: Strictly prepaid-only using real verified quotes or explicitly admin-configured rates; never falsely advertises free shipping or COD.
  - **Verified Domestic Suppliers**: Supports configurable shipping thresholds and a 7-factor Cash on Delivery eligibility check (product, supplier verification, category, PIN capability, order value bounds, and live COD rules).
  - **Mixed-Supplier Carts**: Splits items into distinct supplier shipments with per-supplier shipping charges, separate estimated delivery windows, and automatic prepaid-only enforcement when cross-border or non-COD items are present.
- **Razorpay Standard Checkout (`checkout.js`)**:
  - Server-side order pricing and payment order creation via `POST /api/payments/create-order` (`POST /api/shipping/quote` for live quote previews).
  - Cryptographic HMAC SHA-256 verification on both `POST /api/payments/verify` and `POST /api/payments/webhook`.
  - Deterministic idempotency keys, duplicate callback/webhook protection, payment failure recovery that keeps the customer's cart intact for retries, and strict prevention of automatic supplier dispatch before verified payment capture.

### Admin Operations & Supplier Management
- **Verified Admin RBAC**: Protected by Firebase Authentication and Firestore `/admins/{uid}` rules.
- **CJdropshipping API V2.0 Integration**:
  - Server-side credential isolation inside `server.ts`, QPS rate-limiting, token auto-refresh, and non-destructive live discovery diagnostics.
  - Single-click and bulk category import with duplicate detection, SSRF-safe CDN image proxying to Firebase Storage, and explicit per-variant Active/Inactive controls preserving CJ variant IDs and SKUs.
- **Centralized USD → INR Currency Conversion**:
  - Configurable exchange rate stored with last-updated timestamps; blocks automated pricing and variant repricing fail-closed if rates are missing or invalid.
  - Full 7-metric landed cost breakdown in Admin views (Supplier USD, Converted INR, Shipping INR, Other Costs INR, Total Landed Cost INR, Selling Price INR, Estimated Gross Profit INR) while strictly preserving manual price locks.
- **Shipping Zone & Supplier Override Controls**: Configure Pan-India Post zones (`1`–`8`), blocked states/PINs, domestic vs. cross-border shipping defaults, delivery windows, and supplier-level shipping overrides in Admin COD & Shipping settings while keeping CJ/demo COD permanently locked off.

---

## Architecture & Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/) |
| **Build Tool** | [Vite 8](https://vitejs.dev/) with `@tailwindcss/vite` |
| **Styling** | [Tailwind CSS v4](https://tailwindcss.com/) |
| **Icons** | [Lucide React](https://lucide.dev/) |
| **Backend Server** | [Express](https://expressjs.com/) on Node.js ESM (`server.ts`) |
| **Database & Auth** | [Cloud Firestore](https://firebase.google.com/docs/firestore) & [Firebase Authentication](https://firebase.google.com/docs/auth) |
| **Media Storage** | [Firebase Storage](https://firebase.google.com/docs/storage) |
| **Payments** | [Razorpay Standard Checkout](https://razorpay.com/) + HMAC SHA-256 verification |
| **Supplier Integration** | CJdropshipping Open Platform API V2.0 |
| **Testing** | Node.js native test runner (`node:test` via `tsx`) + TypeScript (`tsc`) |

---

## Project Structure

```text
├── src/
│   ├── components/                     # Reusable UI (Header, Footer, ProductCard, RazorpayCheckoutModal)
│   ├── context/                        # StoreContext (cart hydration, PIN serviceability, live config, checkout state)
│   ├── data/                           # Department taxonomy, default shipping & COD rule baselines
│   ├── lib/                            # Firebase client initialization & Firestore helpers
│   ├── pages/                          # Customer storefront pages:
│   │   ├── HomePage.tsx                # Storefront hero, department grid, highlights
│   │   ├── ProductListingPage.tsx      # Cursor-paginated catalogue, search, filters, sort
│   │   ├── ProductDetailPage.tsx       # Variants, PIN checker, supplier delivery estimate, COD status
│   │   ├── CartPage.tsx                # Stale item isolation banner, PIN & shipment preview
│   │   ├── CheckoutPage.tsx            # India PIN validation, split-shipment breakdown, Razorpay/COD checkout
│   │   ├── AccountPage.tsx             # Customer profile & confirmed order history
│   │   ├── TrackOrderPage.tsx          # Public order status tracking
│   │   └── admin/                      # Protected Admin Dashboard:
│   │       ├── AdminPage.tsx           # Admin shell & navigation tabs
│   │       ├── AdminOverview.tsx       # Revenue, orders, and stock metrics
│   │       ├── AdminProducts.tsx       # Catalogue CRUD, variant activation toggles, bulk publish
│   │       ├── AdminCjPanel.tsx        # Single-product CJ discovery & import
│   │       ├── AdminCjBulkImportSection.tsx # Bulk CJ category importer & checkpoints
│   │       ├── AdminPricing.tsx        # Exchange rate configuration & pricing rules
│   │       ├── AdminSuppliers.tsx      # Supplier partners, verification badges, diagnostics
│   │       ├── AdminCod.tsx            # COD verification rules, Pan-India shipping zones & overrides
│   │       ├── AdminOrders.tsx         # Order lifecycle & fulfilment controls
│   │       └── AdminSettings.tsx       # Store settings & policies
│   ├── services/
│   │   ├── payment/
│   │   │   ├── razorpayCore.ts         # Server pricing, shipment totals, HMAC verification, ledger idempotency
│   │   │   ├── razorpayClient.ts       # Browser Standard Checkout loader, quotes & verification client
│   │   │   └── paymentEligibilityEngine.ts # 7-factor COD & prepaid gating
│   │   ├── shipping/
│   │   │   └── shippingEngine.ts       # 6-digit Indian PIN parser, zone rules, split-shipment calculator
│   │   ├── suppliers/
│   │   │   ├── adapterRegistry.ts      # Multi-supplier adapter routing
│   │   │   ├── cjDropshippingClient.ts # CJ V2.0 client & rate limiter
│   │   │   ├── cjProductImport.ts      # Product/variant normalization & visibility gates
│   │   │   ├── cjBulkImport.ts         # Bulk pagination queue
│   │   │   ├── cjDiagnostics.ts        # Live connection diagnostics
│   │   │   ├── supplierAssignment.ts   # Supplier linking & reassignment safeguards
│   │   │   ├── supplierEligibility.ts  # Verified vs. demo vs. CJ classification
│   │   │   └── variantActivation.ts    # Active/inactive variant state & validation
│   │   ├── currencyConversionService.ts # USD→INR conversion & 7-metric landed cost calculations
│   │   ├── firestoreCatalogService.ts  # Cursor pagination, canonical ID reads, live config reads
│   │   ├── adminService.ts             # Firestore admin mutations & strict sanitization
│   │   ├── orderService.ts             # Order creation & state transitions
│   │   └── storageService.ts           # Firebase Storage helpers
│   ├── types/                          # Shared TypeScript interfaces
│   └── utils/                          # Pure helpers (cartValidation, pricingRules, commerce, catalogPagination)
├── server.ts                           # Express server, Razorpay/shipping/CJ APIs, Vite middleware
├── firestore.rules                     # Cloud Firestore security rules
├── firebase-blueprint.json             # Data schema reference
├── .env.example                        # Environment variable template (no secrets)
└── package.json                        # Scripts & dependencies
```

---

## Environment Configuration

SKART keeps all third-party API secrets strictly server-side inside `server.ts`. Never prefix secrets with `VITE_` or commit `.env` files.

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Configure the relevant server-side variables in your deployment secret manager or local `.env`:
   - **Runtime**: `APP_URL`, `GEMINI_API_KEY` (optional, if AI helpers are enabled)
   - **Razorpay Payment Gateway (Server-Side Only)**:
     - `RAZORPAY_KEY_ID` (Test Mode key ID used to create orders and initialize Standard Checkout)
     - `RAZORPAY_KEY_SECRET` (Test Mode secret for Basic Auth API calls & HMAC SHA-256 signature checks)
     - `RAZORPAY_WEBHOOK_SECRET` (Webhook secret for validating `X-Razorpay-Signature` payloads at `/api/payments/webhook`)
     - `RAZORPAY_MODE=test`
     - `ENABLE_LIVE_REFUNDS=false`
   - **CJdropshipping (Optional, Server-Side Only)**:
     - `CJ_API_EMAIL`, `CJ_API_KEY`, `CJ_WEBHOOK_SECRET`, `ENABLE_CJ_LIVE_PRODUCT_APIS`
   - **Additional Supplier Adapters (Optional, Server-Side Only)**:
     - `INDIAN_SUPPLIER_API_KEY`, `INDIAN_SUPPLIER_WEBHOOK_SECRET`, `BRAND_PARTNER_API_TOKEN`

---

## Getting Started

### Prerequisites
- **Node.js**: `v20.x` or higher
- **npm**: `v10.x` or higher

### 1. Install Dependencies
```bash
npm install
```

### 2. Run Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

### 3. Type Check, Lint & Production Build
```bash
npx tsc --noEmit
npm run lint
npm run build
npm start
```

---

## Testing

SKART includes **170 automated unit tests across 18 test files** covering cart integrity, India-wide PIN serviceability, multi-supplier shipping splits, Razorpay HMAC & idempotency verification, USD-to-INR conversion, CJ variant activation, and bulk publishing:

```bash
npx --yes tsx --test src/services/*.test.ts src/services/payment/*.test.ts src/services/suppliers/*.test.ts src/utils/*.test.ts
```

Key suites include:
- `src/services/checkoutAndShippingAudit.test.ts`: End-to-end 14-scenario verification of canonical product IDs, stale cart recovery (`prd-stride-knit-runner`), India-wide PIN validation, blocked zones, mixed-supplier split shipments, tampered-total rejection, Razorpay signature/webhook idempotency, and CJ dispatch safety.
- `src/services/payment/razorpay.test.ts`: Order creation bounds, HMAC SHA-256 signatures, webhook event parsing, and ledger reconciliation.
- `src/services/currencyConversionService.test.ts` & `src/utils/pricingRules.test.ts`: Exchange-rate fail-closed guards, 7-metric landed cost calculations, and manual price lock preservation.
- `src/services/suppliers/variantActivation.test.ts`, `supplierAssignment.test.ts`, & `supplierEligibility.test.ts`: Variant activation gates, CJ supplier assignment integrity, and strict COD separation.
- `src/utils/catalogPagination.test.ts` & `bulkProductPublishing.test.ts`: Duplicate-free cursor pagination and chunked publishing readiness checks.

---

## Security & Privacy

1. **Zero Secret Exposure**: Payment gateway and supplier API keys remain exclusively on the Express backend (`server.ts`) and are never returned in client responses or bundled into Vite assets.
2. **Server-Authoritative Checkout**: Product prices, quantities, per-supplier shipping charges, and order totals are recomputed directly from Firestore product records and admin shipping rules on the server before calling Razorpay.
3. **Cryptographic Payment Verification**: Both Checkout callbacks and asynchronous webhooks verify HMAC SHA-256 signatures using constant-time comparison before capturing payment.
4. **Role-Based Admin Rules**: Administrative collections (`/settings/*`, `/suppliers/*`, `/admins/*`) are guarded by Firestore rules and server token checks.

---

## License
Private and confidential. Built for SKART E-Commerce Platform. All rights reserved.
