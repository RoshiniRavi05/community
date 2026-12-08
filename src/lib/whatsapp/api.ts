import { CampaignPoll, WhatsAppConfig } from '../db/types';
import {
  isWorkerConfigured,
  sendCommunityViaWorker,
  sendDirectViaWorker
} from './worker-client';

export interface WhatsAppSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
  via?: 'baileys_worker' | 'cloud_api' | 'simulation';
  rawResponse?: Record<string, unknown>;
}

/**
 * Posts a Doctor-approved broadcast directly into a WhatsApp Community / Group via Baileys Worker.
 */
export async function sendCommunityBroadcast(
  groupJid: string,
  messageText: string,
  mediaUrl?: string,
  mediaType?: 'image' | 'video' | 'document' | 'none',
  options?: { mediaFileName?: string; poll?: CampaignPoll; campaignId?: string }
): Promise<WhatsAppSendResult> {
  if (isWorkerConfigured()) {
    const res = await sendCommunityViaWorker(groupJid, messageText, mediaUrl, mediaType, options);
    return {
      ...res,
      via: 'baileys_worker'
    };
  }

  const mockMsgId = `wamid.COMM.${Date.now().toString(36).toUpperCase()}`;
  return {
    success: true,
    messageId: mockMsgId,
    via: 'simulation',
    rawResponse: {
      mode: 'community_group_simulation',
      groupJid,
      messageId: mockMsgId
    }
  };
}

export async function sendWhatsAppMessage(
  recipientPhone: string,
  messageText: string,
  mediaUrl?: string,
  mediaType?: 'image' | 'video' | 'document' | 'none',
  config?: WhatsAppConfig,
  options?: { mediaFileName?: string; poll?: CampaignPoll }
): Promise<WhatsAppSendResult> {
  const cleanPhone = recipientPhone.replace(/\D/g, '');

  // 1. Prefer live Baileys Worker when configured and not explicitly locked to Cloud API
  if (isWorkerConfigured() && config?.integrationMode !== 'cloud_api') {
    const workerRes = await sendDirectViaWorker(cleanPhone, messageText, mediaUrl, mediaType, options);
    return {
      ...workerRes,
      via: 'baileys_worker'
    };
  }

  // 2. Real Official WhatsApp Cloud API credentials
  if (
    config?.phoneNumberId &&
    config?.apiAccessToken &&
    !config.apiAccessToken.includes('mock_token')
  ) {
    try {
      const url = `https://graph.facebook.com/v20.0/${config.phoneNumberId}/messages`;

      const payload: Record<string, unknown> = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone
      };

      if (mediaUrl && mediaType && mediaType !== 'none') {
        payload.type = mediaType;
        payload[mediaType] = {
          link: mediaUrl,
          caption: messageText
        };
      } else {
        payload.type = 'text';
        payload.text = { preview_url: true, body: messageText };
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiAccessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok) {
        return {
          success: false,
          via: 'cloud_api',
          error: data?.error?.message || `WhatsApp API error (${res.status})`,
          rawResponse: data
        };
      }

      const messageId = data?.messages?.[0]?.id || `wamid.${Date.now()}`;
      return {
        success: true,
        via: 'cloud_api',
        messageId,
        rawResponse: data
      };
    } catch (err: unknown) {
      return {
        success: false,
        via: 'cloud_api',
        error: err instanceof Error ? err.message : 'Network error contacting WhatsApp API'
      };
    }
  }

  // 3. Live Simulation for Development / Sandbox
  const mockMsgId = `wamid.HBgL${cleanPhone}U${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).substring(2, 6).toUpperCase()}QQA=`;
  return {
    success: true,
    via: 'simulation',
    messageId: mockMsgId,
    rawResponse: {
      messaging_product: 'whatsapp',
      contacts: [{ input: cleanPhone, wa_id: cleanPhone }],
      messages: [{ id: mockMsgId, message_status: 'accepted' }]
    }
  };
}

// Parses inbound webhook payloads from Meta
export function processInboundWebhook(
  payload: Record<string, unknown>,
  onOptOut: (phone: string, keyword: string) => void,
  onStatusUpdate: (wamid: string, status: 'sent' | 'delivered' | 'read' | 'failed', error?: string) => void
) {
  try {
    const entry = (payload?.entry as Record<string, unknown>[])?.[0];
    const changes = (entry?.changes as Record<string, unknown>[])?.[0];
    const value = changes?.value as Record<string, unknown>;

    const messages = value?.messages as Record<string, unknown>[];
    if (messages && messages.length > 0) {
      for (const msg of messages) {
        const from = msg.from as string;
        const textObj = msg.text as { body: string };
        const text = textObj?.body?.trim().toUpperCase();

        if (text && ['STOP', 'UNSUBSCRIBE', 'CANCEL', 'END', 'OPTOUT'].includes(text)) {
          onOptOut(from, text);
        }
      }
    }

    const statuses = value?.statuses as Record<string, unknown>[];
    if (statuses && statuses.length > 0) {
      for (const st of statuses) {
        const id = st.id as string;
        const status = st.status as 'sent' | 'delivered' | 'read' | 'failed';
        const errors = st.errors as { message: string }[];
        const errorReason = errors?.[0]?.message;
        if (id && status) {
          onStatusUpdate(id, status, errorReason);
        }
      }
    }
  } catch (err) {
    console.error('Error processing inbound webhook:', err);
  }
}
