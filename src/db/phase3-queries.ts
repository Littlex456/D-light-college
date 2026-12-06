import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  ATTENDANCE_GRACE_PERIOD_MINUTES,
  AssessmentComponentInput,
  GradingBandInput,
  computeGradeFromScales,
  evaluateAttendanceLateness,
  formatClassLabel,
  getMaxAcceptableGpsAccuracyMeters,
  getOfficialClassOrder,
  getRecommendedNextClass,
  hasTimeOverlap,
  haversineDistanceMeters,
  validateAssessmentComponents,
  validateGradingBands,
  validateTimeRange,
  validateUploadedFile,
} from '../lib/academic-helpers.ts';
import { PortalDbUser } from '../middleware/auth.ts';
import {
  formatAttendanceDurationLabel,
  formatHHMMTo12h,
  getLagosDateString,
  getLagosMonthString,
  getLagosTimeHHMM,
  getPreviousLagosDateString,
  parse24HourTime,
} from '../lib/time-utils.ts';
import { DbTx, withRlsContext } from './index.ts';
import { normalizeSubjectNameKey } from './default-subjects.ts';
import { PortalHttpError } from './portal-queries.ts';
import {
  academicSessions,
  academicTerms,
  announcements,
  assessmentComponents,
  assessmentResults,
  assignmentSubmissions,
  assignments,
  auditLogs,
  classSubjects,
  geofenceSettings,
  gradingScales,
  notificationReads,
  notifications,
  promotionRuns,
  schoolClasses,
  studentAttendance,
  studentPromotions,
  students,
  subjects,
  teacherAssignments,
  teacherAttendance,
  teacherAttendanceAttempts,
  teachers,
  timetableEntries,
  users,
} from './schema.ts';

async function audit(
  tx: DbTx,
  actorUserId: number,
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

function parseTargetClassIds(json: string | null, singleClassId: number | null): number[] {
  const result = new Set<number>();
  if (singleClassId && Number.isInteger(singleClassId)) result.add(singleClassId);
  if (json) {
    try {
      const parsed = JSON.parse(json);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const n = Number(item);
          if (Number.isInteger(n) && n > 0) result.add(n);
        }
      }
    } catch {
      // ignore malformed json
    }
  }
  return Array.from(result);
}

// ============================================================================
// CLASS, SUBJECT, SESSION & TERM MANAGEMENT
// ============================================================================

export async function updateClassByPrincipal(
  actor: PortalDbUser,
  classId: number,
  data: {
    name?: string;
    arm?: string;
    section?: string;
    capacity?: number;
    classTeacherId?: number | null;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx
      .select()
      .from(schoolClasses)
      .where(eq(schoolClasses.id, classId))
      .limit(1);
    if (!existing) return null;

    if (
      (data.name !== undefined && data.name.trim() !== existing.name) ||
      (data.section !== undefined && data.section.trim() !== existing.section) ||
      (data.arm !== undefined && data.arm.trim() !== existing.arm)
    ) {
      throw new PortalHttpError(
        400,
        'Official class names, arms, and sections cannot be altered or duplicated.'
      );
    }

    if (data.capacity !== undefined && data.capacity < 1) {
      throw new PortalHttpError(400, 'Class capacity must be at least 1.');
    }

    const [updated] = await tx
      .update(schoolClasses)
      .set({
        ...(data.capacity !== undefined ? { capacity: data.capacity } : {}),
        ...(data.classTeacherId !== undefined ? { classTeacherId: data.classTeacherId } : {}),
      })
      .where(eq(schoolClasses.id, classId))
      .returning();

    await audit(
      tx,
      actor.id,
      'principal',
      'CLASS_UPDATED',
      'school_class',
      String(classId),
      `Updated class ${formatClassLabel(updated.name, updated.arm)} (capacity ${updated.capacity}).`
    );
    return updated;
  });
}

export async function getClassRosterByPrincipal(actor: PortalDbUser, classId: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [cls] = await tx
      .select()
      .from(schoolClasses)
      .where(eq(schoolClasses.id, classId))
      .limit(1);
    if (!cls) throw new PortalHttpError(404, 'Class not found.');

    const roster = await tx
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
      .where(eq(students.classId, classId))
      .orderBy(asc(students.lastName), asc(students.firstName));

    const classSubjectRows = await tx
      .select({
        id: classSubjects.id,
        subjectId: subjects.id,
        subjectName: subjects.name,
        subjectCode: subjects.code,
      })
      .from(classSubjects)
      .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
      .where(eq(classSubjects.classId, classId))
      .orderBy(asc(subjects.name));

    return {
      schoolClass: cls,
      enrolledCount: roster.filter((r) => r.enrollmentStatus === 'active').length,
      students: roster,
      subjects: classSubjectRows,
    };
  });
}

export async function uploadStudentPhotoByPrincipal(
  actor: PortalDbUser,
  studentId: number,
  filePayload: { name?: unknown; mimeType?: unknown; data?: unknown }
) {
  let validated: { name: string; mimeType: string; data: string } | null = null;
  try {
    validated = validateUploadedFile(filePayload, {
      imagesOnly: true,
      maxBytes: 1.5 * 1024 * 1024,
    });
  } catch (err) {
    throw new PortalHttpError(400, err instanceof Error ? err.message : 'Invalid profile image.');
  }
  if (!validated) {
    throw new PortalHttpError(400, 'Please choose a JPEG, PNG, or WebP image.');
  }

  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx
      .select()
      .from(students)
      .where(eq(students.id, studentId))
      .limit(1);
    if (!existing) throw new PortalHttpError(404, 'Student not found.');

    const dataUri = `data:${validated!.mimeType};base64,${validated!.data}`;
    const [updated] = await tx
      .update(students)
      .set({
        profilePictureData: validated!.data,
        profilePictureMimeType: validated!.mimeType,
        profilePictureUrl: dataUri,
        updatedAt: new Date(),
      })
      .where(eq(students.id, studentId))
      .returning({
        id: students.id,
        studentCode: students.studentCode,
        profilePictureUrl: students.profilePictureUrl,
      });

    await audit(
      tx,
      actor.id,
      'principal',
      'STUDENT_PHOTO_UPDATED',
      'student',
      existing.studentCode,
      `Updated profile photo for ${existing.firstName} ${existing.lastName} (${existing.studentCode}).`
    );

    return updated;
  });
}

export async function updateSubjectByPrincipal(
  actor: PortalDbUser,
  subjectId: number,
  data: { name?: string; code?: string; section?: string; isActive?: boolean }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx.select().from(subjects).where(eq(subjects.id, subjectId)).limit(1);
    if (!existing) return null;

    const allSubjects = await tx.select().from(subjects);
    let nextName = existing.name;
    let nextCode = existing.code;

    if (data.name !== undefined) {
      const cleaned = data.name.trim().replace(/\s+/g, ' ');
      if (!cleaned) throw new PortalHttpError(400, 'Subject name cannot be empty.');
      const dupName = allSubjects.find(
        (s) => s.id !== subjectId && normalizeSubjectNameKey(s.name) === normalizeSubjectNameKey(cleaned)
      );
      if (dupName) {
        throw new PortalHttpError(409, `Another subject named "${dupName.name}" already exists.`);
      }
      nextName = cleaned;
    }

    if (data.code !== undefined) {
      const cleanedCode = data.code.trim().toUpperCase();
      if (!cleanedCode) throw new PortalHttpError(400, 'Subject code cannot be empty.');
      const dupCode = allSubjects.find(
        (s) => s.id !== subjectId && s.code.toUpperCase() === cleanedCode
      );
      if (dupCode) {
        throw new PortalHttpError(409, `Subject code "${cleanedCode}" is already used by ${dupCode.name}.`);
      }
      nextCode = cleanedCode;
    }

    // Preserve the subject name as it appeared on any previously published results before renaming
    if (nextName !== existing.name) {
      await tx
        .update(assessmentResults)
        .set({ subjectNameSnapshot: existing.name })
        .where(
          and(
            eq(assessmentResults.subjectId, subjectId),
            isNull(assessmentResults.subjectNameSnapshot),
            or(
              eq(assessmentResults.isApproved, true),
              inArray(assessmentResults.status, ['published', 'approved'])
            )
          )
        );
    }

    const [updated] = await tx
      .update(subjects)
      .set({
        name: nextName,
        code: nextCode,
        ...(data.section !== undefined ? { section: data.section } : {}),
        ...(typeof data.isActive === 'boolean' ? { isActive: data.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(subjects.id, subjectId))
      .returning();

    const action =
      typeof data.isActive === 'boolean' && data.isActive !== existing.isActive
        ? data.isActive
          ? 'SUBJECT_REACTIVATED'
          : 'SUBJECT_DEACTIVATED'
        : 'SUBJECT_UPDATED';

    await audit(
      tx,
      actor.id,
      'principal',
      action,
      'subject',
      updated.code,
      `${action === 'SUBJECT_DEACTIVATED' ? 'Deactivated' : action === 'SUBJECT_REACTIVATED' ? 'Reactivated' : 'Updated'} subject ${updated.name} (${updated.code}). Historical results preserved.`
    );
    return updated;
  });
}

export async function deleteSubjectByPrincipal(actor: PortalDbUser, subjectId: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx.select().from(subjects).where(eq(subjects.id, subjectId)).limit(1);
    if (!existing) return null;

    const [resCount, asgCount, ttCount, taCount] = await Promise.all([
      tx
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(assessmentResults)
        .where(eq(assessmentResults.subjectId, subjectId)),
      tx
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(assignments)
        .where(eq(assignments.subjectId, subjectId)),
      tx
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(timetableEntries)
        .where(eq(timetableEntries.subjectId, subjectId)),
      tx
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(teacherAssignments)
        .where(eq(teacherAssignments.subjectId, subjectId)),
    ]);

    const totalDeps =
      (resCount[0]?.cnt ?? 0) +
      (asgCount[0]?.cnt ?? 0) +
      (ttCount[0]?.cnt ?? 0) +
      (taCount[0]?.cnt ?? 0);

    if (totalDeps > 0) {
      throw new PortalHttpError(
        409,
        `Cannot remove "${existing.name}" because ${totalDeps} academic record(s) or teacher assignment(s) reference it. Deactivate it instead to preserve historical records.`
      );
    }

    await tx.delete(classSubjects).where(eq(classSubjects.subjectId, subjectId));
    const [deleted] = await tx.delete(subjects).where(eq(subjects.id, subjectId)).returning();

    await audit(
      tx,
      actor.id,
      'principal',
      'SUBJECT_DELETED',
      'subject',
      existing.code,
      `Safely removed unused subject ${existing.name} (${existing.code}).`
    );
    return deleted ?? null;
  });
}

export async function listClassSubjectsByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    return tx
      .select({
        id: classSubjects.id,
        classId: classSubjects.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectId: classSubjects.subjectId,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        isActive: classSubjects.isActive,
        subjectIsActive: subjects.isActive,
        availableFromSessionId: classSubjects.availableFromSessionId,
      })
      .from(classSubjects)
      .innerJoin(schoolClasses, eq(classSubjects.classId, schoolClasses.id))
      .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
      .orderBy(asc(schoolClasses.name), asc(subjects.name));
  });
}

export async function assignSubjectToClassByPrincipal(
  actor: PortalDbUser,
  classId: number,
  subjectId: number,
  availableFromSessionId?: number | null
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [cls] = await tx
      .select({ id: schoolClasses.id, name: schoolClasses.name, arm: schoolClasses.arm })
      .from(schoolClasses)
      .where(eq(schoolClasses.id, classId))
      .limit(1);
    if (!cls) throw new PortalHttpError(404, 'Class not found.');

    const [subj] = await tx.select().from(subjects).where(eq(subjects.id, subjectId)).limit(1);
    if (!subj) throw new PortalHttpError(404, 'Subject not found.');
    if (!subj.isActive) {
      throw new PortalHttpError(
        400,
        `"${subj.name}" is currently deactivated. Reactivate it before adding it to a class.`
      );
    }

    if (availableFromSessionId) {
      const [sess] = await tx
        .select({ id: academicSessions.id })
        .from(academicSessions)
        .where(eq(academicSessions.id, availableFromSessionId))
        .limit(1);
      if (!sess) throw new PortalHttpError(404, 'Selected academic session not found.');
    }

    const classLinks = await tx
      .select({
        id: classSubjects.id,
        subjectId: classSubjects.subjectId,
        subjectName: subjects.name,
        isActive: classSubjects.isActive,
      })
      .from(classSubjects)
      .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
      .where(eq(classSubjects.classId, classId));

    const exactMatch = classLinks.find((l) => l.subjectId === subjectId);
    if (exactMatch) {
      throw new PortalHttpError(
        409,
        `"${subj.name}" is already configured for ${formatClassLabel(cls.name, cls.arm)}.`
      );
    }

    const nameMatch = classLinks.find(
      (l) => normalizeSubjectNameKey(l.subjectName) === normalizeSubjectNameKey(subj.name)
    );
    if (nameMatch) {
      throw new PortalHttpError(
        409,
        `Duplicate prevented: "${nameMatch.subjectName}" is already assigned to ${formatClassLabel(cls.name, cls.arm)}.`
      );
    }

    const [created] = await tx
      .insert(classSubjects)
      .values({
        classId,
        subjectId,
        isActive: true,
        availableFromSessionId: availableFromSessionId ?? null,
      })
      .returning();

    await audit(
      tx,
      actor.id,
      'principal',
      'CLASS_SUBJECT_ASSIGNED',
      'class_subject',
      String(created.id),
      `Added ${subj.name} (${subj.code}) to ${formatClassLabel(cls.name, cls.arm)}.`
    );
    return created;
  });
}

