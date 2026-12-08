'use client';

import React, { useState, useEffect } from 'react';
import {
  Send,
  RotateCw,
  CheckCircle2,
  Copy,
  Plus,
  Users,
  MessageCircle,
  AlertTriangle,
  Check,
  X,
  QrCode,
  Radio,
  LogOut
} from 'lucide-react';
import { WhatsAppConfig, WhatsAppCommunityGroup } from '@/lib/db/types';

interface WorkerBridgeState {
  configured: boolean;
  status: 'connected' | 'qr_ready' | 'disconnected';
  qrDataUrl?: string | null;
  phoneNumber?: string | null;
  pushName?: string | null;
  lastConnectedAt?: string | null;
  lastError?: string | null;
  scheduler?: {
    enabled: boolean;
    targetUrl?: string | null;
    lastTickAt?: string | null;
    lastTickStatus?: number | null;
    lastTickError?: string | null;
  };
}

interface WorkerGroupItem {
  jid: string;
  subject: string;
  size: number;
  isCommunity: boolean;
  isCommunityAnnounce: boolean;
  linkedParent: string | null;
  announceOnly: boolean;
}

interface WhatsAppIntegrationViewProps {
  config: WhatsAppConfig;
  onSendTestMessage: (phone: string, text: string) => Promise<any>;
  onTestConnection: () => Promise<any>;
  onSimulateWebhook: (payload: any) => Promise<any>;
  onUpdateCommunityConfig?: (data: any) => Promise<any>;
  onSaveCommunityGroup?: (group: Partial<WhatsAppCommunityGroup>) => Promise<any>;
  onDeleteCommunityGroup?: (groupId: string) => Promise<any>;
  onUpdateCloudApiConfig?: (data: any) => Promise<any>;
}

