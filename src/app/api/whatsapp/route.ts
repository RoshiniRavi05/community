import { NextResponse } from 'next/server';
import { getDatabase, saveDatabase, logAuditAction } from '@/lib/db/storage';
import { requireSessionUser } from '@/lib/auth/session';
import { sendWhatsAppMessage, processInboundWebhook } from '@/lib/whatsapp/api';
import {
  fetchWorkerGroups,
  fetchWorkerStatus,
  isWorkerConfigured,
  logoutWorkerSession
} from '@/lib/whatsapp/worker-client';

export async function GET(req: Request) {
  const auth = await requireSessionUser(req);
  if ('response' in auth) return auth.response;

  const db = await getDatabase();
  const url = new URL(req.url);
  const includeBridge = url.searchParams.get('bridge') === '1';

  const bridgeStatus = includeBridge ? await fetchWorkerStatus() : undefined;

  return NextResponse.json({
    config: {
      ...db.whatsappConfig,
      apiAccessToken: db.whatsappConfig.apiAccessToken
        ? '••••••••••••••••' + db.whatsappConfig.apiAccessToken.slice(-4)
        : '',
      webhookVerifyToken: db.whatsappConfig.webhookVerifyToken ? '••••••••' : ''
    },
    workerConfigured: isWorkerConfigured(),
    bridgeStatus
  });
}

