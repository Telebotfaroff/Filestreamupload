import { config, validateConfig } from './config.js';
import { migrate, closeDb } from './db.js';
import { recoverStaleJobs } from './queue.js';
import { createBot } from './bot.js';
import { runWorkers, stopWorkers } from './worker.js';

validateConfig({ requireBot: config.mode !== 'worker' });
await migrate();
await recoverStaleJobs();

let bot;
let workerPromise;
if (config.mode === 'bot' || config.mode === 'hybrid') {
  if (config.polling) {
    bot = createBot();
    bot.start({ onStart: info => console.log(`[bot] @${info.username} polling started`) }).catch(error => { console.error('[bot] polling stopped:', error.message); process.exitCode = 1; });
  }
}
if (config.mode === 'worker' || config.mode === 'hybrid') {
  workerPromise = runWorkers();
  console.log(`[worker] started with concurrency ${config.workerConcurrency}`);
}
async function shutdown(signal) {
  console.log(`[system] ${signal}; shutting down`);
  stopWorkers();
  if (bot) await bot.stop();
  await Promise.race([workerPromise || Promise.resolve(), new Promise(r => setTimeout(r, 10000))]);
  await closeDb();
  process.exit(0);
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
