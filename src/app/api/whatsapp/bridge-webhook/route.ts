import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { getDatabase, saveDatabase, logAuditAction } from '@/lib/db/storage';
import { CommunityEvent, Member, MessageReceipt } from '@/lib/db/types';

function verifyWorkerSecret(req: Request): boolean {
  const configuredEnv = (process.env.WORKER_SECRET || '').trim();
  if (!configuredEnv && process.env.NODE_ENV === 'production') {
    return false;
  }
  const configured = configuredEnv || 'dev-worker-secret';
  const provided =
    req.headers.get('x-worker-secret') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    '';

  if (!provided) return false;
  const hashA = crypto.createHash('sha256').update(provided).digest();
  const hashB = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function normalizeDigits(phone: string): string {
  return (phone || '').replace(/\D/g, '');
}

export async function POST(req: Request) {
  try {
    if (!verifyWorkerSecret(req)) {
      return NextResponse.json({ error: 'Unauthorized worker secret' }, { status: 401 });
    }

    const body = await req.json();
    const { event } = body as { event: string };
    const db = await getDatabase();
    if (!db.communityEvents) db.communityEvents = [];
    if (!db.messageReceipts) db.messageReceipts = [];

    // 1. Live Baileys Connection Status Updates
    if (event === 'WORKER_STATUS') {
      const { workerStatus } = body as { workerStatus: 'connected' | 'qr_ready' | 'disconnected' };
      db.whatsappConfig.workerStatus = workerStatus;
      db.whatsappConfig.connectionStatus = workerStatus === 'connected' ? 'connected' : 'disconnected';
      await saveDatabase(db);
      return NextResponse.json({ success: true, workerStatus });
    }

    // 2. Live Community Join & Leave Events
    if (event === 'GROUP_PARTICIPANTS') {
      const {
        groupJid,
        action,
        participants = [],
        timestamp = new Date().toISOString()
      } = body as {
        groupJid: string;
        action: 'joined' | 'left';
        participants: string[];
        timestamp?: string;
      };

      let joinedCount = 0;
      let leftCount = 0;

      for (const rawPhone of participants) {
        const cleanDigits = normalizeDigits(rawPhone);
        if (!cleanDigits) continue;
        const formattedPhone = rawPhone.startsWith('+') ? rawPhone : `+${cleanDigits}`;

        let member = db.members.find(m => normalizeDigits(m.phone) === cleanDigits);

        if (action === 'joined') {
          joinedCount++;
          if (member) {
            member.membershipStatus = 'joined_community';
            member.consentStatus = 'opted_in';
            member.isUnsubscribed = false;
            member.dateLeft = undefined;
          } else {
            const newMember: Member = {
              id: `mem_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
              name: `Community Member (${formattedPhone.slice(-4)})`,
              phone: formattedPhone,
              gender: 'prefer_not_to_say',
              location: 'WhatsApp Community',
              interests: ['Wellness'],
              preferredCategories: ['announcement'],
              dateAdded: timestamp,
              verificationStatus: 'verified',
              membershipStatus: 'joined_community',
              consentStatus: 'opted_in',
              consentTimestamp: timestamp,
              preferredChannel: 'whatsapp',
              isUnsubscribed: false,
              leadSource: 'WhatsApp Community Join'
            };
            db.members.unshift(newMember);
            member = newMember;
          }
        } else if (action === 'left') {
          leftCount++;
          if (member) {
            member.membershipStatus = 'left_community';
            member.isUnsubscribed = true;
            member.dateLeft = timestamp;
          }
        }

        const evt: CommunityEvent = {
          id: `cevt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          memberPhone: formattedPhone,
          memberName: member?.name,
          groupJid,
          eventType: action,
          source: 'baileys_worker',
          timestamp
        };
        db.communityEvents.unshift(evt);
      }

      // Sync target community group size if matched
      const linkedGroup = db.whatsappConfig.communityGroups?.find(g => g.groupJid === groupJid);
      if (linkedGroup) {
        const activeJoined = db.members.filter(m => m.membershipStatus === 'joined_community' && !m.isUnsubscribed).length;
        linkedGroup.memberCount = activeJoined;
      }

      if (joinedCount > 0) {
        await logAuditAction(
          'Baileys Worker',
          'COMMUNITY_MEMBER_JOINED',
          `Recorded ${joinedCount} new member join event(s) in group ${groupJid}`,
          db
        );
      }
      if (leftCount > 0) {
        await logAuditAction(
          'Baileys Worker',
          'COMMUNITY_MEMBER_LEFT',
          `Recorded ${leftCount} member leave event(s) in group ${groupJid}`,
          db
        );
      }

      await saveDatabase(db);
      return NextResponse.json({ success: true, joinedCount, leftCount });
    }

    // 3. Live Read & Delivery Receipts (Deduplicated per participant per message)
    if (event === 'MESSAGE_RECEIPT') {
      const {
        whatsappMessageId,
        participantPhone,
        status,
        timestamp = new Date().toISOString()
      } = body as {
        whatsappMessageId: string;
        participantPhone: string;
        status: 'delivered' | 'read';
        timestamp?: string;
      };

      if (!whatsappMessageId || !participantPhone) {
        return NextResponse.json({ error: 'whatsappMessageId and participantPhone are required' }, { status: 400 });
      }

      const cleanParticipant = normalizeDigits(participantPhone);
      const campaign = db.campaigns.find(c => c.whatsappMessageId === whatsappMessageId);
      const logMatch = db.messageLogs.find(l => l.whatsappMessageId === whatsappMessageId);
      const campaignId = campaign?.id || logMatch?.campaignId;

      const existing = db.messageReceipts.find(
        r => r.whatsappMessageId === whatsappMessageId && normalizeDigits(r.participantPhone) === cleanParticipant
      );

      if (existing) {
        if (existing.status !== 'read' && status === 'read') {
          existing.status = 'read';
          existing.timestamp = timestamp;
        }
      } else {
        const receipt: MessageReceipt = {
          id: `rcpt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          campaignId,
          whatsappMessageId,
          participantPhone: participantPhone.startsWith('+') ? participantPhone : `+${cleanParticipant}`,
          status,
          timestamp
        };
        db.messageReceipts.unshift(receipt);
      }

      if (campaign) {
        const campaignReceipts = db.messageReceipts.filter(
          r => r.whatsappMessageId === whatsappMessageId || r.campaignId === campaign.id
        );
        const uniqueDelivered = new Set(campaignReceipts.map(r => normalizeDigits(r.participantPhone))).size;
        const uniqueReads = new Set(
          campaignReceipts
            .filter(r => r.status === 'read')
            .map(r => normalizeDigits(r.participantPhone))
        ).size;

        campaign.deliveredCount = Math.max(campaign.deliveredCount || 0, uniqueDelivered);
        campaign.readCount = uniqueReads;
        campaign.updatedAt = timestamp;
      }

      if (logMatch) {
        if (status === 'read') {
          logMatch.status = 'read';
          logMatch.readAt = timestamp;
        } else if (logMatch.status === 'sent') {
          logMatch.status = 'delivered';
          logMatch.deliveredAt = timestamp;
        }
      }

      await saveDatabase(db);
      return NextResponse.json({ success: true, campaignId, readCount: campaign?.readCount ?? null });
    }

    return NextResponse.json({ error: `Unknown bridge event "${event}"` }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Bridge webhook error' },
      { status: 500 }
    );
  }
}
