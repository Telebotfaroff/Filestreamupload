import pg from 'pg';
import { config } from './config.js';
const { Pool } = pg;
let pool;
const POLLER_LOCK_ID = '849205170231';

function normalizedConnectionString(value) {
  try {
    const url = new URL(value);
    const sslmode = url.searchParams.get('sslmode');
    if (['prefer', 'require', 'verify-ca'].includes((sslmode || '').toLowerCase())) {
      url.searchParams.set('sslmode', 'verify-full');
    }
    return url.toString();
  } catch {
    return value;
  }
}

export function db() {
  if (!pool) {
    if (!config.databaseUrl) throw new Error('DATABASE_URL is required');
    pool = new Pool({
      connectionString: normalizedConnectionString(config.databaseUrl),
      ssl: config.pgSsl ? { rejectUnauthorized: false } : false,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    });
    pool.on('error', error => console.error('[db] idle client error:', error.message));
  }
  return pool;
}

// A session-level PostgreSQL advisory lock ensures only one app instance polls Telegram.
// Worker-only instances do not need this lock and can still process the shared queue.
export async function acquirePollerLock() {
  const client = await db().connect();
  try {
    const result = await client.query('SELECT pg_try_advisory_lock($1::bigint) AS acquired', [POLLER_LOCK_ID]);
    if (!result.rows[0]?.acquired) {
      client.release();
      return null;
    }
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      try { await client.query('SELECT pg_advisory_unlock($1::bigint)', [POLLER_LOCK_ID]); }
      finally { client.release(); }
    };
  } catch (error) {
    client.release();
    throw error;
  }
}

export async function migrate() {
  await db().query(`
    CREATE TABLE IF NOT EXISTS users (
      telegram_id BIGINT PRIMARY KEY,
      username TEXT,
      first_name TEXT,
      is_banned BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id BIGSERIAL PRIMARY KEY,
      telegram_id BIGINT NOT NULL REFERENCES users(telegram_id),
      chat_id BIGINT NOT NULL,
      source_type TEXT NOT NULL CHECK (source_type IN ('telegram','url')),
      source_json JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','completed','failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      worker_id TEXT,
      file_name TEXT,
      file_size BIGINT,
      result_url TEXT,
      error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS jobs_queue_idx ON jobs(status, created_at) WHERE status IN ('queued','processing');
    CREATE INDEX IF NOT EXISTS jobs_user_idx ON jobs(telegram_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS api_keys (
      id BIGSERIAL PRIMARY KEY,
      key_hash TEXT UNIQUE NOT NULL,
      encrypted_key TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'key',
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      daily_used_bytes BIGINT NOT NULL DEFAULT 0,
      usage_day DATE NOT NULL DEFAULT CURRENT_DATE,
      last_used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS rate_limits (
      telegram_id BIGINT NOT NULL,
      bucket_start TIMESTAMPTZ NOT NULL,
      request_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (telegram_id, bucket_start)
    );
  `);
}

export async function closeDb() {
  if (pool) await pool.end();
  pool = undefined;
}
