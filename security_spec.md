# SKART Multi-Supplier Security Specification (Phase 0 TDD)

## 1. Data & Access Invariants
1. **Strict Credential & Cost Isolation**: `suppliers/{supplierId}` and `supplierProductMappings/{skartProductId}` (which hold supplier API endpoints, supplier SKU IDs, and wholesale purchase costs) are readable and writable **only** by verified admins or trusted Firebase Cloud Functions (never customers or guests).
2. **PII Split Collection Isolation**: Customer email, phone, and delivery addresses live in `users/{userId}/private/{docId}` — readable and writable exclusively by the authenticated owner (`request.auth.uid == userId`) or a verified admin.
3. **Zero Client Price/Status Spoofing on Orders**: Customers may only create `orders/{orderId}` documents with `status == "pending_verification"`, `serverVerified == false`, and `userId == request.auth.uid`. Customers can never mark an order `confirmed`, `shipped`, `delivered`, or `serverVerified == true`.
4. **No Cross-User List Scraping**: Every `allow list` rule on user-owned collections (`orders`) checks `resource.data.userId == request.auth.uid` (or `isAdmin()`), never delegating filtering to client code.
5. **Immutable & Server-Timestamped Fields**: `userId`, `orderId`, and `createdAt` are immutable on update; `createdAt` / `updatedAt` must equal `request.time`.
6. **Admin Privilege Protection**: Users cannot write to `/admins/{uid}` or set `role` / `isAdmin` fields on their own user profile.

## 2. The "Dirty Dozen" Adversarial Test Payloads
1. **Shadow Field Injection on User Profile**: Create `users/u1` with `{ ..., isAdmin: true }` → **DENIED** (`hasOnly` rejects ghost field).
2. **Cross-User Profile Hijack**: Authenticated as `u1`, create `users/u2` with `userId: "u1"` or `users/u1` with `userId: "u2"` → **DENIED**.
3. **Customer Reading Supplier Purchase Cost**: Authenticated customer runs `get` on `supplierProductMappings/prd-aura-anc-headphones` → **DENIED**.
4. **Customer Reading Supplier Config**: Authenticated customer runs `list` on `suppliers` → **DENIED**.
5. **Unverified Admin Email Spoof**: Token has `email: "shubhamjadhao433@gmail.com"`, `email_verified: false` attempting `write` to `settings/cod_policy` → **DENIED**.
6. **Order Status Self-Confirmation**: Customer creates `orders/ord-1` with `status: "confirmed"` or `serverVerified: true` → **DENIED**.
7. **Order Line Item Orphan Creation**: Customer creates `orders/other-user-order/items/item-1` → **DENIED** (Master Gate checks parent order owner).
8. **Cross-User Order List Scraping**: Authenticated customer queries `orders` without `where('userId', '==', uid)` → **DENIED**.
9. **Terminal State Mutation**: Customer updates an order whose `status` is `"delivered"` or `"cancelled"` → **DENIED**.
10. **PII Leak Attempt**: Customer `u2` calls `get` on `users/u1/private/info` → **DENIED**.
11. **ID Poisoning Attack**: Create `users/` document with a 300-character or `$bad$id` key → **DENIED** (`isValidId` rejects).
12. **Client-Forged Timestamp / Value Poisoning**: Update `orders/ord-1` setting `clientEstimatedTotal: "free"` or `updatedAt: "1999-01-01"` → **DENIED** (`isValidCustomerOrder` + `request.time`).

## 3. Red Team Audit Summary
- **Identity Spoofing**: Closed via `request.auth.uid == userId` and `email_verified == true` checks on all writes.
- **Shadow Updates**: Closed via `hasAll` + `hasOnly` on `create` and `affectedKeys().hasOnly(...)` on every `update` action branch.
- **Value Poisoning**: Closed by wrapping every `allow update` with `isValid[Entity](incoming())`.
- **Recommendation**: Always review and test rules in the Firebase Emulator Suite before enabling live customer traffic or payments.