export const WhatsAppIntegrationView: React.FC<WhatsAppIntegrationViewProps> = ({
  config,
  onSendTestMessage,
  onTestConnection,
  onSaveCommunityGroup,
  onUpdateCloudApiConfig
}) => {
  const [activeTab, setActiveTab] = useState<
    'overview' | 'bridge' | 'capabilities' | 'community_links' | 'api_config' | 'test_console'
  >('overview');

  // Community config
  const [communityName] = useState(config.communityName || 'CommUnity Health & Operations');
  const [mainInviteLink] = useState(config.mainInviteLink || 'https://chat.whatsapp.com/sampleMainCommunityLink');
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);

  // Baileys Bridge state
  const [bridgeState, setBridgeState] = useState<WorkerBridgeState | null>(null);
  const [bridgeGroups, setBridgeGroups] = useState<WorkerGroupItem[]>([]);
  const [selectedTargetJid, setSelectedTargetJid] = useState(config.targetGroupJid || '');
  const [isLoadingBridge, setIsLoadingBridge] = useState(false);
  const [isLoadingGroups, setIsLoadingGroups] = useState(false);
  const [bridgeNotice, setBridgeNotice] = useState<string | null>(null);

  // Group modal state
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupLink, setGroupLink] = useState('');
  const [groupCategory] = useState<'camps_tiruppur'>('camps_tiruppur');
  const [groupAudience] = useState('Tiruppur Community');

  // Cloud API credentials state
  const [phoneNumberId, setPhoneNumberId] = useState(config.phoneNumberId || '108459201948123');
  const [businessAccountId, setBusinessAccountId] = useState(config.businessAccountId || '982736451029384');
  const [apiAccessToken, setApiAccessToken] = useState('EAAG...masked_official_token');
  const [webhookVerifyToken, setWebhookVerifyToken] = useState(config.webhookVerifyToken || 'community_hub_webhook_secure_2026');
  const [isSavingApi, setIsSavingApi] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  // Test console
  const [testPhone, setTestPhone] = useState('+919876543210');
  const [testText, setTestText] = useState('Hello from Community Hub! This is a verified test broadcast.');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [testResult, setTestResult] = useState<any>(null);

  // Connection test
  const [isTestingConn, setIsTestingConn] = useState(false);
  const [connResult, setConnResult] = useState<any>(null);

  const fetchBridgeStatus = async () => {
    setIsLoadingBridge(true);
    setBridgeNotice(null);
    try {
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'BRIDGE_STATUS' })
      });
      const json = await res.json();
      if (json.bridge) {
        setBridgeState(json.bridge);
      }
      if (json.targetGroupJid) {
        setSelectedTargetJid(json.targetGroupJid);
      }
    } catch (err: any) {
      setBridgeNotice(err.message || 'Unable to fetch Baileys worker status.');
    } finally {
      setIsLoadingBridge(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'bridge' || activeTab === 'overview') {
      fetchBridgeStatus();
    }
  }, [activeTab]);

  const handleLoadWorkerGroups = async () => {
    setIsLoadingGroups(true);
    setBridgeNotice(null);
    try {
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'BRIDGE_GROUPS' })
      });
      const json = await res.json();
      if (!res.ok) {
        setBridgeNotice(json.error || 'Could not load WhatsApp Communities.');
        return;
      }
      setBridgeGroups(json.groups || []);
      if ((json.groups || []).length === 0) {
        setBridgeNotice('Connected, but no WhatsApp Communities or groups were found on this number.');
      }
    } catch (err: any) {
      setBridgeNotice(err.message || 'Error loading WhatsApp Communities.');
    } finally {
      setIsLoadingGroups(false);
    }
  };

  const handleSetTargetCommunity = async (groupJid: string, subject?: string) => {
    setBridgeNotice(null);
    try {
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'BRIDGE_SET_TARGET',
          targetGroupJid: groupJid,
          communityName: subject
        })
      });
      const json = await res.json();
      if (!res.ok) {
        setBridgeNotice(json.error || 'Failed to save target Community.');
        return;
      }
      setSelectedTargetJid(groupJid);
      setBridgeNotice(`Linked target WhatsApp Community: ${subject || groupJid}`);
    } catch (err: any) {
      setBridgeNotice(err.message || 'Error saving target Community.');
    }
  };

  const handleDisconnectBridge = async () => {
    setBridgeNotice(null);
    setIsLoadingBridge(true);
    try {
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'BRIDGE_LOGOUT' })
      });
      const json = await res.json();
      setBridgeNotice(json.message || json.error || 'Disconnected WhatsApp session.');
      await fetchBridgeStatus();
    } finally {
      setIsLoadingBridge(false);
    }
  };

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedLabel(label);
    setTimeout(() => setCopiedLabel(null), 2000);
  };

  const handleRunConnectionTest = async () => {
    setIsTestingConn(true);
    try {
      const res = await onTestConnection();
      setConnResult(res);
    } catch (err: any) {
      setConnResult({ success: false, error: err.message });
    } finally {
      setIsTestingConn(false);
    }
  };

  const handleSendTest = async () => {
    setIsSendingTest(true);
    try {
      const res = await onSendTestMessage(testPhone, testText);
      setTestResult(res);
    } catch (err: any) {
      setTestResult({ success: false, error: err.message });
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleSaveApiCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingApi(true);
    setSaveSuccessMsg(null);
    try {
      if (onUpdateCloudApiConfig) {
        await onUpdateCloudApiConfig({
          phoneNumberId,
          businessAccountId,
          apiAccessToken,
          webhookVerifyToken
        });
      }
      setSaveSuccessMsg('API credentials updated successfully.');
      setTimeout(() => setSaveSuccessMsg(null), 3000);
    } finally {
      setIsSavingApi(false);
    }
  };

  const handleAddGroupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName || !groupLink) return;
    if (onSaveCommunityGroup) {
      await onSaveCommunityGroup({
        name: groupName,
        inviteLink: groupLink,
        category: groupCategory,
        targetAudience: groupAudience
      });
    }
    setIsGroupModalOpen(false);
    setGroupName('');
    setGroupLink('');
  };

  const liveBridgeStatus = bridgeState?.status || config.workerStatus || 'disconnected';

  return (
    <div className="space-y-4">
      {/* 1. TOP STATUS HEADER */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-md bg-[#87936C]/20 border border-[#87936C]/30 flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5 text-[#27833A]" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-[var(--text-main)]">
                  WhatsApp Community Bridge & Cloud API
                </h2>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[var(--kpi-icon-bg)] text-[var(--text-main)] border border-[var(--border-card)] transition-colors">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      liveBridgeStatus === 'connected'
                        ? 'bg-[#27833A]'
                        : liveBridgeStatus === 'qr_ready'
                          ? 'bg-amber-500'
                          : 'bg-stone-400'
                    }`}
                  ></span>
                  <span>
                    {liveBridgeStatus === 'connected'
                      ? 'Worker Connected (Live)'
                      : liveBridgeStatus === 'qr_ready'
                        ? 'QR Ready to Scan'
                        : 'Bridge Standby'}
                  </span>
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-sub)] mt-0.5">
                Option B: 24/7 Baileys Community Bridge + Live Join/Leave & Read Receipt Sync
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveTab('bridge')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#87936C] hover:bg-[#77835c] text-white transition text-xs font-medium shadow-xs"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>QR Link & Community</span>
            </button>
            <button
              onClick={handleRunConnectionTest}
              disabled={isTestingConn}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[var(--bg-muted)] border border-[var(--border-card)] text-[var(--text-main)] hover:opacity-80 transition text-xs font-medium disabled:opacity-50"
            >
              <RotateCw className={`w-3.5 h-3.5 ${isTestingConn ? 'animate-spin text-[#27833A]' : ''}`} />
              <span>{isTestingConn ? 'Testing...' : 'Test Connection'}</span>
            </button>
          </div>
        </div>

        {/* Business & Target Community Details Grid */}
        <div className="mt-4 pt-3 border-t border-[var(--border-card)] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <span className="text-[10px] text-[var(--text-sub)] block">Active Integration Mode</span>
            <span className="font-mono text-[var(--text-main)] text-[11px] truncate block">
              {config.integrationMode || 'community_group'}
            </span>
          </div>

          <div>
            <span className="text-[10px] text-[var(--text-sub)] block">Target Community JID</span>
            <span className="font-mono text-[var(--text-main)] text-[11px] truncate block" title={selectedTargetJid || 'Not linked yet'}>
              {selectedTargetJid || 'Not selected yet'}
            </span>
          </div>

          <div>
            <span className="text-[10px] text-[var(--text-sub)] block">Linked Clinic SIM</span>
            <span className="font-mono text-[var(--text-main)] text-[11px] block">
              {bridgeState?.phoneNumber || '+91 (Link via QR)'}
            </span>
          </div>

          <div>
            <span className="text-[10px] text-[var(--text-sub)] block">Bridge Status</span>
            <span className="text-[var(--text-main)] text-[11px] block font-mono">
              {bridgeState?.configured ? liveBridgeStatus.toUpperCase() : 'WORKER_URL unset'}
            </span>
          </div>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="flex items-center gap-1 border-b border-[var(--border-card)] text-xs overflow-x-auto">
        {[
          { id: 'overview', label: 'Overview & Health' },
          { id: 'bridge', label: 'Community Bridge (QR)' },
          { id: 'capabilities', label: 'Platform Capabilities Matrix' },
          { id: 'community_links', label: 'Community Groups & Links' },
          { id: 'api_config', label: 'API Configuration' },
          { id: 'test_console', label: 'Test Console' }
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as any)}
            className={`px-3 py-2 font-medium border-b-2 transition -mb-px whitespace-nowrap ${
              activeTab === tab.id
                ? 'border-[#87936C] text-[var(--text-main)] font-semibold'
                : 'border-transparent text-[var(--text-sub)] hover:text-[var(--text-main)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW & HEALTH */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-4">
              <div className="text-[10px] text-[var(--text-sub)] uppercase font-semibold">Bridge Webhook Endpoint</div>
              <div className="mt-1 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                <span className="font-semibold text-[var(--text-main)] text-sm">Active & Listening</span>
              </div>
              <div className="mt-3 text-[11px] text-[var(--text-sub)] border-t border-[var(--border-card)] pt-2">
                Endpoint: <code className="text-[var(--text-main)] font-mono text-[10px] block mt-0.5">/api/whatsapp/bridge-webhook</code>
              </div>
            </div>

            <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-4">
              <div className="text-[10px] text-[var(--text-sub)] uppercase font-semibold">Baileys Worker Link</div>
              <div className="mt-1 font-mono text-sm text-[var(--text-main)]">
                {bridgeState?.configured ? liveBridgeStatus : 'Not configured locally'}
              </div>
              <div className="mt-3 text-[11px] text-[var(--text-sub)] border-t border-[var(--border-card)] pt-2">
                Phone: <span className="text-[#27833A] font-medium">{bridgeState?.phoneNumber || 'Pending QR scan'}</span>
              </div>
            </div>

            <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-4">
              <div className="text-[10px] text-[var(--text-sub)] uppercase font-semibold">Target Community</div>
              <div className="mt-1 flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-[#87936C]/20 text-[#27833A] border border-[#87936C]/30 truncate">
                  {selectedTargetJid ? 'LINKED' : 'SELECT GROUP'}
                </span>
              </div>
              <div className="mt-3 text-[11px] text-[var(--text-sub)] border-t border-[var(--border-card)] pt-2 truncate">
                {selectedTargetJid || 'Open Community Bridge (QR) tab to link'}
              </div>
            </div>
          </div>

          {connResult && (
            <div
              className={`p-3.5 rounded-md border text-xs ${
                connResult.success
                  ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              }`}
            >
              <div className="font-semibold flex items-center gap-1.5">
                {connResult.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600" />
                )}
                <span>{connResult.message || (connResult.success ? 'Connection Healthy' : 'Connection Failed')}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: BAILEYS COMMUNITY BRIDGE (QR LINK & COMMUNITY SELECTOR) */}
      {activeTab === 'bridge' && (
        <div className="space-y-4">
          <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-4 space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-card)] pb-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--text-main)] flex items-center gap-2">
                  <Radio className="w-4 h-4 text-[#87936C]" />
                  <span>24/7 Baileys WhatsApp Community Worker</span>
                </h3>
                <p className="text-[11px] text-[var(--text-sub)] mt-0.5">
                  Link your dedicated clinic SIM once via QR code to auto-post Doctor-approved messages and track live joins, leaves &amp; read receipts.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={fetchBridgeStatus}
                  disabled={isLoadingBridge}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#87936C] hover:bg-[#77835c] text-white font-medium transition disabled:opacity-50"
                >
                  <RotateCw className={`w-3.5 h-3.5 ${isLoadingBridge ? 'animate-spin' : ''}`} />
                  <span>{isLoadingBridge ? 'Refreshing...' : 'Refresh Status / QR'}</span>
                </button>
                {liveBridgeStatus === 'connected' && (
                  <button
                    onClick={handleDisconnectBridge}
                    className="flex items-center gap-1 px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-medium transition"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Disconnect SIM</span>
                  </button>
                )}
              </div>
            </div>

            {bridgeNotice && (
              <div className="p-2.5 rounded bg-[var(--bg-app)] border border-[var(--border-card)] text-[var(--text-main)] text-[11px]">
                {bridgeNotice}
              </div>
            )}

            {!bridgeState?.configured ? (
              <div className="p-4 rounded-md bg-[var(--bg-app)] border border-[var(--border-card)] space-y-2">
                <div className="font-semibold text-[var(--text-main)]">Worker Not Configured Yet</div>
                <p className="text-[11px] text-[var(--text-sub)] leading-relaxed">
                  Start the <code className="font-mono text-[var(--text-main)]">whatsapp-worker/</code> service on your VPS (or locally on port 4000) and set{' '}
                  <code className="font-mono text-[var(--text-main)]">WORKER_URL</code> and{' '}
                  <code className="font-mono text-[var(--text-main)]">WORKER_SECRET</code> in <code className="font-mono text-[var(--text-main)]">.env.local</code> / Vercel.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Left: QR / Session Box */}
                <div className="p-4 rounded-md bg-[var(--bg-app)] border border-[var(--border-card)] flex flex-col items-center justify-center text-center space-y-3 min-h-[240px]">
                  {liveBridgeStatus === 'connected' ? (
                    <>
                      <div className="w-12 h-12 rounded-full bg-emerald-500/15 text-[#27833A] flex items-center justify-center">
                        <CheckCircle2 className="w-7 h-7" />
                      </div>
                      <div>
                        <div className="font-semibold text-[var(--text-main)] text-sm">Clinic WhatsApp Linked</div>
                        <div className="text-[11px] text-[var(--text-sub)] font-mono mt-0.5">
                          {bridgeState.pushName || 'Clinic Desk'} • {bridgeState.phoneNumber || 'Connected'}
                        </div>
                      </div>
                      {bridgeState.scheduler && (
                        <div
                          className={`w-full mt-2 px-2.5 py-1.5 rounded border text-[10px] font-mono text-left ${
                            !bridgeState.scheduler.enabled || bridgeState.scheduler.lastTickError
                              ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
                              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          <div>
                            Auto-Scheduler (15s):{' '}
                            {!bridgeState.scheduler.enabled
                              ? 'DISABLED (Set SCHEDULER_CRON_URL & CRON_SECRET on worker)'
                              : bridgeState.scheduler.lastTickStatus === 200
                              ? 'ACTIVE (HTTP 200)'
                              : bridgeState.scheduler.lastTickError || 'Waiting for first tick...'}
                          </div>
                          {bridgeState.scheduler.targetUrl && (
                            <div className="truncate opacity-80 mt-0.5">
                              Target: {bridgeState.scheduler.targetUrl}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  ) : bridgeState.qrDataUrl ? (
                    <>
                      <div className="font-semibold text-[var(--text-main)]">Scan QR Code in WhatsApp</div>
                      <img
                        src={bridgeState.qrDataUrl}
                        alt="WhatsApp Link QR Code"
                        className="w-48 h-48 rounded-md border border-[var(--border-card)] bg-white p-2"
                      />
                      <p className="text-[10px] text-[var(--text-sub)]">
                        Open WhatsApp on your clinic SIM phone → Linked Devices → Link a Device
                      </p>
                    </>
                  ) : (
                    <>
                      <QrCode className="w-8 h-8 text-[var(--text-sub)] opacity-50" />
                      <div className="text-[11px] text-[var(--text-sub)]">
                        {bridgeState.lastError || 'Waiting for worker connection. Click "Refresh Status / QR".'}
                      </div>
                    </>
                  )}
                </div>

                {/* Right: Target WhatsApp Community Picker */}
                <div className="p-4 rounded-md bg-[var(--bg-app)] border border-[var(--border-card)] space-y-3 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--text-main)]">Target WhatsApp Community</span>
                      <button
                        onClick={handleLoadWorkerGroups}
                        disabled={isLoadingGroups || liveBridgeStatus !== 'connected'}
                        className="px-2.5 py-1 rounded bg-[#87936C] hover:bg-[#77835c] text-white text-[11px] font-medium disabled:opacity-50"
                      >
                        {isLoadingGroups ? 'Loading...' : 'Fetch My Communities'}
                      </button>
                    </div>
                    <p className="text-[11px] text-[var(--text-sub)]">
                      Doctor-approved scheduled messages will automatically post to this WhatsApp Community / Announcement Group.
                    </p>

                    <div className="p-2.5 rounded bg-[var(--bg-card)] border border-[var(--border-card)] text-[11px]">
                      <span className="text-[10px] text-[var(--text-sub)] block">Currently Linked JID:</span>
                      <span className="font-mono text-[var(--text-main)] font-semibold break-all">
                        {selectedTargetJid || 'None selected'}
                      </span>
                    </div>

                    {bridgeGroups.length > 0 && (
                      <div className="max-h-48 overflow-y-auto divide-y divide-[var(--border-card)] border border-[var(--border-card)] rounded bg-[var(--bg-card)]">
                        {bridgeGroups.map(g => (
                          <div key={g.jid} className="p-2.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-medium text-[var(--text-main)] truncate">
                                {g.subject}
                                {g.isCommunityAnnounce && (
                                  <span className="ml-1.5 text-[9px] px-1.5 py-0.5 rounded bg-[#87936C]/20 text-[#27833A] font-semibold">
                                    Announcements
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-[var(--text-sub)] font-mono truncate">
                                <Users className="w-3 h-3 inline mr-1" />
                                {g.size} members • {g.jid}
                              </div>
                            </div>
                            <button
                              onClick={() => handleSetTargetCommunity(g.jid, g.subject)}
                              className={`px-2.5 py-1 rounded text-[11px] font-medium shrink-0 ${
                                selectedTargetJid === g.jid
                                  ? 'bg-[#27833A] text-white'
                                  : 'bg-[var(--bg-muted)] text-[var(--text-main)] hover:bg-[#87936C] hover:text-white'
                              }`}
                            >
                              {selectedTargetJid === g.jid ? 'Selected' : 'Select'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: PLATFORM CAPABILITIES MATRIX */}
      {activeTab === 'capabilities' && (
        <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-4 space-y-4">
          <div>
            <h3 className="text-xs font-semibold text-[var(--text-main)]">
              WhatsApp Integration Capabilities Matrix
            </h3>
            <p className="text-[11px] text-[var(--text-sub)] mt-0.5">
              Comparing Official Cloud API vs. Option B Baileys Community Bridge.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg-app)] text-[10px] text-[var(--text-sub)] uppercase font-semibold border-b border-[var(--border-card)]">
                <tr>
                  <th className="py-2.5 px-3">Operation / Capability</th>
                  <th className="py-2.5 px-3">Official Cloud API</th>
                  <th className="py-2.5 px-3">Baileys Community Bridge (Active)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-card)]/60">
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[var(--text-main)]">Auto-Post into WhatsApp Community</td>
                  <td className="py-2.5 px-3 text-rose-500 font-mono text-[11px]">Unsupported</td>
                  <td className="py-2.5 px-3 text-[#27833A] font-medium text-[11px]">Supported via Linked Clinic SIM</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[var(--text-main)]">Live Member Join &amp; Leave Tracking</td>
                  <td className="py-2.5 px-3 text-amber-600 font-mono text-[11px]">Opt-out keywords only</td>
                  <td className="py-2.5 px-3 text-[#27833A] font-medium text-[11px]">Real-time Group Join / Leave Events</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[var(--text-main)]">Read Receipt Counts per Post</td>
                  <td className="py-2.5 px-3 text-[#27833A] font-mono text-[11px]">Supported (1:1 DMs)</td>
                  <td className="py-2.5 px-3 text-[#27833A] font-medium text-[11px]">Deduplicated Read Count Sync</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[var(--text-main)]">Cost per Community Message</td>
                  <td className="py-2.5 px-3 text-[var(--text-sub)] font-mono text-[11px]">₹0.14 – ₹1.02 / member</td>
                  <td className="py-2.5 px-3 text-[#27833A] font-semibold text-[11px]">₹0 per message</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: COMMUNITY GROUPS & LINKS */}
      {activeTab === 'community_links' && (
        <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xs font-semibold text-[var(--text-main)]">
                Official WhatsApp Community &amp; Subgroup Invites
              </h3>
              <p className="text-[11px] text-[var(--text-sub)] mt-0.5">
                Manage your main community invite link and neighborhood/camp subgroups
              </p>
            </div>
            <button
              onClick={() => setIsGroupModalOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#87936C] hover:bg-[#77835c] text-white text-xs font-medium"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Subgroup</span>
            </button>
          </div>

          <div className="p-3.5 rounded bg-[var(--bg-app)] border border-[var(--border-card)] flex items-center justify-between">
            <div>
              <span className="text-[10px] text-[var(--text-sub)] uppercase font-semibold block">Primary Community Name</span>
              <span className="font-semibold text-[var(--text-main)] text-xs">{communityName}</span>
              <span className="text-[var(--text-sub)] font-mono text-[11px] block mt-1">{mainInviteLink}</span>
            </div>
            <button
              onClick={() => handleCopy(mainInviteLink, 'Main Community Link')}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--bg-muted)] border border-[var(--border-card)] text-[var(--text-main)] text-xs"
            >
              {copiedLabel === 'Main Community Link' ? <Check className="w-3 h-3 text-[#27833A]" /> : <Copy className="w-3 h-3" />}
              <span>{copiedLabel === 'Main Community Link' ? 'Copied' : 'Copy Link'}</span>
            </button>
          </div>

          <div className="divide-y divide-[var(--border-card)]">
            {(config.communityGroups || []).map(group => (
              <div key={group.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-semibold text-[var(--text-main)]">
                    {group.name}
                    {group.groupJid && (
                      <span className="ml-2 text-[10px] font-mono text-[#27833A]">({group.groupJid})</span>
                    )}
                  </div>
                  <div className="text-[10px] text-[var(--text-sub)] font-mono">{group.inviteLink}</div>
                </div>
                <button
                  onClick={() => handleCopy(group.inviteLink, group.name)}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-muted)] border border-[var(--border-card)] text-[var(--text-main)] text-[11px]"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: API CONFIGURATION */}
      {activeTab === 'api_config' && (
        <form onSubmit={handleSaveApiCredentials} className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-4 space-y-3.5 text-xs">
          {saveSuccessMsg && (
            <div className="p-2.5 rounded bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{saveSuccessMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-main)] mb-1">WhatsApp Phone Number ID</label>
              <input
                type="text"
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-app)] border border-[var(--border-card)] text-[var(--text-main)] font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-main)] mb-1">Business Account ID (WABA)</label>
              <input
                type="text"
                value={businessAccountId}
                onChange={(e) => setBusinessAccountId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-app)] border border-[var(--border-card)] text-[var(--text-main)] font-mono text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--text-main)] mb-1">Permanent System User Access Token</label>
            <input
              type="password"
              value={apiAccessToken}
              onChange={(e) => setApiAccessToken(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-app)] border border-[var(--border-card)] text-[var(--text-main)] font-mono text-xs"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--text-main)] mb-1">Webhook Verify Token</label>
            <input
              type="text"
              value={webhookVerifyToken}
              onChange={(e) => setWebhookVerifyToken(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-app)] border border-[var(--border-card)] text-[var(--text-main)] font-mono text-xs"
            />
          </div>

          <div className="pt-2 border-t border-[var(--border-card)] flex items-center justify-end">
            <button
              type="submit"
              disabled={isSavingApi}
              className="px-4 py-1.5 rounded bg-[#87936C] hover:bg-[#77835c] text-white text-xs font-medium shadow-xs"
            >
              {isSavingApi ? 'Saving...' : 'Save API Credentials'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 6: TEST CONSOLE */}
      {activeTab === 'test_console' && (
        <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-md p-4 space-y-3.5 text-xs">
          <div>
            <h3 className="text-xs font-semibold text-[var(--text-main)]">
              Live Test Message Sender
            </h3>
            <p className="text-[11px] text-[var(--text-sub)] mt-0.5">
              Send a test message to any phone number via Baileys Worker (or Cloud API / Simulation)
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-main)] mb-1">Recipient Phone Number (with Country Code)</label>
              <input
                type="text"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                placeholder="+919876543210"
                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-app)] border border-[var(--border-card)] text-[var(--text-main)] font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-main)] mb-1">Test Message Text</label>
              <input
                type="text"
                value={testText}
                onChange={(e) => setTestText(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-app)] border border-[var(--border-card)] text-[var(--text-main)] text-xs"
              />
            </div>
          </div>

          <button
            onClick={handleSendTest}
            disabled={isSendingTest}
            className="px-4 py-1.5 rounded bg-[#87936C] hover:bg-[#77835c] text-white text-xs font-medium shadow-xs flex items-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{isSendingTest ? 'Sending Test...' : 'Send Live Test Message'}</span>
          </button>

          {testResult && (
            <div
              className={`p-3 rounded border text-xs ${
                testResult.success
                  ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              }`}
            >
              <span className="font-semibold">{testResult.success ? 'Test Broadcast Succeeded' : 'Test Dispatch Failed'}</span>
              <pre className="mt-1 font-mono text-[10px] text-[var(--text-main)] overflow-x-auto">
                {JSON.stringify(testResult, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* Add Subgroup Modal */}
      {isGroupModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[var(--bg-card)] border border-[var(--border-card)] rounded-lg max-w-sm w-full p-4 space-y-3 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-[var(--border-card)] pb-2">
              <h4 className="font-semibold text-[var(--text-main)]">Add WhatsApp Subgroup</h4>
              <button onClick={() => setIsGroupModalOpen(false)} className="text-[var(--text-sub)] hover:text-[var(--text-main)]">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddGroupSubmit} className="space-y-3">
              <div>
                <label className="block text-[10px] text-[var(--text-sub)] mb-1">Group Name</label>
                <input
                  type="text"
                  required
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="e.g. Tiruppur Health Campers"
                  className="w-full px-2 py-1 rounded bg-[var(--bg-app)] border border-[var(--border-card)] text-[var(--text-main)]"
                />
              </div>

              <div>
                <label className="block text-[10px] text-[var(--text-sub)] mb-1">WhatsApp Invite Link</label>
                <input
                  type="url"
                  required
                  value={groupLink}
                  onChange={(e) => setGroupLink(e.target.value)}
                  placeholder="https://chat.whatsapp.com/..."
                  className="w-full px-2 py-1 rounded bg-[var(--bg-app)] border border-[var(--border-card)] text-[var(--text-main)] font-mono text-[11px]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsGroupModalOpen(false)}
                  className="px-3 py-1 rounded bg-[var(--bg-muted)] text-[var(--text-main)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3 py-1 rounded bg-[#87936C] hover:bg-[#77835c] text-white font-medium"
                >
                  Save Group
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
