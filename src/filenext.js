import { config } from './config.js';

/**
 * FileNext API adapter.
 *
 * The public developer page was not retrievable during scaffold creation. Do not
 * guess upload routes, request field names, response JSON, or auth semantics.
 * Fill this adapter only after the official developer contract is confirmed.
 */
export class FileNextClient {
  constructor(apiKey) { this.apiKey = apiKey; }
  async uploadStream() {
    throw new Error('FileNext upload adapter is not configured: confirm the official API endpoint, auth format, multipart field and response schema first.');
  }
}
export function assertFileNextConfigured() {
  if (!config.filenext.baseUrl || !config.filenext.uploadPath) {
    throw new Error('FileNext API endpoint is not configured. Set FILENEXT_API_BASE_URL and FILENEXT_UPLOAD_PATH after confirming the official docs.');
  }
}
