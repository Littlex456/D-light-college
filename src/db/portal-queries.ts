import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  computeNigerianGrade,
  generateRandomPortalCode,
  generateSixDigitTemporaryPassword,
  hashPassword,
  signPortalToken,
  verifyPassword,
} from '../lib/portal-auth.ts';
import { PortalDbUser } from '../middleware/auth.ts';
import {
  ClassmateDirectoryItem,
  TeacherDirectoryItem,
  UserRole,
} from '../types/school.ts';
import { DbTx, db, withRlsContext } from './index.ts';
import { normalizeSubjectNameKey } from './default-subjects.ts';
import { ensureSeeded } from './queries.ts';
import {
  getStudentPublishedTimetable,
  getTeacherPublishedTimetable,
} from './timetable-queries.ts';
import {
  getLagosDateString,
  getLagosTimeHHMM,
  getPreviousLagosDateString,
} from '../lib/time-utils.ts';
import {
  ATTENDANCE_GRACE_PERIOD_MINUTES,
  evaluateAttendanceLateness,
  formatClassLabel,
  getMaxAcceptableGpsAccuracyMeters,
  getOfficialClassOrder,
  isOfficialClassName,
} from '../lib/academic-helpers.ts';
import {
  academicSessions,
  academicTerms,
  admissionApplications,
  announcements,
  assessmentComponents,
  assessmentResults,
  assignmentSubmissions,
  assignments,
  auditLogs,
  classSubjects,
  contactEnquiries,
  galleryItems,
  geofenceSettings,
  gradingScales,
  loginAttempts,
  notificationReads,
  notifications,
  paymentTransactions,
  schoolClasses,
  schoolDocuments,
  schoolFees,
  studentAttendance,
  students,
  subjects,
  teacherAssignments,
  teacherAttendance,
  teacherAttendanceAttempts,
  teachers,
  timetableEntries,
  users,
} from './schema.ts';

import { PortalHttpError } from '../lib/portal-errors.ts';
export { PortalHttpError };

const MAX_FAILED_IP_ATTEMPTS = 5;
const MAX_FAILED_GLOBAL_ATTEMPTS = 8;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

function computeAgeFromDob(dob: string): number | null {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const birth = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - birth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < birth.getUTCDate())) {
    age -= 1;
  }
  return age >= 0 && age <= 120 ? age : null;
}

async function recordFailedAttempt(identifier: string, ipAddress: string, threshold: number) {
  const existing = await db
    .select()
    .from(loginAttempts)
    .where(and(eq(loginAttempts.identifier, identifier), eq(loginAttempts.ipAddress, ipAddress)))
    .limit(1);

  const now = new Date();
  const current = existing[0];
  const nextCount = (current?.failedCount ?? 0) + 1;
  const lockedUntil =
    nextCount >= threshold ? new Date(now.getTime() + LOCKOUT_DURATION_MS) : null;

  await db
    .insert(loginAttempts)
    .values({
      identifier,
      ipAddress,
      failedCount: nextCount,
      lockedUntil,
      lastAttemptAt: now,
    })
    .onConflictDoUpdate({
      target: [loginAttempts.identifier, loginAttempts.ipAddress],
      set: {
        failedCount: nextCount,
        lockedUntil,
        lastAttemptAt: now,
      },
    });
}

async function clearLoginAttempts(identifier: string, ipAddress: string) {
  await db
    .delete(loginAttempts)
    .where(
      and(
        eq(loginAttempts.identifier, identifier),
        or(eq(loginAttempts.ipAddress, ipAddress), eq(loginAttempts.ipAddress, '*'))
      )
    );
}

export async function authenticatePortalCredentials(
  rawIdentifier: string,
  password: string,
  ipAddress: string,
  preferredRoles?: UserRole[]
) {
  await ensureSeeded();
  const normalized = rawIdentifier.trim().toUpperCase();
  const normalizedLower = rawIdentifier.trim().toLowerCase();
  const lockKey = normalized || normalizedLower;

  const lockRows = await db
    .select()
    .from(loginAttempts)
    .where(
      and(
        eq(loginAttempts.identifier, lockKey),
        or(eq(loginAttempts.ipAddress, ipAddress), eq(loginAttempts.ipAddress, '*'))
      )
    );

  const now = new Date();
  for (const row of lockRows) {
    if (row.lockedUntil && row.lockedUntil > now) {
      const minutesLeft = Math.max(1, Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 60000));
      throw new PortalHttpError(
        429,
        `Account login temporarily locked due to repeated failed attempts. Try again in ${minutesLeft} minute(s).`
      );
    }
  }

  const matchedUsers = await db
    .select()
    .from(users)
    .where(or(eq(users.portalId, normalized), eq(users.email, normalizedLower)))
    .limit(10);

  const normalizedPreferred = new Set(
    (preferredRoles ?? []).filter(
      (r): r is UserRole =>
        r === 'director' || r === 'principal' || r === 'teacher' || r === 'student'
    )
  );

  // Order candidates: exact portalId match first, then preferred role match, then active accounts
  const sortedCandidates = [...matchedUsers].sort((a, b) => {
    const aPortalExact = a.portalId === normalized ? 0 : 1;
    const bPortalExact = b.portalId === normalized ? 0 : 1;
    if (aPortalExact !== bPortalExact) return aPortalExact - bPortalExact;

    const aPref = normalizedPreferred.has(a.role as UserRole) ? 0 : 1;
    const bPref = normalizedPreferred.has(b.role as UserRole) ? 0 : 1;
    if (aPref !== bPref) return aPref - bPref;

    const aActive = a.isActive ? 0 : 1;
    const bActive = b.isActive ? 0 : 1;
    return aActive - bActive;
  });

  let userRow: (typeof matchedUsers)[number] | undefined = sortedCandidates[0];
  let validRole: UserRole | null = null;
  let passwordValid = false;

  for (const candidate of sortedCandidates) {
    const candidateRole =
      candidate.role === 'director' ||
      candidate.role === 'principal' ||
      candidate.role === 'teacher' ||
      candidate.role === 'student'
        ? (candidate.role as UserRole)
        : null;
    if (!candidateRole || !candidate.isActive || !candidate.passwordHash) {
      continue;
    }
    const ok = await verifyPassword(password, candidate.passwordHash);
    if (ok) {
      userRow = candidate;
      validRole = candidateRole;
      passwordValid = true;
      break;
    }
  }

  if (!passwordValid || !userRow || !validRole) {
    const fallbackRole =
      userRow?.role === 'director' ||
      userRow?.role === 'principal' ||
      userRow?.role === 'teacher' ||
      userRow?.role === 'student'
        ? (userRow.role as UserRole)
        : null;
    const failureReason = !userRow
      ? 'Unknown Portal ID or email.'
      : !userRow.isActive
        ? 'Account is inactive.'
        : !userRow.passwordHash
          ? 'No password configured for account.'
          : 'Invalid password provided.';
    await Promise.all([
      recordFailedAttempt(lockKey, ipAddress, MAX_FAILED_IP_ATTEMPTS),
      recordFailedAttempt(lockKey, '*', MAX_FAILED_GLOBAL_ATTEMPTS),
    ]);
    try {
      await withRlsContext(null, 'system_auth', async (tx) => {
        await writeAuditLog(
          tx,
          null,
          fallbackRole ?? 'anonymous',
          'PORTAL_LOGIN_FAILED',
          'auth',
          userRow?.portalId ?? lockKey.slice(0, 60),
          `Failed portal login attempt for identifier "${lockKey.slice(0, 60)}".`,
          {
            status: 'failure',
            failureReason,
          }
        );
      });
    } catch {
      // ignore audit errors during failed login
    }
    throw new PortalHttpError(401, 'Invalid Portal ID/email or password.');
  }

  await clearLoginAttempts(lockKey, ipAddress);

  try {
    await withRlsContext(userRow.id, validRole, async (tx) => {
      await writeAuditLog(
        tx,
        userRow.id,
        validRole,
        'PORTAL_LOGIN',
        'auth',
        userRow.portalId ?? String(userRow.id),
        `${userRow.portalId ?? userRow.displayName ?? userRow.email} signed in (${validRole}).`,
        {
          status: 'success',
        }
      );
    });
  } catch {
    // non-fatal if login audit write fails
  }

  const token = signPortalToken({
    sub: userRow.id,
    role: validRole,
    tv: userRow.tokenVersion,
  });

  return {
    token,
    user: {
      id: userRow.id,
      uid: userRow.uid,
      portalId: userRow.portalId,
      email: userRow.email,
      displayName: userRow.displayName,
      role: validRole,
      mustChangePassword: userRow.mustChangePassword,
    },
  };
}

export async function authenticatePrincipalGoogle(email: string, uid: string, displayName?: string) {
  await ensureSeeded();
  const normalizedEmail = email.trim().toLowerCase();
  const rows = await db
    .select()
    .from(users)
    .where(and(eq(users.email, normalizedEmail), eq(users.role, 'principal')))
    .limit(1);

  const userRow = rows[0];
  if (!userRow || !userRow.isActive) {
    try {
      await withRlsContext(null, 'system_auth', async (tx) => {
        await writeAuditLog(
          tx,
          null,
          'anonymous',
          'PORTAL_LOGIN_FAILED',
          'auth',
          normalizedEmail.slice(0, 60),
          `Unauthorized Google Principal login attempt for "${normalizedEmail.slice(0, 60)}".`,
          {
            status: 'failure',
            failureReason: !userRow
              ? 'Google account is not linked to an active Principal account.'
              : 'Principal account is inactive.',
          }
        );
      });
    } catch {
      // non-fatal if login audit write fails
    }
    throw new PortalHttpError(
      403,
      'This Google account is not authorized for the Principal Portal.'
    );
  }

  if (userRow.uid !== uid && uid) {
    await db
      .update(users)
      .set({
        uid,
        displayName: userRow.displayName ?? displayName ?? 'Mr. Wasiu Adio',
        updatedAt: new Date(),
      })
      .where(eq(users.id, userRow.id));
  }

  try {
    await withRlsContext(userRow.id, 'principal', async (tx) => {
      await writeAuditLog(
        tx,
        userRow.id,
        'principal',
        'PORTAL_LOGIN',
        'auth',
        userRow.portalId ?? String(userRow.id),
        `${userRow.portalId ?? userRow.displayName ?? userRow.email} signed in via Google (principal).`,
        {
          status: 'success',
        }
      );
    });
  } catch {
    // non-fatal if login audit write fails
  }

  const token = signPortalToken({
    sub: userRow.id,
    role: 'principal',
    tv: userRow.tokenVersion,
  });

  return {
    token,
    user: {
      id: userRow.id,
      uid: uid || userRow.uid,
      portalId: userRow.portalId,
      email: userRow.email,
      displayName: userRow.displayName,
      role: 'principal' as UserRole,
      mustChangePassword: false,
    },
  };
}

export async function changePortalPassword(
  actor: PortalDbUser,
  currentPassword: string,
  newPassword: string
) {
  const rows = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
  const userRow = rows[0];
  if (!userRow || !userRow.isActive) {
    throw new PortalHttpError(404, 'Account not found.');
  }

  if (userRow.passwordHash) {
    const ok = await verifyPassword(currentPassword, userRow.passwordHash);
    if (!ok) {
      throw new PortalHttpError(400, 'Your current password is incorrect.');
    }
  } else if (actor.role !== 'principal') {
    throw new PortalHttpError(400, 'Current temporary password is required.');
  }

  const newHash = await hashPassword(newPassword);
  const nextVersion = userRow.tokenVersion + 1;

  const [updated] = await db
    .update(users)
    .set({
      passwordHash: newHash,
      mustChangePassword: false,
      tokenVersion: nextVersion,
      updatedAt: new Date(),
    })
    .where(eq(users.id, actor.id))
    .returning();

  await withRlsContext(actor.id, actor.role, async (tx) => {
    await writeAuditLog(
      tx,
      actor.id,
      actor.role,
      'PASSWORD_CHANGED',
      'user',
      String(actor.id),
      `${actor.portalId ?? actor.email ?? 'User'} updated their portal password.`,
      {
        previousValues: { mustChangePassword: userRow.mustChangePassword },
        updatedValues: { mustChangePassword: false },
        status: 'success',
      }
    );
  });

  const token = signPortalToken({
    sub: updated.id,
    role: actor.role,
    tv: updated.tokenVersion,
  });

  return {
    token,
    user: {
      id: updated.id,
      uid: updated.uid,
      portalId: updated.portalId,
      email: updated.email,
      displayName: updated.displayName,
      role: actor.role,
      mustChangePassword: updated.mustChangePassword,
    },
  };
}

