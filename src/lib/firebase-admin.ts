import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const FIREBASE_CERT_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedLocalProjectId: string | null = null;
function resolveFirebaseProjectId(): string {
  const fromEnv =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
    '';
  if (fromEnv) return fromEnv;
  if (cachedLocalProjectId !== null) return cachedLocalProjectId;

  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: unknown };
      if (typeof parsed?.projectId === 'string' && parsed.projectId.trim()) {
        cachedLocalProjectId = parsed.projectId.trim();
        return cachedLocalProjectId;
      }
    }
  } catch {
    // Ignore missing/unreadable local config
  }
  cachedLocalProjectId = '';
  return '';
}

export interface DecodedFirebaseIdToken {
  uid: string;
  sub: string;
  aud: string;
  iss: string;
  exp: number;
  iat: number;
  auth_time: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  [key: string]: unknown;
}

interface CertCache {
  certs: Record<string, string>;
  fetchedAtMs: number;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;
let inflightCertFetch: Promise<Record<string, string>> | null = null;

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 300;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return 300;
  const seconds = Number.parseInt(match[1], 10);
  if (!Number.isFinite(seconds) || seconds <= 0) return 300;
  return Math.max(60, Math.min(seconds, 86400));
}

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && now < certCache.expiresAtMs) {
    return certCache.certs;
  }

  if (!forceRefresh && inflightCertFetch) {
    return inflightCertFetch;
  }

  const fetchPromise = (async () => {
    const response = await fetch(FIREBASE_CERT_URL, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch Firebase public certificates (${response.status}).`);
    }
    const body = (await response.json()) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('Unexpected Firebase certificate response format.');
    }
    const certs: Record<string, string> = {};
    for (const [kid, pem] of Object.entries(body as Record<string, unknown>)) {
      if (typeof pem === 'string' && pem.includes('BEGIN CERTIFICATE')) {
        certs[kid] = pem;
      }
    }
    const maxAgeSec = parseMaxAgeSeconds(response.headers.get('cache-control'));
    const fetchedAtMs = Date.now();
    certCache = {
      certs,
      fetchedAtMs,
      expiresAtMs: fetchedAtMs + maxAgeSec * 1000,
    };
    return certs;
  })();

  inflightCertFetch = fetchPromise;
  try {
    return await fetchPromise;
  } finally {
    if (inflightCertFetch === fetchPromise) {
      inflightCertFetch = null;
    }
  }
}

function decodeBase64UrlJson(segment: string, label: string): Record<string, unknown> {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${label} is not a JSON object.`);
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error(`Invalid Firebase ID token ${label}.`);
  }
}

export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedFirebaseIdToken> {
  if (typeof idToken !== 'string' || !idToken.trim()) {
    throw new Error('Firebase ID token must be a non-empty string.');
  }

  const parts = idToken.trim().split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('Malformed Firebase ID token.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson(headerB64, 'header');
  const payload = decodeBase64UrlJson(payloadB64, 'payload');

  if (header.alg !== 'RS256') {
    throw new Error('Unsupported Firebase ID token signing algorithm.');
  }
  const kid = typeof header.kid === 'string' ? header.kid.trim() : '';
  if (!kid) {
    throw new Error('Firebase ID token missing key ID (kid).');
  }

  const projectId = resolveFirebaseProjectId();

  if (!projectId) {
    throw new Error('Firebase projectId is not configured.');
  }

  let certs = await getFirebasePublicCerts(false);
  let certPem = certs[kid];
  if (!certPem) {
    const recentlyFetched = certCache && Date.now() - certCache.fetchedAtMs < 10_000;
    if (!recentlyFetched) {
      certs = await getFirebasePublicCerts(true);
      certPem = certs[kid];
    }
  }

  if (!certPem) {
    throw new Error('Unable to match Firebase ID token signing key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = Buffer.from(sigB64, 'base64url');
  if (!verifier.verify(certPem, signature)) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = payload.exp;
  const iat = payload.iat;
  const authTime = payload.auth_time;
  const sub = payload.sub;
  const aud = payload.aud;
  const iss = payload.iss;

  if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= nowSec) {
    throw new Error('Firebase ID token has expired.');
  }
  if (typeof iat !== 'number' || !Number.isFinite(iat) || iat > nowSec + 60) {
    throw new Error('Firebase ID token issued-at time is invalid.');
  }
  if (typeof authTime !== 'number' || !Number.isFinite(authTime) || authTime > nowSec + 60) {
    throw new Error('Firebase ID token auth_time is invalid.');
  }
  if (aud !== projectId) {
    throw new Error('Firebase ID token audience mismatch.');
  }
  if (iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase ID token issuer mismatch.');
  }
  if (typeof sub !== 'string' || sub.length === 0 || sub.length > 128) {
    throw new Error('Firebase ID token subject (sub) is invalid.');
  }

  return {
    ...(payload as DecodedFirebaseIdToken),
    uid: sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    email_verified: typeof payload.email_verified === 'boolean' ? payload.email_verified : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
  };
}

export const adminAuth = {
  verifyIdToken: verifyFirebaseIdToken,
};

