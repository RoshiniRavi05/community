import { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from './supabase';
import {
  AppState,
  Member,
  Campaign,
  MessageLog,
  AudienceSegment,
  SocialMediaPost,
  CampEvent,
  DiscountOffer,
  AutomationError,
  AntiSpamSettings,
  WhatsAppConfig,
  WhatsAppCommunityGroup,
  AuditLog,
  CareAlarm,
  CommunityEvent,
  MessageReceipt
} from './types';

type TableIdSnapshot = {
  members: string[];
  campaigns: string[];
  segments: string[];
  socialPosts: string[];
  camps: string[];
  discounts: string[];
  careAlarms: string[];
  communityGroups: string[];
};

const loadedSnapshots = new WeakMap<AppState, TableIdSnapshot>();

type DbRow = Record<string, any>;

function toMember(r: DbRow): Member {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    age: r.age ?? undefined,
    ageRange: r.age_range ?? undefined,
    gender: r.gender || 'prefer_not_to_say',
    location: r.location || '',
    interests: r.interests || [],
    preferredCategories: r.preferred_categories || [],
    dateAdded: r.date_added,
    dateLeft: r.date_left ?? undefined,
    verificationStatus: r.verification_status || 'unverified',
    membershipStatus: r.membership_status ?? undefined,
    consentStatus: r.consent_status || 'unspecified',
    consentTimestamp: r.consent_timestamp ?? undefined,
    preferredChannel: r.preferred_channel || 'whatsapp',
    lastMessageDate: r.last_message_date ?? undefined,
    nextEligiblePromoDate: r.next_eligible_promo_date ?? undefined,
    isUnsubscribed: Boolean(r.is_unsubscribed),
    campLocation: r.camp_location ?? undefined,
    preferredCamp: r.preferred_camp ?? undefined,
    communicationPreferences: r.communication_preferences ?? undefined,
    district: r.district ?? undefined,
    leadSource: r.lead_source ?? undefined,
    notes: r.notes ?? undefined
  };
}

function fromMember(m: Member): DbRow {
  return {
    id: m.id,
    name: m.name,
    phone: m.phone,
    age: m.age ?? null,
    age_range: m.ageRange ?? null,
    gender: m.gender || 'prefer_not_to_say',
    location: m.location || '',
    interests: m.interests || [],
    preferred_categories: m.preferredCategories || [],
    date_added: m.dateAdded || new Date().toISOString(),
    date_left: m.dateLeft ?? null,
    verification_status: m.verificationStatus || 'unverified',
    membership_status: m.membershipStatus || 'registered',
    consent_status: m.consentStatus || 'unspecified',
    consent_timestamp: m.consentTimestamp ?? null,
    preferred_channel: m.preferredChannel || 'whatsapp',
    last_message_date: m.lastMessageDate ?? null,
    next_eligible_promo_date: m.nextEligiblePromoDate ?? null,
    is_unsubscribed: Boolean(m.isUnsubscribed),
    camp_location: m.campLocation ?? null,
    preferred_camp: m.preferredCamp ?? null,
    communication_preferences: m.communicationPreferences || [],
    district: m.district ?? null,
    lead_source: m.leadSource ?? null,
    notes: m.notes ?? null,
    updated_at: new Date().toISOString()
  };
}

function toSegment(r: DbRow): AudienceSegment {
  return {
    id: r.id,
    name: r.name,
    description: r.description || '',
    filters: r.filters || {},
    memberCount: r.member_count ?? 0,
    createdAt: r.created_at
  };
}

function fromSegment(s: AudienceSegment): DbRow {
  return {
    id: s.id,
    name: s.name,
    description: s.description || '',
    filters: s.filters || {},
    member_count: s.memberCount ?? 0,
    created_at: s.createdAt || new Date().toISOString()
  };
}

const WHATSAPP_META_PREFIX = '<!--WHATSAPP_META:';
const WHATSAPP_META_REGEX = /\n?<!--WHATSAPP_META:([\s\S]*?)-->$/;