export async function logoutPortalUser(actor: PortalDbUser) {
  await db
    .update(users)
    .set({
      tokenVersion: sql`${users.tokenVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, actor.id));
}

async function writeAuditLog(
  tx: DbTx,
  actorUserId: number | null,
  actorRole: string,
  action: string,
  targetType: string,
  targetId: string | null,
  details: string,
  options?: {
    previousValues?: unknown;
    updatedValues?: unknown;
    status?: 'success' | 'failure';
    failureReason?: string | null;
  }
) {
  await tx.insert(auditLogs).values({
    actorUserId,
    actorRole,
    action,
    targetType,
    targetId,
    details,
    previousValuesJson:
      options?.previousValues !== undefined ? JSON.stringify(options.previousValues) : null,
    updatedValuesJson:
      options?.updatedValues !== undefined ? JSON.stringify(options.updatedValues) : null,
    status: options?.status ?? 'success',
    failureReason: options?.failureReason ?? null,
  });
}

// ============================================================================
// PRINCIPAL QUERIES
// ============================================================================

export async function getPrincipalOverview(actor: PortalDbUser) {
  await ensureSeeded();
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const studentRows = await tx.select().from(students);
    const teacherRows = await tx.select().from(teachers);
    const classRows = await tx
      .select()
      .from(schoolClasses)
      .orderBy(asc(schoolClasses.section), asc(schoolClasses.name), asc(schoolClasses.arm));
    const subjectRows = await tx.select().from(subjects).orderBy(asc(subjects.name));
    const admissionsRows = await tx
      .select()
      .from(admissionApplications)
      .orderBy(desc(admissionApplications.createdAt))
      .limit(50);
    const enquiryRows = await tx
      .select()
      .from(contactEnquiries)
      .orderBy(desc(contactEnquiries.createdAt))
      .limit(50);
    const feeRows = await tx.select().from(schoolFees);
    const resultRows = await tx.select().from(assessmentResults);
    const recentAudits = await tx
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(40);
    const sessionRows = await tx
      .select()
      .from(academicSessions)
      .orderBy(desc(academicSessions.isCurrent), desc(academicSessions.id));
    const termRows = await tx
      .select()
      .from(academicTerms)
      .orderBy(desc(academicTerms.isCurrent), asc(academicTerms.id));
    const gradingRows = await tx
      .select()
      .from(gradingScales)
      .orderBy(asc(gradingScales.displayOrder), desc(gradingScales.minScore));
    const componentRows = await tx
      .select()
      .from(assessmentComponents)
      .where(eq(assessmentComponents.isActive, true))
      .orderBy(asc(assessmentComponents.displayOrder));
    const [geoRow] = await tx
      .select()
      .from(geofenceSettings)
      .where(eq(geofenceSettings.key, 'primary'))
      .limit(1);

    const today = getLagosDateString();
    const todayAttendance = await tx
      .select()
      .from(studentAttendance)
      .where(eq(studentAttendance.date, today));

    const countByClass = new Map<number, number>();
    for (const st of studentRows) {
      if (st.classId && st.enrollmentStatus === 'active') {
        countByClass.set(st.classId, (countByClass.get(st.classId) ?? 0) + 1);
      }
    }

    const totalFeesDue = feeRows.reduce((sum, f) => sum + f.amountDue, 0);
    const totalFeesPaid = feeRows.reduce((sum, f) => sum + f.amountPaid, 0);
    const sortedClasses = [...classRows].sort(
      (a, b) => getOfficialClassOrder(a.name) - getOfficialClassOrder(b.name)
    );

    return {
      stats: {
        activeStudents: studentRows.filter((s) => s.enrollmentStatus === 'active').length,
        totalStudents: studentRows.length,
        activeTeachers: teacherRows.filter((t) => t.employmentStatus === 'active').length,
        totalTeachers: teacherRows.length,
        totalClasses: sortedClasses.length,
        totalSubjects: subjectRows.length,
        pendingAdmissions: admissionsRows.filter((a) => a.status === 'submitted').length,
        newEnquiries: enquiryRows.filter((e) => e.status === 'new').length,
        presentToday: todayAttendance.filter((a) => a.status === 'present').length,
        publishedResultsCount: resultRows.filter(
          (r) => r.status === 'published' || r.status === 'approved'
        ).length,
        draftResultsCount: resultRows.filter(
          (r) => r.status === 'draft' || r.status === 'rejected'
        ).length,
        totalFeesDue,
        totalFeesPaid,
      },
      sessions: sessionRows,
      terms: termRows,
      classes: sortedClasses.map((c) => ({
        ...c,
        enrolledCount: countByClass.get(c.id) ?? 0,
      })),
      subjects: subjectRows,
      gradingScales: gradingRows,
      assessmentComponents: componentRows,
      geofence: geoRow ?? null,
      admissions: admissionsRows,
      enquiries: enquiryRows,
      auditLogs: recentAudits,
    };
  });
}

export async function updateAdmissionStatusByPrincipal(
  actor: PortalDbUser,
  id: number,
  status: string
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [updated] = await tx
      .update(admissionApplications)
      .set({ status })
      .where(eq(admissionApplications.id, id))
      .returning();
    if (updated) {
      await writeAuditLog(
        tx,
        actor.id,
        'principal',
        'ADMISSION_STATUS_UPDATED',
        'admission_application',
        String(id),
        `Updated admission ${updated.referenceCode} status to ${status}.`
      );
    }
    return updated ?? null;
  });
}

export async function updateEnquiryStatusByPrincipal(
  actor: PortalDbUser,
  id: number,
  status: string
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [updated] = await tx
      .update(contactEnquiries)
      .set({ status })
      .where(eq(contactEnquiries.id, id))
      .returning();
    return updated ?? null;
  });
}

export async function listStudentsByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const rows = await tx
      .select({
        id: students.id,
        userId: students.userId,
        studentCode: students.studentCode,
        firstName: students.firstName,
        middleName: students.middleName,
        lastName: students.lastName,
        gender: students.gender,
        dateOfBirth: students.dateOfBirth,
        classId: students.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        profilePictureUrl: students.profilePictureUrl,
        guardianName: students.guardianName,
        guardianPhone: students.guardianPhone,
        residentialAddress: students.residentialAddress,
        enrollmentStatus: students.enrollmentStatus,
        mustChangePassword: users.mustChangePassword,
        isActive: users.isActive,
        createdAt: students.createdAt,
      })
      .from(students)
      .innerJoin(users, eq(students.userId, users.id))
      .leftJoin(schoolClasses, eq(students.classId, schoolClasses.id))
      .orderBy(asc(students.lastName), asc(students.firstName));

    return rows;
  });
}

export async function registerStudentByPrincipal(
  actor: PortalDbUser,
  data: {
    firstName: string;
    middleName?: string;
    lastName: string;
    gender: 'Male' | 'Female';
    dateOfBirth: string;
    classId: number | null;
    guardianName: string;
    guardianPhone: string;
    residentialAddress?: string;
    profilePictureUrl?: string;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    let studentCode = '';
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const candidate = generateRandomPortalCode('DS');
      const existing = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.portalId, candidate))
        .limit(1);
      if (existing.length === 0) {
        studentCode = candidate;
        break;
      }
    }
    if (!studentCode) {
      throw new PortalHttpError(500, 'Unable to allocate unique Student ID.');
    }

    if (!data.classId || !Number.isInteger(data.classId) || data.classId <= 0) {
      throw new PortalHttpError(
        400,
        'Every student must be assigned to one of the 12 official classes.'
      );
    }

    const [cls] = await tx
      .select({
        id: schoolClasses.id,
        name: schoolClasses.name,
        arm: schoolClasses.arm,
        capacity: schoolClasses.capacity,
      })
      .from(schoolClasses)
      .where(eq(schoolClasses.id, data.classId))
      .limit(1);
    if (!cls || !isOfficialClassName(cls.name)) {
      throw new PortalHttpError(
        400,
        'Selected class is not one of the 12 official school classes.'
      );
    }
    const enrolled = await tx
      .select({ id: students.id })
      .from(students)
      .where(and(eq(students.classId, data.classId), eq(students.enrollmentStatus, 'active')));
    if (enrolled.length >= cls.capacity) {
      throw new PortalHttpError(
        400,
        `${formatClassLabel(cls.name, cls.arm)} has reached its maximum capacity of ${cls.capacity} students.`
      );
    }

    const temporaryPassword = generateSixDigitTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const fullName = [data.firstName, data.middleName, data.lastName].filter(Boolean).join(' ');

    const [createdUser] = await tx
      .insert(users)
      .values({
        uid: `student-${studentCode.toLowerCase()}`,
        portalId: studentCode,
        displayName: fullName,
        role: 'student',
        passwordHash,
        mustChangePassword: true,
        isActive: true,
      })
      .returning();

    const [createdStudent] = await tx
      .insert(students)
      .values({
        userId: createdUser.id,
        studentCode,
        firstName: data.firstName,
        middleName: data.middleName || null,
        lastName: data.lastName,
        gender: data.gender,
        dateOfBirth: data.dateOfBirth,
        classId: data.classId,
        guardianName: data.guardianName,
        guardianPhone: data.guardianPhone,
        residentialAddress: data.residentialAddress || null,
        profilePictureUrl: data.profilePictureUrl || null,
        enrollmentStatus: 'active',
      })
      .returning();

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'STUDENT_REGISTERED',
      'student',
      studentCode,
      `Registered student ${fullName} (${studentCode}).`
    );

    return {
      student: createdStudent,
      credentials: {
        portalId: studentCode,
        temporaryPassword,
        fullName,
        role: 'student' as UserRole,
      },
    };
  });
}

export async function updateStudentByPrincipal(
  actor: PortalDbUser,
  studentId: number,
  data: {
    firstName?: string;
    middleName?: string | null;
    lastName?: string;
    gender?: string;
    dateOfBirth?: string;
    classId?: number | null;
    guardianName?: string;
    guardianPhone?: string;
    residentialAddress?: string | null;
    profilePictureUrl?: string | null;
    enrollmentStatus?: string;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx.select().from(students).where(eq(students.id, studentId)).limit(1);
    if (!existing) return null;

    if (data.classId === null && (data.enrollmentStatus ?? existing.enrollmentStatus) !== 'graduated') {
      throw new PortalHttpError(
        400,
        'Every active student must remain assigned to one of the 12 official classes.'
      );
    }

    if (data.classId && data.classId !== existing.classId) {
      const [cls] = await tx
        .select({
          id: schoolClasses.id,
          name: schoolClasses.name,
          arm: schoolClasses.arm,
          capacity: schoolClasses.capacity,
        })
        .from(schoolClasses)
        .where(eq(schoolClasses.id, data.classId))
        .limit(1);
      if (!cls || !isOfficialClassName(cls.name)) {
        throw new PortalHttpError(
          400,
          'Selected class is not one of the 12 official school classes.'
        );
      }
      const enrolled = await tx
        .select({ id: students.id })
        .from(students)
        .where(and(eq(students.classId, data.classId), eq(students.enrollmentStatus, 'active')));
      if (enrolled.length >= cls.capacity) {
        throw new PortalHttpError(
          400,
          `${formatClassLabel(cls.name, cls.arm)} has reached its maximum capacity of ${cls.capacity} students.`
        );
      }
    }

    const [updated] = await tx
      .update(students)
      .set({
        ...(data.firstName !== undefined ? { firstName: data.firstName } : {}),
        ...(data.middleName !== undefined ? { middleName: data.middleName } : {}),
        ...(data.lastName !== undefined ? { lastName: data.lastName } : {}),
        ...(data.gender !== undefined ? { gender: data.gender } : {}),
        ...(data.dateOfBirth !== undefined ? { dateOfBirth: data.dateOfBirth } : {}),
        ...(data.classId !== undefined ? { classId: data.classId } : {}),
        ...(data.guardianName !== undefined ? { guardianName: data.guardianName } : {}),
        ...(data.guardianPhone !== undefined ? { guardianPhone: data.guardianPhone } : {}),
        ...(data.residentialAddress !== undefined ? { residentialAddress: data.residentialAddress } : {}),
        ...(data.profilePictureUrl !== undefined ? { profilePictureUrl: data.profilePictureUrl } : {}),
        ...(data.enrollmentStatus !== undefined ? { enrollmentStatus: data.enrollmentStatus } : {}),
        updatedAt: new Date(),
      })
      .where(eq(students.id, studentId))
      .returning();

    const fullName = [updated.firstName, updated.middleName, updated.lastName].filter(Boolean).join(' ');
    await tx
      .update(users)
      .set({
        displayName: fullName,
        ...(data.enrollmentStatus !== undefined
          ? { isActive: data.enrollmentStatus === 'active' }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, updated.userId));

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'STUDENT_UPDATED',
      'student',
      updated.studentCode,
      `Updated student record ${updated.studentCode}.`,
      {
        previousValues: {
          firstName: existing.firstName,
          lastName: existing.lastName,
          classId: existing.classId,
          guardianPhone: existing.guardianPhone,
          enrollmentStatus: existing.enrollmentStatus,
        },
        updatedValues: {
          firstName: updated.firstName,
          lastName: updated.lastName,
          classId: updated.classId,
          guardianPhone: updated.guardianPhone,
          enrollmentStatus: updated.enrollmentStatus,
        },
      }
    );

    return updated;
  });
}

export async function listTeachersByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    return tx
      .select({
        id: teachers.id,
        userId: teachers.userId,
        teacherCode: teachers.teacherCode,
        firstName: teachers.firstName,
        lastName: teachers.lastName,
        gender: teachers.gender,
        phone: teachers.phone,
        email: teachers.email,
        qualification: teachers.qualification,
        profilePictureUrl: teachers.profilePictureUrl,
        employmentStatus: teachers.employmentStatus,
        mustChangePassword: users.mustChangePassword,
        isActive: users.isActive,
        createdAt: teachers.createdAt,
      })
      .from(teachers)
      .innerJoin(users, eq(teachers.userId, users.id))
      .orderBy(asc(teachers.lastName), asc(teachers.firstName));
  });
}

export async function registerTeacherByPrincipal(
  actor: PortalDbUser,
  data: {
    firstName: string;
    lastName: string;
    gender: 'Male' | 'Female';
    phone?: string;
    email?: string;
    qualification?: string;
    profilePictureUrl?: string;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    let teacherCode = '';
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const candidate = generateRandomPortalCode('WT');
      const existing = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.portalId, candidate))
        .limit(1);
      if (existing.length === 0) {
        teacherCode = candidate;
        break;
      }
    }
    if (!teacherCode) {
      throw new PortalHttpError(500, 'Unable to allocate unique Teacher ID.');
    }

    const temporaryPassword = generateSixDigitTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const fullName = `${data.firstName} ${data.lastName}`.trim();

    const [createdUser] = await tx
      .insert(users)
      .values({
        uid: `teacher-${teacherCode.toLowerCase()}`,
        portalId: teacherCode,
        email: data.email ? data.email.toLowerCase() : null,
        displayName: fullName,
        role: 'teacher',
        passwordHash,
        mustChangePassword: true,
        isActive: true,
      })
      .returning();

    const [createdTeacher] = await tx
      .insert(teachers)
      .values({
        userId: createdUser.id,
        teacherCode,
        firstName: data.firstName,
        lastName: data.lastName,
        gender: data.gender,
        phone: data.phone || null,
        email: data.email ? data.email.toLowerCase() : null,
        qualification: data.qualification || null,
        profilePictureUrl: data.profilePictureUrl || null,
        employmentStatus: 'active',
      })
      .returning();

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'TEACHER_REGISTERED',
      'teacher',
      teacherCode,
      `Registered teacher ${fullName} (${teacherCode}).`
    );

    return {
      teacher: createdTeacher,
      credentials: {
        portalId: teacherCode,
        temporaryPassword,
        fullName,
        role: 'teacher' as UserRole,
      },
    };
  });
}

export async function updateTeacherByPrincipal(
  actor: PortalDbUser,
  teacherId: number,
  data: {
    firstName?: string;
    lastName?: string;
    gender?: string;
    phone?: string | null;
    email?: string | null;
    qualification?: string | null;
    profilePictureUrl?: string | null;
    employmentStatus?: string;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx.select().from(teachers).where(eq(teachers.id, teacherId)).limit(1);
    if (!existing) return null;

    const [updated] = await tx
      .update(teachers)
      .set({
        ...(data.firstName !== undefined ? { firstName: data.firstName } : {}),
        ...(data.lastName !== undefined ? { lastName: data.lastName } : {}),
        ...(data.gender !== undefined ? { gender: data.gender } : {}),
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
        ...(data.email !== undefined ? { email: data.email ? data.email.toLowerCase() : null } : {}),
        ...(data.qualification !== undefined ? { qualification: data.qualification } : {}),
        ...(data.profilePictureUrl !== undefined ? { profilePictureUrl: data.profilePictureUrl } : {}),
        ...(data.employmentStatus !== undefined ? { employmentStatus: data.employmentStatus } : {}),
        updatedAt: new Date(),
      })
      .where(eq(teachers.id, teacherId))
      .returning();

    await tx
      .update(users)
      .set({
        displayName: `${updated.firstName} ${updated.lastName}`.trim(),
        ...(data.employmentStatus !== undefined
          ? { isActive: data.employmentStatus === 'active' }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, updated.userId));

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'TEACHER_UPDATED',
      'teacher',
      updated.teacherCode,
      `Updated teacher record ${updated.teacherCode}.`,
      {
        previousValues: {
          firstName: existing.firstName,
          lastName: existing.lastName,
          phone: existing.phone,
          email: existing.email,
          qualification: existing.qualification,
          employmentStatus: existing.employmentStatus,
        },
        updatedValues: {
          firstName: updated.firstName,
          lastName: updated.lastName,
          phone: updated.phone,
          email: updated.email,
          qualification: updated.qualification,
          employmentStatus: updated.employmentStatus,
        },
      }
    );

    return updated;
  });
}

export async function resetUserTempPasswordByPrincipal(actor: PortalDbUser, targetUserId: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const rows = await tx.select().from(users).where(eq(users.id, targetUserId)).limit(1);
    const target = rows[0];
    if (!target || target.role === 'principal' || target.role === 'director') {
      throw new PortalHttpError(404, 'Student or teacher account not found.');
    }

    const temporaryPassword = generateSixDigitTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);

    await tx
      .update(users)
      .set({
        passwordHash,
        mustChangePassword: true,
        tokenVersion: target.tokenVersion + 1,
        updatedAt: new Date(),
      })
      .where(eq(users.id, targetUserId));

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'PASSWORD_RESET',
      'user',
      target.portalId ?? String(target.id),
      `Issued new temporary password for ${target.portalId ?? target.displayName}.`,
      {
        previousValues: { mustChangePassword: target.mustChangePassword },
        updatedValues: { mustChangePassword: true },
      }
    );

    return {
      portalId: target.portalId,
      temporaryPassword,
      fullName: target.displayName,
      role: target.role,
    };
  });
}

export async function listClassesAndSubjectsByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const classRows = await tx
      .select({
        id: schoolClasses.id,
        name: schoolClasses.name,
        arm: schoolClasses.arm,
        section: schoolClasses.section,
        capacity: schoolClasses.capacity,
        classTeacherId: schoolClasses.classTeacherId,
        createdAt: schoolClasses.createdAt,
      })
      .from(schoolClasses)
      .orderBy(asc(schoolClasses.section), asc(schoolClasses.name), asc(schoolClasses.arm));
    const enrolledStudents = await tx
      .select({ classId: students.classId })
      .from(students)
      .where(eq(students.enrollmentStatus, 'active'));
    const countMap = new Map<number, number>();
    for (const s of enrolledStudents) {
      if (s.classId) countMap.set(s.classId, (countMap.get(s.classId) ?? 0) + 1);
    }

    const sessionRows = await tx
      .select({
        id: academicSessions.id,
        name: academicSessions.name,
        isCurrent: academicSessions.isCurrent,
        isClosed: academicSessions.isClosed,
        startsAt: academicSessions.startsAt,
        endsAt: academicSessions.endsAt,
      })
      .from(academicSessions)
      .orderBy(desc(academicSessions.isCurrent), asc(academicSessions.id));
    const sessionNameMap = new Map(sessionRows.map((s) => [s.id, s.name]));

    const subjectRows = await tx
      .select()
      .from(subjects)
      .orderBy(desc(subjects.isActive), asc(subjects.name));

    const [resultCounts, assignmentCounts, timetableCounts, taCounts] = await Promise.all([
      tx
        .select({
          subjectId: assessmentResults.subjectId,
          classId: assessmentResults.classId,
          cnt: sql<number>`COUNT(*)::int`,
        })
        .from(assessmentResults)
        .groupBy(assessmentResults.subjectId, assessmentResults.classId),
      tx
        .select({
          subjectId: assignments.subjectId,
          classId: assignments.classId,
          cnt: sql<number>`COUNT(*)::int`,
        })
        .from(assignments)
        .groupBy(assignments.subjectId, assignments.classId),
      tx
        .select({
          subjectId: timetableEntries.subjectId,
          classId: timetableEntries.classId,
          cnt: sql<number>`COUNT(*)::int`,
        })
        .from(timetableEntries)
        .groupBy(timetableEntries.subjectId, timetableEntries.classId),
      tx
        .select({
          subjectId: teacherAssignments.subjectId,
          classId: teacherAssignments.classId,
          cnt: sql<number>`COUNT(*)::int`,
        })
        .from(teacherAssignments)
        .groupBy(teacherAssignments.subjectId, teacherAssignments.classId),
    ]);

    const subjectUsageMap = new Map<number, number>();
    const classSubjectUsageMap = new Map<string, number>();
    for (const list of [resultCounts, assignmentCounts, timetableCounts, taCounts]) {
      for (const row of list) {
        subjectUsageMap.set(row.subjectId, (subjectUsageMap.get(row.subjectId) ?? 0) + row.cnt);
        const pairKey = `${row.classId}:${row.subjectId}`;
        classSubjectUsageMap.set(pairKey, (classSubjectUsageMap.get(pairKey) ?? 0) + row.cnt);
      }
    }

    const classSubjectRows = await tx
      .select({
        id: classSubjects.id,
        classId: classSubjects.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectId: classSubjects.subjectId,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        subjectSection: subjects.section,
        subjectIsActive: subjects.isActive,
        isActive: classSubjects.isActive,
        availableFromSessionId: classSubjects.availableFromSessionId,
      })
      .from(classSubjects)
      .innerJoin(schoolClasses, eq(classSubjects.classId, schoolClasses.id))
      .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
      .orderBy(asc(schoolClasses.name), asc(subjects.name));

    const classCountBySubject = new Map<number, number>();
    for (const cs of classSubjectRows) {
      if (cs.isActive) {
        classCountBySubject.set(cs.subjectId, (classCountBySubject.get(cs.subjectId) ?? 0) + 1);
      }
    }

    const assignmentRows = await tx
      .select({
        id: teacherAssignments.id,
        teacherId: teacherAssignments.teacherId,
        teacherName: sql<string>`${teachers.firstName} || ' ' || ${teachers.lastName}`,
        teacherCode: teachers.teacherCode,
        classId: teacherAssignments.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectId: teacherAssignments.subjectId,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        isClassTeacher: teacherAssignments.isClassTeacher,
        isActive: teacherAssignments.isActive,
        assignedAt: teacherAssignments.assignedAt,
        endedAt: teacherAssignments.endedAt,
      })
      .from(teacherAssignments)
      .innerJoin(teachers, eq(teacherAssignments.teacherId, teachers.id))
      .innerJoin(schoolClasses, eq(teacherAssignments.classId, schoolClasses.id))
      .innerJoin(subjects, eq(teacherAssignments.subjectId, subjects.id))
      .orderBy(desc(teacherAssignments.isActive), desc(teacherAssignments.assignedAt));

    const teacherRows = await tx
      .select({
        id: teachers.id,
        teacherCode: teachers.teacherCode,
        firstName: teachers.firstName,
        lastName: teachers.lastName,
        employmentStatus: teachers.employmentStatus,
      })
      .from(teachers)
      .orderBy(asc(teachers.lastName));

    const sortedClasses = [...classRows].sort(
      (a, b) => getOfficialClassOrder(a.name) - getOfficialClassOrder(b.name)
    );

    return {
      classes: sortedClasses.map((c) => ({ ...c, enrolledCount: countMap.get(c.id) ?? 0 })),
      sessions: sessionRows,
      subjects: subjectRows.map((s) => ({
        ...s,
        assignedClassCount: classCountBySubject.get(s.id) ?? 0,
        recordCount: subjectUsageMap.get(s.id) ?? 0,
        canDelete: (subjectUsageMap.get(s.id) ?? 0) === 0,
      })),
      classSubjects: classSubjectRows.map((cs) => ({
        ...cs,
        availableFromSessionName: cs.availableFromSessionId
          ? sessionNameMap.get(cs.availableFromSessionId) ?? null
          : null,
        recordCount: classSubjectUsageMap.get(`${cs.classId}:${cs.subjectId}`) ?? 0,
        canDelete: (classSubjectUsageMap.get(`${cs.classId}:${cs.subjectId}`) ?? 0) === 0,
      })),
      assignments: assignmentRows,
      teachers: teacherRows,
    };
  });
}

export async function createClassByPrincipal(
  _actor: PortalDbUser,
  _data: { name: string; arm: string; section: string; capacity?: number; classTeacherId?: number | null }
): Promise<never> {
  throw new PortalHttpError(
    400,
    'Only the 12 official Junior Secondary and Senior Secondary classes are supported.'
  );
}

export async function createSubjectByPrincipal(
  actor: PortalDbUser,
  data: {
    name: string;
    code: string;
    section: string;
    classIds?: number[];
    availableFromSessionId?: number | null;
  }
) {
  const cleanName = data.name.trim().replace(/\s+/g, ' ');
  const cleanCode = data.code.trim().toUpperCase();
  if (!cleanName || !cleanCode) {
    throw new PortalHttpError(400, 'Subject name and code are required.');
  }

  return withRlsContext(actor.id, 'principal', async (tx) => {
    const existingAll = await tx.select().from(subjects);
    const dupName = existingAll.find(
      (s) => normalizeSubjectNameKey(s.name) === normalizeSubjectNameKey(cleanName)
    );
    if (dupName) {
      throw new PortalHttpError(
        409,
        `A subject named "${dupName.name}" (${dupName.code}) already exists.`
      );
    }
    const dupCode = existingAll.find((s) => s.code.toUpperCase() === cleanCode);
    if (dupCode) {
      throw new PortalHttpError(
        409,
        `Subject code "${cleanCode}" is already assigned to ${dupCode.name}.`
      );
    }

    let validSessionId: number | null = null;
    if (data.availableFromSessionId) {
      const [sess] = await tx
        .select({ id: academicSessions.id })
        .from(academicSessions)
        .where(eq(academicSessions.id, data.availableFromSessionId))
        .limit(1);
      if (!sess) {
        throw new PortalHttpError(404, 'Selected future academic session was not found.');
      }
      validSessionId = sess.id;
    }

    const [created] = await tx
      .insert(subjects)
      .values({
        name: cleanName,
        code: cleanCode,
        section: data.section,
        isActive: true,
      })
      .returning();

    const uniqueClassIds = Array.from(
      new Set((data.classIds ?? []).filter((cid) => Number.isInteger(cid) && cid > 0))
    );
    if (uniqueClassIds.length > 0) {
      const validClasses = await tx
        .select({ id: schoolClasses.id })
        .from(schoolClasses)
        .where(inArray(schoolClasses.id, uniqueClassIds));
      for (const cls of validClasses) {
        await tx
          .insert(classSubjects)
          .values({
            classId: cls.id,
            subjectId: created.id,
            isActive: true,
            availableFromSessionId: validSessionId,
          })
          .onConflictDoNothing({ target: [classSubjects.classId, classSubjects.subjectId] });
      }
    }

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'SUBJECT_CREATED',
      'subject',
      created.code,
      `Created subject ${created.name} (${created.code})${uniqueClassIds.length > 0 ? ` and linked to ${uniqueClassIds.length} class(es)` : ''}.`
    );
    return created;
  });
}

export async function assignTeacherByPrincipal(
  actor: PortalDbUser,
  data: {
    teacherId: number;
    classId: number;
    subjectId: number;
    isClassTeacher: boolean;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [teacherRow] = await tx
      .select({ id: teachers.id, firstName: teachers.firstName, lastName: teachers.lastName })
      .from(teachers)
      .where(eq(teachers.id, data.teacherId))
      .limit(1);
    if (!teacherRow) {
      throw new PortalHttpError(404, 'Teacher not found.');
    }

    const [classRow] = await tx
      .select({ id: schoolClasses.id, name: schoolClasses.name, arm: schoolClasses.arm })
      .from(schoolClasses)
      .where(eq(schoolClasses.id, data.classId))
      .limit(1);
    if (!classRow || !isOfficialClassName(classRow.name)) {
      throw new PortalHttpError(400, 'Selected class is not one of the 12 official school classes.');
    }

    const [subjectRow] = await tx
      .select()
      .from(subjects)
      .where(eq(subjects.id, data.subjectId))
      .limit(1);
    if (!subjectRow) {
      throw new PortalHttpError(404, 'Subject not found.');
    }
    if (!subjectRow.isActive) {
      throw new PortalHttpError(
        400,
        `"${subjectRow.name}" is deactivated. Reactivate the subject before assigning it to a teacher.`
      );
    }

    const [existingClassSubject] = await tx
      .select()
      .from(classSubjects)
      .where(and(eq(classSubjects.classId, data.classId), eq(classSubjects.subjectId, data.subjectId)))
      .limit(1);

    if (existingClassSubject && !existingClassSubject.isActive) {
      throw new PortalHttpError(
        400,
        `"${subjectRow.name}" is deactivated for ${formatClassLabel(classRow.name, classRow.arm)}. Reactivate it in that class first.`
      );
    }

    if (!existingClassSubject) {
      // Ensure duplicate-by-name prevention within the class before auto-linking
      const sameClassLinks = await tx
        .select({
          subjectId: classSubjects.subjectId,
          subjectName: subjects.name,
        })
        .from(classSubjects)
        .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
        .where(eq(classSubjects.classId, data.classId));
      const conflict = sameClassLinks.find(
        (l) => normalizeSubjectNameKey(l.subjectName) === normalizeSubjectNameKey(subjectRow.name)
      );
      if (conflict) {
        throw new PortalHttpError(
          409,
          `${formatClassLabel(classRow.name, classRow.arm)} already has "${conflict.subjectName}".`
        );
      }

      await tx
        .insert(classSubjects)
        .values({
          classId: data.classId,
          subjectId: data.subjectId,
          isActive: true,
        })
        .onConflictDoNothing({ target: [classSubjects.classId, classSubjects.subjectId] });
    }

    // Check if already actively assigned to same class + subject + teacher
    const existing = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.teacherId, data.teacherId),
          eq(teacherAssignments.classId, data.classId),
          eq(teacherAssignments.subjectId, data.subjectId),
          eq(teacherAssignments.isActive, true)
        )
      )
      .limit(1);

    let record = existing[0];
    if (record) {
      const [updated] = await tx
        .update(teacherAssignments)
        .set({ isClassTeacher: data.isClassTeacher })
        .where(eq(teacherAssignments.id, record.id))
        .returning();
      record = updated;
    } else {
      const [inserted] = await tx
        .insert(teacherAssignments)
        .values({
          teacherId: data.teacherId,
          classId: data.classId,
          subjectId: data.subjectId,
          isClassTeacher: data.isClassTeacher,
          isActive: true,
          assignedByUserId: actor.id,
        })
        .returning();
      record = inserted;
    }

    if (data.isClassTeacher) {
      await tx
        .update(schoolClasses)
        .set({ classTeacherId: data.teacherId })
        .where(eq(schoolClasses.id, data.classId));
    }

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'TEACHER_ASSIGNED',
      'teacher_assignment',
      String(record.id),
      `Assigned ${teacherRow.firstName} ${teacherRow.lastName} to ${formatClassLabel(classRow.name, classRow.arm)} · ${subjectRow.name}.`
    );

    return record;
  });
}

export async function endTeacherAssignmentByPrincipal(actor: PortalDbUser, assignmentId: number) {
  // Never deletes historical attendance, assignments, or assessment results!
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [updated] = await tx
      .update(teacherAssignments)
      .set({
        isActive: false,
        endedAt: new Date(),
      })
      .where(eq(teacherAssignments.id, assignmentId))
      .returning();

    if (!updated) return null;

    if (updated.isClassTeacher) {
      await tx
        .update(schoolClasses)
        .set({ classTeacherId: null })
        .where(
          and(
            eq(schoolClasses.id, updated.classId),
            eq(schoolClasses.classTeacherId, updated.teacherId)
          )
        );
    }

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'TEACHER_ASSIGNMENT_ENDED',
      'teacher_assignment',
      String(assignmentId),
      `Ended teacher assignment #${assignmentId} while preserving all historical academic records.`
    );

    return updated;
  });
}

