import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import {
  ATTENDANCE_GRACE_PERIOD_MINUTES,
  evaluateAttendanceLateness,
  formatClassLabel,
  getOfficialClassOrder,
} from '../lib/academic-helpers.ts';
import {
  formatAttendanceDurationLabel,
  getLagosDateString,
  getLagosMonthString,
} from '../lib/time-utils.ts';
import {
  TimetableConflict,
  TimetableSheetDTO,
  createDefaultTimetableTemplate,
} from '../lib/timetable-types.ts';
import { PortalDbUser } from '../middleware/auth.ts';
import { DbTx, withRlsContext } from './index.ts';
import { normalizeFeeStatus, PUBLIC_PAGE_IMAGE_SLOTS } from './phase4-queries.ts';
import { PortalHttpError } from './portal-queries.ts';
import { ensureSeeded } from './queries.ts';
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
  classFeeStructures,
  classSubjects,
  contactEnquiries,
  feeCategories,
  galleryItems,
  geofenceSettings,
  gradingScales,
  notifications,
  pageImages,
  paymentTransactions,
  promotionRuns,
  schoolClasses,
  schoolDocuments,
  schoolFees,
  schoolInfo,
  studentAttendance,
  studentPromotions,
  students,
  subjects,
  teacherAssignments,
  teacherAttendance,
  teacherAttendanceAttempts,
  teachers,
  timetableEntries,
  timetableSheetCells,
  timetableSheets,
  users,
} from './schema.ts';
import {
  getTeacherPublishedTimetable,
  hydrateSheetDto,
  validateTimetableSheetInternal,
} from './timetable-queries.ts';

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function runDirectorRead<T>(
  actor: PortalDbUser,
  fn: (tx: DbTx) => Promise<T>
): Promise<T> {
  if (actor.role !== 'director') {
    throw new PortalHttpError(403, 'Forbidden: Only the Director is authorized for this oversight resource.');
  }
  await ensureSeeded();
  return withRlsContext(actor.id, 'director', fn);
}

// ============================================================================
// 1. EXECUTIVE OVERVIEW
// ============================================================================

export async function getDirectorOverview(actor: PortalDbUser) {
  return runDirectorRead(actor, async (tx) => {
    const today = getLagosDateString();

    const [
      studentRows,
      teacherRows,
      classRows,
      subjectRows,
      admissionsRows,
      enquiryRows,
      feeRows,
      txRows,
      resultRows,
      sessionRows,
      termRows,
      todayStudentAtt,
      todayTeacherAtt,
      todayTeacherAttempts,
      sheetRows,
      recentAuditsRaw,
      auditCountRow,
      announcementRows,
    ] = await Promise.all([
      tx.select().from(students),
      tx.select().from(teachers),
      tx.select().from(schoolClasses),
      tx.select().from(subjects).orderBy(asc(subjects.name)),
      tx.select().from(admissionApplications).orderBy(desc(admissionApplications.createdAt)),
      tx.select().from(contactEnquiries).orderBy(desc(contactEnquiries.createdAt)),
      tx.select().from(schoolFees),
      tx.select().from(paymentTransactions),
      tx.select().from(assessmentResults),
      tx
        .select()
        .from(academicSessions)
        .orderBy(desc(academicSessions.isCurrent), desc(academicSessions.id)),
      tx
        .select()
        .from(academicTerms)
        .orderBy(desc(academicTerms.isCurrent), asc(academicTerms.id)),
      tx.select().from(studentAttendance).where(eq(studentAttendance.date, today)),
      tx.select().from(teacherAttendance).where(eq(teacherAttendance.date, today)),
      tx.select().from(teacherAttendanceAttempts).where(eq(teacherAttendanceAttempts.date, today)),
      tx.select({ id: timetableSheets.id, classId: timetableSheets.classId, status: timetableSheets.status }).from(timetableSheets),
      tx
        .select({
          id: auditLogs.id,
          actorUserId: auditLogs.actorUserId,
          actorRole: auditLogs.actorRole,
          actorName: users.displayName,
          actorPortalId: users.portalId,
          action: auditLogs.action,
          targetType: auditLogs.targetType,
          targetId: auditLogs.targetId,
          details: auditLogs.details,
          status: auditLogs.status,
          failureReason: auditLogs.failureReason,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorUserId, users.id))
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(20),
      tx.select({ count: sql<number>`COUNT(*)::int` }).from(auditLogs),
      tx
        .select({
          id: announcements.id,
          title: announcements.title,
          category: announcements.category,
          audience: announcements.audience,
          priority: announcements.priority,
          isPublished: announcements.isPublished,
          publishedAt: announcements.publishedAt,
        })
        .from(announcements)
        .orderBy(desc(announcements.createdAt))
        .limit(8),
    ]);

    const sortedClasses = [...classRows].sort(
      (a, b) => getOfficialClassOrder(a.name) - getOfficialClassOrder(b.name)
    );
    const teacherNameMap = new Map(
      teacherRows.map((t) => [t.id, `${t.firstName} ${t.lastName}`.trim()])
    );
    const countByClass = new Map<number, number>();
    for (const s of studentRows) {
      if (s.classId && s.enrollmentStatus === 'active') {
        countByClass.set(s.classId, (countByClass.get(s.classId) ?? 0) + 1);
      }
    }

    const totalFeesDue = feeRows.reduce((sum, f) => sum + f.amountDue, 0);
    const totalFeesPaid = feeRows.reduce((sum, f) => sum + f.amountPaid, 0);
    const totalFeesOutstanding = Math.max(0, totalFeesDue - totalFeesPaid);

    const publishedResults = resultRows.filter(
      (r) => r.status === 'published' || r.status === 'approved'
    );
    const averageScoreOverall =
      publishedResults.length > 0
        ? Math.round(
            (publishedResults.reduce((sum, r) => sum + r.totalScore, 0) / publishedResults.length) *
              10
          ) / 10
        : 0;
    const passCount = publishedResults.filter((r) => r.totalScore >= 40).length;
    const passRatePercent =
      publishedResults.length > 0
        ? Math.round((passCount / publishedResults.length) * 1000) / 10
        : 0;

    return {
      today,
      stats: {
        activeStudents: studentRows.filter((s) => s.enrollmentStatus === 'active').length,
        totalStudents: studentRows.length,
        activeTeachers: teacherRows.filter((t) => t.employmentStatus === 'active').length,
        totalTeachers: teacherRows.length,
        totalClasses: sortedClasses.length,
        totalSubjects: subjectRows.length,
        activeSubjects: subjectRows.filter((s) => s.isActive).length,
        pendingAdmissions: admissionsRows.filter((a) => a.status === 'submitted').length,
        totalAdmissions: admissionsRows.length,
        newEnquiries: enquiryRows.filter((e) => e.status === 'new').length,
        totalEnquiries: enquiryRows.length,
        presentToday: todayStudentAtt.filter((a) => a.status === 'present').length,
        absentToday: todayStudentAtt.filter((a) => a.status === 'absent').length,
        lateToday: todayStudentAtt.filter((a) => a.status === 'late').length,
        teacherPresentToday: todayTeacherAtt.length,
        teacherLateToday: todayTeacherAtt.filter((a) => a.isLate).length,
        teacherGpsRejectionsToday: todayTeacherAttempts.filter(
          (a) => a.outcome !== 'accepted'
        ).length,
        publishedResultsCount: publishedResults.length,
        draftResultsCount: resultRows.filter((r) => r.status === 'draft').length,
        submittedResultsCount: resultRows.filter((r) => r.status === 'submitted').length,
        rejectedResultsCount: resultRows.filter((r) => r.status === 'rejected').length,
        averageScoreOverall,
        passRatePercent,
        totalFeesDue,
        totalFeesPaid,
        totalFeesOutstanding,
        collectionRatePercent:
          totalFeesDue > 0 ? Math.round((totalFeesPaid / totalFeesDue) * 1000) / 10 : 0,
        totalPaymentsCount: txRows.filter((t) => t.transactionType === 'payment').length,
        totalReversedCount: txRows.filter(
          (t) => t.transactionType === 'payment' && t.status === 'reversed'
        ).length,
        publishedTimetablesCount: new Set(
          sheetRows.filter((s) => s.status === 'published').map((s) => s.classId)
        ).size,
        draftTimetablesCount: new Set(
          sheetRows.filter((s) => s.status === 'draft').map((s) => s.classId)
        ).size,
        auditLogsCount: auditCountRow[0]?.count ?? 0,
      },
      currentSession: sessionRows.find((s) => s.isCurrent) ?? sessionRows[0] ?? null,
      currentTerm: termRows.find((t) => t.isCurrent) ?? termRows[0] ?? null,
      sessions: sessionRows,
      terms: termRows,
      classes: sortedClasses.map((c) => ({
        ...c,
        enrolledCount: countByClass.get(c.id) ?? 0,
        classTeacherName: c.classTeacherId ? teacherNameMap.get(c.classTeacherId) ?? null : null,
      })),
      recentAnnouncements: announcementRows,
      recentAudits: recentAuditsRaw,
    };
  });
}

// ============================================================================
// 2. STUDENTS OVERSIGHT & 360° DETAIL
// ============================================================================

