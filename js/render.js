import { state } from './state.js';
import { $, patchList, refreshIcons, isModalOpen } from './dom.js';
import { escapeHtml, formatDate, formatTime, daysUntil, money, isFreeStatus } from './util.js';
import {
  registrars,
  pricedTlds,
  tldInfo,
  getOffers,
  getBestSummary,
  computeTermCost,
  effectiveYears,
  fallbackSearchUrl,
  priceAgeDays
} from './pricing.js';
import { eppLabel, describeLifecycle } from './rdap.js';

// ---------------------------------------------------------------------------
// Batched rendering: many lookups finishing in one frame -> one render pass.
// ---------------------------------------------------------------------------
const dirty = new Set();
let frame = 0;

export function scheduleRender(...parts) {
  parts.forEach((p) => dirty.add(p));
  if (!frame) frame = requestAnimationFrame(flush);
}

function flush() {
  frame = 0;
  const parts = [...dirty];
  dirty.clear();
  for (const p of parts) RENDERERS[p]?.();
}

// ---------------------------------------------------------------------------
// Shared fragments
// ---------------------------------------------------------------------------
const STATUS_BADGE = {
  loading:
    '<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-800 text-slate-300 border border-slate-700 animate-pulse-soft">Scanning RDAP &amp; DNS…</span>',
  available:
    '<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>Available</span>',
  likely:
    '<span title="DNS has no zone, but the registry RDAP could not confirm. Verify at a registrar." class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-teal-500/10 text-teal-300 border border-teal-500/30 border-dashed"><span class="w-1.5 h-1.5 rounded-full bg-teal-400"></span>Likely available</span>',
  registered:
    '<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30"><span class="w-1.5 h-1.5 rounded-full bg-rose-400"></span>Registered</span>',
  unknown:
    '<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">Check manually</span>'
};

const NEARBY_PILL = {
  loading: '<span class="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 animate-pulse-soft">Checking…</span>',
  available: '<span class="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">Available</span>',
  likely: '<span class="text-[10px] px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-300 border border-teal-500/30 border-dashed font-semibold">Likely free</span>',
  registered: '<span class="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30 font-semibold">Taken</span>',
  unknown: '<span class="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">Check live</span>'
};

const LIFECYCLE_CLASS = {
  drop: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30',
  hold: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  expiring: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  expired: 'bg-rose-500/15 text-rose-300 border-rose-500/30'
};

const isStarred = (domain) => state.shortlist.some((s) => s.domain === domain);

function starButton(item, attr) {
  const starred = isStarred(item.domain);
  const disabled = item.status === 'loading';
  const label = disabled ? 'Wait for the check to finish' : starred ? `Remove ${item.domain} from shortlist` : `Save ${item.domain} to shortlist`;
  return `<button type="button" ${attr}="${escapeHtml(item.domain)}" ${disabled ? 'disabled' : ''} aria-pressed="${starred}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" class="p-1.5 rounded-lg border transition disabled:opacity-40 disabled:cursor-not-allowed ${
    starred ? 'bg-amber-500/15 border-amber-500/40 text-amber-400' : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-amber-300'
  }"><i data-lucide="bookmark" class="w-4 h-4" aria-hidden="true"></i></button>`;
}

function lifecycleChips(item) {
  return describeLifecycle(item.eppStatus, item.expires)
    .map((c) => `<span class="text-[10px] px-1.5 py-0.5 rounded border font-semibold ${LIFECYCLE_CLASS[c.tone]}">${escapeHtml(c.label)}</span>`)
    .join('');
}

function flagChips(item) {
  const out = [];
  if (item.flags?.premium) out.push('<span class="text-[10px] px-1.5 py-0.5 rounded border font-semibold bg-yellow-500/15 text-yellow-300 border-yellow-500/30">Registry notice: premium</span>');
  if (item.flags?.reserved) out.push('<span class="text-[10px] px-1.5 py-0.5 rounded border font-semibold bg-yellow-500/15 text-yellow-300 border-yellow-500/30">Registry notice: reserved</span>');
  return out.join('');
}

