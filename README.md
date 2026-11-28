# OnlyUs

**Only between us.** A private, end-to-end encrypted one-to-one photo sharing web app & PWA for two consenting adults.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fonlyus-app%2Fonlyus&project-name=onlyus&repository-name=onlyus&stores=%5B%7B%22type%22%3A%22postgres%22%7D%2C%7B%22type%22%3A%22blob%22%7D%5D)

## One-Click Vercel Hosting

1. Push this project to a GitHub repository (or clone via the **Deploy with Vercel** button above).
2. During Vercel setup, attach **Postgres (Neon)** (`POSTGRES_URL`) and **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`).
3. Click **Deploy** — database schema creation, chunked large-photo uploads, and live polling sync work automatically out of the box.

## Local Development

```bash
npm install
npm run dev
```

Runs at `http://localhost:3000` using embedded SQLite (`data/onlyus.db`) and WebSockets with zero external configuration.
