import { isValidLabel } from './domain.js';

// Spelling variants -------------------------------------------------------
const DROPS = [
  [/er$/, 'r'],      // flicker -> flickr
  [/ck/, 'k'],       // stack -> stak
  [/ph/, 'f'],       // photo -> foto
  [/ou/, 'u'],       // cloud -> clud
  [/([a-z])\1/, '$1'] // dribbble -> dribble (collapse one double letter)
];
const NUMBER_SWAPS = [
  [/too|to/, '2'],
  [/four|for/, '4'],
  [/one|won/, '1'],
  [/eight|ate/, '8']
];

export function spellingVariants(label) {
  const out = [];
  const push = (domainLabel, category) => {
    if (domainLabel !== label && isValidLabel(domainLabel) && !out.some((o) => o.label === domainLabel)) {
      out.push({ label: domainLabel, category });
    }
  };
  for (const [re, rep] of DROPS) push(label.replace(re, rep), 'Letter drop');
  if (/y$/.test(label) && !/[aeiou]y$/.test(label)) push(label.replace(/y$/, 'ies'), 'Plural');
  else if (!/s$/.test(label)) push(`${label}s`, 'Plural');
  for (const [re, rep] of NUMBER_SWAPS) push(label.replace(re, rep), 'Number swap');
  return out;
}

/** Typo variants (omission, transposition, duplication), used to list TAKEN lookalikes. */
export function lookalikeLabels(label, max = 15) {
  const set = new Set();
  const omissions = [];
  const swaps = [];
  const doubles = [];
  for (let i = 0; i < label.length; i++) {
    omissions.push(label.slice(0, i) + label.slice(i + 1));
    doubles.push(label.slice(0, i + 1) + label[i] + label.slice(i + 1));
    if (i < label.length - 1 && label[i] !== label[i + 1]) {
      swaps.push(label.slice(0, i) + label[i + 1] + label[i] + label.slice(i + 2));
    }
  }
  // Interleave the three kinds so a cap still covers each of them.
  const longest = Math.max(omissions.length, swaps.length, doubles.length);
  for (let i = 0; i < longest && set.size < max; i++) {
    for (const v of [omissions[i], swaps[i], doubles[i]]) {
      if (v && v !== label && v.length >= 2 && isValidLabel(v) && set.size < max) set.add(v);
    }
  }
  return [...set];
}

// Candidate batches -------------------------------------------------------
function batches(base, suffix) {
  return [
    [
      [`get${base}.${suffix}`, 'Prefix'],
      [`try${base}.${suffix}`, 'Prefix'],
      [`use${base}.${suffix}`, 'Prefix'],
      [`${base}hq.${suffix}`, 'Suffix'],
      [`${base}app.${suffix}`, 'Suffix'],
      [`${base}labs.${suffix}`, 'Suffix'],
      [`${base}hub.${suffix}`, 'Suffix'],
      [`${base}ly.${suffix}`, 'Brandable'],
      [`${base}ify.${suffix}`, 'Brandable'],
      [`${base}.io`, 'Alt TLD'],
      [`${base}.ai`, 'Alt TLD'],
      [`${base}.dev`, 'Alt TLD'],
      [`${base}.app`, 'Alt TLD'],
      [`${base}.co`, 'Alt TLD'],
      [`${base}.xyz`, 'Alt TLD']
    ],
    [
      [`go${base}.${suffix}`, 'Prefix'],
      [`hey${base}.${suffix}`, 'Prefix'],
      [`my${base}.${suffix}`, 'Prefix'],
      [`with${base}.${suffix}`, 'Prefix'],
      [`${base}cloud.${suffix}`, 'Suffix'],
      [`${base}now.${suffix}`, 'Suffix'],
      [`${base}pro.${suffix}`, 'Suffix'],
      [`${base}studio.${suffix}`, 'Suffix'],
      [`${base}-hq.${suffix}`, 'Hyphenated'],
      [`${base}-app.${suffix}`, 'Hyphenated'],
      [`get${base}.io`, 'Prefix + Alt'],
      [`${base}hq.ai`, 'Suffix + Alt']
    ],
    [
      [`join${base}.${suffix}`, 'Prefix'],
      [`meet${base}.${suffix}`, 'Prefix'],
      [`${base}tech.${suffix}`, 'Suffix'],
      [`${base}works.${suffix}`, 'Suffix'],
      [`${base}base.${suffix}`, 'Suffix'],
      [`${base}flow.${suffix}`, 'Suffix'],
      [`${base}.me`, 'Alt TLD'],
      [`${base}.net`, 'Alt TLD'],
      [`${base}.org`, 'Alt TLD']
    ],
    spellingVariants(base).flatMap((v) => [
      [`${v.label}.${suffix}`, v.category],
      ...(suffix !== 'com' ? [[`${v.label}.com`, `${v.category} + .com`]] : [])
    ])
  ];
}

export const NEARBY_BATCH_COUNT = 4;

/**
 * @param {string} base     valid label, e.g. "github"
 * @param {string} suffix   public suffix, e.g. "com" or "co.uk"
 * @param {number} index    batch index (cycles)
 * @param {Set<string>} exclude  domains already shown
 */
export function buildNearbyCandidates(base, suffix, index = 0, exclude = new Set()) {
  if (!isValidLabel(base) || !suffix) return [];
  const list = batches(base, suffix);
  const chosen = list[index % list.length];
  const seen = new Set();
  return chosen
    .filter(([domain]) => {
      const label = domain.slice(0, domain.indexOf('.'));
      if (!isValidLabel(label) || exclude.has(domain) || seen.has(domain)) return false;
      seen.add(domain);
      return true;
    })
    .map(([domain, category]) => ({
      domain,
      tld: domain.slice(domain.indexOf('.') + 1),
      category,
      status: 'loading'
    }));
}

export function buildLookalikeCandidates(base, suffix, exclude = new Set()) {
  if (!isValidLabel(base) || !suffix) return [];
  return lookalikeLabels(base)
    .map((label) => `${label}.${suffix}`)
    .filter((domain) => !exclude.has(domain))
    .map((domain) => ({ domain, tld: suffix, category: 'Lookalike', status: 'loading' }));
}