export async function updateClassSubjectByPrincipal(
  actor: PortalDbUser,
  id: number,
  data: { isActive?: boolean; availableFromSessionId?: number | null }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx
      .select({
        cs: classSubjects,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectName: subjects.name,
      })
      .from(classSubjects)
      .innerJoin(schoolClasses, eq(classSubjects.classId, schoolClasses.id))
      .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
      .where(eq(classSubjects.id, id))
      .limit(1);
    if (!existing) return null;

    if (data.availableFromSessionId !== undefined && data.availableFromSessionId !== null) {
      const [sess] = await tx
        .select({ id: academicSessions.id })
        .from(academicSessions)
        .where(eq(academicSessions.id, data.availableFromSessionId))
        .limit(1);
      if (!sess) throw new PortalHttpError(404, 'Selected academic session not found.');
    }

    const [updated] = await tx
      .update(classSubjects)
      .set({
        ...(typeof data.isActive === 'boolean' ? { isActive: data.isActive } : {}),
        ...(data.availableFromSessionId !== undefined
          ? { availableFromSessionId: data.availableFromSessionId }
          : {}),
      })
      .where(eq(classSubjects.id, id))
      .returning();

    await audit(
      tx,
      actor.id,
      'principal',
      'CLASS_SUBJECT_UPDATED',
      'class_subject',
      String(id),
      `Updated ${existing.subjectName} in ${formatClassLabel(existing.className, existing.arm)} (active=${updated.isActive}, fromSessionId=${updated.availableFromSessionId ?? 'all'}).`
    );
    return updated;
  });
}

export async function removeSubjectFromClassByPrincipal(actor: PortalDbUser, id: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx
      .select({
        cs: classSubjects,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectName: subjects.name,
      })
      .from(classSubjects)
      .innerJoin(schoolClasses, eq(classSubjects.classId, schoolClasses.id))
      .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
      .where(eq(classSubjects.id, id))
      .limit(1);
    if (!existing) return null;

    const { classId, subjectId } = existing.cs;
    const [resCount, asgCount, ttCount, taCount] = await Promise.all([
      tx
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(assessmentResults)
        .where(and(eq(assessmentResults.classId, classId), eq(assessmentResults.subjectId, subjectId))),
      tx
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(assignments)
        .where(and(eq(assignments.classId, classId), eq(assignments.subjectId, subjectId))),
      tx
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(timetableEntries)
        .where(and(eq(timetableEntries.classId, classId), eq(timetableEntries.subjectId, subjectId))),
      tx
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(teacherAssignments)
        .where(and(eq(teacherAssignments.classId, classId), eq(teacherAssignments.subjectId, subjectId))),
    ]);

    const deps =
      (resCount[0]?.cnt ?? 0) +
      (asgCount[0]?.cnt ?? 0) +
      (ttCount[0]?.cnt ?? 0) +
      (taCount[0]?.cnt ?? 0);

    if (deps > 0) {
      throw new PortalHttpError(
        409,
        `Cannot remove "${existing.subjectName}" from ${formatClassLabel(existing.className, existing.arm)} because academic records or teacher assignments exist. Deactivate it for this class instead.`
      );
    }

    const [deleted] = await tx
      .delete(classSubjects)
      .where(eq(classSubjects.id, id))
      .returning();

    if (deleted) {
      await audit(
        tx,
        actor.id,
        'principal',
        'CLASS_SUBJECT_REMOVED',
        'class_subject',
        String(id),
        `Removed ${existing.subjectName} from ${formatClassLabel(existing.className, existing.arm)}.`
      );
    }
    return deleted ?? null;
  });
}

export async function updateSessionByPrincipal(
  actor: PortalDbUser,
  sessionId: number,
  data: { name?: string; startsAt?: string | null; endsAt?: string | null; isCurrent?: boolean }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx
      .select()
      .from(academicSessions)
      .where(eq(academicSessions.id, sessionId))
      .limit(1);
    if (!existing) return null;

    if (data.isCurrent === true) {
      await tx.update(academicSessions).set({ isCurrent: false });
    }

    const [updated] = await tx
      .update(academicSessions)
      .set({
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.startsAt !== undefined ? { startsAt: data.startsAt } : {}),
        ...(data.endsAt !== undefined ? { endsAt: data.endsAt } : {}),
        ...(data.isCurrent !== undefined ? { isCurrent: data.isCurrent } : {}),
      })
      .where(eq(academicSessions.id, sessionId))
      .returning();

    await audit(
      tx,
      actor.id,
      'principal',
      'SESSION_UPDATED',
      'academic_session',
      String(sessionId),
      `Updated academic session ${updated.name}.`
    );
    return updated;
  });
}

export async function createTermByPrincipal(
  actor: PortalDbUser,
  data: { sessionId: number; name: string; startsAt?: string; endsAt?: string }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [sessionRow] = await tx
      .select()
      .from(academicSessions)
      .where(eq(academicSessions.id, data.sessionId))
      .limit(1);
    if (!sessionRow) throw new PortalHttpError(404, 'Academic session not found.');

    const [created] = await tx
      .insert(academicTerms)
      .values({
        sessionId: data.sessionId,
        name: data.name,
        startsAt: data.startsAt || null,
        endsAt: data.endsAt || null,
        isCurrent: false,
        isClosed: false,
      })
      .returning();

    await audit(
      tx,
      actor.id,
      'principal',
      'TERM_CREATED',
      'academic_term',
      String(created.id),
      `Created term ${created.name} under ${sessionRow.name}.`
    );
    return created;
  });
}

export async function updateTermDatesByPrincipal(
  actor: PortalDbUser,
  termId: number,
  data: { name?: string; startsAt?: string | null; endsAt?: string | null }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [updated] = await tx
      .update(academicTerms)
      .set({
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.startsAt !== undefined ? { startsAt: data.startsAt } : {}),
        ...(data.endsAt !== undefined ? { endsAt: data.endsAt } : {}),
      })
      .where(eq(academicTerms.id, termId))
      .returning();
    return updated ?? null;
  });
}

export async function closeTermByPrincipal(actor: PortalDbUser, termId: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx
      .select()
      .from(academicTerms)
      .where(eq(academicTerms.id, termId))
      .limit(1);
    if (!existing) return null;

    const [updated] = await tx
      .update(academicTerms)
      .set({ isClosed: true, isCurrent: false })
      .where(eq(academicTerms.id, termId))
      .returning();

    await audit(
      tx,
      actor.id,
      'principal',
      'TERM_CLOSED',
      'academic_term',
      String(termId),
      `Closed completed term ${updated.name} (historical records locked).`
    );
    return updated;
  });
}

export async function getHistoricalRecordsByPrincipal(
  actor: PortalDbUser,
  filters: { sessionId?: number; termId?: number; classId?: number }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const allTerms = await tx
      .select({
        id: academicTerms.id,
        sessionId: academicTerms.sessionId,
        sessionName: academicSessions.name,
        name: academicTerms.name,
        isCurrent: academicTerms.isCurrent,
        isClosed: academicTerms.isClosed,
      })
      .from(academicTerms)
      .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
      .orderBy(desc(academicSessions.id), asc(academicTerms.id));

    let targetTermIds = allTerms.map((t) => t.id);
    if (filters.termId) {
      targetTermIds = [filters.termId];
    } else if (filters.sessionId) {
      targetTermIds = allTerms.filter((t) => t.sessionId === filters.sessionId).map((t) => t.id);
    }

    if (targetTermIds.length === 0) {
      return { results: [], attendanceSummary: [] };
    }

    const resultRows = await tx
      .select({
        id: assessmentResults.id,
        studentCode: students.studentCode,
        studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
        classId: assessmentResults.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectName: subjects.name,
        termId: assessmentResults.termId,
        termName: academicTerms.name,
        sessionName: academicSessions.name,
        totalScore: assessmentResults.totalScore,
        grade: assessmentResults.grade,
        remark: assessmentResults.remark,
        status: assessmentResults.status,
        componentScoresJson: assessmentResults.componentScoresJson,
      })
      .from(assessmentResults)
      .innerJoin(students, eq(assessmentResults.studentId, students.id))
      .innerJoin(schoolClasses, eq(assessmentResults.classId, schoolClasses.id))
      .innerJoin(subjects, eq(assessmentResults.subjectId, subjects.id))
      .innerJoin(academicTerms, eq(assessmentResults.termId, academicTerms.id))
      .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
      .where(
        and(
          inArray(assessmentResults.termId, targetTermIds),
          filters.classId ? eq(assessmentResults.classId, filters.classId) : sql`true`
        )
      )
      .orderBy(asc(schoolClasses.name), asc(students.lastName), asc(subjects.name));

    const attRows = await tx
      .select({
        classId: studentAttendance.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        status: studentAttendance.status,
      })
      .from(studentAttendance)
      .innerJoin(schoolClasses, eq(studentAttendance.classId, schoolClasses.id))
      .where(
        and(
          inArray(studentAttendance.termId, targetTermIds),
          filters.classId ? eq(studentAttendance.classId, filters.classId) : sql`true`
        )
      );

    const summaryMap = new Map<
      number,
      { classId: number; className: string; arm: string; present: number; late: number; absent: number }
    >();
    for (const row of attRows) {
      const curr = summaryMap.get(row.classId) ?? {
        classId: row.classId,
        className: row.className,
        arm: row.arm,
        present: 0,
        late: 0,
        absent: 0,
      };
      if (row.status === 'present') curr.present += 1;
      else if (row.status === 'late') curr.late += 1;
      else curr.absent += 1;
      summaryMap.set(row.classId, curr);
    }

    return {
      results: resultRows,
      attendanceSummary: Array.from(summaryMap.values()),
    };
  });
}

// ============================================================================
// STUDENT PROMOTION (One-time controlled transition with overrides & audit)
// ============================================================================

export async function previewPromotionByPrincipal(
  actor: PortalDbUser,
  fromSessionId: number,
  toSessionId: number
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    if (fromSessionId === toSessionId) {
      throw new PortalHttpError(400, 'Source and destination academic sessions must be different.');
    }

    const [fromSession] = await tx
      .select()
      .from(academicSessions)
      .where(eq(academicSessions.id, fromSessionId))
      .limit(1);
    const [toSession] = await tx
      .select()
      .from(academicSessions)
      .where(eq(academicSessions.id, toSessionId))
      .limit(1);

    if (!fromSession || !toSession) {
      throw new PortalHttpError(404, 'Selected academic session was not found.');
    }

    const [existingRun] = await tx
      .select()
      .from(promotionRuns)
      .where(
        and(
          eq(promotionRuns.fromSessionId, fromSessionId),
          eq(promotionRuns.toSessionId, toSessionId)
        )
      )
      .limit(1);

    const rawClasses = await tx
      .select()
      .from(schoolClasses)
      .orderBy(asc(schoolClasses.section), asc(schoolClasses.name), asc(schoolClasses.arm));
    const allClasses = [...rawClasses].sort(
      (a, b) => getOfficialClassOrder(a.name) - getOfficialClassOrder(b.name)
    );

    if (existingRun) {
      const historyRows = await tx
        .select({
          id: studentPromotions.id,
          studentId: studentPromotions.studentId,
          studentCode: students.studentCode,
          studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
          fromClassId: studentPromotions.fromClassId,
          toClassId: studentPromotions.toClassId,
          action: studentPromotions.action,
          isOverridden: studentPromotions.isOverridden,
          notes: studentPromotions.notes,
        })
        .from(studentPromotions)
        .innerJoin(students, eq(studentPromotions.studentId, students.id))
        .where(eq(studentPromotions.promotionRunId, existingRun.id))
        .orderBy(asc(students.lastName));

      return {
        alreadyExecuted: true,
        run: existingRun,
        fromSession,
        toSession,
        classes: allClasses,
        records: historyRows,
        candidates: [],
      };
    }

    const sessionTerms = await tx
      .select({ id: academicTerms.id })
      .from(academicTerms)
      .where(eq(academicTerms.sessionId, fromSessionId));
    const termIds = sessionTerms.map((t) => t.id);

    const approvedSessionResults =
      termIds.length > 0
        ? await tx
            .select({
              studentId: assessmentResults.studentId,
              totalScore: assessmentResults.totalScore,
            })
            .from(assessmentResults)
            .where(
              and(
                inArray(assessmentResults.termId, termIds),
                eq(assessmentResults.isApproved, true),
                inArray(assessmentResults.status, ['published', 'approved'])
              )
            )
        : [];

    const scoreAgg = new Map<number, { sum: number; count: number }>();
    for (const r of approvedSessionResults) {
      const cur = scoreAgg.get(r.studentId) ?? { sum: 0, count: 0 };
      cur.sum += r.totalScore;
      cur.count += 1;
      scoreAgg.set(r.studentId, cur);
    }

    const activeStudents = await tx
      .select({
        id: students.id,
        studentCode: students.studentCode,
        firstName: students.firstName,
        lastName: students.lastName,
        classId: students.classId,
      })
      .from(students)
      .where(eq(students.enrollmentStatus, 'active'))
      .orderBy(asc(students.lastName), asc(students.firstName));

    const classMap = new Map(allClasses.map((c) => [c.id, c]));

    const candidates = activeStudents.map((st) => {
      const currentClass = st.classId ? classMap.get(st.classId) ?? null : null;
      const recommendation = currentClass
        ? getRecommendedNextClass(currentClass.name, currentClass.arm, allClasses)
        : { nextClassId: null, action: 'promoted' as const, label: 'No current class assigned' };
      const agg = scoreAgg.get(st.id);
      const averageScore = agg && agg.count > 0 ? Math.round((agg.sum / agg.count) * 10) / 10 : null;

      return {
        studentId: st.id,
        studentCode: st.studentCode,
        fullName: `${st.firstName} ${st.lastName}`.trim(),
        fromClassId: st.classId,
        fromClassLabel: currentClass ? formatClassLabel(currentClass.name, currentClass.arm) : 'Unassigned',
        recommendedAction: recommendation.action,
        recommendedToClassId: recommendation.nextClassId,
        recommendedLabel: recommendation.label,
        averageScore,
      };
    });

    return {
      alreadyExecuted: false,
      run: null,
      fromSession,
      toSession,
      classes: allClasses,
      candidates,
      records: [],
    };
  });
}

