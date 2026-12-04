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
  if (key.length < 12 || key.length > 512 || /\s/.test(key)) throw new Error('That API key does not look valid.');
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
      CASE WHEN usage_day < CURRENT_DATE THEN 0 ELSE daily_used_bytes END AS used_today,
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
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(`
      SELECT id,encrypted_key FROM api_keys
      WHERE enabled=TRUE
        AND (CASE WHEN usage_day < CURRENT_DATE THEN 0 ELSE daily_used_bytes END) + $1 <= $2
      ORDER BY last_used_at NULLS FIRST, id
      FOR UPDATE SKIP LOCKED LIMIT 1
    `, [Math.max(0, Number(expectedBytes) || 0), config.filenext.dailyLimitBytes]);
    if (!result.rows.length) {
      await client.query('COMMIT');
      throw new Error('No enabled FileNext API key has enough daily quota remaining.');
    }
    const row = result.rows[0];
    await client.query('UPDATE api_keys SET usage_day=CURRENT_DATE,daily_used_bytes=CASE WHEN usage_day < CURRENT_DATE THEN $2 ELSE daily_used_bytes+$2 END,last_used_at=NOW() WHERE id=$1',
      [row.id, Math.max(0, Number(expectedBytes) || 0)]);
    await client.query('COMMIT');
    return { id: row.id, apiKey: decrypt(row.encrypted_key) };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}
export async function recordKeyUsage(id, actualBytes) {
  const bytes = Math.max(0, Number(actualBytes) || 0);
  await db().query('UPDATE api_keys SET daily_used_bytes=GREATEST(0,daily_used_bytes+$2),usage_day=CURRENT_DATE WHERE id=$1', [id, bytes]);
}
