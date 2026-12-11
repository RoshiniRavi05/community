import { AppState, Campaign, CommunityEvent, Member, MessageReceipt } from '@/lib/db/types';

export interface CollectiveReader {
  key: string;
  phone: string;
  displayName: string;
  memberId?: string;
  readAt: string;
}

export interface CampaignReadSummary {
  campaign: Campaign;
  readers: CollectiveReader[];
  collectiveCount: number;
  summaryText: string;
  latestReadAt?: string;
}

export type NotificationItemType = 'joined' | 'left' | 'read_summary';

export interface NotificationFeedItem {
  id: string;
  type: NotificationItemType;
  timestamp: string;
  title: string;
  subtitle: string;
  phone?: string;
  memberName?: string;
  groupJid?: string;
  campaignId?: string;
  readCount?: number;
  readers?: CollectiveReader[];
}

export function normalizePhoneDigits(phone?: string | null): string {
  if (!phone) return '';
  if (phone.includes('@g.us')) return '';
  return phone.replace(/\D/g, '');
}

export function getPhoneLookupKey(phone?: string | null): string {
  const digits = normalizePhoneDigits(phone);
  if (!digits) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function findMemberByPhone(members: Member[], phone?: string | null): Member | undefined {
  const targetKey = getPhoneLookupKey(phone);
  if (!targetKey) return undefined;
  return members.find((m) => getPhoneLookupKey(m.phone) === targetKey);
}

export function formatCollectiveReadLabel(count: number): string {
  if (count <= 0) return 'No reads recorded yet';
  if (count === 1) return '1 person read the message';
  return `${count} people read the message`;
}

export function getSentBroadcasts(campaigns: Campaign[]): Campaign[] {
  return [...campaigns]
    .filter(
      (c) =>
        c.status === 'completed' ||
        c.status === 'partially_failed' ||
        (c.status === 'processing' && (c.sentCount > 0 || Boolean(c.whatsappMessageId)))
    )
    .sort((a, b) => {
      const timeA = new Date(a.updatedAt || a.scheduledAt || a.createdAt).getTime();
      const timeB = new Date(b.updatedAt || b.scheduledAt || b.createdAt).getTime();
      return timeB - timeA;
    });
}

export function computeCampaignReadSummary(
  campaign: Campaign,
  receipts: MessageReceipt[] = [],
  members: Member[] = []
): CampaignReadSummary {
  const readerMap = new Map<string, CollectiveReader>();

  for (const r of receipts) {
    if (r.status !== 'read') continue;
    const matchesCampaign =
      (r.campaignId && r.campaignId === campaign.id) ||
      (campaign.whatsappMessageId && r.whatsappMessageId === campaign.whatsappMessageId);

    if (!matchesCampaign) continue;

    const key = getPhoneLookupKey(r.participantPhone);
    if (!key) continue;

    const matchedMember = findMemberByPhone(members, r.participantPhone);
    const displayName = matchedMember?.name || r.participantPhone;
    const existing = readerMap.get(key);

    if (!existing || new Date(r.timestamp).getTime() > new Date(existing.readAt).getTime()) {
      readerMap.set(key, {
        key,
        phone: matchedMember?.phone || r.participantPhone,
        displayName,
        memberId: matchedMember?.id,
        readAt: r.timestamp
      });
    }
  }

  const readers = Array.from(readerMap.values()).sort(
    (a, b) => new Date(b.readAt).getTime() - new Date(a.readAt).getTime()
  );

  const collectiveCount = Math.max(readers.length, campaign.readCount || 0);
  const latestReadAt = readers[0]?.readAt;

  return {
    campaign,
    readers,
    collectiveCount,
    summaryText: formatCollectiveReadLabel(collectiveCount),
    latestReadAt
  };
}

export function buildNotificationFeed(data: Pick<AppState, 'communityEvents' | 'messageReceipts' | 'campaigns' | 'members'>): {
  lastBroadcastSummary: CampaignReadSummary | null;
  recentBroadcastSummaries: CampaignReadSummary[];
  feedItems: NotificationFeedItem[];
  joinedCount: number;
  leftCount: number;
} {
  const events: CommunityEvent[] = [...(data.communityEvents || [])].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
  const receipts = data.messageReceipts || [];
  const members = data.members || [];
  const sentBroadcasts = getSentBroadcasts(data.campaigns || []);

  const recentBroadcastSummaries = sentBroadcasts.slice(0, 10).map((c) =>
    computeCampaignReadSummary(c, receipts, members)
  );

  const lastBroadcastSummary = recentBroadcastSummaries[0] || null;

  const eventItems: NotificationFeedItem[] = events.map((ev) => {
    const matched = findMemberByPhone(members, ev.memberPhone);
    const name = ev.memberName || matched?.name || ev.memberPhone;
    const isJoin = ev.eventType === 'joined';
    return {
      id: ev.id,
      type: isJoin ? 'joined' : 'left',
      timestamp: ev.timestamp,
      title: isJoin ? `${name} joined the community` : `${name} left the community`,
      subtitle: `${ev.memberPhone} • Group ${ev.groupJid}`,
      phone: ev.memberPhone,
      memberName: name,
      groupJid: ev.groupJid
    };
  });

  const readSummaryItems: NotificationFeedItem[] = recentBroadcastSummaries
    .filter((s) => s.collectiveCount > 0)
    .map((s) => {
      const previewNames = s.readers.slice(0, 4).map((r) => r.displayName);
      const remaining = Math.max(0, s.collectiveCount - previewNames.length);
      const whoText =
        previewNames.length > 0
          ? `${previewNames.join(', ')}${remaining > 0 ? ` and ${remaining} more` : ''}`
          : `${s.collectiveCount} member(s) recorded read status`;

      return {
        id: `read_${s.campaign.id}`,
        type: 'read_summary',
        timestamp: s.latestReadAt || s.campaign.updatedAt || s.campaign.scheduledAt,
        title: `${s.summaryText} — "${s.campaign.title}"`,
        subtitle: whoText,
        campaignId: s.campaign.id,
        readCount: s.collectiveCount,
        readers: s.readers
      };
    });

  const feedItems = [...eventItems, ...readSummaryItems].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  return {
    lastBroadcastSummary,
    recentBroadcastSummaries,
    feedItems,
    joinedCount: events.filter((e) => e.eventType === 'joined').length,
    leftCount: events.filter((e) => e.eventType === 'left').length
  };
}
