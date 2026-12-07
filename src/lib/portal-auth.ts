import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { UserRole } from '../types/school.ts';

const scryptAsync = promisify(crypto.scrypt);

declare global {
  var _portalSessionSecret: string | undefined;
  var _rateLimitMap: Map<string, number[]> | undefined;
}

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  const dbMaterial = process.env.DATABASE_URL || process.env.SQL_PASSWORD || '';
  if (dbMaterial) {
    if (!global._portalSessionSecret) {
      global._portalSessionSecret = crypto
        .createHmac('sha256', 'dlight-college-portal-session-key')
        .update(dbMaterial)
        .digest('hex');
    }
    return global._portalSessionSecret;
  }
  if (!global._portalSessionSecret) {
    global._portalSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return global._portalSessionSecret;
}

export interface PortalTokenPayload {
  sub: number;
  role: UserRole;
  tv: number;
  iat: number;
  exp: number;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  try {
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const derived = (await scryptAsync(password, salt, expectedBuf.length)) as Buffer;
    if (derived.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derived, expectedBuf);
  } catch {
    return false;
  }
}

export function generateSixDigitTemporaryPassword(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function generateRandomPortalCode(prefix: 'DS' | 'WT'): string {
  return `${prefix}-${crypto.randomInt(100000, 1000000)}`;
}

export function signPortalToken(payload: { sub: number; role: UserRole; tv: number }, ttlSeconds = 28800): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: PortalTokenPayload = {
    sub: payload.sub,
    role: payload.role,
    tv: payload.tv,
    iat: now,
    exp: now + ttlSeconds,
  };
  const encodedHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'DLC' })).toString('base64url');
  const encodedBody = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const signingInput = `${encodedHeader}.${encodedBody}`;
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(signingInput)
    .digest('base64url');
  return `${signingInput}.${signature}`;
}

export function verifyPortalToken(token: string): PortalTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [encodedHeader, encodedBody, providedSig] = parts;
  if (!encodedHeader || !encodedBody || !providedSig) return null;

  const signingInput = `${encodedHeader}.${encodedBody}`;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(signingInput)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig);
  const expectedBuf = Buffer.from(expectedSig);
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedBody, 'base64url').toString('utf8')) as PortalTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (
      typeof parsed.sub !== 'number' ||
      typeof parsed.tv !== 'number' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= now ||
      (parsed.role !== 'director' &&
        parsed.role !== 'principal' &&
        parsed.role !== 'teacher' &&
        parsed.role !== 'student')
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function checkRateLimit(
  key: string,
  maxAttempts: number,
  windowMs: number
): { allowed: boolean; retryAfterSeconds: number } {
  if (!global._rateLimitMap) {
    global._rateLimitMap = new Map();
  }
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (global._rateLimitMap.get(key) ?? []).filter((ts) => ts > cutoff);

  if (existing.length >= maxAttempts) {
    const oldest = existing[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    global._rateLimitMap.set(key, existing);
    return { allowed: false, retryAfterSeconds };
  }

  existing.push(now);
  global._rateLimitMap.set(key, existing);
  return { allowed: true, retryAfterSeconds: 0 };
}

export function validateNewPasswordStrength(password: string): string | null {
  if (password.length < 8 || password.length > 100) {
    return 'New password must be between 8 and 100 characters.';
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'New password must contain at least one letter and one number.';
  }
  return null;
}

export function computeNigerianGrade(totalScore: number): { grade: string; remark: string } {
  if (totalScore >= 75) return { grade: 'A1', remark: 'Distinction' };
  if (totalScore >= 70) return { grade: 'B2', remark: 'Very Good' };
  if (totalScore >= 65) return { grade: 'B3', remark: 'Good' };
  if (totalScore >= 60) return { grade: 'C4', remark: 'Credit' };
  if (totalScore >= 55) return { grade: 'C5', remark: 'Credit' };
  if (totalScore >= 50) return { grade: 'C6', remark: 'Credit' };
  if (totalScore >= 45) return { grade: 'D7', remark: 'Pass' };
  if (totalScore >= 40) return { grade: 'E8', remark: 'Pass' };
  return { grade: 'F9', remark: 'Needs Improvement' };
}