export async function listStudentsForDirector(actor: PortalDbUser) {
  return runDirectorRead(actor, async (tx) => {
    const [studentRows, feeRows, attRows, resultRows] = await Promise.all([
      tx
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
          section: schoolClasses.section,
          guardianName: students.guardianName,
          guardianPhone: students.guardianPhone,
          residentialAddress: students.residentialAddress,
          profilePictureUrl: students.profilePictureUrl,
          hasUploadedPhoto: sql<boolean>`(${students.profilePictureData} IS NOT NULL)`,
          enrollmentStatus: students.enrollmentStatus,
          mustChangePassword: users.mustChangePassword,
          isActive: users.isActive,
          createdAt: students.createdAt,
        })
        .from(students)
        .innerJoin(users, eq(students.userId, users.id))
        .leftJoin(schoolClasses, eq(students.classId, schoolClasses.id))
        .orderBy(asc(students.lastName), asc(students.firstName)),
      tx
        .select({
          studentId: schoolFees.studentId,
          amountDue: schoolFees.amountDue,
          amountPaid: schoolFees.amountPaid,
        })
        .from(schoolFees),
      tx
        .select({
          studentId: studentAttendance.studentId,
          status: studentAttendance.status,
        })
        .from(studentAttendance),
      tx
        .select({
          studentId: assessmentResults.studentId,
          totalScore: assessmentResults.totalScore,
          status: assessmentResults.status,
        })
        .from(assessmentResults),
    ]);

    const feeMap = new Map<number, { due: number; paid: number }>();
    for (const f of feeRows) {
      const prev = feeMap.get(f.studentId) ?? { due: 0, paid: 0 };
      prev.due += f.amountDue;
      prev.paid += f.amountPaid;
      feeMap.set(f.studentId, prev);
    }

    const attMap = new Map<number, { total: number; present: number; late: number; absent: number }>();
    for (const a of attRows) {
      const prev = attMap.get(a.studentId) ?? { total: 0, present: 0, late: 0, absent: 0 };
      prev.total += 1;
      if (a.status === 'present') prev.present += 1;
      else if (a.status === 'late') prev.late += 1;
      else prev.absent += 1;
      attMap.set(a.studentId, prev);
    }

    const resMap = new Map<number, { total: number; published: number }>();
    for (const r of resultRows) {
      const prev = resMap.get(r.studentId) ?? { total: 0, published: 0 };
      prev.total += 1;
      if (r.status === 'published' || r.status === 'approved') prev.published += 1;
      resMap.set(r.studentId, prev);
    }

    return studentRows.map((s) => {
      const fee = feeMap.get(s.id) ?? { due: 0, paid: 0 };
      const att = attMap.get(s.id) ?? { total: 0, present: 0, late: 0, absent: 0 };
      const res = resMap.get(s.id) ?? { total: 0, published: 0 };
      return {
        ...s,
        profilePictureUrl: s.profilePictureUrl,
        totalBilled: fee.due,
        totalPaid: fee.paid,
        outstandingBalance: Math.max(0, fee.due - fee.paid),
        attendanceTotal: att.total,
        attendancePresent: att.present + att.late,
        attendanceRatePercent:
          att.total > 0 ? Math.round(((att.present + att.late) / att.total) * 1000) / 10 : null,
        resultsCount: res.total,
        publishedResultsCount: res.published,
      };
    });
  });
}

export async function getStudentDetailForDirector(actor: PortalDbUser, studentId: number) {
  return runDirectorRead(actor, async (tx) => {
    const [studentRow] = await tx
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
        section: schoolClasses.section,
        guardianName: students.guardianName,
        guardianPhone: students.guardianPhone,
        residentialAddress: students.residentialAddress,
        profilePictureUrl: students.profilePictureUrl,
        hasUploadedPhoto: sql<boolean>`(${students.profilePictureData} IS NOT NULL)`,
        enrollmentStatus: students.enrollmentStatus,
        mustChangePassword: users.mustChangePassword,
        isActive: users.isActive,
        createdAt: students.createdAt,
        updatedAt: students.updatedAt,
      })
      .from(students)
      .innerJoin(users, eq(students.userId, users.id))
      .leftJoin(schoolClasses, eq(students.classId, schoolClasses.id))
      .where(eq(students.id, studentId))
      .limit(1);

    if (!studentRow) return null;

    const [attendance, results, feeRows, paymentRows, classAssignments, submissions, promotions] =
      await Promise.all([
        tx
          .select({
            id: studentAttendance.id,
            date: studentAttendance.date,
            status: studentAttendance.status,
            remarks: studentAttendance.remarks,
            className: schoolClasses.name,
            markedByName: sql<string>`COALESCE(${teachers.firstName} || ' ' || ${teachers.lastName}, 'Staff')`,
            createdAt: studentAttendance.createdAt,
          })
          .from(studentAttendance)
          .leftJoin(schoolClasses, eq(studentAttendance.classId, schoolClasses.id))
          .leftJoin(teachers, eq(studentAttendance.markedByTeacherId, teachers.id))
          .where(eq(studentAttendance.studentId, studentId))
          .orderBy(desc(studentAttendance.date))
          .limit(120),
        tx
          .select({
            id: assessmentResults.id,
            classId: assessmentResults.classId,
            className: schoolClasses.name,
            subjectId: assessmentResults.subjectId,
            subjectName: sql<string>`COALESCE(${assessmentResults.subjectNameSnapshot}, ${subjects.name})`,
            termId: assessmentResults.termId,
            termName: academicTerms.name,
            sessionName: academicSessions.name,
            teacherName: sql<string>`COALESCE(${teachers.firstName} || ' ' || ${teachers.lastName}, '—')`,
            caScore: assessmentResults.caScore,
            examScore: assessmentResults.examScore,
            componentScoresJson: assessmentResults.componentScoresJson,
            totalScore: assessmentResults.totalScore,
            grade: assessmentResults.grade,
            remark: assessmentResults.remark,
            teacherRemark: assessmentResults.teacherRemark,
            principalRemark: assessmentResults.principalRemark,
            rejectionReason: assessmentResults.rejectionReason,
            status: assessmentResults.status,
            isApproved: assessmentResults.isApproved,
            submittedAt: assessmentResults.submittedAt,
            approvedAt: assessmentResults.approvedAt,
            updatedAt: assessmentResults.updatedAt,
          })
          .from(assessmentResults)
          .innerJoin(schoolClasses, eq(assessmentResults.classId, schoolClasses.id))
          .innerJoin(subjects, eq(assessmentResults.subjectId, subjects.id))
          .innerJoin(academicTerms, eq(assessmentResults.termId, academicTerms.id))
          .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
          .leftJoin(teachers, eq(assessmentResults.teacherId, teachers.id))
          .where(eq(assessmentResults.studentId, studentId))
          .orderBy(desc(academicSessions.id), desc(academicTerms.id), asc(subjects.name)),
        tx
          .select({
            id: schoolFees.id,
            title: schoolFees.title,
            description: schoolFees.description,
            categoryName: feeCategories.name,
            termName: academicTerms.name,
            sessionName: academicSessions.name,
            amountDue: schoolFees.amountDue,
            amountPaid: schoolFees.amountPaid,
            isCompulsory: schoolFees.isCompulsory,
            status: schoolFees.status,
            dueDate: schoolFees.dueDate,
            createdAt: schoolFees.createdAt,
          })
          .from(schoolFees)
          .leftJoin(feeCategories, eq(schoolFees.categoryId, feeCategories.id))
          .leftJoin(academicTerms, eq(schoolFees.termId, academicTerms.id))
          .leftJoin(academicSessions, eq(schoolFees.sessionId, academicSessions.id))
          .where(eq(schoolFees.studentId, studentId))
          .orderBy(desc(schoolFees.createdAt)),
        tx
          .select({
            id: paymentTransactions.id,
            feeId: paymentTransactions.feeId,
            feeTitle: schoolFees.title,
            receiptNumber: paymentTransactions.receiptNumber,
            amount: paymentTransactions.amount,
            paymentMethod: paymentTransactions.paymentMethod,
            paymentDate: paymentTransactions.paymentDate,
            reference: paymentTransactions.reference,
            notes: paymentTransactions.notes,
            transactionType: paymentTransactions.transactionType,
            status: paymentTransactions.status,
            reversalReason: paymentTransactions.reversalReason,
            recordedByName: users.displayName,
            createdAt: paymentTransactions.createdAt,
          })
          .from(paymentTransactions)
          .innerJoin(schoolFees, eq(paymentTransactions.feeId, schoolFees.id))
          .leftJoin(users, eq(paymentTransactions.recordedByUserId, users.id))
          .where(eq(paymentTransactions.studentId, studentId))
          .orderBy(desc(paymentTransactions.createdAt)),
        studentRow.classId
          ? tx
              .select({
                id: assignments.id,
                title: assignments.title,
                subjectName: subjects.name,
                teacherName: sql<string>`COALESCE(${teachers.firstName} || ' ' || ${teachers.lastName}, 'Teacher')`,
                dueDate: assignments.dueDate,
                maxScore: assignments.maxScore,
                attachmentName: assignments.attachmentName,
                createdAt: assignments.createdAt,
              })
              .from(assignments)
              .innerJoin(subjects, eq(assignments.subjectId, subjects.id))
              .leftJoin(teachers, eq(assignments.teacherId, teachers.id))
              .where(eq(assignments.classId, studentRow.classId))
              .orderBy(desc(assignments.dueDate))
          : Promise.resolve([]),
        tx
          .select({
            id: assignmentSubmissions.id,
            assignmentId: assignmentSubmissions.assignmentId,
            assignmentTitle: assignments.title,
            subjectName: subjects.name,
            maxScore: assignments.maxScore,
            submissionText: assignmentSubmissions.submissionText,
            attachmentName: assignmentSubmissions.attachmentName,
            isDraft: assignmentSubmissions.isDraft,
            score: assignmentSubmissions.score,
            feedback: assignmentSubmissions.feedback,
            gradeReleased: assignmentSubmissions.gradeReleased,
            status: assignmentSubmissions.status,
            submittedAt: assignmentSubmissions.submittedAt,
            gradedAt: assignmentSubmissions.gradedAt,
          })
          .from(assignmentSubmissions)
          .innerJoin(assignments, eq(assignmentSubmissions.assignmentId, assignments.id))
          .innerJoin(subjects, eq(assignments.subjectId, subjects.id))
          .where(eq(assignmentSubmissions.studentId, studentId))
          .orderBy(desc(assignmentSubmissions.submittedAt)),
        tx
          .select({
            id: studentPromotions.id,
            action: studentPromotions.action,
            isOverridden: studentPromotions.isOverridden,
            notes: studentPromotions.notes,
            fromClassId: studentPromotions.fromClassId,
            toClassId: studentPromotions.toClassId,
            createdAt: studentPromotions.createdAt,
          })
          .from(studentPromotions)
          .where(eq(studentPromotions.studentId, studentId))
          .orderBy(desc(studentPromotions.createdAt)),
      ]);

    const classRows = await tx.select({ id: schoolClasses.id, name: schoolClasses.name }).from(schoolClasses);
    const classNameMap = new Map(classRows.map((c) => [c.id, c.name]));

    const totalBilled = feeRows.reduce((sum, f) => sum + f.amountDue, 0);
    const totalPaid = feeRows.reduce((sum, f) => sum + f.amountPaid, 0);

    return {
      student: {
        ...studentRow,
        profilePictureUrl: studentRow.profilePictureUrl,
      },
      attendance,
      results,
      fees: feeRows.map((f) => ({
        ...f,
        status: normalizeFeeStatus(f.status),
        balance: Math.max(0, f.amountDue - f.amountPaid),
      })),
      payments: paymentRows,
      feeSummary: {
        totalBilled,
        totalPaid,
        outstandingBalance: Math.max(0, totalBilled - totalPaid),
      },
      classAssignments,
      submissions,
      promotions: promotions.map((p) => ({
        ...p,
        fromClassName: p.fromClassId ? classNameMap.get(p.fromClassId) ?? null : null,
        toClassName: p.toClassId ? classNameMap.get(p.toClassId) ?? null : null,
      })),
    };
  });
}

