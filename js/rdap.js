// Live RDAP + DNS-over-HTTPS lookup engine.
// Pure helpers (parse / classify / cache / limiter) are exported for unit tests.

const BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const RDAP_FALLBACK = 'https://rdap.org/';
const DOH_URL = 'https://dns.google/resolve';
const BOOTSTRAP_TTL = 24 * 60 * 60 * 1000;

export const CACHE_TTL = {
  available: 15 * 60 * 1000,
  likely: 15 * 60 * 1000,
  registered: 24 * 60 * 60 * 1000
};

// ---------------------------------------------------------------------------
// Concurrency limiter (shared by main scan + nearby scan)
// ---------------------------------------------------------------------------
function abortError(signal) {
  return signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
}

export function createLimiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    while (active < max && queue.length) {
      const job = queue.shift();
      if (job.signal?.aborted) {
        job.reject(abortError(job.signal));
        continue;
      }
      active++;
      Promise.resolve()
        .then(job.fn)
        .then(job.resolve, job.reject)
        .finally(() => {
          active--;
          next();
        });
    }
  };
  const run = (fn, signal) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject, signal });
      next();
    });
  run.stats = () => ({ active, queued: queue.length });
  return run;
}

const limit = createLimiter(4);

// ---------------------------------------------------------------------------
// TTL cache over a Storage-like object (sessionStorage in the browser)
// ---------------------------------------------------------------------------
export function createCache(storage, now = () => Date.now(), prefix = 'ds:v2:') {
  return {
    get(key) {
      if (!storage) return null;
      try {
        const raw = storage.getItem(prefix + key);
        if (!raw) return null;
        const entry = JSON.parse(raw);
        if (now() - entry.t > entry.ttl) {
          storage.removeItem(prefix + key);
          return null;
        }
        return entry.v;
      } catch {
        return null;
      }
    },
    set(key, value, ttl) {
      if (!storage || !ttl) return;
      try {
        storage.setItem(prefix + key, JSON.stringify({ t: now(), ttl, v: value }));
      } catch {
        // Quota exceeded: retry without the bulky raw RDAP payload.
        try {
          const slim = value && typeof value === 'object' ? { ...value, rawRdap: null } : value;
          storage.setItem(prefix + key, JSON.stringify({ t: now(), ttl, v: slim }));
        } catch {
          /* give up silently */
        }
      }
    },
    delete(key) {
      try {
        storage?.removeItem(prefix + key);
      } catch {
        /* ignore */
      }
    }
  };
}

function defaultStorage() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

const cache = createCache(defaultStorage());

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------
export async function fetchWithTimeout(url, { timeoutMs = 8000, signal, headers } = {}) {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort(signal.reason);
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(new DOMException('Timed out', 'TimeoutError')), timeoutMs);
  try {
    return await fetch(url, { signal: ctrl.signal, headers });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(abortError(signal));
      },
      { once: true }
    );
  });
}

/** Retries 429 / 503 with Retry-After (when exposed) or exponential backoff + jitter. */
async function fetchWithRetry(url, opts, retries = 2) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchWithTimeout(url, opts);
    if ((res.status === 429 || res.status === 503) && attempt < retries) {
      const retryAfter = Number(res.headers.get('Retry-After'));
      const wait =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 10000)
          : 800 * 2 ** attempt + Math.random() * 300;
      await sleep(wait, opts.signal);
      continue;
    }
    return res;
  }
}

// ---------------------------------------------------------------------------
// IANA RDAP bootstrap (RFC 9224)
// ---------------------------------------------------------------------------
export function buildBootstrapMap(json) {
  const map = {};
  for (const service of json?.services || []) {
    const [tlds, urls] = service;
    if (!Array.isArray(tlds) || !Array.isArray(urls)) continue;
    const base = urls.find((u) => u.startsWith('https://')) || urls[0];
    if (!base) continue;
    const normalized = base.endsWith('/') ? base : `${base}/`;
    for (const t of tlds) map[String(t).toLowerCase()] = normalized;
  }
  return map;
}