export async function createSessionByPrincipal(
  actor: PortalDbUser,
  name: string,
  setAsCurrent: boolean,
  startsAt?: string,
  endsAt?: string
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    if (setAsCurrent) {
      await tx.update(academicSessions).set({ isCurrent: false });
    }
    const [session] = await tx
      .insert(academicSessions)
      .values({
        name,
        isCurrent: setAsCurrent,
        startsAt: startsAt || null,
        endsAt: endsAt || null,
      })
      .returning();

    await tx.insert(academicTerms).values([
      { sessionId: session.id, name: 'First Term', isCurrent: setAsCurrent },
      { sessionId: session.id, name: 'Second Term', isCurrent: false },
      { sessionId: session.id, name: 'Third Term', isCurrent: false },
    ]);

    if (setAsCurrent) {
      await tx
        .update(academicTerms)
        .set({ isCurrent: false })
        .where(sql`${academicTerms.sessionId} <> ${session.id}`);
    }

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'SESSION_CREATED',
      'academic_session',
      String(session.id),
      `Created academic session ${name}.`
    );

    return session;
  });
}

export async function setCurrentTermByPrincipal(actor: PortalDbUser, termId: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [targetTerm] = await tx
      .select()
      .from(academicTerms)
      .where(eq(academicTerms.id, termId))
      .limit(1);
    if (!targetTerm) return null;
    if (targetTerm.isClosed) {
      throw new PortalHttpError(400, 'Closed terms are archived and cannot be reactivated.');
    }

    await tx.update(academicTerms).set({ isCurrent: false });
    await tx.update(academicSessions).set({ isCurrent: false });

    const [updatedTerm] = await tx
      .update(academicTerms)
      .set({ isCurrent: true })
      .where(eq(academicTerms.id, termId))
      .returning();

    await tx
      .update(academicSessions)
      .set({ isCurrent: true })
      .where(eq(academicSessions.id, targetTerm.sessionId));

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'ACTIVE_TERM_CHANGED',
      'academic_term',
      String(termId),
      `Activated ${updatedTerm.name}.`
    );

    return updatedTerm;
  });
}

