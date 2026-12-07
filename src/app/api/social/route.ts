import { NextResponse } from 'next/server';
import { getDatabase, saveDatabase, logAuditAction } from '@/lib/db/storage';
import { requireSessionUser } from '@/lib/auth/session';
import { SocialMediaPost } from '@/lib/db/types';

export async function GET(req: Request) {
  const auth = await requireSessionUser(req);
  if ('response' in auth) return auth.response;

  const db = await getDatabase();
  return NextResponse.json(db.socialPosts);
}

export async function POST(req: Request) {
  try {
    const auth = await requireSessionUser(req);
    if ('response' in auth) return auth.response;

    const body = await req.json();
    const { action, post, postId } = body;
    const user = `${auth.user.name} (${auth.user.role})`;
    const db = await getDatabase();

    if (action === 'CREATE') {
      const newPost: SocialMediaPost = {
        ...post,
        id: `soc_${Date.now()}`,
        dateAdded: new Date().toISOString()
      };
      db.socialPosts.unshift(newPost);
      await logAuditAction(user, 'SOCIAL_POST_ADDED', `Added ${newPost.platform} post: "${newPost.title}"`);
      await saveDatabase(db);
      return NextResponse.json({ success: true, post: newPost });
    }

    if (action === 'DELETE') {
      db.socialPosts = db.socialPosts.filter(p => p.id !== postId);
      await saveDatabase(db);
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Internal error' }, { status: 500 });
  }
}
