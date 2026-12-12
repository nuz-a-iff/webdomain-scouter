import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseRdapResponse,
  classifyLookup,
  buildResult,
  buildBootstrapMap,
  createCache,
  createLimiter,
  detectFlags,
  eppLabel,
  describeLifecycle
} from '../js/rdap.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

test('parseRdapResponse extracts owner, registrar, events, nameservers', () => {
  const r = parseRdapResponse(fixture('rdap-registered.json'));
  assert.equal(r.owner, 'Jane Example (Example Scout LLC)');
  assert.equal(r.ownerRedacted, false);
  assert.equal(r.registrar, 'Example Registrar, Inc.');
  assert.equal(r.created, '2007-10-09T18:20:50Z');
  assert.equal(r.expires, '2027-10-09T18:20:50Z');
  assert.equal(r.updated, '2024-09-07T09:18:27Z');
  assert.deepEqual(r.nameservers, ['dns1.example-ns.net', 'dns2.example-ns.net']);
  assert.equal(r.eppStatus.length, 3);
});

test('parseRdapResponse detects redaction (RFC 9537 + placeholder text)', () => {
  const r = parseRdapResponse(fixture('rdap-redacted.json'));
  assert.equal(r.ownerRedacted, true);
  assert.match(r.owner, /Redacted/);
  assert.equal(r.registrar, '9999');
});

test('classifyLookup only says available when registry 404 AND NXDOMAIN', () => {
  const NX = { status: 3, ns: [] };
  const OK = { status: 0, ns: ['ns1.x.com'] };
  assert.equal(classifyLookup({ kind: 'found' }, NX), 'registered');
  assert.equal(classifyLookup({ kind: 'not-found' }, NX), 'available');
  assert.equal(classifyLookup({ kind: 'not-found' }, null), 'likely');
  assert.equal(classifyLookup({ kind: 'not-found' }, OK), 'unknown');
  assert.equal(classifyLookup({ kind: 'no-service' }, NX), 'likely');
  assert.equal(classifyLookup({ kind: 'ambiguous-404' }, NX), 'likely');
  assert.equal(classifyLookup({ kind: 'error' }, OK), 'registered');
  assert.equal(classifyLookup({ kind: 'error' }, null), 'unknown');
  assert.equal(classifyLookup({ kind: 'error' }, { status: 2, ns: [] }), 'unknown');
});

test('buildResult notes why a result is not conclusive', () => {
  const r = buildResult('foo.io', { kind: 'no-service', source: null }, { status: 3, ns: [] }, 1);
  assert.equal(r.status, 'likely');
  assert.match(r.errorMsg, /No RDAP service published for \.io/);
  const reg = buildResult('bar.io', { kind: 'error', error: 'RDAP timed out', source: 'registry' }, { status: 0, ns: ['ns1.a.net'] }, 1);
  assert.equal(reg.status, 'registered');
  assert.deepEqual(reg.nameservers, ['ns1.a.net']);
  assert.equal(reg.registrar, 'Check registrar WHOIS');
});

test('buildResult picks up premium notices from a registry 404 body', () => {
  const r = buildResult('x.com', { kind: 'not-found', source: 'registry', body: { notices: [{ description: ['This is a Premium name'] }] } }, { status: 3, ns: [] });
  assert.equal(r.flags.premium, true);
  assert.equal(detectFlags(null).premium, false);
});

test('buildBootstrapMap prefers https and adds trailing slash', () => {
  const map = buildBootstrapMap({
    services: [
      [['com', 'net'], ['http://rdap.example/', 'https://rdap.example/com/v1']],
      [['org'], ['https://rdap.org-registry.example/']]
    ]
  });
  assert.equal(map.com, 'https://rdap.example/com/v1/');
  assert.equal(map.net, 'https://rdap.example/com/v1/');
  assert.equal(map.org, 'https://rdap.org-registry.example/');
});

test('createCache honours TTL', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  let now = 1000;
  const cache = createCache(storage, () => now);
  cache.set('a.com', { status: 'available' }, 500);
  assert.deepEqual(cache.get('a.com'), { status: 'available' });
  now = 1600;
  assert.equal(cache.get('a.com'), null);
  cache.set('b.com', { status: 'unknown' }, undefined);
  assert.equal(cache.get('b.com'), null);
});

test('createLimiter never exceeds max concurrency', async () => {
  const run = createLimiter(2);
  let active = 0;
  let peak = 0;
  const job = () =>
    run(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
    });
  await Promise.all(Array.from({ length: 7 }, job));
  assert.equal(peak, 2);
});

test('createLimiter rejects queued jobs whose signal aborted', async () => {
  const run = createLimiter(1);
  const ctrl = new AbortController();
  const first = run(() => new Promise((r) => setTimeout(r, 20)));
  const second = run(() => 'never', ctrl.signal);
  ctrl.abort();
  await first;
  await assert.rejects(second);
});

test('eppLabel and describeLifecycle', () => {
  assert.equal(eppLabel('clientTransferProhibited'), 'Transfer locked (registrar)');
  assert.equal(eppLabel('pending delete'), 'Pending delete — dropping soon');
  assert.equal(eppLabel('somethingNew'), 'somethingNew');
  const now = Date.parse('2026-12-01T00:00:00Z');
  const chips = describeLifecycle(['pendingDelete', 'serverHold'], '2026-12-15T00:00:00Z', now);
  assert.deepEqual(chips.map((c) => c.tone), ['drop', 'hold', 'expiring']);
  assert.deepEqual(describeLifecycle([], '2026-11-01T00:00:00Z', now).map((c) => c.tone), ['expired']);
});
