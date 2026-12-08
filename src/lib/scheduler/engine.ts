import {
  claimCampaignForDispatch,
  getDatabase,
  logAuditAction,
  persistCampaignDispatch
} from '../db/storage';
import { validateMessageAgainstAntiSpam } from './antispam';
import { sendWhatsAppMessage, sendCommunityBroadcast } from '../whatsapp/api';
import { isWorkerConfigured } from '../whatsapp/worker-client';
import { AppState, AutomationError, Campaign, Member, MessageLog } from '../db/types';

export interface SchedulerRunResult {
  processedCampaigns: number;
  totalMessagesSent: number;
  totalMessagesBlocked: number;
  totalErrors: number;
  details: string[];
}

let activeSchedulerRun: Promise<SchedulerRunResult> | null = null;

async function dispatchClaimedCampaign(
  campaign: Campaign,
  db: AppState,
  now: Date
): Promise<{
  sent: number;
  blocked: number;
  errors: number;
  detail: string;
}> {
  const newLogs: MessageLog[] = [];
  const newErrors: AutomationError[] = [];
  const updatedMembers: Member[] = [];

  const primaryGroupJid =
    db.whatsappConfig.targetGroupJid ||
    db.whatsappConfig.communityGroups?.find(g => g.isPrimary && g.groupJid)?.groupJid;

  const targetGroupJid = campaign.targetGroupJid || primaryGroupJid;
  const useCommunityBridge =
    Boolean(targetGroupJid) &&
    isWorkerConfigured() &&
    db.whatsappConfig.integrationMode !== 'cloud_api';

  // ── OPTION B: DIRECT WHATSAPP COMMUNITY GROUP BROADCAST (BAILEYS WORKER) ──
  if (useCommunityBridge && targetGroupJid) {
    const communityRes = await sendCommunityBroadcast(
      targetGroupJid,
      campaign.message,
      campaign.mediaUrl,
      campaign.mediaType,
      {
        mediaFileName: campaign.mediaFileName,
        poll: campaign.poll,
        campaignId: campaign.id
      }
    );

    if (communityRes.success) {
      campaign.whatsappMessageId = communityRes.messageId;
      campaign.targetGroupJid = targetGroupJid;
      campaign.sentCount = 1;
      campaign.deliveredCount = 1;
      campaign.blockedCount = 0;
      campaign.failedCount = 0;
      campaign.status = 'completed';
      campaign.updatedAt = now.toISOString();

      const groupLabel =
        db.whatsappConfig.communityName ||
        db.whatsappConfig.communityGroups?.find(g => g.groupJid === targetGroupJid)?.name ||
        'WhatsApp Community';

      newLogs.push({
        id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        campaignId: campaign.id,
        campaignTitle: campaign.title,
        recipientId: targetGroupJid,
        recipientName: groupLabel,
        recipientPhone: targetGroupJid,
        messageText: campaign.message,
        mediaUrl: campaign.mediaUrl,
        status: 'delivered',
        whatsappMessageId: communityRes.messageId,
        timestamp: now.toISOString(),
        deliveredAt: now.toISOString()
      });

      await persistCampaignDispatch(campaign, newLogs, newErrors);
      return {
        sent: 1,
        blocked: 0,
        errors: 0,
        detail: `Community broadcast "${campaign.title}" posted to ${groupLabel} (${targetGroupJid}).`
      };
    }

    campaign.sentCount = 0;
    campaign.deliveredCount = 0;
    campaign.failedCount = 1;
    campaign.status = 'failed';
    campaign.updatedAt = now.toISOString();

    newErrors.push({
      id: `err_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
      timestamp: now.toISOString(),
      severity: 'high',
      component: 'WhatsApp API',
      errorMessage: `Community broadcast failed (${targetGroupJid}): ${communityRes.error}`,
      campaignId: campaign.id,
      resolved: false
    });

    await persistCampaignDispatch(campaign, newLogs, newErrors);
    return {
      sent: 0,
      blocked: 0,
      errors: 1,
      detail: `Community broadcast "${campaign.title}" failed: ${communityRes.error}`
    };
  }

  // ── STANDARD 1-ON-1 DISPATCH (CLOUD API / SIMULATION FALLBACK) ──
  let recipients = db.members;
  if (campaign.targetSegmentId !== 'all' && campaign.targetSegmentId !== 'seg_all') {
    const segment = db.segments.find(s => s.id === campaign.targetSegmentId);
    if (segment) {
      recipients = db.members.filter(m => {
        if (segment.filters.consentOnly && m.consentStatus !== 'opted_in') return false;
        if (segment.filters.gender && segment.filters.gender.length > 0) {
          if (!segment.filters.gender.includes(m.gender)) return false;
        }
        if (segment.filters.interests && segment.filters.interests.length > 0) {
          const hasInterest = m.interests.some(i => segment.filters.interests!.includes(i));
          if (!hasInterest) return false;
        }
        return true;
      });
    }
  }

  campaign.totalRecipients = recipients.length;
  let sentCount = 0;
  let blockedCount = 0;
  let failedCount = 0;

  for (const member of recipients) {
    const validation = validateMessageAgainstAntiSpam(
      member,
      campaign,
      db.messageLogs,
      db.antiSpamSettings,
      now
    );

    if (!validation.allowed) {
      blockedCount++;
      const logStatus = validation.code === 'OPT_OUT'
        ? 'blocked_optout'
        : validation.code === 'QUIET_HOURS'
          ? 'blocked_quiet_hours'
          : 'blocked_spam';

      newLogs.push({
        id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        campaignId: campaign.id,
        campaignTitle: campaign.title,
        recipientId: member.id,
        recipientName: member.name,
        recipientPhone: member.phone,
        messageText: campaign.message,
        mediaUrl: campaign.mediaUrl,
        status: logStatus,
        errorReason: validation.reason,
        timestamp: now.toISOString()
      });
      continue;
    }

    const sendRes = await sendWhatsAppMessage(
      member.phone,
      campaign.message,
      campaign.mediaUrl,
      campaign.mediaType,
      db.whatsappConfig,
      {
        mediaFileName: campaign.mediaFileName,
        poll: campaign.poll
      }
    );

    if (sendRes.success) {
      sentCount++;
      if (!campaign.whatsappMessageId && sendRes.messageId) {
        campaign.whatsappMessageId = sendRes.messageId;
      }

      newLogs.push({
        id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        campaignId: campaign.id,
        campaignTitle: campaign.title,
        recipientId: member.id,
        recipientName: member.name,
        recipientPhone: member.phone,
        messageText: campaign.message,
        mediaUrl: campaign.mediaUrl,
        status: 'sent',
        whatsappMessageId: sendRes.messageId,
        timestamp: now.toISOString(),
        deliveredAt: new Date(now.getTime() + 2000).toISOString()
      });

      member.lastMessageDate = now.toISOString();
      const minIntervalHours = db.antiSpamSettings.minIntervalHours || 48;
      member.nextEligiblePromoDate = new Date(now.getTime() + minIntervalHours * 3600000).toISOString();
      updatedMembers.push(member);
    } else {
      failedCount++;
      newLogs.push({
        id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        campaignId: campaign.id,
        campaignTitle: campaign.title,
        recipientId: member.id,
        recipientName: member.name,
        recipientPhone: member.phone,
        messageText: campaign.message,
        mediaUrl: campaign.mediaUrl,
        status: 'failed',
        errorReason: sendRes.error,
        timestamp: now.toISOString()
      });

      newErrors.push({
        id: `err_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
        timestamp: now.toISOString(),
        severity: 'high',
        component: 'WhatsApp API',
        errorMessage: `Failed sending to ${member.phone}: ${sendRes.error}`,
        campaignId: campaign.id,
        resolved: false
      });
    }
  }

  campaign.sentCount = sentCount;
  campaign.deliveredCount = sentCount;
  campaign.blockedCount = blockedCount;
  campaign.failedCount = failedCount;
  campaign.updatedAt = now.toISOString();

  if (failedCount > 0 && sentCount > 0) {
    campaign.status = 'partially_failed';
  } else if (failedCount > 0 && sentCount === 0) {
    campaign.status = 'failed';
  } else {
    campaign.status = 'completed';
  }

  await persistCampaignDispatch(campaign, newLogs, newErrors, updatedMembers);
  return {
    sent: sentCount,
    blocked: blockedCount,
    errors: failedCount,
    detail: `Campaign "${campaign.title}": ${sentCount} sent, ${blockedCount} blocked by anti-spam, ${failedCount} failed.`
  };
}