export async function executePromotionByPrincipal(
  actor: PortalDbUser,
  data: {
    fromSessionId: number;
    toSessionId: number;
    notes?: string;
    decisions: Array<{
      studentId: number;
      action: 'promoted' | 'repeated' | 'demoted' | 'graduated';
      toClassId: number | null;
      notes?: string;
    }>;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    if (data.fromSessionId === data.toSessionId) {
      throw new PortalHttpError(400, 'Source and target academic sessions must be different.');
    }

    const [fromSession] = await tx
      .select()
      .from(academicSessions)
      .where(eq(academicSessions.id, data.fromSessionId))
      .limit(1);
    const [toSession] = await tx
      .select()
      .from(academicSessions)
      .where(eq(academicSessions.id, data.toSessionId))
      .limit(1);
    if (!fromSession || !toSession) {
      throw new PortalHttpError(404, 'Selected academic session not found.');
    }

    const [existingRun] = await tx
      .select()
      .from(promotionRuns)
      .where(
        and(
          eq(promotionRuns.fromSessionId, data.fromSessionId),
          eq(promotionRuns.toSessionId, data.toSessionId)
        )
      )
      .limit(1);
    if (existingRun) {
      throw new PortalHttpError(
        409,
        `Promotion for ${fromSession.name} -> ${toSession.name} has already been executed on ${existingRun.createdAt.toISOString().slice(0, 10)}.`
      );
    }

    if (!Array.isArray(data.decisions) || data.decisions.length === 0) {
      throw new PortalHttpError(400, 'No student promotion decisions provided.');
    }

    const allClasses = await tx.select().from(schoolClasses);
    const classMap = new Map(allClasses.map((c) => [c.id, c]));

    const activeStudents = await tx
      .select()
      .from(students)
      .where(eq(students.enrollmentStatus, 'active'));
    const studentMap = new Map(activeStudents.map((s) => [s.id, s]));

    const [run] = await tx
      .insert(promotionRuns)
      .values({
        fromSessionId: data.fromSessionId,
        toSessionId: data.toSessionId,
        executedByUserId: actor.id,
        status: 'completed',
        totalProcessed: data.decisions.length,
        notes: data.notes || null,
      })
      .returning();

    const processedRecords = [];
    for (const decision of data.decisions) {
      const studentRow = studentMap.get(decision.studentId);
      if (!studentRow) continue;

      const currentClass = studentRow.classId ? classMap.get(studentRow.classId) ?? null : null;
      const defaultRec = currentClass
        ? getRecommendedNextClass(currentClass.name, currentClass.arm, allClasses)
        : { nextClassId: null, action: 'promoted' as const };

      let resolvedToClassId: number | null = decision.toClassId;
      if (decision.action === 'repeated') {
        resolvedToClassId = studentRow.classId;
      } else if (decision.action === 'graduated') {
        resolvedToClassId = null;
      } else if (!resolvedToClassId || !classMap.has(resolvedToClassId)) {
        throw new PortalHttpError(
          400,
          `Target class is required for ${studentRow.firstName} ${studentRow.lastName} (${decision.action}).`
        );
      }

      const isOverridden =
        decision.action !== defaultRec.action || resolvedToClassId !== defaultRec.nextClassId;

      const [promoRow] = await tx
        .insert(studentPromotions)
        .values({
          promotionRunId: run.id,
          studentId: studentRow.id,
          fromClassId: studentRow.classId,
          toClassId: resolvedToClassId,
          action: decision.action,
          isOverridden,
          notes: decision.notes || null,
        })
        .returning();
      processedRecords.push(promoRow);

      // Update current class (and mark graduated if graduated) WITHOUT modifying historical results/attendance
      if (decision.action === 'graduated') {
        await tx
          .update(students)
          .set({
            classId: null,
            enrollmentStatus: 'graduated',
            updatedAt: new Date(),
          })
          .where(eq(students.id, studentRow.id));
      } else {
        await tx
          .update(students)
          .set({
            classId: resolvedToClassId,
            updatedAt: new Date(),
          })
          .where(eq(students.id, studentRow.id));
      }
    }

    await audit(
      tx,
      actor.id,
      'principal',
      'PROMOTION_EXECUTED',
      'promotion_run',
      String(run.id),
      `Executed session transition ${fromSession.name} -> ${toSession.name} for ${processedRecords.length} student(s).`
    );

    return {
      run,
      processedCount: processedRecords.length,
      records: processedRecords,
    };
  });
}

export async function listPromotionHistoryByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const runs = await tx
      .select()
      .from(promotionRuns)
      .orderBy(desc(promotionRuns.createdAt));
    const sessions = await tx.select().from(academicSessions);
    const sessionMap = new Map(sessions.map((s) => [s.id, s.name]));

    return runs.map((r) => ({
      ...r,
      fromSessionName: sessionMap.get(r.fromSessionId) ?? '',
      toSessionName: sessionMap.get(r.toSessionId) ?? '',
    }));
  });
}

// ============================================================================
// GRADING SCALE & ASSESSMENT STRUCTURE
// ============================================================================

export async function getGradingAndAssessmentConfig(actor: PortalDbUser) {
  return withRlsContext(actor.id, actor.role, async (tx) => {
    const scales = await tx
      .select()
      .from(gradingScales)
      .orderBy(asc(gradingScales.displayOrder), desc(gradingScales.minScore));
    const components = await tx
      .select()
      .from(assessmentComponents)
      .where(eq(assessmentComponents.isActive, true))
      .orderBy(asc(assessmentComponents.displayOrder), asc(assessmentComponents.id));
    return { gradingScales: scales, assessmentComponents: components };
  });
}

export async function saveGradingScaleByPrincipal(
  actor: PortalDbUser,
  bands: GradingBandInput[]
) {
  const errorMsg = validateGradingBands(bands);
  if (errorMsg) {
    throw new PortalHttpError(400, errorMsg);
  }

  return withRlsContext(actor.id, 'principal', async (tx) => {
    await tx.delete(gradingScales);
    const sortedDesc = [...bands]
      .map((b) => ({
        grade: b.grade.trim().toUpperCase(),
        minScore: Number(b.minScore),
        maxScore: Number(b.maxScore),
        remark: b.remark.trim(),
      }))
      .sort((a, b) => b.minScore - a.minScore);

    const inserted = [];
    for (let i = 0; i < sortedDesc.length; i += 1) {
      const b = sortedDesc[i];
      const [row] = await tx
        .insert(gradingScales)
        .values({
          grade: b.grade,
          minScore: b.minScore,
          maxScore: b.maxScore,
          remark: b.remark,
          displayOrder: i + 1,
          updatedAt: new Date(),
        })
        .returning();
      inserted.push(row);
    }

    await audit(
      tx,
      actor.id,
      'principal',
      'GRADING_SCALE_UPDATED',
      'grading_scales',
      'global',
      `Updated grading boundaries (${inserted.map((x) => `${x.grade}:${x.minScore}-${x.maxScore}`).join(', ')}). Historical approved results keep their original snapshot.`
    );

    return inserted;
  });
}

export async function saveAssessmentStructureByPrincipal(
  actor: PortalDbUser,
  components: AssessmentComponentInput[]
) {
  const errorMsg = validateAssessmentComponents(components);
  if (errorMsg) {
    throw new PortalHttpError(400, errorMsg);
  }

  return withRlsContext(actor.id, 'principal', async (tx) => {
    await tx.delete(assessmentComponents);
    const inserted = [];
    for (let i = 0; i < components.length; i += 1) {
      const comp = components[i];
      const [row] = await tx
        .insert(assessmentComponents)
        .values({
          name: comp.name.trim(),
          maxScore: Number(comp.maxScore),
          displayOrder: i + 1,
          isActive: true,
          updatedAt: new Date(),
        })
        .returning();
      inserted.push(row);
    }

    await audit(
      tx,
      actor.id,
      'principal',
      'ASSESSMENT_STRUCTURE_UPDATED',
      'assessment_components',
      'global',
      `Updated assessment components: ${inserted.map((c) => `${c.name}=${c.maxScore}`).join(', ')} (Total=100).`
    );
    return inserted;
  });
}

// ============================================================================
// DIRECT RESULT PUBLISHING & AUDIT HISTORY (Teacher Direct Publish + Principal Oversight)
// ============================================================================