export async function listTimetablesByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    return tx
      .select({
        id: timetableEntries.id,
        classId: timetableEntries.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectId: timetableEntries.subjectId,
        subjectName: subjects.name,
        teacherId: timetableEntries.teacherId,
        teacherName: sql<string | null>`CASE WHEN ${teachers.id} IS NOT NULL THEN ${teachers.firstName} || ' ' || ${teachers.lastName} ELSE NULL END`,
        dayOfWeek: timetableEntries.dayOfWeek,
        startTime: timetableEntries.startTime,
        endTime: timetableEntries.endTime,
        room: timetableEntries.room,
      })
      .from(timetableEntries)
      .innerJoin(schoolClasses, eq(timetableEntries.classId, schoolClasses.id))
      .innerJoin(subjects, eq(timetableEntries.subjectId, subjects.id))
      .leftJoin(teachers, eq(timetableEntries.teacherId, teachers.id))
      .orderBy(asc(timetableEntries.classId), asc(timetableEntries.dayOfWeek), asc(timetableEntries.startTime));
  });
}

export async function createTimetableEntryByPrincipal(
  actor: PortalDbUser,
  data: {
    classId: number;
    subjectId: number;
    teacherId: number | null;
    dayOfWeek: string;
    startTime: string;
    endTime: string;
    room?: string;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [created] = await tx
      .insert(timetableEntries)
      .values({
        classId: data.classId,
        subjectId: data.subjectId,
        teacherId: data.teacherId,
        dayOfWeek: data.dayOfWeek,
        startTime: data.startTime,
        endTime: data.endTime,
        room: data.room || null,
      })
      .returning();
    return created;
  });
}

export async function deleteTimetableEntryByPrincipal(actor: PortalDbUser, id: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [deleted] = await tx
      .delete(timetableEntries)
      .where(eq(timetableEntries.id, id))
      .returning({ id: timetableEntries.id });
    return deleted ?? null;
  });
}

export async function getAttendanceOversightByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const studentAtt = await tx
      .select({
        id: studentAttendance.id,
        studentId: studentAttendance.studentId,
        studentCode: students.studentCode,
        studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        date: studentAttendance.date,
        status: studentAttendance.status,
        remarks: studentAttendance.remarks,
      })
      .from(studentAttendance)
      .innerJoin(students, eq(studentAttendance.studentId, students.id))
      .innerJoin(schoolClasses, eq(studentAttendance.classId, schoolClasses.id))
      .orderBy(desc(studentAttendance.date), asc(students.lastName))
      .limit(120);
    const teacherAtt = await tx
      .select({
        id: teacherAttendance.id,
        teacherId: teacherAttendance.teacherId,
        teacherCode: teachers.teacherCode,
        teacherName: sql<string>`${teachers.firstName} || ' ' || ${teachers.lastName}`,
        date: teacherAttendance.date,
        checkInTime: teacherAttendance.checkInTime,
        checkOutTime: teacherAttendance.checkOutTime,
        checkInDistanceMeters: teacherAttendance.checkInDistanceMeters,
        checkOutDistanceMeters: teacherAttendance.checkOutDistanceMeters,
        isLate: teacherAttendance.isLate,
        lateMinutes: teacherAttendance.lateMinutes,
        locationNote: teacherAttendance.locationNote,
        status: teacherAttendance.status,
        notes: teacherAttendance.notes,
      })
      .from(teacherAttendance)
      .innerJoin(teachers, eq(teacherAttendance.teacherId, teachers.id))
      .orderBy(desc(teacherAttendance.date))
      .limit(120);

    return { studentAttendance: studentAtt, teacherAttendance: teacherAtt };
  });
}

export async function listResultsOversightByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const rows = await tx
      .select({
        id: assessmentResults.id,
        studentId: assessmentResults.studentId,
        studentCode: students.studentCode,
        studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
        classId: assessmentResults.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectId: assessmentResults.subjectId,
        subjectName: sql<string>`COALESCE(${assessmentResults.subjectNameSnapshot}, ${subjects.name})`,
        teacherId: assessmentResults.teacherId,
        teacherName: sql<string | null>`CASE WHEN ${teachers.id} IS NOT NULL THEN ${teachers.firstName} || ' ' || ${teachers.lastName} ELSE NULL END`,
        teacherCode: teachers.teacherCode,
        termId: assessmentResults.termId,
        termName: academicTerms.name,
        sessionName: academicSessions.name,
        caScore: assessmentResults.caScore,
        examScore: assessmentResults.examScore,
        componentScoresJson: assessmentResults.componentScoresJson,
        totalScore: assessmentResults.totalScore,
        grade: assessmentResults.grade,
        remark: assessmentResults.remark,
        teacherRemark: assessmentResults.teacherRemark,
        principalRemark: assessmentResults.principalRemark,
        status: assessmentResults.status,
        isApproved: assessmentResults.isApproved,
        submittedAt: assessmentResults.submittedAt,
        approvedAt: assessmentResults.approvedAt,
        updatedAt: assessmentResults.updatedAt,
      })
      .from(assessmentResults)
      .innerJoin(students, eq(assessmentResults.studentId, students.id))
      .innerJoin(schoolClasses, eq(assessmentResults.classId, schoolClasses.id))
      .innerJoin(subjects, eq(assessmentResults.subjectId, subjects.id))
      .leftJoin(teachers, eq(assessmentResults.teacherId, teachers.id))
      .innerJoin(academicTerms, eq(assessmentResults.termId, academicTerms.id))
      .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
      .orderBy(desc(assessmentResults.updatedAt));

    return rows.map((r) => ({
      ...r,
      status: r.status === 'approved' ? 'published' : r.status,
    }));
  });
}

export async function getStudentTermReportCardByPrincipal(
  actor: PortalDbUser,
  studentId: number,
  termId: number,
  includeDrafts = true
) {
  if (!Number.isInteger(studentId) || studentId <= 0) {
    throw new PortalHttpError(400, 'Invalid student ID.');
  }
  if (!Number.isInteger(termId) || termId <= 0) {
    throw new PortalHttpError(400, 'Invalid academic term ID.');
  }

  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [studentRow] = await tx
      .select()
      .from(students)
      .where(eq(students.id, studentId))
      .limit(1);
    if (!studentRow) {
      throw new PortalHttpError(404, 'Student record not found.');
    }

    const [termRow] = await tx
      .select({
        id: academicTerms.id,
        name: academicTerms.name,
        sessionName: academicSessions.name,
      })
      .from(academicTerms)
      .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
      .where(eq(academicTerms.id, termId))
      .limit(1);
    if (!termRow) {
      throw new PortalHttpError(404, 'Academic term not found.');
    }

    const rawRows = await tx
      .select({
        id: assessmentResults.id,
        classId: assessmentResults.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectName: sql<string>`COALESCE(${assessmentResults.subjectNameSnapshot}, ${subjects.name})`,
        subjectCode: subjects.code,
        caScore: assessmentResults.caScore,
        examScore: assessmentResults.examScore,
        componentScoresJson: assessmentResults.componentScoresJson,
        gradingSnapshotJson: assessmentResults.gradingSnapshotJson,
        totalScore: assessmentResults.totalScore,
        grade: assessmentResults.grade,
        remark: assessmentResults.remark,
        teacherRemark: assessmentResults.teacherRemark,
        principalRemark: assessmentResults.principalRemark,
        teacherName: sql<string | null>`CASE WHEN ${teachers.id} IS NOT NULL THEN ${teachers.firstName} || ' ' || ${teachers.lastName} ELSE NULL END`,
        status: assessmentResults.status,
        isApproved: assessmentResults.isApproved,
      })
      .from(assessmentResults)
      .innerJoin(subjects, eq(assessmentResults.subjectId, subjects.id))
      .innerJoin(schoolClasses, eq(assessmentResults.classId, schoolClasses.id))
      .leftJoin(teachers, eq(assessmentResults.teacherId, teachers.id))
      .where(
        and(
          eq(assessmentResults.studentId, studentId),
          eq(assessmentResults.termId, termId)
        )
      )
      .orderBy(asc(subjects.name));

    const normalizedRows = rawRows.map((r) => ({
      ...r,
      status: r.status === 'approved' || r.status === 'published' || r.isApproved ? 'published' : 'draft',
    }));

    const selectedSubjects = includeDrafts
      ? normalizedRows
      : normalizedRows.filter((r) => r.status === 'published');

    if (selectedSubjects.length === 0) {
      throw new PortalHttpError(
        404,
        includeDrafts
          ? 'No assessment results found for this student in the selected term.'
          : 'No published assessment results found for this student in the selected term.'
      );
    }

    const targetClassId = selectedSubjects[0]?.classId ?? studentRow.classId;
    const classRow = targetClassId
      ? (
          await tx
            .select()
            .from(schoolClasses)
            .where(eq(schoolClasses.id, targetClassId))
            .limit(1)
        )[0] ?? null
      : null;

    const classTeacherRow = classRow?.classTeacherId
      ? (
          await tx
            .select({
              firstName: teachers.firstName,
              lastName: teachers.lastName,
            })
            .from(teachers)
            .where(eq(teachers.id, classRow.classTeacherId))
            .limit(1)
        )[0] ?? null
      : null;

    const termAttendance = await tx
      .select({ status: studentAttendance.status })
      .from(studentAttendance)
      .where(
        and(
          eq(studentAttendance.studentId, studentId),
          eq(studentAttendance.termId, termId)
        )
      );

    const presentDays = termAttendance.filter((a) => a.status === 'present').length;
    const lateDays = termAttendance.filter((a) => a.status === 'late').length;
    const absentDays = termAttendance.filter((a) => a.status === 'absent').length;

    // Compute class position for this class & term
    let rank: number | null = null;
    let totalStudentsInClass: number | null = null;
    if (targetClassId) {
      const cohortRows = await tx
        .select({
          studentId: assessmentResults.studentId,
          totalScore: assessmentResults.totalScore,
          status: assessmentResults.status,
          isApproved: assessmentResults.isApproved,
        })
        .from(assessmentResults)
        .where(
          and(
            eq(assessmentResults.classId, targetClassId),
            eq(assessmentResults.termId, termId)
          )
        );

      const cohortMap = new Map<number, { sum: number; count: number }>();
      for (const row of cohortRows) {
        const isPub = row.status === 'published' || row.status === 'approved' || row.isApproved;
        if (!includeDrafts && !isPub) continue;
        const entry = cohortMap.get(row.studentId) ?? { sum: 0, count: 0 };
        entry.sum += row.totalScore;
        entry.count += 1;
        cohortMap.set(row.studentId, entry);
      }

      const ranked = Array.from(cohortMap.entries())
        .map(([sid, stats]) => ({
          studentId: sid,
          avg: stats.count > 0 ? stats.sum / stats.count : 0,
        }))
        .sort((a, b) => b.avg - a.avg);

      totalStudentsInClass = ranked.length;
      const myIdx = ranked.findIndex((item) => item.studentId === studentId);
      if (myIdx >= 0) {
        // Tie-aware competition ranking
        const myAvg = ranked[myIdx].avg;
        rank = ranked.findIndex((item) => Math.abs(item.avg - myAvg) < 0.0001) + 1;
      }
    }

    const gradingRows = await tx
      .select()
      .from(gradingScales)
      .orderBy(asc(gradingScales.displayOrder), desc(gradingScales.minScore));
    const componentRows = await tx
      .select()
      .from(assessmentComponents)
      .where(eq(assessmentComponents.isActive, true))
      .orderBy(asc(assessmentComponents.displayOrder));

    const totalScoreSum = selectedSubjects.reduce((sum, s) => sum + s.totalScore, 0);
    const averageScore =
      selectedSubjects.length > 0
        ? Math.round((totalScoreSum / selectedSubjects.length) * 10) / 10
        : 0;
    const publishedCount = selectedSubjects.filter((s) => s.status === 'published').length;
    const draftCount = selectedSubjects.length - publishedCount;
    const principalRemark =
      selectedSubjects.find((s) => s.principalRemark && s.principalRemark.trim())?.principalRemark?.trim() ??
      null;

    const fullStudentName = [studentRow.firstName, studentRow.middleName, studentRow.lastName]
      .filter(Boolean)
      .join(' ');

    return {
      studentId: studentRow.id,
      termId: termRow.id,
      studentName: fullStudentName,
      studentCode: studentRow.studentCode,
      gender: studentRow.gender,
      profilePictureUrl: studentRow.profilePictureUrl,
      className: classRow?.name ?? selectedSubjects[0].className,
      arm: classRow?.arm ?? selectedSubjects[0].arm,
      sessionName: termRow.sessionName,
      termName: termRow.name,
      classTeacherName: classTeacherRow
        ? `${classTeacherRow.firstName} ${classTeacherRow.lastName}`
        : null,
      rank,
      totalStudentsInClass,
      principalRemark,
      publishedCount,
      draftCount,
      isDraftPreview: draftCount > 0,
      subjects: selectedSubjects,
      totalScoreSum,
      averageScore,
      attendanceSummary: {
        presentDays,
        lateDays,
        absentDays,
        totalMarked: termAttendance.length,
      },
      assessmentComponents: componentRows,
      gradingScales: gradingRows,
    };
  });
}