let bootstrapPromise = null;

export function loadBootstrap() {
  if (!bootstrapPromise) {
    const store = createCache(defaultStorage(), undefined, 'ds:bootstrap:');
    bootstrapPromise = (async () => {
      const cached = store.get('dns');
      if (cached) return cached;
      const res = await fetchWithTimeout(BOOTSTRAP_URL, { timeoutMs: 10000 });
      if (!res.ok) throw new Error(`IANA bootstrap HTTP ${res.status}`);
      const map = buildBootstrapMap(await res.json());
      store.set('dns', map, BOOTSTRAP_TTL);
      return map;
    })().catch((err) => {
      bootstrapPromise = null; // allow a retry on the next lookup
      throw err;
    });
  }
  return bootstrapPromise;
}

// ---------------------------------------------------------------------------
// RDAP response parsing
// ---------------------------------------------------------------------------
export function extractVcardField(vcardArray, fieldName) {
  if (!Array.isArray(vcardArray) || vcardArray.length < 2) return null;
  const props = vcardArray[1];
  if (!Array.isArray(props)) return null;
  const match = props.find((p) => Array.isArray(p) && p[0] === fieldName);
  if (!match) return null;
  const val = match[3];
  if (Array.isArray(val)) return val.filter(Boolean).join(' ').trim() || null;
  return typeof val === 'string' ? val.trim() || null : null;
}

const REDACTION_RE = /redact|privacy|withheld|not disclosed|data protected/i;

export function parseRdapResponse(data) {
  let registrant = null;
  let registrantOrg = null;
  let registrar = null;
  let isRedacted = Array.isArray(data?.redacted) && data.redacted.length > 0; // RFC 9537

  const walk = (list) => {
    for (const ent of list) {
      const roles = Array.isArray(ent.roles) ? ent.roles : [];
      const fn = extractVcardField(ent.vcardArray, 'fn');
      const org = extractVcardField(ent.vcardArray, 'org');
      if (roles.includes('registrant')) {
        if (org && !REDACTION_RE.test(org)) registrantOrg = org;
        if (fn && !REDACTION_RE.test(fn)) registrant = fn;
        if ((fn && REDACTION_RE.test(fn)) || (org && REDACTION_RE.test(org))) isRedacted = true;
        if (ent.remarks && REDACTION_RE.test(JSON.stringify(ent.remarks))) isRedacted = true;
      }
      if (roles.includes('registrar')) registrar = fn || org || ent.handle || registrar;
      if (Array.isArray(ent.entities)) walk(ent.entities);
    }
  };
  walk(Array.isArray(data?.entities) ? data.entities : []);

  if (!registrant && !registrantOrg && data?.remarks && REDACTION_RE.test(JSON.stringify(data.remarks))) {
    isRedacted = true;
  }

  const events = Array.isArray(data?.events) ? data.events : [];
  const findEvent = (action) => events.find((e) => e.eventAction === action)?.eventDate ?? null;

  const nameservers = Array.isArray(data?.nameservers)
    ? data.nameservers.map((ns) => String(ns.ldhName || '').toLowerCase().replace(/\.$/, '')).filter(Boolean)
    : [];

  let owner = registrantOrg || registrant || '';
  if (registrant && registrantOrg && registrant.toLowerCase() !== registrantOrg.toLowerCase()) {
    owner = `${registrant} (${registrantOrg})`;
  }
  if (!owner) {
    owner = isRedacted ? 'Redacted for privacy (GDPR / WHOIS privacy)' : 'Not disclosed by registry';
  }

  return {
    owner,
    ownerRedacted: !registrant && !registrantOrg,
    registrar: registrar || 'Not disclosed by registry',
    created: findEvent('registration'),
    expires: findEvent('expiration'),
    updated: findEvent('last changed'),
    nameservers,
    eppStatus: Array.isArray(data?.status) ? data.status.map(String) : []
  };
}

