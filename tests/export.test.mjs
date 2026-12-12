import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, toCsv, toIcs, icsEscape, foldLine } from '../js/export.js';

test('csvCell neutralises formula injection', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('+1'), '"\'+1"');
  assert.equal(csvCell('-cmd'), '"\'-cmd"');
  assert.equal(csvCell('@SUM(A1)'), '"\'@SUM(A1)"');
  assert.equal(csvCell('normal'), '"normal"');
  assert.equal(csvCell(null), '""');
});

test('toCsv joins rows with CRLF', () => {
  assert.equal(toCsv(['a', 'b'], [['1', '2']]), '"a","b"\r\n"1","2"');
});

test('icsEscape and foldLine', () => {
  assert.equal(icsEscape('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
  const folded = foldLine('X'.repeat(160));
  assert.ok(folded.split('\r\n').every((l) => l.length <= 75));
  assert.equal(folded.replace(/\r\n /g, ''), 'X'.repeat(160));
});

test('toIcs builds all-day events with reminders and skips missing dates', () => {
  const ics = toIcs(
    [
      { domain: 'example.com', expires: '2027-10-09T18:20:50Z', registrar: 'Example, Inc.' },
      { domain: 'nodate.com', expires: null }
    ],
    new Date('2026-12-11T00:00:00Z')
  );
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 1);
  assert.match(ics, /DTSTART;VALUE=DATE:20271009/);
  assert.match(ics, /DTEND;VALUE=DATE:20271010/);
  assert.match(ics, /TRIGGER:-P30D/);
  assert.match(ics, /TRIGGER:-P7D/);
  assert.match(ics, /DTSTAMP:20261211T000000Z/);
  assert.ok(!ics.includes('nodate.com'));
});
