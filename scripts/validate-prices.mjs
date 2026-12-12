// Validates data/prices.json: schema + freshness.
//   node scripts/validate-prices.mjs [--max-age-days 120] [--file data/prices.json]
// Errors (exit 1): schema problems, or lastVerified older than max age.
// Warnings: TLDs with no lastVerified date.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const TLD_KEY = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isPrice = (v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v > 0);

export function validatePrices(data, { now = Date.now(), maxAgeDays = 120 } = {}) {
  const errors = [];
  const warnings = [];

  if (!data || typeof data !== 'object') return { errors: ['root must be an object'], warnings };
  if (typeof data.currency !== 'string' || !/^[A-Z]{3}$/.test(data.currency)) errors.push('currency must be a 3-letter code');

  const ids = new Set();
  if (!Array.isArray(data.registrars) || !data.registrars.length) {
    errors.push('registrars must be a non-empty array');
  } else {
    data.registrars.forEach((r, i) => {
      const at = `registrars[${i}]`;
      if (!r || typeof r.id !== 'string' || !/^[a-z0-9-]+$/.test(r.id)) errors.push(`${at}.id must be a lowercase slug`);
      else if (ids.has(r.id)) errors.push(`${at}.id "${r.id}" is duplicated`);
      else ids.add(r.id);
      if (typeof r?.name !== 'string' || !r.name) errors.push(`${at}.name is required`);
      if (typeof r?.searchUrl !== 'string' || !r.searchUrl.startsWith('https://')) errors.push(`${at}.searchUrl must be an https URL`);
    });
  }

  if (!data.tlds || typeof data.tlds !== 'object' || Array.isArray(data.tlds)) {
    errors.push('tlds must be an object');
    return { errors, warnings };
  }

  for (const [tld, info] of Object.entries(data.tlds)) {
    const at = `tlds.${tld}`;
    if (!TLD_KEY.test(tld)) errors.push(`${at}: key must be a lowercase TLD without a leading dot`);
    if (!info || typeof info !== 'object') {
      errors.push(`${at} must be an object`);
      continue;
    }
    if (info.note !== undefined && typeof info.note !== 'string') errors.push(`${at}.note must be a string`);
    if (info.minYears !== undefined && !(Number.isInteger(info.minYears) && info.minYears >= 1 && info.minYears <= 10)) {
      errors.push(`${at}.minYears must be an integer 1-10`);
    }

    if (info.lastVerified === null || info.lastVerified === undefined) {
      warnings.push(`${at}.lastVerified is not recorded`);
    } else if (typeof info.lastVerified !== 'string' || !DATE.test(info.lastVerified) || Number.isNaN(Date.parse(`${info.lastVerified}T00:00:00Z`))) {
      errors.push(`${at}.lastVerified must be YYYY-MM-DD`);
    } else {
      const age = Math.floor((now - Date.parse(`${info.lastVerified}T00:00:00Z`)) / 86400000);
      if (age < 0) errors.push(`${at}.lastVerified is in the future`);
      else if (age > maxAgeDays) errors.push(`${at}: prices are ${age} days old (max ${maxAgeDays}) — re-verify and update lastVerified`);
    }

    if (!info.prices || typeof info.prices !== 'object') {
      errors.push(`${at}.prices must be an object`);
      continue;
    }
    for (const [regId, p] of Object.entries(info.prices)) {
      const pat = `${at}.prices.${regId}`;
      if (ids.size && !ids.has(regId)) errors.push(`${pat}: unknown registrar id`);
      if (!p || typeof p !== 'object') {
        errors.push(`${pat} must be an object`);
        continue;
      }
      if (!isPrice(p.yr1)) errors.push(`${pat}.yr1 must be a positive number or null`);
      if (!isPrice(p.renew)) errors.push(`${pat}.renew must be a positive number or null`);
    }
  }
  return { errors, warnings };
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = arg('--file', 'data/prices.json');
  const maxAgeDays = Number(arg('--max-age-days', '120'));
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    console.error(`✗ cannot read ${file}: ${err.message}`);
    process.exit(1);
  }
  const { errors, warnings } = validatePrices(data, { maxAgeDays });
  warnings.forEach((w) => console.warn(`⚠ ${w}`));
  errors.forEach((e) => console.error(`✗ ${e}`));
  console.log(`${file}: ${errors.length} error(s), ${warnings.length} warning(s)`);
  process.exit(errors.length ? 1 : 0);
}
