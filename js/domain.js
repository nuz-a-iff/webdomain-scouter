import { MULTI_LABEL_SUFFIXES } from './psl.js';

/**
 * Normalise user input into an ASCII hostname.
 * - strips scheme, path, query, port, "www." and trailing dots
 * - converts Unicode (IDN) names to punycode via the URL parser
 * Returns '' when the input cannot be a hostname.
 */
export function normalizeDomain(raw) {
  if (raw === null || raw === undefined) return '';
  let s = String(raw).trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return '';
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  s = s.split(/[/?#]/)[0];
  s = s.replace(/^www\./, '').replace(/\.+$/, '');
  if (!s) return '';
  try {
    const host = new URL(`http://${s}`).hostname;
    return /^[a-z0-9.-]+$/.test(host) ? host : '';
  } catch {
    return '';
  }
}

const LABEL_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

export function isValidLabel(label) {
  return typeof label === 'string' && LABEL_RE.test(label);
}

export function isValidHostname(host) {
  if (!host || host.length > 253) return false;
  const labels = host.split('.');
  return labels.length >= 2 && labels.every(isValidLabel);
}

/**
 * Split a hostname into its registrable parts using the public-suffix snapshot.
 * "blog.example.co.uk" -> { label: 'example', suffix: 'co.uk', registrable: 'example.co.uk', tld: 'uk' }
 */
export function splitDomain(host) {
  if (!host) return null;
  const labels = host.split('.');
  if (labels.length < 2) return null;
  let suffix = labels[labels.length - 1];
  for (let n = Math.min(3, labels.length); n >= 2; n--) {
    const candidate = labels.slice(-n).join('.');
    if (MULTI_LABEL_SUFFIXES.has(candidate)) {
      suffix = candidate;
      break;
    }
  }
  const suffixLen = suffix.split('.').length;
  if (labels.length <= suffixLen) return null;
  const label = labels[labels.length - suffixLen - 1];
  return {
    label,
    suffix,
    registrable: `${label}.${suffix}`,
    tld: labels[labels.length - 1]
  };
}

/** Raw input -> registrable domain, or null when invalid. */
export function toRegistrable(raw) {
  const host = normalizeDomain(raw);
  if (!isValidHostname(host)) return null;
  const parts = splitDomain(host);
  return parts && isValidLabel(parts.label) ? parts.registrable : null;
}

/** Raw keyword -> a single valid label (punycoded), or '' */
export function toLabel(raw) {
  const host = normalizeDomain(raw);
  if (!host) return '';
  const first = host.split('.')[0];
  return isValidLabel(first) ? first : '';
}

/** Clean a custom TLD/suffix such as ".org.uk" or "Tech" -> "org.uk" / "tech", or '' */
export function normalizeSuffix(raw) {
  const cleaned = String(raw || '').trim().toLowerCase().replace(/^\.+/, '').replace(/\.+$/, '');
  if (!cleaned) return '';
  const host = normalizeDomain(`a.${cleaned}`);
  if (!host.startsWith('a.')) return '';
  const suffix = host.slice(2);
  return suffix.split('.').every(isValidLabel) && /[a-z]/.test(suffix.split('.').pop()) ? suffix : '';
}
