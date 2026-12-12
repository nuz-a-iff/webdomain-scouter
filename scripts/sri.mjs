// Computes Subresource Integrity hashes for the CDN scripts from the pinned npm packages
// (jsDelivr /npm and unpkg serve the published package files unchanged).
//   npm run sri            -> writes integrity attributes into index.html
//   npm run sri -- --check -> exits 1 when index.html is out of date
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const ASSETS = [
  {
    pkg: 'chart.js',
    url: 'https://cdn.jsdelivr.net/npm/chart.js@{v}/dist/chart.umd.js',
    file: 'node_modules/chart.js/dist/chart.umd.js'
  },
  {
    pkg: 'lucide',
    url: 'https://unpkg.com/lucide@{v}/dist/umd/lucide.min.js',
    file: 'node_modules/lucide/dist/umd/lucide.min.js'
  }
];

const check = process.argv.includes('--check');
let html = readFileSync('index.html', 'utf8');
let failed = false;

for (const a of ASSETS) {
  const version = JSON.parse(readFileSync(`node_modules/${a.pkg}/package.json`, 'utf8')).version;
  const url = a.url.replace('{v}', version);
  const integrity = `sha384-${createHash('sha384').update(readFileSync(a.file)).digest('base64')}`;
  const re = new RegExp(`(src="${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s+integrity=")([^"]*)(")`);
  const m = html.match(re);
  if (!m) {
    console.error(`✗ ${a.pkg}@${version}: <script src="${url}" integrity="…"> not found in index.html`);
    failed = true;
    continue;
  }
  if (m[2] === integrity) {
    console.log(`✓ ${a.pkg}@${version} ${integrity}`);
  } else if (check) {
    console.error(`✗ ${a.pkg}@${version}: index.html has ${m[2]}, expected ${integrity}`);
    failed = true;
  } else {
    html = html.replace(re, `$1${integrity}$3`);
    console.log(`↻ ${a.pkg}@${version} ${integrity}`);
  }
}

if (!check && !failed) writeFileSync('index.html', html);
process.exit(failed ? 1 : 0);
