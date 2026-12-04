# FileStreamUpload

Public Telegram file intake bot with FileNext as the destination. Node.js 22 application with a shared PostgreSQL queue and deployment modes for Heroku and Google Colab.

## Open in Google Colab

[![Open in Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/Telebotfaroff/Filestreamupload/blob/main/colab/FileStreamUpload_Colab.ipynb)

The notebook installs **WZGram**, a Telegram MTProto client, and uses it as the media-download engine. The bot receives updates through the regular Bot API, stores the source chat/message IDs in PostgreSQL, then one long-lived WZGram MTProto client fetches original messages and downloads media to temporary storage. The Node.js worker reuses that client across jobs, instead of authorizing a new Telegram MTProto session for every file. Its session is persisted under the temporary storage directory for the lifetime of the Colab runtime, and the worker shuts the client down cleanly.

The notebook securely prompts for your Telegram **API ID + API hash**, bot token, PostgreSQL URL and encryption secret. WZGram authenticates using the bot token plus your API ID/hash. FileNext keys are added in Telegram using `/addkey LABEL API_KEY`.

Keep the Colab runtime connected while jobs are actively processing. PostgreSQL preserves queued job records, but temporary files and the local WZGram session disappear when the runtime resets. Telegram may temporarily rate-limit repeated bot authorization attempts; if startup reports FLOOD_WAIT, wait for the indicated period before restarting the worker. Do not repeatedly restart it during that period.

## Deployment modes

- `bot`: Telegram polling process only.
- `worker`: queue consumer only; does not poll Telegram.
- `hybrid`: Telegram polling and workers in one process.

A PostgreSQL advisory lock now elects exactly one active polling instance across all deployments sharing the same database. Other hybrid instances automatically skip polling but can still run workers. This prevents competing `getUpdates` calls and Telegram 409 conflicts between your own instances.

For multiple instances, use one `bot` instance and set every additional instance to `APP_MODE=worker`. All instances must use the same PostgreSQL database. If you previously ran multiple Colab sessions or deployments before this update, stop those old sessions once so any existing Telegram poller exits.

## FileNext API keys

Uploads use the FileNext v1 endpoint:

- `POST https://openfile.one/api/v1/upload`
- Bearer API-key authentication
- Multipart `file` and optional `name` fields
- Successful response provides `file_id`, `size`, `mime`, and `share_url`
- Standard upload maximum: 2 GiB per request
- Per-key rate limit: 60 requests/minute and 10 GB/day

API keys are encrypted at rest in PostgreSQL using AES-256-GCM. Set `KEY_ENCRYPTION_SECRET` to a stable random secret of at least 32 characters, then use your owner Telegram account:

```text
/addkey primary fn_live_YOUR_KEY
/keys
```

The bot deletes the `/addkey` command message after processing it to reduce accidental exposure. Check `/keys` and make sure at least one key is enabled. Use `/enablekey ID`, `/disablekey ID`, and `/delkey ID` to manage keys.

If no key is configured or all enabled keys have exhausted their daily quota, the affected job now fails with a clear message instead of repeatedly retrying the same permanent error. Add another key or wait for the UTC daily quota reset, then submit the file again.

## Required configuration

Copy `.env.example` to `.env` and set:

- `BOT_TOKEN`
- `BOT_OWNER_IDS` (comma-separated Telegram numeric IDs)
- `DATABASE_URL` (shared PostgreSQL)
- `KEY_ENCRYPTION_SECRET`
- `WZGRAM_API_ID` and `WZGRAM_API_HASH` for Telegram media downloads

Use the same encryption secret across every instance that reads the encrypted FileNext keys. Never commit secrets to GitHub.

## Local / Heroku

```bash
npm install
npm run check
APP_MODE=hybrid npm start
```

For a single instance, `APP_MODE=hybrid` is sufficient. For separate processes, run one instance with `APP_MODE=bot` and the rest with `APP_MODE=worker`. Every process must share the same PostgreSQL database and WZGram credentials when it processes Telegram media.

PostgreSQL connection strings using `sslmode=prefer`, `require`, or `verify-ca` are normalized to `verify-full` to preserve the current node-postgres security behavior and avoid its forward-compatibility warning.

## Current transfer limits

- External HTTP/HTTPS URLs are downloaded to bounded temporary storage and uploaded to FileNext.
- Telegram media is downloaded by WZGram over MTProto using your API ID/hash and bot token.
- FileNext standard uploads are limited to 2 GiB per request. Larger resumable uploads are not enabled yet.
- Jobs and status are stored in PostgreSQL. Temporary downloaded files are not persistent across Colab runtime resets.

## Public-service defaults

Per-user active-job limits, request rate limiting, job ownership checks, URL host blocklist, temp-file cleanup, bounded retries, and owner key management are included. Review and tune the limits before opening the bot publicly.
