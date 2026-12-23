import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import cors from 'cors';
import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import pino from 'pino';
import QRCode from 'qrcode';
import { Boom } from '@hapi/boom';
import makeWASocket, {
  AnyMessageContent,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  WASocket
} from '@whiskeysockets/baileys';

dotenv.config();

const PORT = Number(process.env.PORT || 4000);
const RAW_WORKER_SECRET = (process.env.WORKER_SECRET || '').trim();
if (!RAW_WORKER_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('CRITICAL SECURITY ERROR: WORKER_SECRET must be set in production.');
}
const WORKER_SECRET = RAW_WORKER_SECRET || 'dev-worker-secret';
const DASHBOARD_WEBHOOK_URL = (process.env.DASHBOARD_WEBHOOK_URL || '').trim();
const SCHEDULER_CRON_URL = (process.env.SCHEDULER_CRON_URL || '').trim();
const CRON_SECRET = (process.env.CRON_SECRET || '').trim();
const AUTH_DIR = path.resolve(process.env.AUTH_DIR || './auth_info');

function clearAuthDirectory(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    return;
  }
  // Remove contents inside dir rather than dir itself so Docker/Render disk mount points never throw EBUSY
  for (const entry of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const baileysLogger = pino({ level: 'warn' });

type WorkerConnectionStatus = 'connected' | 'qr_ready' | 'disconnected';

interface SchedulerTickerTelemetry {
  enabled: boolean;
  targetUrl: string | null;
  lastTickAt: string | null;
  lastTickStatus: number | null;
  lastTickError: string | null;
}

interface WorkerState {
  status: WorkerConnectionStatus;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  pushName: string | null;
  lastConnectedAt: string | null;
  lastError: string | null;
  reconnectAttempts: number;
  scheduler: SchedulerTickerTelemetry;
}

const state: WorkerState = {
  status: 'disconnected',
  qrDataUrl: null,
  phoneNumber: null,
  pushName: null,
  lastConnectedAt: null,
  lastError: null,
  reconnectAttempts: 0,
  scheduler: {
    enabled: Boolean(SCHEDULER_CRON_URL && CRON_SECRET),
    targetUrl: SCHEDULER_CRON_URL || null,
    lastTickAt: null,
    lastTickStatus: null,
    lastTickError: null
  }
};

let sock: WASocket | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
const startedAt = Date.now();

function safeEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function jidToPhone(jid: string | undefined | null): string {
  if (!jid) return '';
  const base = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  return base ? `+${base}` : '';
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function emitBridgeEvent(payload: Record<string, unknown>): Promise<void> {
  if (!DASHBOARD_WEBHOOK_URL) return;
  try {
    const res = await fetch(DASHBOARD_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-worker-secret': WORKER_SECRET
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, 'Dashboard webhook returned non-200 status');
    }
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Failed to push bridge event to dashboard');
  }
}

async function connectToWhatsApp(): Promise<void> {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  const socket = makeWASocket({
    version,
    auth: authState,
    logger: baileysLogger as any,
    printQRInTerminal: false,
    syncFullHistory: false,
    markOnlineOnConnect: false
  });

  sock = socket;

  socket.ev.on('creds.update', saveCreds);

  socket.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      try {
        state.qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 1 });
        state.status = 'qr_ready';
        state.lastError = null;
        logger.info('New WhatsApp QR generated; waiting for clinic SIM scan.');
        await emitBridgeEvent({
          event: 'WORKER_STATUS',
          workerStatus: 'qr_ready',
          timestamp: new Date().toISOString()
        });
      } catch (err) {
        logger.error({ err }, 'Failed generating QR data URL');
      }
    }

    if (connection === 'open') {
      state.status = 'connected';
      state.qrDataUrl = null;
      state.reconnectAttempts = 0;
      state.lastError = null;
      state.lastConnectedAt = new Date().toISOString();
      state.phoneNumber = jidToPhone(socket.user?.id);
      state.pushName = socket.user?.name || 'Clinic WhatsApp';
      logger.info({ phoneNumber: state.phoneNumber }, 'Baileys WhatsApp session connected');

      await emitBridgeEvent({
        event: 'WORKER_STATUS',
        workerStatus: 'connected',
        phoneNumber: state.phoneNumber,
        pushName: state.pushName,
        timestamp: new Date().toISOString()
      });
    }

    if (connection === 'close') {
      const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      state.status = 'disconnected';
      state.lastError = (lastDisconnect?.error as Error | undefined)?.message || 'Connection closed';

      await emitBridgeEvent({
        event: 'WORKER_STATUS',
        workerStatus: 'disconnected',
        error: state.lastError,
        timestamp: new Date().toISOString()
      });

      if (!shouldReconnect) {
        logger.warn('WhatsApp session logged out; clearing auth directory for fresh QR pairing.');
        clearAuthDirectory(AUTH_DIR);
        state.phoneNumber = null;
        state.pushName = null;
        reconnectTimer = setTimeout(() => {
          connectToWhatsApp().catch(err => logger.error({ err }, 'Reconnect after logout failed'));
        }, 1500);
      } else {
        state.reconnectAttempts += 1;
        const delayMs = Math.min(30000, 2000 * state.reconnectAttempts);
        logger.warn({ statusCode, delayMs }, 'WhatsApp disconnected; scheduling reconnect.');
        reconnectTimer = setTimeout(() => {
          connectToWhatsApp().catch(err => logger.error({ err }, 'Reconnect failed'));
        }, delayMs);
      }
    }
  });

  // Live Community Join & Leave Events
  socket.ev.on('group-participants.update', async (update) => {
    const { id: groupJid, participants, action } = update;
    if (action !== 'add' && action !== 'remove') return;

    const mappedEvent = action === 'add' ? 'joined' : 'left';
    const phones = (participants || [])
      .map((p: string) => jidToPhone(p))
      .filter(Boolean);

    if (phones.length === 0) return;

    logger.info({ groupJid, action: mappedEvent, count: phones.length }, 'Group participant update');
    await emitBridgeEvent({
      event: 'GROUP_PARTICIPANTS',
      groupJid,
      action: mappedEvent,
      participants: phones,
      timestamp: new Date().toISOString()
    });
  });

  // Message delivery & read updates (1:1 or group acks)
  socket.ev.on('messages.update', async (updates) => {
    for (const item of updates) {
      const wamid = item.key?.id;
      const status = item.update?.status;
      if (!wamid || status === undefined || status === null) continue;

      // Baileys status: 3 = DELIVERY_ACK, 4 = READ, 5 = PLAYED
      if (status < 3) continue;
      // Ignore bare group self-acks where no individual participant JID is present
      if (!item.key?.participant && item.key?.remoteJid?.endsWith('@g.us')) continue;
      const normalizedStatus = status >= 4 ? 'read' : 'delivered';
      const participantPhone = jidToPhone(item.key?.participant || item.key?.remoteJid);

      if (!participantPhone) continue;
      await emitBridgeEvent({
        event: 'MESSAGE_RECEIPT',
        whatsappMessageId: wamid,
        participantPhone,
        status: normalizedStatus,
        timestamp: new Date().toISOString()
      });
    }
  });

  // Group participant-level read receipts
  socket.ev.on('message-receipt.update', async (updates) => {
    for (const item of updates) {
      const wamid = item.key?.id;
      const receipt = item.receipt;
      const participantPhone = jidToPhone(receipt?.userJid);
      if (!wamid || !participantPhone) continue;

      const isRead = Boolean(receipt?.readTimestamp || receipt?.playedTimestamp);
      await emitBridgeEvent({
        event: 'MESSAGE_RECEIPT',
        whatsappMessageId: wamid,
        participantPhone,
        status: isRead ? 'read' : 'delivered',
        timestamp: new Date().toISOString()
      });
    }
  });
}

