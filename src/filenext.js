import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import FormData from 'form-data';
import { request } from 'undici';

const API_BASE = 'https://openfile.one/api/v1';

export class FileNextError extends Error {
  constructor(message, { status = 0, code = null, retryAfter = null } = {}) {
    super(message);
    this.name = 'FileNextError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
    this.retryable = status === 429 || status === 503 || status >= 500 || status === 0;
  }
}

export class FileNextClient {
  constructor(apiKey, { timeoutMs = 600_000 } = {}) {
    if (!apiKey) throw new Error('A FileNext API key is required.');
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  async uploadFile(filePath, { fileName, mimeType = 'application/octet-stream', parentId, onProgress } = {}) {
    const info = await stat(filePath);
    if (!info.isFile() || info.size <= 0) throw new Error('Upload file is empty or unavailable.');
    if (info.size > 2 * 1024 ** 3) throw new FileNextError('File exceeds the 2 GiB standard upload limit; resumable upload is required.', { status: 413 });
    const name = String(fileName || filePath.split(/[\\/]/).pop()).slice(0, 255);
    if (!name || name.includes(String.fromCharCode(47)) || name.includes(String.fromCharCode(92)) || [...name].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw new Error('Invalid FileNext filename.');

    const form = new FormData();
    form.append('file', createReadStream(filePath), { filename: name, contentType: mimeType, knownLength: info.size });
    form.append('name', name);
    if (parentId) form.append('parent_id', String(parentId));

    let response;
    try {
      response = await request(`${API_BASE}/upload`, {
        method: 'POST',
        headers: { ...form.getHeaders(), Authorization: `Bearer ${this.apiKey}` },
        body: form,
        headersTimeout: this.timeoutMs,
        bodyTimeout: this.timeoutMs
      });
    } catch (error) {
      throw new FileNextError(`FileNext connection failed: ${error.message}`, { status: 0 });
    }
    const bodyText = await response.body.text();
    let payload;
    try { payload = JSON.parse(bodyText); } catch { payload = null; }
    if (response.status < 200 || response.status >= 300) {
      const retryAfter = Number(response.headers['retry-after']) || null;
      throw new FileNextError(payload?.error || payload?.code || `FileNext returned HTTP ${response.status}`, {
        status: response.status, code: payload?.code || null, retryAfter
      });
    }
    if (!payload?.file_id || !payload?.share_url) throw new FileNextError('FileNext returned an incomplete upload response.', { status: response.status });
    onProgress?.({ sent: info.size, total: info.size });
    return { ...payload, size: Number(payload.size ?? info.size) };
  }
}