export async function saveDynamicResultByTeacher(
  actor: PortalDbUser,
  data: {
    studentId: number;
    classId: number;
    subjectId: number;
    termId: number;
    componentScores?: Record<string, number>;
    caScore?: number;
    examScore?: number;
    teacherRemark?: string;
    publishNow?: boolean;
  }
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select()
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) throw new PortalHttpError(403, 'Teacher profile not found.');

    const activeAssignments = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.teacherId, teacherRow.id),
          eq(teacherAssignments.classId, data.classId),
          eq(teacherAssignments.subjectId, data.subjectId),
          eq(teacherAssignments.isActive, true)
        )
      );
    if (activeAssignments.length === 0) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this class and subject.');
    }

    const [termRow] = await tx
      .select()
      .from(academicTerms)
      .where(eq(academicTerms.id, data.termId))
      .limit(1);
    if (!termRow) throw new PortalHttpError(404, 'Academic term not found.');
    if (termRow.isClosed) {
      throw new PortalHttpError(400, 'This term is closed. Historical scores cannot be modified.');
    }

    const [studentRow] = await tx
      .select({
        id: students.id,
        userId: students.userId,
        classId: students.classId,
        firstName: students.firstName,
        lastName: students.lastName,
        studentCode: students.studentCode,
      })
      .from(students)
      .where(eq(students.id, data.studentId))
      .limit(1);
    if (!studentRow || studentRow.classId !== data.classId) {
      throw new PortalHttpError(403, 'Forbidden: Student is not enrolled in this class.');
    }

    const [clsRow] = await tx
      .select({ name: schoolClasses.name, arm: schoolClasses.arm })
      .from(schoolClasses)
      .where(eq(schoolClasses.id, data.classId))
      .limit(1);
    const [subjRow] = await tx
      .select({ name: subjects.name, isActive: subjects.isActive })
      .from(subjects)
      .where(eq(subjects.id, data.subjectId))
      .limit(1);
    if (!subjRow) throw new PortalHttpError(404, 'Subject not found.');

    const [classSubjLink] = await tx
      .select()
      .from(classSubjects)
      .where(
        and(eq(classSubjects.classId, data.classId), eq(classSubjects.subjectId, data.subjectId))
      )
      .limit(1);

    const [existingResult] = await tx
      .select()
      .from(assessmentResults)
      .where(
        and(
          eq(assessmentResults.studentId, data.studentId),
          eq(assessmentResults.subjectId, data.subjectId),
          eq(assessmentResults.termId, data.termId)
        )
      )
      .limit(1);

    if (!existingResult) {
      if (!subjRow.isActive || (classSubjLink && !classSubjLink.isActive)) {
        throw new PortalHttpError(
          400,
          `Cannot enter new scores because "${subjRow.name}" is deactivated for this class.`
        );
      }
      if (classSubjLink?.availableFromSessionId && termRow.sessionId < classSubjLink.availableFromSessionId) {
        const [fromSess] = await tx
          .select({ name: academicSessions.name })
          .from(academicSessions)
          .where(eq(academicSessions.id, classSubjLink.availableFromSessionId))
          .limit(1);
        throw new PortalHttpError(
          400,
          `"${subjRow.name}" is configured to start from session ${fromSess?.name ?? 'later'} and is not yet open for this session.`
        );
      }
    }

    const wasPublished = Boolean(
      existingResult &&
        (existingResult.status === 'published' || existingResult.status === 'approved')
    );

    if (wasPublished && data.publishNow === false) {
      throw new PortalHttpError(
        400,
        'Published results cannot be reverted to draft. Update and save the corrected score directly.'
      );
    }

    const activeComponents = await tx
      .select()
      .from(assessmentComponents)
      .where(eq(assessmentComponents.isActive, true))
      .orderBy(asc(assessmentComponents.displayOrder));

    const componentSum = activeComponents.reduce((s, c) => s + c.maxScore, 0);
    if (activeComponents.length === 0 || componentSum !== 100) {
      throw new PortalHttpError(
        400,
        'Assessment structure must be configured to total 100 before entering scores.'
      );
    }

    const scales = await tx
      .select()
      .from(gradingScales)
      .orderBy(desc(gradingScales.minScore));

    const resolvedScores: Record<string, number> = {};
    let totalScore = 0;

    if (data.componentScores && typeof data.componentScores === 'object') {
      for (const comp of activeComponents) {
        const raw = Number(data.componentScores[comp.name] ?? 0);
        if (!Number.isFinite(raw) || raw < 0 || raw > comp.maxScore) {
          throw new PortalHttpError(
            400,
            `Score for ${comp.name} must be between 0 and ${comp.maxScore}.`
          );
        }
        const rounded = Math.round(raw);
        resolvedScores[comp.name] = rounded;
        totalScore += rounded;
      }
    } else {
      const caVal = Math.max(0, Math.round(data.caScore ?? 0));
      const examVal = Math.max(0, Math.round(data.examScore ?? 0));
      const nonExamComps = activeComponents.filter(
        (c) => !c.name.toLowerCase().includes('exam')
      );
      const examComp = activeComponents.find((c) => c.name.toLowerCase().includes('exam'));
      if (nonExamComps.length > 0 && examComp) {
        const firstNonExam = nonExamComps[0];
        resolvedScores[firstNonExam.name] = Math.min(firstNonExam.maxScore, caVal);
        let remainingCa = Math.max(0, caVal - firstNonExam.maxScore);
        for (let i = 1; i < nonExamComps.length; i += 1) {
          const take = Math.min(nonExamComps[i].maxScore, remainingCa);
          resolvedScores[nonExamComps[i].name] = take;
          remainingCa -= take;
        }
        resolvedScores[examComp.name] = Math.min(examComp.maxScore, examVal);
        totalScore = Object.values(resolvedScores).reduce((a, b) => a + b, 0);
      } else {
        totalScore = Math.min(100, caVal + examVal);
      }
    }

    let caAggregate = 0;
    let examAggregate = 0;
    for (const [k, v] of Object.entries(resolvedScores)) {
      if (k.toLowerCase().includes('exam')) examAggregate += v;
      else caAggregate += v;
    }

    const { grade, remark } = computeGradeFromScales(totalScore, scales);
    const shouldPublish = wasPublished || data.publishNow === true;
    const nextStatus = shouldPublish ? 'published' : 'draft';
    const now = new Date();
    const snapshotJson = shouldPublish
      ? JSON.stringify(
          scales.map((s) => ({
            grade: s.grade,
            minScore: s.minScore,
            maxScore: s.maxScore,
            remark: s.remark,
          }))
        )
      : null;

    const resolvedSubjectSnapshot = shouldPublish
      ? existingResult?.subjectNameSnapshot ?? subjRow.name
      : existingResult?.subjectNameSnapshot ?? null;

    const [saved] = await tx
      .insert(assessmentResults)
      .values({
        studentId: data.studentId,
        classId: data.classId,
        subjectId: data.subjectId,
        termId: data.termId,
        teacherId: teacherRow.id,
        caScore: caAggregate,
        examScore: examAggregate,
        componentScoresJson: JSON.stringify(resolvedScores),
        gradingSnapshotJson: snapshotJson,
        subjectNameSnapshot: resolvedSubjectSnapshot,
        totalScore,
        grade,
        remark,
        teacherRemark: data.teacherRemark?.trim() || null,
        status: nextStatus,
        isApproved: shouldPublish,
        submittedAt: shouldPublish ? now : null,
        approvedAt: shouldPublish ? now : null,
        rejectionReason: null,
      })
      .onConflictDoUpdate({
        target: [
          assessmentResults.studentId,
          assessmentResults.subjectId,
          assessmentResults.termId,
        ],
        set: {
          classId: data.classId,
          teacherId: teacherRow.id,
          caScore: caAggregate,
          examScore: examAggregate,
          componentScoresJson: JSON.stringify(resolvedScores),
          gradingSnapshotJson: snapshotJson ?? existingResult?.gradingSnapshotJson ?? null,
          subjectNameSnapshot: resolvedSubjectSnapshot ?? existingResult?.subjectNameSnapshot ?? null,
          totalScore,
          grade,
          remark,
          teacherRemark:
            data.teacherRemark !== undefined
              ? data.teacherRemark.trim() || null
              : existingResult?.teacherRemark || null,
          status: nextStatus,
          isApproved: shouldPublish,
          submittedAt: existingResult?.submittedAt ?? (shouldPublish ? now : null),
          approvedAt: shouldPublish ? existingResult?.approvedAt ?? now : null,
          rejectionReason: null,
          updatedAt: now,
        },
      })
      .returning();

    const studentFullName = `${studentRow.firstName} ${studentRow.lastName}`.trim();
    const classLabel = formatClassLabel(clsRow?.name, clsRow?.arm);
    const subjectLabel = subjRow?.name ?? `Subject #${data.subjectId}`;
    const breakdown = Object.entries(resolvedScores)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ');
    const priorSummary = existingResult
      ? `Previous: ${existingResult.totalScore} (${existingResult.grade}, ${existingResult.status === 'approved' ? 'published' : existingResult.status}) -> `
      : '';
    const auditAction = wasPublished
      ? 'RESULT_UPDATED_AFTER_PUBLISH'
      : shouldPublish
        ? 'RESULT_PUBLISHED'
        : 'RESULT_DRAFT_SAVED';

    await audit(
      tx,
      actor.id,
      'teacher',
      auditAction,
      'assessment_result',
      `${data.classId}:${data.subjectId}:${data.termId}:${studentRow.id}`,
      `${studentFullName} (${studentRow.studentCode}) · ${classLabel} · ${subjectLabel} (${termRow.name}): ${priorSummary}New: ${totalScore} (${grade}, ${nextStatus})${breakdown ? ` [${breakdown}]` : ''}.`
    );

    if (shouldPublish) {
      await tx.insert(notifications).values({
        recipientUserId: studentRow.userId,
        recipientRole: 'students',
        classId: data.classId,
        title: wasPublished
          ? `Result Updated: ${subjectLabel}`
          : `Result Published: ${subjectLabel}`,
        message: `${subjectLabel} (${termRow.name}) score ${wasPublished ? 'updated to' : 'published:'} ${totalScore}/100 (Grade ${grade} — ${remark}).`,
        createdByUserId: actor.id,
      });
    }

    return saved;
  });
}

export async function publishResultsByTeacher(
  actor: PortalDbUser,
  classId: number,
  subjectId: number,
  termId: number,
  studentIds?: number[]
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select()
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) throw new PortalHttpError(403, 'Teacher profile not found.');

    const assigned = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.teacherId, teacherRow.id),
          eq(teacherAssignments.classId, classId),
          eq(teacherAssignments.subjectId, subjectId),
          eq(teacherAssignments.isActive, true)
        )
      );
    if (assigned.length === 0) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this class and subject.');
    }

    const [termRow] = await tx
      .select()
      .from(academicTerms)
      .where(eq(academicTerms.id, termId))
      .limit(1);
    if (!termRow) throw new PortalHttpError(404, 'Term not found.');
    if (termRow.isClosed) {
      throw new PortalHttpError(400, 'Cannot publish scores for a closed term.');
    }

    const [cls] = await tx.select().from(schoolClasses).where(eq(schoolClasses.id, classId)).limit(1);
    const [subj] = await tx.select().from(subjects).where(eq(subjects.id, subjectId)).limit(1);
    if (!subj || !subj.isActive) {
      throw new PortalHttpError(400, 'Deactivated subjects cannot publish new results.');
    }

    const [classSubjLink] = await tx
      .select()
      .from(classSubjects)
      .where(and(eq(classSubjects.classId, classId), eq(classSubjects.subjectId, subjectId)))
      .limit(1);
    if (classSubjLink && !classSubjLink.isActive) {
      throw new PortalHttpError(400, 'This subject is deactivated for the selected class.');
    }
    if (classSubjLink?.availableFromSessionId && termRow.sessionId < classSubjLink.availableFromSessionId) {
      throw new PortalHttpError(
        400,
        `"${subj.name}" is configured for a future academic session and cannot be published for this session.`
      );
    }

    const scales = await tx
      .select()
      .from(gradingScales)
      .orderBy(desc(gradingScales.minScore));
    const snapshotJson = JSON.stringify(
      scales.map((s) => ({
        grade: s.grade,
        minScore: s.minScore,
        maxScore: s.maxScore,
        remark: s.remark,
      }))
    );

    const cleanStudentIds = Array.isArray(studentIds)
      ? Array.from(new Set(studentIds.filter((id) => Number.isInteger(id) && id > 0)))
      : [];

    const now = new Date();
    const updated = await tx
      .update(assessmentResults)
      .set({
        status: 'published',
        isApproved: true,
        submittedAt: sql`COALESCE(${assessmentResults.submittedAt}, NOW())`,
        approvedAt: now,
        gradingSnapshotJson: snapshotJson,
        subjectNameSnapshot: sql`COALESCE(${assessmentResults.subjectNameSnapshot}, ${subj.name})`,
        rejectionReason: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(assessmentResults.classId, classId),
          eq(assessmentResults.subjectId, subjectId),
          eq(assessmentResults.termId, termId),
          inArray(assessmentResults.status, ['draft', 'rejected']),
          ...(cleanStudentIds.length > 0
            ? [inArray(assessmentResults.studentId, cleanStudentIds)]
            : [])
        )
      )
      .returning();

    if (updated.length === 0) {
      throw new PortalHttpError(
        400,
        'No draft scores found for this class and subject to publish.'
      );
    }
    const studentRows = await tx
      .select({
        id: students.id,
        userId: students.userId,
        studentCode: students.studentCode,
        firstName: students.firstName,
        lastName: students.lastName,
      })
      .from(students)
      .where(inArray(students.id, updated.map((u) => u.studentId)));
    const studentById = new Map(studentRows.map((s) => [s.id, s]));

    const classLabel = formatClassLabel(cls?.name, cls?.arm);
    const subjectLabel = subj?.name ?? `Subject #${subjectId}`;

    for (const r of updated) {
      const st = studentById.get(r.studentId);
      if (st) {
        await tx.insert(notifications).values({
          recipientUserId: st.userId,
          recipientRole: 'students',
          classId,
          title: `Result Published: ${subjectLabel}`,
          message: `Your ${subjectLabel} (${termRow.name}) result is now available: ${r.totalScore}/100 (Grade ${r.grade} — ${r.remark ?? ''}).`,
          createdByUserId: actor.id,
        });
      }

      const stName = st ? `${st.firstName} ${st.lastName} (${st.studentCode})` : `Student #${r.studentId}`;
      await audit(
        tx,
        actor.id,
        'teacher',
        'RESULT_PUBLISHED',
        'assessment_result',
        `${classId}:${subjectId}:${termId}:${r.studentId}`,
        `Published ${stName} · ${classLabel} · ${subjectLabel} (${termRow.name}): Total ${r.totalScore} (${r.grade}).`
      );
    }

    await audit(
      tx,
      actor.id,
      'teacher',
      'RESULTS_BATCH_PUBLISHED',
      'assessment_result',
      `${classId}:${subjectId}:${termId}`,
      `Published ${updated.length} result record(s) for ${classLabel} · ${subjectLabel} (${termRow.name}).`
    );

    return { publishedCount: updated.length, results: updated };
  });
}

export async function listResultAuditHistoryByPrincipal(
  actor: PortalDbUser,
  filters?: { classId?: number; subjectId?: number; termId?: number }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const rows = await tx
      .select({
        id: auditLogs.id,
        actorUserId: auditLogs.actorUserId,
        actorRole: auditLogs.actorRole,
        actorName: users.displayName,
        actorPortalId: users.portalId,
        action: auditLogs.action,
        targetId: auditLogs.targetId,
        details: auditLogs.details,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorUserId, users.id))
      .where(eq(auditLogs.targetType, 'assessment_result'))
      .orderBy(desc(auditLogs.createdAt))
      .limit(120);

    return rows.filter((row) => {
      if (!filters?.classId && !filters?.subjectId && !filters?.termId) return true;
      const parts = (row.targetId ?? '').split(':').map((p) => Number(p));
      if (filters.classId && parts[0] !== filters.classId) return false;
      if (filters.subjectId && parts[1] !== filters.subjectId) return false;
      if (filters.termId && parts[2] !== filters.termId) return false;
      return true;
    });
  });
}

