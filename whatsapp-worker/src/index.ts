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
const WORKER_SECRET = process.env.WORKER_SECRET || 'dev-worker-secret';
const DASHBOARD_WEBHOOK_URL = process.env.DASHBOARD_WEBHOOK_URL || '';
const SCHEDULER_CRON_URL = process.env.SCHEDULER_CRON_URL || '';
const CRON_SECRET = process.env.CRON_SECRET || '';
const AUTH_DIR = path.resolve(process.env.AUTH_DIR || './auth_info');

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const baileysLogger = pino({ level: 'warn' });

type WorkerConnectionStatus = 'connected' | 'qr_ready' | 'disconnected';

interface WorkerState {
  status: WorkerConnectionStatus;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  pushName: string | null;
  lastConnectedAt: string | null;
  lastError: string | null;
  reconnectAttempts: number;
}

const state: WorkerState = {
  status: 'disconnected',
  qrDataUrl: null,
  phoneNumber: null,
  pushName: null,
  lastConnectedAt: null,
  lastError: null,
  reconnectAttempts: 0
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
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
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

function buildMessageContent(
  message: string,
  mediaUrl?: string,
  mediaType?: 'image' | 'video' | 'document' | 'none'
): AnyMessageContent {
  if (mediaUrl && mediaType === 'image') {
    return { image: { url: mediaUrl }, caption: message };
  }
  if (mediaUrl && mediaType === 'video') {
    return { video: { url: mediaUrl }, caption: message };
  }
  if (mediaUrl && mediaType === 'document') {
    return {
      document: { url: mediaUrl },
      caption: message,
      mimetype: 'application/pdf',
      fileName: 'document.pdf'
    };
  }
  return { text: message };
}

async function sendToJid(
  targetJid: string,
  message: string,
  mediaUrl?: string,
  mediaType?: 'image' | 'video' | 'document' | 'none'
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

  const content = buildMessageContent(message, mediaUrl, mediaType);
  const sent = await sock.sendMessage(targetJid, content);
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
app.use(express.json({ limit: '2mb' }));

app.get('/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    status: state.status,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000)
  });
});

app.get('/status', authenticateWorker, (_req: Request, res: Response) => {
  res.json({
    status: state.status,
    qrDataUrl: state.qrDataUrl,
    phoneNumber: state.phoneNumber,
    pushName: state.pushName,
    lastConnectedAt: state.lastConnectedAt,
    lastError: state.lastError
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

app.post('/send-community', authenticateWorker, async (req: Request, res: Response) => {
  try {
    const { groupJid, message, mediaUrl, mediaType } = req.body as {
      groupJid?: string;
      message?: string;
      mediaUrl?: string;
      mediaType?: 'image' | 'video' | 'document' | 'none';
    };

    if (!groupJid || !groupJid.endsWith('@g.us')) {
      res.status(400).json({ error: 'Valid WhatsApp Community / Group JID (@g.us) is required.' });
      return;
    }
    if (!message || !message.trim()) {
      res.status(400).json({ error: 'Message content is required.' });
      return;
    }

    const result = await sendToJid(groupJid, message, mediaUrl, mediaType);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

app.post('/send-direct', authenticateWorker, async (req: Request, res: Response) => {
  try {
    const { phone, message, mediaUrl, mediaType } = req.body as {
      phone?: string;
      message?: string;
      mediaUrl?: string;
      mediaType?: 'image' | 'video' | 'document' | 'none';
    };

    const cleanDigits = (phone || '').replace(/\D/g, '');
    if (!cleanDigits) {
      res.status(400).json({ error: 'Valid recipient phone number is required.' });
      return;
    }
    if (!message || !message.trim()) {
      res.status(400).json({ error: 'Message content is required.' });
      return;
    }

    const result = await sendToJid(`${cleanDigits}@s.whatsapp.net`, message, mediaUrl, mediaType);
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
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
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
    logger.info('Auto-scheduler ticker disabled (SCHEDULER_CRON_URL or CRON_SECRET not set).');
    return;
  }

  logger.info({ intervalSec: 60, target: SCHEDULER_CRON_URL }, 'Starting 60-second auto-scheduler ticker');
  setInterval(async () => {
    try {
      const res = await fetch(SCHEDULER_CRON_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${CRON_SECRET}`,
          'Content-Type': 'application/json'
        }
      });
      if (!res.ok) {
        logger.warn({ status: res.status }, 'Auto-scheduler tick returned non-200');
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'Auto-scheduler tick failed');
    }
  }, 60 * 1000);
}

app.listen(PORT, () => {
  logger.info({ port: PORT }, 'Dwaragasai Baileys WhatsApp Worker listening');
  connectToWhatsApp().catch(err => logger.error({ err }, 'Initial WhatsApp connection failed'));
  startSchedulerTicker();
});
