# FileStreamUpload

Public Telegram file intake bot with FileNext as the destination. The same Node.js 22 codebase is designed to run on Heroku, Google Colab, or as a hybrid bot + worker deployment.

## Deployment modes

- `bot`: Telegram polling process only.
- `worker`: queue consumer only; can run on Heroku or Colab.
- `hybrid`: Telegram polling and workers in one process.

Only one instance should poll a given Telegram bot token. In hybrid mode, run one polling instance and any number of worker instances. All deployments must use the same PostgreSQL database.

## Required configuration

Copy `.env.example` to `.env` and set:

- `BOT_TOKEN`
- `BOT_OWNER_IDS`
- `DATABASE_URL` (shared PostgreSQL)
- `FILENEXT_API_BASE_URL`
- `FILENEXT_API_KEYS`

The FileNext developer endpoint/auth/upload contract still needs confirmation before the upload adapter is implemented. The app deliberately does not invent undocumented API routes or payloads.

## Local / Colab

```bash
npm install
npm run check
APP_MODE=hybrid npm start
```

For a Colab worker attached to a Heroku-hosted bot, set `APP_MODE=worker`, the same `DATABASE_URL`, and the same FileNext key configuration. Do not start polling in both places.

## Heroku

Use Node.js 22 and Heroku Postgres. Set the config vars from `.env.example`. A single web dyno can run `npm start` with `APP_MODE=hybrid`, or separate web and worker dynos can use `APP_MODE=bot` and `APP_MODE=worker`.

## Public-service defaults

Per-user active-job limits, request rate limiting, job ownership checks, host blocklist, temp-file cleanup, and bounded retry attempts are included in the initial scaffold. Tune limits before opening the bot publicly.

## Important

The current commit is the service scaffold, not a finished upload implementation. The FileNext adapter and transfer pipeline are deliberately gated on verification of the official developer documentation.
