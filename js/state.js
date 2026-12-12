import { normalizeSuffix } from './domain.js';

const SHORTLIST_KEY = 'domainscout_shortlist_v1';
const SETTINGS_KEY = 'domainscout_settings_v2';

export const POPULAR_TLDS = ['com', 'io', 'ai', 'dev', 'app', 'co'];
export const SAMPLE_SCAN = ['github.com', 'github.io', 'github.ai', 'lumina-scout-demo-2026.dev', 'lumina-scout-demo-2026.com'];
export const MAX_SCAN = 20;

export const state = {
  mode: 'single',
  selectedTlds: [...POPULAR_TLDS],
  customTlds: [],
  autoScanSample: false,
  results: [],
  filter: 'all',
  termYears: 5,
  sortPricing: 'tco',
  chartTld: 'com',
  shortlist: [],
  scanController: null,
  nearby: {
    base: '',
    suffix: 'com',
    batch: 0,
    items: [],
    filter: 'available',
    controller: null
  }
};

function read(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or disabled */
  }
}

export function loadPersisted() {
  const list = read(SHORTLIST_KEY);
  if (Array.isArray(list)) {
    state.shortlist = list
      .filter((s) => s && typeof s.domain === 'string')
      .map((s) => ({ ...s, status: s.status === 'loading' ? 'unknown' : s.status }));
  }
  const settings = read(SETTINGS_KEY);
  if (settings) {
    if (Array.isArray(settings.customTlds)) {
      state.customTlds = settings.customTlds.map(normalizeSuffix).filter(Boolean);
    }
    if (Array.isArray(settings.selectedTlds)) {
      state.selectedTlds = settings.selectedTlds.map(normalizeSuffix).filter(Boolean);
    }
    if ([1, 3, 5].includes(settings.termYears)) state.termYears = settings.termYears;
    if (['tco', 'yr1', 'renew'].includes(settings.sortPricing)) state.sortPricing = settings.sortPricing;
    state.autoScanSample = settings.autoScanSample === true;
  }
}

export function saveSettings() {
  write(SETTINGS_KEY, {
    customTlds: state.customTlds,
    selectedTlds: state.selectedTlds,
    termYears: state.termYears,
    sortPricing: state.sortPricing,
    autoScanSample: state.autoScanSample
  });
}

export function saveShortlist() {
  write(SHORTLIST_KEY, state.shortlist);
}

// Shareable URLs: ?q=github&tlds=com,io,ai   or   ?bulk=a.com,b.io
export function readUrlParams() {
  const p = new URLSearchParams(location.search);
  const tlds = (p.get('tlds') || '')
    .split(',')
    .map(normalizeSuffix)
    .filter(Boolean);
  const bulk = (p.get('bulk') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return { q: (p.get('q') || '').trim(), tlds, bulk };
}

export function writeUrlParams({ q = '', tlds = [], bulk = [] }) {
  const p = new URLSearchParams();
  if (bulk.length) p.set('bulk', bulk.join(','));
  else if (q) {
    p.set('q', q);
    if (tlds.length && !q.includes('.')) p.set('tlds', tlds.join(','));
  }
  const qs = p.toString();
  history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
}
