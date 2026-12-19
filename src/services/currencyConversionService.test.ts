import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertUsdToInr,
  convertAmountToInr,
  computeLandedPricingBreakdown,
  isValidExchangeRate,
  parseExchangeRateInput,
} from './currencyConversionService.ts';

test('Currency conversion service: parseExchangeRateInput & isValidExchangeRate', () => {
  assert.equal(isValidExchangeRate(85), true);
  assert.equal(isValidExchangeRate(0), false);
  assert.equal(isValidExchangeRate(-5), false);
  assert.equal(isValidExchangeRate('85'), false);
  assert.equal(isValidExchangeRate(NaN), false);

  assert.equal(parseExchangeRateInput('92.5'), 92.5);
  assert.equal(parseExchangeRateInput('  '), null);
  assert.equal(parseExchangeRateInput('-10'), null);
  assert.equal(parseExchangeRateInput(null), null);
});

test('Currency conversion service: convertUsdToInr fails closed on invalid FX rate', () => {
  const invalid = convertUsdToInr(10, 0);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.inrAmount, null);
  assert.equal(invalid.error?.includes('missing or invalid'), true);

  const valid = convertUsdToInr(10, 85);
  assert.equal(valid.ok, true);
  assert.equal(valid.inrAmount, 850);
});

test('Currency conversion service: convertAmountToInr never treats USD as 1:1 INR', () => {
  const unconfigured = convertAmountToInr(25, 'USD', null);
  assert.equal(unconfigured.ok, false);
  assert.equal(unconfigured.inrAmount, null);

  const configured = convertAmountToInr(20, 'USD', 80);
  assert.equal(configured.ok, true);
  assert.equal(configured.inrAmount, 1600);
});

test('Currency conversion service: computeLandedPricingBreakdown computes all 7 visibility metrics correctly', () => {
  const bd = computeLandedPricingBreakdown({
    supplierCost: 10,
    supplierCurrency: 'USD',
    usdToInrRate: 85,
    shippingCostInr: 150,
    otherCostsInr: 50,
    sellingPriceInr: 1499,
  });

  assert.equal(bd.fxRateValid, true);
  assert.equal(bd.autoPricingBlocked, false);
  assert.equal(bd.originalSupplierCostUsd, 10);
  assert.equal(bd.convertedSupplierCostInr, 850);
  assert.equal(bd.shippingCostInr, 150);
  assert.equal(bd.otherCostsInr, 50);
  assert.equal(bd.totalLandedCostInr, 1050);
  assert.equal(bd.sellingPriceInr, 1499);
  assert.equal(bd.estimatedGrossProfitInr, 449);
  assert.equal(bd.grossMarginPct, 30);
});

test('Currency conversion service: computeLandedPricingBreakdown blocks auto pricing when FX rate is invalid', () => {
  const blocked = computeLandedPricingBreakdown({
    supplierCost: 10,
    supplierCurrency: 'USD',
    usdToInrRate: 0,
    sellingPriceInr: 1499,
  });

  assert.equal(blocked.fxRateValid, false);
  assert.equal(blocked.autoPricingBlocked, true);
  assert.equal(blocked.totalLandedCostInr, null);
  assert.equal(blocked.estimatedGrossProfitInr, null);
});