// ============================================================================
// 3. TEACHERS OVERSIGHT & 360° DETAIL
// ============================================================================

export async function listTeachersForDirector(actor: PortalDbUser) {
  return runDirectorRead(actor, async (tx) => {
    const currentMonth = getLagosMonthString();
    const [teacherRows, assignmentRows, teacherAttRows, createdAssignmentRows, resultRows] =
      await Promise.all([
        tx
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
          .orderBy(asc(teachers.lastName), asc(teachers.firstName)),
        tx
          .select({
            teacherId: teacherAssignments.teacherId,
            classId: teacherAssignments.classId,
            className: schoolClasses.name,
            subjectId: teacherAssignments.subjectId,
            subjectName: subjects.name,
            isClassTeacher: teacherAssignments.isClassTeacher,
            isActive: teacherAssignments.isActive,
          })
          .from(teacherAssignments)
          .innerJoin(schoolClasses, eq(teacherAssignments.classId, schoolClasses.id))
          .innerJoin(subjects, eq(teacherAssignments.subjectId, subjects.id))
          .where(eq(teacherAssignments.isActive, true)),
        tx
          .select({
            teacherId: teacherAttendance.teacherId,
            date: teacherAttendance.date,
            isLate: teacherAttendance.isLate,
          })
          .from(teacherAttendance)
          .where(ilike(teacherAttendance.date, `${currentMonth}%`)),
        tx
          .select({
            teacherId: assignments.teacherId,
            id: assignments.id,
          })
          .from(assignments),
        tx
          .select({
            teacherId: assessmentResults.teacherId,
            status: assessmentResults.status,
          })
          .from(assessmentResults),
      ]);

    return teacherRows.map((t) => {
      const allocs = assignmentRows.filter((a) => a.teacherId === t.id);
      const classesList = Array.from(new Set(allocs.map((a) => a.className)));
      const subjectsList = Array.from(new Set(allocs.map((a) => a.subjectName)));
      const monthAtt = teacherAttRows.filter((a) => a.teacherId === t.id);
      const createdAssignmentsCount = createdAssignmentRows.filter((a) => a.teacherId === t.id).length;
      const teacherRes = resultRows.filter((r) => r.teacherId === t.id);
      return {
        ...t,
        assignedClasses: classesList,
        assignedSubjects: subjectsList,
        isClassTeacherOf: Array.from(
          new Set(allocs.filter((a) => a.isClassTeacher).map((a) => a.className))
        ),
        activeAllocationCount: allocs.length,
        monthlyAttendanceDays: monthAtt.length,
        monthlyLateDays: monthAtt.filter((a) => a.isLate).length,
        assignmentsCreatedCount: createdAssignmentsCount,
        resultsEnteredCount: teacherRes.length,
        resultsPublishedCount: teacherRes.filter(
          (r) => r.status === 'published' || r.status === 'approved'
        ).length,
      };
    });
  });
}

export async function getTeacherDetailForDirector(actor: PortalDbUser, teacherId: number) {
  return runDirectorRead(actor, async (tx) => {
    const [teacherRow] = await tx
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
        updatedAt: teachers.updatedAt,
      })
      .from(teachers)
      .innerJoin(users, eq(teachers.userId, users.id))
      .where(eq(teachers.id, teacherId))
      .limit(1);

    if (!teacherRow) return null;

    const [
      allocations,
      attendanceRecords,
      gpsAttempts,
      createdAssignments,
      resultEntries,
      teachingSchedule,
    ] = await Promise.all([
      tx
        .select({
          id: teacherAssignments.id,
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
        .innerJoin(schoolClasses, eq(teacherAssignments.classId, schoolClasses.id))
        .innerJoin(subjects, eq(teacherAssignments.subjectId, subjects.id))
        .where(eq(teacherAssignments.teacherId, teacherId))
        .orderBy(desc(teacherAssignments.isActive), asc(schoolClasses.name), asc(subjects.name)),
      tx
        .select()
        .from(teacherAttendance)
        .where(eq(teacherAttendance.teacherId, teacherId))
        .orderBy(desc(teacherAttendance.date))
        .limit(90),
      tx
        .select()
        .from(teacherAttendanceAttempts)
        .where(eq(teacherAttendanceAttempts.teacherId, teacherId))
        .orderBy(desc(teacherAttendanceAttempts.createdAt))
        .limit(80),
      tx
        .select({
          id: assignments.id,
          title: assignments.title,
          className: schoolClasses.name,
          subjectName: subjects.name,
          dueDate: assignments.dueDate,
          maxScore: assignments.maxScore,
          status: assignments.status,
          createdAt: assignments.createdAt,
          submissionCount: sql<number>`(SELECT COUNT(*)::int FROM assignment_submissions s WHERE s.assignment_id = ${assignments.id} AND s.is_draft = false)`,
          gradedCount: sql<number>`(SELECT COUNT(*)::int FROM assignment_submissions s WHERE s.assignment_id = ${assignments.id} AND s.status = 'graded')`,
        })
        .from(assignments)
        .innerJoin(schoolClasses, eq(assignments.classId, schoolClasses.id))
        .innerJoin(subjects, eq(assignments.subjectId, subjects.id))
        .where(eq(assignments.teacherId, teacherId))
        .orderBy(desc(assignments.createdAt)),
      tx
        .select({
          id: assessmentResults.id,
          className: schoolClasses.name,
          subjectName: sql<string>`COALESCE(${assessmentResults.subjectNameSnapshot}, ${subjects.name})`,
          studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
          studentCode: students.studentCode,
          termName: academicTerms.name,
          sessionName: academicSessions.name,
          totalScore: assessmentResults.totalScore,
          grade: assessmentResults.grade,
          status: assessmentResults.status,
          updatedAt: assessmentResults.updatedAt,
        })
        .from(assessmentResults)
        .innerJoin(schoolClasses, eq(assessmentResults.classId, schoolClasses.id))
        .innerJoin(subjects, eq(assessmentResults.subjectId, subjects.id))
        .innerJoin(students, eq(assessmentResults.studentId, students.id))
        .innerJoin(academicTerms, eq(assessmentResults.termId, academicTerms.id))
        .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
        .where(eq(assessmentResults.teacherId, teacherId))
        .orderBy(desc(assessmentResults.updatedAt))
        .limit(100),
      getTeacherPublishedTimetable(tx, teacherId),
    ]);

    return {
      teacher: teacherRow,
      allocations,
      attendanceRecords: attendanceRecords.map((r) => ({
        ...r,
        durationLabel:
          formatAttendanceDurationLabel(r.checkInAt, r.checkOutAt, r.checkInTime, r.checkOutTime)
            .durationLabel || '—',
      })),
      gpsAttempts,
      createdAssignments,
      resultEntries,
      teachingSchedule,
    };
  });
}

// ============================================================================
// 4. CLASSES & SUBJECTS
// ============================================================================

export async function getAcademicsForDirector(actor: PortalDbUser) {
  return runDirectorRead(actor, async (tx) => {
    const [classRows, enrolledStudents, sessionRows, subjectRows, classSubjectRows, allocationRows] =
      await Promise.all([
        tx.select().from(schoolClasses),
        tx
          .select({ classId: students.classId })
          .from(students)
          .where(eq(students.enrollmentStatus, 'active')),
        tx
          .select()
          .from(academicSessions)
          .orderBy(desc(academicSessions.isCurrent), asc(academicSessions.id)),
        tx.select().from(subjects).orderBy(desc(subjects.isActive), asc(subjects.name)),
        tx
          .select({
            id: classSubjects.id,
            classId: classSubjects.classId,
            subjectId: classSubjects.subjectId,
            isActive: classSubjects.isActive,
            availableFromSessionId: classSubjects.availableFromSessionId,
            subjectName: subjects.name,
            subjectCode: subjects.code,
            subjectIsActive: subjects.isActive,
          })
          .from(classSubjects)
          .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
          .orderBy(asc(subjects.name)),
        tx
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
          .orderBy(desc(teacherAssignments.isActive), asc(schoolClasses.name), asc(subjects.name)),
      ]);

    const countMap = new Map<number, number>();
    for (const s of enrolledStudents) {
      if (s.classId) countMap.set(s.classId, (countMap.get(s.classId) ?? 0) + 1);
    }

    const sessionMap = new Map(sessionRows.map((s) => [s.id, s.name]));
    const sortedClasses = [...classRows].sort(
      (a, b) => getOfficialClassOrder(a.name) - getOfficialClassOrder(b.name)
    );

    return {
      classes: sortedClasses.map((c) => ({
        ...c,
        enrolledCount: countMap.get(c.id) ?? 0,
      })),
      sessions: sessionRows,
      subjects: subjectRows,
      classSubjects: classSubjectRows.map((cs) => ({
        ...cs,
        availableFromSessionName: cs.availableFromSessionId
          ? sessionMap.get(cs.availableFromSessionId) ?? null
          : null,
      })),
      assignments: allocationRows,
    };
  });
}

