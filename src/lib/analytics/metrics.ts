import { AppState, Campaign } from '@/lib/db/types';

export type AnalyticsTimeframe = 'daily' | 'weekly' | 'monthly';

export interface MessageActivityPoint {
  day: string;
  label: string;
  fullDay: string;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  deliveredText: string;
  readText: string;
  campaign: string;
  summary: string;
}

export interface MemberActivityPoint {
  day: string;
  label: string;
  fullDay: string;
  net: number;
  added: number;
  left: number;
  activity: string;
}

export interface WindowKpiMetrics {
  sent: number;
  successful: number;
  delivered: number;
  read: number;
  failed: number;
  queuedCampaigns: number;
  deliveryRate: string;
  readRate: string;
  totalMembers: number;
  activeMembers: number;
  membersAdded: number;
  membersLeft: number;
  netGrowth: number;
  growthRate: string;
}

function normalizeDigits(phone?: string): string {
  return (phone || '').replace(/\D/g, '');
}

function parseMs(iso?: string): number {
  if (!iso) return NaN;
  return new Date(iso).getTime();
}

function inRange(iso: string | undefined, startMs: number, endMs: number): boolean {
  const ts = parseMs(iso);
  return Number.isFinite(ts) && ts >= startMs && ts <= endMs;
}

function isSentStatus(status: string): boolean {
  return status === 'sent' || status === 'delivered' || status === 'read';
}

function isDeliveredStatus(status: string): boolean {
  return status === 'delivered' || status === 'read';
}

function isFailedStatus(status: string): boolean {
  return (
    status === 'failed' ||
    status === 'blocked_spam' ||
    status === 'blocked_quiet_hours' ||
    status === 'blocked_optout'
  );
}

interface TimeBucket {
  label: string;
  fullDay: string;
  startMs: number;
  endMs: number;
}

function getWindowRange(timeframe: AnalyticsTimeframe, now: Date): { startMs: number; endMs: number } {
  if (timeframe === 'daily') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { startMs: start.getTime(), endMs: end.getTime() };
  }
  if (timeframe === 'weekly') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { startMs: start.getTime(), endMs: end.getTime() };
  }
  // Monthly: trailing 28 days (4 rolling weeks)
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 27, 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  return { startMs: start.getTime(), endMs: end.getTime() };
}

function buildTimeBuckets(timeframe: AnalyticsTimeframe, now: Date): TimeBucket[] {
  if (timeframe === 'daily') {
    const slots = [0, 4, 8, 12, 16, 20];
    return slots.map((hour) => {
      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0, 0, 0);
      const e = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour + 3, 59, 59, 999);
      const label = `${String(hour).padStart(2, '0')}:00`;
      const endLabel = `${String(hour + 3).padStart(2, '0')}:59`;
      return {
        label,
        fullDay: `${s.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} (${label}–${endLabel})`,
        startMs: s.getTime(),
        endMs: e.getTime()
      };
    });
  }

  if (timeframe === 'weekly') {
    const buckets: TimeBucket[] = [];
    for (let offset = 6; offset >= 0; offset--) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      const s = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0, 0);
      const e = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);
      buckets.push({
        label: day.toLocaleDateString('en-US', { weekday: 'short' }),
        fullDay: day.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }),
        startMs: s.getTime(),
        endMs: e.getTime()
      });
    }
    return buckets;
  }

  // Monthly: 4 rolling 7-day weeks ending today
  const buckets: TimeBucket[] = [];
  for (let weekIdx = 0; weekIdx < 4; weekIdx++) {
    const daysBackStart = 27 - weekIdx * 7;
    const daysBackEnd = daysBackStart - 6;
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBackStart, 0, 0, 0, 0);
    const e = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBackEnd, 23, 59, 59, 999);
    const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    buckets.push({
      label: `Week ${weekIdx + 1}`,
      fullDay: `Week ${weekIdx + 1} (${fmt(s)} – ${fmt(e)})`,
      startMs: s.getTime(),
      endMs: e.getTime()
    });
  }
  return buckets;
}

