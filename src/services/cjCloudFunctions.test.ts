/**
 * Phase 5G Security & Cloud Functions Unit Test Suite
 * Tests `functions/src/cjCore.ts` helpers directly plus static configuration invariants.
 * Zero live Firebase deployments or live CJ API calls occur in this test file.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildWebhookEventId,
  canUseCjRefreshToken,
  checkPerAdminRateLimit,
  evaluateCjTokenState,
  flattenCjCategories,
  isAllowedCjImageUrl,
  redactCjSecrets,
  validateCjProductId,
  validateCjProductListQuery,
  validateCjSku,
  validateCountryIso2,
  validateLogisticsName,
  validateOptionalIndianPincode,
  validatePositiveQuantity,
  verifyWebhookSignature,
} from '../../functions/src/cjCore.ts';

test('[Phase 5G 01] redactCjSecrets masks API keys, tokens, and headers', () => {
  const dirty =
    'Failed CJUserNum@api@secret123456 accessToken="abc.def.ghi" refreshToken=xyz789 CJ-Access-Token: tok999 webhookSecret=whsec_1';
  const clean = redactCjSecrets(dirty);
  assert.equal(clean.includes('secret123456'), false);
  assert.equal(clean.includes('abc.def.ghi'), false);
  assert.equal(clean.includes('xyz789'), false);
  assert.equal(clean.includes('tok999'), false);
  assert.equal(clean.includes('whsec_1'), false);
  assert.ok(clean.includes('[REDACTED'));
});

test('[Phase 5G 02] verifyWebhookSignature enforces constant-time HMAC-SHA256', () => {
  const secret = 'test-webhook-secret-value';
  const rawBody = JSON.stringify({ messageId: 'evt_123', type: 'ORDER' });
  const validHex = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');

  assert.equal(verifyWebhookSignature({ rawBody, signatureHeader: validHex, secret }), true);
  assert.equal(
    verifyWebhookSignature({ rawBody, signatureHeader: `sha256=${validHex}`, secret }),
    true
  );
  assert.equal(
    verifyWebhookSignature({ rawBody, signatureHeader: validHex, secret: 'wrong-secret' }),
    false
  );
  assert.equal(
    verifyWebhookSignature({ rawBody: rawBody + ' ', signatureHeader: validHex, secret }),
    false
  );
  assert.equal(verifyWebhookSignature({ rawBody, signatureHeader: 'not-hex', secret }), false);
  assert.equal(verifyWebhookSignature({ rawBody, signatureHeader: '', secret }), false);
  assert.equal(verifyWebhookSignature({ rawBody, signatureHeader: validHex, secret: '' }), false);
});

test('[Phase 5G 03] buildWebhookEventId generates deterministic deduplication keys', () => {
  const raw = JSON.stringify({ type: 'PRODUCT', id: '99' });
  const a = buildWebhookEventId({ supplierId: 'cjdropshipping', rawBody: raw });
  const b = buildWebhookEventId({ supplierId: 'cjdropshipping', rawBody: raw });
  const c = buildWebhookEventId({
    supplierId: 'cjdropshipping',
    explicitEventId: 'msg-abc-001',
    rawBody: raw,
  });
  assert.equal(a, b);
  assert.match(a, /^wh_cjdropshipping_[a-f0-9]{32}$/);
  assert.equal(c, 'wh_cjdropshipping_msg-abc-001');
});

test('[Phase 5G 04] CJ token lifecycle handles valid, expiring_soon, expired, and refresh eligibility', () => {
  const now = Date.parse('2026-12-19T00:00:00.000Z');
  assert.equal(evaluateCjTokenState(null, now).status, 'missing');
  assert.equal(
    evaluateCjTokenState(
      { accessToken: 'tok', accessTokenExpiryDate: '2026-12-25T00:00:00.000Z' },
      now
    ).status,
    'valid'
  );
  assert.equal(
    evaluateCjTokenState(
      { accessToken: 'tok', accessTokenExpiryDate: '2026-12-19T12:00:00.000Z' },
      now
    ).status,
    'expiring_soon'
  );
  assert.equal(
    evaluateCjTokenState(
      { accessToken: 'tok', accessTokenExpiryDate: '2026-12-18T00:00:00.000Z' },
      now
    ).status,
    'expired'
  );
  assert.equal(
    canUseCjRefreshToken(
      { refreshToken: 'ref', refreshTokenExpiryDate: '2027-01-10T00:00:00.000Z' },
      now
    ),
    true
  );
  assert.equal(
    canUseCjRefreshToken(
      { refreshToken: 'ref', refreshTokenExpiryDate: '2026-12-01T00:00:00.000Z' },
      now
    ),
    false
  );
});

test('[Phase 5G 05] parameter validators reject malformed input', () => {
  assert.equal(validateCjProductId('1997916830172631042').ok, true);
  assert.equal(validateCjProductId('../etc/passwd').ok, false);
  assert.equal(validateCjSku('CJMY2635731').ok, true);
  assert.equal(validateCjSku('bad sku; drop').ok, false);
  assert.equal(validateCountryIso2('in').ok, true);
  assert.equal(validateCountryIso2('IND').ok, false);
  assert.equal(validateLogisticsName('CJPacket Ordinary').ok, true);
  assert.equal(validateLogisticsName('<script>').ok, false);
  assert.equal(validateOptionalIndianPincode('400001').ok, true);
  assert.equal(validateOptionalIndianPincode('012345').ok, false);
  assert.equal(validatePositiveQuantity(2).ok, true);
  assert.equal(validatePositiveQuantity(0).ok, false);
  assert.equal(validateCjProductListQuery({ page: 1, size: 10, startSellPrice: 1, endSellPrice: 20 }).ok, true);
  assert.equal(validateCjProductListQuery({ page: 1, size: 200 }).ok, false);
  assert.equal(validateCjProductListQuery({ startSellPrice: 50, endSellPrice: 10 }).ok, false);
});

test('[Phase 5G 06] SSRF image proxy allowlist permits CJ CDNs and blocks internal hosts', () => {
  assert.equal(isAllowedCjImageUrl('https://cf.cjdropshipping.com/a.jpg'), true);
  assert.equal(isAllowedCjImageUrl('https://bucket.oss-us-west-1.aliyuncs.com/b.png'), true);
  assert.equal(isAllowedCjImageUrl('http://cf.cjdropshipping.com/a.jpg'), false);
  assert.equal(isAllowedCjImageUrl('https://127.0.0.1/secret'), false);
  assert.equal(isAllowedCjImageUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isAllowedCjImageUrl('https://evil.example/image.png'), false);
});

test('[Phase 5G 07] per-admin sliding window rate limiter blocks bursts cleanly', () => {
  const buckets = new Map<string, number[]>();
  const t0 = 1_000_000;
  assert.equal(checkPerAdminRateLimit(buckets, 'admin1', 2, 10_000, t0).allowed, true);
  assert.equal(checkPerAdminRateLimit(buckets, 'admin1', 2, 10_000, t0 + 100).allowed, true);
  const blocked = checkPerAdminRateLimit(buckets, 'admin1', 2, 10_000, t0 + 200);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);
  assert.equal(checkPerAdminRateLimit(buckets, 'admin2', 2, 10_000, t0 + 200).allowed, true);
  assert.equal(checkPerAdminRateLimit(buckets, 'admin1', 2, 10_000, t0 + 11_000).allowed, true);
});

test('[Phase 5G 08] flattenCjCategories preserves cjCategoryId and deduplicates', () => {
  const cats = flattenCjCategories([
    {
      categoryFirstId: 'c1',
      categoryFirstName: 'Electronics',
      categoryFirstList: [
        {
          categorySecondId: 'c2',
          categorySecondName: 'Audio',
          categorySecondList: [
            { categoryId: 'c3', categoryName: 'Earbuds' },
            { categoryId: 'c3', categoryName: 'Earbuds Duplicate' },
          ],
        },
      ],
    },
  ]);
  assert.equal(cats.length, 3);
  assert.equal(cats[0].cjCategoryId, 'c1');
  assert.equal(cats[2].cjCategoryId, 'c3');
  assert.equal(cats[2].parentPath, 'Electronics / Audio / Earbuds');
});

test('[Phase 5G 09] static security audit verifies explicit DB ID and no bare admin.firestore() in functions/src', () => {
  const fnDir = path.resolve(process.cwd(), 'functions/src');
  const indexSrc = fs.readFileSync(path.join(fnDir, 'index.ts'), 'utf8');
  const cjSrc = fs.readFileSync(path.join(fnDir, 'cjDropshipping.ts'), 'utf8');
  const adminCfg = fs.readFileSync(path.join(fnDir, 'config/firebaseAdmin.ts'), 'utf8');

  assert.equal(/admin\.firestore\s*\(/.test(indexSrc), false);
  assert.equal(/admin\.firestore\s*\(/.test(cjSrc), false);
  assert.ok(adminCfg.includes('ai-studio-skart-8b545c61-e9b4-4b03-8b8c-15582ab2b248'));
  assert.ok(cjSrc.includes("defineSecret('CJ_API_KEY')"));
  assert.ok(cjSrc.includes("defineSecret('CJ_WEBHOOK_SECRET')"));
  assert.ok(cjSrc.includes("ENABLE_CJ_WEBHOOKS === 'true'"));
  // Secret should NOT be bound to cjGetStatusAdmin, cjImageProxyAdmin, or cjPreviewOrderDryRunAdmin
  assert.match(cjSrc, /export const cjGetStatusAdmin = onCall\(CALLABLE_BASE_OPTS,/);
  assert.match(cjSrc, /export const cjImageProxyAdmin = onCall\(CALLABLE_BASE_OPTS,/);
  assert.match(cjSrc, /export const cjPreviewOrderDryRunAdmin = onCall\(CALLABLE_BASE_OPTS,/);
});
