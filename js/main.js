import { state, POPULAR_TLDS, SAMPLE_SCAN, MAX_SCAN, loadPersisted, saveSettings, saveShortlist, readUrlParams, writeUrlParams } from './state.js';
import { $, showToast, announce, downloadText, copyText, openModal, closeModal, refreshIcons } from './dom.js';
import { toRegistrable, toLabel, splitDomain, normalizeSuffix } from './domain.js';
import { lookupDomain } from './rdap.js';
import { loadPricing, pricedTlds, tldInfo, getBestSummary } from './pricing.js';
import { buildNearbyCandidates, buildLookalikeCandidates, NEARBY_BATCH_COUNT } from './nearby.js';
import { toCsv, toIcs } from './export.js';
import { scheduleRender, renderAll } from './render.js';
import { isFreeStatus } from './util.js';

// ---------------------------------------------------------------------------
// Lookup orchestration
// ---------------------------------------------------------------------------
function pendingItem(domain, expanded = false) {
  return {
    domain,
    tld: splitDomain(domain)?.suffix ?? domain.slice(domain.indexOf('.') + 1),
    status: 'loading',
    owner: null,
    registrar: null,
    created: null,
    expires: null,
    updated: null,
    nameservers: [],
    eppStatus: [],
    flags: { premium: false, reserved: false },
    rawRdap: null,
    errorMsg: null,
    expanded
  };
}

/** Keep shortlist entries in step with the latest lookup of the same domain. */
function syncShortlist(item) {
  const entry = state.shortlist.find((s) => s.domain === item.domain);
  if (!entry || item.status === 'loading') return;
  Object.assign(entry, { status: item.status, expires: item.expires || null, registrar: item.registrar || null, checkedAt: item.checkedAt || Date.now() });
  saveShortlist();
  scheduleRender('shortlist');
}

async function checkItem(item, signal, force = false, part = 'results') {
  try {
    const result = await lookupDomain(item.domain, { signal, force });
    if (signal?.aborted) return;
    const { expanded, category, tld } = item;
    Object.assign(item, result, { expanded, category, tld });
  } catch (err) {
    if (signal?.aborted) return;
    item.status = 'unknown';
    item.errorMsg = err?.message || 'Lookup failed';
  }
  syncShortlist(item);
  scheduleRender(part, 'kpis');
}

async function runDomainScan(rawList, { urlState } = {}) {
  const domains = [...new Set(rawList.map(toRegistrable).filter(Boolean))];
  if (!domains.length) {
    showToast('Enter a valid domain, or a brand keyword with at least one extension selected.', 'warn');
    return;
  }
  if (domains.length > MAX_SCAN) showToast(`Only the first ${MAX_SCAN} domains are scanned.`, 'warn');
  const list = domains.slice(0, MAX_SCAN);

  state.scanController?.abort();
  const ctrl = new AbortController();
  state.scanController = ctrl;

  if (urlState) writeUrlParams(urlState);

  state.results = list.map((d, i) => pendingItem(d, i === 0));
  const first = state.results[0];
  if (tldInfo(first.tld)) {
    state.chartTld = first.tld;
    $('matrixTldSelect').value = first.tld;
    scheduleRender('chart');
  }
  scheduleRender('results', 'kpis');
  announce(`Scanning ${list.length} domain${list.length > 1 ? 's' : ''}.`);

  const parts = splitDomain(first.domain);
  if (parts) runNearbyScan(parts.label, parts.suffix, false);

  await Promise.all(state.results.map((item) => checkItem(item, ctrl.signal)));
  if (ctrl.signal.aborted) return;
  const free = state.results.filter((r) => isFreeStatus(r.status)).length;
  const taken = state.results.filter((r) => r.status === 'registered').length;
  announce(`Scan complete: ${free} available, ${taken} registered, ${state.results.length - free - taken} need a manual check.`);
}

