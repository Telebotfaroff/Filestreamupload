import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { config } from './config.js';
import { claimJob, completeJob, failJob } from './queue.js';
import { FileNextClient } from './filenext.js';

const workerId = `${os.hostname()}-${process.pid}-${randomUUID().slice(0,8)}`;
let stopping = false;

export async function runWorkers() {
  await mkdir(config.tempDir, { recursive: true });
  const loops = Array.from({ length: config.workerConcurrency }, () => loop());
  return Promise.all(loops);
}
export function stopWorkers() { stopping = true; }

async function loop() {
  while (!stopping) {
    const job = await claimJob(workerId);
    if (!job) { await new Promise(r => setTimeout(r, config.workerPollMs)); continue; }
    const dir = `${config.tempDir}/job-${job.id}`;
    try {
      await mkdir(dir, { recursive: true });
      // Download and FileNext transfer are intentionally behind a provider adapter.
      // The next implementation step wires verified Telegram/URL download and API contracts.
      const key = config.filenext.keys[0];
      if (!key) throw new Error('No FileNext API key configured.');
      await new FileNextClient(key).uploadStream(job, dir);
      throw new Error('Upload adapter returned without a result.');
    } catch (error) {
      await failJob(job.id, error.message, true);
      console.error(`[worker:${workerId}] job ${job.id} failed:`, error.message);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