export async function savePrincipalReportRemarkByPrincipal(
  actor: PortalDbUser,
  studentId: number,
  termId: number,
  principalRemark: string
) {
  if (!Number.isInteger(studentId) || studentId <= 0) {
    throw new PortalHttpError(400, 'Invalid student ID.');
  }
  if (!Number.isInteger(termId) || termId <= 0) {
    throw new PortalHttpError(400, 'Invalid academic term ID.');
  }

  const trimmed = principalRemark.trim().slice(0, 500);
  const remarkValue = trimmed.length > 0 ? trimmed : null;

  await withRlsContext(actor.id, 'principal', async (tx) => {
    const existing = await tx
      .select({
        id: assessmentResults.id,
        principalRemark: assessmentResults.principalRemark,
      })
      .from(assessmentResults)
      .where(
        and(
          eq(assessmentResults.studentId, studentId),
          eq(assessmentResults.termId, termId)
        )
      );

    if (existing.length === 0) {
      throw new PortalHttpError(
        404,
        'No assessment results exist for this student in the selected term.'
      );
    }

    const previousRemark = existing.find((r) => r.principalRemark)?.principalRemark ?? null;

    await tx
      .update(assessmentResults)
      .set({
        principalRemark: remarkValue,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(assessmentResults.studentId, studentId),
          eq(assessmentResults.termId, termId)
        )
      );

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'PRINCIPAL_REPORT_REMARK_UPDATED',
      'assessment_results',
      `${studentId}:${termId}`,
      remarkValue
        ? `Updated Principal report card remark for student #${studentId} (term #${termId}).`
        : `Cleared Principal report card remark for student #${studentId} (term #${termId}).`,
      {
        previousValues: { principalRemark: previousRemark },
        updatedValues: { principalRemark: remarkValue },
      }
    );
  });

  return getStudentTermReportCardByPrincipal(actor, studentId, termId, true);
}

export async function listAssignmentsOversightByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const allAssignments = await tx
      .select({
        id: assignments.id,
        title: assignments.title,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectName: subjects.name,
        teacherName: sql<string | null>`CASE WHEN ${teachers.id} IS NOT NULL THEN ${teachers.firstName} || ' ' || ${teachers.lastName} ELSE 'Assigned Staff' END`,
        dueDate: assignments.dueDate,
        maxScore: assignments.maxScore,
        attachmentName: assignments.attachmentName,
        attachmentMimeType: assignments.attachmentMimeType,
        status: assignments.status,
        createdAt: assignments.createdAt,
      })
      .from(assignments)
      .innerJoin(schoolClasses, eq(assignments.classId, schoolClasses.id))
      .innerJoin(subjects, eq(assignments.subjectId, subjects.id))
      .leftJoin(teachers, eq(assignments.teacherId, teachers.id))
      .orderBy(desc(assignments.createdAt));
    const submissionCounts = await tx
      .select({
        assignmentId: assignmentSubmissions.assignmentId,
        count: sql<number>`COUNT(*)::int`,
      })
      .from(assignmentSubmissions)
      .groupBy(assignmentSubmissions.assignmentId);

    const countMap = new Map(submissionCounts.map((row) => [row.assignmentId, row.count]));
    return allAssignments.map((item) => ({
      ...item,
      submissionCount: countMap.get(item.id) ?? 0,
    }));
  });
}

export async function listFeesByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    return tx
      .select({
        id: schoolFees.id,
        studentId: schoolFees.studentId,
        studentCode: students.studentCode,
        studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        termName: academicTerms.name,
        title: schoolFees.title,
        amountDue: schoolFees.amountDue,
        amountPaid: schoolFees.amountPaid,
        status: schoolFees.status,
        dueDate: schoolFees.dueDate,
        updatedAt: schoolFees.updatedAt,
      })
      .from(schoolFees)
      .innerJoin(students, eq(schoolFees.studentId, students.id))
      .leftJoin(schoolClasses, eq(students.classId, schoolClasses.id))
      .leftJoin(academicTerms, eq(schoolFees.termId, academicTerms.id))
      .orderBy(desc(schoolFees.createdAt));
  });
}


export async function listContentForPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const allAnnouncements = await tx
      .select({
        id: announcements.id,
        title: announcements.title,
        summary: announcements.summary,
        body: announcements.body,
        category: announcements.category,
        audience: announcements.audience,
        classId: announcements.classId,
        targetClassIdsJson: announcements.targetClassIdsJson,
        priority: announcements.priority,
        startDate: announcements.startDate,
        expiresAt: announcements.expiresAt,
        hasImageData: announcements.imageData,
        isBanner: announcements.isBanner,
        isPublished: announcements.isPublished,
        publishedAt: announcements.publishedAt,
        updatedAt: announcements.updatedAt,
      })
      .from(announcements)
      .orderBy(desc(announcements.publishedAt), desc(announcements.id));
    const allGallery = await tx
      .select({
        id: galleryItems.id,
        title: galleryItems.title,
        caption: galleryItems.caption,
        category: galleryItems.category,
        imageUrl: galleryItems.imageUrl,
        displayOrder: galleryItems.displayOrder,
        isPublished: galleryItems.isPublished,
        updatedAt: galleryItems.updatedAt,
      })
      .from(galleryItems)
      .orderBy(asc(galleryItems.displayOrder), asc(galleryItems.id));
    const allDocuments = await tx
      .select({
        id: schoolDocuments.id,
        slug: schoolDocuments.slug,
        title: schoolDocuments.title,
        description: schoolDocuments.description,
        category: schoolDocuments.category,
        audience: schoolDocuments.audience,
        fileSizeLabel: schoolDocuments.fileSizeLabel,
        contentSummary: schoolDocuments.contentSummary,
        hasPdf: schoolDocuments.pdfData,
        pdfFilename: schoolDocuments.pdfFilename,
        publishedAt: schoolDocuments.publishedAt,
        isPublished: schoolDocuments.isPublished,
        createdAt: schoolDocuments.createdAt,
      })
      .from(schoolDocuments)
      .orderBy(desc(schoolDocuments.id));
    const allNotifications = await tx
      .select()
      .from(notifications)
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    return {
      announcements: allAnnouncements.map((a) => ({
        ...a,
        hasImageData: undefined,
        imageUrl: a.hasImageData
          ? `/api/announcements/${a.id}/image?v=${new Date(a.updatedAt).getTime()}`
          : null,
      })),
      gallery: allGallery.map((g) => ({
        ...g,
        imageUrl: `/api/gallery/${g.id}/image?v=${new Date(g.updatedAt).getTime()}`,
      })),
      documents: allDocuments.map((d) => ({ ...d, hasPdf: Boolean(d.hasPdf) })),
      notifications: allNotifications,
    };
  });
}

export async function createDocumentByPrincipal(
  actor: PortalDbUser,
  data: {
    title: string;
    description: string;
    category: string;
    audience: string;
    contentSummary: string;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const baseSlug = data.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 48);
    const slug = `${baseSlug || 'school-doc'}-${Date.now().toString(36)}`;

    const [created] = await tx
      .insert(schoolDocuments)
      .values({
        slug,
        title: data.title,
        description: data.description,
        category: data.category,
        audience: data.audience,
        fileSizeLabel: 'HTML / Print-Ready Resource',
        contentSummary: data.contentSummary,
        isPublished: true,
      })
      .returning();

    await writeAuditLog(
      tx,
      actor.id,
      'principal',
      'DOCUMENT_CREATED',
      'school_document',
      slug,
      `Published document "${data.title}" (${data.audience}).`
    );

    return created;
  });
}

export async function deleteDocumentByPrincipal(actor: PortalDbUser, id: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [deleted] = await tx
      .delete(schoolDocuments)
      .where(eq(schoolDocuments.id, id))
      .returning({ id: schoolDocuments.id });
    return deleted ?? null;
  });
}

export async function createNotificationByPrincipal(
  actor: PortalDbUser,
  data: {
    recipientRole: string;
    classId?: number | null;
    recipientUserId?: number | null;
    title: string;
    message: string;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [created] = await tx
      .insert(notifications)
      .values({
        recipientRole: data.recipientRole,
        classId: data.classId ?? null,
        recipientUserId: data.recipientUserId ?? null,
        title: data.title,
        message: data.message,
        createdByUserId: actor.id,
      })
      .returning();
    return created;
  });
}

// ============================================================================
// TEACHER QUERIES (Strictly scoped to assigned classes & subjects)
// ============================================================================

async function getTeacherAndActiveAssignments(tx: DbTx, userId: number) {
  const [teacherRow] = await tx
    .select()
    .from(teachers)
    .where(eq(teachers.userId, userId))
    .limit(1);

  if (!teacherRow) {
    throw new PortalHttpError(403, 'Teacher profile not found for this account.');
  }

  const activeAssignments = await tx
    .select({
      id: teacherAssignments.id,
      classId: teacherAssignments.classId,
      className: schoolClasses.name,
      arm: schoolClasses.arm,
      section: schoolClasses.section,
      subjectId: teacherAssignments.subjectId,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      isClassTeacher: teacherAssignments.isClassTeacher,
    })
    .from(teacherAssignments)
    .innerJoin(schoolClasses, eq(teacherAssignments.classId, schoolClasses.id))
    .innerJoin(subjects, eq(teacherAssignments.subjectId, subjects.id))
    .where(and(eq(teacherAssignments.teacherId, teacherRow.id), eq(teacherAssignments.isActive, true)))
    .orderBy(asc(schoolClasses.name), asc(subjects.name));

  return { teacher: teacherRow, assignments: activeAssignments };
}

