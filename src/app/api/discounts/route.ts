import { NextResponse } from 'next/server';
import { getDatabase, saveDatabase, logAuditAction } from '@/lib/db/storage';
import { requireSessionUser } from '@/lib/auth/session';
import { DiscountOffer } from '@/lib/db/types';

export async function GET(req: Request) {
  const auth = await requireSessionUser(req);
  if ('response' in auth) return auth.response;

  const db = await getDatabase();
  return NextResponse.json(db.discounts);
}

export async function POST(req: Request) {
  try {
    const auth = await requireSessionUser(req);
    if ('response' in auth) return auth.response;

    const body = await req.json();
    const { action, discount, discountId } = body;
    const user = `${auth.user.name} (${auth.user.role})`;
    const db = await getDatabase();

    if (action === 'CREATE') {
      const newDiscount: DiscountOffer = {
        ...discount,
        id: `disc_${Date.now()}`,
        code: discount.code.toUpperCase().trim(),
        usedCount: 0,
        status: 'active'
      };
      db.discounts.unshift(newDiscount);
      await logAuditAction(user, 'DISCOUNT_CREATED', `Created discount promo code: "${newDiscount.code}"`);
      await saveDatabase(db);
      return NextResponse.json({ success: true, discount: newDiscount });
    }

    if (action === 'DELETE') {
      db.discounts = db.discounts.filter(d => d.id !== discountId);
      await saveDatabase(db);
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Internal error' }, { status: 500 });
  }
}
