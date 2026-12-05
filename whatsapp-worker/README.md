# Dwaragasai WhatsApp Community Worker (Baileys)

24/7 WhatsApp Community Bridge that pairs with your clinic's dedicated WhatsApp SIM via QR code, posts Doctor-approved scheduled broadcasts directly into your WhatsApp Community, and streams live **join**, **leave**, and **read receipt** events to your Next.js + Supabase dashboard.

## Setup (Local or VPS)

```bash
cd whatsapp-worker
npm install
cp .env.example .env
# Edit .env with matching WORKER_SECRET, DASHBOARD_WEBHOOK_URL, and CRON_SECRET
npm run build
npm start
```

### Production on VPS with PM2

```bash
npm install -g pm2
npm run build
pm2 start dist/index.js --name dwaragasai-wa-worker
pm2 save
pm2 startup
```

## Endpoints (all protected by `x-worker-secret` except `/health`)
- `GET /health` — Worker uptime & connection status
- `GET /status` — Connection state (`connected`, `qr_ready`, `disconnected`) + `qrDataUrl` PNG
- `GET /groups` — Lists WhatsApp Communities & Announcement Groups the clinic SIM belongs to
- `POST /send-community` — Sends approved broadcast to `{ groupJid, message, mediaUrl?, mediaType? }`
- `POST /send-direct` — Sends 1-on-1 message to `{ phone, message, mediaUrl?, mediaType? }`
- `POST /logout` — Disconnects current SIM and regenerates QR code
