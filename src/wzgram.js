import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { config } from './config.js';

let child;
let readyPromise;
let stopping = false;
const pending = new Map();

function rejectPending(error) {
  for (const entry of pending.values()) entry.reject(error);
  pending.clear();
}

function startService() {
  if (readyPromise) return readyPromise;
  stopping = false;
  readyPromise = new Promise((resolve, reject) => {
    const sessionDir = path.join(config.tempDir, 'wzgram-session');
    child = spawn(config.pythonBin, [path.resolve('scripts/wzgram_download.py')], {
      env: { ...process.env, WZGRAM_SESSION_DIR: sessionDir },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let initialized = false;
    const stdout = createInterface({ input: child.stdout });
    stdout.on('line', line => {
      let message;
      try { message = JSON.parse(line); }
      catch { console.error('[wzgram] ignored non-JSON output from helper'); return; }

      if (!initialized) {
        initialized = true;
        if (!message.ready) {
          const error = new Error(message.error || 'WZGram failed to initialize');
          error.retryable = false;
          error.retryAfter = message.retry_after || null;
          error.code = message.retry_after ? 'TELEGRAM_FLOOD_WAIT' : 'WZGRAM_START_FAILED';
          reject(error);
          child.kill();
          return;
        }
        resolve();
        console.log('[wzgram] persistent MTProto client connected');
        return;
      }

      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.ok) entry.resolve(message.path);
      else {
        const error = new Error(message.error || 'WZGram download failed');
        error.retryAfter = message.retry_after || null;
        error.retryable = Boolean(message.retry_after);
        entry.reject(error);
      }
    });

    child.stderr.on('data', chunk => {
      const value = String(chunk).trim();
      if (value) console.error('[wzgram]', value.slice(-2000));
    });
    child.once('error', error => {
      if (!initialized) reject(error);
      rejectPending(error);
      readyPromise = null;
    });
    child.once('exit', (code, signal) => {
      const error = new Error(`WZGram service exited (code=${code}, signal=${signal})`);
      if (!initialized) reject(error);
      rejectPending(error);
      child = null;
      readyPromise = null;
      if (!stopping) console.error('[wzgram]', error.message);
    });
  });
  return readyPromise;
}

export async function downloadTelegramMedia(chatId, messageId, output) {
  await startService();
  if (!child || !child.stdin.writable) throw new Error('WZGram service is not available');
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ id, chat_id: chatId, message_id: messageId, output }) + '\n', error => {
      if (!error) return;
      pending.delete(id);
      reject(error);
    });
  });
}

export function stopWzgramService() {
  stopping = true;
  if (child && !child.killed) child.kill('SIGTERM');
  child = null;
  readyPromise = null;
  rejectPending(new Error('WZGram service stopped'));
}
