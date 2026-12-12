import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNearbyCandidates, buildLookalikeCandidates, spellingVariants, lookalikeLabels, NEARBY_BATCH_COUNT } from '../js/nearby.js';
import { isValidLabel } from '../js/domain.js';

test('first batch uses the primary suffix and excludes known domains', () => {
  const c = buildNearbyCandidates('github', 'co.uk', 0, new Set(['getgithub.co.uk']));
  assert.ok(c.some((x) => x.domain === 'githubhq.co.uk' && x.tld === 'co.uk'));
  assert.ok(!c.some((x) => x.domain === 'getgithub.co.uk'));
  assert.ok(c.every((x) => x.status === 'loading'));
});

test('batches cycle', () => {
  const a = buildNearbyCandidates('nova', 'com', 0).map((x) => x.domain);
  const b = buildNearbyCandidates('nova', 'com', NEARBY_BATCH_COUNT).map((x) => x.domain);
  assert.deepEqual(a, b);
});

test('spelling variants: letter drop, plural, number swap', () => {
  const labels = spellingVariants('flicker').map((v) => v.label);
  assert.ok(labels.includes('flickr'));
  assert.ok(labels.includes('flickers'));
  assert.ok(spellingVariants('happy').some((v) => v.label === 'happies'));
  assert.ok(spellingVariants('gotoapp').some((v) => v.label === 'go2app'));
  assert.ok(!spellingVariants('github').some((v) => v.label === 'github'));
});

test('lookalikes are valid, unique, capped and exclude the original', () => {
  const l = lookalikeLabels('stripe', 15);
  assert.ok(l.length <= 15 && l.length > 0);
  assert.equal(new Set(l).size, l.length);
  assert.ok(!l.includes('stripe'));
  assert.ok(l.every(isValidLabel));
  assert.ok(l.includes('tripe') && l.includes('tsripe') && l.includes('sstripe'));
  const c = buildLookalikeCandidates('stripe', 'com');
  assert.ok(c.every((x) => x.category === 'Lookalike' && x.domain.endsWith('.com')));
});

test('invalid base returns nothing', () => {
  assert.deepEqual(buildNearbyCandidates('-bad', 'com'), []);
  assert.deepEqual(buildLookalikeCandidates('', 'com'), []);
});