// ---------------------------------------------------------------------------
// TLD chips
// ---------------------------------------------------------------------------
function renderChips() {
  const all = [...pricedTlds(), ...state.customTlds.filter((t) => !pricedTlds().includes(t))];
  $('btnSelectAllTlds').textContent = `All (${all.length})`;
  $('tldChipsContainer').innerHTML = all
    .map((tld) => {
      const active = state.selectedTlds.includes(tld);
      const custom = !tldInfo(tld);
      return `<button type="button" data-tld="${escapeHtml(tld)}" aria-pressed="${active}" class="tld-chip px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
        active
          ? 'bg-indigo-600/90 border-indigo-500 text-white shadow-sm shadow-indigo-500/20'
          : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-600'
      }">.${escapeHtml(tld)}${custom ? '<span class="ml-1 text-[9px] font-normal opacity-70">custom</span>' : ''}</button>`;
    })
    .join('');
}

// ---------------------------------------------------------------------------
// KPIs
// ---------------------------------------------------------------------------
function renderKpis() {
  const free = state.results.filter((r) => isFreeStatus(r.status));
  $('kpiTotal').textContent = state.results.length;
  $('kpiAvailable').textContent = free.length;
  $('kpiRegistered').textContent = state.results.filter((r) => r.status === 'registered').length;
  let best = null;
  for (const item of free) {
    const s = getBestSummary(item.tld, state.termYears);
    if (s?.bestYr1 !== null && s?.bestYr1 !== undefined && (best === null || s.bestYr1 < best)) best = s.bestYr1;
  }
  $('kpiBestPrice').textContent = best !== null ? money(best) : '—';
}

// ---------------------------------------------------------------------------
// Result cards
// ---------------------------------------------------------------------------
function offersHtml(item) {
  const offers = getOffers(item.tld, item.domain, state.termYears, state.sortPricing);
  if (!offers.length) {
    return `<div class="text-xs text-slate-400">No cached prices for .${escapeHtml(item.tld)} — check live at <a href="${escapeHtml(fallbackSearchUrl(item.domain))}" target="_blank" rel="noopener noreferrer" class="text-indigo-400 underline">Porkbun</a> or <a href="https://www.namecheap.com/domains/registration/results/?domain=${encodeURIComponent(item.domain)}" target="_blank" rel="noopener noreferrer" class="text-indigo-400 underline">Namecheap</a>.</div>`;
  }
  const info = tldInfo(item.tld);
  const years = effectiveYears(item.tld, state.termYears);
  const free = isFreeStatus(item.status);
  return `
    <div class="space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="font-semibold text-slate-200">Registrar pricing for <span class="text-indigo-300">.${escapeHtml(item.tld)}</span> (${years}-year view)</span>
        ${info?.minYears ? `<span class="text-[11px] text-amber-300">* .${escapeHtml(item.tld)} requires a ${info.minYears}-year minimum</span>` : ''}
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
        ${offers
          .map((off, idx) => {
            const best = idx === 0 && (off.tco !== null || off.yr1 !== null);
            return `
            <div class="rounded-xl p-3 border ${best ? 'bg-indigo-950/35 border-indigo-500/50' : 'bg-slate-900/70 border-slate-800'} flex flex-col justify-between gap-2">
              <div>
                <div class="flex items-center justify-between gap-1">
                  <span class="font-semibold text-xs text-white">${escapeHtml(off.name)}</span>
                  ${best ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-500 text-white uppercase">Best</span>' : ''}
                </div>
                <div class="mt-2 space-y-0.5 text-[11px]">
                  <div class="flex justify-between"><span class="text-slate-400">Yr 1:</span> <span class="font-semibold text-slate-200">${off.yr1 !== null ? money(off.yr1) : 'Check live'}</span></div>
                  <div class="flex justify-between"><span class="text-slate-400">Renew:</span> <span class="font-semibold text-slate-200">${off.renew !== null ? `${money(off.renew)}/yr` : 'Check live'}</span></div>
                  ${years > 1 ? `<div class="flex justify-between pt-1 border-t border-slate-800"><span class="text-slate-400">${years}yr total:</span> <span class="font-bold text-cyan-300">${off.tco !== null ? money(off.tco) : '—'}</span></div>` : ''}
                </div>
              </div>
              <a href="${escapeHtml(off.checkoutUrl)}" target="_blank" rel="noopener noreferrer" class="mt-1 inline-flex items-center justify-center gap-1 w-full py-1.5 rounded-lg text-[11px] font-semibold transition ${
                free
                  ? 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'
              }"><span>${free ? 'Register' : 'Check / Offer'}</span><i data-lucide="external-link" class="w-3 h-3" aria-hidden="true"></i></a>
            </div>`;
          })
          .join('')}
      </div>
    </div>`;
}