export async function getClassRosterForDirector(actor: PortalDbUser, classId: number) {
  return runDirectorRead(actor, async (tx) => {
    const [cls] = await tx
      .select()
      .from(schoolClasses)
      .where(eq(schoolClasses.id, classId))
      .limit(1);
    if (!cls) throw new PortalHttpError(404, 'Class not found.');

    const [roster, classSubjs, classTeachers] = await Promise.all([
      tx
        .select({
          id: students.id,
          studentCode: students.studentCode,
          firstName: students.firstName,
          middleName: students.middleName,
          lastName: students.lastName,
          gender: students.gender,
          dateOfBirth: students.dateOfBirth,
          guardianName: students.guardianName,
          guardianPhone: students.guardianPhone,
          enrollmentStatus: students.enrollmentStatus,
          profilePictureUrl: students.profilePictureUrl,
          hasUploadedPhoto: sql<boolean>`(${students.profilePictureData} IS NOT NULL)`,
        })
        .from(students)
        .where(eq(students.classId, classId))
        .orderBy(asc(students.lastName), asc(students.firstName)),
      tx
        .select({
          id: classSubjects.id,
          subjectId: subjects.id,
          subjectName: subjects.name,
          subjectCode: subjects.code,
          isActive: classSubjects.isActive,
          subjectIsActive: subjects.isActive,
        })
        .from(classSubjects)
        .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
        .where(eq(classSubjects.classId, classId))
        .orderBy(asc(subjects.name)),
      tx
        .select({
          id: teacherAssignments.id,
          teacherId: teachers.id,
          teacherName: sql<string>`${teachers.firstName} || ' ' || ${teachers.lastName}`,
          teacherCode: teachers.teacherCode,
          subjectId: subjects.id,
          subjectName: subjects.name,
          isClassTeacher: teacherAssignments.isClassTeacher,
          isActive: teacherAssignments.isActive,
        })
        .from(teacherAssignments)
        .innerJoin(teachers, eq(teacherAssignments.teacherId, teachers.id))
        .innerJoin(subjects, eq(teacherAssignments.subjectId, subjects.id))
        .where(and(eq(teacherAssignments.classId, classId), eq(teacherAssignments.isActive, true)))
        .orderBy(asc(subjects.name)),
    ]);

    return {
      classInfo: {
        ...cls,
        label: formatClassLabel(cls.name, cls.arm),
      },
      students: roster.map((r) => ({
        ...r,
        profilePictureUrl: r.profilePictureUrl,
      })),
      subjects: classSubjs,
      teachers: classTeachers,
    };
  });
}

// ============================================================================
// 5. ATTENDANCE & GPS MONITORING
// ============================================================================

export async function getAttendanceOversightForDirector(
  actor: PortalDbUser,
  requestedMonth?: string
) {
  return runDirectorRead(actor, async (tx) => {
    const today = getLagosDateString();
    const targetMonth =
      requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth)
        ? requestedMonth
        : getLagosMonthString();

    const [
      studentAttRows,
      teacherAttRows,
      attemptRows,
      [geoRow],
      allTeachers,
    ] = await Promise.all([
      tx
        .select({
          id: studentAttendance.id,
          studentId: studentAttendance.studentId,
          studentCode: students.studentCode,
          studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
          classId: studentAttendance.classId,
          className: schoolClasses.name,
          arm: schoolClasses.arm,
          date: studentAttendance.date,
          status: studentAttendance.status,
          remarks: studentAttendance.remarks,
          markedByName: sql<string>`COALESCE(${teachers.firstName} || ' ' || ${teachers.lastName}, 'Staff')`,
        })
        .from(studentAttendance)
        .innerJoin(students, eq(studentAttendance.studentId, students.id))
        .innerJoin(schoolClasses, eq(studentAttendance.classId, schoolClasses.id))
        .leftJoin(teachers, eq(studentAttendance.markedByTeacherId, teachers.id))
        .orderBy(desc(studentAttendance.date), asc(schoolClasses.name), asc(students.lastName))
        .limit(400),
      tx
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
          notes: teacherAttendance.notes,
        })
        .from(teacherAttendance)
        .innerJoin(teachers, eq(teacherAttendance.teacherId, teachers.id))
        .orderBy(desc(teacherAttendance.date), asc(teachers.lastName))
        .limit(300),
      tx
        .select({
          id: teacherAttendanceAttempts.id,
          teacherId: teacherAttendanceAttempts.teacherId,
          teacherCode: teachers.teacherCode,
          teacherName: sql<string>`${teachers.firstName} || ' ' || ${teachers.lastName}`,
          date: teacherAttendanceAttempts.date,
          attemptType: teacherAttendanceAttempts.attemptType,
          reportedLatitude: teacherAttendanceAttempts.reportedLatitude,
          reportedLongitude: teacherAttendanceAttempts.reportedLongitude,
          accuracyMeters: teacherAttendanceAttempts.accuracyMeters,
          distanceMeters: teacherAttendanceAttempts.distanceMeters,
          outcome: teacherAttendanceAttempts.outcome,
          reason: teacherAttendanceAttempts.reason,
          createdAt: teacherAttendanceAttempts.createdAt,
        })
        .from(teacherAttendanceAttempts)
        .innerJoin(teachers, eq(teacherAttendanceAttempts.teacherId, teachers.id))
        .orderBy(desc(teacherAttendanceAttempts.createdAt))
        .limit(150),
      tx.select().from(geofenceSettings).where(eq(geofenceSettings.key, 'primary')).limit(1),
      tx
        .select({
          id: teachers.id,
          teacherCode: teachers.teacherCode,
          firstName: teachers.firstName,
          lastName: teachers.lastName,
          employmentStatus: teachers.employmentStatus,
        })
        .from(teachers)
        .orderBy(asc(teachers.lastName), asc(teachers.firstName)),
    ]);

    const resumptionTime = geoRow?.resumptionTime ?? '07:45';
    const enrichedTeacherAtt = teacherAttRows.map((row) => {
      const lateness = evaluateAttendanceLateness(row.checkInTime, resumptionTime);
      const dur = formatAttendanceDurationLabel(
        row.checkInAt,
        row.checkOutAt,
        row.checkInTime,
        row.checkOutTime
      );
      return {
        ...row,
        isLate: lateness.isLate,
        lateMinutes: lateness.lateMinutes,
        status: lateness.isLate ? 'late' : 'on_time',
        durationLabel: dur.durationLabel || '—',
      };
    });

    const monthlyTeacherSummary = allTeachers.map((t) => {
      const rows = enrichedTeacherAtt.filter(
        (r) => r.teacherId === t.id && r.date.startsWith(targetMonth)
      );
      const rejected = attemptRows.filter(
        (a) =>
          a.teacherId === t.id &&
          a.date.startsWith(targetMonth) &&
          a.outcome !== 'accepted'
      );
      return {
        teacherId: t.id,
        teacherCode: t.teacherCode,
        teacherName: `${t.firstName} ${t.lastName}`.trim(),
        employmentStatus: t.employmentStatus,
        daysCheckedIn: rows.length,
        onTimeDays: rows.filter((r) => !r.isLate).length,
        lateDays: rows.filter((r) => r.isLate).length,
        checkedOutDays: rows.filter((r) => Boolean(r.checkOutTime)).length,
        rejectedAttempts: rejected.length,
      };
    });

    return {
      today,
      month: targetMonth,
      geofence: {
        latitude: geoRow?.latitude ?? 7.1608,
        longitude: geoRow?.longitude ?? 3.35,
        radiusMeters: geoRow?.radiusMeters ?? 250,
        resumptionTime,
        closingTime: geoRow?.closingTime ?? '15:30',
        gracePeriodMinutes: ATTENDANCE_GRACE_PERIOD_MINUTES,
      },
      studentAttendance: studentAttRows,
      teacherAttendance: enrichedTeacherAtt,
      teacherAttempts: attemptRows,
      monthlyTeacherSummary,
    };
  });
}

// ============================================================================
// 6. ACADEMIC RESULTS, GRADING, PROMOTIONS & HISTORICAL RECORDS
// ============================================================================