/**
 * Dispatches a single Doctor-approved campaign immediately via an atomic claim lock.
 */
export async function executeCampaignNow(campaignId: string): Promise<SchedulerRunResult> {
  const db = await getDatabase();
  const now = new Date();
  const result: SchedulerRunResult = {
    processedCampaigns: 0,
    totalMessagesSent: 0,
    totalMessagesBlocked: 0,
    totalErrors: 0,
    details: []
  };

  if (db.antiSpamSettings.emergencyPauseActive) {
    result.details.push('Emergency Pause active: Send Now skipped.');
    return result;
  }

  const campaign = db.campaigns.find(c => c.id === campaignId);
  if (!campaign) {
    result.details.push('Campaign not found.');
    return result;
  }

  const claimed = await claimCampaignForDispatch(
    campaignId,
    ['scheduled', 'draft', 'failed'],
    now.toISOString()
  );
  if (!claimed) {
    result.details.push('Campaign was already dispatched or is currently processing.');
    return result;
  }

  campaign.status = 'processing';
  campaign.scheduledAt = now.toISOString();
  campaign.requiresApproval = false;

  const outcome = await dispatchClaimedCampaign(campaign, db, now);
  result.processedCampaigns = 1;
  result.totalMessagesSent = outcome.sent;
  result.totalMessagesBlocked = outcome.blocked;
  result.totalErrors = outcome.errors;
  result.details.push(outcome.detail);

  await logAuditAction(
    'Background Scheduler',
    'DISPATCH_COMPLETED',
    `Processed 1 campaign: ${outcome.sent} dispatched.`
  );

  return result;
}