function computeReadCountInRange(data: AppState, startMs: number, endMs: number): number {
  const receipts = data.messageReceipts || [];
  const logs = data.messageLogs || [];

  const uniqueKeys = new Set<string>();
  const receiptCountByCampaign = new Map<string, number>();

  for (const r of receipts) {
    if (r.status !== 'read' || !inRange(r.timestamp, startMs, endMs)) continue;
    const msgKey = r.whatsappMessageId || r.campaignId || r.id;
    const phoneKey = normalizeDigits(r.participantPhone) || r.id;
    const composite = `${msgKey}::${phoneKey}`;
    if (!uniqueKeys.has(composite)) {
      uniqueKeys.add(composite);
      if (r.campaignId) {
        receiptCountByCampaign.set(r.campaignId, (receiptCountByCampaign.get(r.campaignId) || 0) + 1);
      }
    }
  }

  for (const log of logs) {
    if (log.status !== 'read' || !inRange(log.readAt || log.timestamp, startMs, endMs)) continue;
    const msgKey = log.whatsappMessageId || log.campaignId || log.id;
    const phoneKey = normalizeDigits(log.recipientPhone) || log.recipientId || log.id;
    const composite = `${msgKey}::${phoneKey}`;
    if (!uniqueKeys.has(composite)) {
      uniqueKeys.add(composite);
      if (log.campaignId) {
        receiptCountByCampaign.set(log.campaignId, (receiptCountByCampaign.get(log.campaignId) || 0) + 1);
      }
    }
  }

  let total = uniqueKeys.size;
  for (const camp of data.campaigns || []) {
    if (!inRange(camp.updatedAt || camp.scheduledAt, startMs, endMs)) continue;
    const campRead = camp.readCount ?? 0;
    const alreadyCounted = receiptCountByCampaign.get(camp.id) || 0;
    if (campRead > alreadyCounted) {
      total += campRead - alreadyCounted;
    }
  }

  return total;
}

function computeMemberChurnInRange(
  data: AppState,
  startMs: number,
  endMs: number
): { added: number; left: number } {
  const events = data.communityEvents || [];
  const members = data.members || [];

  const joinedPhones = new Set<string>();
  const leftPhones = new Set<string>();
  let added = 0;
  let left = 0;

  for (const evt of events) {
    if (!inRange(evt.timestamp, startMs, endMs)) continue;
    const digits = normalizeDigits(evt.memberPhone);
    if (evt.eventType === 'joined') {
      added++;
      if (digits) joinedPhones.add(digits);
    } else if (evt.eventType === 'left') {
      left++;
      if (digits) leftPhones.add(digits);
    }
  }

  for (const m of members) {
    const digits = normalizeDigits(m.phone);
    if (inRange(m.dateAdded, startMs, endMs) && (!digits || !joinedPhones.has(digits))) {
      added++;
      if (digits) joinedPhones.add(digits);
    }
    const leftAt = m.dateLeft || (m.isUnsubscribed || m.membershipStatus === 'left_community' ? m.dateAdded : undefined);
    if (
      (m.isUnsubscribed || m.membershipStatus === 'left_community') &&
      inRange(leftAt, startMs, endMs) &&
      (!digits || !leftPhones.has(digits))
    ) {
      left++;
      if (digits) leftPhones.add(digits);
    }
  }

  return { added, left };
}

export function computeWindowKpis(
  data: AppState,
  timeframe: AnalyticsTimeframe,
  now: Date = new Date()
): WindowKpiMetrics {
  const { startMs, endMs } = getWindowRange(timeframe, now);
  const logs = (data.messageLogs || []).filter((l) => inRange(l.timestamp, startMs, endMs));

  const sent = logs.filter((l) => isSentStatus(l.status)).length;
  const delivered = logs.filter((l) => isDeliveredStatus(l.status)).length;
  const failed = logs.filter((l) => isFailedStatus(l.status)).length;
  const read = computeReadCountInRange(data, startMs, endMs);

  const queuedCampaigns = (data.campaigns || []).filter(
    (c) => c.status === 'scheduled' || c.status === 'processing' || c.status === 'pending_approval'
  ).length;

  const totalMembers = (data.members || []).length;
  const activeMembers = (data.members || []).filter(
    (m) => !m.isUnsubscribed && m.membershipStatus !== 'left_community'
  ).length;

  const { added: membersAdded, left: membersLeft } = computeMemberChurnInRange(data, startMs, endMs);
  const netGrowth = membersAdded - membersLeft;
  const priorBase = Math.max(0, totalMembers - netGrowth);
  const growthRate =
    priorBase > 0 ? ((netGrowth / priorBase) * 100).toFixed(1) : netGrowth > 0 ? '100.0' : '0.0';

  const deliveryRate = sent > 0 ? ((delivered / sent) * 100).toFixed(1) : '0.0';

  // Read percentage scales cleanly whether 1-on-1 (logs) or Community broadcast (group members)
  const communityPostInWindow = (data.campaigns || []).some(
    (c) => Boolean(c.targetGroupJid) && inRange(c.updatedAt || c.scheduledAt, startMs, endMs)
  );
  const readDenominator = communityPostInWindow
    ? Math.max(delivered, activeMembers, read)
    : delivered;
  const readRate =
    readDenominator > 0 ? Math.min(100, (read / readDenominator) * 100).toFixed(1) : '0.0';

  return {
    sent,
    successful: sent,
    delivered,
    read,
    failed,
    queuedCampaigns,
    deliveryRate,
    readRate,
    totalMembers,
    activeMembers,
    membersAdded,
    membersLeft,
    netGrowth,
    growthRate
  };
}