export async function getResultsOversightForDirector(actor: PortalDbUser) {
  return runDirectorRead(actor, async (tx) => {
    const [
      results,
      scales,
      components,
      resultAudits,
      sessions,
      terms,
      promoRuns,
      promoRows,
      classRows,
    ] = await Promise.all([
      tx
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
          termId: assessmentResults.termId,
          termName: academicTerms.name,
          sessionId: academicTerms.sessionId,
          sessionName: academicSessions.name,
          teacherId: assessmentResults.teacherId,
          teacherName: sql<string>`COALESCE(${teachers.firstName} || ' ' || ${teachers.lastName}, '—')`,
          caScore: assessmentResults.caScore,
          examScore: assessmentResults.examScore,
          componentScoresJson: assessmentResults.componentScoresJson,
          totalScore: assessmentResults.totalScore,
          grade: assessmentResults.grade,
          remark: assessmentResults.remark,
          teacherRemark: assessmentResults.teacherRemark,
          principalRemark: assessmentResults.principalRemark,
          rejectionReason: assessmentResults.rejectionReason,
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
        .innerJoin(academicTerms, eq(assessmentResults.termId, academicTerms.id))
        .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
        .leftJoin(teachers, eq(assessmentResults.teacherId, teachers.id))
        .orderBy(desc(academicSessions.id), desc(academicTerms.id), asc(schoolClasses.name), asc(students.lastName)),
      tx
        .select()
        .from(gradingScales)
        .orderBy(asc(gradingScales.displayOrder), desc(gradingScales.minScore)),
      tx
        .select()
        .from(assessmentComponents)
        .orderBy(asc(assessmentComponents.displayOrder), asc(assessmentComponents.id)),
      tx
        .select({
          id: auditLogs.id,
          actorRole: auditLogs.actorRole,
          actorName: users.displayName,
          action: auditLogs.action,
          targetId: auditLogs.targetId,
          details: auditLogs.details,
          previousValuesJson: auditLogs.previousValuesJson,
          updatedValuesJson: auditLogs.updatedValuesJson,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorUserId, users.id))
        .where(eq(auditLogs.targetType, 'assessment_result'))
        .orderBy(desc(auditLogs.createdAt))
        .limit(120),
      tx.select().from(academicSessions).orderBy(desc(academicSessions.isCurrent), desc(academicSessions.id)),
      tx.select().from(academicTerms).orderBy(desc(academicTerms.isCurrent), desc(academicTerms.id)),
      tx
        .select({
          id: promotionRuns.id,
          fromSessionId: promotionRuns.fromSessionId,
          toSessionId: promotionRuns.toSessionId,
          status: promotionRuns.status,
          totalProcessed: promotionRuns.totalProcessed,
          notes: promotionRuns.notes,
          executedByName: users.displayName,
          createdAt: promotionRuns.createdAt,
        })
        .from(promotionRuns)
        .leftJoin(users, eq(promotionRuns.executedByUserId, users.id))
        .orderBy(desc(promotionRuns.createdAt)),
      tx
        .select({
          id: studentPromotions.id,
          promotionRunId: studentPromotions.promotionRunId,
          studentId: studentPromotions.studentId,
          studentCode: students.studentCode,
          studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
          fromClassId: studentPromotions.fromClassId,
          toClassId: studentPromotions.toClassId,
          action: studentPromotions.action,
          isOverridden: studentPromotions.isOverridden,
          notes: studentPromotions.notes,
          createdAt: studentPromotions.createdAt,
        })
        .from(studentPromotions)
        .innerJoin(students, eq(studentPromotions.studentId, students.id))
        .orderBy(desc(studentPromotions.createdAt))
        .limit(200),
      tx.select().from(schoolClasses),
    ]);

    const sessionNameMap = new Map(sessions.map((s) => [s.id, s.name]));
    const classNameMap = new Map(classRows.map((c) => [c.id, formatClassLabel(c.name, c.arm)]));

    return {
      results,
      gradingScales: scales,
      assessmentComponents: components,
      resultAudits,
      sessions,
      terms: terms.map((t) => ({
        ...t,
        sessionName: sessionNameMap.get(t.sessionId) ?? null,
      })),
      promotionRuns: promoRuns.map((r) => ({
        ...r,
        fromSessionName: sessionNameMap.get(r.fromSessionId) ?? null,
        toSessionName: sessionNameMap.get(r.toSessionId) ?? null,
      })),
      studentPromotions: promoRows.map((p) => ({
        ...p,
        fromClassName: p.fromClassId ? classNameMap.get(p.fromClassId) ?? null : null,
        toClassName: p.toClassId ? classNameMap.get(p.toClassId) ?? null : 'Graduated',
      })),
    };
  });
}

// ============================================================================
// 7. ASSIGNMENTS & SUBMISSIONS
// ============================================================================

export async function getAssignmentsOversightForDirector(actor: PortalDbUser) {
  return runDirectorRead(actor, async (tx) => {
    const rows = await tx
      .select({
        id: assignments.id,
        title: assignments.title,
        instructions: assignments.instructions,
        classId: assignments.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectId: assignments.subjectId,
        subjectName: subjects.name,
        teacherId: assignments.teacherId,
        teacherName: sql<string>`COALESCE(${teachers.firstName} || ' ' || ${teachers.lastName}, 'Staff')`,
        dueDate: assignments.dueDate,
        maxScore: assignments.maxScore,
        attachmentName: assignments.attachmentName,
        status: assignments.status,
        createdAt: assignments.createdAt,
        submissionCount: sql<number>`(SELECT COUNT(*)::int FROM assignment_submissions s WHERE s.assignment_id = ${assignments.id} AND s.is_draft = false)`,
        gradedCount: sql<number>`(SELECT COUNT(*)::int FROM assignment_submissions s WHERE s.assignment_id = ${assignments.id} AND s.status = 'graded')`,
        releasedCount: sql<number>`(SELECT COUNT(*)::int FROM assignment_submissions s WHERE s.assignment_id = ${assignments.id} AND s.grade_released = true)`,
      })
      .from(assignments)
      .innerJoin(schoolClasses, eq(assignments.classId, schoolClasses.id))
      .innerJoin(subjects, eq(assignments.subjectId, subjects.id))
      .leftJoin(teachers, eq(assignments.teacherId, teachers.id))
      .orderBy(desc(assignments.dueDate), desc(assignments.createdAt));

    return rows;
  });
}