export async function runSchedulerExecution(): Promise<SchedulerRunResult> {
  // Single-flight guard prevents overlapping ticks in the same Node process
  if (activeSchedulerRun) {
    return activeSchedulerRun;
  }

  activeSchedulerRun = (async () => {
    const db = await getDatabase();
    const now = new Date();
    const result: SchedulerRunResult = {
      processedCampaigns: 0,
      totalMessagesSent: 0,
      totalMessagesBlocked: 0,
      totalErrors: 0,
      details: []
    };

    if (db.antiSpamSettings.emergencyPauseActive) {
      result.details.push('Emergency Pause active: Scheduler sweep skipped outbound messages.');
      return result;
    }

    // STRICT GUARD: scheduled AND explicitly approved by Doctor, with scheduledAt <= now
    const dueCampaigns = db.campaigns.filter(c => {
      if (c.status !== 'scheduled' || !c.isDoctorApproved) return false;
      const scheduledTime = new Date(c.scheduledAt).getTime();
      return scheduledTime <= now.getTime();
    });

    for (const campaign of dueCampaigns) {
      // Atomic SQL claim prevents duplicate sends across concurrent ticks or instances
      const claimed = await claimCampaignForDispatch(campaign.id, ['scheduled']);
      if (!claimed) continue;

      campaign.status = 'processing';
      result.processedCampaigns++;

      const outcome = await dispatchClaimedCampaign(campaign, db, now);
      result.totalMessagesSent += outcome.sent;
      result.totalMessagesBlocked += outcome.blocked;
      result.totalErrors += outcome.errors;
      result.details.push(outcome.detail);
    }

    if (result.processedCampaigns > 0) {
      await logAuditAction(
        'Background Scheduler',
        'DISPATCH_COMPLETED',
        `Processed ${result.processedCampaigns} campaigns: ${result.totalMessagesSent} dispatched.`
      );
    }

    return result;
  })().finally(() => {
    activeSchedulerRun = null;
  });

  return activeSchedulerRun;
}
