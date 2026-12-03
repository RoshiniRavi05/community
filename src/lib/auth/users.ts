import crypto from 'crypto';
import { AuthUser, UserRole } from '../db/types';

export interface SystemUser extends AuthUser {
  password: string;
}

export const SYSTEM_USERS: SystemUser[] = [
  {
    id: 'user_doctor',
    username: 'doctor@dwargasai.in',
    email: 'doctor@dwargasai.in',
    password: process.env.DOCTOR_PASSWORD || 'doctor123',
    name: 'Dr. Dwaraga Sai',
    role: 'doctor',
    title: 'Chief Medical Officer (Approver)',
    avatar: 'DS'
  },
  {
    id: 'user_developer',
    username: 'developer@dwargasai.in',
    email: 'developer@dwargasai.in',
    password: process.env.DEVELOPER_PASSWORD || 'developer123',
    name: 'Community Developer',
    role: 'developer',
    title: 'Lead Developer (Scheduler)',
    avatar: 'CD'
  },
  {
    id: 'user_manager',
    username: 'manager@dwargasai.in',
    email: 'manager@dwargasai.in',
    password: process.env.MANAGER_PASSWORD || 'manager123',
    name: 'Operations Manager',
    role: 'manager',
    title: 'Community Operations (Dispatcher)',
    avatar: 'OM'
  }
];

function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function authenticateUser(usernameOrEmail: string, passwordAttempt: string): AuthUser | null {
  const cleanInput = (usernameOrEmail || '').trim().toLowerCase();
  if (!cleanInput || !passwordAttempt) return null;

  const user = SYSTEM_USERS.find(
    u => u.username.toLowerCase() === cleanInput || u.email.toLowerCase() === cleanInput
  );

  if (!user || !safeEqualStrings(user.password, passwordAttempt)) {
    return null;
  }

  const { password: _, ...publicUser } = user;
  return publicUser;
}

export function getUserById(id: string): AuthUser | null {
  const user = SYSTEM_USERS.find(u => u.id === id);
  if (!user) return null;
  const { password: _, ...publicUser } = user;
  return publicUser;
}

export function getUserByRole(role: UserRole): AuthUser | null {
  const user = SYSTEM_USERS.find(u => u.role === role);
  if (!user) return null;
  const { password: _, ...publicUser } = user;
  return publicUser;
}
