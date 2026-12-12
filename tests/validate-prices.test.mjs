import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validatePrices } from '../scripts/validate-prices.mjs';

const data = JSON.parse(readFileSync(new URL('../data/prices.json', import.meta.url), 'utf8'));
const clone = () => structuredClone(data);
const NOW = Date.parse('2026-12-11T00:00:00Z');

test('shipped prices.json has no schema errors', () => {
  const { errors } = validatePrices(data, { now: NOW, maxAgeDays: 100000 });
  assert.deepEqual(errors, []);
});

test('missing lastVerified is a warning, stale is an error', () => {
  const d = clone();
  d.tlds.com.lastVerified = null;
  d.tlds.net.lastVerified = '2026-01-01';
  d.tlds.org.lastVerified = '2026-12-01';
  const { errors, warnings } = validatePrices(d, { now: NOW, maxAgeDays: 120 });
  assert.ok(warnings.some((w) => w.includes('tlds.com.lastVerified')));
  assert.ok(errors.some((e) => e.includes('tlds.net') && e.includes('days old')));
  assert.ok(!errors.some((e) => e.includes('tlds.org')));
});

test('catches bad prices, unknown registrars and bad keys', () => {
  const d = clone();
  d.tlds.com.prices.cloudflare.yr1 = -1;
  d.tlds.com.prices.nobody = { yr1: 1, renew: 1 };
  d.tlds['.bad'] = { prices: {} };
  d.registrars[1].searchUrl = 'http://insecure.example';
  const { errors } = validatePrices(d, { now: NOW, maxAgeDays: 100000 });
  assert.ok(errors.some((e) => e.includes('cloudflare.yr1')));
  assert.ok(errors.some((e) => e.includes('nobody: unknown registrar')));
  assert.ok(errors.some((e) => e.includes('tlds..bad')));
  assert.ok(errors.some((e) => e.includes('searchUrl')));
});