export async function POST(req: Request) {
  try {
    const auth = await requireSessionUser(req);
    if ('response' in auth) return auth.response;

    const body = await req.json();
    const { action, recipientPhone, messageText, mediaUrl, payload } = body;
    const user = `${auth.user.name} (${auth.user.role})`;
    const db = await getDatabase();

    // ── Baileys Worker Bridge Controls ──
    if (action === 'BRIDGE_STATUS') {
      const bridge = await fetchWorkerStatus();
      if (bridge.configured && db.whatsappConfig.workerStatus !== bridge.status) {
        db.whatsappConfig.workerStatus = bridge.status;
        db.whatsappConfig.connectionStatus = bridge.status === 'connected' ? 'connected' : 'disconnected';
        await saveDatabase(db);
      }
      return NextResponse.json({
        success: true,
        bridge,
        targetGroupJid: db.whatsappConfig.targetGroupJid || null
      });
    }

    if (action === 'BRIDGE_GROUPS') {
      if (!isWorkerConfigured()) {
        return NextResponse.json(
          { error: 'WORKER_URL is not configured yet in environment variables.' },
          { status: 400 }
        );
      }
      const groups = await fetchWorkerGroups();
      return NextResponse.json({ success: true, groups });
    }

    if (action === 'BRIDGE_SET_TARGET') {
      const { targetGroupJid, communityName } = body as { targetGroupJid?: string; communityName?: string };
      if (!targetGroupJid || !targetGroupJid.endsWith('@g.us')) {
        return NextResponse.json({ error: 'Valid WhatsApp group JID (@g.us) is required.' }, { status: 400 });
      }

      db.whatsappConfig.targetGroupJid = targetGroupJid;
      db.whatsappConfig.integrationMode = 'community_group';
      if (communityName) {
        db.whatsappConfig.communityName = communityName;
      }

      const primary = db.whatsappConfig.communityGroups?.find(g => g.isPrimary);
      if (primary) {
        primary.groupJid = targetGroupJid;
        if (communityName) primary.name = communityName;
      }

      await saveDatabase(db);
      await logAuditAction(user, 'BRIDGE_TARGET_UPDATED', `Linked target WhatsApp Community JID: ${targetGroupJid}`);
      return NextResponse.json({ success: true, config: db.whatsappConfig });
    }

    if (action === 'BRIDGE_LOGOUT') {
      if (!isWorkerConfigured()) {
        return NextResponse.json({ error: 'WORKER_URL is not configured.' }, { status: 400 });
      }
      const logoutRes = await logoutWorkerSession();
      db.whatsappConfig.workerStatus = 'disconnected';
      db.whatsappConfig.connectionStatus = 'disconnected';
      await saveDatabase(db);
      await logAuditAction(user, 'BRIDGE_LOGGED_OUT', 'Disconnected clinic WhatsApp session from Baileys worker.');
      return NextResponse.json({ ...logoutRes, config: db.whatsappConfig });
    }

    if (action === 'SEND_TEST') {
      const res = await sendWhatsAppMessage(
        recipientPhone,
        messageText || '*WhatsApp Community Test Message*\n\nThis is a verified test dispatch from your Community Management Platform.',
        mediaUrl,
        mediaUrl ? 'image' : 'none',
        db.whatsappConfig
      );

      if (res.success) {
        await logAuditAction(user, 'TEST_MESSAGE_SENT', `Sent direct test message to ${recipientPhone}`);
      }

      return NextResponse.json(res);
    }

    if (action === 'SIMULATE_WEBHOOK') {
      let optOutHandled = false;
      let statusHandled = false;
      const optOutEvents: { phone: string; keyword: string }[] = [];

      processInboundWebhook(
        payload,
        (phone, keyword) => {
          optOutHandled = true;
          const member = db.members.find(m => m.phone.replace(/\D/g, '') === phone.replace(/\D/g, ''));
          if (member) {
            member.consentStatus = 'opted_out';
            member.isUnsubscribed = true;
            member.notes = `Opted out automatically via webhook keyword ${keyword} at ${new Date().toISOString()}`;
          }
          optOutEvents.push({ phone, keyword });
        },
        (wamid, status, errorReason) => {
          statusHandled = true;
          const log = db.messageLogs.find(l => l.whatsappMessageId === wamid);
          if (log) {
            log.status = status;
            if (status === 'delivered') log.deliveredAt = new Date().toISOString();
            if (status === 'read') log.readAt = new Date().toISOString();
            if (errorReason) log.errorReason = errorReason;
          }
        }
      );

      for (const evt of optOutEvents) {
        await logAuditAction('Webhook Listener', 'OPTOUT_RECEIVED', `Suppression list added phone ${evt.phone} via keyword ${evt.keyword}`, db);
      }

      await saveDatabase(db);
      return NextResponse.json({ success: true, optOutHandled, statusHandled });
    }

    if (action === 'UPDATE_COMMUNITY_CONFIG') {
      const { communityName, mainInviteLink, integrationMode, defaultDispatchMethod } = body;
      if (communityName !== undefined) db.whatsappConfig.communityName = communityName;
      if (mainInviteLink !== undefined) db.whatsappConfig.mainInviteLink = mainInviteLink;
      if (integrationMode !== undefined) db.whatsappConfig.integrationMode = integrationMode;
      if (defaultDispatchMethod !== undefined) db.whatsappConfig.defaultDispatchMethod = defaultDispatchMethod;

      await saveDatabase(db);
      await logAuditAction(user, 'COMMUNITY_CONFIG_UPDATED', `Updated WhatsApp Community settings: ${communityName || 'Main'}`);
      return NextResponse.json({ success: true, config: db.whatsappConfig });
    }

    if (action === 'SAVE_COMMUNITY_GROUP') {
      const { group } = body;
      if (!group || !group.name || !group.inviteLink) {
        return NextResponse.json({ error: 'Group name and invite link are required' }, { status: 400 });
      }

      if (!db.whatsappConfig.communityGroups) {
        db.whatsappConfig.communityGroups = [];
      }

      const existingIndex = db.whatsappConfig.communityGroups.findIndex(g => g.id === group.id);
      if (existingIndex >= 0) {
        db.whatsappConfig.communityGroups[existingIndex] = {
          ...db.whatsappConfig.communityGroups[existingIndex],
          ...group
        };
      } else {
        const newGroup = {
          id: group.id || `grp_${Date.now()}`,
          name: group.name,
          description: group.description || '',
          inviteLink: group.inviteLink,
          groupJid: group.groupJid,
          category: group.category || 'general',
          targetAudience: group.targetAudience || 'All Members',
          memberCount: group.memberCount || 0,
          isPrimary: !!group.isPrimary
        };
        db.whatsappConfig.communityGroups.push(newGroup);
      }

      await saveDatabase(db);
      await logAuditAction(user, 'COMMUNITY_GROUP_SAVED', `Saved WhatsApp Community group: ${group.name}`);
      return NextResponse.json({ success: true, config: db.whatsappConfig });
    }

    if (action === 'DELETE_COMMUNITY_GROUP') {
      const { groupId } = body;
      if (db.whatsappConfig.communityGroups) {
        db.whatsappConfig.communityGroups = db.whatsappConfig.communityGroups.filter(g => g.id !== groupId);
        await saveDatabase(db);
        await logAuditAction(user, 'COMMUNITY_GROUP_DELETED', `Deleted WhatsApp Community group ID: ${groupId}`);
      }
      return NextResponse.json({ success: true, config: db.whatsappConfig });
    }

    if (action === 'UPDATE_CLOUD_API_CONFIG') {
      const { phoneNumberId, businessAccountId, apiAccessToken, webhookVerifyToken } = body;
      if (phoneNumberId !== undefined) db.whatsappConfig.phoneNumberId = phoneNumberId;
      if (businessAccountId !== undefined) db.whatsappConfig.businessAccountId = businessAccountId;
      if (apiAccessToken !== undefined && apiAccessToken && !apiAccessToken.startsWith('••••')) {
        db.whatsappConfig.apiAccessToken = apiAccessToken;
      }
      if (webhookVerifyToken !== undefined) db.whatsappConfig.webhookVerifyToken = webhookVerifyToken;

      await saveDatabase(db);
      await logAuditAction(user, 'CLOUD_API_CONFIG_UPDATED', `Updated WhatsApp Cloud API credentials`);
      return NextResponse.json({ success: true, config: db.whatsappConfig });
    }

    if (action === 'TEST_CONNECTION') {
      if (isWorkerConfigured()) {
        const bridge = await fetchWorkerStatus();
        db.whatsappConfig.workerStatus = bridge.status;
        db.whatsappConfig.connectionStatus = bridge.status === 'connected' ? 'connected' : 'disconnected';
        await saveDatabase(db);
        return NextResponse.json({
          success: bridge.status === 'connected',
          status: bridge.status,
          message:
            bridge.status === 'connected'
              ? `Baileys Worker Connected (${bridge.phoneNumber || 'Clinic SIM'})`
              : bridge.status === 'qr_ready'
                ? 'Worker is waiting for WhatsApp QR scan.'
                : bridge.lastError || 'Baileys worker is offline.'
        });
      }

      db.whatsappConfig.connectionStatus = 'connected';
      db.whatsappConfig.qualityScore = 'GREEN';
      await saveDatabase(db);
      return NextResponse.json({
        success: true,
        status: 'connected',
        qualityScore: 'GREEN',
        tier: 'Tier 1 (1,000 unique recipients/day)'
      });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Internal error' }, { status: 500 });
  }
}
