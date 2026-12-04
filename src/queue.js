import { db } from './db.js';
import { config } from './config.js';

export async function registerUser(from) {
  await db().query(`
    INSERT INTO users(telegram_id, username, first_name)
    VALUES($1,$2,$3)
    ON CONFLICT(telegram_id) DO UPDATE SET username=EXCLUDED.username,
      first_name=EXCLUDED.first_name, last_seen_at=NOW()
  `, [String(from.id), from.username || null, from.first_name || null]);
}

export async function canSubmit(userId) {
  const r = await db().query(`
    SELECT
      (SELECT is_banned FROM users WHERE telegram_id=$1) AS banned,
      (SELECT COUNT(*) FROM jobs WHERE telegram_id=$1 AND status IN ('queued','processing')) AS active,
      (SELECT COALESCE(SUM(request_count),0) FROM rate_limits
       WHERE telegram_id=$1 AND bucket_start > NOW() - INTERVAL '1 minute') AS recent
  `, [String(userId)]);
  const row = r.rows[0] || {};
  if (row.banned) return { ok: false, reason: 'Your account cannot submit jobs.' };
  if (Number(row.active || 0) >= config.maxActivePerUser) return { ok: false, reason: `You already have the maximum of ${config.maxActivePerUser} active jobs.` };
  if (Number(row.recent || 0) >= config.rateLimitPerMinute) return { ok: false, reason: 'Please slow down and try again in a minute.' };
  return { ok: true };
}

export async function enqueue({ userId, chatId, sourceType, source, fileName = null, fileSize = null }) {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const check = await client.query('SELECT is_banned FROM users WHERE telegram_id=$1 FOR UPDATE', [String(userId)]);
    if (!check.rows.length || check.rows[0].is_banned) throw new Error('This account cannot submit jobs.');
    const active = await client.query("SELECT COUNT(*) FROM jobs WHERE telegram_id=$1 AND status IN ('queued','processing')", [String(userId)]);
    if (Number(active.rows[0].count) >= config.maxActivePerUser) throw new Error('You have reached your active job limit.');
    await client.query(`
      INSERT INTO rate_limits(telegram_id,bucket_start,request_count)
      VALUES($1,date_trunc('minute',NOW()),1)
      ON CONFLICT(telegram_id,bucket_start) DO UPDATE SET request_count=rate_limits.request_count+1
    `, [String(userId)]);
    const recent = await client.query("SELECT COALESCE(SUM(request_count),0) AS n FROM rate_limits WHERE telegram_id=$1 AND bucket_start > NOW()-INTERVAL '1 minute'", [String(userId)]);
    if (Number(recent.rows[0].n) > config.rateLimitPerMinute) throw new Error('Rate limit reached. Try again shortly.');
    const job = await client.query(`
      INSERT INTO jobs(telegram_id,chat_id,source_type,source_json,file_name,file_size)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING id
    `, [String(userId), String(chatId), sourceType, JSON.stringify(source), fileName, fileSize]);
    await client.query('COMMIT');
    return job.rows[0].id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export async function claimJob(workerId) {
  const r = await db().query(`
    WITH picked AS (
      SELECT id FROM jobs WHERE status='queued'
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE jobs SET status='processing', worker_id=$1, attempts=attempts+1, started_at=NOW()
    WHERE id=(SELECT id FROM picked) RETURNING *
  `, [workerId]);
  return r.rows[0] || null;
}
export async function completeJob(id, { fileName, fileSize, resultUrl }) {
  await db().query(`UPDATE jobs SET status='completed',file_name=$2,file_size=$3,result_url=$4,finished_at=NOW(),worker_id=NULL WHERE id=$1`, [id,fileName,fileSize,resultUrl]);
}
export async function failJob(id, error, retry = true) {
  await db().query(`
    UPDATE jobs SET status=CASE WHEN $3 AND attempts < 3 THEN 'queued' ELSE 'failed' END,
      error=$2, worker_id=NULL, finished_at=CASE WHEN $3 AND attempts < 3 THEN NULL ELSE NOW() END
    WHERE id=$1
  `, [id, String(error).slice(0, 1500), retry]);
}
export async function getJob(id, userId) {
  const r = await db().query('SELECT * FROM jobs WHERE id=$1 AND telegram_id=$2', [id, String(userId)]);
  return r.rows[0] || null;
}
export async function listJobs(userId, limit = 10) {
  const r = await db().query('SELECT id,status,file_name,file_size,result_url,error,created_at FROM jobs WHERE telegram_id=$1 ORDER BY id DESC LIMIT $2', [String(userId), limit]);
  return r.rows;
}
export async function getStats() {
  const r = await db().query("SELECT COUNT(*) FILTER(WHERE status='queued') AS queued, COUNT(*) FILTER(WHERE status='processing') AS processing, COUNT(*) FILTER(WHERE status='completed') AS completed, COUNT(*) FILTER(WHERE status='failed') AS failed FROM jobs");
  return r.rows[0];
}
export async function recoverStaleJobs() {
  await db().query("UPDATE jobs SET status='queued',worker_id=NULL WHERE status='processing' AND started_at < NOW()-INTERVAL '20 minutes'");
}
