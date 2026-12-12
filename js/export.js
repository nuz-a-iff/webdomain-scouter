// CSV + iCalendar exports (pure, no DOM).

/** Quote a CSV cell and neutralise spreadsheet formula injection (= + - @ tab CR). */
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(headers, rows) {
  return [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
}

export function icsEscape(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Fold content lines longer than 75 octets (RFC 5545 §3.1). Input is ASCII here. */
export function foldLine(line) {
  if (line.length <= 75) return line;
  const parts = [line.slice(0, 75)];
  for (let i = 75; i < line.length; i += 74) parts.push(` ${line.slice(i, i + 74)}`);
  return parts.join('\r\n');
}

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');

/**
 * Build a calendar with one all-day event per domain on its expiry date,
 * with reminders 30 and 7 days before.
 * @param {{domain: string, expires: string, registrar?: string}[]} items
 */
export function toIcs(items, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DomainScout//Expiry Watch//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH'
  ];
  for (const item of items) {
    const d = new Date(item.expires);
    if (!item.expires || Number.isNaN(d.getTime())) continue;
    const start = ymd(d);
    const end = ymd(new Date(d.getTime() + 86400000));
    const desc = `${item.domain} expires on ${d.toISOString().slice(0, 10)}${
      item.registrar ? ` (registrar: ${item.registrar})` : ''
    }. Watch for renewal, redemption or drop.`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${item.domain}-${start}@domainscout`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${end}`,
      `SUMMARY:${icsEscape(`Domain expires: ${item.domain}`)}`,
      `DESCRIPTION:${icsEscape(desc)}`,
      'TRANSP:TRANSPARENT'
    );
    for (const days of [30, 7]) {
      lines.push(
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `DESCRIPTION:${icsEscape(`${item.domain} expires in ${days} days`)}`,
        `TRIGGER:-P${days}D`,
        'END:VALARM'
      );
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