export async function getTeacherDashboardData(actor: PortalDbUser) {
  await ensureSeeded();
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { teacher, assignments: activeAssignments } = await getTeacherAndActiveAssignments(
      tx,
      actor.id
    );

    const assignedClassIds = Array.from(new Set(activeAssignments.map((a) => a.classId)));

    const { slots: timetable, days: timetableDays } = await getTeacherPublishedTimetable(
      tx,
      teacher.id
    );
    const assignedPairKeys = new Set(
      activeAssignments.map((a) => `${a.classId}:${a.subjectId}`)
    );

    const rawMyAssignments =
      assignedClassIds.length > 0
        ? await tx
            .select({
              id: assignments.id,
              title: assignments.title,
              instructions: assignments.instructions,
              classId: assignments.classId,
              className: schoolClasses.name,
              arm: schoolClasses.arm,
              subjectId: assignments.subjectId,
              subjectName: subjects.name,
              dueDate: assignments.dueDate,
              maxScore: assignments.maxScore,
              attachmentName: assignments.attachmentName,
              attachmentMimeType: assignments.attachmentMimeType,
              status: assignments.status,
              createdAt: assignments.createdAt,
            })
            .from(assignments)
            .innerJoin(schoolClasses, eq(assignments.classId, schoolClasses.id))
            .innerJoin(subjects, eq(assignments.subjectId, subjects.id))
            .where(inArray(assignments.classId, assignedClassIds))
            .orderBy(desc(assignments.createdAt))
        : [];
    const myAssignments = rawMyAssignments.filter((a) =>
      assignedPairKeys.has(`${a.classId}:${a.subjectId}`)
    );
    const myAssignmentIds = myAssignments.map((a) => a.id);
    const submissionCounts =
      myAssignmentIds.length > 0
        ? await tx
            .select({
              assignmentId: assignmentSubmissions.assignmentId,
              submittedCount: sql<number>`count(*) filter (where ${assignmentSubmissions.isDraft} = false)::int`,
              pendingGradingCount: sql<number>`count(*) filter (where ${assignmentSubmissions.isDraft} = false and (${assignmentSubmissions.status} != 'graded' or ${assignmentSubmissions.score} is null))::int`,
            })
            .from(assignmentSubmissions)
            .where(inArray(assignmentSubmissions.assignmentId, myAssignmentIds))
            .groupBy(assignmentSubmissions.assignmentId)
        : [];
    const subCountMap = new Map(
      submissionCounts.map((row) => [
        row.assignmentId,
        {
          submittedCount: Number(row.submittedCount) || 0,
          pendingGradingCount: Number(row.pendingGradingCount) || 0,
        },
      ])
    );
    const teacherAttendanceLogs = await tx
      .select()
      .from(teacherAttendance)
      .where(eq(teacherAttendance.teacherId, teacher.id))
      .orderBy(desc(teacherAttendance.date))
      .limit(30);
    const teacherAttempts = await tx
      .select()
      .from(teacherAttendanceAttempts)
      .where(eq(teacherAttendanceAttempts.teacherId, teacher.id))
      .orderBy(desc(teacherAttendanceAttempts.createdAt))
      .limit(15);
    const [geoRow] = await tx
      .select()
      .from(geofenceSettings)
      .where(eq(geofenceSettings.key, 'primary'))
      .limit(1);
    const rawTeacherNotifications = await tx
      .select()
      .from(notifications)
      .where(
        or(
          eq(notifications.recipientUserId, actor.id),
          and(
            isNull(notifications.recipientUserId),
            inArray(notifications.recipientRole, ['all', 'teachers'])
          )
        )
      )
      .orderBy(desc(notifications.createdAt))
      .limit(30);
    const myNotifReads = await tx
      .select({ notificationId: notificationReads.notificationId })
      .from(notificationReads)
      .where(eq(notificationReads.userId, actor.id));
    const readSet = new Set(myNotifReads.map((r) => r.notificationId));
    const teacherNotifications = rawTeacherNotifications.map((n) => ({
      ...n,
      isRead: Boolean(n.isRead || readSet.has(n.id)),
    }));
    const todayStr = getLagosDateString();
    const rawTeacherDocs = await tx
      .select({
        id: schoolDocuments.id,
        slug: schoolDocuments.slug,
        title: schoolDocuments.title,
        description: schoolDocuments.description,
        category: schoolDocuments.category,
        audience: schoolDocuments.audience,
        fileSizeLabel: schoolDocuments.fileSizeLabel,
        contentSummary: schoolDocuments.contentSummary,
        hasPdf: schoolDocuments.pdfData,
        pdfFilename: schoolDocuments.pdfFilename,
        publishedAt: schoolDocuments.publishedAt,
      })
      .from(schoolDocuments)
      .where(
        and(
          eq(schoolDocuments.isPublished, true),
          inArray(schoolDocuments.audience, ['all', 'both', 'teachers'])
        )
      )
      .orderBy(desc(schoolDocuments.id));
    const teacherDocs = rawTeacherDocs
      .filter((d) => d.category.trim().toLowerCase() !== 'student handbook')
      .map((d) => ({ ...d, hasPdf: Boolean(d.hasPdf) }));

    const rawTeacherAnnouncements = await tx
      .select({
        id: announcements.id,
        title: announcements.title,
        summary: announcements.summary,
        body: announcements.body,
        category: announcements.category,
        audience: announcements.audience,
        priority: announcements.priority,
        startDate: announcements.startDate,
        expiresAt: announcements.expiresAt,
        hasImageData: announcements.imageData,
        isBanner: announcements.isBanner,
        publishedAt: announcements.publishedAt,
        updatedAt: announcements.updatedAt,
      })
      .from(announcements)
      .where(
        and(
          eq(announcements.isPublished, true),
          inArray(announcements.audience, ['all', 'teachers', 'students'])
        )
      )
      .orderBy(desc(announcements.publishedAt), desc(announcements.id))
      .limit(30);
    const teacherAnnouncements = rawTeacherAnnouncements
      .filter((a) => {
        if (a.startDate && a.startDate.trim() && a.startDate > todayStr) return false;
        if (a.expiresAt && a.expiresAt.trim() && a.expiresAt < todayStr) return false;
        return true;
      })
      .slice(0, 20)
      .map((a) => ({
        ...a,
        hasImageData: undefined,
        imageUrl: a.hasImageData
          ? `/api/announcements/${a.id}/image?v=${new Date(a.updatedAt).getTime()}`
          : null,
      }));
    const terms = await tx
      .select()
      .from(academicTerms)
      .orderBy(desc(academicTerms.isCurrent), asc(academicTerms.id));
    const gradingRows = await tx
      .select()
      .from(gradingScales)
      .orderBy(asc(gradingScales.displayOrder), desc(gradingScales.minScore));
    const componentRows = await tx
      .select()
      .from(assessmentComponents)
      .where(eq(assessmentComponents.isActive, true))
      .orderBy(asc(assessmentComponents.displayOrder));

    const currentAcademicPeriods = await tx
      .select({
        termName: academicTerms.name,
        sessionName: academicSessions.name,
      })
      .from(academicTerms)
      .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
      .where(eq(academicTerms.isCurrent, true))
      .limit(1);

    const enrichedAssignments = myAssignments.map((a) => {
      const counts = subCountMap.get(a.id) ?? { submittedCount: 0, pendingGradingCount: 0 };
      return {
        ...a,
        hasAttachment: Boolean(a.attachmentName),
        submittedCount: counts.submittedCount,
        pendingGradingCount: counts.pendingGradingCount,
      };
    });

    const assignmentGradingSummary = {
      totalPendingToGrade: enrichedAssignments.reduce((sum, a) => sum + a.pendingGradingCount, 0),
      totalSubmitted: enrichedAssignments.reduce((sum, a) => sum + a.submittedCount, 0),
      pendingAssignments: enrichedAssignments
        .filter((a) => a.pendingGradingCount > 0)
        .map((a) => ({
          id: a.id,
          title: a.title,
          className: a.className,
          arm: a.arm,
          subjectName: a.subjectName,
          dueDate: a.dueDate,
          pendingGradingCount: a.pendingGradingCount,
          submittedCount: a.submittedCount,
        })),
    };

    const todayLagosDate = getLagosDateString();
    const yesterdayLagosDate = getPreviousLagosDateString();
    const todayRecord = teacherAttendanceLogs.find((r) => r.date === todayLagosDate) ?? null;
    const yesterdayOpen = !todayRecord
      ? teacherAttendanceLogs.find((r) => {
          if (r.date !== yesterdayLagosDate || r.checkOutTime) return false;
          const startedMs = r.checkInAt ? r.checkInAt.getTime() : r.createdAt.getTime();
          return Date.now() - startedMs <= 22 * 60 * 60 * 1000;
        }) ?? null
      : null;

    return {
      profile: {
        ...teacher,
        accountStatus: actor.isActive ? teacher.employmentStatus : 'suspended',
      },
      currentAcademicPeriod: currentAcademicPeriods[0] ?? null,
      assignments: activeAssignments,
      timetable,
      timetableDays,
      createdAssignments: enrichedAssignments,
      assignmentGradingSummary,
      attendanceHistory: teacherAttendanceLogs,
      openAttendanceRecord: todayRecord ?? yesterdayOpen,
      todayLagosDate,
      serverNowIso: new Date().toISOString(),
      attendanceAttempts: teacherAttempts,
      geofence: (() => {
        const resolved = geoRow ?? {
          latitude: 7.1608,
          longitude: 3.35,
          radiusMeters: 250,
          resumptionTime: '07:45',
          closingTime: '15:30',
        };
        const { graceCutoffHHMM } = evaluateAttendanceLateness(
          resolved.resumptionTime,
          resolved.resumptionTime,
          ATTENDANCE_GRACE_PERIOD_MINUTES
        );
        return {
          ...resolved,
          closingTime: resolved.closingTime || '15:30',
          gracePeriodMinutes: ATTENDANCE_GRACE_PERIOD_MINUTES,
          graceCutoffTime: graceCutoffHHMM,
          maxAcceptableAccuracyMeters: getMaxAcceptableGpsAccuracyMeters(resolved.radiusMeters),
        };
      })(),
      notifications: teacherNotifications,
      unreadNotificationCount: teacherNotifications.filter((n) => !n.isRead).length,
      documents: teacherDocs,
      announcements: teacherAnnouncements,
      terms,
      gradingScales: gradingRows,
      assessmentComponents: componentRows,
    };
  });
}

export async function getTeacherClassStudents(actor: PortalDbUser, classId: number) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { assignments: activeAssignments } = await getTeacherAndActiveAssignments(tx, actor.id);
    const hasAccess = activeAssignments.some((a) => a.classId === classId);
    if (!hasAccess) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this class.');
    }

    return tx
      .select({
        id: students.id,
        studentCode: students.studentCode,
        firstName: students.firstName,
        middleName: students.middleName,
        lastName: students.lastName,
        gender: students.gender,
        profilePictureUrl: students.profilePictureUrl,
        enrollmentStatus: students.enrollmentStatus,
      })
      .from(students)
      .where(and(eq(students.classId, classId), eq(students.enrollmentStatus, 'active')))
      .orderBy(asc(students.lastName), asc(students.firstName));
  });
}

export async function checkInTeacher(actor: PortalDbUser, notes?: string) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { teacher } = await getTeacherAndActiveAssignments(tx, actor.id);
    const now = new Date();
    const today = getLagosDateString(now);
    const timeNow = getLagosTimeHHMM(now);

    const existing = await tx
      .select()
      .from(teacherAttendance)
      .where(and(eq(teacherAttendance.teacherId, teacher.id), eq(teacherAttendance.date, today)))
      .limit(1);

    if (existing[0]) {
      return existing[0];
    }

    const [created] = await tx
      .insert(teacherAttendance)
      .values({
        teacherId: teacher.id,
        date: today,
        checkInTime: timeNow,
        checkInAt: now,
        status: 'present',
        notes: notes || null,
      })
      .returning();

    return created;
  });
}

export async function checkOutTeacher(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { teacher } = await getTeacherAndActiveAssignments(tx, actor.id);
    const now = new Date();
    const today = getLagosDateString(now);
    const timeNow = getLagosTimeHHMM(now);

    const [updated] = await tx
      .update(teacherAttendance)
      .set({ checkOutTime: timeNow, checkOutAt: now })
      .where(and(eq(teacherAttendance.teacherId, teacher.id), eq(teacherAttendance.date, today)))
      .returning();

    if (!updated) {
      throw new PortalHttpError(400, 'Please check in before checking out for today.');
    }
    return updated;
  });
}

export async function getTeacherClassAttendance(actor: PortalDbUser, classId: number, date: string) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { assignments: activeAssignments } = await getTeacherAndActiveAssignments(tx, actor.id);
    if (!activeAssignments.some((a) => a.classId === classId)) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this class.');
    }

    return tx
      .select()
      .from(studentAttendance)
      .where(and(eq(studentAttendance.classId, classId), eq(studentAttendance.date, date)));
  });
}

export async function markStudentAttendanceByTeacher(
  actor: PortalDbUser,
  classId: number,
  date: string,
  entries: Array<{ studentId: number; status: 'present' | 'absent' | 'late'; remarks?: string }>
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { teacher, assignments: activeAssignments } = await getTeacherAndActiveAssignments(
      tx,
      actor.id
    );
    if (!activeAssignments.some((a) => a.classId === classId)) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this class.');
    }

    const classStudents = await tx
      .select({ id: students.id })
      .from(students)
      .where(eq(students.classId, classId));
    const validStudentIds = new Set(classStudents.map((s) => s.id));

    const [currentTerm] = await tx
      .select({ id: academicTerms.id, isClosed: academicTerms.isClosed })
      .from(academicTerms)
      .where(eq(academicTerms.isCurrent, true))
      .limit(1);

    if (currentTerm?.isClosed) {
      throw new PortalHttpError(400, 'Current term is closed and attendance records are locked.');
    }

    const saved = [];
    for (const entry of entries) {
      if (!validStudentIds.has(entry.studentId)) {
        throw new PortalHttpError(403, 'Forbidden: Student does not belong to this assigned class.');
      }
      const [row] = await tx
        .insert(studentAttendance)
        .values({
          studentId: entry.studentId,
          classId,
          termId: currentTerm?.id ?? null,
          date,
          status: entry.status,
          markedByTeacherId: teacher.id,
          remarks: entry.remarks || null,
        })
        .onConflictDoUpdate({
          target: [studentAttendance.studentId, studentAttendance.date],
          set: {
            classId,
            status: entry.status,
            markedByTeacherId: teacher.id,
            remarks: entry.remarks || null,
          },
        })
        .returning();
      saved.push(row);
    }

    return saved;
  });
}

export async function createAssignmentByTeacher(
  actor: PortalDbUser,
  data: {
    classId: number;
    subjectId: number;
    title: string;
    instructions: string;
    dueDate: string;
    maxScore: number;
  }
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { teacher, assignments: activeAssignments } = await getTeacherAndActiveAssignments(
      tx,
      actor.id
    );
    const hasSubjectAccess = activeAssignments.some(
      (a) => a.classId === data.classId && a.subjectId === data.subjectId
    );
    if (!hasSubjectAccess) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this class and subject.');
    }

    const [subjRow] = await tx
      .select({ isActive: subjects.isActive, name: subjects.name })
      .from(subjects)
      .where(eq(subjects.id, data.subjectId))
      .limit(1);
    if (!subjRow || !subjRow.isActive) {
      throw new PortalHttpError(400, 'This subject is deactivated and cannot receive new assignments.');
    }

    const [created] = await tx
      .insert(assignments)
      .values({
        title: data.title,
        instructions: data.instructions,
        classId: data.classId,
        subjectId: data.subjectId,
        teacherId: teacher.id,
        dueDate: data.dueDate,
        maxScore: data.maxScore,
        status: 'published',
      })
      .returning();

    return created;
  });
}

