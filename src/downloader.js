import { createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { config } from './config.js';

function isPrivateIp(ip) {
  if (ip === '::1' || ip === '::' || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  if (ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  const m = ip.match(/^172\.(\d+)\./);
  return Boolean(m && Number(m[1]) >= 16 && Number(m[1]) <= 31);
}
async function validateUrl(input) {
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP and HTTPS URLs are supported.');
  if (url.username || url.password) throw new Error('URLs containing credentials are not accepted.');
  const host = url.hostname.toLowerCase();
  if (config.blockedHosts.has(host)) throw new Error('This URL host is blocked.');
  if (config.allowedHosts.size && !config.allowedHosts.has(host)) throw new Error('This URL host is not allowlisted.');
  const records = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
  if (!records.length || records.some(x => isPrivateIp(x.address))) throw new Error('This URL resolves to a private or reserved network address.');
  return url;
}
export async function downloadUrl(input, directory, onProgress = () => {}) {
  await mkdir(directory, { recursive: true });
  let current = await validateUrl(input);
  let response;
  for (let redirects = 0; redirects <= 5; redirects++) {
    response = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(120000), headers: { 'user-agent': 'FileStreamUpload/1.0' } });
    if (![301,302,303,307,308].includes(response.status)) break;
    const location = response.headers.get('location');
    if (!location) throw new Error('Redirect response did not include a destination.');
    current = await validateUrl(new URL(location, current).toString());
    if (redirects === 5) throw new Error('Too many redirects.');
  }
  if (!response?.ok || !response.body) throw new Error(`Download failed: HTTP ${response?.status || 'unknown'}`);
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > config.maxUrlBytes) throw new Error('File exceeds the configured download size limit.');
  const disposition = response.headers.get('content-disposition') || '';
  const nameMatch = disposition.match(/filename\*?=(?:UTF-8''|")?([^";]+)/i);
  const name = path.basename(decodeURIComponent((nameMatch?.[1] || current.pathname.split('/').pop() || 'download.bin').replace(/"/g, ''))).slice(0, 180) || 'download.bin';
  const output = path.join(directory, name);
  let received = 0;
  const meter = new Transform({ transform(chunk, enc, cb) {
    received += chunk.length;
    if (received > config.maxUrlBytes) return cb(new Error('Download exceeded the configured size limit.'));
    onProgress({ received, total: declared || null });
    cb(null, chunk);
  }});
  await pipeline(response.body, meter, createWriteStream(output, { flags: 'wx' }));
  const info = await stat(output);
  return { path: output, fileName: name, fileSize: info.size, contentType: response.headers.get('content-type') || 'application/octet-stream' };
}
