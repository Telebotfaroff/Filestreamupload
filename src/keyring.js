import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';

function secretKey() {
  const secret = process.env.KEY_ENCRYPTION_SECRET || '';
  if (secret.length < 32) throw new Error('KEY_ENCRYPTION_SECRET must be at least 32 characters.');
  return createHash('sha256').update(secret).digest();
}
function encrypt(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secretKey(), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join('.');
}
function decrypt(value) {
  const [iv, tag, data] = value.split('.');
  const decipher = createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}
const digest = value => createHash('sha256').update(value).digest('hex');

export async function addApiKey(rawKey, label = 'key') {
  const key = rawKey.trim();
  if (!/^fn_live_[A-Za-z0-9]{22}$/.test(key)) throw new Error('Expected a FileNext key in fn_live_<22 chars> format.');
  const result = await db().query(`
    INSERT INTO api_keys(key_hash,encrypted_key,label)
    VALUES($1,$2,$3)
    ON CONFLICT(key_hash) DO UPDATE SET enabled=TRUE,label=EXCLUDED.label
    RETURNING id
  `, [digest(key), encrypt(key), label.slice(0, 48)]);
  return result.rows[0].id;
}
export async function listApiKeys() {
  const r = await db().query(`
    SELECT id,label,enabled,daily_used_bytes,
      CASE WHEN usage_day < (NOW() AT TIME ZONE 'UTC')::date THEN 0 ELSE daily_used_bytes END AS used_today,
      last_used_at,created_at
    FROM api_keys ORDER BY id
  `);
  return r.rows;
}
export async function setApiKeyEnabled(id, enabled) {
  const r = await db().query('UPDATE api_keys SET enabled=$2 WHERE id=$1 RETURNING id', [id, enabled]);
  return r.rowCount > 0;
}
export async function deleteApiKey(id) {
  const r = await db().query('DELETE FROM api_keys WHERE id=$1 RETURNING id', [id]);
  return r.rowCount > 0;
}
export async function chooseApiKey(expectedBytes = 0) {
  const reserve = Math.max(0, Number(expectedBytes) || 0);
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(`
      SELECT id,encrypted_key FROM api_keys
      WHERE enabled=TRUE
        AND (CASE WHEN usage_day < (NOW() AT TIME ZONE 'UTC')::date THEN 0 ELSE daily_used_bytes END) + $1 <= $2
      ORDER BY last_used_at NULLS FIRST, id
      LIMIT 1 FOR UPDATE SKIP LOCKED
    `, [reserve, config.filenext.dailyLimitBytes]);
    if (!result.rows.length) {
      const state = await client.query(`
        SELECT COUNT(*) FILTER (WHERE enabled=TRUE)::int AS enabled_count,
          COUNT(*) FILTER (WHERE enabled=TRUE AND
            (CASE WHEN usage_day < (NOW() AT TIME ZONE 'UTC')::date THEN 0 ELSE daily_used_bytes END) < $1)::int AS available_count
        FROM api_keys
      `, [config.filenext.dailyLimitBytes]);
      await client.query('COMMIT');
      const message = state.rows[0].enabled_count === 0
        ? 'No enabled FileNext API key is configured. Add one with /addkey LABEL API_KEY, then check /keys.'
        : 'All enabled FileNext API keys have reached their daily quota or cannot fit this file. Add another key or wait for the UTC daily reset.';
      const error = new Error(message);
      error.retryable = false;
      error.code = 'FILENEXT_KEY_UNAVAILABLE';
      throw error;
    }
    const row = result.rows[0];
    await client.query(`UPDATE api_keys SET usage_day=(NOW() AT TIME ZONE 'UTC')::date,
      daily_used_bytes=CASE WHEN usage_day < (NOW() AT TIME ZONE 'UTC')::date THEN $2 ELSE daily_used_bytes+$2 END,
      last_used_at=NOW() WHERE id=$1`, [row.id, reserve]);
    await client.query('COMMIT');
    return { id: row.id, apiKey: decrypt(row.encrypted_key), reservedBytes: reserve };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}
export async function adjustKeyReservation(id, reservedBytes, actualBytes = 0) {
  const delta = Number(actualBytes) - Number(reservedBytes);
  await db().query(`UPDATE api_keys SET daily_used_bytes=GREATEST(0,
    CASE WHEN usage_day < (NOW() AT TIME ZONE 'UTC')::date THEN 0 ELSE daily_used_bytes END + $2),
    usage_day=(NOW() AT TIME ZONE 'UTC')::date WHERE id=$1`, [id, delta]);
}