export async function getAssignmentSubmissionsForTeacher(actor: PortalDbUser, assignmentId: number) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { assignments: activeAssignments } = await getTeacherAndActiveAssignments(tx, actor.id);
    const [assignmentRow] = await tx
      .select()
      .from(assignments)
      .where(eq(assignments.id, assignmentId))
      .limit(1);

    if (!assignmentRow) {
      throw new PortalHttpError(404, 'Assignment not found.');
    }
    if (
      !activeAssignments.some(
        (a) => a.classId === assignmentRow.classId && a.subjectId === assignmentRow.subjectId
      )
    ) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this assignment subject.');
    }

    return tx
      .select({
        id: assignmentSubmissions.id,
        assignmentId: assignmentSubmissions.assignmentId,
        studentId: assignmentSubmissions.studentId,
        studentCode: students.studentCode,
        studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
        submissionText: assignmentSubmissions.submissionText,
        attachmentName: assignmentSubmissions.attachmentName,
        attachmentMimeType: assignmentSubmissions.attachmentMimeType,
        isDraft: assignmentSubmissions.isDraft,
        score: assignmentSubmissions.score,
        feedback: assignmentSubmissions.feedback,
        gradeReleased: assignmentSubmissions.gradeReleased,
        status: assignmentSubmissions.status,
        submittedAt: assignmentSubmissions.submittedAt,
        gradedAt: assignmentSubmissions.gradedAt,
      })
      .from(assignmentSubmissions)
      .innerJoin(students, eq(assignmentSubmissions.studentId, students.id))
      .where(eq(assignmentSubmissions.assignmentId, assignmentId))
      .orderBy(desc(assignmentSubmissions.submittedAt));
  });
}

export async function gradeSubmissionByTeacher(
  actor: PortalDbUser,
  submissionId: number,
  score: number,
  feedback: string
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { assignments: activeAssignments } = await getTeacherAndActiveAssignments(tx, actor.id);

    const [subRow] = await tx
      .select({
        submission: assignmentSubmissions,
        assignment: assignments,
      })
      .from(assignmentSubmissions)
      .innerJoin(assignments, eq(assignmentSubmissions.assignmentId, assignments.id))
      .where(eq(assignmentSubmissions.id, submissionId))
      .limit(1);

    if (!subRow) {
      throw new PortalHttpError(404, 'Submission not found.');
    }

    if (
      !activeAssignments.some(
        (a) =>
          a.classId === subRow.assignment.classId && a.subjectId === subRow.assignment.subjectId
      )
    ) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to grade this subject.');
    }

    const boundedScore = Math.max(0, Math.min(subRow.assignment.maxScore, score));
    const [updated] = await tx
      .update(assignmentSubmissions)
      .set({
        score: boundedScore,
        feedback: feedback || null,
        status: 'graded',
        gradedAt: new Date(),
      })
      .where(eq(assignmentSubmissions.id, submissionId))
      .returning();

    return updated;
  });
}

export async function getTeacherResultsForClassSubject(
  actor: PortalDbUser,
  classId: number,
  subjectId: number,
  termId: number
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { assignments: activeAssignments } = await getTeacherAndActiveAssignments(tx, actor.id);
    if (!activeAssignments.some((a) => a.classId === classId && a.subjectId === subjectId)) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this class and subject.');
    }

    return tx
      .select()
      .from(assessmentResults)
      .where(
        and(
          eq(assessmentResults.classId, classId),
          eq(assessmentResults.subjectId, subjectId),
          eq(assessmentResults.termId, termId)
        )
      );
  });
}

export async function saveAssessmentScoreByTeacher(
  actor: PortalDbUser,
  data: {
    studentId: number;
    classId: number;
    subjectId: number;
    termId: number;
    caScore: number;
    examScore: number;
  }
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { teacher, assignments: activeAssignments } = await getTeacherAndActiveAssignments(
      tx,
      actor.id
    );
    if (
      !activeAssignments.some((a) => a.classId === data.classId && a.subjectId === data.subjectId)
    ) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this class and subject.');
    }

    const [studentRow] = await tx
      .select({ id: students.id, classId: students.classId })
      .from(students)
      .where(eq(students.id, data.studentId))
      .limit(1);
    if (!studentRow || studentRow.classId !== data.classId) {
      throw new PortalHttpError(403, 'Forbidden: Student is not enrolled in this class.');
    }

    const ca = Math.max(0, Math.min(40, data.caScore));
    const exam = Math.max(0, Math.min(60, data.examScore));
    const total = ca + exam;
    const { grade, remark } = computeNigerianGrade(total);

    const [saved] = await tx
      .insert(assessmentResults)
      .values({
        studentId: data.studentId,
        classId: data.classId,
        subjectId: data.subjectId,
        termId: data.termId,
        teacherId: teacher.id,
        caScore: ca,
        examScore: exam,
        totalScore: total,
        grade,
        remark,
        isApproved: false,
      })
      .onConflictDoUpdate({
        target: [
          assessmentResults.studentId,
          assessmentResults.subjectId,
          assessmentResults.termId,
        ],
        set: {
          classId: data.classId,
          teacherId: teacher.id,
          caScore: ca,
          examScore: exam,
          totalScore: total,
          grade,
          remark,
          isApproved: false,
          approvedByUserId: null,
          updatedAt: new Date(),
        },
      })
      .returning();

    return saved;
  });
}

export async function createClassAnnouncementByTeacher(
  actor: PortalDbUser,
  data: { classId?: number; targetClassIds?: number[]; title: string; summary: string; body: string }
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const { assignments: activeAssignments } = await getTeacherAndActiveAssignments(tx, actor.id);
    const assignedIds = new Set(activeAssignments.map((a) => a.classId));

    const requestedIds = Array.from(
      new Set([
        ...(data.classId ? [data.classId] : []),
        ...(Array.isArray(data.targetClassIds) ? data.targetClassIds : []),
      ].filter((id) => Number.isInteger(id) && id > 0))
    );

    if (requestedIds.length === 0) {
      throw new PortalHttpError(
        403,
        'Teachers cannot publish school-wide announcements. Select at least one assigned class.'
      );
    }

    for (const cid of requestedIds) {
      if (!assignedIds.has(cid)) {
        throw new PortalHttpError(403, `Forbidden: You are not assigned to class #${cid}.`);
      }
    }

    const [created] = await tx
      .insert(announcements)
      .values({
        title: data.title,
        summary: data.summary,
        body: data.body,
        category: 'Class Notice',
        audience: 'students',
        classId: requestedIds[0],
        targetClassIdsJson: JSON.stringify(requestedIds),
        isBanner: false,
        isPublished: true,
        publishedAt: new Date().toISOString().slice(0, 10),
        authorId: actor.id,
        updatedByUid: actor.uid,
      })
      .returning();

    return created;
  });
}

// ============================================================================
// STUDENT QUERIES (Strictly scoped & Classmates Directory privacy enforced)
// ============================================================================