export function buildMessageActivitySeries(
  data: AppState,
  timeframe: AnalyticsTimeframe,
  now: Date = new Date()
): MessageActivityPoint[] {
  const buckets = buildTimeBuckets(timeframe, now);
  return buckets.map((bucket) => {
    const logs = (data.messageLogs || []).filter((l) => inRange(l.timestamp, bucket.startMs, bucket.endMs));
    const sent = logs.filter((l) => isSentStatus(l.status)).length;
    const delivered = logs.filter((l) => isDeliveredStatus(l.status)).length;
    const failed = logs.filter((l) => isFailedStatus(l.status)).length;
    const read = computeReadCountInRange(data, bucket.startMs, bucket.endMs);

    const delPct = sent > 0 ? ((delivered / sent) * 100).toFixed(1) : '0.0';
    const readDenom = Math.max(delivered, read);
    const readPct = readDenom > 0 ? Math.min(100, (read / readDenom) * 100).toFixed(1) : '0.0';

    const campaignTitle =
      logs.find((l) => l.campaignTitle)?.campaignTitle ||
      (sent > 0 ? 'Community Broadcast' : 'No dispatches');

    return {
      day: bucket.label,
      label: bucket.label,
      fullDay: bucket.fullDay,
      sent,
      delivered,
      read,
      failed,
      deliveredText: `${delivered} (${delPct}%)`,
      readText: `${read} (${readPct}%)`,
      campaign: campaignTitle,
      summary:
        sent > 0 || read > 0
          ? `${sent} sent, ${delivered} delivered, ${read} read`
          : 'No messages dispatched in this interval'
    };
  });
}

export function buildMemberActivitySeries(
  data: AppState,
  timeframe: AnalyticsTimeframe,
  now: Date = new Date()
): MemberActivityPoint[] {
  const buckets = buildTimeBuckets(timeframe, now);
  return buckets.map((bucket) => {
    const { added, left } = computeMemberChurnInRange(data, bucket.startMs, bucket.endMs);
    const net = added - left;
    return {
      day: bucket.label,
      label: bucket.label,
      fullDay: bucket.fullDay,
      net,
      added,
      left,
      activity:
        added > 0 || left > 0
          ? `${added} joined • ${left} left WhatsApp community`
          : 'No member join or leave events'
    };
  });
}

export function computeCampaignBreakdown(campaign: Campaign, data: AppState): {
  sent: number;
  delivered: number;
  read: number;
  deliveryRate: string | null;
  readRate: string | null;
} {
  const sent = campaign.sentCount ?? 0;
  const delivered = campaign.deliveredCount ?? 0;

  const uniqueReceipts = new Set<string>();
  for (const r of data.messageReceipts || []) {
    if (r.status !== 'read') continue;
    const matchesCampaign =
      r.campaignId === campaign.id ||
      (Boolean(campaign.whatsappMessageId) && r.whatsappMessageId === campaign.whatsappMessageId);
    if (matchesCampaign) {
      uniqueReceipts.add(normalizeDigits(r.participantPhone) || r.id);
    }
  }
  const read = Math.max(campaign.readCount ?? 0, uniqueReceipts.size);

  const deliveryRate = sent > 0 ? Math.min(100, (delivered / sent) * 100).toFixed(1) : null;

  let readRate: string | null = null;
  if (campaign.targetGroupJid) {
    const activeMembers = (data.members || []).filter(
      (m) => !m.isUnsubscribed && m.membershipStatus !== 'left_community'
    ).length;
    const audienceBase = Math.max(campaign.totalRecipients || 0, activeMembers, delivered, read);
    if (audienceBase > 0 && (delivered > 0 || read > 0)) {
      readRate = Math.min(100, (read / audienceBase) * 100).toFixed(1);
    }
  } else if (delivered > 0) {
    readRate = Math.min(100, (read / delivered) * 100).toFixed(1);
  }

  return { sent, delivered, read, deliveryRate, readRate };
}