/** Looks for premium / reserved wording in an RDAP body (some registries add notices to 404s). */
export function detectFlags(body) {
  if (!body) return { premium: false, reserved: false };
  const text = JSON.stringify(body).toLowerCase();
  return {
    premium: /premium/.test(text),
    reserved: /reserved|blocked|restricted/.test(text)
  };
}

// ---------------------------------------------------------------------------
// EPP status labels + lifecycle hints
// ---------------------------------------------------------------------------
const EPP_LABELS = {
  'active': 'Active',
  'ok': 'Active',
  'inactive': 'Inactive (no nameservers)',
  'client transfer prohibited': 'Transfer locked (registrar)',
  'server transfer prohibited': 'Transfer locked (registry)',
  'client delete prohibited': 'Delete locked (registrar)',
  'server delete prohibited': 'Delete locked (registry)',
  'client update prohibited': 'Update locked (registrar)',
  'server update prohibited': 'Update locked (registry)',
  'client renew prohibited': 'Renew locked (registrar)',
  'server renew prohibited': 'Renew locked (registry)',
  'client hold': 'On hold (registrar) — not resolving',
  'server hold': 'On hold (registry) — not resolving',
  'redemption period': 'Redemption — expired, owner can still restore',
  'pending delete': 'Pending delete — dropping soon',
  'pending transfer': 'Transfer in progress',
  'pending renew': 'Renewal pending',
  'pending restore': 'Restore pending',
  'pending create': 'Creation pending',
  'pending update': 'Update pending',
  'auto renew period': 'Auto-renew grace period',
  'renew period': 'Renew grace period',
  'add period': 'New registration grace period',
  'transfer period': 'Post-transfer grace period'
};

