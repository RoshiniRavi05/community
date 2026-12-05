'use client';

import React, { useState, useMemo } from 'react';
import { 
  BarChart3, 
  TrendingUp, 
  Download, 
  Calendar, 
  CheckCircle2, 
  Eye, 
  Send, 
  AlertCircle, 
  Info,
  Users,
  ArrowUpRight,
  Filter,
  AlertOctagon,
  Pause,
  Play,
  Square
} from 'lucide-react';
import { 
  ResponsiveContainer, 
  BarChart, 
  Bar, 
  LineChart, 
  Line, 
  XAxis, 
  YAxis, 
  Tooltip, 
  CartesianGrid, 
  Legend 
} from 'recharts';
import { AppState } from '@/lib/db/types';
import {
  buildMessageActivitySeries,
  computeCampaignBreakdown,
  computeWindowKpis
} from '@/lib/analytics/metrics';

interface AnalyticsViewProps {
  data: AppState;
  onToggleEmergencyPause?: () => Promise<void>;
  onStopAllScheduled?: () => Promise<void>;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ 
  data, 
  onToggleEmergencyPause, 
  onStopAllScheduled 
}) => {
  const [isActionLoading, setIsActionLoading] = useState(false);
  const { campaigns } = data;
  const [timeframe, setTimeframe] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');

  // Compute Core Live Metrics directly from Supabase state (zero demo fallbacks)
  const kpis = useMemo(() => computeWindowKpis(data, timeframe), [data, timeframe]);

  // Filtered campaigns for breakdown table
  const filteredCampaigns = useMemo(() => {
    return campaigns.filter(c => {
      if (selectedCategory !== 'all' && c.category !== selectedCategory) return false;
      return true;
    }).sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime());
  }, [campaigns, selectedCategory]);

  // Live chart series based on timeframe
  const chartData = useMemo(() => buildMessageActivitySeries(data, timeframe), [data, timeframe]);

  // Export Analytics CSV
  const handleExportCsv = () => {
    const headers = [
      'Campaign Title', 'Category', 'Scheduled Date', 'Sent', 'Delivered', 'Read', 'Delivery Rate (%)', 'Read Rate (%)', 'Status'
    ];
    const rows = filteredCampaigns.map(c => {
      const { sent, delivered, read, deliveryRate: delRate, readRate: rRate } = computeCampaignBreakdown(c, data);

      return [
        `"${c.title.replace(/"/g, '""')}"`,
        c.category,
        c.scheduledAt,
        sent,
        delivered,
        read,
        delRate ?? '0.0',
        rRate ?? '0.0',
        c.status
      ];
    });

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `whatsapp_analytics_${timeframe}_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Custom Tooltip
  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-[#263323] text-white p-2.5 rounded-lg shadow-xl text-[11px]">
          <div className="font-semibold text-[var(--text-main)] mb-1">{label}</div>
          {payload.map((entry: any, index: number) => (
            <div key={`item-${index}`} className="flex items-center gap-2 py-0.5">
              <span className="w-2 h-2 rounded-xs" style={{ backgroundColor: entry.color }} />
              <span className="text-[var(--text-sub)] capitalize">{entry.name}:</span>
              <span className="font-mono font-medium text-[var(--text-main)]">{entry.value}</span>
            </div>
          ))}
        </div>
      );
    }
    return null;
  };

  return (
    <div className="space-y-4">
      {/* 0. EMERGENCY BROADCAST KILL-SWITCH & STOP BANNER */}
      {(() => {
        const scheduledCampaigns = campaigns.filter(c => c.status === 'scheduled' || c.status === 'pending_approval');
        const isEmergencyPaused = data.antiSpamSettings?.emergencyPauseActive ?? false;

        return (
          <div className={`p-4 rounded-xl border transition-all ${
            isEmergencyPaused
              ? 'bg-[#FDF2F0] border-[#F2B8B1] shadow-sm'
              : 'bg-[var(--bg-card)] border-[var(--border-card)]'
          }`}>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3">
                <div className={`p-2.5 rounded-lg shrink-0 ${
                  isEmergencyPaused
                    ? 'bg-[#C65B42] text-white'
                    : 'bg-[#F4F0E8] text-[#87936C] border border-[#D9D6CC]'
                }`}>
                  <AlertOctagon className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-[var(--text-main)]">
                      Emergency Broadcast Controls
                    </h3>
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-medium tracking-wide border ${
                      isEmergencyPaused
                        ? 'bg-[#FDE8E4] text-[#C65B42] border-[#F8C8C0] font-semibold'
                        : 'bg-[#E7EBD8] text-[#27833A] border-[#87936C]/30'
                    }`}>
                      {isEmergencyPaused ? '● All Dispatches Paused' : '● System Active'}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-sub)] mt-0.5">
                    {isEmergencyPaused
                      ? 'Emergency kill-switch is ACTIVE. All automated sweeps and scheduled WhatsApp messages are halted.'
                      : `Currently ${scheduledCampaigns.length} message${scheduledCampaigns.length === 1 ? '' : 's'} scheduled in queue. Click below to instantly halt or stop all.`}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                {/* Emergency Pause / Resume Button */}
                <button
                  type="button"
                  disabled={isActionLoading}
                  onClick={async () => {
                    setIsActionLoading(true);
                    try {
                      if (onToggleEmergencyPause) await onToggleEmergencyPause();
                    } finally {
                      setIsActionLoading(false);
                    }
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-2 transition shadow-xs cursor-pointer border ${
                    isEmergencyPaused
                      ? 'bg-[#87936C] hover:bg-[#77835c] text-white border-transparent'
                      : 'bg-[#F4F0E8] hover:bg-[#EAE4D8] text-[#263323] border-[#D9D6CC]'
                  }`}
                >
                  {isEmergencyPaused ? (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      <span>Resume All Dispatches</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-4 h-4 text-[#87936C]" />
                      <span>Emergency Pause</span>
                    </>
                  )}
                </button>

                {/* Emergency Stop All Scheduled */}
                <button
                  type="button"
                  disabled={isActionLoading || scheduledCampaigns.length === 0}
                  onClick={async () => {
                    setIsActionLoading(true);
                    try {
                      if (onStopAllScheduled) await onStopAllScheduled();
                    } finally {
                      setIsActionLoading(false);
                    }
                  }}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[#C65B42] hover:bg-[#b04f38] disabled:opacity-40 text-white flex items-center gap-2 transition shadow-xs cursor-pointer"
                  title={scheduledCampaigns.length === 0 ? 'No scheduled messages queued' : 'Cancel all pending/scheduled messages immediately'}
                >
                  <Square className="w-3.5 h-3.5 fill-white" />
                  <span>Stop All Scheduled ({scheduledCampaigns.length})</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 1. TOP TOOLBAR: Timeframe filters, Category filter, Export */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {/* Timeframe selector: Daily, Weekly, Monthly */}
          <div className="inline-flex rounded-md bg-[var(--bg-app)] p-0.5 border border-[var(--border-card)] text-xs">
            {(['daily', 'weekly', 'monthly'] as const).map(tf => (
              <button
                key={tf}
                onClick={() => setTimeframe(tf)}
                className={`px-3 py-1 rounded capitalize font-medium transition ${
                  timeframe === tf
                    ? 'bg-[#87936C] hover:bg-[#77835c] text-white'
                    : 'text-[var(--text-sub)] hover:text-[var(--text-main)]'
                }`}
              >
                {tf === 'daily' ? 'Daily Reports' : tf === 'weekly' ? 'Weekly Reports' : 'Monthly Reports'}
              </button>
            ))}
          </div>

          {/* Category Filter */}
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="px-2.5 py-1 rounded bg-[var(--bg-app)] border border-[var(--border-card)] text-[var(--text-main)] text-xs focus:outline-none focus:border-[#87936C]"
          >
            <option value="all">All Campaign Types</option>
            <option value="announcement">Announcements</option>
            <option value="camp_event">Camps & Workshops</option>
            <option value="reel_video">Social Reels</option>
            <option value="discount_offer">Discounts</option>
            <option value="event_reminder">Reminders</option>
          </select>
        </div>

        {/* Export Button */}
        <button
          onClick={handleExportCsv}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--bg-muted)] border border-[var(--border-card)] text-[var(--text-main)] hover:text-white transition text-xs font-medium"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Analytics Report (CSV)</span>
        </button>
      </div>

      {/* 2. STATISTICAL SUMMARY CARDS (Live Supabase Metrics) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {/* Messages Sent */}
        <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-3.5">
          <div className="text-[10px] text-[var(--text-sub)] font-semibold uppercase tracking-wider">
            Messages Sent ({timeframe})
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono text-[var(--text-main)]">
              {kpis.sent}
            </span>
            <span className="text-[10px] text-[var(--text-sub)]">dispatches</span>
          </div>
          <div className="mt-2 text-[10px] text-[var(--text-sub)] flex items-center justify-between border-t border-[var(--border-card)] pt-1.5">
            <span>Failed: <strong className="text-rose-400 font-mono">{kpis.failed}</strong></span>
            <span>Queued: <strong className="text-blue-400 font-mono">{kpis.queuedCampaigns}</strong></span>
          </div>
        </div>

        {/* Delivery Rate */}
        <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-3.5">
          <div className="text-[10px] text-[var(--text-sub)] font-semibold uppercase tracking-wider">
            Delivery Rate
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono text-emerald-400">
              {kpis.deliveryRate}%
            </span>
            <span className="text-[10px] text-[var(--text-sub)] font-mono">({kpis.delivered} msgs)</span>
          </div>
          <div className="mt-2 text-[10px] text-[var(--text-sub)] border-t border-[var(--border-card)] pt-1.5 font-mono">
            Delivered / Sent × 100
          </div>
        </div>

        {/* Read Count & Read Rate */}
        <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-3.5">
          <div className="text-[10px] text-[var(--text-sub)] font-semibold uppercase tracking-wider">
            Message Read Count
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono text-[#27833A]">
              {kpis.read}
            </span>
            <span className="text-[10px] text-[var(--text-sub)] font-mono">({kpis.readRate}% read)</span>
          </div>
          <div className="mt-2 text-[10px] text-[var(--text-sub)] border-t border-[var(--border-card)] pt-1.5 font-mono">
            Deduplicated per-member reads
          </div>
        </div>

        {/* Member Growth */}
        <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-3.5">
          <div className="text-[10px] text-[var(--text-sub)] font-semibold uppercase tracking-wider">
            Community Growth ({timeframe})
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className={`text-xl font-bold font-mono ${kpis.netGrowth >= 0 ? 'text-[var(--text-main)]' : 'text-rose-500'}`}>
              {kpis.netGrowth >= 0 ? `+${kpis.netGrowth}` : kpis.netGrowth}
            </span>
            <span className="text-[10px] text-[var(--text-sub)] font-mono">({kpis.totalMembers} total)</span>
          </div>
          <div className="mt-2 text-[10px] text-[var(--text-sub)] flex items-center justify-between border-t border-[var(--border-card)] pt-1.5">
            <span>Joined: <strong className="text-emerald-400 font-mono">+{kpis.membersAdded}</strong></span>
            <span>Left: <strong className="text-orange-400 font-mono">-{kpis.membersLeft}</strong></span>
          </div>
        </div>
      </div>

      {/* 3. PERFORMANCE TREND CHART */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-xs font-semibold text-[var(--text-main)]">
              Dispatches & Engagement Trend ({timeframe})
            </h3>
            <p className="text-[10px] text-[var(--text-sub)] mt-0.5">
              Verified Sent, Delivered, and Read counts over selected interval
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px]">
            <span className="flex items-center gap-1.5 text-[var(--text-sub)]">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#263323]"></span>
              <span>Sent</span>
            </span>
            <span className="flex items-center gap-1.5 text-[var(--text-sub)]">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#87936C]"></span>
              <span>Delivered</span>
            </span>
            <span className="flex items-center gap-1.5 text-[var(--text-sub)]">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#B8C7A4]"></span>
              <span>Read</span>
            </span>
          </div>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-card)" vertical={false} opacity={0.5} />
              <XAxis dataKey="label" stroke="var(--text-sub)" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis stroke="var(--text-sub)" fontSize={11} tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip content={<CustomTooltip />} />
              <Bar dataKey="sent" name="Sent" fill="#263323" radius={[3, 3, 0, 0]} maxBarSize={20} />
              <Bar dataKey="delivered" name="Delivered" fill="#87936C" radius={[3, 3, 0, 0]} maxBarSize={20} />
              <Bar dataKey="read" name="Read" fill="#B8C7A4" radius={[3, 3, 0, 0]} maxBarSize={20} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 4. CAMPAIGN-WISE COMPARISONS TABLE */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md overflow-hidden">
        <div className="p-3.5 border-b border-[var(--border-card)] flex items-center justify-between">
          <div>
            <h3 className="text-xs font-semibold text-[var(--text-main)]">
              Campaign-Wise Performance Comparison
            </h3>
            <p className="text-[10px] text-[var(--text-sub)]">
              Breakdown of individual campaign dispatches, delivery efficiency, and member reads
            </p>
          </div>
          <span className="text-[10px] font-mono text-[var(--text-sub)]">
            {filteredCampaigns.length} campaigns analyzed
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-app)] text-[10px] text-[var(--text-sub)] uppercase font-semibold border-b border-[var(--border-card)]">
              <tr>
                <th className="py-2.5 px-3">Campaign Title</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Sent</th>
                <th className="py-2.5 px-3">Delivered</th>
                <th className="py-2.5 px-3">Read</th>
                <th className="py-2.5 px-3">Delivery Rate</th>
                <th className="py-2.5 px-3">Read Rate</th>
                <th className="py-2.5 px-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-card)]/60">
              {filteredCampaigns.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-[var(--text-sub)] text-xs">
                    No campaigns recorded for this filter yet.
                  </td>
                </tr>
              ) : (
                filteredCampaigns.map((camp) => {
                  const { sent, delivered, read, deliveryRate: delRate, readRate: rRate } = computeCampaignBreakdown(camp, data);

                  return (
                    <tr key={camp.id} className="hover:bg-[var(--bg-card-hover)] transition-colors">
                      <td className="py-2.5 px-3 font-medium text-[var(--text-main)] max-w-[200px] truncate">
                        {camp.title}
                      </td>
                      <td className="py-2.5 px-3 text-[var(--text-sub)] capitalize whitespace-nowrap text-[11px]">
                        {camp.category.replace('_', ' ')}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[var(--text-main)]">
                        {sent}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-emerald-400">
                        {delivered}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#27833A]">
                        {read}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-medium text-[var(--text-main)]">
                        {delRate !== null ? `${delRate}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-medium text-[var(--text-main)]">
                        {rRate !== null ? `${rRate}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--bg-muted)] border border-[var(--border-card)] text-[var(--text-main)] capitalize">
                          {camp.status.replace('_', ' ')}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. LIVE TELEMETRY NOTICE */}
      <div className="bg-[var(--bg-app)] border border-[var(--border-card)] p-3.5 rounded-md flex items-start gap-3 text-xs text-[var(--text-sub)]">
        <Info className="w-4 h-4 text-[#27833A] shrink-0 mt-0.5" />
        <div className="space-y-1">
          <span className="font-semibold text-[var(--text-main)] block">
            Live Baileys Community Bridge &amp; Supabase Analytics
          </span>
          <p className="text-[11px] leading-relaxed">
            Every KPI and trend above is computed directly from Supabase records (`members`, `community_events`, `campaigns`, `message_logs`, and `message_receipts`). When the Baileys WhatsApp Community worker is linked, Community joins, leaves, and deduplicated per-member read receipts update these counters in real time.
          </p>
        </div>
      </div>
    </div>
  );
};

