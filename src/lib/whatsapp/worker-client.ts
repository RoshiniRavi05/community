import type { CampaignPoll } from '@/lib/db/types';

export interface WorkerSchedulerTelemetry {
  enabled: boolean;
  targetUrl?: string | null;
  lastTickAt?: string | null;
  lastTickStatus?: number | null;
  lastTickError?: string | null;
}

export interface WorkerStatusPayload {
  configured: boolean;
  status: 'connected' | 'qr_ready' | 'disconnected';
  qrDataUrl?: string | null;
  phoneNumber?: string | null;
  pushName?: string | null;
  lastConnectedAt?: string | null;
  lastError?: string | null;
  scheduler?: WorkerSchedulerTelemetry;
}

export interface WorkerGroupSummary {
  jid: string;
  subject: string;
  size: number;
  isCommunity: boolean;
  isCommunityAnnounce: boolean;
  linkedParent: string | null;
  announceOnly: boolean;
}

function getWorkerConfig(): { baseUrl: string; secret: string } | null {
  const baseUrl = (process.env.WORKER_URL || '').trim().replace(/\/+$/, '');
  const secret = (process.env.WORKER_SECRET || '').trim();
  if (!baseUrl) return null;
  if (!secret && process.env.NODE_ENV === 'production') {
    throw new Error('WORKER_SECRET environment variable must be configured in production.');
  }
  return { baseUrl, secret: secret || 'dev-worker-secret' };
}

export function isWorkerConfigured(): boolean {
  return getWorkerConfig() !== null;
}

async function callWorker<T>(
  endpoint: string,
  options: { method?: 'GET' | 'POST'; body?: Record<string, unknown> } = {}
): Promise<T> {
  const cfg = getWorkerConfig();
  if (!cfg) {
    throw new Error('WORKER_URL is not configured in environment variables.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(`${cfg.baseUrl}${endpoint}`, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-worker-secret': cfg.secret
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
      cache: 'no-store'
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Worker request failed (${res.status})`);
    }
    return data as T;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchWorkerStatus(): Promise<WorkerStatusPayload> {
  if (!isWorkerConfigured()) {
    return { configured: false, status: 'disconnected', qrDataUrl: null };
  }
  try {
    const data = await callWorker<Omit<WorkerStatusPayload, 'configured'>>('/status');
    return { configured: true, ...data };
  } catch (err) {
    return {
      configured: true,
      status: 'disconnected',
      qrDataUrl: null,
      lastError: err instanceof Error ? err.message : 'Unable to reach WhatsApp worker'
    };
  }
}

export async function fetchWorkerGroups(): Promise<WorkerGroupSummary[]> {
  const data = await callWorker<{ success: boolean; groups: WorkerGroupSummary[] }>('/groups');
  return data.groups || [];
}

export async function logoutWorkerSession(): Promise<{ success: boolean; message?: string }> {
  return callWorker('/logout', { method: 'POST' });
}

export async function reconnectWorkerSession(): Promise<{ success: boolean; status: string }> {
  return callWorker('/reconnect', { method: 'POST' });
}

export async function sendCommunityViaWorker(
  groupJid: string,
  message: string,
  mediaUrl?: string,
  mediaType?: 'image' | 'video' | 'document' | 'none',
  options?: { mediaFileName?: string; poll?: CampaignPoll; campaignId?: string }
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  try {
    const data = await callWorker<{ success: boolean; messageId: string }>('/send-community', {
      method: 'POST',
      body: {
        groupJid,
        message,
        mediaUrl,
        mediaType,
        mediaFileName: options?.mediaFileName,
        poll: options?.poll,
        campaignId: options?.campaignId
      }
    });
    return { success: true, messageId: data.messageId };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Worker community dispatch failed'
    };
  }
}

export async function sendDirectViaWorker(
  phone: string,
  message: string,
  mediaUrl?: string,
  mediaType?: 'image' | 'video' | 'document' | 'none',
  options?: { mediaFileName?: string; poll?: CampaignPoll }
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  try {
    const data = await callWorker<{ success: boolean; messageId: string }>('/send-direct', {
      method: 'POST',
      body: {
        phone,
        message,
        mediaUrl,
        mediaType,
        mediaFileName: options?.mediaFileName,
        poll: options?.poll
      }
    });
    return { success: true, messageId: data.messageId };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Worker direct dispatch failed'
    };
  }
}
