import { NextResponse } from 'next/server';
import { authenticateUser, getUserByRole, SYSTEM_USERS } from '@/lib/auth/users';
import {
  attachSessionCookie,
  clearSessionCookie,
  getSessionUser,
  signSessionToken
} from '@/lib/auth/session';
import { logAuditAction } from '@/lib/db/storage';
import { UserRole } from '@/lib/db/types';

export async function GET(req: Request) {
  const currentUser = await getSessionUser(req);
  const publicUsers = SYSTEM_USERS.map(({ password: _, ...u }) => u);
  return NextResponse.json({
    authenticated: Boolean(currentUser),
    currentUser,
    users: publicUsers
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { action, username, email, password, role } = body;

    if (action === 'LOGIN' || (!action && (username || email))) {
      const loginIdentifier = username || email;
      const user = authenticateUser(loginIdentifier, password);

      if (!user) {
        return NextResponse.json(
          { error: 'Invalid username or password. Please check your credentials.' },
          { status: 401 }
        );
      }

      const token = await signSessionToken(user);
      await logAuditAction(
        `${user.name} (${user.role})`,
        'USER_LOGIN',
        `Logged in as ${user.role.toUpperCase()} (${user.username})`
      );

      const res = NextResponse.json({ success: true, user });
      return attachSessionCookie(res, token);
    }

    if (action === 'SWITCH_ROLE') {
      if (process.env.DISABLE_DEMO_ROLE_SWITCH === 'true') {
        return NextResponse.json(
          { error: 'Role switching is disabled in this environment. Please sign in with credentials.' },
          { status: 403 }
        );
      }

      const existingSession = await getSessionUser(req);
      if (!existingSession) {
        return NextResponse.json(
          { error: 'Authentication required before switching roles.' },
          { status: 401 }
        );
      }

      const targetRole: UserRole =
        role === 'doctor' || role === 'manager' || role === 'developer'
          ? role
          : existingSession.role === 'doctor'
            ? 'developer'
            : 'doctor';

      const nextUser = getUserByRole(targetRole);
      if (!nextUser) {
        return NextResponse.json({ error: 'Target role user not found.' }, { status: 404 });
      }

      const token = await signSessionToken(nextUser);
      await logAuditAction(
        `${nextUser.name} (${nextUser.role})`,
        'ROLE_SWITCHED',
        `Switched active role from ${existingSession.role.toUpperCase()} to ${nextUser.role.toUpperCase()}`
      );

      const res = NextResponse.json({ success: true, user: nextUser });
      return attachSessionCookie(res, token);
    }

    if (action === 'LOGOUT') {
      const sessionUser = await getSessionUser(req);
      const actor = sessionUser ? `${sessionUser.name} (${sessionUser.role})` : (body.user || 'User');
      await logAuditAction(actor, 'USER_LOGOUT', 'User signed out of the session');
      const res = NextResponse.json({ success: true });
      return clearSessionCookie(res);
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal authentication error' },
      { status: 500 }
    );
  }
}
