// Registrar pricing: data lives in data/prices.json.

let DATA = { currency: 'USD', registrars: [], tlds: {} };

export function setPricing(data) {
  DATA = data;
}

export function getPricing() {
  return DATA;
}

export async function loadPricing(url = 'data/prices.json') {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`prices.json HTTP ${res.status}`);
  setPricing(await res.json());
  return DATA;
}

export const registrars = () => DATA.registrars || [];
export const pricedTlds = () => Object.keys(DATA.tlds || {});
export const tldInfo = (tld) => DATA.tlds?.[tld] ?? null;

export function checkoutUrl(registrar, domain) {
  return registrar.searchUrl.replaceAll('{domain}', encodeURIComponent(domain));
}

export function fallbackSearchUrl(domain) {
  return `https://porkbun.com/checkout/search?q=${encodeURIComponent(domain)}`;
}

/**
 * Total cost for a term. Year 1 at the promo rate, then renewals.
 * TLDs with a minimum term (e.g. .ai = 2 years) are charged for at least that many years.
 */
export function computeTermCost(price, years, minYears = 1) {
  if (!price || price.yr1 === null || price.yr1 === undefined) return null;
  const y = Math.max(years, minYears || 1);
  if (y === 1) return price.yr1;
  if (price.renew === null || price.renew === undefined) return null;
  return round2(price.yr1 + price.renew * (y - 1));
}

const round2 = (n) => Math.round(n * 100) / 100;

export function effectiveYears(tld, years) {
  return Math.max(years, tldInfo(tld)?.minYears || 1);
}

export function getOffers(tld, domain, years, sortKey = 'tco') {
  const info = tldInfo(tld);
  if (!info) return [];
  const offers = registrars().map((reg) => {
    const p = info.prices?.[reg.id] || { yr1: null, renew: null };
    return {
      ...reg,
      yr1: p.yr1 ?? null,
      renew: p.renew ?? null,
      tco: computeTermCost(p, years, info.minYears),
      checkoutUrl: checkoutUrl(reg, domain)
    };
  });
  const key = sortKey === 'yr1' ? 'yr1' : sortKey === 'renew' ? 'renew' : 'tco';
  return offers.sort((a, b) => (a[key] ?? Infinity) - (b[key] ?? Infinity));
}

export function getBestSummary(tld, years) {
  const info = tldInfo(tld);
  if (!info) return null;
  let bestYr1 = null;
  let bestYr1Reg = '';
  let bestTco = null;
  let bestTcoReg = '';
  for (const reg of registrars()) {
    const p = info.prices?.[reg.id];
    if (!p) continue;
    if (p.yr1 !== null && p.yr1 !== undefined && (bestYr1 === null || p.yr1 < bestYr1)) {
      bestYr1 = p.yr1;
      bestYr1Reg = reg.name;
    }
    const tco = computeTermCost(p, years, info.minYears);
    if (tco !== null && (bestTco === null || tco < bestTco)) {
      bestTco = tco;
      bestTcoReg = reg.name;
    }
  }
  return { bestYr1, bestYr1Reg, bestTco, bestTcoReg };
}

/** Days since the TLD's prices were last verified, or null when no date is recorded. */
export function priceAgeDays(tld, now = Date.now()) {
  const d = tldInfo(tld)?.lastVerified;
  if (!d) return null;
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isNaN(t) ? null : Math.floor((now - t) / 86400000);
}
