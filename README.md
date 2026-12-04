# FileStreamUpload

Public Telegram file intake bot with FileNext as the destination. The same Node.js 22 codebase is designed to run on Heroku, Google Colab, or as a hybrid bot + worker deployment.

## Deployment modes

- `bot`: Telegram polling process only.
- `worker`: queue consumer only; can run on Heroku or Colab.
- `hybrid`: Telegram polling and workers in one process.

Only one instance should poll a given Telegram bot token. In hybrid mode, run one polling instance and any number of worker instances. All deployments must use the same PostgreSQL database.

## FileNext API

Uploads use the official FileNext v1 endpoint:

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

Use `/enablekey ID`, `/disablekey ID`, and `/delkey ID` to manage keys. Keys are selected with a daily quota reservation so concurrent workers do not all spend the same remaining quota.

## Required configuration

Copy `.env.example` to `.env` and set:

- `BOT_TOKEN`
- `BOT_OWNER_IDS` (comma-separated Telegram numeric IDs)
- `DATABASE_URL` (shared PostgreSQL)
- `KEY_ENCRYPTION_SECRET`

## Local / Colab

```bash
npm install
npm run check
APP_MODE=hybrid npm start
```

For a Colab worker attached to a Heroku-hosted bot, set `APP_MODE=worker`, the same `DATABASE_URL`, `BOT_TOKEN` (needed for Telegram file intake notifications/downloads), and the same encryption secret. Do not start polling in both places.

## Heroku

Use Node.js 22 and Heroku Postgres. Set the config vars from `.env.example`. A single web dyno can run `npm start` with `APP_MODE=hybrid`, or separate web and worker dynos can use `APP_MODE=bot` and `APP_MODE=worker`.

## Current transfer limits

- External HTTP/HTTPS URLs are downloaded to bounded temporary storage and uploaded to FileNext.
- Telegram media is currently downloaded through the public Bot API, which has a 20 MB download limit. Larger Telegram files need a user-mode Telegram client or a local Bot API server; that intake path is not implemented yet.
- Files above 2 GiB need FileNext's separate resumable session-auth API and are not supported by the current adapter.
- Jobs and status are stored in PostgreSQL; workers on Heroku and Colab consume the same persistent queue.

## Public-service defaults

Per-user active-job limits, request rate limiting, job ownership checks, URL host blocklist, temp-file cleanup, retry handling, and owner key management are included. Review and tune the limits before opening the bot publicly.