function scanQuery(raw) {
  const value = String(raw || '').trim();
  if (!value) {
    showToast('Please enter a domain or brand name.', 'warn');
    return;
  }
  if (value.includes('.')) {
    runDomainScan([value], { urlState: { q: value } });
    return;
  }
  const label = toLabel(value);
  if (!label) {
    showToast('That keyword contains characters a domain cannot use.', 'warn');
    return;
  }
  if (!state.selectedTlds.length) {
    showToast('Select at least one extension.', 'warn');
    return;
  }
  runDomainScan(
    state.selectedTlds.map((t) => `${label}.${t}`),
    { urlState: { q: value, tlds: state.selectedTlds } }
  );
}

// Nearby / lookalikes ---------------------------------------------------------
function nearbyExclude() {
  return new Set([...state.results.map((r) => r.domain), ...state.nearby.items.map((r) => r.domain)]);
}

async function checkNearbyBatch(candidates) {
  const nb = state.nearby;
  nb.items = [...nb.items, ...candidates];
  scheduleRender('nearby');
  const signal = nb.controller.signal;
  await Promise.all(candidates.map((c) => checkItem(c, signal, false, 'nearby')));
}

function runNearbyScan(base, suffix, append) {
  const nb = state.nearby;
  if (!append) {
    nb.controller?.abort();
    nb.controller = new AbortController();
    Object.assign(nb, { base, suffix: suffix || 'com', batch: 0, items: [] });
    if (nb.filter === 'lookalike') setNearbyFilter('available');
  }
  // Try each batch once before giving up.
  let candidates = [];
  for (let tries = 0; tries < NEARBY_BATCH_COUNT && !candidates.length; tries++) {
    if (append) nb.batch += 1;
    candidates = buildNearbyCandidates(nb.base, nb.suffix, nb.batch, nearbyExclude());
    if (!append) break;
  }
  $('nearbySubtitle').textContent = `Nearby alternatives for "${nb.base}" (.${nb.suffix} + popular extensions).`;
  if (!candidates.length) {
    if (append) showToast('No more unique variations left for this name.');
    scheduleRender('nearby');
    return;
  }
  checkNearbyBatch(candidates);
}

function runLookalikeScan() {
  const nb = state.nearby;
  if (!nb.base) {
    showToast('Run a scan first.', 'warn');
    return;
  }
  const candidates = buildLookalikeCandidates(nb.base, nb.suffix, nearbyExclude());
  setNearbyFilter('lookalike');
  if (!candidates.length) {
    showToast('Lookalikes for this name were already checked.');
    return;
  }
  checkNearbyBatch(candidates);
}

function setNearbyFilter(filter) {
  state.nearby.filter = filter;
  document.querySelectorAll('.nearby-filter-btn').forEach((b) => {
    const on = b.dataset.nearbyFilter === filter;
    b.setAttribute('aria-pressed', String(on));
    b.className = on
      ? 'nearby-filter-btn px-2.5 py-1 rounded-md font-medium bg-emerald-600 text-white transition'
      : 'nearby-filter-btn px-2.5 py-1 rounded-md font-medium text-slate-400 hover:text-white transition';
  });
  scheduleRender('nearby');
}

// Shortlist -------------------------------------------------------------------
function toggleShortlist(item) {
  if (!item || item.status === 'loading') return;
  const idx = state.shortlist.findIndex((s) => s.domain === item.domain);
  if (idx >= 0) {
    state.shortlist.splice(idx, 1);
    showToast(`Removed ${item.domain} from shortlist.`);
  } else {
    state.shortlist.push({
      domain: item.domain,
      tld: item.tld,
      status: item.status,
      expires: item.expires || null,
      registrar: item.registrar || null,
      checkedAt: item.checkedAt || Date.now(),
      addedAt: Date.now()
    });
    showToast(`Saved ${item.domain} to shortlist.`, 'success');
  }
  saveShortlist();
  scheduleRender('results', 'nearby', 'shortlist');
}

