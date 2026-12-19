# SKART — Shop Anything, Anywhere

[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue.svg)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61dafb.svg)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646cff.svg)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38bdf8.svg)](https://tailwindcss.com/)
[![Firebase](https://img.shields.io/badge/Firebase-Firestore_%26_Auth-ffca28.svg)](https://firebase.google.com/)
[![Tests](https://img.shields.io/badge/Tests-111_passing-success.svg)](#testing)

**SKART** is a full-featured, multi-category e-commerce storefront and enterprise dropshipping platform. It combines a consumer-facing shopping experience across seven departments with an administrative management suite powered by official CJdropshipping API V2.0 integration, dynamic rule-based pricing, centralized USD-to-INR currency conversion, and Cash on Delivery (COD) eligibility verification.

---

## 🌟 Key Highlights

### 🛍️ Customer Storefront
- **7 Curated Departments**: Electronics, Fashion, Shoes, Beauty, Home & Kitchen, Toys, and Lifestyle.
- **Transparent INR Pricing**: All customer-facing prices are strictly displayed in Indian Rupees (`₹`), with zero supplier cost leakage or USD currency confusion.
- **Honest COD Verification**: Cash on Delivery availability is evaluated against both item-level criteria and logistics partner capability.
- **Deliverability & Location Check**: Pincode-based delivery estimates and free shipping thresholds (standard ₹79 delivery fee waived for orders over ₹999).
- **Cart & Wishlist**: Persistent cart state, item counters, stock checking, and seamless checkout flow with address validation.
- **Order Tracking**: Dedicated track order interface with status lifecycles (`PLACED`, `PROCESSING`, `SHIPPED`, `OUT_FOR_DELIVERY`, `DELIVERED`).

### ⚙️ Admin Operations & Supplier Management
- **Verified Admin Security**: Protected by Firebase Authentication and Firestore role validation (`/admins/{uid}`).
- **CJdropshipping V2.0 Integration**:
  - Secure server-side credential isolation (`CJ_API_KEY` stored exclusively in server environment; never exposed to browsers).
  - Rate-limit enforcement (QPS=1, token auto-refresh, and multi-tier response caching).
  - **Live Diagnostics & Safe Discovery Test**: Read-only diagnostic tool that inspects live CJ connection and fetches up to 5 real CJ products without importing or publishing.
- **Centralized USD → INR Currency Conversion**:
  - Configurable exchange rate stored with update timestamps.
  - Fail-closed safeguards that block automated pricing if exchange rates are missing or invalid.
  - Full 7-metric landed cost breakdown:
    1. Supplier Cost (USD)
    2. Converted Supplier Cost (INR)
    3. Shipping Cost (INR)
    4. Other Costs / Buffer (INR)
    5. Total Landed Cost (INR)
    6. Selling Price (INR)
    7. Estimated Gross Profit (INR)
- **One-Click & Bulk Product Importer**:
  - Single-click import from live CJ listings.
  - Bulk category importing with duplicate detection (external product ID + supplier ID).
  - SSRF-safe image proxy that downloads supplier CDN images into Firebase Storage without exposing external networks.
- **Bulk Product Publishing**:
  - Select-all and category-level bulk publishing.
  - Comprehensive pre-flight readiness checks (valid name, valid category, selling price > ₹0, product images, active variants).
  - Non-silent blocked product reporting with exact failure reasons.
  - Strict preservation of manual price locks and custom overrides.

---

## 🛠️ Architecture & Tech Stack

| Layer | Technology |
|---|---|
| **Frontend Framework** | [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/) |
| **Build Tool & Bundler** | [Vite 8](https://vitejs.dev/) with `@tailwindcss/vite` |
| **Styling** | [Tailwind CSS v4](https://tailwindcss.com/) with design system color tokens |
| **Icons** | [Lucide React](https://lucide.dev/) |
| **Backend & API** | [Express](https://expressjs.com/) on Node.js ESM |
| **Database & Auth** | [Google Cloud Firestore](https://firebase.google.com/docs/firestore) & [Firebase Authentication](https://firebase.google.com/docs/auth) |
| **File Storage** | [Firebase Storage](https://firebase.google.com/docs/storage) |
| **Supplier Integration** | CJdropshipping Open Platform API V2.0 |
| **Testing** | Node.js native test runner (`node:test`) + [Playwright](https://playwright.dev/) |

---

## 📂 Project Structure

```text
├── src/
│   ├── assets/                 # High-resolution optimized product & category imagery
│   ├── components/             # Reusable UI components (Header, Footer, ProductCard, etc.)
│   ├── context/                # StoreContext (cart, wishlist, location, currency state)
│   ├── data/                   # Initial taxonomy categories, shipping policies, locations
│   ├── lib/                    # Firebase client initialization & Firestore helpers
│   ├── pages/                  # Customer storefront pages:
│   │   ├── HomePage.tsx        # Curated hero, highlights, category grid, trending
│   │   ├── ProductListingPage.tsx # Filtering, sorting, category navigation
│   │   ├── ProductDetailPage.tsx  # Image gallery, variants, COD checker, specs
│   │   ├── CartPage.tsx        # Cart management, delivery threshold indicator
│   │   ├── CheckoutPage.tsx    # Address collection, payment mode, order placement
│   │   ├── AccountPage.tsx     # User profile, past orders
│   │   ├── TrackOrderPage.tsx  # Public order tracking by tracking code
│   │   └── admin/              # Protected Admin Pages:
│   │       ├── AdminPage.tsx   # Admin dashboard shell & navigation tabs
│   │       ├── AdminOverview.tsx # Metrics, revenue, pending orders, stock alerts
│   │       ├── AdminProducts.tsx # Product catalog, pricing, bulk publish workflow
│   │       ├── AdminCjPanel.tsx  # CJ listing browser & single-click import
│   │       ├── AdminCjBulkImportSection.tsx # Bulk category importer & queue
│   │       ├── AdminPricing.tsx # Centralized FX rate & markup formula rules
│   │       ├── AdminSuppliers.tsx # Supplier adapters, live status, diagnostic tests
│   │       ├── AdminOrders.tsx  # Order fulfillment status transitions
│   │       └── AdminSettings.tsx # Store policies, contact info, free shipping threshold
│   ├── services/               # Business logic & data access services:
│   │   ├── currencyConversionService.ts # USD→INR conversion & 7-metric landed cost breakdown
│   │   ├── catalogService.ts   # Firestore product read/write operations
│   │   ├── orderService.ts     # Order placement and lifecycle tracking
│   │   ├── storageService.ts   # Firebase storage image upload helper
│   │   └── suppliers/          # Multi-supplier integration engine:
│   │       ├── adapterRegistry.ts       # Supplier adapter registry
│   │       ├── cjDropshippingClient.ts  # CJ API V2.0 client & rate limiter
│   │       ├── cjProductImport.ts       # One-click import parser & image validator
│   │       ├── cjBulkImport.ts          # Bulk import queue & pagination manager
│   │       └── cjDiagnostics.ts         # Diagnostic test & live API feature flag solver
│   ├── types/                  # TypeScript interfaces (Product, Order, Supplier, Admin)
│   └── utils/                  # Pure utility modules (pricingRules, commerce, bulkPublishing)
├── server.ts                   # Express server, CJdropshipping proxy endpoints, Vite middleware
├── firebase-applet-config.json # Firebase project identifiers & client configuration
├── firestore.rules             # Cloud Firestore security rules
├── vite.config.ts              # Vite 8 config with Tailwind v4 & ESM directory aliases
├── metadata.json               # AI Studio project metadata & permissions
└── package.json                # Project dependencies and operational scripts
```

---

## 🚀 Getting Started

### Prerequisites
- **Node.js**: `v20.x` or higher
- **npm**: `v10.x` or higher

### 1. Installation
Clone the repository and install dependencies:
```bash
npm install
```

### 2. Environment Configuration
Copy `.env.example` to `.env` (or configure your environment variables):
```bash
cp .env.example .env
```

Key environment variables:
```ini
# Optional CJdropshipping Supplier Credentials (Server-Side Only)
CJ_API_KEY="your-cj-open-platform-api-key"
ENABLE_CJ_LIVE_PRODUCT_APIS=true

# Application Port
PORT=3000
```
> **Security Note**: Never expose `CJ_API_KEY` to client-side code. All upstream CJdropshipping requests are proxied securely through `server.ts`.

### 3. Development Server
Start the development server:
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

### 4. Production Build
Compile TypeScript and build the optimized production client:
```bash
npm run build
npm start
```

---

## 🧪 Testing

SKART maintains an automated test suite verifying core business logic, supplier integrations, currency conversions, and bulk operations without requiring external network dependencies.

Run all unit test suites:
```bash
npx --yes tsx --test src/services/*.test.ts src/services/suppliers/*.test.ts src/utils/*.test.ts
```

### Test Coverage Highlights
- **111 automated tests across 7 test suites**:
  - `currencyConversionService.test.ts`: USD→INR conversion math, fail-closed invalid FX handling, 7-metric landed cost breakdown.
  - `pricingRules.test.ts`: Profit margins, minimum margin floors, manual price locks preservation.
  - `cjProductImport.test.ts`: Product normalization, variant deduplication, draft safety, SSRF image proxy allowlist.
  - `cjBulkImport.test.ts`: Concurrency limits, checkpoint recovery, multi-batch pagination for 23,000+ catalogues.
  - `bulkProductPublishing.test.ts`: Chunked Firestore batch writes, publication readiness gates, blocked item audit.
  - `cjDiagnostics.test.ts`: Feature flag resolution, 5-state diagnostic badge formatting, safe 5-product limit check.
  - `phase4MultiSupplier.test.ts`: Multi-supplier priority routing, cart splitting, inventory synchronization.

---

## 🔒 Security & Privacy

1. **Role-Based Access Control (RBAC)**: All administrative routes and API endpoints verify the caller's Firebase ID token and match against `/admins/{uid}` in Firestore.
2. **SSRF-Safe Image Ingestion**: Supplier image proxy strictly enforces an HTTPS allowlist limited to verified CJdropshipping CDN hosts (`cjdropshipping.com`, `aliyun.com`), rejecting private network / loopback IPs.
3. **Data Isolation**: Supplier pricing and margins are strictly stripped from all public customer endpoints and storefront views.
4. **Idempotent Operations**: Batch import and order routing use deterministic keys to prevent duplicate records or double-charges.

---

## 📄 License
Private and confidential. Built for SKART E-Commerce Platform. All rights reserved.
