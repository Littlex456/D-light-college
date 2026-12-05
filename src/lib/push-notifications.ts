import { and, eq } from 'drizzle-orm';
import { withRlsContext } from '../db/index.ts';
import { PortalHttpError } from '../db/portal-queries.ts';
import { auditLogs, pushSubscriptions } from '../db/schema.ts';
import { PortalDbUser } from '../middleware/auth.ts';

export const PUSH_NOTIFICATION_CATEGORIES = [
  { id: 'assignments', label: 'New assignments' },
  { id: 'deadlines', label: 'Upcoming deadlines' },
  { id: 'results', label: 'Published results' },
  { id: 'announcements', label: 'School announcements' },
  { id: 'timetable', label: 'Timetable changes' },
  { id: 'reminders', label: 'Important school reminders' },
] as const;

export type PushCategoryId = (typeof PUSH_NOTIFICATION_CATEGORIES)[number]['id'];

const ALLOWED_CATEGORY_IDS = new Set<string>(PUSH_NOTIFICATION_CATEGORIES.map((c) => c.id));
const DEFAULT_CATEGORIES: PushCategoryId[] = PUSH_NOTIFICATION_CATEGORIES.map((c) => c.id);

function normalizeCategories(raw: unknown): PushCategoryId[] {
  if (!Array.isArray(raw)) return DEFAULT_CATEGORIES;
  const filtered = raw
    .filter((item): item is string => typeof item === 'string')
    .filter((item): item is PushCategoryId => ALLOWED_CATEGORY_IDS.has(item));
  return Array.from(new Set(filtered));
}

function validatePushEndpoint(rawEndpoint: unknown): string {
  if (typeof rawEndpoint !== 'string' || !rawEndpoint.trim()) {
    throw new PortalHttpError(400, 'Push subscription endpoint is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint.trim());
  } catch {
    throw new PortalHttpError(400, 'Invalid push endpoint URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new PortalHttpError(400, 'Push endpoint must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new PortalHttpError(400, 'Push endpoint host is not allowed.');
  }
  return parsed.toString().slice(0, 1000);
}

export async function getPushConfigForUser(actor: PortalDbUser) {
  const vapidPublicKey =
    typeof process.env.VAPID_PUBLIC_KEY === 'string' && process.env.VAPID_PUBLIC_KEY.trim()
      ? process.env.VAPID_PUBLIC_KEY.trim()
      : null;

  return withRlsContext(actor.id, actor.role, async (tx) => {
    const subs = await tx
      .select({
        id: pushSubscriptions.id,
        categoriesJson: pushSubscriptions.categoriesJson,
        isActive: pushSubscriptions.isActive,
        updatedAt: pushSubscriptions.updatedAt,
      })
      .from(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, actor.id), eq(pushSubscriptions.isActive, true)));

    let selectedCategories: PushCategoryId[] = DEFAULT_CATEGORIES;
    if (subs[0]?.categoriesJson) {
      try {
        selectedCategories = normalizeCategories(JSON.parse(subs[0].categoriesJson));
      } catch {
        selectedCategories = DEFAULT_CATEGORIES;
      }
    }

    return {
      vapidConfigured: Boolean(vapidPublicKey),
      vapidPublicKey,
      activeDeviceCount: subs.length,
      categories: PUSH_NOTIFICATION_CATEGORIES,
      selectedCategories,
    };
  });
}

export async function upsertPushSubscriptionForUser(
  actor: PortalDbUser,
  payload: {
    endpoint: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
    categories?: unknown;
    userAgent?: string;
  }
) {
  const endpoint = validatePushEndpoint(payload.endpoint);
  const p256dh =
    typeof payload.keys?.p256dh === 'string' ? payload.keys.p256dh.trim().slice(0, 500) : '';
  const auth = typeof payload.keys?.auth === 'string' ? payload.keys.auth.trim().slice(0, 500) : '';

  if (p256dh.length < 16 || auth.length < 8) {
    throw new PortalHttpError(400, 'Valid Web Push encryption keys (p256dh and auth) are required.');
  }

  const categories = normalizeCategories(payload.categories);

  return withRlsContext(actor.id, actor.role, async (tx) => {
    const [existing] = await tx
      .select({ id: pushSubscriptions.id, userId: pushSubscriptions.userId })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, endpoint))
      .limit(1);

    if (existing && existing.userId !== actor.id) {
      throw new PortalHttpError(
        409,
        'This browser endpoint is linked to another account. Sign out or clear site permissions first.'
      );
    }

    const categoriesJson = JSON.stringify(categories);
    const userAgent = payload.userAgent ? payload.userAgent.slice(0, 250) : null;

    let subscriptionId: number;
    if (existing) {
      const [updated] = await tx
        .update(pushSubscriptions)
        .set({
          p256dh,
          auth,
          userAgent,
          categoriesJson,
          isActive: true,
          updatedAt: new Date(),
        })
        .where(and(eq(pushSubscriptions.id, existing.id), eq(pushSubscriptions.userId, actor.id)))
        .returning({ id: pushSubscriptions.id });
      subscriptionId = updated.id;
    } else {
      try {
        const [inserted] = await tx
          .insert(pushSubscriptions)
          .values({
            userId: actor.id,
            endpoint,
            p256dh,
            auth,
            userAgent,
            categoriesJson,
            isActive: true,
          })
          .returning({ id: pushSubscriptions.id });
        subscriptionId = inserted.id;
      } catch (err: unknown) {
        const pgCode =
          typeof err === 'object' && err !== null
            ? (err as { code?: string; cause?: { code?: string } }).code ||
              (err as { cause?: { code?: string } }).cause?.code
            : undefined;
        if (pgCode === '23505') {
          throw new PortalHttpError(
            409,
            'This browser endpoint is linked to another account. Sign out or clear site permissions first.'
          );
        }
        throw err;
      }
    }

    await tx.insert(auditLogs).values({
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'PUSH_SUBSCRIPTION_SAVED',
      targetType: 'push_subscription',
      targetId: String(subscriptionId),
      details: `Enabled push notifications for ${categories.length} categories.`,
    });

    return {
      subscribed: true,
      subscriptionId,
      selectedCategories: categories,
    };
  });
}

export async function updatePushPreferencesForUser(actor: PortalDbUser, rawCategories: unknown) {
  const categories = normalizeCategories(rawCategories);
  return withRlsContext(actor.id, actor.role, async (tx) => {
    const updated = await tx
      .update(pushSubscriptions)
      .set({
        categoriesJson: JSON.stringify(categories),
        updatedAt: new Date(),
      })
      .where(and(eq(pushSubscriptions.userId, actor.id), eq(pushSubscriptions.isActive, true)))
      .returning({ id: pushSubscriptions.id });

    return {
      updatedCount: updated.length,
      selectedCategories: categories,
    };
  });
}

export async function deletePushSubscriptionForUser(actor: PortalDbUser, endpoint?: string) {
  return withRlsContext(actor.id, actor.role, async (tx) => {
    const whereClause = endpoint
      ? and(eq(pushSubscriptions.userId, actor.id), eq(pushSubscriptions.endpoint, endpoint))
      : eq(pushSubscriptions.userId, actor.id);

    const removed = await tx
      .delete(pushSubscriptions)
      .where(whereClause)
      .returning({ id: pushSubscriptions.id });

    return { removedCount: removed.length };
  });
}
