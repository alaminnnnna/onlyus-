# OnlyUs — Setup & Deployment Guide

## Architecture Overview

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, PWA (`vite-plugin-pwa`)
- **Backend**: Node.js + Express (`server.ts` locally / `api/index.ts` on Vercel Serverless)
- **Database**:
  - **Local**: Embedded SQLite (`node:sqlite` / `data/onlyus.db`) with foreign keys and WAL mode — zero setup required
  - **Vercel**: Serverless PostgreSQL via `@neondatabase/serverless` (`POSTGRES_URL` or `DATABASE_URL`) — tables auto-create on first request
- **Private Storage**:
  - **Local**: Encrypted binary blobs stored under `data/storage/<roomId>/<transferId>/<photoId>.enc`
  - **Vercel**: Encrypted binary blobs stored via `@vercel/blob` (`BLOB_READ_WRITE_TOKEN`), with automatic PostgreSQL `BYTEA` fallback if Blob is not attached, and transparent chunked uploads for photos larger than 3 MB
- **Realtime**: WebSockets (`ws`) locally, with seamless adaptive polling fallback on Vercel Serverless
- **End-to-End Encryption**: Web Crypto API (`ECDH P-256` identity keys + `AES-256-GCM` per-room key + fresh 96-bit random IV per photo and thumbnail)

## One-Click Vercel Deployment

1. Click the **Deploy with Vercel** button in `README.md` (or import the repository at `https://vercel.com/new`).
2. Attach a **Neon Postgres** integration (sets `POSTGRES_URL`) and **Vercel Blob** store (sets `BLOB_READ_WRITE_TOKEN`) during setup — Vercel's 1-click flow links both automatically.
3. Click **Deploy**. Database tables initialize automatically on the first API request with no manual SQL migrations needed.

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the full-stack server on port `3000`:
   ```bash
   npm run dev
   ```
3. Run unit tests & type checks:
   ```bash
   npm test
   npm run lint
   ```

## Self-Hosted Node Production Build

1. Build the client bundle:
   ```bash
   npm run build
   ```
2. Start the production server:
   ```bash
   npm start
   ```
3. Put HTTPS in front of port `3000` (required for Web Crypto on non-localhost origins, browser camera access, PWA installation, and `Secure; SameSite=None; Partitioned` cookies).
4. Persist `./data/` on a mounted volume so `onlyus.db` and encrypted photo blobs survive restarts.
