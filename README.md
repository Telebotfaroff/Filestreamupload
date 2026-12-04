# FileStreamUpload

Public Telegram file intake bot with FileNext as the destination. Node.js 22 application with a shared PostgreSQL queue and deployment modes for Heroku and Google Colab.

## Open in Google Colab

[![Open in Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/Telebotfaroff/Filestreamupload/blob/main/colab/FileStreamUpload_Colab.ipynb)

The notebook builds Telegram's official **local Bot API server** and uses your Telegram **API ID + API hash** to enable large Telegram media downloads. It then installs Node.js 22, clones this repository, runs syntax checks, and starts the bot plus workers.

The notebook securely prompts for API credentials, bot token, PostgreSQL URL and encryption secret. Secrets are kept in the active Colab runtime and are not written into the repository. FileNext keys are added through the owner bot using `/addkey LABEL fn_live_...`.

### Colab setup notes

- Use the same persistent PostgreSQL database and the same `KEY_ENCRYPTION_SECRET` each time.
- The notebook switches the bot token from Telegram's hosted Bot API to the local Bot API server. Telegram requires the `logOut` step before using a local server.
- **Do not run another polling instance for the same bot token** while the Colab local Bot API server is active.
- The Colab runtime must stay connected while it processes transfers. PostgreSQL preserves queued job records, but Colab's temporary files disappear when its runtime is reset.
- The local Bot API server stores files on the Colab machine. Keep Telegram media workers in that same Colab runtime; do not let a separate Heroku worker claim jobs whose source files live on Colab's local disk.
- This notebook uses the standard FileNext upload endpoint, so the FileNext 2 GiB per-request limit still applies.

## Deployment modes

- `bot`: Telegram polling process only.
- `worker`: queue consumer only.
- `hybrid`: Telegram polling and workers in one process.

Only one instance should poll a given Telegram bot token. All deployments that share jobs must use the same PostgreSQL database. For a standard Heroku deployment using Telegram's hosted Bot API, Telegram file downloads are limited to 20 MB. For larger Telegram media, use the Colab notebook's local Bot API setup.

## FileNext API

Uploads use the FileNext v1 endpoint:

- `POST https://openfile.one/api/v1/upload`
- Bearer API-key authentication
- Multipart `file` and `name` fields
- Successful response provides `file_id`, `size`, `mime`, and `share_url`
- Standard upload maximum: 2 GiB per request
- Per-key rate limit: 60 requests/minute and 10 GB/day

API keys are encrypted at rest in PostgreSQL using AES-256-GCM. Set `KEY_ENCRYPTION_SECRET` to a stable random secret of at least 32 characters, then add keys from the owner Telegram account:

```text
/addkey primary fn_live_YOUR_KEY
/keys
```

Use `/enablekey ID`, `/disablekey ID`, and `/delkey ID` to manage keys. Key selection reserves daily quota before starting an upload to reduce concurrent over-allocation.

## Required configuration

Copy `.env.example` to `.env` and set:

- `BOT_TOKEN`
- `BOT_OWNER_IDS` (comma-separated Telegram numeric IDs)
- `DATABASE_URL` (shared PostgreSQL)
- `KEY_ENCRYPTION_SECRET`

For local Bot API mode, also set `BOT_API_ROOT` to the local server URL. The Colab notebook configures this automatically and passes Telegram API ID/hash to the local server.

## Local / Heroku

```bash
npm install
npm run check
APP_MODE=hybrid npm start
```

Heroku uses Node.js 22 and Heroku Postgres. Set config vars from `.env.example`. A single web dyno can run `APP_MODE=hybrid`, or separate web and worker dynos can use `APP_MODE=bot` and `APP_MODE=worker`. Do not run two pollers for the same token.

## Current transfer limits

- External HTTP/HTTPS URLs are downloaded to bounded temporary storage and uploaded to FileNext.
- Telegram media through the hosted Bot API is limited to 20 MB.
- The Colab notebook builds the official local Bot API server and uses its local file paths for larger Telegram downloads.
- Files above 2 GiB need FileNext's separate resumable session-auth API and are not supported by the current adapter.
- Jobs and status are stored in PostgreSQL. Temporary downloaded files are not persistent across Colab runtime resets.

## Public-service defaults

Per-user active-job limits, request rate limiting, job ownership checks, URL host blocklist, temp-file cleanup, retry handling, and owner key management are included. Review and tune the limits before opening the bot publicly.
