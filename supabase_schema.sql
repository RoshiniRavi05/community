-- =========================================================================
-- WHATSAPP COMMUNITY MANAGEMENT PLATFORM - SUPABASE POSTGRESQL SCHEMA
-- Production schema supporting AppState, Baileys Community Bridge,
-- Doctor Approval Gating, Live Join/Leave Events, and Read Receipts.
-- Safe to run on a fresh Supabase database.
-- =========================================================================

-- 1. COMMUNITY MEMBERS TABLE
CREATE TABLE IF NOT EXISTS public.members (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    age INTEGER,
    age_range TEXT,
    gender TEXT CHECK (gender IN ('male', 'female', 'other', 'prefer_not_to_say')) DEFAULT 'prefer_not_to_say',
    location TEXT DEFAULT '',
    interests TEXT[] DEFAULT '{}',
    preferred_categories TEXT[] DEFAULT '{}',
    date_added TIMESTAMPTZ DEFAULT NOW(),
    date_left TIMESTAMPTZ,
    verification_status TEXT CHECK (verification_status IN ('verified', 'unverified', 'pending')) DEFAULT 'unverified',
    membership_status TEXT CHECK (membership_status IN ('registered', 'invitation_sent', 'joined_community', 'not_joined', 'left_community', 'unverified')) DEFAULT 'registered',
    consent_status TEXT CHECK (consent_status IN ('opted_in', 'opted_out', 'unspecified')) DEFAULT 'unspecified',
    consent_timestamp TIMESTAMPTZ,
    preferred_channel TEXT CHECK (preferred_channel IN ('whatsapp', 'sms', 'email')) DEFAULT 'whatsapp',
    last_message_date TIMESTAMPTZ,
    next_eligible_promo_date TIMESTAMPTZ,
    is_unsubscribed BOOLEAN DEFAULT FALSE,
    camp_location TEXT,
    preferred_camp TEXT,
    communication_preferences TEXT[] DEFAULT '{}',
    district TEXT,
    lead_source TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_members_phone ON public.members(phone);
CREATE INDEX IF NOT EXISTS idx_members_consent ON public.members(consent_status, is_unsubscribed);
CREATE INDEX IF NOT EXISTS idx_members_membership ON public.members(membership_status);

-- 2. AUDIENCE SEGMENTS TABLE
CREATE TABLE IF NOT EXISTS public.audience_segments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    filters JSONB NOT NULL DEFAULT '{}'::jsonb,
    member_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. CAMPAIGNS TABLE
CREATE TABLE IF NOT EXISTS public.campaigns (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN (
        'announcement', 'camp_event', 'event_reminder',
        'reel_video', 'discount_offer', 'registration_deadline', 'general_update'
    )),
    media_url TEXT,
    media_type TEXT CHECK (media_type IN ('image', 'video', 'document', 'none')) DEFAULT 'none',
    link_preview_url TEXT,
    target_segment_id TEXT NOT NULL DEFAULT 'seg_all',
    scheduled_at TIMESTAMPTZ NOT NULL,
    timezone TEXT DEFAULT 'Asia/Kolkata',
    status TEXT CHECK (status IN (
        'draft', 'pending_approval', 'scheduled', 'processing',
        'completed', 'partially_failed', 'failed', 'cancelled'
    )) DEFAULT 'draft',
    requires_approval BOOLEAN DEFAULT TRUE,
    is_doctor_approved BOOLEAN DEFAULT FALSE,
    approved_by TEXT,
    approved_at TIMESTAMPTZ,
    internal_notes TEXT,
    total_recipients INTEGER DEFAULT 0,
    sent_count INTEGER DEFAULT 0,
    delivered_count INTEGER DEFAULT 0,
    read_count INTEGER DEFAULT 0,
    failed_count INTEGER DEFAULT 0,
    blocked_count INTEGER DEFAULT 0,
    cadence TEXT DEFAULT 'none',
    cadence_interval_days INTEGER,
    cadence_occurrences INTEGER,
    cadence_end_date TIMESTAMPTZ,
    parent_campaign_id TEXT,
    series_index INTEGER,
    whatsapp_message_id TEXT,
    target_group_jid TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_campaigns_status_scheduled ON public.campaigns(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_campaigns_doctor_approved ON public.campaigns(is_doctor_approved);
CREATE INDEX IF NOT EXISTS idx_campaigns_wamid ON public.campaigns(whatsapp_message_id);

-- 4. MESSAGE DELIVERY LOGS TABLE
CREATE TABLE IF NOT EXISTS public.message_logs (
    id TEXT PRIMARY KEY,
    campaign_id TEXT,
    campaign_title TEXT NOT NULL,
    recipient_id TEXT,
    recipient_name TEXT NOT NULL,
    recipient_phone TEXT NOT NULL,
    message_text TEXT NOT NULL,
    media_url TEXT,
    status TEXT CHECK (status IN (
        'scheduled', 'queued', 'sent', 'delivered', 'read',
        'failed', 'blocked_spam', 'blocked_quiet_hours', 'blocked_optout'
    )) NOT NULL,
    error_reason TEXT,
    whatsapp_message_id TEXT,
    timestamp TIMESTAMPTZ DEFAULT NOW(),
    delivered_at TIMESTAMPTZ,
    read_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_logs_recipient_timestamp ON public.message_logs(recipient_phone, timestamp);
CREATE INDEX IF NOT EXISTS idx_logs_campaign ON public.message_logs(campaign_id);
CREATE INDEX IF NOT EXISTS idx_logs_wamid ON public.message_logs(whatsapp_message_id);

-- 5. SOCIAL MEDIA POSTS TABLE
CREATE TABLE IF NOT EXISTS public.social_media_posts (
    id TEXT PRIMARY KEY,
    platform TEXT CHECK (platform IN ('instagram', 'youtube')) NOT NULL,
    post_type TEXT CHECK (post_type IN ('reel', 'post', 'short')),
    sharing_status TEXT CHECK (sharing_status IN ('not_shared', 'scheduled', 'pending_approval', 'shared_to_community')) DEFAULT 'not_shared',
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    thumbnail_url TEXT DEFAULT '',
    author_handle TEXT DEFAULT '',
    views_count TEXT,
    likes_count TEXT,
    caption TEXT DEFAULT '',
    category TEXT DEFAULT '',
    publication_date TEXT,
    suggested_broadcast_text TEXT,
    date_added TIMESTAMPTZ DEFAULT NOW()
);

-- 6. CAMPS & WORKSHOPS TABLE
CREATE TABLE IF NOT EXISTS public.camps_and_events (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    subtitle TEXT DEFAULT '',
    category TEXT CHECK (category IN ('sports', 'coding', 'art', 'science', 'wellness')) DEFAULT 'wellness',
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    venue TEXT NOT NULL,
    area TEXT,
    age_group TEXT DEFAULT '',
    fee TEXT DEFAULT 'Free',
    max_capacity INTEGER NOT NULL DEFAULT 30,
    registered_count INTEGER NOT NULL DEFAULT 0,
    status TEXT CHECK (status IN ('draft', 'upcoming', 'registration_open', 'full', 'ongoing', 'completed', 'cancelled')) DEFAULT 'upcoming',
    registration_deadline TEXT DEFAULT '',
    registration_link TEXT,
    eligibility_criteria TEXT,
    promotional_image_url TEXT,
    description TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. DISCOUNTS & OFFERS TABLE
CREATE TABLE IF NOT EXISTS public.discount_offers (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    discount_type TEXT CHECK (discount_type IN ('percentage', 'fixed')) DEFAULT 'percentage',
    discount_value NUMERIC NOT NULL,
    valid_until TEXT NOT NULL,
    min_purchase NUMERIC DEFAULT 0,
    eligible_segment TEXT DEFAULT 'all',
    usage_limit INTEGER DEFAULT 100,
    used_count INTEGER DEFAULT 0,
    status TEXT CHECK (status IN ('active', 'scheduled', 'expired')) DEFAULT 'active',
    description TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. AUTOMATION ERRORS MONITOR TABLE
CREATE TABLE IF NOT EXISTS public.automation_errors (
    id TEXT PRIMARY KEY,
    timestamp TIMESTAMPTZ DEFAULT NOW(),
    severity TEXT CHECK (severity IN ('high', 'medium', 'low')) DEFAULT 'medium',
    component TEXT NOT NULL,
    error_message TEXT NOT NULL,
    details TEXT,
    campaign_id TEXT,
    resolved BOOLEAN DEFAULT FALSE
);

-- 9. ANTI-SPAM & FREQUENCY SETTINGS TABLE
CREATE TABLE IF NOT EXISTS public.app_settings (
    id TEXT PRIMARY KEY DEFAULT 'primary',
    max_promotional_per_day INTEGER DEFAULT 1,
    max_promotional_per_week INTEGER DEFAULT 2,
    min_interval_hours INTEGER DEFAULT 48,
    quiet_hours_enabled BOOLEAN DEFAULT TRUE,
    quiet_hours_start TEXT DEFAULT '21:00',
    quiet_hours_end TEXT DEFAULT '08:00',
    allowed_send_days INTEGER[] DEFAULT '{1,2,3,4,5,6}',
    duplicate_prevention_hours INTEGER DEFAULT 48,
    opt_out_keywords TEXT[] DEFAULT '{"STOP","UNSUBSCRIBE","CANCEL","END","OPTOUT"}',
    emergency_pause_active BOOLEAN DEFAULT FALSE,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. WHATSAPP INTEGRATION CONFIG TABLE
CREATE TABLE IF NOT EXISTS public.whatsapp_config (
    id TEXT PRIMARY KEY DEFAULT 'primary',
    phone_number_id TEXT DEFAULT '',
    business_account_id TEXT DEFAULT '',
    api_access_token TEXT DEFAULT '',
    webhook_verify_token TEXT DEFAULT '',
    connection_status TEXT CHECK (connection_status IN ('connected', 'disconnected', 'testing')) DEFAULT 'disconnected',
    quality_score TEXT CHECK (quality_score IN ('GREEN', 'YELLOW', 'RED')) DEFAULT 'GREEN',
    daily_limit INTEGER DEFAULT 1000,
    used_today INTEGER DEFAULT 0,
    integration_mode TEXT DEFAULT 'community_group',
    community_name TEXT DEFAULT 'CommUnity Health & Operations',
    main_invite_link TEXT DEFAULT '',
    default_dispatch_method TEXT DEFAULT 'whatsapp_web',
    target_group_jid TEXT,
    worker_status TEXT CHECK (worker_status IN ('connected', 'qr_ready', 'disconnected')) DEFAULT 'disconnected',
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 11. WHATSAPP COMMUNITY GROUPS TABLE
CREATE TABLE IF NOT EXISTS public.whatsapp_community_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    invite_link TEXT NOT NULL,
    group_jid TEXT,
    category TEXT DEFAULT 'general',
    target_audience TEXT,
    member_count INTEGER DEFAULT 0,
    is_primary BOOLEAN DEFAULT FALSE,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 12. SENIOR CARE & MEDICINE ALARMS TABLE
CREATE TABLE IF NOT EXISTS public.care_alarms (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    alarm_type TEXT CHECK (alarm_type IN ('medicine', 'meal_diet', 'hydration', 'vitals_check', 'custom')) DEFAULT 'medicine',
    time TEXT NOT NULL,
    label TEXT NOT NULL,
    custom_message TEXT NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    target_age_min INTEGER DEFAULT 50,
    target_age_max INTEGER,
    target_audience_label TEXT DEFAULT 'Elderly Community (50+ yrs)',
    repeat_days TEXT[] DEFAULT '{"Daily"}',
    audio_tone TEXT DEFAULT 'gentle_chime',
    last_triggered_at TIMESTAMPTZ,
    total_delivered_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 13. AUDIT LOGS TABLE
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id TEXT PRIMARY KEY,
    timestamp TIMESTAMPTZ DEFAULT NOW(),
    admin_user TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT NOT NULL,
    ip_address TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON public.audit_logs(timestamp DESC);

-- 14. LIVE COMMUNITY JOIN / LEAVE EVENTS TABLE
CREATE TABLE IF NOT EXISTS public.community_events (
    id TEXT PRIMARY KEY,
    member_phone TEXT NOT NULL,
    member_name TEXT,
    group_jid TEXT NOT NULL,
    event_type TEXT CHECK (event_type IN ('joined', 'left')) NOT NULL,
    source TEXT DEFAULT 'baileys_worker',
    timestamp TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_events_timestamp ON public.community_events(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_community_events_type ON public.community_events(event_type, timestamp);

-- 15. LIVE MESSAGE READ / DELIVERY RECEIPTS TABLE
CREATE TABLE IF NOT EXISTS public.message_receipts (
    id TEXT PRIMARY KEY,
    campaign_id TEXT,
    whatsapp_message_id TEXT NOT NULL,
    participant_phone TEXT NOT NULL,
    status TEXT CHECK (status IN ('delivered', 'read')) NOT NULL,
    timestamp TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (whatsapp_message_id, participant_phone)
);

CREATE INDEX IF NOT EXISTS idx_receipts_campaign ON public.message_receipts(campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_receipts_wamid ON public.message_receipts(whatsapp_message_id);

-- =========================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- Service Role key bypasses RLS on the server; authenticated policy retained
-- for any direct client queries if enabled later.
-- =========================================================================

ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audience_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_media_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.camps_and_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discount_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_errors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_community_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.care_alarms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_receipts ENABLE ROW LEVEL SECURITY;

-- Grant explicit table/schema privileges to service_role for server-side API access
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
