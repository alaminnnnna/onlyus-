# OnlyUs — Only between us.

A calm, mobile-first, end-to-end encrypted **1:1 private photo sharing and messaging web application** built for two consenting partners.

No accounts, no public feeds, no social algorithms—just two paired browsers sharing full-resolution memories, filtered camera snaps, and live private messages inside an encrypted space.

---

## Interface Previews

### Editorial Landing (Warm Paper & Obsidian Dark Mode)

| Warm Paper (Light) | Obsidian Mode (Dark) |
| --- | --- |
| ![OnlyUs Landing Light](./docs/screenshots/01-landing-light.png) | ![OnlyUs Landing Dark](./docs/screenshots/02-landing-dark.png) |

### Dedicated Route Pages (`/` · `/create` · `/join`)

| Dedicated Create Room (`/create`) | Dedicated Join Room (`/join` · `/join/passkey`) |
| --- | --- |
| ![Create Room UI](./docs/screenshots/03-connection-create.png) | ![Join Room UI](./docs/screenshots/07-connection-join.png) |

### Camera Studio, Encrypted 1:1 Chat & Mobile Dock

| Camera Studio with Live Filters & HQ Enhance | Live End-to-End Encrypted 1:1 Chat |
| --- | --- |
| ![Camera Filter Studio](./docs/screenshots/04-camera-filters.png) | ![Encrypted 1:1 Chat](./docs/screenshots/05-private-chat.png) |

| Swipeable Liquid-Glass Touch Dock (Mobile) |
| --- |
| ![Mobile Floating Dock](./docs/screenshots/06-mobile-dock.png) |

---

## Key Features

- **Zero-Friction 3-Step Pairing (Dedicated Routes & UIs)**:
  - **Step 1 — Your Name**: Quick focused name step before entering Create or Join—no accounts, email, or passwords required.
  - **Create Room (`/create`)**: Dedicated host page with one-tap room creation (8-character invite code, scannable QR code, and direct invite URL `/join/XXXX-XXXX`) plus an optional **Passkey** phrase neatly underneath.
  - **Join by Code / QR (`/join` & `/join/:code`)**: Enter an invite code, paste or open a direct invite link, or scan your partner's QR code live via camera (`BarcodeDetector` + `jsQR` + image upload fallback).
  - **Join with Shared Passkey (`/join/passkey`)**: Dedicated route to connect using the optional passkey phrase created by your partner.
  - **One-Tap Approval**: When your partner requests to join, tap **Approve & Enter Room** and both partners enter automatically.
  - **Persistent 1:1 Bond**: Device tokens (`HttpOnly` cookie + IndexedDB fallback) and ECDH P-256 keys stay anchored locally so your room remains connected across visits.
- **In-Browser End-to-End Encryption (Web Crypto API)**:
  - ECDH `P-256` identity keypairs wrap a shared 256-bit `AES-GCM` room key during the mutual 2-step handshake.
  - Every photo, thumbnail, and chat message is encrypted with a fresh 96-bit IV inside the browser before upload or transmission.
- **Camera Studio & Filters**:
  - Live filter selection bar (**Natural**, **Sepia**, **Grayscale**, **Vivid**, **Warm**, **Film**), **Mirror** mode (auto-enabled on front cameras, baking horizontal flips into exported pixels), and **HQ Enhance** resampling.
  - Toggle **Instant Send** so every shutter click immediately encrypts and delivers live to your partner, or batch multiple shots together.
- **Batch Transfers & Gallery**:
  - Bounded concurrent encrypted upload queue with pause, resume, retry, expiration controls (`1h` to `never`, or one-time view), favorites with haptic feedback, individual download, and client-side ZIP download.
- **Real-Time 1:1 Encrypted Chat**:
  - Instant WebSocket delivery between the two paired devices with client-side message encryption and deletion.
- **Room Password Lock**:
  - Optional room password verified server-side (`scrypt`) before entering or unlocking an existing room session.
- **Fluid Mobile Navigation**:
  - Floating liquid-glass tab bar supporting horizontal touch/pointer swipe-scrubbing and spring transitions.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Motion, Lucide Icons, JSZip, jsQR
- **Backend**: Express, WebSockets (`ws`), Zod validation, QRCode
- **Storage & Database**:
  - Local dev: SQLite (`node:sqlite`) + confined local encrypted blob storage (`data/storage`)
  - Production / Vercel: Neon/Supabase PostgreSQL (`POSTGRES_URL` / `DATABASE_URL`) + Vercel Blob (`BLOB_READ_WRITE_TOKEN`) or Postgres `BYTEA` fallback
- **PWA**: Installable Progressive Web App via `vite-plugin-pwa`

---

## Local Development

```bash
npm install
npm run dev
```

The app runs on `http://localhost:3000`. Open a regular window and an incognito/second browser window to test 1:1 pairing, camera styling, batch transfers, room locks, and live chat between two partners.

### Scripts

- `npm run dev` — Start Express + Vite dev server on port 3000
- `npm run build` — Build production client bundle (`dist/`)
- `npm start` — Run production Node server
- `npm run lint` — TypeScript typecheck (`tsc --noEmit`)
- `npm test` — Run unit tests (`node:test` via `tsx`)

---

## One-Click Render Deployment

The repository includes a ready-to-use `render.yaml` Blueprint:

1. Push this repository to GitHub.
2. In the Render Dashboard, click **New → Blueprint** and select this repository.
3. Render automatically creates the **OnlyUs** Node.js web service (`npm install --include=dev && npm run build` / `npm start`) alongside a managed **PostgreSQL** database (`onlyus-db`) with live WebSocket (`/ws`) support.
4. Click **Apply** — database tables initialize automatically on first startup.

## Vercel Deployment

The repository is also configured for deployment on Vercel (`vercel.json` + `/api/[...path].ts`):

1. Connect your repository in Vercel.
2. Add a PostgreSQL database integration and set `POSTGRES_URL` (or `DATABASE_URL`) in Environment Variables.
3. *(Optional)* Add a Vercel Blob store and set `BLOB_READ_WRITE_TOKEN` for dedicated object storage (without it, encrypted frames fall back cleanly to Postgres `BYTEA`).
4. Deploy.