function decodeCampaignMeta(rawNotes?: string | null): {
  internalNotes?: string;
  poll?: Campaign['poll'];
  mediaFileName?: string;
  allowPromotionalOverride?: boolean;
} {
  if (!rawNotes) return {};
  const match = rawNotes.match(WHATSAPP_META_REGEX);
  if (!match) return { internalNotes: rawNotes };

  const cleanNotes = rawNotes.replace(WHATSAPP_META_REGEX, '').trim() || undefined;
  try {
    const parsed = JSON.parse(match[1]) as {
      poll?: Campaign['poll'];
      mediaFileName?: string;
      allowPromotionalOverride?: boolean;
    };
    return {
      internalNotes: cleanNotes,
      poll: parsed.poll,
      mediaFileName: parsed.mediaFileName,
      allowPromotionalOverride: parsed.allowPromotionalOverride
    };
  } catch {
    return { internalNotes: cleanNotes };
  }
}

function encodeCampaignMeta(
  internalNotes?: string,
  poll?: Campaign['poll'],
  mediaFileName?: string,
  allowPromotionalOverride?: boolean
): string | null {
  const cleanNotes = (internalNotes || '').replace(WHATSAPP_META_REGEX, '').trim();
  if (!poll && !mediaFileName && !allowPromotionalOverride) {
    return cleanNotes || null;
  }
  const metaJson = JSON.stringify({
    ...(poll ? { poll } : {}),
    ...(mediaFileName ? { mediaFileName } : {}),
    ...(allowPromotionalOverride ? { allowPromotionalOverride: true } : {})
  });
  return `${cleanNotes ? `${cleanNotes}\n` : ''}${WHATSAPP_META_PREFIX}${metaJson}-->`;
}