export async function listResultAuditHistoryByTeacher(
  actor: PortalDbUser,
  classId: number,
  subjectId: number,
  termId?: number
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select()
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) throw new PortalHttpError(403, 'Teacher profile not found.');

    const assigned = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.teacherId, teacherRow.id),
          eq(teacherAssignments.classId, classId),
          eq(teacherAssignments.subjectId, subjectId),
          eq(teacherAssignments.isActive, true)
        )
      );
    if (assigned.length === 0) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this class and subject.');
    }

    const prefix = termId ? `${classId}:${subjectId}:${termId}` : `${classId}:${subjectId}:`;
    const rows = await tx
      .select({
        id: auditLogs.id,
        actorUserId: auditLogs.actorUserId,
        actorRole: auditLogs.actorRole,
        actorName: users.displayName,
        actorPortalId: users.portalId,
        action: auditLogs.action,
        targetId: auditLogs.targetId,
        details: auditLogs.details,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorUserId, users.id))
      .where(
        and(
          eq(auditLogs.targetType, 'assessment_result'),
          or(
            eq(auditLogs.targetId, `${classId}:${subjectId}`),
            sql`${auditLogs.targetId} LIKE ${prefix + '%'}`
          )
        )
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(80);

    return rows;
  });
}

// ============================================================================
// TEACHER GPS ATTENDANCE (GEOFENCING ONLY — NO QR)
// ============================================================================

export async function getGeofenceSettingsByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [row] = await tx
      .select()
      .from(geofenceSettings)
      .where(eq(geofenceSettings.key, 'primary'))
      .limit(1);
    const resolved = row ?? {
      key: 'primary',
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
    };
  });
}

export async function updateGeofenceSettingsByPrincipal(
  actor: PortalDbUser,
  data: {
    latitude: number;
    longitude: number;
    radiusMeters: number;
    resumptionTime: string;
    closingTime?: string;
  }
) {
  if (
    !Number.isFinite(data.latitude) ||
    data.latitude < -90 ||
    data.latitude > 90 ||
    !Number.isFinite(data.longitude) ||
    data.longitude < -180 ||
    data.longitude > 180
  ) {
    throw new PortalHttpError(400, 'Valid latitude (-90..90) and longitude (-180..180) are required.');
  }
  if (!Number.isInteger(data.radiusMeters) || data.radiusMeters < 20 || data.radiusMeters > 5000) {
    throw new PortalHttpError(400, 'Permitted geofence radius must be between 20m and 5000m.');
  }

  const parsedResumption = parse24HourTime(data.resumptionTime);
  if (!parsedResumption) {
    throw new PortalHttpError(400, 'Resumption time must use valid HH:MM 24-hour representation.');
  }
  const normalizedResumption = `${String(parsedResumption.hour24).padStart(2, '0')}:${String(
    parsedResumption.minute
  ).padStart(2, '0')}`;

  const rawClosing = data.closingTime?.trim() || '15:30';
  const parsedClosing = parse24HourTime(rawClosing);
  if (!parsedClosing) {
    throw new PortalHttpError(400, 'Closing time must use valid HH:MM 24-hour representation.');
  }
  const normalizedClosing = `${String(parsedClosing.hour24).padStart(2, '0')}:${String(
    parsedClosing.minute
  ).padStart(2, '0')}`;

  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [updated] = await tx
      .insert(geofenceSettings)
      .values({
        key: 'primary',
        latitude: data.latitude,
        longitude: data.longitude,
        radiusMeters: data.radiusMeters,
        resumptionTime: normalizedResumption,
        closingTime: normalizedClosing,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: geofenceSettings.key,
        set: {
          latitude: data.latitude,
          longitude: data.longitude,
          radiusMeters: data.radiusMeters,
          resumptionTime: normalizedResumption,
          closingTime: normalizedClosing,
          updatedAt: new Date(),
        },
      })
      .returning();

    const { graceCutoffHHMM } = evaluateAttendanceLateness(
      updated.resumptionTime,
      updated.resumptionTime,
      ATTENDANCE_GRACE_PERIOD_MINUTES
    );

    await audit(
      tx,
      actor.id,
      'principal',
      'GEOFENCE_UPDATED',
      'geofence_settings',
      'primary',
      `Updated campus geofence: (${data.latitude}, ${data.longitude}), radius ${data.radiusMeters}m, resumption ${formatHHMMTo12h(
        normalizedResumption
      )} (15-min grace until ${formatHHMMTo12h(graceCutoffHHMM)}), closing ${formatHHMMTo12h(
        normalizedClosing
      )}.`
    );

    return {
      ...updated,
      gracePeriodMinutes: ATTENDANCE_GRACE_PERIOD_MINUTES,
      graceCutoffTime: graceCutoffHHMM,
    };
  });
}

export async function gpsCheckInTeacher(
  actor: PortalDbUser,
  payload: {
    latitude: number;
    longitude: number;
    accuracyMeters?: number;
    notes?: string;
  }
) {
  const outcome = await withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select()
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) {
      return { rejected: { statusCode: 403, message: 'Teacher profile not found.' } };
    }

    const serverNow = new Date();
    const today = getLagosDateString(serverNow);
    const timeNow = getLagosTimeHHMM(serverNow);
    const serverTimestamp = serverNow.toISOString();

    const [geo] = await tx
      .select()
      .from(geofenceSettings)
      .where(eq(geofenceSettings.key, 'primary'))
      .limit(1);

    const schoolLat = geo?.latitude ?? 7.1608;
    const schoolLng = geo?.longitude ?? 3.35;
    const permittedRadius = geo?.radiusMeters ?? 250;
    const resumptionTime = geo?.resumptionTime ?? '07:45';
    const closingTime = geo?.closingTime ?? '15:30';
    const maxAccuracyMeters = getMaxAcceptableGpsAccuracyMeters(permittedRadius);

    if (
      !Number.isFinite(payload.latitude) ||
      !Number.isFinite(payload.longitude) ||
      payload.latitude < -90 ||
      payload.latitude > 90 ||
      payload.longitude < -180 ||
      payload.longitude > 180
    ) {
      await tx.insert(teacherAttendanceAttempts).values({
        teacherId: teacherRow.id,
        date: today,
        attemptType: 'check_in',
        reportedLatitude: Number.isFinite(payload.latitude) ? payload.latitude : null,
        reportedLongitude: Number.isFinite(payload.longitude) ? payload.longitude : null,
        accuracyMeters: payload.accuracyMeters ?? null,
        distanceMeters: null,
        outcome: 'rejected_invalid_gps',
        reason: 'Missing or invalid GPS coordinates from browser.',
      });
      return {
        rejected: {
          statusCode: 400,
          message: 'Location permission and valid GPS coordinates are required to check in.',
          code: 'INVALID_GPS',
        },
      };
    }

    if (
      payload.accuracyMeters !== undefined &&
      (!Number.isFinite(payload.accuracyMeters) ||
        payload.accuracyMeters < 0 ||
        payload.accuracyMeters > maxAccuracyMeters)
    ) {
      const distancePreview = haversineDistanceMeters(
        payload.latitude,
        payload.longitude,
        schoolLat,
        schoolLng
      );
      const reason = `GPS reading accuracy (±${payload.accuracyMeters}m) exceeds maximum allowed ±${maxAccuracyMeters}m for campus verification. Move outdoors or retry.`;
      await tx.insert(teacherAttendanceAttempts).values({
        teacherId: teacherRow.id,
        date: today,
        attemptType: 'check_in',
        reportedLatitude: payload.latitude,
        reportedLongitude: payload.longitude,
        accuracyMeters: Number.isFinite(payload.accuracyMeters)
          ? Math.round(payload.accuracyMeters)
          : null,
        distanceMeters: distancePreview,
        outcome: 'rejected_inaccurate_gps',
        reason,
      });
      return {
        rejected: {
          statusCode: 422,
          message: reason,
          code: 'INACCURATE_GPS',
          details: {
            distanceMeters: distancePreview,
            accuracyMeters: payload.accuracyMeters,
            maxAccuracyMeters,
            permittedRadiusMeters: permittedRadius,
          },
        },
      };
    }

    const distanceMeters = haversineDistanceMeters(
      payload.latitude,
      payload.longitude,
      schoolLat,
      schoolLng
    );

    const [existingToday] = await tx
      .select()
      .from(teacherAttendance)
      .where(and(eq(teacherAttendance.teacherId, teacherRow.id), eq(teacherAttendance.date, today)))
      .limit(1);

    if (existingToday) {
      const checkInLabel = formatHHMMTo12h(existingToday.checkInTime);
      await tx.insert(teacherAttendanceAttempts).values({
        teacherId: teacherRow.id,
        date: today,
        attemptType: 'check_in',
        reportedLatitude: payload.latitude,
        reportedLongitude: payload.longitude,
        accuracyMeters: payload.accuracyMeters ?? null,
        distanceMeters,
        outcome: 'rejected_duplicate',
        reason: `Already checked in today at ${checkInLabel}.`,
      });
      return {
        rejected: {
          statusCode: 409,
          message: `Duplicate check-in blocked: You already checked in today at ${checkInLabel}.`,
          code: 'DUPLICATE_CHECK_IN',
        },
      };
    }

    if (distanceMeters > permittedRadius) {
      const reason = `Reported location is ${distanceMeters}m from D'Light College campus, exceeding the ${permittedRadius}m permitted radius.`;
      await tx.insert(teacherAttendanceAttempts).values({
        teacherId: teacherRow.id,
        date: today,
        attemptType: 'check_in',
        reportedLatitude: payload.latitude,
        reportedLongitude: payload.longitude,
        accuracyMeters: payload.accuracyMeters ?? null,
        distanceMeters,
        outcome: 'rejected_outside_radius',
        reason,
      });
      return {
        rejected: {
          statusCode: 403,
          message: reason,
          code: 'OUTSIDE_GEOFENCE',
          details: {
            distanceMeters,
            accuracyMeters: payload.accuracyMeters ?? null,
            permittedRadiusMeters: permittedRadius,
          },
        },
      };
    }

    const lateness = evaluateAttendanceLateness(
      timeNow,
      resumptionTime,
      ATTENDANCE_GRACE_PERIOD_MINUTES
    );
    const isLate = lateness.isLate;
    const lateMinutes = lateness.lateMinutes;

    const accuracyNote =
      payload.accuracyMeters !== undefined ? `, ±${payload.accuracyMeters}m accuracy` : '';
    const resumption12h = formatHHMMTo12h(resumptionTime);
    const cutoff12h = formatHHMMTo12h(lateness.graceCutoffHHMM);
    const graceStatusNote = isLate
      ? `Late (${lateMinutes}m after ${resumption12h} resumption; past ${cutoff12h} grace cutoff)`
      : lateness.minutesAfterResumption > 0
        ? `On Time (within 15-min grace window ending ${cutoff12h})`
        : `On Time (resumption ${resumption12h})`;

    await tx.insert(teacherAttendanceAttempts).values({
      teacherId: teacherRow.id,
      date: today,
      attemptType: 'check_in',
      reportedLatitude: payload.latitude,
      reportedLongitude: payload.longitude,
      accuracyMeters: payload.accuracyMeters ?? null,
      distanceMeters,
      outcome: 'accepted',
      reason: `Check-in verified within ${distanceMeters}m of campus${accuracyNote}. ${graceStatusNote}.`,
    });

    const [created] = await tx
      .insert(teacherAttendance)
      .values({
        teacherId: teacherRow.id,
        date: today,
        checkInTime: timeNow,
        checkInAt: serverNow,
        checkInLat: payload.latitude,
        checkInLng: payload.longitude,
        checkInDistanceMeters: distanceMeters,
        isLate,
        lateMinutes,
        locationNote: `GPS verified (${distanceMeters}m from campus${accuracyNote}) · ${graceStatusNote}`,
        status: isLate ? 'late' : 'present',
        notes: payload.notes || null,
      })
      .onConflictDoNothing({ target: [teacherAttendance.teacherId, teacherAttendance.date] })
      .returning();

    if (!created) {
      return {
        rejected: {
          statusCode: 409,
          message: 'Duplicate check-in blocked: Today’s attendance record has already been saved.',
          code: 'DUPLICATE_CHECK_IN',
        },
      };
    }

    return {
      record: {
        ...created,
        gracePeriodMinutes: ATTENDANCE_GRACE_PERIOD_MINUTES,
        graceCutoffTime: lateness.graceCutoffHHMM,
        resumptionTime,
        closingTime,
        minutesAfterResumption: lateness.minutesAfterResumption,
        minutesPastGrace: lateness.minutesPastGrace,
        accuracyMeters: payload.accuracyMeters ?? null,
        serverTimestamp,
      },
    };
  });

  if (outcome.rejected) {
    throw new PortalHttpError(
      outcome.rejected.statusCode,
      outcome.rejected.message,
      outcome.rejected.code,
      outcome.rejected.details
    );
  }
  return outcome.record;
}