async function recheckShortlist() {
  if (!state.shortlist.length) return;
  showToast(`Re-checking ${state.shortlist.length} saved domains…`);
  await Promise.all(
    state.shortlist.map(async (s) => {
      try {
        const r = await lookupDomain(s.domain, { force: true });
        Object.assign(s, { status: r.status, expires: r.expires || null, registrar: r.registrar || null, checkedAt: r.checkedAt });
      } catch {
        s.status = 'unknown';
      }
    })
  );
  saveShortlist();
  scheduleRender('shortlist');
  showToast('Shortlist statuses updated.', 'success');
}

function downloadIcs(items, filename) {
  const withDates = items.filter((i) => i.expires);
  if (!withDates.length) {
    showToast('No expiry dates to export. Only registered domains have one.', 'warn');
    return;
  }
  downloadText(filename, toIcs(withDates), 'text/calendar;charset=utf-8');
  showToast(`Calendar file with ${withDates.length} expiry reminder${withDates.length > 1 ? 's' : ''} downloaded.`, 'success');
}

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------
function setMode(mode) {
  state.mode = mode;
  const single = mode === 'single';
  $('singleSearchForm').classList.toggle('hidden', !single);
  $('bulkSearchForm').classList.toggle('hidden', single);
  $('modeSingleBtn').setAttribute('aria-pressed', String(single));
  $('modeBulkBtn').setAttribute('aria-pressed', String(!single));
  $('modeSingleBtn').className = `px-3 py-1 rounded-md text-xs font-medium transition ${single ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`;
  $('modeBulkBtn').className = `px-3 py-1 rounded-md text-xs font-medium transition ${!single ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`;
}

function setResultFilter(filter) {
  state.filter = filter;
  document.querySelectorAll('.filter-btn').forEach((b) => {
    const on = b.dataset.filter === filter;
    b.setAttribute('aria-pressed', String(on));
    b.className = on
      ? 'filter-btn px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white transition'
      : 'filter-btn px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 text-slate-300 hover:bg-slate-700 transition';
  });
  scheduleRender('results');
}

function setSelectedTlds(list) {
  state.selectedTlds = [...new Set(list)];
  saveSettings();
  scheduleRender('chips');
}

