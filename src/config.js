import 'dotenv/config';

const num = (key, fallback) => {
  const value = Number(process.env[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const list = (value = '') => value.split(',').map(x => x.trim()).filter(Boolean);
const cliMode = process.argv.find(value => value.startsWith('--mode='))?.slice(7);

export const config = {
  token: process.env.BOT_TOKEN || '',
  botApiRoot: (process.env.BOT_API_ROOT || 'https://api.telegram.org').replace(/\/$/, ''),
  owners: new Set(list(process.env.BOT_OWNER_IDS).map(String)),
  mode: process.env.APP_MODE || cliMode || 'hybrid',
  polling: process.env.POLLING_ENABLED !== 'false',
  databaseUrl: process.env.DATABASE_URL || '',
  pgSsl: process.env.PGSSL !== 'false',
  workerConcurrency: num('WORKER_CONCURRENCY', 2),
  workerPollMs: num('WORKER_POLL_MS', 2500),
  maxActivePerUser: num('MAX_ACTIVE_JOBS_PER_USER', 2),
  maxUrlBytes: num('MAX_URL_BYTES', 2 * 1024 ** 3),
  maxTelegramFileBytes: num('MAX_TELEGRAM_FILE_BYTES', 2 * 1024 ** 3),
  maxUrlLength: num('MAX_URL_LENGTH', 4096),
  rateLimitPerMinute: num('RATE_LIMIT_PER_MINUTE', 8),
  tempDir: process.env.TEMP_DIR || '/tmp/filestreamupload',
  pythonBin: process.env.PYTHON_BIN || 'python3',
  wzgram: { apiId: process.env.WZGRAM_API_ID || '', apiHash: process.env.WZGRAM_API_HASH || '', timeoutMs: num('WZGRAM_DOWNLOAD_TIMEOUT_MS', 30 * 60 * 1000) },
  logLevel: process.env.LOG_LEVEL || 'info',
  filenext: {
    dailyLimitBytes: num('FILENEXT_DAILY_LIMIT_BYTES', 10 * 1024 ** 3),
    timeoutMs: num('FILENEXT_TIMEOUT_MS', 600000)
  },
  allowedHosts: new Set(list(process.env.ALLOWED_URL_HOSTS).map(x => x.toLowerCase())),
  blockedHosts: new Set(list(process.env.BLOCKED_URL_HOSTS || 'localhost,127.0.0.1,::1,169.254.169.254').map(x => x.toLowerCase()))
};

export function validateConfig({ requireBot = true, requireDb = true } = {}) {
  const missing = [];
  if (requireBot && !config.token) missing.push('BOT_TOKEN');
  if (requireDb && !config.databaseUrl) missing.push('DATABASE_URL');
  if (missing.length) throw new Error('Missing configuration: ' + missing.join(', '));
  if (!['bot', 'worker', 'hybrid'].includes(config.mode)) throw new Error('APP_MODE must be bot, worker, or hybrid');
}