function rdapDetailsHtml(item) {
  if (item.status !== 'registered') return '';
  return `
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-900/70 rounded-xl p-3.5 border border-slate-800 text-xs">
      <div><div class="text-slate-400 text-[11px]">Registered on</div><div class="font-semibold text-white mt-0.5">${escapeHtml(formatDate(item.created))}</div></div>
      <div><div class="text-slate-400 text-[11px]">Last updated</div><div class="font-semibold text-white mt-0.5">${escapeHtml(formatDate(item.updated))}</div></div>
      <div><div class="text-slate-400 text-[11px]">Nameservers</div><div class="font-mono text-[11px] text-cyan-300 mt-0.5 break-all">${item.nameservers.length ? item.nameservers.map(escapeHtml).join('<br>') : 'None listed'}</div></div>
      <div><div class="text-slate-400 text-[11px]">Status</div><div class="flex flex-wrap gap-1 mt-1">${
        item.eppStatus.length
          ? item.eppStatus.map((st) => `<span title="${escapeHtml(st)}" class="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">${escapeHtml(eppLabel(st))}</span>`).join('')
          : '<span class="text-slate-500">—</span>'
      }</div></div>
    </div>`;
}

function resultCardHtml(item) {
  const summary = getBestSummary(item.tld, state.termYears);
  const free = isFreeStatus(item.status);

  const quickPrice =
    summary && summary.bestYr1 !== null
      ? `<div class="text-right"><div class="text-xs font-bold text-cyan-300">From ${money(summary.bestYr1)}<span class="text-[10px] font-normal text-slate-400">/yr1</span></div><div class="text-[10px] text-slate-400">${escapeHtml(summary.bestYr1Reg)}${summary.bestTco !== null ? ` &bull; ${effectiveYears(item.tld, state.termYears)}yr: ${money(summary.bestTco)}` : ''}</div></div>`
      : '<div class="text-right text-[11px] text-slate-400">Custom / check live</div>';

  let summaryLine = '';
  if (item.status === 'registered') {
    const days = daysUntil(item.expires);
    summaryLine = `
      <div class="mt-2 pt-2 border-t border-slate-800/70 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
        <span><strong class="text-slate-400 font-medium">Owner:</strong> <span class="${item.ownerRedacted ? 'text-slate-300 italic' : 'text-amber-300 font-semibold'}">${escapeHtml(item.owner)}</span></span>
        <span><strong class="text-slate-400 font-medium">Registrar:</strong> ${escapeHtml(item.registrar)}</span>
        ${item.expires ? `<span><strong class="text-slate-400 font-medium">Expires:</strong> ${escapeHtml(formatDate(item.expires))}${days !== null ? ` <span class="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">${days > 0 ? `in ${days}d` : 'expired / grace'}</span>` : ''}</span>` : ''}
      </div>`;
  } else if (item.status === 'available') {
    summaryLine = '<div class="mt-2 pt-2 border-t border-slate-800/70 text-xs text-emerald-300/90">Registry RDAP returned "not found" and DNS has no zone. Confirm premium pricing at checkout.</div>';
  } else if (item.status === 'likely') {
    summaryLine = '<div class="mt-2 pt-2 border-t border-slate-800/70 text-xs text-teal-300/90">DNS has no zone for this name, but the registry could not confirm it is unregistered. Verify at a registrar before relying on it.</div>';
  }

  const meta = item.status !== 'loading'
    ? `<div class="mt-1 text-[10px] text-slate-500">${item.cached ? 'Cached result' : 'Live result'}${item.checkedAt ? ` &bull; checked ${escapeHtml(formatTime(item.checkedAt))}` : ''}${item.rdapSource ? ` &bull; RDAP via ${escapeHtml(item.rdapSource)}` : ''}${item.errorMsg ? ` &bull; <span class="text-amber-400/80">${escapeHtml(item.errorMsg)}</span>` : ''}</div>`
    : '';

  let expanded = '';
  if (item.expanded && item.status !== 'loading') {
    expanded = `
      <div class="mt-3 pt-3 border-t border-slate-800/80 space-y-3">
        ${rdapDetailsHtml(item)}
        ${offersHtml(item)}
        ${item.rawRdap ? `<details class="text-xs"><summary class="cursor-pointer text-slate-400 hover:text-slate-200 select-none">Inspect raw RDAP JSON</summary><pre class="mt-2 p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-300 overflow-x-auto max-h-56 scrollbar-thin">${escapeHtml(JSON.stringify(item.rawRdap, null, 2))}</pre></details>` : ''}
      </div>`;
  }

  const d = escapeHtml(item.domain);
  return `
    <article class="glass-card rounded-2xl p-4 transition hover:border-slate-600/80" aria-label="${d}">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          ${starButton(item, 'data-star')}
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm sm:text-base font-bold text-white truncate">${d}</span>
              ${STATUS_BADGE[item.status] || STATUS_BADGE.unknown}
              ${lifecycleChips(item)}
              ${flagChips(item)}
            </div>
            ${meta}
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2 ml-auto">
          ${quickPrice}
          ${item.status === 'registered' && item.expires ? `<button type="button" data-action="ics" data-domain="${d}" aria-label="Download expiry reminder for ${d}" title="Add expiry reminder to calendar" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700 transition"><i data-lucide="calendar-plus" class="w-3.5 h-3.5 text-cyan-400" aria-hidden="true"></i><span class="hidden md:inline">Reminder</span></button>` : ''}
          ${item.status === 'registered' ? `<button type="button" data-action="nearby" data-domain="${d}" aria-label="Find similar available domains to ${d}" class="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-medium text-emerald-300 border border-emerald-500/30 transition"><i data-lucide="compass" class="w-3.5 h-3.5" aria-hidden="true"></i><span>Nearby</span></button>` : ''}
          ${item.status !== 'loading' ? `<button type="button" data-action="recheck" data-domain="${d}" aria-label="Re-check ${d} live, bypassing cache" title="Re-check live" class="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition"><i data-lucide="rotate-cw" class="w-3.5 h-3.5" aria-hidden="true"></i></button>` : ''}
          <button type="button" data-action="toggle" data-domain="${d}" aria-expanded="${!!item.expanded}" class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700 transition">
            <span>${item.expanded ? 'Hide' : 'Details &amp; prices'}</span>
            <i data-lucide="${item.expanded ? 'chevron-up' : 'chevron-down'}" class="w-3.5 h-3.5" aria-hidden="true"></i>
          </button>
        </div>
      </div>
      ${summaryLine}
      ${expanded}
    </article>`;
}

function renderResults() {
  const container = $('resultsContainer');
  const visible = state.results.filter((item) => {
    if (state.filter === 'available') return isFreeStatus(item.status);
    if (state.filter === 'registered') return item.status === 'registered';
    return true;
  });
  const empty = state.results.length
    ? '<div class="glass-card rounded-2xl p-8 text-center text-slate-400 text-sm">No domains match the current filter. Switch back to "All results".</div>'
    : '<div class="glass-card rounded-2xl p-8 text-center text-slate-400 text-sm">Enter a brand keyword or domain above and press <strong class="text-slate-200">Scan domains</strong>.</div>';
  patchList(container, visible, (i) => i.domain, resultCardHtml, empty);
  container.setAttribute('aria-busy', String(state.results.some((r) => r.status === 'loading')));
}

// ---------------------------------------------------------------------------
// Nearby grid
// ---------------------------------------------------------------------------
function nearbyCardHtml(item) {
  const sum = getBestSummary(item.tld, state.termYears);
  const cheapest = getOffers(item.tld, item.domain, state.termYears, state.sortPricing)[0];
  const url = cheapest ? cheapest.checkoutUrl : fallbackSearchUrl(item.domain);
  const free = isFreeStatus(item.status);
  const d = escapeHtml(item.domain);
  return `
    <div class="rounded-xl p-3.5 bg-slate-900/75 border ${free ? 'border-emerald-500/30 hover:border-emerald-400/60' : 'border-slate-800'} flex flex-col justify-between gap-2.5 transition">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <span class="block text-xs sm:text-sm font-bold text-white truncate">${d}</span>
          <div class="flex flex-wrap items-center gap-1.5 mt-1">
            <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">${escapeHtml(item.category)}</span>
            ${NEARBY_PILL[item.status] || NEARBY_PILL.unknown}
            ${item.status === 'registered' && item.expires ? `<span class="text-[10px] text-slate-500">exp ${escapeHtml(formatDate(item.expires))}</span>` : ''}
          </div>
        </div>
        ${starButton(item, 'data-nearby-star')}
      </div>
      <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
        <div>${sum && sum.bestYr1 !== null ? `<span class="font-bold text-cyan-300">${money(sum.bestYr1)}</span><span class="text-slate-400">/yr1 &bull; ${escapeHtml(sum.bestYr1Reg)}</span>` : '<span class="text-slate-400">Check live price</span>'}</div>
        <div class="flex items-center gap-1.5">
          <button type="button" data-nearby-inspect="${d}" aria-label="Scan ${d} in detail" class="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition">Scan</button>
          <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold transition ${
            free ? 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30' : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'
          }"><span>${free ? 'Buy' : 'Check'}</span><i data-lucide="external-link" class="w-2.5 h-2.5" aria-hidden="true"></i></a>
        </div>
      </div>
    </div>`;
}

function renderNearby() {
  const { items, filter, base } = state.nearby;
  const badge = $('nearbyStatusBadge');
  const loading = items.filter((i) => i.status === 'loading').length;
  if (!items.length) {
    badge.textContent = 'Ready';
    badge.className = 'px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-300 border border-emerald-500/20';
  } else if (loading) {
    badge.textContent = `Scanning (${loading} left)…`;
    badge.className = 'px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 animate-pulse-soft';
  } else {
    const free = items.filter((i) => i.category !== 'Lookalike' && isFreeStatus(i.status)).length;
    const taken = items.filter((i) => i.category === 'Lookalike' && i.status === 'registered').length;
    badge.textContent = `${free} available${taken ? ` • ${taken} lookalikes taken` : ''}`;
    badge.className = 'px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
  }

  const visible = items.filter((i) => {
    if (filter === 'lookalike') return i.category === 'Lookalike' && (i.status === 'registered' || i.status === 'loading');
    if (i.category === 'Lookalike') return false;
    if (filter === 'available') return isFreeStatus(i.status) || i.status === 'loading';
    return true;
  });

  const empty = !base
    ? '<div class="col-span-full text-center py-6 text-xs text-slate-400 bg-slate-900/50 rounded-xl border border-slate-800">Run a scan to see nearby ideas.</div>'
    : filter === 'lookalike'
      ? '<div class="col-span-full text-center py-6 text-xs text-slate-400 bg-slate-900/50 rounded-xl border border-slate-800">No taken lookalikes found yet. Click <strong>Lookalike check</strong> to scan typo variants.</div>'
      : '<div class="col-span-full text-center py-6 text-xs text-slate-400 bg-slate-900/50 rounded-xl border border-slate-800">No available domains in this batch. Click <strong>More ideas</strong> or switch to <strong>All checked</strong>.</div>';
  patchList($('nearbyGrid'), visible, (i) => i.domain, nearbyCardHtml, empty);
}

// ---------------------------------------------------------------------------
// Pricing matrix + chart
// ---------------------------------------------------------------------------
function renderMatrix() {
  const regs = registrars();
  $('pricingMatrixHead').innerHTML = `
    <tr class="bg-slate-900/90 text-slate-300 border-b border-slate-800">
      <th scope="col" class="py-3 px-3.5 font-semibold">TLD</th>
      ${regs.map((r) => `<th scope="col" class="py-3 px-3.5 font-semibold">${escapeHtml(r.name)}<span class="block text-[10px] font-normal text-slate-400">${escapeHtml(r.short || '')}</span></th>`).join('')}
      <th scope="col" class="py-3 px-3.5 font-semibold text-right">Best ${state.termYears}-yr</th>
    </tr>`;

  $('pricingMatrixBody').innerHTML = pricedTlds()
    .map((tld) => {
      const info = tldInfo(tld);
      const summary = getBestSummary(tld, state.termYears);
      const age = priceAgeDays(tld);
      const cell = (regId) => {
        const p = info.prices?.[regId];
        if (!p || (p.yr1 === null && p.renew === null)) return '<span class="text-slate-500">Check live</span>';
        return `<div class="font-semibold text-slate-200">${p.yr1 !== null ? money(p.yr1) : '—'} <span class="text-[10px] font-normal text-slate-400">yr1</span></div><div class="text-[11px] text-slate-400">Ren: ${p.renew !== null ? `${money(p.renew)}/yr` : 'check live'}</div>`;
      };
      return `
        <tr class="hover:bg-slate-800/40 transition">
          <th scope="row" class="py-3 px-3.5 text-left font-normal">
            <div class="font-bold text-white text-sm">.${escapeHtml(tld)}</div>
            <div class="text-[10px] text-slate-400">${escapeHtml(info.note || '')}</div>
            <div class="text-[10px] ${age === null ? 'text-amber-400/80' : age > 120 ? 'text-rose-400' : 'text-slate-500'}">${age === null ? 'Verification date not recorded' : `Verified ${escapeHtml(info.lastVerified)} (${age}d ago)`}</div>
          </th>
          ${regs.map((r) => `<td class="py-3 px-3.5">${cell(r.id)}</td>`).join('')}
          <td class="py-3 px-3.5 text-right">${summary && summary.bestTco !== null ? `<div class="font-bold text-emerald-400">${money(summary.bestTco)}</div><div class="text-[10px] text-slate-400">${escapeHtml(summary.bestTcoReg)}</div>` : '<span class="text-slate-500">—</span>'}</td>
        </tr>`;
    })
    .join('');
}

let chart = null;

function renderChart() {
  const canvas = $('pricingChart');
  if (!canvas || typeof window.Chart === 'undefined') return;
  const tld = state.chartTld;
  const info = tldInfo(tld);
  if (!info) return;
  const years = effectiveYears(tld, state.termYears);
  const labels = [];
  const yr1 = [];
  const tco = [];
  for (const reg of registrars()) {
    const p = info.prices?.[reg.id];
    if (!p) continue;
    const total = computeTermCost(p, years, info.minYears);
    if (p.yr1 === null && total === null) continue;
    labels.push(reg.name);
    yr1.push(p.yr1); // null = gap, never a fake $0 bar
    tco.push(total);
  }
  const datasets = [
    { label: `Year 1 (.${tld})`, data: yr1, backgroundColor: 'rgba(56, 189, 248, 0.75)', borderColor: 'rgba(56, 189, 248, 1)', borderWidth: 1, borderRadius: 6 },
    { label: `${years}-year total (.${tld})`, data: tco, backgroundColor: 'rgba(99, 102, 241, 0.85)', borderColor: 'rgba(99, 102, 241, 1)', borderWidth: 1, borderRadius: 6 }
  ];
  canvas.setAttribute('aria-label', `Bar chart of year-1 and ${years}-year prices for .${tld} by registrar`);
  if (chart) {
    chart.data.labels = labels;
    chart.data.datasets = datasets;
    chart.update();
    return;
  }
  chart = new window.Chart(canvas, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#cbd5e1', font: { size: 11 } } },
        tooltip: { callbacks: { label: (c) => (c.raw === null ? `${c.dataset.label}: not in dataset` : `${c.dataset.label}: $${Number(c.raw).toFixed(2)}`) } }
      },
      scales: {
        x: { ticks: { color: '#94a3b8', font: { size: 11 } }, grid: { color: 'rgba(51, 65, 85, 0.35)' } },
        y: { beginAtZero: true, ticks: { color: '#94a3b8', font: { size: 11 }, callback: (v) => `$${v}` }, grid: { color: 'rgba(51, 65, 85, 0.35)' } }
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Shortlist
// ---------------------------------------------------------------------------
function renderShortlistBadge() {
  $('shortlistBadge').textContent = state.shortlist.length;
}

function renderShortlist() {
  renderShortlistBadge();
  const modal = $('shortlistModal');
  if (!isModalOpen(modal)) return;
  const content = $('shortlistContent');
  const totals = $('shortlistTotals');
  if (!state.shortlist.length) {
    content.innerHTML = '<div class="text-center py-8 text-sm text-slate-400">Your shortlist is empty. Click the bookmark icon on any checked domain to save it here.</div>';
    totals.textContent = '0 domains saved';
    return;
  }
  let sumYr1 = 0;
  content.innerHTML = state.shortlist
    .map((s) => {
      const sum = getBestSummary(s.tld, state.termYears);
      if (isFreeStatus(s.status) && sum?.bestYr1 !== null && sum?.bestYr1 !== undefined) sumYr1 += sum.bestYr1;
      const days = daysUntil(s.expires);
      const statusClass = isFreeStatus(s.status) ? 'text-emerald-400' : s.status === 'registered' ? 'text-rose-400' : 'text-amber-400';
      const countdown =
        s.status === 'registered' && days !== null
          ? `<span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-semibold ${days <= 30 ? 'bg-orange-500/15 text-orange-300' : 'bg-slate-800 text-slate-300'}">${days > 0 ? `expires in ${days}d` : 'past expiry'}</span>`
          : '';
      return `
        <div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800">
          <div class="min-w-0">
            <div class="font-semibold text-sm text-white truncate">${escapeHtml(s.domain)}${countdown}</div>
            <div class="text-[11px] text-slate-400">
              Status: <span class="${statusClass} font-medium">${escapeHtml(s.status)}</span>
              ${s.expires ? ` &bull; Expires ${escapeHtml(formatDate(s.expires))}` : ''}
              ${sum && sum.bestYr1 !== null ? ` &bull; Best yr1: ${money(sum.bestYr1)} (${escapeHtml(sum.bestYr1Reg)})` : ''}
              ${s.checkedAt ? ` &bull; checked ${escapeHtml(formatDate(new Date(s.checkedAt).toISOString()))}` : ''}
            </div>
          </div>
          <button type="button" data-remove-shortlist="${escapeHtml(s.domain)}" aria-label="Remove ${escapeHtml(s.domain)} from shortlist" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition">
            <i data-lucide="trash-2" class="w-4 h-4" aria-hidden="true"></i>
          </button>
        </div>`;
    })
    .join('');
  totals.textContent = `${state.shortlist.length} saved • Est. year-1 total for free domains: $${sumYr1.toFixed(2)}`;
  refreshIcons(content);
}

const RENDERERS = {
  chips: renderChips,
  kpis: renderKpis,
  results: renderResults,
  nearby: renderNearby,
  matrix: renderMatrix,
  chart: renderChart,
  shortlist: renderShortlist
};

export function renderAll() {
  Object.keys(RENDERERS).forEach((k) => dirty.add(k));
  flush();
}
