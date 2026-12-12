import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDomain, isValidHostname, splitDomain, toRegistrable, toLabel, normalizeSuffix } from '../js/domain.js';

test('normalizeDomain strips scheme, www, path, port and trailing dot', () => {
  assert.equal(normalizeDomain('https://www.Example.com/path?x=1'), 'example.com');
  assert.equal(normalizeDomain('example.com:8080'), 'example.com');
  assert.equal(normalizeDomain('example.com.'), 'example.com');
  assert.equal(normalizeDomain('  Example.COM  '), 'example.com');
});

test('normalizeDomain converts IDN to punycode instead of stripping', () => {
  assert.equal(normalizeDomain('münchen.de'), 'xn--mnchen-3ya.de');
  assert.equal(toLabel('münchen'), 'xn--mnchen-3ya');
});

test('normalizeDomain rejects garbage', () => {
  assert.equal(normalizeDomain(''), '');
  assert.equal(normalizeDomain(null), '');
  assert.equal(normalizeDomain('exa%mple.com'), '');
});

test('isValidHostname enforces label rules', () => {
  assert.ok(isValidHostname('a-b.com'));
  assert.ok(!isValidHostname('-ab.com'));
  assert.ok(!isValidHostname('ab-.com'));
  assert.ok(!isValidHostname('com'));
  assert.ok(!isValidHostname(`${'a'.repeat(64)}.com`));
});

test('splitDomain handles multi-label public suffixes', () => {
  assert.deepEqual(splitDomain('a.b.co.uk'), { label: 'b', suffix: 'co.uk', registrable: 'b.co.uk', tld: 'uk' });
  assert.deepEqual(splitDomain('blog.github.com'), { label: 'github', suffix: 'com', registrable: 'github.com', tld: 'com' });
  assert.equal(splitDomain('co.uk'), null);
});

test('toRegistrable reduces subdomains', () => {
  assert.equal(toRegistrable('https://shop.example.com.au/cart'), 'example.com.au');
  assert.equal(toRegistrable('nodot'), null);
});

test('normalizeSuffix cleans custom TLD input', () => {
  assert.equal(normalizeSuffix('.Tech'), 'tech');
  assert.equal(normalizeSuffix('.org.uk'), 'org.uk');
  assert.equal(normalizeSuffix('..'), '');
  assert.equal(normalizeSuffix('-bad'), '');
});
