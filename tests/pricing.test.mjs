import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setPricing, computeTermCost, getOffers, getBestSummary, checkoutUrl, effectiveYears, priceAgeDays } from '../js/pricing.js';

const data = JSON.parse(readFileSync(new URL('../data/prices.json', import.meta.url), 'utf8'));
setPricing(data);

test('computeTermCost: year 1 then renewals', () => {
  assert.equal(computeTermCost({ yr1: 3.8, renew: 10.88 }, 1), 3.8);
  assert.equal(computeTermCost({ yr1: 3.8, renew: 10.88 }, 5), 47.32);
  assert.equal(computeTermCost({ yr1: null, renew: 22.99 }, 5), null);
  assert.equal(computeTermCost({ yr1: 14.98, renew: null }, 3), null);
  assert.equal(computeTermCost(null, 3), null);
});

test('computeTermCost: minimum term (.ai = 2 years) applies to a 1-year view', () => {
  assert.equal(computeTermCost({ yr1: 80, renew: 80 }, 1, 2), 160);
  assert.equal(effectiveYears('ai', 1), 2);
  assert.equal(effectiveYears('com', 1), 1);
});

test('getOffers sorts by the chosen key with unknown prices last', () => {
  const offers = getOffers('com', 'x.com', 1, 'yr1');
  assert.equal(offers[0].id, 'spaceship');
  assert.equal(offers.at(-1).yr1, null);
  assert.ok(offers.every((o) => typeof o.checkoutUrl === 'string'));
});

test('getBestSummary finds cheapest year-1 and term total', () => {
  const s = getBestSummary('com', 5);
  assert.equal(s.bestYr1, 3.8);
  assert.equal(s.bestYr1Reg, 'Spaceship');
  assert.ok(s.bestTco > 0);
  assert.equal(getBestSummary('nope', 5), null);
});

test('checkoutUrl encodes the domain', () => {
  const reg = data.registrars.find((r) => r.id === 'porkbun');
  assert.equal(checkoutUrl(reg, 'a b.com'), 'https://porkbun.com/checkout/search?q=a%20b.com');
});

test('priceAgeDays returns null without a verification date', () => {
  setPricing({ ...data, tlds: { ...data.tlds, zz: { prices: {}, lastVerified: '2026-12-01' } } });
  assert.equal(priceAgeDays('zz', Date.parse('2026-12-11T00:00:00Z')), 10);
  assert.equal(priceAgeDays('com'), null);
  setPricing(data);
});
