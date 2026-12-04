import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { config } from './config.js';
import { claimJob, completeJob, failJob } from './queue.js';
import { FileNextClient } from './filenext.js';
import { downloadUrl } from './downloader.js';
import { chooseApiKey, adjustKeyReservation } from './keyring.js';

const workerId = `${os.hostname()}-${process.pid}-${randomUUID().slice(0,8)}`;
let stopping = false;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const execFileAsync = promisify(execFile);
const escape = value => String(value ?? '').replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
const formatBytes = value => {
  const n = Number(value || 0);
  if (!n) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  return `${(n / 1024 ** i).toFixed(i ? 2 : 0)} ${units[i]}`;
};

export async function runWorkers() {
  await mkdir(config.tempDir, { recursive: true });
  const loops = Array.from({ length: config.workerConcurrency }, () => loop());
  return Promise.all(loops);
}
export function stopWorkers() { stopping = true; }

async function downloadTelegramFile(job, directory) {
  const source = job.source_json || {};
  const messageId = source.messageId;
  if (!messageId || !job.chat_id) throw new Error('Telegram chat/message reference is missing.');
  if (!config.wzgram.apiId || !config.wzgram.apiHash) throw new Error('WZGRAM_API_ID and WZGRAM_API_HASH are required.');
  const safeName = String(job.file_name || `telegram-${job.id}.bin`).replace(/[\\/\x00-\x1f]/g, '_').slice(0, 180);
  const output = path.join(directory, safeName || `telegram-${job.id}.bin`);
  const helper = path.resolve('scripts/wzgram_download.py');
  await execFileAsync(config.pythonBin, [helper, String(job.chat_id), String(messageId), output], { env: process.env, timeout: config.wzgram.timeoutMs, maxBuffer: 1024 * 1024 });
  const details = await stat(output);
  if (!details.size) throw new Error('WZGram returned an empty Telegram download.');
  if (details.size > config.maxTelegramFileBytes) throw new Error('Telegram file exceeds MAX_TELEGRAM_FILE_BYTES.');
  return { path: output, fileName: safeName, fileSize: details.size, contentType: source.mimeType || 'application/octet-stream' };
}

async function notify(job, text) {
  if (!config.token) return;
  try {
    const response = await fetch(`${config.botApiRoot}/bot${config.token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: job.chat_id, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } })
    });
    if (!response.ok) console.error('[worker] notification rejected:', response.status, await response.text().catch(() => ''));
  } catch (error) { console.error('[worker] notification failed:', error.message); }
}

async function loop() {
  while (!stopping) {
    let job;
    try { job = await claimJob(workerId); }
    catch (error) { console.error(`[worker:${workerId}] queue error:`, error.message); await sleep(3000); continue; }
    if (!job) { await sleep(config.workerPollMs); continue; }
    const dir = `${config.tempDir}/job-${job.id}`;
    let reservation = null;
    try {
      await mkdir(dir, { recursive: true });
      const downloaded = job.source_type === 'url'
        ? await downloadUrl(job.source_json.url, dir)
        : await downloadTelegramFile(job, dir);
      if (downloaded.fileSize > 2 * 1024 ** 3) throw new Error('File exceeds FileNext standard upload limit. Resumable uploads are not enabled yet.');
      reservation = await chooseApiKey(Math.ceil(downloaded.fileSize / (1024 * 1024)) * 1024 * 1024);
      const result = await new FileNextClient(reservation.apiKey, { timeoutMs: config.filenext.timeoutMs })
        .uploadFile(downloaded.path, { fileName: downloaded.fileName, mimeType: downloaded.contentType });
      await adjustKeyReservation(reservation.id, reservation.reservedBytes, Math.ceil(result.size / (1024 * 1024)) * 1024 * 1024);
      reservation = null;
      await completeJob(job.id, { fileName: result.name || downloaded.fileName, fileSize: result.size, resultUrl: result.share_url });
      await notify(job, `✅ <b>Upload completed!</b>
━━━━━━━━━━━━━━━━━━━━

📄 <b>${escape(result.name || downloaded.fileName)}</b>
📦 ${formatBytes(result.size)}

🔗 <a href="${escape(result.share_url)}">Open your FileNext link</a>
<code>${escape(result.share_url)}</code>

🆔 Job #${job.id}`);
      console.log(`[worker:${workerId}] job ${job.id} uploaded (${result.size} bytes)`);
    } catch (error) {
      if (reservation) await adjustKeyReservation(reservation.id, reservation.reservedBytes, 0).catch(() => {});
      const retry = error.retryable !== false;
      await failJob(job.id, error.message, retry);
      await notify(job, `${retry ? '⚠️ <b>Upload temporarily interrupted</b>' : '❌ <b>Upload failed</b>'}
━━━━━━━━━━━━━━━━━━━━

🆔 Job #${job.id}
${escape(error.message)}
${retry ? '\n🔄 The job will be retried automatically.' : '\n💡 Fix the issue and submit the file again.'}`);
      console.error(`[worker:${workerId}] job ${job.id} failed:`, error.message);
      if (error.status === 429 && error.retryAfter) await sleep(Math.min(error.retryAfter * 1000, 60_000));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
