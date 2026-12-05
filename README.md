<div align="center">

# OnlyUs.

### **Only between us — Private 1:1 End-to-End Encrypted Photo Studio & Live Chat**

[![React 19](https://img.shields.io/badge/React-19-161413?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-161413?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Web Crypto E2EE](https://img.shields.io/badge/Crypto-ECDH%20P--256%20%2B%20AES--256--GCM-B83B52?style=for-the-badge&logo=lock&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API)
[![WebSockets](https://img.shields.io/badge/Realtime-WS%20%2B%20Pong%20Watchdog-161413?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API)
[![PWA Ready](https://img.shields.io/badge/PWA-Installable-161413?style=for-the-badge)](#)

A calm, zero-account, **zero-knowledge end-to-end encrypted space built strictly for two people**.  
Full-resolution photo transfers, iOS-inspired Live Photo camera studio, instant 1:1 messaging with live **Seen** read receipts, and swipeable liquid-glass mobile navigation—with zero feeds, zero algorithms, and zero plaintext ever touching the server.

</div>

---

## Visual Tour

### Editorial Landing & Dedicated Pairing Flows

| Warm Paper (Light) | Obsidian Mode (Dark) |
| :---: | :---: |
| ![OnlyUs Landing Light](./docs/screenshots/01-landing-light.png) | ![OnlyUs Landing Dark](./docs/screenshots/02-landing-dark.png) |

| Dedicated Create Room (`/create`) | Dedicated Join Room (`/join` · `/join/passkey`) |
| :---: | :---: |
| ![Create Room UI](./docs/screenshots/03-connection-create.png) | ![Join Room UI](./docs/screenshots/07-connection-join.png) |

### iOS Camera Studio, Live Encrypted Chat & Liquid Glass Mobile Dock

| Camera Studio · Photographic Filters & Live Photo | Live Encrypted 1:1 Chat · Seen Receipts |
| :---: | :---: |
| ![Camera Filter Studio](./docs/screenshots/04-camera-filters.png) | ![Encrypted 1:1 Chat](./docs/screenshots/05-private-chat.png) |

| Swipeable Liquid-Glass Touch Dock (Mobile) |
| :---: |
| ![Mobile Floating Dock](./docs/screenshots/06-mobile-dock.png) |

---

## Zero-Knowledge Cryptographic Architecture

The server never receives your private key, room key, plaintext captions, plaintext messages, or unencrypted photo bytes. Every key exchange and cipher happens inside your browser via the **Web Crypto API**.

```text
  Partner A Browser (Creator)                            OnlyUs Relay & Encrypted Store                            Partner B Browser (Partner)
  ───────────────────────────                            ──────────────────────────────                            ───────────────────────────
  1. Generate ECDH P-256 identity keypair                ──▶ Stores ONLY Public JWK ◀──                              1. Generate ECDH P-256 identity keypair
     Private key stays in IndexedDB (never exported)                                                                    Private key stays in IndexedDB

  2. Create room -> 8-char invite code / QR / link       ──▶ Room pending (8-char code + optional scrypt passkey)
                                                                                                                     2. Join via code, QR, or passkey phrase
  3. Approve & Enter Room:
     • Generate fresh 256-bit AES-GCM Room Key
     • Wrap Room Key for Self  (ECDH Self_Priv × Self_Pub)
     • Wrap Room Key for Partner (ECDH Self_Priv × Partner_Pub)
                                                         ──▶ Relays wrapped key blobs + encrypted frames ──▶         3. Unwrap 256-bit Room Key locally
                                                                                                                        (ECDH Partner_Priv × Creator_Pub)

  4. Photos, Thumbnails, Live Motion & Chat Messages     ═══════════════════ AES-256-GCM + Fresh 96-bit IV ═══════════════════▶ Decrypted client-side ONLY
```

### Security Highlights
- **Per-message & per-photo unique 96-bit IVs** using `crypto.getRandomValues`.
- **Single binary encrypted photo envelope (`OUSP` v1 frame)** bundling encrypted thumbnail + encrypted full-res or Live Photo container in one atomic stream.
- **Zero-account authentication**: Device-bound cryptographic identity tokens stored in `HttpOnly; SameSite=Lax` cookies with IndexedDB bearer fallback (for sandboxed iframes).
- **Optional `scrypt` Room Lock & Passkey**: Lock active rooms behind a verifiable passphrase checked server-side, or let your partner join using a secret passkey phrase.

---

## Core Experience Pillars

### 1. Real-Time Chat, Live Seen Receipts & Instant Notifications
- **Optimistic Zero-Latency Sending**: Outgoing encrypted bubbles appear immediately in `"Sending..."` state and reconcile seamlessly with the canonical server record—unlocking rapid back-to-back texting.
- **Parallel Web Crypto Decryption**: Message history decrypts concurrently via `Promise.all` rather than sequentially, eliminating thread loading lag.
- **Live Read Receipts (`Sent` · `Delivered` · `Seen`)**:
  - `Sent`: Encrypted message persisted while partner is away.
  - `Delivered`: Partner device has an active live WebSocket connection.
  - `Seen`: Partner opened `/chat` cleanly in a visible tab—synced live via `POST /api/messages/seen` + WebSocket `message:seen` broadcast without refreshing.
- **Active Pong Watchdog & Background Diff Engine**:
  - Client sends 15s WebSocket heartbeats with a 28s `lastPongAt` timeout detector; server runs 20s native WebSocket `ping()` sweeps to terminate half-open mobile sockets immediately.
  - Every `online`, `focus`, `visibilitychange`, WS reconnect, and 4.5s visible safety sweep reconciles missed partner messages/transfers, increments unread badges, fires actionable **Reply / View** in-app toasts, and triggers native browser notifications.

### 2. iOS 18/26 Liquid Glass Camera Studio & Live Photos
- **Native-Style Viewfinder**: Pure black `#000` canvas, aspect-ratio switching (`1:1`, `4:3`, `16:9`), composition grid, self-timer (`Off`, `3s`, `10s`), front/rear camera flip with proper pixel-baked mirroring, and HQ sharpen resampling.
- **Live Photo Motion Container (`OUSL`)**: Captures micro-motion bursts right around the shutter release, embeds them alongside the high-res still inside the encrypted payload, and plays them back with a press-and-hold **LIVE** badge in the viewer.
- **Swipeable Tone & Color Filter Pad**: Horizontal swipe presets (**Standard**, **Rose Gold**, **Amber**, **Vibrant**, **Cool Mist**) plus 2D **Tone × Color** interactive XY pad and precision **Palette** intensity slider rendered via WebGL/2D canvas shaders directly into captured pixels.
- **Instant Send Queue vs. Batch Mode**: Shoot continuously while concurrent background workers encrypt and stream each frame straight to your partner—or queue shots into the multi-photo composer.

### 3. Encrypted Photo Transfers & Lightbox Viewer
- **Bounded Concurrent Queue (`concurrency = 3`)**: Upload up to 200 photos (25 MB each — JPG, PNG, WEBP, HEIC) with Pause, Resume, Retry, and Cancel controls.
- **Ephemeral & Access Controls**: Set batch expiration (`1h`, `24h`, `3d`, `7d`, `30d`, `never`), **One-Time View** auto-destruction, or **View-Only** mode (disable downloads & client-side ZIP bundling).
- **Gallery Organization**: Filter by **All**, **Favorites** (haptic-synced live between both partners), **Received**, **Sent**, or batch transfer ID, search captions/filenames, bulk-delete, and bundle multi-photo client-side `.zip` archives via JSZip.

### 4. URL-First SPA Navigation & Browser History Integrity
Every view, pairing step, gallery filter, and lightbox preview maps 1:1 to a shareable URL and respects native browser Back/Forward + page refresh:

| Route | View / Workflow | Refresh & Back Behavior |
| :--- | :--- | :--- |
| `/` | Landing Overview (unpaired) / Home Dashboard (paired) | Preserved cleanly; auth guards wait for session hydration |
| `/create` · `/create?step=connect` | Host 3-step room setup | Back steps cleanly from Step 2 → Step 1 → Overview; refresh restores step + draft name |
| `/join` · `/join/:code` · `/join/passkey` | Join via code/QR, deep invite link, or secret passkey | Preserves invite code & step across reloads |
| `/photos` · `/photos?transfer=:id` · `?photo=:id` | Gallery grid, batch filter & Lightbox Viewer | Refresh reopens filtered batch or exact lightbox photo; Back closes modal first |
| `/chat` | Full-page E2EE chat thread | Unlocks room if locked; auto-clears unread count & emits live `Seen` receipts |
| `/notifications` | Incoming & sent photo batch inbox | Live transfer progress, unviewed counters & batch deletion |
| `/camera` · `/send` | Fullscreen Camera Studio & Batch Transfer Composer | Back returns to previous tab; finishing upload replaces `/send` cleanly |
| `/settings` | Theme switcher, room lock, notifications & unpair | Instant theme switching; unpair resets keys & history cleanly |

### 5. Curated Monochrome & Liquid Glass Theme Engine
Switch live in Settings across **Light**, **Dark (Obsidian)**, **Warm Cream**, **Midnight Glass**, and **Liquid Glass**—each updating semantic CSS tokens, bubble contrast, hairline dividers, floating tab bar translucency, and browser `theme-color` meta tags instantly.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Motion (`motion/react`), Lucide Icons |
| **Client Media & Crypto** | Web Crypto API (ECDH P-256 + AES-GCM-256), `Canvas` / Live Photo `OUSL` framing, `jsQR` + `BarcodeDetector`, `JSZip` |
| **Backend & Realtime** | Node.js 22+, Express 4, `ws` WebSockets (with native `ping`/`pong`), `zod`, `qrcode`, `tsx`, `esbuild` |
| **Persistence** | Local dev: `node:sqlite` + local blob store (`data/storage`) · Production: PostgreSQL (`pg` / Neon) + Vercel Blob / Postgres `BYTEA` fallback |
| **PWA** | `vite-plugin-pwa` (Workbox offline shell + installable home-screen manifest) |

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js `>= 22.12.0`** (uses built-in `node:sqlite` for zero-config local database storage)
- **npm**

### Run Locally in 30 Seconds

```bash
# 1. Install dependencies
npm install

# 2. Start unified Express + Vite dev server (Port 3000)
npm run dev
```

Open **`http://localhost:3000`** in a regular window (Partner A) and a Private/Incognito window or second browser (Partner B) to test live 1:1 pairing, camera filters, batch encrypted uploads, live **Seen** receipts, and instant notifications.

### Environment Variables (Optional locally, required in cloud Postgres)

Create `.env` from `.env.example` if deploying to cloud infrastructure:

```env
PORT=3000
POSTGRES_URL=postgres://...        # or DATABASE_URL for hosted Postgres
BLOB_READ_WRITE_TOKEN=...          # optional Vercel Blob token (falls back to Postgres BYTEA)
```

---

## Scripts & Quality Verification

```bash
npm run dev      # Start unified Express + Vite middleware dev server on port 3000
npm run build    # Production build: Vite client + esbuild bundled server (dist/server.mjs)
npm start        # Run production Node server
npm run lint     # Strict TypeScript verification (tsc --noEmit)
npm test         # Run complete unit test suite via tsx --test
```

### Included Automated Test Suites
- `server/security.test.ts` — Auth tokens, scrypt hashing, room access checks, rate limits & path confinement
- `src/lib/validation.test.ts` — File sanitization, MIME/byte limits, pairing code normalization & URL route parsing
- `src/lib/routing.test.ts` — Paired tab/workflow/viewer URL round-trips & unpaired step preservation
- `src/lib/uploadQueue.test.ts` — Concurrent batch queue, pause/resume/retry & cancellation state transitions
- `src/lib/liveCameraQueue.test.ts` — Instant live camera auto-batch grouping & flush behavior
- `src/lib/theme.test.ts` — Theme resolution & legacy storage migration
- `src/lib/cameraSettings.test.ts` — Camera preferences persistence & defaults

---

## REST & WebSocket API Reference

| Endpoint / Channel | Method | Purpose |
| :--- | :---: | :--- |
| `/api/auth/quick-start` | `POST` | Generate device identity session + bind public JWK |
| `/api/auth/session` · `/api/me` | `GET` | Hydrate current user, room status, partner presence & unread state |
| `/api/pairing/create` | `POST` | Create room, 8-char invite code, QR payload & optional passkey hash |
| `/api/pairing/join` · `/join-passkey` | `POST` | Request entry via invite code or secret passkey |
| `/api/pairing/approve` | `POST` | Complete 2-step ECDH key wrapping (`wrappedRoomKeyForSelf/Partner`) |
| `/api/pairing/unpair` | `POST` | Dissolve 1:1 bond and revoke room access |
| `/api/transfers` · `/:id/complete` | `POST / GET / DELETE` | Create, finalize, inspect, and delete encrypted photo batches |
| `/api/transfers/:id/photos` | `POST` | Upload encrypted `OUSP` frame (thumbnail + full-res/live payload) |
| `/api/photos` · `/:id/blob` · `/:id/viewed` | `GET / POST / PATCH / DELETE` | Paginated encrypted gallery, binary fetch, favorite toggle & one-time wipe |
| `/api/messages` · `/api/messages/seen` | `GET / POST / DELETE` | Encrypted chat CRUD + bulk partner read-receipt updates |
| `/ws` | `WebSocket` | Real-time room events (`message:created`, `message:seen`, `partner:typing`, `partner:presence`, `photo:created`, `transfer:completed`, `pairing:*`) |

---

## Deployment

### Render (One-Click Blueprint)
The included `render.yaml` provisions the Node.js web service (`dist/server.mjs`) with full WebSocket (`/ws`) support alongside a managed PostgreSQL database (`onlyus-db`):
1. Push this repository to GitHub.
2. In Render Dashboard, select **New → Blueprint** and connect the repository.
3. Click **Apply** — schemas and indexes initialize automatically on startup.

### Vercel
Configured via `vercel.json` and `/api/[...path].ts`:
1. Connect the repository in Vercel.
2. Attach a PostgreSQL integration (`POSTGRES_URL` / `DATABASE_URL`) and optionally `BLOB_READ_WRITE_TOKEN`.
3. Deploy cleanly — SPA rewrites serve `index.html` while `/api/*` routes through the serverless adapter.

---

## Project Structure

```text
├── server.ts                  # Express entrypoint + SPA fallback + HTTP/WS upgrade server
├── server/
│   ├── store.ts               # Dual SQLite (local) & PostgreSQL (prod) schema + storage engine
│   ├── routes.ts              # Authenticated REST endpoints + read-receipts + blob streaming
│   └── realtime.ts            # Room-scoped WebSocket hub + 20s ping/pong zombie reaper
├── src/
│   ├── App.tsx                # URL-synced router, E2EE key unwrapping, WS dispatcher & notifications
│   ├── components/
│   │   ├── LandingPage.tsx    # Editorial overview page
│   │   ├── PairingView.tsx    # Stepped /create & /join (+ QR scanner & passkey)
│   │   ├── CameraCaptureView.tsx  # iOS 18/26 Liquid Glass camera, filter shaders & Live Photos
│   │   ├── ChatView.tsx       # Encrypted 1:1 thread with optimistic send & live Seen status
│   │   ├── PhotoGalleryView.tsx / PhotoViewerModal.tsx  # Decrypted gallery + Live Photo lightbox
│   │   ├── SendPhotosView.tsx # Concurrent encrypted multi-photo batch composer
│   │   ├── InboxView.tsx      # Transfer history, unviewed badges & retention status
│   │   └── SettingsView.tsx   # Themes, camera defaults, room lock & unpair
│   └── lib/
│       ├── routing.ts         # Deterministic paired & unpaired URL parser/builder
│       ├── crypto.ts          # ECDH P-256 + AES-256-GCM + OUSP frame packing
│       ├── livePhoto.ts       # OUSL still + motion-burst container encoder/decoder
│       ├── realtime.ts        # Reconnecting WS client + 15s heartbeat + pong timeout watchdog
│       └── uploadQueue.ts     # Pause/resume/retry bounded concurrent upload controller
└── api/[...path].ts           # Vercel serverless API entrypoint
```

---

<div align="center">

**Built for two.** Zero noise. Zero plaintext.

</div>
