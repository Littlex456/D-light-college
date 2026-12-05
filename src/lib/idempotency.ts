import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';

interface CachedResponse {
  statusCode: number;
  body: unknown;
  expiresAt: number;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const AUTH_SESSION_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/principal-google',
  '/api/auth/change-password',
  '/api/auth/logout',
]);

const inFlightKeys = new Map<string, number>();
const completedCache = new Map<string, CachedResponse>();

const IN_FLIGHT_MAX_MS = 60_000;
const EXPLICIT_KEY_TTL_MS = 15_000;
const FINGERPRINT_TTL_MS = 2_500;

function cleanupExpired(now: number) {
  for (const [k, startedAt] of inFlightKeys.entries()) {
    if (now - startedAt > IN_FLIGHT_MAX_MS) {
      inFlightKeys.delete(k);
    }
  }
  for (const [k, entry] of completedCache.entries()) {
    if (entry.expiresAt <= now) {
      completedCache.delete(k);
    }
  }
}

export function preventDuplicateRequests() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
      return next();
    }

    const now = Date.now();
    if (completedCache.size > 400 || inFlightKeys.size > 150) {
      cleanupExpired(now);
    }

    const authReq = req as Request & { dbUser?: { id?: number } };
    const authHeader =
      typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
    const actorScope = authReq.dbUser?.id
      ? `u:${authReq.dbUser.id}`
      : authHeader
        ? `tok:${crypto.createHash('sha256').update(authHeader).digest('hex').slice(0, 16)}`
        : `ip:${req.ip || 'anon'}`;

    const fullPath = `${req.baseUrl}${req.path}`;
    const routeKey = `${req.method.toUpperCase()}:${fullPath}`;
    const rawHeaderKey = req.headers['x-idempotency-key'];
    const explicitKey =
      typeof rawHeaderKey === 'string' && rawHeaderKey.trim()
        ? rawHeaderKey.trim().slice(0, 120)
        : null;

    let dedupeKey: string;
    let ttlMs: number;
    if (explicitKey) {
      dedupeKey = `idem:${actorScope}:${routeKey}:${explicitKey}`;
      ttlMs = EXPLICIT_KEY_TTL_MS;
    } else {
      const payloadHash = crypto
        .createHash('sha256')
        .update(JSON.stringify(req.body ?? {}))
        .digest('hex')
        .slice(0, 24);
      dedupeKey = `fp:${actorScope}:${routeKey}:${payloadHash}`;
      ttlMs = AUTH_SESSION_PATHS.has(fullPath) ? 0 : FINGERPRINT_TTL_MS;
    }

    if (ttlMs > 0) {
      const cached = completedCache.get(dedupeKey);
      if (cached && cached.expiresAt > now) {
        return res.status(cached.statusCode).json(cached.body);
      }
    }

    const activeStart = inFlightKeys.get(dedupeKey);
    if (activeStart && now - activeStart < IN_FLIGHT_MAX_MS) {
      return res.status(409).json({
        error: 'This request is already being processed. Please wait.',
        code: 'DUPLICATE_IN_FLIGHT',
      });
    }

    inFlightKeys.set(dedupeKey, now);

    let capturedBody: unknown = undefined;
    const originalJson = res.json.bind(res);
    res.json = ((body?: unknown) => {
      capturedBody = body;
      return originalJson(body);
    }) as Response['json'];

    let cleaned = false;
    const releaseLock = () => {
      if (cleaned) return;
      cleaned = true;
      inFlightKeys.delete(dedupeKey);
    };

    res.on('finish', () => {
      releaseLock();
      if (
        ttlMs > 0 &&
        res.statusCode >= 200 &&
        res.statusCode < 300 &&
        capturedBody !== undefined
      ) {
        completedCache.set(dedupeKey, {
          statusCode: res.statusCode,
          body: capturedBody,
          expiresAt: Date.now() + ttlMs,
        });
      }
    });

    res.on('close', releaseLock);
    return next();
  };
}