export function normalizeEpp(status) {
  return String(status || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
}

export function eppLabel(status) {
  return EPP_LABELS[normalizeEpp(status)] || status;
}

/** Returns lifecycle chips: [{ tone: 'drop'|'hold'|'expiring'|'expired', label }] */
export function describeLifecycle(eppStatus = [], expires = null, now = Date.now()) {
  const set = new Set(eppStatus.map(normalizeEpp));
  const chips = [];
  if (set.has('pending delete')) chips.push({ tone: 'drop', label: 'Dropping soon' });
  else if (set.has('redemption period')) chips.push({ tone: 'drop', label: 'In redemption' });
  if (set.has('client hold') || set.has('server hold')) chips.push({ tone: 'hold', label: 'On hold' });
  if (expires) {
    const t = new Date(expires).getTime();
    if (!Number.isNaN(t)) {
      const days = Math.ceil((t - now) / 86400000);
      if (days <= 0) chips.push({ tone: 'expired', label: 'Past expiry' });
      else if (days <= 30) chips.push({ tone: 'expiring', label: `Expires in ${days}d` });
    }
  }
  return chips;
}

// ---------------------------------------------------------------------------
// Classification
// rdap.kind: 'found' | 'not-found' (authoritative registry 404) | 'ambiguous-404' (rdap.org 404)
//            | 'no-service' (TLD has no RDAP in IANA bootstrap) | 'error'
// dns: null (lookup failed) | { status, ns[] }  (status 0 = NOERROR, 3 = NXDOMAIN)
// ---------------------------------------------------------------------------
export function classifyLookup(rdap, dns) {
  const nx = dns?.status === 3;
  const exists = dns?.status === 0;
  if (rdap.kind === 'found') return 'registered';
  if (rdap.kind === 'not-found') {
    if (nx) return 'available';
    if (!dns) return 'likely';
    return exists ? 'unknown' : 'likely';
  }
  if (exists) return 'registered';
  if (nx) return 'likely';
  return 'unknown';
}

export function buildResult(domain, rdap, dns, now = Date.now()) {
  const tld = domain.slice(domain.lastIndexOf('.') + 1);
  const status = classifyLookup(rdap, dns);
  const result = {
    domain,
    status,
    owner: null,
    ownerRedacted: false,
    registrar: null,
    created: null,
    expires: null,
    updated: null,
    nameservers: dns?.ns ?? [],
    eppStatus: [],
    dnsActive: dns?.status === 0,
    rdapSource: rdap.source ?? null,
    rawRdap: null,
    flags: { premium: false, reserved: false },
    errorMsg: null,
    checkedAt: now
  };

  if (rdap.kind === 'found') {
    const parsed = parseRdapResponse(rdap.data);
    Object.assign(result, parsed, { rawRdap: rdap.data });
    if (!parsed.nameservers.length) result.nameservers = dns?.ns ?? [];
  } else if (rdap.kind === 'not-found') {
    result.flags = detectFlags(rdap.body);
  }

  if (status === 'registered' && rdap.kind !== 'found') {
    result.owner = 'Registered (no RDAP data available)';
    result.ownerRedacted = true;
    result.registrar = 'Check registrar WHOIS';
  }

  const notes = [];
  if (rdap.kind === 'no-service') notes.push(`No RDAP service published for .${tld}`);
  else if (rdap.kind === 'ambiguous-404') notes.push('IANA bootstrap unreachable; rdap.org 404 is not conclusive');
  else if (rdap.kind === 'error') notes.push(rdap.error);
  if (!dns) notes.push('DNS lookup failed');
  else if (rdap.kind === 'not-found' && dns.status === 0) notes.push('Registry says not found but DNS resolves');
  result.errorMsg = notes.length ? notes.join('; ') : null;
  return result;
}

// ---------------------------------------------------------------------------
// Network lookups
// ---------------------------------------------------------------------------
async function queryDns(domain, signal) {
  try {
    const res = await fetchWithTimeout(`${DOH_URL}?name=${encodeURIComponent(domain)}&type=NS`, {
      timeoutMs: 6000,
      signal
    });
    if (!res.ok) return null;
    const json = await res.json();
    const answers = Array.isArray(json.Answer) ? json.Answer : [];
    return {
      status: json.Status,
      ns: answers
        .filter((a) => a.type === 2)
        .map((a) => String(a.data || '').replace(/\.$/, '').toLowerCase())
        .filter(Boolean)
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
}

async function queryRdap(domain, signal) {
  const tld = domain.slice(domain.lastIndexOf('.') + 1);
  let base;
  let source = 'registry';
  try {
    const map = await loadBootstrap();
    base = map[tld];
    if (!base) return { kind: 'no-service', source: null };
  } catch {
    if (signal?.aborted) throw abortError(signal);
    base = RDAP_FALLBACK;
    source = 'rdap.org';
  }

  try {
    const res = await fetchWithRetry(`${base}domain/${encodeURIComponent(domain)}`, {
      timeoutMs: 9000,
      signal,
      headers: { Accept: 'application/rdap+json, application/json' }
    });
    if (res.status === 200) return { kind: 'found', data: await res.json(), source };
    if (res.status === 404) {
      let body = null;
      try {
        body = await res.json();
      } catch {
        /* empty body */
      }
      return { kind: source === 'registry' ? 'not-found' : 'ambiguous-404', body, source };
    }
    return { kind: 'error', error: `RDAP HTTP ${res.status}`, source };
  } catch (err) {
    if (signal?.aborted) throw err;
    const msg = err?.name === 'TimeoutError' ? 'RDAP timed out' : 'RDAP unreachable (network or CORS)';
    return { kind: 'error', error: msg, source };
  }
}

/**
 * Look up one registrable domain. Results are cached in sessionStorage
 * (available/likely 15 min, registered 24 h, unknown not cached).
 */
export async function lookupDomain(domain, { signal, force = false } = {}) {
  if (!force) {
    const hit = cache.get(domain);
    if (hit) return { ...hit, cached: true };
  }
  const [dns, rdap] = await limit(
    () => Promise.all([queryDns(domain, signal), queryRdap(domain, signal)]),
    signal
  );
  const result = buildResult(domain, rdap, dns);
  cache.set(domain, result, CACHE_TTL[result.status]);
  return { ...result, cached: false };
}
