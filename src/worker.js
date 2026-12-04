import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { config } from './config.js';
import { claimJob, completeJob, failJob } from './queue.js';
import { FileNextClient } from './filenext.js';
import { downloadUrl } from './downloader.js';
import { chooseApiKey, adjustKeyReservation } from './keyring.js';

const workerId = `${os.hostname()}-${process.pid}-${randomUUID().slice(0,8)}`;
let stopping = false;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function runWorkers() {
  await mkdir(config.tempDir, { recursive: true });
  const loops = Array.from({ length: config.workerConcurrency }, () => loop());
  return Promise.all(loops);
}
export function stopWorkers() { stopping = true; }

async function downloadTelegramFile(job, directory) {
  if (!config.token) throw new Error('BOT_TOKEN is required to download Telegram files.');
  const fileId = job.source_json?.fileId;
  if (!fileId) throw new Error('Telegram file ID is missing from the job.');
  const api = `${config.botApiRoot}/bot${config.token}`;
  const metaResponse = await fetch(`${api}/getFile?file_id=${encodeURIComponent(fileId)}`);
  const meta = await metaResponse.json();
  if (!metaResponse.ok || !meta.ok || !meta.result?.file_path) throw new Error(meta.description || 'Telegram getFile failed.');
  const size = Number(meta.result.file_size || job.file_size || 0);
  if (size > config.maxTelegramFileBytes) throw new Error('Telegram file exceeds MAX_TELEGRAM_FILE_BYTES.');
  const path = await import('node:path');
  const { copyFile, stat } = await import('node:fs/promises');
  const { pipeline } = await import('node:stream/promises');
  const { Readable } = await import('node:stream');
  const { createWriteStream } = await import('node:fs');
  const name = String(job.file_name || path.basename(meta.result.file_path)).replace(/[\\/\\x00-\\x1f]/g, '_').slice(0, 180);
  const output = path.join(directory, name || `telegram-${job.id}.bin`);
  if (path.isAbsolute(meta.result.file_path)) {
    await copyFile(meta.result.file_path, output);
  } else {
    const fileResponse = await fetch(`${config.botApiRoot}/file/bot${config.token}/${meta.result.file_path}`);
    if (!fileResponse.ok || !fileResponse.body) throw new Error(`Telegram file download failed: HTTP ${fileResponse.status}`);
    await pipeline(Readable.fromWeb(fileResponse.body), createWriteStream(output, { flags: 'wx' }));
  }
  const actualSize = (await stat(output)).size;
  return { path: output, fileName: name, fileSize: actualSize || size, contentType: 'application/octet-stream' };
}

async function notify(job, text) {
  if (!config.token) return;
  try {
    await fetch(`https://api.telegram.org/bot${config.token}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: job.chat_id, text, disable_web_page_preview: false })
    });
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
      await notify(job, `Upload complete ✔️\n\n${result.name || downloaded.fileName}\n${result.share_url}`);
      console.log(`[worker:${workerId}] job ${job.id} uploaded (${result.size} bytes)`);
    } catch (error) {
      if (reservation) await adjustKeyReservation(reservation.id, reservation.reservedBytes, 0).catch(() => {});
      const retry = error.retryable !== false;
      await failJob(job.id, error.message, retry);
      await notify(job, `Upload ${retry ? 'temporarily failed; queued for retry' : 'failed'} · Job #${job.id}\n${error.message}`);
      console.error(`[worker:${workerId}] job ${job.id} failed:`, error.message);
      if (error.status === 429 && error.retryAfter) await sleep(Math.min(error.retryAfter * 1000, 60_000));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