export async function getStudentDashboardData(actor: PortalDbUser) {
  await ensureSeeded();
  return withRlsContext(actor.id, 'student', async (tx) => {
    const [studentRow] = await tx
      .select()
      .from(students)
      .where(eq(students.userId, actor.id))
      .limit(1);

    if (!studentRow) {
      throw new PortalHttpError(403, 'Student profile not found for this account.');
    }

    const classRow = studentRow.classId
      ? (
          await tx
            .select()
            .from(schoolClasses)
            .where(eq(schoolClasses.id, studentRow.classId))
            .limit(1)
        )[0] ?? null
      : null;

    const classTeacherRow = classRow?.classTeacherId
      ? (
          await tx
            .select({
              id: teachers.id,
              firstName: teachers.firstName,
              lastName: teachers.lastName,
              qualification: teachers.qualification,
            })
            .from(teachers)
            .where(eq(teachers.id, classRow.classTeacherId))
            .limit(1)
        )[0] ?? null
      : null;

    const studentTimetableData = studentRow.classId
      ? await getStudentPublishedTimetable(tx, studentRow.classId)
      : { sheet: null, slots: [] };
    const timetable = studentTimetableData.slots;
    const timetableSheet = studentTimetableData.sheet;
    const attendanceRows = await tx
      .select()
      .from(studentAttendance)
      .where(eq(studentAttendance.studentId, studentRow.id))
      .orderBy(desc(studentAttendance.date))
      .limit(90);
    const classAssignments = studentRow.classId
      ? await tx
          .select({
            id: assignments.id,
            title: assignments.title,
            instructions: assignments.instructions,
            subjectName: subjects.name,
            teacherName: sql<string | null>`CASE WHEN ${teachers.id} IS NOT NULL THEN ${teachers.firstName} || ' ' || ${teachers.lastName} ELSE 'Subject Teacher' END`,
            dueDate: assignments.dueDate,
            maxScore: assignments.maxScore,
            attachmentName: assignments.attachmentName,
            attachmentMimeType: assignments.attachmentMimeType,
            status: assignments.status,
            createdAt: assignments.createdAt,
          })
          .from(assignments)
          .innerJoin(subjects, eq(assignments.subjectId, subjects.id))
          .leftJoin(teachers, eq(assignments.teacherId, teachers.id))
          .where(eq(assignments.classId, studentRow.classId))
          .orderBy(desc(assignments.createdAt))
      : [];
    const mySubmissions = await tx
      .select({
        id: assignmentSubmissions.id,
        assignmentId: assignmentSubmissions.assignmentId,
        submissionText: assignmentSubmissions.submissionText,
        attachmentName: assignmentSubmissions.attachmentName,
        attachmentMimeType: assignmentSubmissions.attachmentMimeType,
        isDraft: assignmentSubmissions.isDraft,
        score: assignmentSubmissions.score,
        feedback: assignmentSubmissions.feedback,
        gradeReleased: assignmentSubmissions.gradeReleased,
        status: assignmentSubmissions.status,
        submittedAt: assignmentSubmissions.submittedAt,
        gradedAt: assignmentSubmissions.gradedAt,
      })
      .from(assignmentSubmissions)
      .where(eq(assignmentSubmissions.studentId, studentRow.id));
    // ONLY directly published results (drafts and incomplete scores are never exposed)
    const rawPublishedResults = await tx
      .select({
        id: assessmentResults.id,
        subjectName: sql<string>`COALESCE(${assessmentResults.subjectNameSnapshot}, ${subjects.name})`,
        subjectCode: subjects.code,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        termId: assessmentResults.termId,
        termName: academicTerms.name,
        sessionName: academicSessions.name,
        caScore: assessmentResults.caScore,
        examScore: assessmentResults.examScore,
        componentScoresJson: assessmentResults.componentScoresJson,
        gradingSnapshotJson: assessmentResults.gradingSnapshotJson,
        totalScore: assessmentResults.totalScore,
        grade: assessmentResults.grade,
        remark: assessmentResults.remark,
        teacherRemark: assessmentResults.teacherRemark,
        principalRemark: assessmentResults.principalRemark,
        status: assessmentResults.status,
        approvedAt: assessmentResults.approvedAt,
        updatedAt: assessmentResults.updatedAt,
      })
      .from(assessmentResults)
      .innerJoin(subjects, eq(assessmentResults.subjectId, subjects.id))
      .innerJoin(schoolClasses, eq(assessmentResults.classId, schoolClasses.id))
      .innerJoin(academicTerms, eq(assessmentResults.termId, academicTerms.id))
      .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
      .where(
        and(
          eq(assessmentResults.studentId, studentRow.id),
          eq(assessmentResults.isApproved, true),
          inArray(assessmentResults.status, ['published', 'approved'])
        )
      )
      .orderBy(desc(assessmentResults.termId), asc(subjects.name));
    const approvedResults = rawPublishedResults.map((r) => ({
      ...r,
      status: 'published',
    }));
    const todayStr = getLagosDateString();
    const rawStudentAnnouncements = await tx
      .select({
        id: announcements.id,
        title: announcements.title,
        summary: announcements.summary,
        body: announcements.body,
        category: announcements.category,
        audience: announcements.audience,
        classId: announcements.classId,
        targetClassIdsJson: announcements.targetClassIdsJson,
        priority: announcements.priority,
        startDate: announcements.startDate,
        expiresAt: announcements.expiresAt,
        hasImageData: announcements.imageData,
        isBanner: announcements.isBanner,
        publishedAt: announcements.publishedAt,
        updatedAt: announcements.updatedAt,
      })
      .from(announcements)
      .where(
        and(
          eq(announcements.isPublished, true),
          inArray(announcements.audience, ['all', 'students'])
        )
      )
      .orderBy(desc(announcements.publishedAt), desc(announcements.id))
      .limit(35);
    const studentAnnouncements = rawStudentAnnouncements
      .filter((a) => {
        if (a.startDate && a.startDate.trim() && a.startDate > todayStr) return false;
        if (a.expiresAt && a.expiresAt.trim() && a.expiresAt < todayStr) return false;
        if (!a.classId && !a.targetClassIdsJson) return true;
        if (!studentRow.classId) return false;
        if (a.classId === studentRow.classId) return true;
        if (a.targetClassIdsJson) {
          try {
            const parsed = JSON.parse(a.targetClassIdsJson);
            if (Array.isArray(parsed) && parsed.includes(studentRow.classId)) return true;
          } catch {
            return false;
          }
        }
        return false;
      })
      .slice(0, 20)
      .map((a) => ({
        ...a,
        hasImageData: undefined,
        imageUrl: a.hasImageData
          ? `/api/announcements/${a.id}/image?v=${new Date(a.updatedAt).getTime()}`
          : null,
      }));
    const rawStudentNotifications = await tx
      .select()
      .from(notifications)
      .where(
        or(
          eq(notifications.recipientUserId, actor.id),
          and(
            isNull(notifications.recipientUserId),
            inArray(notifications.recipientRole, ['all', 'students']),
            or(
              sql`${notifications.classId} IS NULL AND ${notifications.targetClassIdsJson} IS NULL`,
              studentRow.classId ? eq(notifications.classId, studentRow.classId) : sql`false`,
              studentRow.classId ? sql`${notifications.targetClassIdsJson} IS NOT NULL` : sql`false`
            )
          )
        )
      )
      .orderBy(desc(notifications.createdAt))
      .limit(45);
    const filteredNotifications = rawStudentNotifications.filter((n) => {
      if (n.recipientUserId === actor.id) return true;
      if (n.recipientUserId !== null) return false;
      if (!n.classId && !n.targetClassIdsJson) return true;
      if (!studentRow.classId) return false;
      if (n.classId === studentRow.classId) return true;
      if (n.targetClassIdsJson) {
        try {
          const parsed = JSON.parse(n.targetClassIdsJson);
          if (Array.isArray(parsed) && parsed.includes(studentRow.classId)) return true;
        } catch {
          return false;
        }
      }
      return false;
    }).slice(0, 30);
    const myNotifReads = await tx
      .select({ notificationId: notificationReads.notificationId })
      .from(notificationReads)
      .where(eq(notificationReads.userId, actor.id));
    const readSet = new Set(myNotifReads.map((r) => r.notificationId));
    const studentNotifications = filteredNotifications.map((n) => ({
      ...n,
      isRead: Boolean(n.isRead || readSet.has(n.id)),
    }));
    const rawStudentDocs = await tx
      .select({
        id: schoolDocuments.id,
        slug: schoolDocuments.slug,
        title: schoolDocuments.title,
        description: schoolDocuments.description,
        category: schoolDocuments.category,
        audience: schoolDocuments.audience,
        fileSizeLabel: schoolDocuments.fileSizeLabel,
        contentSummary: schoolDocuments.contentSummary,
        hasPdf: schoolDocuments.pdfData,
        pdfFilename: schoolDocuments.pdfFilename,
        publishedAt: schoolDocuments.publishedAt,
      })
      .from(schoolDocuments)
      .where(
        and(
          eq(schoolDocuments.isPublished, true),
          inArray(schoolDocuments.audience, ['all', 'both', 'students'])
        )
      )
      .orderBy(desc(schoolDocuments.id));
    const studentDocs = rawStudentDocs
      .filter((d) => d.category.trim().toLowerCase() !== 'staff documents')
      .map((d) => ({ ...d, hasPdf: Boolean(d.hasPdf) }));

    const rawFeeRows = await tx
      .select({
        id: schoolFees.id,
        title: schoolFees.title,
        description: schoolFees.description,
        amountDue: schoolFees.amountDue,
        amountPaid: schoolFees.amountPaid,
        isCompulsory: schoolFees.isCompulsory,
        status: schoolFees.status,
        dueDate: schoolFees.dueDate,
        termName: academicTerms.name,
        sessionName: academicSessions.name,
        createdAt: schoolFees.createdAt,
      })
      .from(schoolFees)
      .leftJoin(academicTerms, eq(schoolFees.termId, academicTerms.id))
      .leftJoin(academicSessions, eq(schoolFees.sessionId, academicSessions.id))
      .where(eq(schoolFees.studentId, studentRow.id))
      .orderBy(desc(schoolFees.createdAt), desc(schoolFees.id));

    const feeRows = rawFeeRows.map((f) => ({
      ...f,
      status:
        f.status === 'paid'
          ? 'paid'
          : f.status === 'partial' || f.status === 'partially_paid'
            ? 'partially_paid'
            : 'unpaid',
      balance: Math.max(0, f.amountDue - f.amountPaid),
    }));

    const financialSummary = {
      totalBilled: feeRows.reduce((sum, f) => sum + f.amountDue, 0),
      totalPaid: feeRows.reduce((sum, f) => sum + f.amountPaid, 0),
      totalOutstanding: feeRows.reduce((sum, f) => sum + f.balance, 0),
    };

    const rawPaymentHistory = await tx
      .select({
        id: paymentTransactions.id,
        feeId: paymentTransactions.feeId,
        feeTitle: schoolFees.title,
        feeAmountDue: schoolFees.amountDue,
        feeAmountPaid: schoolFees.amountPaid,
        termName: academicTerms.name,
        sessionName: academicSessions.name,
        receiptNumber: paymentTransactions.receiptNumber,
        amount: paymentTransactions.amount,
        paymentMethod: paymentTransactions.paymentMethod,
        paymentDate: paymentTransactions.paymentDate,
        reference: paymentTransactions.reference,
        notes: paymentTransactions.notes,
        transactionType: paymentTransactions.transactionType,
        status: paymentTransactions.status,
        parentTransactionId: paymentTransactions.parentTransactionId,
        reversedAt: paymentTransactions.reversedAt,
        reversalReason: paymentTransactions.reversalReason,
        recordedByName: users.displayName,
        createdAt: paymentTransactions.createdAt,
      })
      .from(paymentTransactions)
      .innerJoin(schoolFees, eq(paymentTransactions.feeId, schoolFees.id))
      .leftJoin(academicTerms, eq(schoolFees.termId, academicTerms.id))
      .leftJoin(academicSessions, eq(schoolFees.sessionId, academicSessions.id))
      .leftJoin(users, eq(paymentTransactions.recordedByUserId, users.id))
      .where(eq(paymentTransactions.studentId, studentRow.id))
      .orderBy(desc(paymentTransactions.createdAt), desc(paymentTransactions.id));

    const adjByParent = new Map<number, number>();
    for (const p of rawPaymentHistory) {
      if (p.transactionType === 'adjustment' && p.parentTransactionId) {
        adjByParent.set(p.parentTransactionId, (adjByParent.get(p.parentTransactionId) ?? 0) + p.amount);
      }
    }
    const paymentHistory = rawPaymentHistory.map((p) => ({
      ...p,
      effectiveAmount:
        p.transactionType === 'payment'
          ? p.status === 'reversed'
            ? 0
            : p.amount + (adjByParent.get(p.id) ?? 0)
          : p.amount,
    }));
    const currentTerms = await tx
      .select({
        termName: academicTerms.name,
        sessionName: academicSessions.name,
      })
      .from(academicTerms)
      .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
      .where(eq(academicTerms.isCurrent, true))
      .limit(1);
    const gradingRows = await tx
      .select()
      .from(gradingScales)
      .orderBy(asc(gradingScales.displayOrder), desc(gradingScales.minScore));
    const componentRows = await tx
      .select()
      .from(assessmentComponents)
      .where(eq(assessmentComponents.isActive, true))
      .orderBy(asc(assessmentComponents.displayOrder));

    const submissionMap = new Map(mySubmissions.map((s) => [s.assignmentId, s]));
    const assignmentsWithSubmission = classAssignments.map((item) => {
      const sub = submissionMap.get(item.id);
      return {
        ...item,
        hasAttachment: Boolean(item.attachmentName),
        mySubmission: sub
          ? {
              ...sub,
              hasAttachment: Boolean(sub.attachmentName),
              score: sub.gradeReleased ? sub.score : null,
              feedback: sub.gradeReleased ? sub.feedback : null,
            }
          : null,
      };
    });

    // Build Report Card bundles per term from approved results + term attendance summary
    const reportCardMap = new Map<
      number,
      {
        termId: number;
        termName: string;
        sessionName: string;
        className: string;
        arm: string;
        subjects: typeof approvedResults;
      }
    >();
    for (const r of approvedResults) {
      const existing = reportCardMap.get(r.termId) ?? {
        termId: r.termId,
        termName: r.termName,
        sessionName: r.sessionName,
        className: r.className,
        arm: r.arm,
        subjects: [],
      };
      existing.subjects.push(r);
      reportCardMap.set(r.termId, existing);
    }

    const reportCards = Array.from(reportCardMap.values())
      .sort((a, b) => b.termId - a.termId)
      .map((rc) => {
        const termAttendance = attendanceRows.filter((a) => a.termId === rc.termId);
        const presentDays = termAttendance.filter((a) => a.status === 'present').length;
        const lateDays = termAttendance.filter((a) => a.status === 'late').length;
        const absentDays = termAttendance.filter((a) => a.status === 'absent').length;
        const totalScoreSum = rc.subjects.reduce((sum, s) => sum + s.totalScore, 0);
        const averageScore =
          rc.subjects.length > 0 ? Math.round((totalScoreSum / rc.subjects.length) * 10) / 10 : 0;
        return {
          ...rc,
          totalScoreSum,
          averageScore,
          attendanceSummary: {
            presentDays,
            lateDays,
            absentDays,
            totalMarked: termAttendance.length,
          },
        };
      });

    return {
      profile: {
        id: studentRow.id,
        studentCode: studentRow.studentCode,
        firstName: studentRow.firstName,
        middleName: studentRow.middleName,
        lastName: studentRow.lastName,
        gender: studentRow.gender,
        dateOfBirth: studentRow.dateOfBirth,
        profilePictureUrl: studentRow.profilePictureUrl,
        guardianName: studentRow.guardianName,
        guardianPhone: studentRow.guardianPhone,
        residentialAddress: studentRow.residentialAddress,
        enrollmentStatus: studentRow.enrollmentStatus,
        accountStatus: actor.isActive ? studentRow.enrollmentStatus : 'suspended',
      },
      currentClass: classRow
        ? {
            id: classRow.id,
            name: classRow.name,
            arm: classRow.arm,
            section: classRow.section,
            classTeacherName: classTeacherRow
              ? `${classTeacherRow.firstName} ${classTeacherRow.lastName}`
              : null,
          }
        : null,
      currentAcademicPeriod: currentTerms[0] ?? null,
      todayLagosDate: todayStr,
      serverNowIso: new Date().toISOString(),
      timetable,
      timetableSheet,
      attendance: attendanceRows,
      assignments: assignmentsWithSubmission,
      approvedResults,
      publishedResults: approvedResults,
      reportCards,
      gradingScales: gradingRows,
      assessmentComponents: componentRows,
      announcements: studentAnnouncements,
      notifications: studentNotifications,
      unreadNotificationCount: studentNotifications.filter((n) => !n.isRead).length,
      documents: studentDocs,
      fees: feeRows,
      financialSummary,
      paymentHistory,
    };
  });
}

export async function getStudentDirectories(actor: PortalDbUser): Promise<{
  classmates: ClassmateDirectoryItem[];
  teachers: TeacherDirectoryItem[];
}> {
  return withRlsContext(actor.id, 'student', async (tx) => {
    const [studentRow] = await tx
      .select({
        id: students.id,
        classId: students.classId,
      })
      .from(students)
      .where(eq(students.userId, actor.id))
      .limit(1);

    if (!studentRow || !studentRow.classId) {
      return { classmates: [], teachers: [] };
    }

    const [classRow] = await tx
      .select({ name: schoolClasses.name, arm: schoolClasses.arm })
      .from(schoolClasses)
      .where(eq(schoolClasses.id, studentRow.classId))
      .limit(1);

    // STRICT PRIVACY: select ONLY name fields, profilePictureUrl, and dateOfBirth to derive numeric age
    const classmateRows = await tx
      .select({
        id: students.id,
        firstName: students.firstName,
        middleName: students.middleName,
        lastName: students.lastName,
        profilePictureUrl: students.profilePictureUrl,
        dateOfBirth: students.dateOfBirth,
      })
      .from(students)
      .where(
        and(
          eq(students.classId, studentRow.classId),
          eq(students.enrollmentStatus, 'active')
        )
      )
      .orderBy(asc(students.lastName), asc(students.firstName));

    const classmates: ClassmateDirectoryItem[] = classmateRows.map((row) => ({
      id: row.id,
      fullName: [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' '),
      profilePictureUrl: row.profilePictureUrl,
      age: computeAgeFromDob(row.dateOfBirth),
      className: classRow?.name ?? '',
      arm: classRow?.arm ?? '',
    }));

    const teacherAssignmentRows = await tx
      .select({
        teacherId: teachers.id,
        firstName: teachers.firstName,
        lastName: teachers.lastName,
        qualification: teachers.qualification,
        profilePictureUrl: teachers.profilePictureUrl,
        subjectName: subjects.name,
      })
      .from(teacherAssignments)
      .innerJoin(teachers, eq(teacherAssignments.teacherId, teachers.id))
      .innerJoin(subjects, eq(teacherAssignments.subjectId, subjects.id))
      .where(
        and(
          eq(teacherAssignments.classId, studentRow.classId),
          eq(teacherAssignments.isActive, true)
        )
      )
      .orderBy(asc(teachers.lastName));

    const teacherMap = new Map<number, TeacherDirectoryItem>();
    for (const row of teacherAssignmentRows) {
      const existing = teacherMap.get(row.teacherId);
      if (existing) {
        if (!existing.subjects.includes(row.subjectName)) {
          existing.subjects.push(row.subjectName);
        }
      } else {
        teacherMap.set(row.teacherId, {
          id: row.teacherId,
          fullName: `${row.firstName} ${row.lastName}`.trim(),
          qualification: row.qualification,
          profilePictureUrl: row.profilePictureUrl,
          subjects: [row.subjectName],
        });
      }
    }

    return {
      classmates,
      teachers: Array.from(teacherMap.values()),
    };
  });
}

export async function submitAssignmentByStudent(
  actor: PortalDbUser,
  assignmentId: number,
  submissionText: string
) {
  return withRlsContext(actor.id, 'student', async (tx) => {
    const [studentRow] = await tx
      .select({ id: students.id, classId: students.classId })
      .from(students)
      .where(eq(students.userId, actor.id))
      .limit(1);

    if (!studentRow || !studentRow.classId) {
      throw new PortalHttpError(403, 'Student class assignment required.');
    }

    const [assignmentRow] = await tx
      .select()
      .from(assignments)
      .where(eq(assignments.id, assignmentId))
      .limit(1);

    if (!assignmentRow || assignmentRow.classId !== studentRow.classId) {
      throw new PortalHttpError(403, 'Forbidden: Assignment is not for your class.');
    }

    const [saved] = await tx
      .insert(assignmentSubmissions)
      .values({
        assignmentId,
        studentId: studentRow.id,
        submissionText,
        status: 'submitted',
      })
      .onConflictDoUpdate({
        target: [assignmentSubmissions.assignmentId, assignmentSubmissions.studentId],
        set: {
          submissionText,
          status: 'submitted',
          submittedAt: new Date(),
        },
      })
      .returning();

    return saved;
  });
}

export async function markUserNotificationRead(actor: PortalDbUser, notificationId: number) {
  return withRlsContext(actor.id, actor.role, async (tx) => {
    const [updated] = await tx
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.recipientUserId, actor.id)
        )
      )
      .returning();
    return updated ?? null;
  });
}
