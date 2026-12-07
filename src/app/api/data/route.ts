import { NextResponse } from 'next/server';
import { getDatabase, saveDatabase, logAuditAction, getActiveStorageMode } from '@/lib/db/storage';
import { requireSessionUser } from '@/lib/auth/session';

export async function GET(req: Request) {
  const auth = await requireSessionUser(req);
  if ('response' in auth) return auth.response;

  const db = await getDatabase();
  const maskedConfig = {
    ...db.whatsappConfig,
    apiAccessToken: db.whatsappConfig.apiAccessToken
      ? '••••••••••••••••' + db.whatsappConfig.apiAccessToken.slice(-4)
      : '',
    webhookVerifyToken: db.whatsappConfig.webhookVerifyToken ? '••••••••' : ''
  };
  return NextResponse.json(
    { ...db, whatsappConfig: maskedConfig },
    { headers: { 'X-Storage-Backend': getActiveStorageMode() } }
  );
}

export async function POST(req: Request) {
  try {
    const auth = await requireSessionUser(req);
    if ('response' in auth) return auth.response;

    const body = await req.json();
    const { action, payload } = body;
    const user = `${auth.user.name} (${auth.user.role})`;
    const db = await getDatabase();

    if (action === 'TOGGLE_EMERGENCY_PAUSE') {
      db.antiSpamSettings.emergencyPauseActive = !db.antiSpamSettings.emergencyPauseActive;
      await logAuditAction(
        user,
        db.antiSpamSettings.emergencyPauseActive ? 'EMERGENCY_PAUSE_ACTIVATED' : 'EMERGENCY_PAUSE_DEACTIVATED',
        `Kill-switch set to ${db.antiSpamSettings.emergencyPauseActive}`
      );
      await saveDatabase(db);
      return NextResponse.json({ success: true, emergencyPauseActive: db.antiSpamSettings.emergencyPauseActive });
    }

    if (action === 'UPDATE_SETTINGS') {
      db.antiSpamSettings = { ...db.antiSpamSettings, ...payload };
      await logAuditAction(user, 'SETTINGS_UPDATED', 'Updated anti-spam and frequency control parameters');
      await saveDatabase(db);
      return NextResponse.json({ success: true, settings: db.antiSpamSettings });
    }

    if (action === 'RESET_DEMO_DATA') {
      const demoCampaign = db.campaigns.find(c => c.id === 'camp_demo_approval');
      if (demoCampaign) {
        demoCampaign.isDoctorApproved = false;
        demoCampaign.status = 'pending_approval';
        demoCampaign.sentCount = 0;
        demoCampaign.deliveredCount = 0;
        demoCampaign.approvedBy = undefined;
        demoCampaign.approvedAt = undefined;
      }
      await logAuditAction(user, 'DEMO_DATA_RESET', 'Reset demo campaigns to initial approval test state');
      await saveDatabase(db);
      return NextResponse.json({ success: true, message: 'Demo data refreshed' });
    }

    if (action === 'RESOLVE_ERROR') {
      const err = db.errors.find(e => e.id === payload.errorId);
      if (err) {
        err.resolved = true;
        await saveDatabase(db);
      }
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal error' }, { status: 500 });
  }
}
