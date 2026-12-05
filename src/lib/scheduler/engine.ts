import { getDatabase, saveDatabase, logAuditAction } from '../db/storage';
import { validateMessageAgainstAntiSpam } from './antispam';
import { sendWhatsAppMessage, sendCommunityBroadcast } from '../whatsapp/api';
import { isWorkerConfigured } from '../whatsapp/worker-client';
import { MessageLog, AutomationError } from '../db/types';

export interface SchedulerRunResult {
  processedCampaigns: number;
  totalMessagesSent: number;
  totalMessagesBlocked: number;
  totalErrors: number;
  details: string[];
}

export async function runSchedulerExecution(): Promise<SchedulerRunResult> {
  const db = await getDatabase();
  const now = new Date();
  const result: SchedulerRunResult = {
    processedCampaigns: 0,
    totalMessagesSent: 0,
    totalMessagesBlocked: 0,
    totalErrors: 0,
    details: []
  };

  // Check emergency pause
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

  const primaryGroupJid =
    db.whatsappConfig.targetGroupJid ||
    db.whatsappConfig.communityGroups?.find(g => g.isPrimary && g.groupJid)?.groupJid;

  for (const campaign of dueCampaigns) {
    result.processedCampaigns++;
    campaign.status = 'processing';
    await saveDatabase(db);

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
          poll: campaign.poll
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
        result.totalMessagesSent += 1;

        const groupLabel =
          db.whatsappConfig.communityName ||
          db.whatsappConfig.communityGroups?.find(g => g.groupJid === targetGroupJid)?.name ||
          'WhatsApp Community';

        db.messageLogs.unshift({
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

        result.details.push(
          `Community broadcast "${campaign.title}" posted to ${groupLabel} (${targetGroupJid}).`
        );
      } else {
        campaign.sentCount = 0;
        campaign.deliveredCount = 0;
        campaign.failedCount = 1;
        campaign.status = 'failed';
        campaign.updatedAt = now.toISOString();
        result.totalErrors += 1;

        db.errors.unshift({
          id: `err_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
          timestamp: now.toISOString(),
          severity: 'high',
          component: 'WhatsApp API',
          errorMessage: `Community broadcast failed (${targetGroupJid}): ${communityRes.error}`,
          campaignId: campaign.id,
          resolved: false
        });

        result.details.push(
          `Community broadcast "${campaign.title}" failed: ${communityRes.error}`
        );
      }
      continue;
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
        result.totalMessagesBlocked++;

        const logStatus = validation.code === 'OPT_OUT'
          ? 'blocked_optout'
          : validation.code === 'QUIET_HOURS'
            ? 'blocked_quiet_hours'
            : 'blocked_spam';

        const blockedLog: MessageLog = {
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
        };
        db.messageLogs.unshift(blockedLog);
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
        result.totalMessagesSent++;
        if (!campaign.whatsappMessageId && sendRes.messageId) {
          campaign.whatsappMessageId = sendRes.messageId;
        }

        const successLog: MessageLog = {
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
        };
        db.messageLogs.unshift(successLog);

        member.lastMessageDate = now.toISOString();
        const minIntervalHours = db.antiSpamSettings.minIntervalHours || 48;
        member.nextEligiblePromoDate = new Date(now.getTime() + minIntervalHours * 3600000).toISOString();
      } else {
        failedCount++;
        result.totalErrors++;

        const failLog: MessageLog = {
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
        };
        db.messageLogs.unshift(failLog);

        const newError: AutomationError = {
          id: `err_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
          timestamp: now.toISOString(),
          severity: 'high',
          component: 'WhatsApp API',
          errorMessage: `Failed sending to ${member.phone}: ${sendRes.error}`,
          campaignId: campaign.id,
          resolved: false
        };
        db.errors.unshift(newError);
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

    result.details.push(
      `Campaign "${campaign.title}": ${sentCount} sent, ${blockedCount} blocked by anti-spam, ${failedCount} failed.`
    );
  }

  await saveDatabase(db);
  if (result.processedCampaigns > 0) {
    await logAuditAction(
      'Background Scheduler',
      'DISPATCH_COMPLETED',
      `Processed ${result.processedCampaigns} campaigns: ${result.totalMessagesSent} dispatched.`
    );
  }

  return result;
}