export async function gpsCheckOutTeacher(
  actor: PortalDbUser,
  payload: { latitude: number; longitude: number; accuracyMeters?: number }
) {
  const outcome = await withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select()
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) {
      return { rejected: { statusCode: 403, message: 'Teacher profile not found.' } };
    }

    const serverNow = new Date();
    const today = getLagosDateString(serverNow);
    const yesterday = getPreviousLagosDateString(serverNow);
    const timeNow = getLagosTimeHHMM(serverNow);
    const serverTimestamp = serverNow.toISOString();

    const [todayRow] = await tx
      .select()
      .from(teacherAttendance)
      .where(and(eq(teacherAttendance.teacherId, teacherRow.id), eq(teacherAttendance.date, today)))
      .limit(1);

    let targetRow = todayRow;
    if (!targetRow) {
      // Support shifts that cross midnight in Africa/Lagos (open check-in from previous Lagos day within 22h)
      const [yesterdayOpen] = await tx
        .select()
        .from(teacherAttendance)
        .where(
          and(
            eq(teacherAttendance.teacherId, teacherRow.id),
            eq(teacherAttendance.date, yesterday),
            isNull(teacherAttendance.checkOutTime)
          )
        )
        .limit(1);

      if (yesterdayOpen) {
        const startedMs = yesterdayOpen.checkInAt
          ? yesterdayOpen.checkInAt.getTime()
          : yesterdayOpen.createdAt.getTime();
        if (serverNow.getTime() - startedMs <= 22 * 60 * 60 * 1000) {
          targetRow = yesterdayOpen;
        }
      }
    }

    if (!targetRow) {
      return {
        rejected: { statusCode: 400, message: 'Please complete GPS check-in before checking out.' },
      };
    }

    if (targetRow.checkOutTime) {
      const checkOutLabel = formatHHMMTo12h(targetRow.checkOutTime);
      await tx.insert(teacherAttendanceAttempts).values({
        teacherId: teacherRow.id,
        date: today,
        attemptType: 'check_out',
        reportedLatitude: Number.isFinite(payload.latitude) ? payload.latitude : null,
        reportedLongitude: Number.isFinite(payload.longitude) ? payload.longitude : null,
        accuracyMeters: payload.accuracyMeters ?? null,
        distanceMeters: null,
        outcome: 'rejected_duplicate',
        reason: `Already checked out at ${checkOutLabel}.`,
      });
      return {
        rejected: {
          statusCode: 409,
          message: `Duplicate check-out blocked: You already checked out at ${checkOutLabel}.`,
          code: 'DUPLICATE_CHECK_OUT',
        },
      };
    }

    const [geo] = await tx
      .select()
      .from(geofenceSettings)
      .where(eq(geofenceSettings.key, 'primary'))
      .limit(1);
    const schoolLat = geo?.latitude ?? 7.1608;
    const schoolLng = geo?.longitude ?? 3.35;
    const permittedRadius = geo?.radiusMeters ?? 250;
    const maxAccuracyMeters = getMaxAcceptableGpsAccuracyMeters(permittedRadius);

    if (
      !Number.isFinite(payload.latitude) ||
      !Number.isFinite(payload.longitude) ||
      payload.latitude < -90 ||
      payload.latitude > 90 ||
      payload.longitude < -180 ||
      payload.longitude > 180
    ) {
      await tx.insert(teacherAttendanceAttempts).values({
        teacherId: teacherRow.id,
        date: today,
        attemptType: 'check_out',
        reportedLatitude: Number.isFinite(payload.latitude) ? payload.latitude : null,
        reportedLongitude: Number.isFinite(payload.longitude) ? payload.longitude : null,
        accuracyMeters: payload.accuracyMeters ?? null,
        distanceMeters: null,
        outcome: 'rejected_invalid_gps',
        reason: 'Missing or invalid GPS coordinates during check-out.',
      });
      return {
        rejected: {
          statusCode: 400,
          message: 'Valid GPS coordinates are required to check out.',
          code: 'INVALID_GPS',
        },
      };
    }

    if (
      payload.accuracyMeters !== undefined &&
      (!Number.isFinite(payload.accuracyMeters) ||
        payload.accuracyMeters < 0 ||
        payload.accuracyMeters > maxAccuracyMeters)
    ) {
      const distancePreview = haversineDistanceMeters(
        payload.latitude,
        payload.longitude,
        schoolLat,
        schoolLng
      );
      const reason = `GPS reading accuracy (±${payload.accuracyMeters}m) exceeds maximum allowed ±${maxAccuracyMeters}m for check-out. Move outdoors or retry.`;
      await tx.insert(teacherAttendanceAttempts).values({
        teacherId: teacherRow.id,
        date: today,
        attemptType: 'check_out',
        reportedLatitude: payload.latitude,
        reportedLongitude: payload.longitude,
        accuracyMeters: Number.isFinite(payload.accuracyMeters)
          ? Math.round(payload.accuracyMeters)
          : null,
        distanceMeters: distancePreview,
        outcome: 'rejected_inaccurate_gps',
        reason,
      });
      return {
        rejected: {
          statusCode: 422,
          message: reason,
          code: 'INACCURATE_GPS',
          details: {
            distanceMeters: distancePreview,
            accuracyMeters: payload.accuracyMeters,
            maxAccuracyMeters,
            permittedRadiusMeters: permittedRadius,
          },
        },
      };
    }

    const distanceMeters = haversineDistanceMeters(
      payload.latitude,
      payload.longitude,
      schoolLat,
      schoolLng
    );

    if (distanceMeters > permittedRadius) {
      const reason = `Check-out rejected: Location is ${distanceMeters}m from campus (permitted radius ${permittedRadius}m).`;
      await tx.insert(teacherAttendanceAttempts).values({
        teacherId: teacherRow.id,
        date: today,
        attemptType: 'check_out',
        reportedLatitude: payload.latitude,
        reportedLongitude: payload.longitude,
        accuracyMeters: payload.accuracyMeters ?? null,
        distanceMeters,
        outcome: 'rejected_outside_radius',
        reason,
      });
      return {
        rejected: {
          statusCode: 403,
          message: reason,
          code: 'OUTSIDE_GEOFENCE',
          details: {
            distanceMeters,
            accuracyMeters: payload.accuracyMeters ?? null,
            permittedRadiusMeters: permittedRadius,
          },
        },
      };
    }

    const accuracyNote =
      payload.accuracyMeters !== undefined ? `, ±${payload.accuracyMeters}m accuracy` : '';
    const crossedMidnight = targetRow.date !== today;

    await tx.insert(teacherAttendanceAttempts).values({
      teacherId: teacherRow.id,
      date: today,
      attemptType: 'check_out',
      reportedLatitude: payload.latitude,
      reportedLongitude: payload.longitude,
      accuracyMeters: payload.accuracyMeters ?? null,
      distanceMeters,
      outcome: 'accepted',
      reason: `Check-out verified within ${distanceMeters}m of campus${accuracyNote}${
        crossedMidnight ? ` (completed shift from ${targetRow.date})` : ''
      }.`,
    });

    const [updated] = await tx
      .update(teacherAttendance)
      .set({
        checkOutTime: timeNow,
        checkOutAt: serverNow,
        checkOutLat: payload.latitude,
        checkOutLng: payload.longitude,
        checkOutDistanceMeters: distanceMeters,
      })
      .where(and(eq(teacherAttendance.id, targetRow.id), isNull(teacherAttendance.checkOutTime)))
      .returning();

    if (!updated) {
      return {
        rejected: {
          statusCode: 409,
          message: 'Duplicate check-out blocked: Check-out was already recorded.',
          code: 'DUPLICATE_CHECK_OUT',
        },
      };
    }

    const durInfo = formatAttendanceDurationLabel(
      updated.checkInAt,
      updated.checkOutAt,
      updated.checkInTime,
      updated.checkOutTime
    );

    return {
      record: {
        ...updated,
        crossedMidnight: durInfo.crossedMidnight,
        durationLabel: durInfo.durationLabel,
        accuracyMeters: payload.accuracyMeters ?? null,
        serverTimestamp,
      },
    };
  });

  if (outcome.rejected) {
    throw new PortalHttpError(
      outcome.rejected.statusCode,
      outcome.rejected.message,
      outcome.rejected.code,
      outcome.rejected.details
    );
  }
  return outcome.record;
}

export async function previewTeacherGpsDiagnostics(
  actor: PortalDbUser,
  payload: { latitude: number; longitude: number; accuracyMeters?: number }
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const [geo] = await tx
      .select()
      .from(geofenceSettings)
      .where(eq(geofenceSettings.key, 'primary'))
      .limit(1);

    const schoolLat = geo?.latitude ?? 7.1608;
    const schoolLng = geo?.longitude ?? 3.35;
    const permittedRadius = geo?.radiusMeters ?? 250;
    const maxAccuracyMeters = getMaxAcceptableGpsAccuracyMeters(permittedRadius);

    if (
      !Number.isFinite(payload.latitude) ||
      !Number.isFinite(payload.longitude) ||
      payload.latitude < -90 ||
      payload.latitude > 90 ||
      payload.longitude < -180 ||
      payload.longitude > 180
    ) {
      throw new PortalHttpError(400, 'Invalid GPS coordinates received.');
    }

    const distanceMeters = haversineDistanceMeters(
      payload.latitude,
      payload.longitude,
      schoolLat,
      schoolLng
    );
    const accuracyMeters =
      payload.accuracyMeters !== undefined && Number.isFinite(payload.accuracyMeters)
        ? Math.round(payload.accuracyMeters)
        : null;
    const accuracyOk = accuracyMeters === null || accuracyMeters <= maxAccuracyMeters;
    const withinRadius = distanceMeters <= permittedRadius;

    return {
      distanceMeters,
      permittedRadiusMeters: permittedRadius,
      accuracyMeters,
      maxAcceptableAccuracyMeters: maxAccuracyMeters,
      accuracyOk,
      withinRadius,
      serverTimestamp: new Date().toISOString(),
    };
  });
}

export async function recordTeacherClientGpsFailure(
  actor: PortalDbUser,
  payload: {
    attemptType: 'check_in' | 'check_out';
    outcome:
      | 'client_permission_denied'
      | 'client_timeout'
      | 'client_unavailable'
      | 'client_inaccurate_gps'
      | 'client_network_error';
    reason: string;
    latitude?: number | null;
    longitude?: number | null;
    accuracyMeters?: number | null;
  }
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select({ id: teachers.id })
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) {
      throw new PortalHttpError(403, 'Teacher profile not found.');
    }

    const [geo] = await tx
      .select()
      .from(geofenceSettings)
      .where(eq(geofenceSettings.key, 'primary'))
      .limit(1);

    let distanceMeters: number | null = null;
    if (
      geo &&
      typeof payload.latitude === 'number' &&
      Number.isFinite(payload.latitude) &&
      typeof payload.longitude === 'number' &&
      Number.isFinite(payload.longitude)
    ) {
      distanceMeters = haversineDistanceMeters(
        payload.latitude,
        payload.longitude,
        geo.latitude,
        geo.longitude
      );
    }

    const serverNow = new Date();
    const today = getLagosDateString(serverNow);
    const cleanReason = String(payload.reason || 'Location verification failed.').trim().slice(0, 350);

    const [inserted] = await tx
      .insert(teacherAttendanceAttempts)
      .values({
        teacherId: teacherRow.id,
        date: today,
        attemptType: payload.attemptType === 'check_out' ? 'check_out' : 'check_in',
        reportedLatitude:
          typeof payload.latitude === 'number' && Number.isFinite(payload.latitude)
            ? payload.latitude
            : null,
        reportedLongitude:
          typeof payload.longitude === 'number' && Number.isFinite(payload.longitude)
            ? payload.longitude
            : null,
        accuracyMeters:
          typeof payload.accuracyMeters === 'number' && Number.isFinite(payload.accuracyMeters)
            ? Math.round(payload.accuracyMeters)
            : null,
        distanceMeters,
        outcome: payload.outcome,
        reason: cleanReason,
      })
      .returning();

    return inserted;
  });
}

