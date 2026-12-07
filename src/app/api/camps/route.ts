import { NextResponse } from 'next/server';
import { getDatabase, saveDatabase, logAuditAction } from '@/lib/db/storage';
import { requireSessionUser } from '@/lib/auth/session';
import { CampEvent } from '@/lib/db/types';

export async function GET(req: Request) {
  const auth = await requireSessionUser(req);
  if ('response' in auth) return auth.response;

  const db = await getDatabase();
  return NextResponse.json(db.camps);
}

export async function POST(req: Request) {
  try {
    const auth = await requireSessionUser(req);
    if ('response' in auth) return auth.response;

    const body = await req.json();
    const { action, camp, campId } = body;
    const user = `${auth.user.name} (${auth.user.role})`;
    const db = await getDatabase();

    if (action === 'CREATE') {
      const newCamp: CampEvent = {
        ...camp,
        id: `camp_e_${Date.now()}`,
        registeredCount: 0,
        status: 'upcoming'
      };
      db.camps.unshift(newCamp);
      await logAuditAction(user, 'CAMP_CREATED', `Created camp event: "${newCamp.title}"`);
      await saveDatabase(db);
      return NextResponse.json({ success: true, camp: newCamp });
    }

    if (action === 'UPDATE') {
      const idx = db.camps.findIndex(c => c.id === camp.id);
      if (idx !== -1) {
        db.camps[idx] = { ...db.camps[idx], ...camp };
        await logAuditAction(user, 'CAMP_UPDATED', `Updated camp: "${camp.title}"`);
        await saveDatabase(db);
        return NextResponse.json({ success: true, camp: db.camps[idx] });
      }
      return NextResponse.json({ error: 'Camp not found' }, { status: 404 });
    }

    if (action === 'DELETE') {
      const targetCamp = db.camps.find(c => c.id === campId);
      db.camps = db.camps.filter(c => c.id !== campId);
      await logAuditAction(user, 'CAMP_DELETED', `Deleted camp event: "${targetCamp?.title || campId}"`);
      await saveDatabase(db);
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Internal error' }, { status: 500 });
  }
}