export async function getAssignmentSubmissionsForDirector(
  actor: PortalDbUser,
  assignmentId: number
) {
  return runDirectorRead(actor, async (tx) => {
    const [assignmentRow] = await tx
      .select({
        id: assignments.id,
        title: assignments.title,
        instructions: assignments.instructions,
        classId: assignments.classId,
        className: schoolClasses.name,
        arm: schoolClasses.arm,
        subjectName: subjects.name,
        teacherName: sql<string>`COALESCE(${teachers.firstName} || ' ' || ${teachers.lastName}, 'Staff')`,
        dueDate: assignments.dueDate,
        maxScore: assignments.maxScore,
        attachmentName: assignments.attachmentName,
      })
      .from(assignments)
      .innerJoin(schoolClasses, eq(assignments.classId, schoolClasses.id))
      .innerJoin(subjects, eq(assignments.subjectId, subjects.id))
      .leftJoin(teachers, eq(assignments.teacherId, teachers.id))
      .where(eq(assignments.id, assignmentId))
      .limit(1);

    if (!assignmentRow) throw new PortalHttpError(404, 'Assignment not found.');

    const submissions = await tx
      .select({
        id: assignmentSubmissions.id,
        assignmentId: assignmentSubmissions.assignmentId,
        studentId: assignmentSubmissions.studentId,
        studentCode: students.studentCode,
        studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
        submissionText: assignmentSubmissions.submissionText,
        attachmentName: assignmentSubmissions.attachmentName,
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
      .orderBy(asc(students.lastName), asc(students.firstName));

    return { assignment: assignmentRow, submissions };
  });
}

// ============================================================================
// 8. TIMETABLES OVERSIGHT (READ-ONLY, NO MIGRATION WRITES)
// ============================================================================

export async function getTimetableWorkspaceForDirector(
  actor: PortalDbUser,
  requestedClassId?: number
) {
  return runDirectorRead(actor, async (tx) => {
    const allClasses = await tx.select().from(schoolClasses);
    allClasses.sort((a, b) => getOfficialClassOrder(a.name) - getOfficialClassOrder(b.name));

    const [sessions, terms, allSheets, sheetCellCounts, legacyEntries] = await Promise.all([
      tx.select().from(academicSessions).orderBy(desc(academicSessions.id)),
      tx.select().from(academicTerms).orderBy(desc(academicTerms.id)),
      tx
        .select()
        .from(timetableSheets)
        .orderBy(desc(timetableSheets.versionNumber), desc(timetableSheets.updatedAt)),
      tx
        .select({
          sheetId: timetableSheetCells.sheetId,
          lessonCount: sql<number>`count(*) filter (where ${timetableSheetCells.cellType} = 'lesson')::int`,
        })
        .from(timetableSheetCells)
        .groupBy(timetableSheetCells.sheetId),
      tx
        .select({
          id: timetableEntries.id,
          classId: timetableEntries.classId,
          className: schoolClasses.name,
          arm: schoolClasses.arm,
          subjectId: timetableEntries.subjectId,
          subjectName: subjects.name,
          teacherId: timetableEntries.teacherId,
          teacherName: sql<string>`COALESCE(${teachers.firstName} || ' ' || ${teachers.lastName}, 'Unassigned')`,
          dayOfWeek: timetableEntries.dayOfWeek,
          startTime: timetableEntries.startTime,
          endTime: timetableEntries.endTime,
          room: timetableEntries.room,
        })
        .from(timetableEntries)
        .innerJoin(schoolClasses, eq(timetableEntries.classId, schoolClasses.id))
        .innerJoin(subjects, eq(timetableEntries.subjectId, subjects.id))
        .leftJoin(teachers, eq(timetableEntries.teacherId, teachers.id))
        .orderBy(asc(schoolClasses.name), asc(timetableEntries.dayOfWeek), asc(timetableEntries.startTime)),
    ]);

    const currentSession = sessions.find((s) => s.isCurrent) ?? sessions[0] ?? null;
    const currentTerm = terms.find((t) => t.isCurrent) ?? terms[0] ?? null;
    const selectedClass =
      (requestedClassId ? allClasses.find((c) => c.id === requestedClassId) : null) ??
      allClasses[0] ??
      null;

    const countMap = new Map(sheetCellCounts.map((r) => [r.sheetId, r.lessonCount]));

    const classSummaries = allClasses.map((cls) => {
      const classSheets = allSheets.filter((s) => s.classId === cls.id);
      const draft = classSheets.find((s) => s.status === 'draft') ?? null;
      const published = classSheets.find((s) => s.status === 'published') ?? null;
      return {
        classId: cls.id,
        className: cls.name,
        arm: cls.arm,
        hasDraft: Boolean(draft),
        publishedVersion: published?.versionNumber ?? null,
        publishedAt: published?.publishedAt ? published.publishedAt.toISOString() : null,
        lessonCount: published
          ? countMap.get(published.id) ?? 0
          : draft
            ? countMap.get(draft.id) ?? 0
            : 0,
        lastUpdatedAt: (draft ?? published)?.updatedAt?.toISOString() ?? null,
      };
    });

    let draftSheet: TimetableSheetDTO | null = null;
    let publishedSheet: TimetableSheetDTO | null = null;
    let versions: Array<{
      id: number;
      versionNumber: number;
      status: string;
      title: string;
      publishedAt: string | null;
      archivedAt: string | null;
      lessonCount: number;
    }> = [];
    let conflicts: TimetableConflict[] = [];

    if (selectedClass) {
      const selectedSheets = allSheets.filter((s) => s.classId === selectedClass.id);
      const draftRow = selectedSheets.find((s) => s.status === 'draft') ?? null;
      const publishedRow = selectedSheets.find((s) => s.status === 'published') ?? null;

      if (publishedRow) {
        publishedSheet = await hydrateSheetDto(tx, publishedRow);
      }
      if (draftRow) {
        draftSheet = await hydrateSheetDto(tx, draftRow);
      }

      versions = selectedSheets
        .filter((s) => s.status === 'published' || s.status === 'archived')
        .sort((a, b) => b.versionNumber - a.versionNumber)
        .map((s) => ({
          id: s.id,
          versionNumber: s.versionNumber,
          status: s.status,
          title: s.title,
          publishedAt: s.publishedAt ? s.publishedAt.toISOString() : null,
          archivedAt: s.archivedAt ? s.archivedAt.toISOString() : null,
          lessonCount: countMap.get(s.id) ?? 0,
        }));

      const sheetToValidate =
        draftSheet ??
        publishedSheet ??
        ({
          id: null,
          classId: selectedClass.id,
          className: selectedClass.name,
          arm: selectedClass.arm,
          sessionId: currentSession?.id ?? null,
          sessionName: currentSession?.name ?? null,
          termId: currentTerm?.id ?? null,
          termName: currentTerm?.name ?? null,
          status: 'draft',
          versionNumber: 1,
          isDraft: true,
          ...createDefaultTimetableTemplate(formatClassLabel(selectedClass.name, selectedClass.arm)),
          notes: null,
          publishedAt: null,
          updatedAt: null,
        } satisfies TimetableSheetDTO);

      if (draftSheet || publishedSheet) {
        conflicts = await validateTimetableSheetInternal(tx, {
          classId: selectedClass.id,
          sessionId: sheetToValidate.sessionId,
          termId: sheetToValidate.termId,
          columns: sheetToValidate.columns,
          rows: sheetToValidate.rows,
          merges: sheetToValidate.merges,
          cells: sheetToValidate.cells,
        });
      }
    }

    return {
      classes: allClasses,
      sessions,
      terms,
      currentSession,
      currentTerm,
      selectedClassId: selectedClass?.id ?? null,
      classSummaries,
      draftSheet,
      publishedSheet,
      versions,
      conflicts,
      legacyEntries,
    };
  });
}

export async function getTimetableVersionForDirector(actor: PortalDbUser, sheetId: number) {
  return runDirectorRead(actor, async (tx) => {
    const [sheetRow] = await tx
      .select()
      .from(timetableSheets)
      .where(eq(timetableSheets.id, sheetId))
      .limit(1);
    if (!sheetRow) return null;
    return hydrateSheetDto(tx, sheetRow);
  });
}

// ============================================================================
// 9. FEES & FINANCIAL RECORDS (READ-ONLY)
// ============================================================================

export async function getFinancialDashboardForDirector(actor: PortalDbUser) {
  return runDirectorRead(actor, async (tx) => {
    const [
      categories,
      structures,
      rawBills,
      rawTransactions,
      allClasses,
      allTerms,
      allSessions,
      activeStudents,
      financialAudits,
    ] = await Promise.all([
      tx.select().from(feeCategories).orderBy(asc(feeCategories.name)),
      tx
        .select({
          id: classFeeStructures.id,
          categoryId: classFeeStructures.categoryId,
          categoryName: feeCategories.name,
          classId: classFeeStructures.classId,
          className: schoolClasses.name,
          arm: schoolClasses.arm,
          sessionId: classFeeStructures.sessionId,
          sessionName: academicSessions.name,
          termId: classFeeStructures.termId,
          termName: academicTerms.name,
          title: classFeeStructures.title,
          description: classFeeStructures.description,
          amount: classFeeStructures.amount,
          dueDate: classFeeStructures.dueDate,
          isCompulsory: classFeeStructures.isCompulsory,
          isActive: classFeeStructures.isActive,
          updatedAt: classFeeStructures.updatedAt,
        })
        .from(classFeeStructures)
        .innerJoin(feeCategories, eq(classFeeStructures.categoryId, feeCategories.id))
        .innerJoin(schoolClasses, eq(classFeeStructures.classId, schoolClasses.id))
        .innerJoin(academicSessions, eq(classFeeStructures.sessionId, academicSessions.id))
        .innerJoin(academicTerms, eq(classFeeStructures.termId, academicTerms.id))
        .orderBy(desc(classFeeStructures.termId), asc(schoolClasses.name), asc(classFeeStructures.title)),
      tx
        .select({
          id: schoolFees.id,
          studentId: schoolFees.studentId,
          studentCode: students.studentCode,
          studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
          classId: students.classId,
          className: schoolClasses.name,
          arm: schoolClasses.arm,
          termId: schoolFees.termId,
          termName: academicTerms.name,
          sessionId: schoolFees.sessionId,
          sessionName: academicSessions.name,
          categoryId: schoolFees.categoryId,
          categoryName: feeCategories.name,
          feeStructureId: schoolFees.feeStructureId,
          title: schoolFees.title,
          description: schoolFees.description,
          amountDue: schoolFees.amountDue,
          amountPaid: schoolFees.amountPaid,
          isCompulsory: schoolFees.isCompulsory,
          status: schoolFees.status,
          dueDate: schoolFees.dueDate,
          createdAt: schoolFees.createdAt,
          updatedAt: schoolFees.updatedAt,
        })
        .from(schoolFees)
        .innerJoin(students, eq(schoolFees.studentId, students.id))
        .leftJoin(schoolClasses, eq(students.classId, schoolClasses.id))
        .leftJoin(academicTerms, eq(schoolFees.termId, academicTerms.id))
        .leftJoin(academicSessions, eq(schoolFees.sessionId, academicSessions.id))
        .leftJoin(feeCategories, eq(schoolFees.categoryId, feeCategories.id))
        .orderBy(desc(schoolFees.createdAt), desc(schoolFees.id)),
      tx
        .select({
          id: paymentTransactions.id,
          feeId: paymentTransactions.feeId,
          studentId: paymentTransactions.studentId,
          studentCode: students.studentCode,
          studentName: sql<string>`${students.firstName} || ' ' || ${students.lastName}`,
          className: schoolClasses.name,
          arm: schoolClasses.arm,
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
        .innerJoin(students, eq(paymentTransactions.studentId, students.id))
        .leftJoin(schoolClasses, eq(students.classId, schoolClasses.id))
        .leftJoin(academicTerms, eq(schoolFees.termId, academicTerms.id))
        .leftJoin(academicSessions, eq(schoolFees.sessionId, academicSessions.id))
        .leftJoin(users, eq(paymentTransactions.recordedByUserId, users.id))
        .orderBy(desc(paymentTransactions.createdAt), desc(paymentTransactions.id)),
      tx.select().from(schoolClasses),
      tx
        .select({
          id: academicTerms.id,
          name: academicTerms.name,
          sessionId: academicTerms.sessionId,
          sessionName: academicSessions.name,
          isCurrent: academicTerms.isCurrent,
        })
        .from(academicTerms)
        .innerJoin(academicSessions, eq(academicTerms.sessionId, academicSessions.id))
        .orderBy(desc(academicTerms.isCurrent), desc(academicTerms.id)),
      tx.select().from(academicSessions).orderBy(desc(academicSessions.isCurrent), desc(academicSessions.id)),
      tx
        .select({
          id: students.id,
          studentCode: students.studentCode,
          firstName: students.firstName,
          lastName: students.lastName,
          classId: students.classId,
          className: schoolClasses.name,
          arm: schoolClasses.arm,
        })
        .from(students)
        .leftJoin(schoolClasses, eq(students.classId, schoolClasses.id))
        .where(eq(students.enrollmentStatus, 'active'))
        .orderBy(asc(students.lastName), asc(students.firstName)),
      tx
        .select({
          id: auditLogs.id,
          actorRole: auditLogs.actorRole,
          actorName: users.displayName,
          action: auditLogs.action,
          targetType: auditLogs.targetType,
          targetId: auditLogs.targetId,
          details: auditLogs.details,
          previousValuesJson: auditLogs.previousValuesJson,
          updatedValuesJson: auditLogs.updatedValuesJson,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorUserId, users.id))
        .where(
          inArray(auditLogs.targetType, [
            'fee_category',
            'class_fee_structure',
            'school_fee',
            'payment_transaction',
          ])
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(80),
    ]);

    const sortedClasses = [...allClasses].sort(
      (a, b) => getOfficialClassOrder(a.name) - getOfficialClassOrder(b.name)
    );

    const bills = rawBills.map((b) => ({
      ...b,
      status: normalizeFeeStatus(b.status),
      balance: Math.max(0, b.amountDue - b.amountPaid),
    }));

    const adjustmentsByParent = new Map<number, number>();
    for (const row of rawTransactions) {
      if (row.transactionType === 'adjustment' && row.parentTransactionId) {
        adjustmentsByParent.set(
          row.parentTransactionId,
          (adjustmentsByParent.get(row.parentTransactionId) ?? 0) + row.amount
        );
      }
    }

    const transactions = rawTransactions.map((t) => {
      const adj = t.transactionType === 'payment' ? adjustmentsByParent.get(t.id) ?? 0 : 0;
      const effectiveAmount =
        t.transactionType === 'payment'
          ? t.status === 'reversed'
            ? 0
            : t.amount + adj
          : t.amount;
      return {
        ...t,
        effectiveAmount,
        feeBalance: Math.max(0, t.feeAmountDue - t.feeAmountPaid),
      };
    });

    const studentMap = new Map<
      number,
      {
        studentId: number;
        studentCode: string;
        studentName: string;
        classLabel: string;
        totalBilled: number;
        totalPaid: number;
        outstandingBalance: number;
        billsCount: number;
      }
    >();
    for (const b of bills) {
      const cur = studentMap.get(b.studentId) ?? {
        studentId: b.studentId,
        studentCode: b.studentCode,
        studentName: b.studentName,
        classLabel: formatClassLabel(b.className, b.arm),
        totalBilled: 0,
        totalPaid: 0,
        outstandingBalance: 0,
        billsCount: 0,
      };
      cur.totalBilled += b.amountDue;
      cur.totalPaid += b.amountPaid;
      cur.outstandingBalance = Math.max(0, cur.totalBilled - cur.totalPaid);
      cur.billsCount += 1;
      studentMap.set(b.studentId, cur);
    }

    const classMap = new Map<
      string,
      {
        classLabel: string;
        totalBilled: number;
        totalPaid: number;
        outstandingBalance: number;
        paidBills: number;
        totalBills: number;
      }
    >();
    for (const b of bills) {
      const key = formatClassLabel(b.className, b.arm);
      const cur = classMap.get(key) ?? {
        classLabel: key,
        totalBilled: 0,
        totalPaid: 0,
        outstandingBalance: 0,
        paidBills: 0,
        totalBills: 0,
      };
      cur.totalBilled += b.amountDue;
      cur.totalPaid += b.amountPaid;
      cur.outstandingBalance = Math.max(0, cur.totalBilled - cur.totalPaid);
      cur.totalBills += 1;
      if (b.status === 'paid') cur.paidBills += 1;
      classMap.set(key, cur);
    }

    const totalBilled = bills.reduce((sum, b) => sum + b.amountDue, 0);
    const totalCollected = bills.reduce((sum, b) => sum + b.amountPaid, 0);
    const totalOutstanding = Math.max(0, totalBilled - totalCollected);

    return {
      totals: {
        totalBilled,
        totalCollected,
        totalOutstanding,
        collectionRatePercent:
          totalBilled > 0 ? Math.round((totalCollected / totalBilled) * 1000) / 10 : 0,
        totalBillsCount: bills.length,
        paidCount: bills.filter((b) => b.status === 'paid').length,
        partialCount: bills.filter((b) => b.status === 'partially_paid').length,
        unpaidCount: bills.filter((b) => b.status === 'unpaid').length,
        transactionsCount: transactions.filter((t) => t.transactionType === 'payment').length,
        reversedCount: transactions.filter(
          (t) => t.transactionType === 'payment' && t.status === 'reversed'
        ).length,
      },
      categories,
      structures,
      bills,
      transactions,
      studentSummaries: Array.from(studentMap.values()),
      classSummaries: Array.from(classMap.values()),
      classes: sortedClasses,
      terms: allTerms,
      sessions: allSessions,
      students: activeStudents,
      financialAudits,
    };
  });
}

// ============================================================================
// 10. COMMUNICATIONS, MEDIA, DOCUMENTS, SETTINGS & CONFIGURATION
// ============================================================================

export async function getContentAndSettingsForDirector(actor: PortalDbUser) {
  return runDirectorRead(actor, async (tx) => {
    const [
      announcementRows,
      galleryRows,
      documentRows,
      notificationRows,
      admissionRows,
      enquiryRows,
      [infoRow],
      pageImgRows,
      [geoRow],
      gradingRows,
      componentRows,
      sessions,
      terms,
    ] = await Promise.all([
      tx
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
          hasImage: sql<boolean>`(${announcements.imageData} IS NOT NULL)`,
          isBanner: announcements.isBanner,
          isPublished: announcements.isPublished,
          publishedAt: announcements.publishedAt,
          createdAt: announcements.createdAt,
          updatedAt: announcements.updatedAt,
        })
        .from(announcements)
        .orderBy(desc(announcements.publishedAt), desc(announcements.id)),
      tx
        .select({
          id: galleryItems.id,
          title: galleryItems.title,
          caption: galleryItems.caption,
          category: galleryItems.category,
          imageUrl: galleryItems.imageUrl,
          hasImageData: sql<boolean>`(${galleryItems.imageData} IS NOT NULL)`,
          displayOrder: galleryItems.displayOrder,
          isPublished: galleryItems.isPublished,
          createdAt: galleryItems.createdAt,
          updatedAt: galleryItems.updatedAt,
        })
        .from(galleryItems)
        .orderBy(asc(galleryItems.displayOrder), asc(galleryItems.id)),
      tx
        .select({
          id: schoolDocuments.id,
          slug: schoolDocuments.slug,
          title: schoolDocuments.title,
          description: schoolDocuments.description,
          category: schoolDocuments.category,
          audience: schoolDocuments.audience,
          fileSizeLabel: schoolDocuments.fileSizeLabel,
          contentSummary: schoolDocuments.contentSummary,
          hasPdf: sql<boolean>`(${schoolDocuments.pdfData} IS NOT NULL)`,
          pdfFilename: schoolDocuments.pdfFilename,
          publishedAt: schoolDocuments.publishedAt,
          isPublished: schoolDocuments.isPublished,
          createdAt: schoolDocuments.createdAt,
        })
        .from(schoolDocuments)
        .orderBy(asc(schoolDocuments.id)),
      tx
        .select({
          id: notifications.id,
          recipientUserId: notifications.recipientUserId,
          recipientRole: notifications.recipientRole,
          classId: notifications.classId,
          targetClassIdsJson: notifications.targetClassIdsJson,
          title: notifications.title,
          message: notifications.message,
          isRead: notifications.isRead,
          createdByName: users.displayName,
          createdAt: notifications.createdAt,
        })
        .from(notifications)
        .leftJoin(users, eq(notifications.createdByUserId, users.id))
        .orderBy(desc(notifications.createdAt))
        .limit(100),
      tx.select().from(admissionApplications).orderBy(desc(admissionApplications.createdAt)),
      tx.select().from(contactEnquiries).orderBy(desc(contactEnquiries.createdAt)),
      tx.select().from(schoolInfo).where(eq(schoolInfo.key, 'primary')).limit(1),
      tx
        .select({
          slotKey: pageImages.slotKey,
          pageName: pageImages.pageName,
          label: pageImages.label,
          altText: pageImages.altText,
          updatedAt: pageImages.updatedAt,
        })
        .from(pageImages),
      tx.select().from(geofenceSettings).where(eq(geofenceSettings.key, 'primary')).limit(1),
      tx
        .select()
        .from(gradingScales)
        .orderBy(asc(gradingScales.displayOrder), desc(gradingScales.minScore)),
      tx
        .select()
        .from(assessmentComponents)
        .orderBy(asc(assessmentComponents.displayOrder), asc(assessmentComponents.id)),
      tx.select().from(academicSessions).orderBy(desc(academicSessions.isCurrent), desc(academicSessions.id)),
      tx.select().from(academicTerms).orderBy(desc(academicTerms.isCurrent), asc(academicTerms.id)),
    ]);

    const pageImgMap = new Map(pageImgRows.map((p) => [p.slotKey, p]));
    const pageImageSlots = PUBLIC_PAGE_IMAGE_SLOTS.map((slot) => {
      const override = pageImgMap.get(slot.slotKey);
      return {
        ...slot,
        hasCustomUpload: Boolean(override),
        altText: override?.altText ?? slot.defaultAlt,
        imageUrl: override
          ? `/api/page-images/${slot.slotKey}?v=${new Date(override.updatedAt).getTime()}`
          : null,
        updatedAt: override?.updatedAt ?? null,
      };
    });

    const sessionMap = new Map(sessions.map((s) => [s.id, s.name]));

    return {
      announcements: announcementRows.map((a) => ({
        ...a,
        imageUrl: a.hasImage
          ? `/api/announcements/${a.id}/image?v=${new Date(a.updatedAt).getTime()}`
          : null,
      })),
      gallery: galleryRows.map((g) => ({
        ...g,
        imageUrl: g.hasImageData
          ? `/api/gallery/${g.id}/image?v=${new Date(g.updatedAt).getTime()}`
          : g.imageUrl,
      })),
      documents: documentRows,
      notifications: notificationRows,
      admissions: admissionRows,
      enquiries: enquiryRows,
      schoolInfo: infoRow
        ? {
            ...infoRow,
            logoUrl: infoRow.logoData
              ? `/api/school/logo?v=${new Date(infoRow.updatedAt).getTime()}`
              : null,
            logoData: undefined,
          }
        : null,
      pageImageSlots,
      geofence: {
        latitude: geoRow?.latitude ?? 7.1608,
        longitude: geoRow?.longitude ?? 3.35,
        radiusMeters: geoRow?.radiusMeters ?? 250,
        resumptionTime: geoRow?.resumptionTime ?? '07:45',
        closingTime: geoRow?.closingTime ?? '15:30',
        gracePeriodMinutes: ATTENDANCE_GRACE_PERIOD_MINUTES,
      },
      gradingScales: gradingRows,
      assessmentComponents: componentRows,
      sessions,
      terms: terms.map((t) => ({
        ...t,
        sessionName: sessionMap.get(t.sessionId) ?? null,
      })),
    };
  });
}

// ============================================================================
// 11. REPORTS & ANALYTICS
// ============================================================================

export async function getReportsAnalyticsForDirector(
  actor: PortalDbUser,
  filters?: { sessionId?: number; termId?: number; classId?: number }
) {
  return runDirectorRead(actor, async (tx) => {
    const [
      classRows,
      studentRows,
      resultRows,
      studentAttRows,
      teacherAttRows,
      feeRows,
      txRows,
      promoRows,
      sessions,
      terms,
    ] = await Promise.all([
      tx.select().from(schoolClasses),
      tx.select().from(students),
      tx
        .select({
          id: assessmentResults.id,
          classId: assessmentResults.classId,
          subjectId: assessmentResults.subjectId,
          subjectName: sql<string>`COALESCE(${assessmentResults.subjectNameSnapshot}, ${subjects.name})`,
          termId: assessmentResults.termId,
          sessionId: academicTerms.sessionId,
          totalScore: assessmentResults.totalScore,
          grade: assessmentResults.grade,
          status: assessmentResults.status,
        })
        .from(assessmentResults)
        .innerJoin(subjects, eq(assessmentResults.subjectId, subjects.id))
        .innerJoin(academicTerms, eq(assessmentResults.termId, academicTerms.id)),
      tx.select().from(studentAttendance),
      tx.select().from(teacherAttendance),
      tx.select().from(schoolFees),
      tx.select().from(paymentTransactions),
      tx.select().from(studentPromotions),
      tx.select().from(academicSessions).orderBy(desc(academicSessions.isCurrent), desc(academicSessions.id)),
      tx.select().from(academicTerms).orderBy(desc(academicTerms.isCurrent), asc(academicTerms.id)),
    ]);

    const sortedClasses = [...classRows].sort(
      (a, b) => getOfficialClassOrder(a.name) - getOfficialClassOrder(b.name)
    );

    const filteredResults = resultRows.filter((r) => {
      if (filters?.sessionId && r.sessionId !== filters.sessionId) return false;
      if (filters?.termId && r.termId !== filters.termId) return false;
      if (filters?.classId && r.classId !== filters.classId) return false;
      return true;
    });

    const filteredFees = feeRows.filter((f) => {
      if (filters?.sessionId && f.sessionId !== filters.sessionId) return false;
      if (filters?.termId && f.termId !== filters.termId) return false;
      if (filters?.classId) {
        const st = studentRows.find((s) => s.id === f.studentId);
        if (st?.classId !== filters.classId) return false;
      }
      return true;
    });

    const classAnalytics = sortedClasses.map((cls) => {
      const clsStudents = studentRows.filter((s) => s.classId === cls.id);
      const clsStudentIds = new Set(clsStudents.map((s) => s.id));
      const clsResults = filteredResults.filter((r) => r.classId === cls.id);
      const publishedRes = clsResults.filter(
        (r) => r.status === 'published' || r.status === 'approved'
      );
      const avgScore =
        publishedRes.length > 0
          ? Math.round(
              (publishedRes.reduce((s, r) => s + r.totalScore, 0) / publishedRes.length) * 10
            ) / 10
          : null;
      const passRate =
        publishedRes.length > 0
          ? Math.round(
              (publishedRes.filter((r) => r.totalScore >= 40).length / publishedRes.length) * 1000
            ) / 10
          : null;

      const clsAtt = studentAttRows.filter((a) => a.classId === cls.id);
      const attPresent = clsAtt.filter((a) => a.status === 'present' || a.status === 'late').length;
      const attRate =
        clsAtt.length > 0 ? Math.round((attPresent / clsAtt.length) * 1000) / 10 : null;

      const clsFees = filteredFees.filter((f) => clsStudentIds.has(f.studentId));
      const billed = clsFees.reduce((s, f) => s + f.amountDue, 0);
      const paid = clsFees.reduce((s, f) => s + f.amountPaid, 0);

      return {
        classId: cls.id,
        className: cls.name,
        section: cls.section,
        activeStudents: clsStudents.filter((s) => s.enrollmentStatus === 'active').length,
        publishedResultsCount: publishedRes.length,
        unpublishedResultsCount: clsResults.length - publishedRes.length,
        averageScore: avgScore,
        passRatePercent: passRate,
        attendanceMarksCount: clsAtt.length,
        attendanceRatePercent: attRate,
        totalBilled: billed,
        totalPaid: paid,
        outstandingBalance: Math.max(0, billed - paid),
        collectionRatePercent: billed > 0 ? Math.round((paid / billed) * 1000) / 10 : null,
      };
    });

    // Subject performance breakdown
    const subjMap = new Map<
      string,
      { subjectName: string; count: number; totalScore: number; passCount: number; distinctionCount: number }
    >();
    for (const r of filteredResults.filter(
      (x) => x.status === 'published' || x.status === 'approved'
    )) {
      const cur = subjMap.get(r.subjectName) ?? {
        subjectName: r.subjectName,
        count: 0,
        totalScore: 0,
        passCount: 0,
        distinctionCount: 0,
      };
      cur.count += 1;
      cur.totalScore += r.totalScore;
      if (r.totalScore >= 40) cur.passCount += 1;
      if (r.totalScore >= 70) cur.distinctionCount += 1;
      subjMap.set(r.subjectName, cur);
    }

    const subjectAnalytics = Array.from(subjMap.values())
      .map((s) => ({
        subjectName: s.subjectName,
        resultsCount: s.count,
        averageScore: Math.round((s.totalScore / s.count) * 10) / 10,
        passRatePercent: Math.round((s.passCount / s.count) * 1000) / 10,
        distinctionCount: s.distinctionCount,
      }))
      .sort((a, b) => b.averageScore - a.averageScore);

    // Payment methods breakdown
    const methodMap = new Map<string, { method: string; count: number; amount: number }>();
    for (const t of txRows) {
      if (t.transactionType !== 'payment' || t.status === 'reversed') continue;
      const cur = methodMap.get(t.paymentMethod) ?? {
        method: t.paymentMethod,
        count: 0,
        amount: 0,
      };
      cur.count += 1;
      cur.amount += t.amount;
      methodMap.set(t.paymentMethod, cur);
    }

    const promoSummary = {
      promoted: promoRows.filter((p) => p.action === 'promoted').length,
      repeated: promoRows.filter((p) => p.action === 'repeated').length,
      demoted: promoRows.filter((p) => p.action === 'demoted').length,
      graduated: promoRows.filter((p) => p.action === 'graduated').length,
      total: promoRows.length,
    };

    const totalTeacherCheckins = teacherAttRows.length;
    const teacherLateCheckins = teacherAttRows.filter((a) => a.isLate).length;

    return {
      sessions,
      terms,
      classes: sortedClasses,
      classAnalytics,
      subjectAnalytics,
      paymentMethods: Array.from(methodMap.values()),
      teacherAttendanceSummary: {
        totalCheckins: totalTeacherCheckins,
        onTimeCheckins: totalTeacherCheckins - teacherLateCheckins,
        lateCheckins: teacherLateCheckins,
        punctualityRatePercent:
          totalTeacherCheckins > 0
            ? Math.round(
                ((totalTeacherCheckins - teacherLateCheckins) / totalTeacherCheckins) * 1000
              ) / 10
            : null,
      },
      promotionSummary: promoSummary,
    };
  });
}

// ============================================================================
// 12. AUDIT LOGS & ACTIVITY MONITORING
// ============================================================================

export interface DirectorAuditLogFilter {
  search?: string;
  actorRole?: string;
  targetType?: string;
  action?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export async function listAuditLogsForDirector(
  actor: PortalDbUser,
  filter: DirectorAuditLogFilter = {}
) {
  return runDirectorRead(actor, async (tx) => {
    const conditions = [];

    if (filter.actorRole && filter.actorRole !== 'all') {
      conditions.push(eq(auditLogs.actorRole, filter.actorRole));
    }
    if (filter.targetType && filter.targetType !== 'all') {
      conditions.push(eq(auditLogs.targetType, filter.targetType));
    }
    if (filter.action && filter.action !== 'all') {
      conditions.push(eq(auditLogs.action, filter.action));
    }
    if (filter.status && filter.status !== 'all') {
      conditions.push(eq(auditLogs.status, filter.status));
    }
    if (filter.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(filter.dateFrom)) {
      conditions.push(gte(auditLogs.createdAt, new Date(`${filter.dateFrom}T00:00:00.000Z`)));
    }
    if (filter.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(filter.dateTo)) {
      conditions.push(lte(auditLogs.createdAt, new Date(`${filter.dateTo}T23:59:59.999Z`)));
    }
    if (filter.search && filter.search.trim()) {
      const q = `%${filter.search.trim()}%`;
      conditions.push(
        or(
          ilike(auditLogs.action, q),
          ilike(auditLogs.targetType, q),
          ilike(auditLogs.targetId, q),
          ilike(auditLogs.details, q),
          ilike(auditLogs.failureReason, q),
          ilike(users.displayName, q),
          ilike(users.portalId, q)
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const limit = Math.min(250, Math.max(10, Number(filter.limit) || 100));
    const offset = Math.max(0, Number(filter.offset) || 0);

    const [rows, totalRow, distinctActions, distinctTargets, distinctRoles] = await Promise.all([
      tx
        .select({
          id: auditLogs.id,
          actorUserId: auditLogs.actorUserId,
          actorRole: auditLogs.actorRole,
          actorName: users.displayName,
          actorPortalId: users.portalId,
          action: auditLogs.action,
          targetType: auditLogs.targetType,
          targetId: auditLogs.targetId,
          details: auditLogs.details,
          previousValuesJson: auditLogs.previousValuesJson,
          updatedValuesJson: auditLogs.updatedValuesJson,
          status: auditLogs.status,
          failureReason: auditLogs.failureReason,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorUserId, users.id))
        .where(whereClause)
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(limit)
        .offset(offset),
      tx
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorUserId, users.id))
        .where(whereClause),
      tx
        .selectDistinct({ action: auditLogs.action })
        .from(auditLogs)
        .orderBy(asc(auditLogs.action)),
      tx
        .selectDistinct({ targetType: auditLogs.targetType })
        .from(auditLogs)
        .orderBy(asc(auditLogs.targetType)),
      tx
        .selectDistinct({ actorRole: auditLogs.actorRole })
        .from(auditLogs)
        .orderBy(asc(auditLogs.actorRole)),
    ]);

    return {
      logs: rows.map((r) => ({
        ...r,
        previousValues: parseJsonSafe<unknown>(r.previousValuesJson, null),
        updatedValues: parseJsonSafe<unknown>(r.updatedValuesJson, null),
      })),
      totalCount: totalRow[0]?.count ?? 0,
      filters: {
        actions: distinctActions.map((d) => d.action),
        targetTypes: distinctTargets.map((d) => d.targetType),
        roles: distinctRoles.map((d) => d.actorRole),
      },
    };
  });
}
