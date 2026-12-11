'use client';

import React, { useMemo, useState } from 'react';
import {
  Bell,
  UserPlus,
  UserMinus,
  Eye,
  CheckCheck,
  RefreshCw,
  Users,
  MessageCircle,
  Search,
  Clock
} from 'lucide-react';
import { AppState } from '@/lib/db/types';
import { formatPhoneNumber, formatWhatsAppDate } from '@/lib/utils';
import {
  buildNotificationFeed,
  CampaignReadSummary
} from '@/lib/notifications/activity';

interface NotificationsViewProps {
  data: AppState;
  onRefresh?: () => Promise<void> | void;
  isSyncing?: boolean;
  onNavigateToTab?: (tab: 'members' | 'whatsapp' | 'messages') => void;
}

type FeedFilter = 'all' | 'joined' | 'left' | 'read_summary';

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  data,
  onRefresh,
  isSyncing = false,
  onNavigateToTab
}) => {
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');

  const {
    lastBroadcastSummary,
    recentBroadcastSummaries,
    feedItems,
    joinedCount,
    leftCount
  } = useMemo(() => buildNotificationFeed(data), [data]);

  const activeSummary: CampaignReadSummary | null = useMemo(() => {
    if (recentBroadcastSummaries.length === 0) return null;
    if (selectedCampaignId) {
      return (
        recentBroadcastSummaries.find((s) => s.campaign.id === selectedCampaignId) ||
        lastBroadcastSummary
      );
    }
    return lastBroadcastSummary;
  }, [recentBroadcastSummaries, selectedCampaignId, lastBroadcastSummary]);

  const filteredFeed = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return feedItems.filter((item) => {
      if (filter !== 'all' && item.type !== filter) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.subtitle} ${item.phone || ''} ${item.memberName || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [feedItems, filter, searchQuery]);

  const workerConnected = data.whatsappConfig.workerStatus === 'connected';

  return (
    <div className="space-y-6">
      {/* Live Status Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-card)]">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#87936C]/15 border border-[#87936C]/30 flex items-center justify-center text-[#556947] dark:text-[#A9BA84]">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[var(--text-main)]">
                Real-Time Community Notifications
              </span>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#27833A]/10 text-[#27833A] border border-[#27833A]/20">
                <span className="w-1.5 h-1.5 rounded-full bg-[#27833A] animate-pulse" />
                Live Auto-Refresh (15s)
              </span>
            </div>
            <p className="text-xs text-[var(--text-sub)] mt-0.5">
              Tracks new community additions, member departures, and collective broadcast read receipts.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border ${
              workerConnected
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
            }`}
          >
            Bridge: {workerConnected ? 'Connected' : data.whatsappConfig.workerStatus || 'Disconnected'}
          </span>

          {onRefresh && (
            <button
              type="button"
              onClick={() => onRefresh()}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-app)] hover:bg-[var(--bg-muted)] text-xs font-medium text-[var(--text-main)] transition disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Syncing...' : 'Refresh Now'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-[var(--border-card)] bg-[var(--bg-app)] flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-[var(--text-sub)] uppercase tracking-wider">
              Joined Community
            </p>
            <p className="text-2xl font-bold text-[var(--text-main)] tabular-nums mt-1">
              {joinedCount}
            </p>
            <p className="text-[11px] text-[var(--text-sub)] mt-0.5">Total join notifications</p>
          </div>
          <div className="w-10 h-10 rounded-full bg-emerald-500/15 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
            <UserPlus className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl border border-[var(--border-card)] bg-[var(--bg-app)] flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-[var(--text-sub)] uppercase tracking-wider">
              Left Community
            </p>
            <p className="text-2xl font-bold text-[var(--text-main)] tabular-nums mt-1">
              {leftCount}
            </p>
            <p className="text-[11px] text-[var(--text-sub)] mt-0.5">Total leave notifications</p>
          </div>
          <div className="w-10 h-10 rounded-full bg-rose-500/15 flex items-center justify-center text-rose-600 dark:text-rose-400">
            <UserMinus className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl border border-[var(--border-card)] bg-[var(--bg-app)] flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-[var(--text-sub)] uppercase tracking-wider">
              Last Message Read By
            </p>
            <p className="text-2xl font-bold text-[var(--text-main)] tabular-nums mt-1">
              {activeSummary ? activeSummary.collectiveCount : 0}
            </p>
            <p className="text-[11px] text-[var(--text-sub)] mt-0.5 truncate max-w-[200px]">
              {activeSummary ? activeSummary.summaryText : 'No broadcast sent yet'}
            </p>
          </div>
          <div className="w-10 h-10 rounded-full bg-[#87936C]/20 flex items-center justify-center text-[#556947] dark:text-[#A9BA84]">
            <CheckCheck className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Hero Card: Collective "Who Read the Last Message" */}
      <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-app)] p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Eye className="w-4 h-4 text-[#87936C]" />
              <h2 className="text-sm font-bold text-[var(--text-main)]">
                Who Read the Last Message (Collective Read Receipts)
              </h2>
            </div>
            {activeSummary ? (
              <p className="text-xs text-[var(--text-sub)] mt-1">
                Broadcast: <span className="font-semibold text-[var(--text-main)]">{activeSummary.campaign.title}</span>{' '}
                • Sent {formatWhatsAppDate(activeSummary.campaign.updatedAt || activeSummary.campaign.scheduledAt)}
              </p>
            ) : (
              <p className="text-xs text-[var(--text-sub)] mt-1">
                Send a message or community broadcast to see collective read receipts here.
              </p>
            )}
          </div>

          {recentBroadcastSummaries.length > 0 && (
            <select
              value={activeSummary?.campaign.id || ''}
              onChange={(e) => setSelectedCampaignId(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-card)] text-xs text-[var(--text-main)] focus:outline-none focus:border-[#87936C] max-w-xs"
            >
              {recentBroadcastSummaries.map((s, idx) => (
                <option key={s.campaign.id} value={s.campaign.id}>
                  {idx === 0 ? 'Latest: ' : ''}
                  {s.campaign.title} ({s.collectiveCount} read)
                </option>
              ))}
            </select>
          )}
        </div>

        {activeSummary ? (
          <div className="space-y-3">
            {/* Collective Headline Pill */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-card)]">
              <div className="flex items-center gap-3">
                <div className="px-3 py-1.5 rounded-lg bg-[#27833A]/15 text-[#27833A] font-bold text-sm tabular-nums">
                  {activeSummary.summaryText}
                </div>
                {activeSummary.latestReadAt && (
                  <span className="text-xs text-[var(--text-sub)] flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    Last read {formatWhatsAppDate(activeSummary.latestReadAt)}
                  </span>
                )}
              </div>

              {onNavigateToTab && (
                <button
                  type="button"
                  onClick={() => onNavigateToTab('messages')}
                  className="text-xs font-medium text-[#556947] dark:text-[#A9BA84] hover:underline"
                >
                  View in Messages →
                </button>
              )}
            </div>

            {/* Collective Reader List */}
            {activeSummary.readers.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto pr-1">
                {activeSummary.readers.map((reader) => (
                  <div
                    key={reader.key}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-card)] text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-full bg-[#87936C]/20 text-[#556947] dark:text-[#A9BA84] font-semibold flex items-center justify-center shrink-0 uppercase text-[11px]">
                        {reader.displayName.charAt(0)}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-[var(--text-main)] truncate">
                          {reader.displayName}
                        </p>
                        <p className="text-[11px] text-[var(--text-sub)] font-mono truncate">
                          {formatPhoneNumber(reader.phone)}
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] text-[var(--text-sub)] whitespace-nowrap shrink-0">
                      {formatWhatsAppDate(reader.readAt)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-[var(--bg-card)] border border-dashed border-[var(--border-card)] text-xs text-[var(--text-sub)]">
                {activeSummary.collectiveCount > 0
                  ? `${activeSummary.collectiveCount} read event(s) counted on this broadcast.`
                  : 'Waiting for WhatsApp members to open this message. Readers will appear together here as soon as their read receipts arrive.'}
              </div>
            )}
          </div>
        ) : (
          <div className="p-6 rounded-lg bg-[var(--bg-card)] border border-dashed border-[var(--border-card)] text-center text-xs text-[var(--text-sub)] space-y-2">
            <p>No sent broadcasts found yet.</p>
            {onNavigateToTab && (
              <button
                type="button"
                onClick={() => onNavigateToTab('messages')}
                className="px-3 py-1.5 rounded-lg bg-[#87936C] hover:bg-[#77835c] text-white text-xs font-medium transition"
              >
                Go to Messages
              </button>
            )}
          </div>
        )}
      </div>

      {/* Live Notification Feed (Joins, Leaves, Read Summaries) */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${feedItems.length})` },
                { id: 'joined', label: `Added / Joined (${joinedCount})` },
                { id: 'left', label: `Left Community (${leftCount})` },
                {
                  id: 'read_summary',
                  label: `Read Receipts (${feedItems.filter((i) => i.type === 'read_summary').length})`
                }
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  filter === tab.id
                    ? 'bg-[#263323] text-white'
                    : 'bg-[var(--bg-app)] text-[var(--text-sub)] border border-[var(--border-card)] hover:text-[var(--text-main)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[var(--text-sub)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by member or phone..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-app)] text-xs text-[var(--text-main)] focus:outline-none focus:border-[#87936C]"
            />
          </div>
        </div>

        {filteredFeed.length === 0 ? (
          <div className="p-8 rounded-xl border border-dashed border-[var(--border-card)] bg-[var(--bg-app)] text-center space-y-2">
            <Bell className="w-6 h-6 text-[var(--text-sub)] mx-auto opacity-60" />
            <p className="text-sm font-semibold text-[var(--text-main)]">No notifications matching filter</p>
            <p className="text-xs text-[var(--text-sub)] max-w-md mx-auto">
              When someone is added to or leaves your linked WhatsApp Community, or reads a broadcast, events appear here automatically.
            </p>
            {onNavigateToTab && !workerConnected && (
              <button
                type="button"
                onClick={() => onNavigateToTab('whatsapp')}
                className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#87936C] hover:bg-[#77835c] text-white text-xs font-medium transition"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Check WhatsApp Integration</span>
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-card)] border border-[var(--border-card)] rounded-xl overflow-hidden bg-[var(--bg-app)]">
            {filteredFeed.map((item) => (
              <div
                key={item.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--bg-card)] transition-colors"
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                      item.type === 'joined'
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : item.type === 'left'
                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          : 'bg-[#87936C]/20 text-[#556947] dark:text-[#A9BA84]'
                    }`}
                  >
                    {item.type === 'joined' ? (
                      <UserPlus className="w-4 h-4" />
                    ) : item.type === 'left' ? (
                      <UserMinus className="w-4 h-4" />
                    ) : (
                      <CheckCheck className="w-4 h-4" />
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--text-main)]">
                        {item.title}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide ${
                          item.type === 'joined'
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : item.type === 'left'
                              ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                              : 'bg-[#87936C]/15 text-[#556947] dark:text-[#A9BA84]'
                        }`}
                      >
                        {item.type === 'joined'
                          ? 'Added'
                          : item.type === 'left'
                            ? 'Left'
                            : 'Collective Read'}
                      </span>
                    </div>

                    <p className="text-[11px] text-[var(--text-sub)]">{item.subtitle}</p>

                    {item.type === 'read_summary' && item.readers && item.readers.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {item.readers.slice(0, 8).map((r) => (
                          <span
                            key={r.key}
                            className="px-2 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-card)] text-[10px] text-[var(--text-main)]"
                          >
                            {r.displayName}
                          </span>
                        ))}
                        {item.readers.length > 8 && (
                          <span className="px-2 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-card)] text-[10px] text-[var(--text-sub)]">
                            +{item.readers.length - 8} more
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                  <span className="text-[11px] text-[var(--text-sub)] font-mono">
                    {formatWhatsAppDate(item.timestamp)}
                  </span>
                  {item.type !== 'read_summary' && onNavigateToTab && (
                    <button
                      type="button"
                      onClick={() => onNavigateToTab('members')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-card)] bg-[var(--bg-card)] hover:bg-[var(--bg-muted)] text-[11px] text-[var(--text-main)] transition"
                      title="View in Members directory"
                    >
                      <Users className="w-3 h-3" />
                      <span>Members</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