interface PollPayload {
  question: string;
  options: string[];
  selectableCount?: number;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.local') || lower === '0.0.0.0') return true;
  if (lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4Match) return false;
  const [, a, b] = ipv4Match.map(Number);
  return (
    a === 127 ||
    a === 10 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function resolveMediaSource(mediaUrl: string): {
  source: Buffer | { url: string };
  mimeType?: string;
} {
  if (mediaUrl.startsWith('data:')) {
    const match = mediaUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif)|video\/mp4|application\/pdf);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      throw new Error('Rejected unsupported or malformed data URI media attachment.');
    }
    return {
      mimeType: match[1],
      source: Buffer.from(match[2], 'base64')
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(mediaUrl);
  } catch {
    throw new Error('Invalid media URL: local file paths are not allowed.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Disallowed media URL protocol: ${parsed.protocol}`);
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error(`Blocked media URL pointing to private/internal host: ${parsed.hostname}`);
  }

  return { source: { url: parsed.toString() } };
}

function buildMessageContent(
  message: string,
  mediaUrl?: string,
  mediaType?: 'image' | 'video' | 'document' | 'none',
  mediaFileName?: string
): AnyMessageContent {
  if (mediaUrl && mediaType === 'image') {
    const { source } = resolveMediaSource(mediaUrl);
    return { image: source, caption: message || undefined };
  }
  if (mediaUrl && mediaType === 'video') {
    const { source } = resolveMediaSource(mediaUrl);
    return { video: source, caption: message || undefined };
  }
  if (mediaUrl && mediaType === 'document') {
    const { source, mimeType } = resolveMediaSource(mediaUrl);
    return {
      document: source,
      caption: message || undefined,
      mimetype: mimeType || 'application/pdf',
      fileName: mediaFileName || 'document.pdf'
    };
  }
  return { text: message };
}

async function sendToJid(
  targetJid: string,
  message: string,
  mediaUrl?: string,
  mediaType?: 'image' | 'video' | 'document' | 'none',
  options?: { mediaFileName?: string; poll?: PollPayload }
) {
  if (!sock || state.status !== 'connected') {
    throw new Error('WhatsApp worker is not connected. Scan the QR code first.');
  }

  // Brief human-like typing pause to stay compliant with anti-spam heuristics
  try {
    await sock.sendPresenceUpdate('composing', targetJid);
    await sleep(750);
    await sock.sendPresenceUpdate('paused', targetJid);
  } catch {
    // Non-fatal if presence update fails
  }

  let sent;
  const poll = options?.poll;
  if (poll && poll.question?.trim() && Array.isArray(poll.options) && poll.options.filter(Boolean).length >= 2) {
    const cleanOptions = poll.options.map((o) => o.trim()).filter(Boolean).slice(0, 12);
    // Optional intro message before poll bubble if provided and different from poll question
    if (message && message.trim() && message.trim() !== poll.question.trim()) {
      const introContent = buildMessageContent(message.trim(), mediaUrl, mediaType, options?.mediaFileName);
      await sock.sendMessage(targetJid, introContent);
    } else if (mediaUrl && mediaType && mediaType !== 'none') {
      const mediaContent = buildMessageContent('', mediaUrl, mediaType, options?.mediaFileName);
      await sock.sendMessage(targetJid, mediaContent);
    }

    let isAnnouncementGroup = false;
    if (targetJid.endsWith('@g.us')) {
      const meta = await sock.groupMetadata(targetJid).catch(() => null);
      isAnnouncementGroup = Boolean(meta?.isCommunityAnnounce);
    }

    const selectableCount =
      typeof poll.selectableCount === 'number'
        ? Math.min(Math.max(0, poll.selectableCount), cleanOptions.length)
        : 1;

    sent = await sock.sendMessage(targetJid, {
      poll: {
        name: poll.question.trim(),
        values: cleanOptions,
        selectableCount,
        toAnnouncementGroup: isAnnouncementGroup
      }
    });
  } else {
    const content = buildMessageContent(message, mediaUrl, mediaType, options?.mediaFileName);
    sent = await sock.sendMessage(targetJid, content);
  }

  return {
    success: true,
    messageId: sent?.key?.id || `baileys_${Date.now()}`,
    targetJid,
    timestamp: new Date().toISOString()
  };
}

function authenticateWorker(req: Request, res: Response, next: NextFunction): void {
  const headerSecret = req.header('x-worker-secret') || '';
  const bearer = req.header('authorization')?.replace(/^Bearer\s+/i, '') || '';
  const token = headerSecret || bearer;

  if (!token || !safeEqual(token, WORKER_SECRET)) {
    res.status(401).json({ error: 'Unauthorized: Invalid WORKER_SECRET' });
    return;
  }
  next();
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));

