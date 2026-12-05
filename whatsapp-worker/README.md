# Dwaragasai WhatsApp Community Worker (Baileys)

24/7 WhatsApp Community Bridge that pairs with your clinic's dedicated WhatsApp SIM via QR code, posts Doctor-approved scheduled broadcasts (text, images, videos, PDFs, and native Polls) directly into your WhatsApp Community, runs the 15-second auto-scheduler ticker, and streams live **join**, **leave**, and **read receipt** events to your Next.js + Supabase dashboard.

---

## Option 1: Deploy Worker on Railway / Render / Docker (Recommended)

1. Point your service root directory to `whatsapp-worker` (uses `whatsapp-worker/Dockerfile`).
2. Attach a **Persistent Volume / Disk** mounted at `/app/auth_info` so WhatsApp multi-device pairing survives container restarts.
3. Set these Worker environment variables:
   - `PORT=4000` *(or let the platform inject `PORT` automatically)*
   - `AUTH_DIR=/app/auth_info`
   - `WORKER_SECRET=<same random secret configured in Vercel>`
   - `CRON_SECRET=<same CRON_SECRET configured in Vercel>`
   - `DASHBOARD_WEBHOOK_URL=https://<your-vercel-domain>/api/whatsapp/bridge-webhook`
   - `SCHEDULER_CRON_URL=https://<your-vercel-domain>/api/scheduler`

---

## Option 2: Deploy Worker on a Linux VPS with PM2

```bash
cd whatsapp-worker
npm ci
cp .env.example .env
# Edit .env with matching WORKER_SECRET, DASHBOARD_WEBHOOK_URL, SCHEDULER_CRON_URL, and CRON_SECRET
npm run build
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

Expose the worker HTTPS endpoint (e.g., via Nginx/Caddy reverse proxy with TLS) as your `WORKER_URL`.

---

## Required Environment Variables in Vercel (Next.js Dashboard)

Add these in **Vercel Project → Settings → Environment Variables**:

| Variable | Purpose |
| :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Your Supabase Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Your Supabase Publishable / Anon Key |
| `SUPABASE_SERVICE_ROLE_KEY` | Your Supabase Secret / Service Role Key |
| `JWT_SECRET` | 32+ byte hex secret for signed session cookies |
| `WORKER_URL` | Public HTTPS URL of the deployed Baileys worker (e.g. `https://wa-worker.up.railway.app`) |
| `WORKER_SECRET` | Exact match of `WORKER_SECRET` on the worker |
| `CRON_SECRET` | Exact match of `CRON_SECRET` on the worker |

---

## Endpoints (all protected by `x-worker-secret` except `/health`)
- `GET /health` — Worker uptime & connection status
- `GET /status` — Connection state (`connected`, `qr_ready`, `disconnected`) + `qrDataUrl` PNG
- `GET /groups` — Lists WhatsApp Communities & Announcement Groups the clinic SIM belongs to
- `POST /send-community` — Sends approved broadcast or Poll to `{ groupJid, message, mediaUrl?, mediaType?, mediaFileName?, poll? }`
- `POST /send-direct` — Sends 1-on-1 message or Poll to `{ phone, message, mediaUrl?, mediaType?, mediaFileName?, poll? }`
- `POST /logout` — Disconnects current SIM and regenerates QR code
