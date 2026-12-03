import { NextResponse } from 'next/server';
import { runSchedulerExecution } from '@/lib/scheduler/engine';
import { authorizeCronOrSession } from '@/lib/auth/session';

async function handleScheduler(req: Request) {
  const authorized = await authorizeCronOrSession(req);
  if (!authorized) {
    return NextResponse.json(
      { error: 'Unauthorized: Valid session or CRON_SECRET required.' },
      { status: 401 }
    );
  }

  const result = await runSchedulerExecution();
  return NextResponse.json({
    timestamp: new Date().toISOString(),
    status: 'success',
    ...result
  });
}

export async function GET(req: Request) {
  return handleScheduler(req);
}

export async function POST(req: Request) {
  return handleScheduler(req);
}
