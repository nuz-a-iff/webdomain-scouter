// Snapshot SUBSET of multi-label public suffixes (ICANN section of the Public Suffix List,
// https://publicsuffix.org/list/). Only suffixes made of 2+ labels are needed here: a
// single-label TLD is the default. Extend this list when users scan other second-level registries.
export const MULTI_LABEL_SUFFIXES = new Set([
  // United Kingdom
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'ac.uk', 'gov.uk', 'sch.uk',
  // Australia / New Zealand
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au', 'asn.au',
  'co.nz', 'net.nz', 'org.nz', 'ac.nz', 'govt.nz',
  // Africa
  'co.za', 'org.za', 'net.za', 'web.za', 'com.ng', 'org.ng', 'co.ke', 'or.ke', 'com.gh', 'com.eg',
  // Americas
  'com.br', 'net.br', 'org.br', 'com.mx', 'org.mx', 'com.ar', 'com.co', 'net.co', 'com.pe',
  'com.ve', 'com.ec', 'com.uy', 'com.py', 'com.bo', 'com.do', 'com.gt',
  // Asia
  'com.cn', 'net.cn', 'org.cn', 'com.hk', 'org.hk', 'com.sg', 'org.sg', 'com.my', 'com.ph',
  'com.pk', 'net.pk', 'org.pk', 'edu.pk', 'gov.pk',
  'co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'co.kr', 'or.kr', 'co.il', 'org.il',
  'co.id', 'or.id', 'web.id', 'com.vn', 'com.tw', 'co.th', 'in.th', 'com.sa', 'com.tr',
  // Europe
  'com.ua', 'com.pl', 'com.es', 'com.gr', 'com.cy', 'co.at', 'or.at'
]);
