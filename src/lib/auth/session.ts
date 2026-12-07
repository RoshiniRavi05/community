import crypto from 'crypto';
import { SignJWT, jwtVerify } from 'jose';
import { NextResponse } from 'next/server';
import { AuthUser, UserRole } from '../db/types';

export const SESSION_COOKIE_NAME = 'dwaragasai_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getJwtSecretKey(): Uint8Array {
  const configured = (process.env.JWT_SECRET || '').trim();
  if (!configured && process.env.NODE_ENV === 'production') {
    throw new Error('CRITICAL SECURITY ERROR: JWT_SECRET environment variable must be configured in production.');
  }
  const secret = configured || 'dwaragasai-dev-jwt-secret-local-only';
  return new TextEncoder().encode(secret);
}

/**
 * Signs an authenticated user profile into an HMAC-SHA256 JWT.
 */
export async function signSessionToken(user: AuthUser): Promise<string> {
  return new SignJWT({
    sub: user.id,
    username: user.username,
    email: user.email,
    name: user.name,
    role: user.role,
    title: user.title,
    avatar: user.avatar
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(getJwtSecretKey());
}

/**
 * Verifies a signed session JWT and returns the public AuthUser payload or null.
 */
export async function verifySessionToken(token: string | undefined | null): Promise<AuthUser | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getJwtSecretKey(), {
      algorithms: ['HS256']
    });
    if (!payload.sub || !payload.role || !payload.username) {
      return null;
    }
    return {
      id: String(payload.sub),
      username: String(payload.username),
      email: String(payload.email || payload.username),
      name: String(payload.name || payload.username),
      role: payload.role as UserRole,
      title: String(payload.title || ''),
      avatar: String(payload.avatar || 'US')
    };
  } catch {
    return null;
  }
}

/**
 * Extracts a named cookie from a standard Request Cookie header.
 */
export function extractCookieValue(req: Request, name: string): string | null {
  const cookieHeader = req.headers.get('cookie');
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return null;
}

/**
 * Reads and verifies the authenticated user from the incoming request's HTTP-only cookie.
 */
export async function getSessionUser(req: Request): Promise<AuthUser | null> {
  const token = extractCookieValue(req, SESSION_COOKIE_NAME);
  return verifySessionToken(token);
}

/**
 * Attaches the signed HTTP-only session cookie onto a NextResponse.
 */
export function attachSessionCookie(res: NextResponse, token: string): NextResponse {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS
  });
  return res;
}

/**
 * Clears the HTTP-only session cookie on logout.
 */
export function clearSessionCookie(res: NextResponse): NextResponse {
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0
  });
  return res;
}

/**
 * Checks whether a role is a scheduler/dispatcher role (developer or manager).
 */
export function isSchedulerRole(role: UserRole | undefined | null): boolean {
  return role === 'developer' || role === 'manager';
}

/**
 * Verifies an authenticated session cookie; returns either the AuthUser or a 401 NextResponse.
 */
export async function requireSessionUser(
  req: Request
): Promise<{ user: AuthUser } | { response: NextResponse }> {
  const user = await getSessionUser(req);
  if (!user) {
    return {
      response: NextResponse.json(
        { error: 'Authentication required. Please sign in.' },
        { status: 401 }
      )
    };
  }
  return { user };
}

/**
 * Authorizes either a valid CRON_SECRET bearer/header token OR an authenticated user session.
 */
export async function authorizeCronOrSession(req: Request): Promise<boolean> {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (cronSecret) {
    const authHeader = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() || '';
    const cronHeader = (req.headers.get('x-cron-secret') || '').trim();
    if ((authHeader && safeEqualStrings(authHeader, cronSecret)) || (cronHeader && safeEqualStrings(cronHeader, cronSecret))) {
      return true;
    }
  }
  const user = await getSessionUser(req);
  return Boolean(user);
}
