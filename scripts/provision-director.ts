import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { ensureSeeded } from '../src/db/queries.ts';
import { users } from '../src/db/schema.ts';
import {
  generateSixDigitTemporaryPassword,
  hashPassword,
  validateNewPasswordStrength,
} from '../src/lib/portal-auth.ts';

async function provisionDirector() {
  await ensureSeeded();

  const useTemp = process.argv.includes('--temp');
  const displayNameArg = process.argv.find((a) => a.startsWith('--name='));
  const emailArg = process.argv.find((a) => a.startsWith('--email='));

  const envPassword = process.env.DIRECTOR_INITIAL_PASSWORD?.trim();
  const password = useTemp
    ? generateSixDigitTemporaryPassword()
    : envPassword || '';

  if (!useTemp) {
    if (!password) {
      console.error(
        'Error: Set DIRECTOR_INITIAL_PASSWORD in environment or pass --temp to issue a one-time temporary password.'
      );
      process.exit(1);
    }
    const strengthErr = validateNewPasswordStrength(password);
    if (strengthErr) {
      console.error(`Error: DIRECTOR_INITIAL_PASSWORD is invalid: ${strengthErr}`);
      process.exit(1);
    }
  }

  const passwordHash = await hashPassword(password);
  const displayName = displayNameArg
    ? displayNameArg.slice('--name='.length).trim()
    : 'Mr. Sulaimon Adio';
  const email = (
    emailArg
      ? emailArg.slice('--email='.length).trim()
      : process.env.DIRECTOR_INITIAL_EMAIL || 'director@dlightcollege.edu.ng'
  ).toLowerCase();

  const existing = await db
    .select()
    .from(users)
    .where(eq(users.role, 'director'))
    .limit(1);

  if (existing[0]) {
    const [updated] = await db
      .update(users)
      .set({
        passwordHash,
        mustChangePassword: useTemp,
        tokenVersion: existing[0].tokenVersion + 1,
        isActive: true,
        ...(displayNameArg ? { displayName } : {}),
        ...(emailArg ? { email } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, existing[0].id))
      .returning({
        id: users.id,
        portalId: users.portalId,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        mustChangePassword: users.mustChangePassword,
      });

    console.log('Director account credentials provisioned/updated:', updated);
    if (useTemp) {
      console.log(`One-time temporary password (share securely, change on first login): ${password}`);
    }
  } else {
    const [created] = await db
      .insert(users)
      .values({
        uid: 'director-sulaimon-adio',
        email,
        portalId: 'DR-DIRECTOR',
        displayName,
        role: 'director',
        passwordHash,
        mustChangePassword: useTemp,
        isActive: true,
      })
      .returning({
        id: users.id,
        portalId: users.portalId,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        mustChangePassword: users.mustChangePassword,
      });

    console.log('Director account created:', created);
    if (useTemp) {
      console.log(`One-time temporary password (share securely, change on first login): ${password}`);
    }
  }

  process.exit(0);
}

provisionDirector().catch((err) => {
  console.error('Failed to provision Director account:', err);
  process.exit(1);
});