export async function getTeacherAttendanceReportByPrincipal(
  actor: PortalDbUser,
  monthPrefix?: string
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const targetMonth =
      monthPrefix && /^\d{4}-\d{2}$/.test(monthPrefix) ? monthPrefix : getLagosMonthString();

    const [geo] = await tx
      .select()
      .from(geofenceSettings)
      .where(eq(geofenceSettings.key, 'primary'))
      .limit(1);

    const allTeachers = await tx
      .select({
        id: teachers.id,
        teacherCode: teachers.teacherCode,
        firstName: teachers.firstName,
        lastName: teachers.lastName,
        employmentStatus: teachers.employmentStatus,
      })
      .from(teachers)
      .orderBy(asc(teachers.lastName));

    const rawLogs = await tx
      .select({
        id: teacherAttendance.id,
        teacherId: teacherAttendance.teacherId,
        teacherCode: teachers.teacherCode,
        teacherName: sql<string>`${teachers.firstName} || ' ' || ${teachers.lastName}`,
        date: teacherAttendance.date,
        checkInTime: teacherAttendance.checkInTime,
        checkOutTime: teacherAttendance.checkOutTime,
        checkInAt: teacherAttendance.checkInAt,
        checkOutAt: teacherAttendance.checkOutAt,
        checkInDistanceMeters: teacherAttendance.checkInDistanceMeters,
        checkOutDistanceMeters: teacherAttendance.checkOutDistanceMeters,
        isLate: teacherAttendance.isLate,
        lateMinutes: teacherAttendance.lateMinutes,
        status: teacherAttendance.status,
        locationNote: teacherAttendance.locationNote,
      })
      .from(teacherAttendance)
      .innerJoin(teachers, eq(teacherAttendance.teacherId, teachers.id))
      .where(sql`${teacherAttendance.date} LIKE ${targetMonth + '%'}`)
      .orderBy(desc(teacherAttendance.date), asc(teachers.lastName));

    const logs = rawLogs.map((l) => {
      const dur = formatAttendanceDurationLabel(
        l.checkInAt,
        l.checkOutAt,
        l.checkInTime,
        l.checkOutTime
      );
      return {
        ...l,
        checkInAtIso: l.checkInAt ? l.checkInAt.toISOString() : null,
        checkOutAtIso: l.checkOutAt ? l.checkOutAt.toISOString() : null,
        crossedMidnight: dur.crossedMidnight,
        durationLabel: dur.durationLabel,
      };
    });

    const attempts = await tx
      .select({
        id: teacherAttendanceAttempts.id,
        teacherId: teacherAttendanceAttempts.teacherId,
        teacherCode: teachers.teacherCode,
        teacherName: sql<string>`${teachers.firstName} || ' ' || ${teachers.lastName}`,
        date: teacherAttendanceAttempts.date,
        attemptType: teacherAttendanceAttempts.attemptType,
        distanceMeters: teacherAttendanceAttempts.distanceMeters,
        accuracyMeters: teacherAttendanceAttempts.accuracyMeters,
        outcome: teacherAttendanceAttempts.outcome,
        reason: teacherAttendanceAttempts.reason,
        createdAt: teacherAttendanceAttempts.createdAt,
      })
      .from(teacherAttendanceAttempts)
      .innerJoin(teachers, eq(teacherAttendanceAttempts.teacherId, teachers.id))
      .orderBy(desc(teacherAttendanceAttempts.createdAt))
      .limit(80);

    const monthlySummary = allTeachers.map((t) => {
      const myLogs = logs.filter((l) => l.teacherId === t.id);
      return {
        teacherId: t.id,
        teacherCode: t.teacherCode,
        teacherName: `${t.firstName} ${t.lastName}`.trim(),
        daysPresent: myLogs.length,
        onTimeDays: myLogs.filter((l) => !l.isLate).length,
        lateDays: myLogs.filter((l) => l.isLate).length,
        totalLateMinutes: myLogs.reduce((sum, l) => sum + (l.lateMinutes || 0), 0),
        checkedOutDays: myLogs.filter((l) => Boolean(l.checkOutTime)).length,
      };
    });

    return {
      month: targetMonth,
      timezone: 'Africa/Lagos',
      geofence: geo ?? null,
      dailyLogs: logs,
      monthlySummary,
      attempts,
    };
  });
}

// ============================================================================
// ASSIGNMENTS, ATTACHMENTS & SUBMISSION RELEASE WORKFLOW
// ============================================================================

export async function createAssignmentWithAttachmentByTeacher(
  actor: PortalDbUser,
  data: {
    classId: number;
    subjectId: number;
    title: string;
    instructions: string;
    dueDate: string;
    maxScore: number;
    attachment?: { name?: unknown; mimeType?: unknown; data?: unknown } | null;
  }
) {
  let validFile: { name: string; mimeType: string; data: string } | null = null;
  try {
    validFile = validateUploadedFile(data.attachment);
  } catch (err) {
    throw new PortalHttpError(400, err instanceof Error ? err.message : 'Invalid attachment.');
  }

  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select()
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) throw new PortalHttpError(403, 'Teacher profile not found.');

    const assigned = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.teacherId, teacherRow.id),
          eq(teacherAssignments.classId, data.classId),
          eq(teacherAssignments.subjectId, data.subjectId),
          eq(teacherAssignments.isActive, true)
        )
      );
    if (assigned.length === 0) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to this class and subject.');
    }

    const [created] = await tx
      .insert(assignments)
      .values({
        title: data.title,
        instructions: data.instructions,
        classId: data.classId,
        subjectId: data.subjectId,
        teacherId: teacherRow.id,
        dueDate: data.dueDate,
        maxScore: data.maxScore,
        attachmentName: validFile?.name ?? null,
        attachmentMimeType: validFile?.mimeType ?? null,
        attachmentData: validFile?.data ?? null,
        status: 'published',
      })
      .returning();

    // Auto-notify students in this class
    const [subj] = await tx.select().from(subjects).where(eq(subjects.id, data.subjectId)).limit(1);
    const classStudents = await tx
      .select({ userId: students.userId })
      .from(students)
      .where(and(eq(students.classId, data.classId), eq(students.enrollmentStatus, 'active')));
    for (const st of classStudents) {
      await tx.insert(notifications).values({
        recipientUserId: st.userId,
        recipientRole: 'students',
        classId: data.classId,
        title: `New Assignment: ${data.title}`,
        message: `${subj?.name ?? 'Subject'} task assigned by ${teacherRow.firstName} ${teacherRow.lastName}. Due date: ${data.dueDate}.`,
        createdByUserId: actor.id,
      });
    }

    return {
      ...created,
      attachmentData: undefined,
      hasAttachment: Boolean(created.attachmentName),
    };
  });
}

export async function updateAssignmentByTeacher(
  actor: PortalDbUser,
  assignmentId: number,
  data: {
    title?: string;
    instructions?: string;
    dueDate?: string;
    maxScore?: number;
    removeAttachment?: boolean;
    attachment?: { name?: unknown; mimeType?: unknown; data?: unknown } | null;
  }
) {
  let validFile: { name: string; mimeType: string; data: string } | null = null;
  try {
    validFile = validateUploadedFile(data.attachment);
  } catch (err) {
    throw new PortalHttpError(400, err instanceof Error ? err.message : 'Invalid attachment.');
  }

  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select()
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) throw new PortalHttpError(403, 'Teacher profile not found.');

    const [existing] = await tx
      .select()
      .from(assignments)
      .where(eq(assignments.id, assignmentId))
      .limit(1);
    if (!existing) throw new PortalHttpError(404, 'Assignment not found.');

    const assigned = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.teacherId, teacherRow.id),
          eq(teacherAssignments.classId, existing.classId),
          eq(teacherAssignments.subjectId, existing.subjectId),
          eq(teacherAssignments.isActive, true)
        )
      );
    if (assigned.length === 0) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to edit this assignment.');
    }

    const [updated] = await tx
      .update(assignments)
      .set({
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.instructions !== undefined ? { instructions: data.instructions } : {}),
        ...(data.dueDate !== undefined ? { dueDate: data.dueDate } : {}),
        ...(data.maxScore !== undefined ? { maxScore: data.maxScore } : {}),
        ...(data.removeAttachment
          ? { attachmentName: null, attachmentMimeType: null, attachmentData: null }
          : {}),
        ...(validFile
          ? {
              attachmentName: validFile.name,
              attachmentMimeType: validFile.mimeType,
              attachmentData: validFile.data,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(assignments.id, assignmentId))
      .returning();

    return {
      ...updated,
      attachmentData: undefined,
      hasAttachment: Boolean(updated.attachmentName),
    };
  });
}

export async function deleteAssignmentByTeacher(actor: PortalDbUser, assignmentId: number) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select()
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) throw new PortalHttpError(403, 'Teacher profile not found.');

    const [existing] = await tx
      .select()
      .from(assignments)
      .where(eq(assignments.id, assignmentId))
      .limit(1);
    if (!existing) throw new PortalHttpError(404, 'Assignment not found.');

    const assigned = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.teacherId, teacherRow.id),
          eq(teacherAssignments.classId, existing.classId),
          eq(teacherAssignments.subjectId, existing.subjectId),
          eq(teacherAssignments.isActive, true)
        )
      );
    if (assigned.length === 0) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to delete this assignment.');
    }

    const [deleted] = await tx
      .delete(assignments)
      .where(eq(assignments.id, assignmentId))
      .returning({ id: assignments.id });
    return deleted ?? null;
  });
}

export async function submitAssignmentWithFileByStudent(
  actor: PortalDbUser,
  assignmentId: number,
  payload: {
    submissionText: string;
    isDraft?: boolean;
    attachment?: { name?: unknown; mimeType?: unknown; data?: unknown } | null;
  }
) {
  let validFile: { name: string; mimeType: string; data: string } | null = null;
  try {
    validFile = validateUploadedFile(payload.attachment);
  } catch (err) {
    throw new PortalHttpError(400, err instanceof Error ? err.message : 'Invalid submission file.');
  }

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

    const [existingSub] = await tx
      .select()
      .from(assignmentSubmissions)
      .where(
        and(
          eq(assignmentSubmissions.assignmentId, assignmentId),
          eq(assignmentSubmissions.studentId, studentRow.id)
        )
      )
      .limit(1);

    if (existingSub && existingSub.status === 'graded' && existingSub.gradeReleased) {
      throw new PortalHttpError(400, 'This assignment has already been graded and released.');
    }

    const isDraft = Boolean(payload.isDraft);
    const todayStr = new Date().toISOString().slice(0, 10);
    const isLate = !isDraft && assignmentRow.dueDate < todayStr;
    const status = isDraft ? 'draft' : isLate ? 'late_submission' : 'submitted';

    const textValue = payload.submissionText.trim();
    if (!textValue && !validFile && !existingSub?.attachmentName) {
      throw new PortalHttpError(
        400,
        'Please write an answer or attach a PDF, Word, or image file.'
      );
    }

    const [saved] = await tx
      .insert(assignmentSubmissions)
      .values({
        assignmentId,
        studentId: studentRow.id,
        submissionText: textValue || '(See attached file)',
        attachmentName: validFile?.name ?? null,
        attachmentMimeType: validFile?.mimeType ?? null,
        attachmentData: validFile?.data ?? null,
        isDraft,
        gradeReleased: false,
        status,
      })
      .onConflictDoUpdate({
        target: [assignmentSubmissions.assignmentId, assignmentSubmissions.studentId],
        set: {
          submissionText: textValue || existingSub?.submissionText || '(See attached file)',
          ...(validFile
            ? {
                attachmentName: validFile.name,
                attachmentMimeType: validFile.mimeType,
                attachmentData: validFile.data,
              }
            : {}),
          isDraft,
          status,
          submittedAt: new Date(),
        },
      })
      .returning();

    return {
      ...saved,
      attachmentData: undefined,
      hasAttachment: Boolean(saved.attachmentName),
      score: saved.gradeReleased ? saved.score : null,
      feedback: saved.gradeReleased ? saved.feedback : null,
    };
  });
}

export async function gradeSubmissionWithReleaseByTeacher(
  actor: PortalDbUser,
  submissionId: number,
  score: number,
  feedback: string,
  gradeReleased = false
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select()
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) throw new PortalHttpError(403, 'Teacher profile not found.');

    const [subRow] = await tx
      .select({
        submission: assignmentSubmissions,
        assignment: assignments,
      })
      .from(assignmentSubmissions)
      .innerJoin(assignments, eq(assignmentSubmissions.assignmentId, assignments.id))
      .where(eq(assignmentSubmissions.id, submissionId))
      .limit(1);

    if (!subRow) throw new PortalHttpError(404, 'Submission not found.');

    const assigned = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.teacherId, teacherRow.id),
          eq(teacherAssignments.classId, subRow.assignment.classId),
          eq(teacherAssignments.subjectId, subRow.assignment.subjectId),
          eq(teacherAssignments.isActive, true)
        )
      );
    if (assigned.length === 0) {
      throw new PortalHttpError(403, 'Forbidden: You are not assigned to grade this subject.');
    }

    if (subRow.submission.isDraft) {
      throw new PortalHttpError(400, 'Student submission is still saved as a draft.');
    }

    const boundedScore = Math.max(0, Math.min(subRow.assignment.maxScore, Math.round(score)));
    const [updated] = await tx
      .update(assignmentSubmissions)
      .set({
        score: boundedScore,
        feedback: feedback || null,
        gradeReleased,
        status: 'graded',
        gradedAt: new Date(),
      })
      .where(eq(assignmentSubmissions.id, submissionId))
      .returning();

    if (gradeReleased) {
      const [studentRow] = await tx
        .select({ userId: students.userId })
        .from(students)
        .where(eq(students.id, subRow.submission.studentId))
        .limit(1);
      if (studentRow) {
        await tx.insert(notifications).values({
          recipientUserId: studentRow.userId,
          recipientRole: 'students',
          classId: subRow.assignment.classId,
          title: `Assignment Graded: ${subRow.assignment.title}`,
          message: `Your submission was graded (${boundedScore}/${subRow.assignment.maxScore}).`,
          createdByUserId: actor.id,
        });
      }
    }

    return {
      ...updated,
      attachmentData: undefined,
      hasAttachment: Boolean(updated.attachmentName),
    };
  });
}