function toCampaign(r: DbRow): Campaign {
  const decoded = decodeCampaignMeta(r.internal_notes);
  return {
    id: r.id,
    title: r.title,
    message: r.message,
    category: r.category,
    mediaUrl: r.media_url ?? undefined,
    mediaType: r.media_type ?? 'none',
    mediaFileName: decoded.mediaFileName,
    poll: decoded.poll,
    linkPreviewUrl: r.link_preview_url ?? undefined,
    targetSegmentId: r.target_segment_id || 'seg_all',
    scheduledAt: r.scheduled_at,
    timezone: r.timezone || 'Asia/Kolkata',
    status: r.status,
    requiresApproval: Boolean(r.requires_approval),
    isDoctorApproved: Boolean(r.is_doctor_approved),
    approvedBy: r.approved_by ?? undefined,
    approvedAt: r.approved_at ?? undefined,
    internalNotes: decoded.internalNotes,
    allowPromotionalOverride: decoded.allowPromotionalOverride,
    totalRecipients: r.total_recipients ?? 0,
    sentCount: r.sent_count ?? 0,
    deliveredCount: r.delivered_count ?? 0,
    readCount: r.read_count ?? 0,
    failedCount: r.failed_count ?? 0,
    blockedCount: r.blocked_count ?? 0,
    cadence: r.cadence ?? 'none',
    cadenceIntervalDays: r.cadence_interval_days ?? undefined,
    cadenceOccurrences: r.cadence_occurrences ?? undefined,
    cadenceEndDate: r.cadence_end_date ?? undefined,
    parentCampaignId: r.parent_campaign_id ?? undefined,
    seriesIndex: r.series_index ?? undefined,
    whatsappMessageId: r.whatsapp_message_id ?? undefined,
    targetGroupJid: r.target_group_jid ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function fromCampaign(c: Campaign): DbRow {
  return {
    id: c.id,
    title: c.title,
    message: c.message,
    category: c.category,
    media_url: c.mediaUrl ?? null,
    media_type: c.mediaType ?? 'none',
    link_preview_url: c.linkPreviewUrl ?? null,
    target_segment_id: c.targetSegmentId || 'seg_all',
    scheduled_at: c.scheduledAt,
    timezone: c.timezone || 'Asia/Kolkata',
    status: c.status,
    requires_approval: Boolean(c.requiresApproval),
    is_doctor_approved: Boolean(c.isDoctorApproved),
    approved_by: c.approvedBy ?? null,
    approved_at: c.approvedAt ?? null,
    internal_notes: encodeCampaignMeta(c.internalNotes, c.poll, c.mediaFileName, c.allowPromotionalOverride),
    total_recipients: c.totalRecipients ?? 0,
    sent_count: c.sentCount ?? 0,
    delivered_count: c.deliveredCount ?? 0,
    read_count: c.readCount ?? 0,
    failed_count: c.failedCount ?? 0,
    blocked_count: c.blockedCount ?? 0,
    cadence: c.cadence ?? 'none',
    cadence_interval_days: c.cadenceIntervalDays ?? null,
    cadence_occurrences: c.cadenceOccurrences ?? null,
    cadence_end_date: c.cadenceEndDate ?? null,
    parent_campaign_id: c.parentCampaignId ?? null,
    series_index: c.seriesIndex ?? null,
    whatsapp_message_id: c.whatsappMessageId ?? null,
    target_group_jid: c.targetGroupJid ?? null,
    created_at: c.createdAt || new Date().toISOString(),
    updated_at: c.updatedAt || new Date().toISOString()
  };
}

function toMessageLog(r: DbRow): MessageLog {
  return {
    id: r.id,
    campaignId: r.campaign_id || '',
    campaignTitle: r.campaign_title,
    recipientId: r.recipient_id || '',
    recipientName: r.recipient_name,
    recipientPhone: r.recipient_phone,
    messageText: r.message_text,
    mediaUrl: r.media_url ?? undefined,
    status: r.status,
    errorReason: r.error_reason ?? undefined,
    whatsappMessageId: r.whatsapp_message_id ?? undefined,
    timestamp: r.timestamp,
    deliveredAt: r.delivered_at ?? undefined,
    readAt: r.read_at ?? undefined
  };
}

function fromMessageLog(l: MessageLog): DbRow {
  return {
    id: l.id,
    campaign_id: l.campaignId || null,
    campaign_title: l.campaignTitle,
    recipient_id: l.recipientId || null,
    recipient_name: l.recipientName,
    recipient_phone: l.recipientPhone,
    message_text: l.messageText,
    media_url: l.mediaUrl ?? null,
    status: l.status,
    error_reason: l.errorReason ?? null,
    whatsapp_message_id: l.whatsappMessageId ?? null,
    timestamp: l.timestamp || new Date().toISOString(),
    delivered_at: l.deliveredAt ?? null,
    read_at: l.readAt ?? null
  };
}

function toSocialPost(r: DbRow): SocialMediaPost {
  return {
    id: r.id,
    platform: r.platform,
    postType: r.post_type ?? undefined,
    sharingStatus: r.sharing_status ?? undefined,
    title: r.title,
    url: r.url,
    thumbnailUrl: r.thumbnail_url || '',
    authorHandle: r.author_handle || '',
    viewsCount: r.views_count ?? undefined,
    likesCount: r.likes_count ?? undefined,
    caption: r.caption || '',
    category: r.category || '',
    publicationDate: r.publication_date ?? undefined,
    suggestedBroadcastText: r.suggested_broadcast_text ?? undefined,
    dateAdded: r.date_added
  };
}

function fromSocialPost(s: SocialMediaPost): DbRow {
  return {
    id: s.id,
    platform: s.platform,
    post_type: s.postType ?? null,
    sharing_status: s.sharingStatus ?? 'not_shared',
    title: s.title,
    url: s.url,
    thumbnail_url: s.thumbnailUrl || '',
    author_handle: s.authorHandle || '',
    views_count: s.viewsCount ?? null,
    likes_count: s.likesCount ?? null,
    caption: s.caption || '',
    category: s.category || '',
    publication_date: s.publicationDate ?? null,
    suggested_broadcast_text: s.suggestedBroadcastText ?? null,
    date_added: s.dateAdded || new Date().toISOString()
  };
}

function toCampEvent(r: DbRow): CampEvent {
  return {
    id: r.id,
    title: r.title,
    subtitle: r.subtitle || '',
    category: r.category || 'wellness',
    startDate: r.start_date,
    endDate: r.end_date,
    startTime: r.start_time ?? undefined,
    endTime: r.end_time ?? undefined,
    venue: r.venue,
    area: r.area ?? undefined,
    ageGroup: r.age_group || '',
    fee: r.fee || 'Free',
    maxCapacity: r.max_capacity ?? 30,
    registeredCount: r.registered_count ?? 0,
    status: r.status || 'upcoming',
    registrationDeadline: r.registration_deadline || '',
    registrationLink: r.registration_link ?? undefined,
    eligibilityCriteria: r.eligibility_criteria ?? undefined,
    promotionalImageUrl: r.promotional_image_url ?? undefined,
    description: r.description || ''
  };
}

function fromCampEvent(c: CampEvent): DbRow {
  return {
    id: c.id,
    title: c.title,
    subtitle: c.subtitle || '',
    category: c.category || 'wellness',
    start_date: c.startDate,
    end_date: c.endDate,
    start_time: c.startTime ?? null,
    end_time: c.endTime ?? null,
    venue: c.venue,
    area: c.area ?? null,
    age_group: c.ageGroup || '',
    fee: c.fee || 'Free',
    max_capacity: c.maxCapacity ?? 30,
    registered_count: c.registeredCount ?? 0,
    status: c.status || 'upcoming',
    registration_deadline: c.registrationDeadline || '',
    registration_link: c.registrationLink ?? null,
    eligibility_criteria: c.eligibilityCriteria ?? null,
    promotional_image_url: c.promotionalImageUrl ?? null,
    description: c.description || ''
  };
}

function toDiscount(r: DbRow): DiscountOffer {
  return {
    id: r.id,
    title: r.title,
    code: r.code,
    discountType: r.discount_type || 'percentage',
    discountValue: Number(r.discount_value),
    validUntil: r.valid_until,
    minPurchase: r.min_purchase !== null && r.min_purchase !== undefined ? Number(r.min_purchase) : undefined,
    eligibleSegment: r.eligible_segment || 'all',
    usageLimit: r.usage_limit ?? 100,
    usedCount: r.used_count ?? 0,
    status: r.status || 'active',
    description: r.description || ''
  };
}

function fromDiscount(d: DiscountOffer): DbRow {
  return {
    id: d.id,
    title: d.title,
    code: d.code,
    discount_type: d.discountType || 'percentage',
    discount_value: d.discountValue,
    valid_until: d.validUntil,
    min_purchase: d.minPurchase ?? 0,
    eligible_segment: d.eligibleSegment || 'all',
    usage_limit: d.usageLimit ?? 100,
    used_count: d.usedCount ?? 0,
    status: d.status || 'active',
    description: d.description || ''
  };
}

function toAutomationError(r: DbRow): AutomationError {
  return {
    id: r.id,
    timestamp: r.timestamp,
    severity: r.severity || 'medium',
    component: r.component,
    errorMessage: r.error_message,
    details: r.details ?? undefined,
    campaignId: r.campaign_id ?? undefined,
    resolved: Boolean(r.resolved)
  };
}

function fromAutomationError(e: AutomationError): DbRow {
  return {
    id: e.id,
    timestamp: e.timestamp || new Date().toISOString(),
    severity: e.severity || 'medium',
    component: e.component,
    error_message: e.errorMessage,
    details: e.details ?? null,
    campaign_id: e.campaignId ?? null,
    resolved: Boolean(e.resolved)
  };
}

function toSettings(r: DbRow): AntiSpamSettings {
  return {
    maxPromotionalPerDay: r.max_promotional_per_day ?? 1,
    maxPromotionalPerWeek: r.max_promotional_per_week ?? 2,
    minIntervalHours: r.min_interval_hours ?? 48,
    quietHoursEnabled: Boolean(r.quiet_hours_enabled),
    quietHoursStart: r.quiet_hours_start || '21:00',
    quietHoursEnd: r.quiet_hours_end || '08:00',
    allowedSendDays: r.allowed_send_days || [1, 2, 3, 4, 5, 6],
    duplicatePreventionHours: r.duplicate_prevention_hours ?? 48,
    optOutKeywords: r.opt_out_keywords || ['STOP', 'UNSUBSCRIBE', 'CANCEL', 'END', 'OPTOUT'],
    emergencyPauseActive: Boolean(r.emergency_pause_active)
  };
}

function fromSettings(s: AntiSpamSettings): DbRow {
  return {
    id: 'primary',
    max_promotional_per_day: s.maxPromotionalPerDay,
    max_promotional_per_week: s.maxPromotionalPerWeek,
    min_interval_hours: s.minIntervalHours,
    quiet_hours_enabled: s.quietHoursEnabled,
    quiet_hours_start: s.quietHoursStart,
    quiet_hours_end: s.quietHoursEnd,
    allowed_send_days: s.allowedSendDays,
    duplicate_prevention_hours: s.duplicatePreventionHours,
    opt_out_keywords: s.optOutKeywords,
    emergency_pause_active: s.emergencyPauseActive,
    updated_at: new Date().toISOString()
  };
}

function toCommunityGroup(r: DbRow): WhatsAppCommunityGroup {
  return {
    id: r.id,
    name: r.name,
    description: r.description ?? undefined,
    inviteLink: r.invite_link,
    groupJid: r.group_jid ?? undefined,
    category: r.category || 'general',
    targetAudience: r.target_audience ?? undefined,
    memberCount: r.member_count ?? 0,
    isPrimary: Boolean(r.is_primary)
  };
}

function fromCommunityGroup(g: WhatsAppCommunityGroup): DbRow {
  return {
    id: g.id,
    name: g.name,
    description: g.description ?? null,
    invite_link: g.inviteLink,
    group_jid: g.groupJid ?? null,
    category: g.category || 'general',
    target_audience: g.targetAudience ?? null,
    member_count: g.memberCount ?? 0,
    is_primary: Boolean(g.isPrimary),
    updated_at: new Date().toISOString()
  };
}

function toWhatsAppConfig(r: DbRow, groups: WhatsAppCommunityGroup[]): WhatsAppConfig {
  return {
    phoneNumberId: r.phone_number_id || '',
    businessAccountId: r.business_account_id || '',
    apiAccessToken: r.api_access_token || '',
    webhookVerifyToken: r.webhook_verify_token || '',
    connectionStatus: r.connection_status || 'disconnected',
    qualityScore: r.quality_score || 'GREEN',
    dailyLimit: r.daily_limit ?? 1000,
    usedToday: r.used_today ?? 0,
    integrationMode: r.integration_mode ?? 'community_group',
    communityName: r.community_name ?? 'CommUnity Health & Operations',
    mainInviteLink: r.main_invite_link ?? '',
    communityGroups: groups,
    defaultDispatchMethod: r.default_dispatch_method ?? 'whatsapp_web',
    targetGroupJid: r.target_group_jid ?? undefined,
    workerStatus: r.worker_status ?? 'disconnected'
  };
}

function fromWhatsAppConfig(w: WhatsAppConfig): DbRow {
  return {
    id: 'primary',
    phone_number_id: w.phoneNumberId || '',
    business_account_id: w.businessAccountId || '',
    api_access_token: w.apiAccessToken || '',
    webhook_verify_token: w.webhookVerifyToken || '',
    connection_status: w.connectionStatus || 'disconnected',
    quality_score: w.qualityScore || 'GREEN',
    daily_limit: w.dailyLimit ?? 1000,
    used_today: w.usedToday ?? 0,
    integration_mode: w.integrationMode ?? 'community_group',
    community_name: w.communityName ?? 'CommUnity Health & Operations',
    main_invite_link: w.mainInviteLink ?? '',
    default_dispatch_method: w.defaultDispatchMethod ?? 'whatsapp_web',
    target_group_jid: w.targetGroupJid ?? null,
    worker_status: w.workerStatus ?? 'disconnected',
    updated_at: new Date().toISOString()
  };
}

function toCareAlarm(r: DbRow): CareAlarm {
  return {
    id: r.id,
    title: r.title,
    alarmType: r.alarm_type || 'medicine',
    time: r.time,
    label: r.label,
    customMessage: r.custom_message,
    isActive: Boolean(r.is_active),
    targetAgeMin: r.target_age_min ?? 50,
    targetAgeMax: r.target_age_max ?? undefined,
    targetAudienceLabel: r.target_audience_label || 'Elderly Community (50+ yrs)',
    repeatDays: r.repeat_days || ['Daily'],
    audioTone: r.audio_tone ?? 'gentle_chime',
    lastTriggeredAt: r.last_triggered_at ?? undefined,
    totalDeliveredCount: r.total_delivered_count ?? 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function fromCareAlarm(a: CareAlarm): DbRow {
  return {
    id: a.id,
    title: a.title,
    alarm_type: a.alarmType || 'medicine',
    time: a.time,
    label: a.label,
    custom_message: a.customMessage,
    is_active: Boolean(a.isActive),
    target_age_min: a.targetAgeMin ?? 50,
    target_age_max: a.targetAgeMax ?? null,
    target_audience_label: a.targetAudienceLabel || 'Elderly Community (50+ yrs)',
    repeat_days: a.repeatDays || ['Daily'],
    audio_tone: a.audioTone ?? 'gentle_chime',
    last_triggered_at: a.lastTriggeredAt ?? null,
    total_delivered_count: a.totalDeliveredCount ?? 0,
    created_at: a.createdAt || new Date().toISOString(),
    updated_at: a.updatedAt || new Date().toISOString()
  };
}

function toAuditLog(r: DbRow): AuditLog {
  return {
    id: r.id,
    timestamp: r.timestamp,
    adminUser: r.admin_user,
    action: r.action,
    details: r.details,
    ipAddress: r.ip_address ?? undefined
  };
}

function fromAuditLog(a: AuditLog): DbRow {
  return {
    id: a.id,
    timestamp: a.timestamp || new Date().toISOString(),
    admin_user: a.adminUser,
    action: a.action,
    details: a.details,
    ip_address: a.ipAddress ?? null
  };
}

function toCommunityEvent(r: DbRow): CommunityEvent {
  return {
    id: r.id,
    memberPhone: r.member_phone,
    memberName: r.member_name ?? undefined,
    groupJid: r.group_jid,
    eventType: r.event_type,
    source: r.source ?? 'baileys_worker',
    timestamp: r.timestamp
  };
}

function fromCommunityEvent(e: CommunityEvent): DbRow {
  return {
    id: e.id,
    member_phone: e.memberPhone,
    member_name: e.memberName ?? null,
    group_jid: e.groupJid,
    event_type: e.eventType,
    source: e.source ?? 'baileys_worker',
    timestamp: e.timestamp || new Date().toISOString()
  };
}

function toMessageReceipt(r: DbRow): MessageReceipt {
  return {
    id: r.id,
    campaignId: r.campaign_id ?? undefined,
    whatsappMessageId: r.whatsapp_message_id,
    participantPhone: r.participant_phone,
    status: r.status,
    timestamp: r.timestamp
  };
}

function fromMessageReceipt(r: MessageReceipt): DbRow {
  return {
    id: r.id,
    campaign_id: r.campaignId ?? null,
    whatsapp_message_id: r.whatsappMessageId,
    participant_phone: r.participantPhone,
    status: r.status,
    timestamp: r.timestamp || new Date().toISOString()
  };
}

async function upsertTable(client: SupabaseClient, table: string, rows: DbRow[], onConflict = 'id') {
  if (rows.length === 0) return;
  const { error } = await client.from(table).upsert(rows, { onConflict });
  if (error) {
    console.error(`[Supabase] Upsert error on "${table}":`, error.message);
  }
}

async function deleteRemovedIds(client: SupabaseClient, table: string, previousIds: string[], currentIds: string[]) {
  const currentSet = new Set(currentIds);
  const removed = previousIds.filter(id => !currentSet.has(id));
  if (removed.length === 0) return;
  const { error } = await client.from(table).delete().in('id', removed);
  if (error) {
    console.error(`[Supabase] Delete error on "${table}":`, error.message);
  }
}

function snapshotStateIds(state: AppState): TableIdSnapshot {
  return {
    members: state.members.map(m => m.id),
    campaigns: state.campaigns.map(c => c.id),
    segments: state.segments.map(s => s.id),
    socialPosts: state.socialPosts.map(p => p.id),
    camps: state.camps.map(c => c.id),
    discounts: state.discounts.map(d => d.id),
    careAlarms: (state.careAlarms || []).map(a => a.id),
    communityGroups: (state.whatsappConfig.communityGroups || []).map(g => g.id)
  };
}

export function isSupabaseStoreAvailable(): boolean {
  return getSupabaseAdmin() !== null;
}

/**
 * Loads full application state from Supabase PostgreSQL.
 * If the database has never been initialized yet (no settings row and empty core tables),
 * seeds it once using createSeedState().
 */
export async function loadStateFromSupabase(createSeedState: () => AppState): Promise<AppState> {
  const client = getSupabaseAdmin();
  if (!client) {
    throw new Error('Supabase admin client is not configured');
  }

  const [
    membersRes,
    segmentsRes,
    campaignsRes,
    logsRes,
    socialRes,
    campsRes,
    discountsRes,
    errorsRes,
    settingsRes,
    waConfigRes,
    waGroupsRes,
    alarmsRes,
    auditRes,
    eventsRes,
    receiptsRes
  ] = await Promise.all([
    client.from('members').select('*').order('date_added', { ascending: false }),
    client.from('audience_segments').select('*').order('created_at', { ascending: true }),
    client.from('campaigns').select('*').order('scheduled_at', { ascending: false }),
    client.from('message_logs').select('*').order('timestamp', { ascending: false }).limit(500),
    client.from('social_media_posts').select('*').order('date_added', { ascending: false }),
    client.from('camps_and_events').select('*').order('start_date', { ascending: false }),
    client.from('discount_offers').select('*').order('created_at', { ascending: false }),
    client.from('automation_errors').select('*').order('timestamp', { ascending: false }).limit(100),
    client.from('app_settings').select('*').eq('id', 'primary').maybeSingle(),
    client.from('whatsapp_config').select('*').eq('id', 'primary').maybeSingle(),
    client.from('whatsapp_community_groups').select('*').order('is_primary', { ascending: false }),
    client.from('care_alarms').select('*').order('time', { ascending: true }),
    client.from('audit_logs').select('*').order('timestamp', { ascending: false }).limit(200),
    client.from('community_events').select('*').order('timestamp', { ascending: false }).limit(500),
    client.from('message_receipts').select('*').order('timestamp', { ascending: false }).limit(1000)
  ]);

  const queryErrors = [
    membersRes.error,
    campaignsRes.error,
    settingsRes.error,
    waConfigRes.error
  ].filter(Boolean);
  if (queryErrors.length > 0) {
    throw new Error(`Supabase query failed: ${queryErrors.map(e => e?.message).join('; ')}`);
  }

  const isBrandNewDatabase =
    !settingsRes.data &&
    (membersRes.data?.length ?? 0) === 0 &&
    (campaignsRes.data?.length ?? 0) === 0;

  if (isBrandNewDatabase) {
    const seed = createSeedState();
    await saveStateToSupabase(seed);
    loadedSnapshots.set(seed, snapshotStateIds(seed));
    return seed;
  }

  const seedFallback = createSeedState();
  const groups = (waGroupsRes.data || []).map(toCommunityGroup);
  const state: AppState = {
    members: (membersRes.data || []).map(toMember),
    segments: (segmentsRes.data || []).map(toSegment),
    campaigns: (campaignsRes.data || []).map(toCampaign),
    messageLogs: (logsRes.data || []).map(toMessageLog),
    socialPosts: (socialRes.data || []).map(toSocialPost),
    camps: (campsRes.data || []).map(toCampEvent),
    discounts: (discountsRes.data || []).map(toDiscount),
    errors: (errorsRes.data || []).map(toAutomationError),
    antiSpamSettings: settingsRes.data ? toSettings(settingsRes.data) : seedFallback.antiSpamSettings,
    whatsappConfig: waConfigRes.data
      ? toWhatsAppConfig(waConfigRes.data, groups)
      : seedFallback.whatsappConfig,
    careAlarms: (alarmsRes.data || []).map(toCareAlarm),
    auditLogs: (auditRes.data || []).map(toAuditLog),
    communityEvents: (eventsRes.data || []).map(toCommunityEvent),
    messageReceipts: (receiptsRes.data || []).map(toMessageReceipt)
  };

  loadedSnapshots.set(state, snapshotStateIds(state));
  return state;
}

/**
 * Persists mutated AppState back to Supabase PostgreSQL.
 * Deletes only IDs that existed in the loaded snapshot and were explicitly removed.
 */
export async function saveStateToSupabase(state: AppState): Promise<void> {
  const client = getSupabaseAdmin();
  if (!client) {
    throw new Error('Supabase admin client is not configured');
  }

  const prev = loadedSnapshots.get(state);
  const currentIds = snapshotStateIds(state);

  if (prev) {
    await Promise.all([
      deleteRemovedIds(client, 'members', prev.members, currentIds.members),
      deleteRemovedIds(client, 'campaigns', prev.campaigns, currentIds.campaigns),
      deleteRemovedIds(client, 'audience_segments', prev.segments, currentIds.segments),
      deleteRemovedIds(client, 'social_media_posts', prev.socialPosts, currentIds.socialPosts),
      deleteRemovedIds(client, 'camps_and_events', prev.camps, currentIds.camps),
      deleteRemovedIds(client, 'discount_offers', prev.discounts, currentIds.discounts),
      deleteRemovedIds(client, 'care_alarms', prev.careAlarms, currentIds.careAlarms),
      deleteRemovedIds(client, 'whatsapp_community_groups', prev.communityGroups, currentIds.communityGroups)
    ]);
  }

  await Promise.all([
    upsertTable(client, 'members', state.members.map(fromMember)),
    upsertTable(client, 'audience_segments', state.segments.map(fromSegment)),
    upsertTable(client, 'campaigns', state.campaigns.map(fromCampaign)),
    upsertTable(client, 'message_logs', state.messageLogs.slice(0, 500).map(fromMessageLog)),
    upsertTable(client, 'social_media_posts', state.socialPosts.map(fromSocialPost)),
    upsertTable(client, 'camps_and_events', state.camps.map(fromCampEvent)),
    upsertTable(client, 'discount_offers', state.discounts.map(fromDiscount)),
    upsertTable(client, 'automation_errors', state.errors.slice(0, 100).map(fromAutomationError)),
    upsertTable(client, 'app_settings', [fromSettings(state.antiSpamSettings)]),
    upsertTable(client, 'whatsapp_config', [fromWhatsAppConfig(state.whatsappConfig)]),
    upsertTable(
      client,
      'whatsapp_community_groups',
      (state.whatsappConfig.communityGroups || []).map(fromCommunityGroup)
    ),
    upsertTable(client, 'care_alarms', (state.careAlarms || []).map(fromCareAlarm)),
    upsertTable(client, 'audit_logs', state.auditLogs.slice(0, 200).map(fromAuditLog)),
    upsertTable(client, 'community_events', (state.communityEvents || []).slice(0, 500).map(fromCommunityEvent)),
    upsertTable(client, 'message_receipts', (state.messageReceipts || []).slice(0, 1000).map(fromMessageReceipt))
  ]);

  loadedSnapshots.set(state, currentIds);
}

/**
 * Inserts a single audit log row directly into Supabase without rewriting other tables.
 */
export async function insertAuditLogSupabase(log: AuditLog): Promise<void> {
  const client = getSupabaseAdmin();
  if (!client) return;
  await upsertTable(client, 'audit_logs', [fromAuditLog(log)]);
}

/**
 * Atomically claims a Doctor-approved campaign for dispatch using a conditional SQL update.
 * Prevents concurrent scheduler ticks or double clicks from dispatching the same campaign twice.
 */
export async function claimCampaignSupabase(
  campaignId: string,
  allowedStatuses: string[] = ['scheduled'],
  scheduledAtOverride?: string
): Promise<boolean> {
  const client = getSupabaseAdmin();
  if (!client) return false;

  const updatePayload: Record<string, unknown> = {
    status: 'processing',
    updated_at: new Date().toISOString()
  };
  if (scheduledAtOverride) {
    updatePayload.scheduled_at = scheduledAtOverride;
    updatePayload.requires_approval = false;
  }

  const { data, error } = await client
    .from('campaigns')
    .update(updatePayload)
    .eq('id', campaignId)
    .eq('is_doctor_approved', true)
    .in('status', allowedStatuses)
    .select('id');

  if (error) {
    throw new Error(`Supabase atomic claim failed: ${error.message}`);
  }
  return Boolean(data && data.length === 1);
}

/**
 * Saves only a single campaign outcome plus its newly generated logs/errors
 * without overwriting concurrent updates to other campaigns.
 */
export async function persistCampaignDispatchSupabase(
  campaign: Campaign,
  newLogs: MessageLog[],
  newErrors: AutomationError[],
  updatedMembers: Member[] = []
): Promise<void> {
  const client = getSupabaseAdmin();
  if (!client) return;

  await Promise.all([
    upsertTable(client, 'campaigns', [fromCampaign(campaign)]),
    newLogs.length > 0 ? upsertTable(client, 'message_logs', newLogs.map(fromMessageLog)) : Promise.resolve(),
    newErrors.length > 0 ? upsertTable(client, 'automation_errors', newErrors.map(fromAutomationError)) : Promise.resolve(),
    updatedMembers.length > 0 ? upsertTable(client, 'members', updatedMembers.map(fromMember)) : Promise.resolve()
  ]);
}
