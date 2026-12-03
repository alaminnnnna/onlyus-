# OnlyUs — Setup & Deployment Guide

## Architecture Overview

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, PWA (`vite-plugin-pwa`)
- **Backend**: Node.js + Express + WebSockets (`server.ts` compiled to `dist/server.mjs` for Node/Render hosting, plus `/api/index.ts` for Vercel Serverless)
- **Database**:
  - **Local / Standalone Node**: Embedded SQLite (`node:sqlite` / `data/onlyus.db`) with foreign keys and WAL mode — zero setup required
  - **Render Managed PostgreSQL**: Standard PostgreSQL TCP pool (`pg`) via `DATABASE_URL` with automatic schema creation and SSL
  - **Vercel Serverless**: Neon Serverless PostgreSQL (`@neondatabase/serverless`) via `POSTGRES_URL` / `DATABASE_URL`
- **Private Storage**:
  - **Local / Standalone**: Encrypted binary blobs stored under `data/storage/<roomId>/<transferId>/<photoId>.enc`
  - **Render PostgreSQL**: Encrypted binary blobs stored cleanly in PostgreSQL `BYTEA` (`photo_blobs`) so uploads persist across Render redeploys
  - **Vercel**: Encrypted binary blobs via `@vercel/blob` (`BLOB_READ_WRITE_TOKEN`) or PostgreSQL `BYTEA` fallback
- **Realtime**: Native WebSockets (`/ws`) on Render & Node servers, with adaptive polling fallback on Vercel Serverless
- **End-to-End Encryption**: Web Crypto API (`ECDH P-256` identity keys + `AES-256-GCM` per-room key + fresh 96-bit random IV per photo, thumbnail, and chat message)

---

## Deploying on Render (`https://render.com/`)

### Option A: One-Click Render Blueprint (`render.yaml`)

1. Push this repository to GitHub.
2. Open [https://dashboard.render.com/](https://dashboard.render.com/) and select **New → Blueprint**.
3. Choose your GitHub repository — Render automatically detects `render.yaml` and provisions:
   - **Web Service (`onlyus`)**: Node `22.14.0`, `Build Command: npm install --include=dev && npm run build`, `Start Command: npm start`, `Health Check Path: /api/health`
   - **PostgreSQL (`onlyus-db`)**: Managed database auto-linked via `DATABASE_URL`
4. Click **Apply**. Database tables, WebSockets (`/ws`), SPA routes (`/`, `/create`, `/join`, `/join/password`, `/join/passkey`), and encrypted storage work automatically on first boot.

### Option B: Manual Render Web Service

1. In Render, click **New → Web Service** and connect your repository.
2. Configure:
   - **Runtime**: `Node`
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
3. *(Recommended for persistent data across deploys)* Attach a Render PostgreSQL database and set `DATABASE_URL` in Environment Variables (along with `NODE_ENV=production` and `RENDER=true`). Without `DATABASE_URL`, OnlyUs falls back automatically to embedded SQLite (`node:sqlite`).

---

## Deploying on Vercel

1. Import the repository at [https://vercel.com/new](https://vercel.com/new).
2. Attach a **PostgreSQL** database (`POSTGRES_URL` or `DATABASE_URL`) and optionally **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`).
3. Deploy — `vercel.json` routes `/api/*` to serverless functions and SPA routes cleanly to `index.html`.

---

## Local Development

```bash
npm install
npm run dev
```

Run tests, typechecks, and production build checks locally:

```bash
npm test
npm run lint
npm run build
npm start
```