app.get('/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    status: state.status,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    scheduler: state.scheduler
  });
});

app.get('/status', authenticateWorker, (_req: Request, res: Response) => {
  res.json({
    status: state.status,
    qrDataUrl: state.qrDataUrl,
    phoneNumber: state.phoneNumber,
    pushName: state.pushName,
    lastConnectedAt: state.lastConnectedAt,
    lastError: state.lastError,
    scheduler: state.scheduler
  });
});

app.get('/groups', authenticateWorker, async (_req: Request, res: Response) => {
  try {
    if (!sock || state.status !== 'connected') {
      res.status(400).json({ error: 'WhatsApp worker is not connected yet.' });
      return;
    }

    const groupsMap = await sock.groupFetchAllParticipating();
    const groups = Object.values(groupsMap).map((g) => ({
      jid: g.id,
      subject: g.subject,
      size: g.size || g.participants?.length || 0,
      isCommunity: Boolean(g.isCommunity),
      isCommunityAnnounce: Boolean(g.isCommunityAnnounce),
      linkedParent: g.linkedParent || null,
      announceOnly: Boolean(g.announce)
    }));

    groups.sort((a, b) => Number(b.isCommunityAnnounce || b.isCommunity) - Number(a.isCommunityAnnounce || a.isCommunity));
    res.json({ success: true, groups });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

const recentCampaignDispatches = new Map<string, { messageId: string; sentAt: number }>();
const CAMPAIGN_DEDUP_TTL_MS = 2 * 60 * 1000; // 2 minutes

app.post('/send-community', authenticateWorker, async (req: Request, res: Response) => {
  try {
    const { groupJid, message = '', mediaUrl, mediaType, mediaFileName, poll, campaignId } = req.body as {
      groupJid?: string;
      message?: string;
      mediaUrl?: string;
      mediaType?: 'image' | 'video' | 'document' | 'none';
      mediaFileName?: string;
      poll?: PollPayload;
      campaignId?: string;
    };

    if (!groupJid || !groupJid.endsWith('@g.us')) {
      res.status(400).json({ error: 'Valid WhatsApp Community / Group JID (@g.us) is required.' });
      return;
    }
    const hasPoll = Boolean(poll?.question?.trim() && (poll?.options?.filter(Boolean).length ?? 0) >= 2);
    const hasMedia = Boolean(mediaUrl && mediaType && mediaType !== 'none');
    if (!message.trim() && !hasPoll && !hasMedia) {
      res.status(400).json({ error: 'Message text, media attachment, or poll with 2+ options is required.' });
      return;
    }

    const now = Date.now();
    for (const [key, val] of recentCampaignDispatches.entries()) {
      if (now - val.sentAt > CAMPAIGN_DEDUP_TTL_MS) recentCampaignDispatches.delete(key);
    }
    if (campaignId) {
      const existing = recentCampaignDispatches.get(campaignId);
      if (existing && now - existing.sentAt <= CAMPAIGN_DEDUP_TTL_MS) {
        logger.warn({ campaignId, messageId: existing.messageId }, 'Blocked duplicate community send within idempotency window');
        res.json({ success: true, messageId: existing.messageId, targetJid: groupJid, deduplicated: true });
        return;
      }
      // Reserve key before async send to stop overlapping in-flight requests
      recentCampaignDispatches.set(campaignId, { messageId: `pending_${campaignId}`, sentAt: now });
    }

    try {
      const result = await sendToJid(groupJid, message, mediaUrl, mediaType, { mediaFileName, poll });
      if (campaignId && result.messageId) {
        recentCampaignDispatches.set(campaignId, { messageId: result.messageId, sentAt: Date.now() });
      }
      res.json(result);
    } catch (sendErr) {
      if (campaignId) recentCampaignDispatches.delete(campaignId);
      throw sendErr;
    }
  } catch (err) {
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

app.post('/send-direct', authenticateWorker, async (req: Request, res: Response) => {
  try {
    const { phone, message = '', mediaUrl, mediaType, mediaFileName, poll } = req.body as {
      phone?: string;
      message?: string;
      mediaUrl?: string;
      mediaType?: 'image' | 'video' | 'document' | 'none';
      mediaFileName?: string;
      poll?: PollPayload;
    };

    const cleanDigits = (phone || '').replace(/\D/g, '');
    if (!cleanDigits) {
      res.status(400).json({ error: 'Valid recipient phone number is required.' });
      return;
    }
    const hasPoll = Boolean(poll?.question?.trim() && (poll?.options?.filter(Boolean).length ?? 0) >= 2);
    const hasMedia = Boolean(mediaUrl && mediaType && mediaType !== 'none');
    if (!message.trim() && !hasPoll && !hasMedia) {
      res.status(400).json({ error: 'Message text, media attachment, or poll with 2+ options is required.' });
      return;
    }

    const result = await sendToJid(`${cleanDigits}@s.whatsapp.net`, message, mediaUrl, mediaType, { mediaFileName, poll });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

app.post('/logout', authenticateWorker, async (_req: Request, res: Response) => {
  try {
    if (sock) {
      await sock.logout().catch(() => {});
    }
    clearAuthDirectory(AUTH_DIR);
    state.status = 'disconnected';
    state.phoneNumber = null;
    state.pushName = null;
    state.qrDataUrl = null;
    setTimeout(() => {
      connectToWhatsApp().catch(err => logger.error({ err }, 'Restart after manual logout failed'));
    }, 1000);
    res.json({ success: true, message: 'Logged out; generating fresh QR code.' });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/reconnect', authenticateWorker, async (_req: Request, res: Response) => {
  try {
    await connectToWhatsApp();
    res.json({ success: true, status: state.status });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

function startSchedulerTicker() {
  if (!SCHEDULER_CRON_URL || !CRON_SECRET) {
    state.scheduler.enabled = false;
    state.scheduler.lastTickError = 'SCHEDULER_CRON_URL or CRON_SECRET not set';
    logger.warn('Auto-scheduler ticker disabled (SCHEDULER_CRON_URL or CRON_SECRET not set).');
    return;
  }

  const runTick = async () => {
    state.scheduler.lastTickAt = new Date().toISOString();
    try {
      const res = await fetch(SCHEDULER_CRON_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${CRON_SECRET}`,
          'Content-Type': 'application/json'
        }
      });
      state.scheduler.lastTickStatus = res.status;
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        state.scheduler.lastTickError = `HTTP ${res.status}${bodyText ? `: ${bodyText.slice(0, 120)}` : ''}`;
        logger.warn({ status: res.status }, 'Auto-scheduler tick returned non-200');
      } else {
        state.scheduler.lastTickError = null;
        const data = (await res.json()) as { processedCampaigns?: number; details?: string[] };
        if (data.processedCampaigns && data.processedCampaigns > 0) {
          logger.info({ processed: data.processedCampaigns, details: data.details }, 'Auto-scheduler dispatched due campaign(s)');
        }
      }
    } catch (err) {
      state.scheduler.lastTickStatus = null;
      state.scheduler.lastTickError = (err as Error).message;
      logger.warn({ err: (err as Error).message }, 'Auto-scheduler tick failed');
    }
  };

  logger.info({ intervalSec: 15, target: SCHEDULER_CRON_URL }, 'Starting 15-second auto-scheduler ticker');
  setTimeout(runTick, 3000);
  setInterval(runTick, 15 * 1000);
}

app.listen(PORT, () => {
  logger.info({ port: PORT }, 'Dwaragasai Baileys WhatsApp Worker listening');
  connectToWhatsApp().catch(err => logger.error({ err }, 'Initial WhatsApp connection failed'));
  startSchedulerTicker();
});