export async function toggleSubmissionGradeReleaseByTeacher(
  actor: PortalDbUser,
  submissionId: number,
  release: boolean
) {
  return withRlsContext(actor.id, 'teacher', async (tx) => {
    const [teacherRow] = await tx
      .select()
      .from(teachers)
      .where(eq(teachers.userId, actor.id))
      .limit(1);
    if (!teacherRow) throw new PortalHttpError(403, 'Teacher profile not found.');

    const [subRow] = await tx
      .select({
        submission: assignmentSubmissions,
        assignment: assignments,
      })
      .from(assignmentSubmissions)
      .innerJoin(assignments, eq(assignmentSubmissions.assignmentId, assignments.id))
      .where(eq(assignmentSubmissions.id, submissionId))
      .limit(1);
    if (!subRow) throw new PortalHttpError(404, 'Submission not found.');

    const assigned = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.teacherId, teacherRow.id),
          eq(teacherAssignments.classId, subRow.assignment.classId),
          eq(teacherAssignments.subjectId, subRow.assignment.subjectId),
          eq(teacherAssignments.isActive, true)
        )
      );
    if (assigned.length === 0) {
      throw new PortalHttpError(403, 'Forbidden: Not assigned to this assignment.');
    }
    if (release && subRow.submission.score === null) {
      throw new PortalHttpError(400, 'Please enter a score before releasing the grade.');
    }

    const [updated] = await tx
      .update(assignmentSubmissions)
      .set({ gradeReleased: release })
      .where(eq(assignmentSubmissions.id, submissionId))
      .returning();

    if (release) {
      const [studentRow] = await tx
        .select({ userId: students.userId })
        .from(students)
        .where(eq(students.id, subRow.submission.studentId))
        .limit(1);
      if (studentRow) {
        await tx.insert(notifications).values({
          recipientUserId: studentRow.userId,
          recipientRole: 'students',
          classId: subRow.assignment.classId,
          title: `Grade Released: ${subRow.assignment.title}`,
          message: `Your score (${updated.score}/${subRow.assignment.maxScore}) and teacher feedback are now available.`,
          createdByUserId: actor.id,
        });
      }
    }

    return {
      ...updated,
      attachmentData: undefined,
      hasAttachment: Boolean(updated.attachmentName),
    };
  });
}

export async function getAssignmentAttachmentForPortal(actor: PortalDbUser, assignmentId: number) {
  return withRlsContext(actor.id, actor.role, async (tx) => {
    const [row] = await tx
      .select()
      .from(assignments)
      .where(eq(assignments.id, assignmentId))
      .limit(1);
    if (!row || !row.attachmentData || !row.attachmentMimeType) {
      return null;
    }
    return {
      filename: row.attachmentName || 'assignment-attachment',
      mimeType: row.attachmentMimeType,
      buffer: Buffer.from(row.attachmentData, 'base64'),
    };
  });
}

export async function getSubmissionAttachmentForPortal(actor: PortalDbUser, submissionId: number) {
  return withRlsContext(actor.id, actor.role, async (tx) => {
    const [row] = await tx
      .select()
      .from(assignmentSubmissions)
      .where(eq(assignmentSubmissions.id, submissionId))
      .limit(1);
    if (!row || !row.attachmentData || !row.attachmentMimeType) {
      return null;
    }
    return {
      filename: row.attachmentName || 'submission-attachment',
      mimeType: row.attachmentMimeType,
      buffer: Buffer.from(row.attachmentData, 'base64'),
    };
  });
}

// ============================================================================
// TIMETABLE CONFLICT DETECTION & CHANGE NOTIFICATIONS
// ============================================================================

export async function saveTimetableEntryWithConflictCheck(
  actor: PortalDbUser,
  data: {
    id?: number;
    classId: number;
    subjectId: number;
    teacherId: number | null;
    dayOfWeek: string;
    startTime: string;
    endTime: string;
    room?: string | null;
    notifyAffected?: boolean;
  }
) {
  if (!validateTimeRange(data.startTime, data.endTime)) {
    throw new PortalHttpError(
      400,
      'Invalid period times: end time must be strictly after start time (HH:MM).'
    );
  }

  return withRlsContext(actor.id, 'principal', async (tx) => {
    const existingRows = await tx
      .select({
        id: timetableEntries.id,
        classId: timetableEntries.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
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
      .where(data.id ? ne(timetableEntries.id, data.id) : sql`true`);

    const trimmedRoom = data.room?.trim() || '';

    for (const entry of existingRows) {
      if (
        !hasTimeOverlap(
          data.dayOfWeek,
          data.startTime,
          data.endTime,
          entry.dayOfWeek,
          entry.startTime,
          entry.endTime
        )
      ) {
        continue;
      }

      if (entry.classId === data.classId) {
        throw new PortalHttpError(
          409,
          `Class timetable conflict: ${formatClassLabel(entry.className, entry.arm)} already has ${entry.subjectName} on ${entry.dayOfWeek} (${entry.startTime}–${entry.endTime}).`,
          'TIMETABLE_CONFLICT_CLASS'
        );
      }

      if (data.teacherId && entry.teacherId === data.teacherId) {
        throw new PortalHttpError(
          409,
          `Teacher double-booked: ${entry.teacherName || 'Assigned teacher'} is already scheduled for ${formatClassLabel(entry.className, entry.arm)} on ${entry.dayOfWeek} (${entry.startTime}–${entry.endTime}).`,
          'TIMETABLE_CONFLICT_TEACHER'
        );
      }

      if (trimmedRoom && entry.room && entry.room.trim().toLowerCase() === trimmedRoom.toLowerCase()) {
        throw new PortalHttpError(
          409,
          `Room conflict: "${entry.room}" is already occupied by ${formatClassLabel(entry.className, entry.arm)} on ${entry.dayOfWeek} (${entry.startTime}–${entry.endTime}).`,
          'TIMETABLE_CONFLICT_ROOM'
        );
      }
    }

    let saved;
    if (data.id) {
      const [updated] = await tx
        .update(timetableEntries)
        .set({
          classId: data.classId,
          subjectId: data.subjectId,
          teacherId: data.teacherId,
          dayOfWeek: data.dayOfWeek,
          startTime: data.startTime,
          endTime: data.endTime,
          room: trimmedRoom || null,
        })
        .where(eq(timetableEntries.id, data.id))
        .returning();
      if (!updated) throw new PortalHttpError(404, 'Timetable entry not found.');
      saved = updated;
    } else {
      const [created] = await tx
        .insert(timetableEntries)
        .values({
          classId: data.classId,
          subjectId: data.subjectId,
          teacherId: data.teacherId,
          dayOfWeek: data.dayOfWeek,
          startTime: data.startTime,
          endTime: data.endTime,
          room: trimmedRoom || null,
        })
        .returning();
      saved = created;
    }

    // Notify affected students & teacher
    if (data.notifyAffected !== false) {
      const [cls] = await tx.select().from(schoolClasses).where(eq(schoolClasses.id, data.classId)).limit(1);
      const [subj] = await tx.select().from(subjects).where(eq(subjects.id, data.subjectId)).limit(1);
      const actionVerb = data.id ? 'updated' : 'scheduled';
      const classLabel = formatClassLabel(cls?.name, cls?.arm);
      const detailMsg = `${subj?.name ?? 'Subject'} for ${classLabel} was ${actionVerb} on ${data.dayOfWeek} (${data.startTime}–${data.endTime}${trimmedRoom ? `, ${trimmedRoom}` : ''}).`;

      await tx.insert(notifications).values({
        recipientRole: 'students',
        classId: data.classId,
        targetClassIdsJson: JSON.stringify([data.classId]),
        title: `Timetable Update: ${classLabel}`,
        message: detailMsg,
        createdByUserId: actor.id,
      });

      if (data.teacherId) {
        const [teacherRow] = await tx
          .select({ userId: teachers.userId })
          .from(teachers)
          .where(eq(teachers.id, data.teacherId))
          .limit(1);
        if (teacherRow) {
          await tx.insert(notifications).values({
            recipientUserId: teacherRow.userId,
            recipientRole: 'teachers',
            title: `Timetable Assignment ${data.id ? 'Updated' : 'Added'}`,
            message: detailMsg,
            createdByUserId: actor.id,
          });
        }
      }
    }

    await audit(
      tx,
      actor.id,
      'principal',
      data.id ? 'TIMETABLE_UPDATED' : 'TIMETABLE_CREATED',
      'timetable_entry',
      String(saved.id),
      `Saved timetable entry for class #${data.classId} on ${data.dayOfWeek} ${data.startTime}-${data.endTime}.`
    );

    return saved;
  });
}

// ============================================================================
// NOTIFICATIONS (Per-User Reads & Multi-Class Targeting)
// ============================================================================

export async function createMultiClassNotificationByPrincipal(
  actor: PortalDbUser,
  data: {
    recipientRole: string;
    classId?: number | null;
    targetClassIds?: number[];
    recipientUserId?: number | null;
    title: string;
    message: string;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const cleanIds = Array.isArray(data.targetClassIds)
      ? Array.from(new Set(data.targetClassIds.filter((id) => Number.isInteger(id) && id > 0)))
      : [];
    const primaryClassId = data.classId ?? (cleanIds.length === 1 ? cleanIds[0] : null);
    const targetClassIdsJson = cleanIds.length > 0 ? JSON.stringify(cleanIds) : null;

    const [created] = await tx
      .insert(notifications)
      .values({
        recipientRole: data.recipientRole,
        classId: primaryClassId,
        targetClassIdsJson,
        recipientUserId: data.recipientUserId ?? null,
        title: data.title,
        message: data.message,
        createdByUserId: actor.id,
      })
      .returning();
    return created;
  });
}

export async function getNotificationsForUser(actor: PortalDbUser) {
  return withRlsContext(actor.id, actor.role, async (tx) => {
    let studentClassId: number | null = null;
    if (actor.role === 'student') {
      const [st] = await tx
        .select({ classId: students.classId })
        .from(students)
        .where(eq(students.userId, actor.id))
        .limit(1);
      studentClassId = st?.classId ?? null;
    }

    const rawRows =
      actor.role === 'director'
        ? await tx
            .select()
            .from(notifications)
            .orderBy(desc(notifications.createdAt))
            .limit(50)
        : actor.role === 'principal'
          ? await tx
              .select()
              .from(notifications)
              .where(
                or(
                  eq(notifications.recipientUserId, actor.id),
                  eq(notifications.recipientRole, 'principal'),
                  eq(notifications.recipientRole, 'all')
                )
              )
              .orderBy(desc(notifications.createdAt))
              .limit(40)
        : actor.role === 'teacher'
          ? await tx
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
              .limit(40)
          : await tx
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
                      studentClassId ? eq(notifications.classId, studentClassId) : sql`false`,
                      studentClassId ? sql`${notifications.targetClassIdsJson} IS NOT NULL` : sql`false`
                    )
                  )
                )
              )
              .orderBy(desc(notifications.createdAt))
              .limit(50);

    const filtered = rawRows.filter((row) => {
      if (actor.role !== 'student') return true;
      if (row.recipientUserId === actor.id) return true;
      if (row.recipientUserId !== null) return false;
      const targetIds = parseTargetClassIds(row.targetClassIdsJson, row.classId);
      if (targetIds.length === 0) return true;
      return studentClassId !== null && targetIds.includes(studentClassId);
    });

    const reads = await tx
      .select({ notificationId: notificationReads.notificationId })
      .from(notificationReads)
      .where(eq(notificationReads.userId, actor.id));
    const readSet = new Set(reads.map((r) => r.notificationId));

    const items = filtered.slice(0, 35).map((n) => ({
      ...n,
      isRead: Boolean(n.isRead || readSet.has(n.id)),
    }));
    const unreadCount = items.filter((i) => !i.isRead).length;

    return { items, unreadCount };
  });
}

export async function markNotificationReadForUser(actor: PortalDbUser, notificationId: number) {
  if (actor.role === 'director') {
    throw new PortalHttpError(403, 'Forbidden: Director oversight portal is strictly read-only.');
  }
  return withRlsContext(actor.id, actor.role, async (tx) => {
    await tx
      .insert(notificationReads)
      .values({
        notificationId,
        userId: actor.id,
      })
      .onConflictDoNothing({
        target: [notificationReads.notificationId, notificationReads.userId],
      });

    // If directly addressed to this user, also set notifications.isRead
    await tx
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.recipientUserId, actor.id)
        )
      );

    return { ok: true, notificationId };
  });
}

export async function markAllNotificationsReadForUser(actor: PortalDbUser) {
  if (actor.role === 'director') {
    throw new PortalHttpError(403, 'Forbidden: Director oversight portal is strictly read-only.');
  }
  const { items } = await getNotificationsForUser(actor);
  const unreadIds = items.filter((i) => !i.isRead).map((i) => i.id);
  if (unreadIds.length === 0) return { markedCount: 0 };

  return withRlsContext(actor.id, actor.role, async (tx) => {
    for (const id of unreadIds) {
      await tx
        .insert(notificationReads)
        .values({ notificationId: id, userId: actor.id })
        .onConflictDoNothing({
          target: [notificationReads.notificationId, notificationReads.userId],
        });
    }
    await tx
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.recipientUserId, actor.id));
    return { markedCount: unreadIds.length };
  });
}