function bindEvents() {
  $('modeSingleBtn').addEventListener('click', () => setMode('single'));
  $('modeBulkBtn').addEventListener('click', () => setMode('bulk'));

  $('singleSearchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    scanQuery($('domainInput').value);
  });

  $('bulkSearchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const list = $('bulkDomainInput').value.split(/[\n,;\s]+/).map((s) => s.trim()).filter(Boolean);
    runDomainScan(list, { urlState: { bulk: list.map(toRegistrable).filter(Boolean).slice(0, MAX_SCAN) } });
  });

  $('btnBrandVariants').addEventListener('click', () => {
    const raw = $('domainInput').value;
    const base = raw.includes('.') ? splitDomain(toRegistrable(raw) || '')?.label : toLabel(raw);
    if (!base) {
      showToast('Enter a brand word first to generate variants.', 'warn');
      return;
    }
    const variants = [`${base}.com`, `get${base}.com`, `${base}hq.com`, `${base}app.com`, `${base}.io`, `${base}.ai`, `${base}.dev`, `use${base}.co`];
    runDomainScan(variants, { urlState: { bulk: variants } });
  });

  $('tldChipsContainer').addEventListener('click', (e) => {
    const btn = e.target.closest('.tld-chip');
    if (!btn) return;
    const tld = btn.dataset.tld;
    setSelectedTlds(state.selectedTlds.includes(tld) ? state.selectedTlds.filter((t) => t !== tld) : [...state.selectedTlds, tld]);
  });
  $('btnSelectPopularTlds').addEventListener('click', () => setSelectedTlds(POPULAR_TLDS));
  $('btnSelectAllTlds').addEventListener('click', () => setSelectedTlds([...pricedTlds(), ...state.customTlds]));
  $('btnClearTlds').addEventListener('click', () => setSelectedTlds([]));

  const addCustom = () => {
    const input = $('customTldInput');
    const suffix = normalizeSuffix(input.value);
    if (!suffix) {
      if (input.value.trim()) showToast('That is not a valid extension.', 'warn');
      return;
    }
    if (!pricedTlds().includes(suffix) && !state.customTlds.includes(suffix)) state.customTlds.push(suffix);
    input.value = '';
    setSelectedTlds([...state.selectedTlds, suffix]);
  };
  $('btnAddCustomTld').addEventListener('click', addCustom);
  $('customTldInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addCustom();
    }
  });

  document.querySelectorAll('.sample-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      $('domainInput').value = btn.dataset.sample;
      setMode('single');
      scanQuery(btn.dataset.sample);
    })
  );

  $('autoScanToggle').addEventListener('change', (e) => {
    state.autoScanSample = e.target.checked;
    saveSettings();
  });

  document.querySelectorAll('.filter-btn').forEach((btn) => btn.addEventListener('click', () => setResultFilter(btn.dataset.filter)));

  $('termSelect').addEventListener('change', (e) => {
    state.termYears = Number(e.target.value) || 5;
    saveSettings();
    scheduleRender('results', 'nearby', 'kpis', 'matrix', 'chart', 'shortlist');
  });
  $('sortPricingSelect').addEventListener('change', (e) => {
    state.sortPricing = e.target.value;
    saveSettings();
    scheduleRender('results', 'nearby');
  });
  $('matrixTldSelect').addEventListener('change', (e) => {
    state.chartTld = e.target.value;
    scheduleRender('chart');
  });

  $('resultsContainer').addEventListener('click', (e) => {
    const star = e.target.closest('button[data-star]');
    if (star) {
      toggleShortlist(state.results.find((r) => r.domain === star.dataset.star));
      return;
    }
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const item = state.results.find((r) => r.domain === btn.dataset.domain);
    if (!item) return;
    switch (btn.dataset.action) {
      case 'toggle':
        item.expanded = !item.expanded;
        scheduleRender('results');
        break;
      case 'nearby': {
        const parts = splitDomain(item.domain);
        if (parts) runNearbyScan(parts.label, parts.suffix, false);
        $('nearbySection').scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
      case 'recheck':
        item.status = 'loading';
        scheduleRender('results', 'kpis');
        checkItem(item, state.scanController?.signal, true);
        break;
      case 'ics':
        downloadIcs([item], `${item.domain}-expiry.ics`);
        break;
      default:
        break;
    }
  });

  document.querySelectorAll('.nearby-filter-btn').forEach((btn) => btn.addEventListener('click', () => setNearbyFilter(btn.dataset.nearbyFilter)));
  $('btnMoreNearby').addEventListener('click', () => {
    if (!state.nearby.base) {
      showToast('Run a scan first.', 'warn');
      return;
    }
    if (state.nearby.filter === 'lookalike') setNearbyFilter('available');
    runNearbyScan(state.nearby.base, state.nearby.suffix, true);
  });
  $('btnLookalikes').addEventListener('click', runLookalikeScan);

  $('nearbyGrid').addEventListener('click', (e) => {
    const star = e.target.closest('button[data-nearby-star]');
    if (star) {
      toggleShortlist(state.nearby.items.find((i) => i.domain === star.dataset.nearbyStar));
      return;
    }
    const inspect = e.target.closest('button[data-nearby-inspect]');
    if (inspect) {
      const domain = inspect.dataset.nearbyInspect;
      $('domainInput').value = domain;
      setMode('single');
      runDomainScan([domain], { urlState: { q: domain } });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  // Shortlist modal
  const modal = $('shortlistModal');
  $('btnOpenShortlist').addEventListener('click', (e) => {
    openModal(modal, e.currentTarget);
    scheduleRender('shortlist');
  });
  $('btnCloseShortlist').addEventListener('click', () => closeModal(modal));
  $('shortlistContent').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-remove-shortlist]');
    if (!btn) return;
    state.shortlist = state.shortlist.filter((s) => s.domain !== btn.dataset.removeShortlist);
    saveShortlist();
    scheduleRender('shortlist', 'results', 'nearby');
    $('btnCloseShortlist').focus();
  });
  $('btnClearShortlist').addEventListener('click', () => {
    if (!state.shortlist.length) return;
    state.shortlist = [];
    saveShortlist();
    scheduleRender('shortlist', 'results', 'nearby');
    showToast('Shortlist cleared.');
  });
  $('btnRecheckShortlist').addEventListener('click', recheckShortlist);
  $('btnIcsShortlist').addEventListener('click', () => downloadIcs(state.shortlist, 'domainscout-expiry-watch.ics'));
  $('btnCopyShortlist').addEventListener('click', async () => {
    if (!state.shortlist.length) return;
    await copyText(state.shortlist.map((s) => `${s.domain} (${s.status})`).join('\n'));
    showToast('Shortlist copied to clipboard.', 'success');
  });

  $('btnShareLink').addEventListener('click', async () => {
    await copyText(location.href);
    showToast(location.search ? 'Link to this search copied.' : 'Run a scan first to get a search link. Page link copied.', 'success');
  });

  $('btnExportCsv').addEventListener('click', () => {
    if (!state.results.length) {
      showToast('Scan some domains first to export.', 'warn');
      return;
    }
    const headers = ['Domain', 'Status', 'Owner', 'Registrar', 'Created', 'Expires', 'EPP_Status', 'Premium_Notice', 'Reserved_Notice', 'Best_Yr1_USD', 'Best_Yr1_Registrar', `Best_${state.termYears}yr_USD`, 'Notes'];
    const rows = state.results.map((r) => {
      const s = getBestSummary(r.tld, state.termYears);
      return [
        r.domain,
        r.status,
        r.owner || '',
        r.registrar || '',
        r.created || '',
        r.expires || '',
        (r.eppStatus || []).join(' | '),
        r.flags?.premium ? 'yes' : '',
        r.flags?.reserved ? 'yes' : '',
        s?.bestYr1 != null ? s.bestYr1.toFixed(2) : '',
        s?.bestYr1Reg || '',
        s?.bestTco != null ? s.bestTco.toFixed(2) : '',
        r.errorMsg || ''
      ];
    });
    downloadText('domainscout-results.csv', toCsv(headers, rows), 'text/csv;charset=utf-8');
    showToast('Exported results to CSV.', 'success');
  });
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------
async function init() {
  loadPersisted();
  try {
    await loadPricing();
  } catch (err) {
    showToast(`Could not load pricing data (${err.message}). Availability checks still work.`, 'error');
  }

  // Drop selected TLDs that are neither priced nor custom (e.g. removed from prices.json).
  state.selectedTlds = state.selectedTlds.filter((t) => pricedTlds().includes(t) || state.customTlds.includes(t));
  if (!pricedTlds().includes(state.chartTld)) state.chartTld = pricedTlds()[0] || '';

  $('matrixTldSelect').innerHTML = pricedTlds().map((t) => `<option value="${t}">.${t}</option>`).join('');
  $('matrixTldSelect').value = state.chartTld;
  $('termSelect').value = String(state.termYears);
  $('sortPricingSelect').value = state.sortPricing;
  $('autoScanToggle').checked = state.autoScanSample;

  bindEvents();
  refreshIcons(document.body); // static icons in index.html
  renderAll();

  const params = readUrlParams();
  if (params.bulk.length) {
    setMode('bulk');
    $('bulkDomainInput').value = params.bulk.join('\n');
    runDomainScan(params.bulk);
  } else if (params.q) {
    if (params.tlds.length) {
      params.tlds.forEach((t) => {
        if (!pricedTlds().includes(t) && !state.customTlds.includes(t)) state.customTlds.push(t);
      });
      state.selectedTlds = params.tlds;
      scheduleRender('chips');
    }
    $('domainInput').value = params.q;
    scanQuery(params.q);
  } else if (state.autoScanSample) {
    runDomainScan(SAMPLE_SCAN);
  }

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

init();
