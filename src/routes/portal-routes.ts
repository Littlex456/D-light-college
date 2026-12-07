import { Request, Response, Router } from 'express';
import {
  assignSubjectToClassByPrincipal,
  closeTermByPrincipal,
  createAssignmentWithAttachmentByTeacher,
  createMultiClassNotificationByPrincipal,
  createTermByPrincipal,
  deleteAssignmentByTeacher,
  deleteSubjectByPrincipal,
  executePromotionByPrincipal,
  getAssignmentAttachmentForPortal,
  getClassRosterByPrincipal,
  getGeofenceSettingsByPrincipal,
  getGradingAndAssessmentConfig,
  getHistoricalRecordsByPrincipal,
  getNotificationsForUser,
  getSubmissionAttachmentForPortal,
  getTeacherAttendanceReportByPrincipal,
  gpsCheckInTeacher,
  gpsCheckOutTeacher,
  gradeSubmissionWithReleaseByTeacher,
  listPromotionHistoryByPrincipal,
  listResultAuditHistoryByPrincipal,
  listResultAuditHistoryByTeacher,
  markAllNotificationsReadForUser,
  markNotificationReadForUser,
  previewPromotionByPrincipal,
  previewTeacherGpsDiagnostics,
  publishResultsByTeacher,
  recordTeacherClientGpsFailure,
  removeSubjectFromClassByPrincipal,
  saveAssessmentStructureByPrincipal,
  saveDynamicResultByTeacher,
  saveGradingScaleByPrincipal,
  saveTimetableEntryWithConflictCheck,
  submitAssignmentWithFileByStudent,
  toggleSubmissionGradeReleaseByTeacher,
  updateAssignmentByTeacher,
  updateClassByPrincipal,
  updateClassSubjectByPrincipal,
  updateGeofenceSettingsByPrincipal,
  updateSessionByPrincipal,
  updateSubjectByPrincipal,
  updateTermDatesByPrincipal,
  uploadStudentPhotoByPrincipal,
} from '../db/phase3-queries.ts';
import { getLagosDateString } from '../lib/time-utils.ts';
import {
  ALLOWED_PAYMENT_METHODS,
  adjustPaymentTransactionByPrincipal,
  createFeeCategoryByPrincipal,
  createClassFeeStructureByPrincipal,
  createGalleryBatchByPrincipal,
  createIndividualStudentBillByPrincipal,
  createOrUploadDocumentByPrincipal,
  deleteClassFeeStructureByPrincipal,
  deleteFeeCategoryByPrincipal,
  deletePageImageByPrincipal,
  downloadDocumentForPortal,
  generateClassBillsByPrincipal,
  getPrincipalFinancialDashboard,
  getReceiptByNumberForPortal,
  listClassFeeStructuresByPrincipal,
  listFeeCategoriesByPrincipal,
  listPageImagesForPrincipal,
  recordManualPaymentByPrincipal,
  removeSchoolLogoByPrincipal,
  reversePaymentTransactionByPrincipal,
  updateClassFeeStructureByPrincipal,
  updateDocumentByPrincipal,
  updateFeeCategoryByPrincipal,
  updateSchoolLogoByPrincipal,
  upsertPageImageByPrincipal,
} from '../db/phase4-queries.ts';
import {
  PortalHttpError,
  assignTeacherByPrincipal,
  authenticatePortalCredentials,
  authenticatePrincipalGoogle,
  changePortalPassword,
  createClassAnnouncementByTeacher,
  createClassByPrincipal,
  createSessionByPrincipal,
  createSubjectByPrincipal,
  deleteDocumentByPrincipal,
  deleteTimetableEntryByPrincipal,
  endTeacherAssignmentByPrincipal,
  getAssignmentSubmissionsForTeacher,
  getAttendanceOversightByPrincipal,
  getPrincipalOverview,
  getStudentDashboardData,
  getStudentDirectories,
  getStudentTermReportCardByPrincipal,
  getTeacherClassAttendance,
  getTeacherClassStudents,
  getTeacherDashboardData,
  getTeacherResultsForClassSubject,
  listAssignmentsOversightByPrincipal,
  listClassesAndSubjectsByPrincipal,
  listContentForPrincipal,
  listFeesByPrincipal,
  listResultsOversightByPrincipal,
  listStudentsByPrincipal,
  listTeachersByPrincipal,
  listTimetablesByPrincipal,
  logoutPortalUser,
  markStudentAttendanceByTeacher,
  registerStudentByPrincipal,
  registerTeacherByPrincipal,
  resetUserTempPasswordByPrincipal,
  savePrincipalReportRemarkByPrincipal,
  setCurrentTermByPrincipal,
  updateAdmissionStatusByPrincipal,
  updateEnquiryStatusByPrincipal,
  updateStudentByPrincipal,
  updateTeacherByPrincipal,
} from '../db/portal-queries.ts';
import {
  createAnnouncementByPrincipal,
  createGalleryItemByPrincipal,
  deleteAnnouncementByPrincipal,
  deleteGalleryItemByPrincipal,
  updateAnnouncementByPrincipal,
  updateGalleryItemByPrincipal,
  updateSchoolInfoByPrincipal,
} from '../db/queries.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { checkRateLimit, validateNewPasswordStrength } from '../lib/portal-auth.ts';
import {
  deletePushSubscriptionForUser,
  getPushConfigForUser,
  updatePushPreferencesForUser,
  upsertPushSubscriptionForUser,
} from '../lib/push-notifications.ts';
import {
  AuthRequest,
  requirePasswordChanged,
  requirePortalAuth,
  requireRole,
} from '../middleware/auth.ts';
import {
  getPrincipalTimetableWorkspace,
  getTimetableVersionByPrincipal,
  publishTimetableByPrincipal,
  restoreTimetableVersionToDraftByPrincipal,
  saveTimetableDraftByPrincipal,
  validateTimetableDraftPayloadByPrincipal,
} from '../db/timetable-queries.ts';
import {
  buildClassTimetableXlsxBuffer,
  buildTeacherTimetableXlsxBuffer,
  parseTimetableXlsxBuffer,
} from '../lib/timetable-xlsx.ts';
import { formatClassLabel } from '../lib/academic-helpers.ts';
import { createDefaultTimetableTemplate } from '../lib/timetable-types.ts';
import { AnnouncementPriority, GalleryCategory } from '../types/school.ts';
import {
  getAcademicsForDirector,
  getAssignmentSubmissionsForDirector,
  getAssignmentsOversightForDirector,
  getAttendanceOversightForDirector,
  getClassRosterForDirector,
  getContentAndSettingsForDirector,
  getDirectorOverview,
  getFinancialDashboardForDirector,
  getReportsAnalyticsForDirector,
  getResultsOversightForDirector,
  getStudentDetailForDirector,
  getTeacherDetailForDirector,
  getTimetableVersionForDirector,
  getTimetableWorkspaceForDirector,
  listAuditLogsForDirector,
  listStudentsForDirector,
  listTeachersForDirector,
} from '../db/director-queries.ts';

const ALLOWED_GALLERY_CATEGORIES: Exclude<GalleryCategory, 'All'>[] = [
  'Campus',
  'Junior Secondary',
  'Senior Secondary',
  'STEM & Labs',
];
const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function cleanString(value: unknown, maxLength = 300): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function handlePortalError(res: Response, error: unknown, fallbackMessage: string) {
  if (error instanceof PortalHttpError) {
    return res.status(error.status).json({
      error: error.message,
      ...(error.code ? { code: error.code } : {}),
      ...(error.details !== undefined ? { details: error.details } : {}),
    });
  }
  console.error(fallbackMessage, error);
  return res.status(500).json({ error: fallbackMessage });
}

export function createPortalRouter(): Router {
  const router = Router();

  // ============================================================================
  // AUTHENTICATION ROUTES
  // ============================================================================

  router.post('/auth/login', async (req: Request, res: Response) => {
    const clientIp = getClientIp(req);
    const rateCheck = checkRateLimit(`login:${clientIp}`, 15, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return res.status(429).json({
        error: `Too many login requests. Please wait ${rateCheck.retryAfterSeconds} seconds before trying again.`,
      });
    }

    const identifier = cleanString(req.body?.identifier, 120);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const preferredRoles = Array.isArray(req.body?.preferredRoles)
      ? req.body.preferredRoles.filter(
          (r: unknown): r is 'director' | 'principal' | 'teacher' | 'student' =>
            r === 'director' || r === 'principal' || r === 'teacher' || r === 'student'
        )
      : undefined;

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Portal ID/email and password are required.' });
    }

    try {
      const result = await authenticatePortalCredentials(
        identifier,
        password,
        clientIp,
        preferredRoles
      );
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to sign in right now.');
    }
  });

  router.post('/auth/principal-google', async (req: Request, res: Response) => {
    const clientIp = getClientIp(req);
    const rateCheck = checkRateLimit(`pgoogle:${clientIp}`, 15, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return res.status(429).json({ error: 'Too many sign-in attempts. Please wait a moment.' });
    }

    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      return res.status(400).json({ error: 'Google verification token is required.' });
    }

    try {
      let decoded;
      try {
        decoded = await adminAuth.verifyIdToken(idToken);
      } catch (verifyErr) {
        console.error('Firebase ID token verification failed:', verifyErr);
        return res.status(401).json({
          error:
            'Google verification token expired or invalid. Please try again or sign in with your Principal ID (PR-PRINCIPAL) and password.',
        });
      }
      if (!decoded.email) {
        return res.status(400).json({ error: 'Google account email not available.' });
      }
      const result = await authenticatePrincipalGoogle(
        decoded.email,
        decoded.uid,
        decoded.name
      );
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Google Principal verification failed.');
    }
  });

  router.get('/auth/me', requirePortalAuth, (req: AuthRequest, res: Response) => {
    const u = req.dbUser!;
    return res.json({
      user: {
        id: u.id,
        uid: u.uid,
        portalId: u.portalId,
        email: u.email,
        displayName: u.displayName,
        role: u.role,
        mustChangePassword: u.mustChangePassword,
      },
    });
  });

  router.post('/auth/change-password', requirePortalAuth, async (req: AuthRequest, res: Response) => {
    const clientIp = getClientIp(req);
    const rateCheck = checkRateLimit(`pwchange:${req.dbUser!.id}:${clientIp}`, 10, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return res.status(429).json({ error: 'Too many password update attempts. Please wait.' });
    }

    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    const strengthError = validateNewPasswordStrength(newPassword);
    if (strengthError) {
      return res.status(400).json({ error: strengthError });
    }

    if (currentPassword && currentPassword === newPassword) {
      return res.status(400).json({
        error: 'Your new password must be different from your temporary password.',
      });
    }

    try {
      const result = await changePortalPassword(req.dbUser!, currentPassword, newPassword);
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update password.');
    }
  });

  router.post('/auth/logout', requirePortalAuth, async (req: AuthRequest, res: Response) => {
    try {
      await logoutPortalUser(req.dbUser!);
      return res.json({ ok: true });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to log out.');
    }
  });

  // ============================================================================
  // PRINCIPAL PORTAL ROUTES
  // ============================================================================
  const principalGuard = [requirePortalAuth, requirePasswordChanged, requireRole('principal')];

  router.get('/principal/overview', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await getPrincipalOverview(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load principal overview.');
    }
  });

  router.patch('/principal/admissions/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    const status = cleanString(req.body?.status, 40);
    if (!Number.isInteger(id) || id <= 0 || !['submitted', 'under_review', 'admitted', 'waitlisted'].includes(status)) {
      return res.status(400).json({ error: 'Invalid admission status update.' });
    }
    try {
      const updated = await updateAdmissionStatusByPrincipal(req.dbUser!, id, status);
      if (!updated) return res.status(404).json({ error: 'Application not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update admission status.');
    }
  });

  router.patch('/principal/enquiries/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    const status = cleanString(req.body?.status, 40);
    if (!Number.isInteger(id) || id <= 0 || !['new', 'in_progress', 'resolved'].includes(status)) {
      return res.status(400).json({ error: 'Invalid enquiry status update.' });
    }
    try {
      const updated = await updateEnquiryStatusByPrincipal(req.dbUser!, id, status);
      if (!updated) return res.status(404).json({ error: 'Enquiry not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update enquiry status.');
    }
  });

  router.get('/principal/students', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const list = await listStudentsByPrincipal(req.dbUser!);
      return res.json({ students: list });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load students.');
    }
  });

  router.post('/principal/students', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const body = req.body ?? {};
    const firstName = cleanString(body.firstName, 80);
    const middleName = cleanString(body.middleName, 80);
    const lastName = cleanString(body.lastName, 80);
    const gender = cleanString(body.gender, 20);
    const dateOfBirth = cleanString(body.dateOfBirth, 20);
    const classId = body.classId ? Number(body.classId) : null;
    const guardianName = cleanString(body.guardianName, 120);
    const guardianPhone = cleanString(body.guardianPhone, 30);
    const residentialAddress = cleanString(body.residentialAddress, 250);
    const profilePictureUrl = cleanString(body.profilePictureUrl, 500);

    if (
      firstName.length < 2 ||
      lastName.length < 2 ||
      (gender !== 'Male' && gender !== 'Female') ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) ||
      !classId ||
      !Number.isInteger(classId) ||
      classId <= 0 ||
      guardianName.length < 2 ||
      guardianPhone.length < 7
    ) {
      return res.status(400).json({
        error: 'Student first name, surname, gender, valid date of birth, assigned class, guardian name, and phone are required.',
      });
    }

    try {
      const created = await registerStudentByPrincipal(req.dbUser!, {
        firstName,
        middleName: middleName || undefined,
        lastName,
        gender,
        dateOfBirth,
        classId,
        guardianName,
        guardianPhone,
        residentialAddress: residentialAddress || undefined,
        profilePictureUrl: profilePictureUrl || undefined,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to register student.');
    }
  });

  router.put('/principal/students/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }
    const body = req.body ?? {};
    try {
      const updated = await updateStudentByPrincipal(req.dbUser!, id, {
        ...(body.firstName !== undefined ? { firstName: cleanString(body.firstName, 80) } : {}),
        ...(body.middleName !== undefined ? { middleName: cleanString(body.middleName, 80) || null } : {}),
        ...(body.lastName !== undefined ? { lastName: cleanString(body.lastName, 80) } : {}),
        ...(body.gender !== undefined ? { gender: cleanString(body.gender, 20) } : {}),
        ...(body.dateOfBirth !== undefined ? { dateOfBirth: cleanString(body.dateOfBirth, 20) } : {}),
        ...(body.classId !== undefined ? { classId: body.classId ? Number(body.classId) : null } : {}),
        ...(body.guardianName !== undefined ? { guardianName: cleanString(body.guardianName, 120) } : {}),
        ...(body.guardianPhone !== undefined ? { guardianPhone: cleanString(body.guardianPhone, 30) } : {}),
        ...(body.residentialAddress !== undefined ? { residentialAddress: cleanString(body.residentialAddress, 250) || null } : {}),
        ...(body.enrollmentStatus !== undefined ? { enrollmentStatus: cleanString(body.enrollmentStatus, 30) } : {}),
      });
      if (!updated) return res.status(404).json({ error: 'Student not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update student record.');
    }
  });

  router.get('/principal/teachers', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const list = await listTeachersByPrincipal(req.dbUser!);
      return res.json({ teachers: list });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load teachers.');
    }
  });

  router.post('/principal/teachers', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const body = req.body ?? {};
    const firstName = cleanString(body.firstName, 80);
    const lastName = cleanString(body.lastName, 80);
    const gender = cleanString(body.gender, 20);
    const phone = cleanString(body.phone, 30);
    const email = cleanString(body.email, 120);
    const qualification = cleanString(body.qualification, 120);
    const profilePictureUrl = cleanString(body.profilePictureUrl, 500);

    if (firstName.length < 2 || lastName.length < 2 || (gender !== 'Male' && gender !== 'Female')) {
      return res.status(400).json({
        error: 'Teacher first name, surname, and gender are required.',
      });
    }

    try {
      const created = await registerTeacherByPrincipal(req.dbUser!, {
        firstName,
        lastName,
        gender,
        phone: phone || undefined,
        email: email || undefined,
        qualification: qualification || undefined,
        profilePictureUrl: profilePictureUrl || undefined,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to register teacher.');
    }
  });

  router.put('/principal/teachers/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid teacher ID.' });
    }
    const body = req.body ?? {};
    try {
      const updated = await updateTeacherByPrincipal(req.dbUser!, id, {
        ...(body.firstName !== undefined ? { firstName: cleanString(body.firstName, 80) } : {}),
        ...(body.lastName !== undefined ? { lastName: cleanString(body.lastName, 80) } : {}),
        ...(body.gender !== undefined ? { gender: cleanString(body.gender, 20) } : {}),
        ...(body.phone !== undefined ? { phone: cleanString(body.phone, 30) || null } : {}),
        ...(body.email !== undefined ? { email: cleanString(body.email, 120) || null } : {}),
        ...(body.qualification !== undefined ? { qualification: cleanString(body.qualification, 120) || null } : {}),
        ...(body.employmentStatus !== undefined ? { employmentStatus: cleanString(body.employmentStatus, 30) } : {}),
      });
      if (!updated) return res.status(404).json({ error: 'Teacher not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update teacher record.');
    }
  });

  router.post('/principal/users/:id/reset-password', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const targetUserId = Number(req.params.id);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    try {
      const result = await resetUserTempPasswordByPrincipal(req.dbUser!, targetUserId);
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to reset temporary password.');
    }
  });

  router.get('/principal/academics', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await listClassesAndSubjectsByPrincipal(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load classes, subjects, and assignments.');
    }
  });

  router.post('/principal/classes', ...principalGuard, async (_req: AuthRequest, res: Response) => {
    return res.status(400).json({
      error: 'Only the 12 official Junior Secondary and Senior Secondary classes are supported.',
    });
  });

  router.put('/principal/classes/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid class ID.' });
    try {
      const updated = await updateClassByPrincipal(req.dbUser!, id, {
        ...(req.body?.name !== undefined ? { name: cleanString(req.body.name, 60) } : {}),
        ...(req.body?.arm !== undefined ? { arm: cleanString(req.body.arm, 40) } : {}),
        ...(req.body?.section !== undefined ? { section: cleanString(req.body.section, 40) } : {}),
        ...(req.body?.capacity !== undefined ? { capacity: Number(req.body.capacity) } : {}),
        ...(req.body?.classTeacherId !== undefined
          ? { classTeacherId: req.body.classTeacherId ? Number(req.body.classTeacherId) : null }
          : {}),
      });
      if (!updated) return res.status(404).json({ error: 'Class not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update class.');
    }
  });

  router.get('/principal/classes/:id/students', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid class ID.' });
    try {
      const roster = await getClassRosterByPrincipal(req.dbUser!, id);
      return res.json(roster);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load class roster.');
    }
  });

  router.post('/principal/students/:id/photo', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid student ID.' });
    try {
      const updated = await uploadStudentPhotoByPrincipal(req.dbUser!, id, req.body ?? {});
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update student profile picture.');
    }
  });

  router.post('/principal/subjects', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const name = cleanString(req.body?.name, 80);
    const code = cleanString(req.body?.code, 20);
    const section = cleanString(req.body?.section, 40) || 'All';
    const classIds = Array.isArray(req.body?.classIds)
      ? req.body.classIds.map((c: unknown) => Number(c)).filter((n: number) => Number.isInteger(n) && n > 0)
      : undefined;
    const rawSessionId = req.body?.availableFromSessionId;
    const availableFromSessionId =
      rawSessionId === null || rawSessionId === '' || rawSessionId === undefined
        ? null
        : Number(rawSessionId);
    if (
      availableFromSessionId !== null &&
      (!Number.isInteger(availableFromSessionId) || availableFromSessionId <= 0)
    ) {
      return res.status(400).json({ error: 'Invalid academic session selected.' });
    }
    if (!name || !code) {
      return res.status(400).json({ error: 'Subject name and code are required.' });
    }
    try {
      const created = await createSubjectByPrincipal(req.dbUser!, {
        name,
        code,
        section,
        classIds,
        availableFromSessionId,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to create subject.');
    }
  });

  router.put('/principal/subjects/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid subject ID.' });
    try {
      const updated = await updateSubjectByPrincipal(req.dbUser!, id, {
        ...(req.body?.name !== undefined ? { name: cleanString(req.body.name, 80) } : {}),
        ...(req.body?.code !== undefined ? { code: cleanString(req.body.code, 20) } : {}),
        ...(req.body?.section !== undefined ? { section: cleanString(req.body.section, 40) } : {}),
        ...(typeof req.body?.isActive === 'boolean' ? { isActive: req.body.isActive } : {}),
      });
      if (!updated) return res.status(404).json({ error: 'Subject not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update subject.');
    }
  });

  router.delete('/principal/subjects/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid subject ID.' });
    try {
      const deleted = await deleteSubjectByPrincipal(req.dbUser!, id);
      if (!deleted) return res.status(404).json({ error: 'Subject not found.' });
      return res.json(deleted);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to delete subject.');
    }
  });

  router.post('/principal/class-subjects', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.body?.classId);
    const subjectId = Number(req.body?.subjectId);
    const rawSessionId = req.body?.availableFromSessionId;
    const availableFromSessionId =
      rawSessionId === null || rawSessionId === '' || rawSessionId === undefined
        ? null
        : Number(rawSessionId);
    if (!Number.isInteger(classId) || !Number.isInteger(subjectId)) {
      return res.status(400).json({ error: 'Valid classId and subjectId are required.' });
    }
    if (
      availableFromSessionId !== null &&
      (!Number.isInteger(availableFromSessionId) || availableFromSessionId <= 0)
    ) {
      return res.status(400).json({ error: 'Invalid academic session selected.' });
    }
    try {
      const created = await assignSubjectToClassByPrincipal(
        req.dbUser!,
        classId,
        subjectId,
        availableFromSessionId
      );
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to assign subject to class.');
    }
  });

  router.put('/principal/class-subjects/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid mapping ID.' });
    const hasSession = req.body?.availableFromSessionId !== undefined;
    const rawSessionId = req.body?.availableFromSessionId;
    const availableFromSessionId =
      rawSessionId === null || rawSessionId === '' ? null : Number(rawSessionId);
    if (
      hasSession &&
      availableFromSessionId !== null &&
      (!Number.isInteger(availableFromSessionId) || availableFromSessionId <= 0)
    ) {
      return res.status(400).json({ error: 'Invalid academic session selected.' });
    }
    try {
      const updated = await updateClassSubjectByPrincipal(req.dbUser!, id, {
        ...(typeof req.body?.isActive === 'boolean' ? { isActive: req.body.isActive } : {}),
        ...(hasSession ? { availableFromSessionId } : {}),
      });
      if (!updated) return res.status(404).json({ error: 'Class subject mapping not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update class subject configuration.');
    }
  });

  router.delete('/principal/class-subjects/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid mapping ID.' });
    try {
      const deleted = await removeSubjectFromClassByPrincipal(req.dbUser!, id);
      if (!deleted) return res.status(404).json({ error: 'Class subject mapping not found.' });
      return res.json(deleted);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to remove subject from class.');
    }
  });

  router.post('/principal/teacher-assignments', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const teacherId = Number(req.body?.teacherId);
    const classId = Number(req.body?.classId);
    const subjectId = Number(req.body?.subjectId);
    const isClassTeacher = Boolean(req.body?.isClassTeacher);
    if (!Number.isInteger(teacherId) || !Number.isInteger(classId) || !Number.isInteger(subjectId)) {
      return res.status(400).json({ error: 'Valid teacher, class, and subject are required.' });
    }
    try {
      const created = await assignTeacherByPrincipal(req.dbUser!, {
        teacherId,
        classId,
        subjectId,
        isClassTeacher,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to assign teacher.');
    }
  });

  router.delete('/principal/teacher-assignments/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const assignmentId = Number(req.params.id);
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
      return res.status(400).json({ error: 'Invalid assignment ID.' });
    }
    try {
      const updated = await endTeacherAssignmentByPrincipal(req.dbUser!, assignmentId);
      if (!updated) return res.status(404).json({ error: 'Assignment not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to end teacher assignment.');
    }
  });

  router.post('/principal/sessions', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const name = cleanString(req.body?.name, 30);
    const setAsCurrent = Boolean(req.body?.setAsCurrent);
    const startsAt = cleanString(req.body?.startsAt, 20) || undefined;
    const endsAt = cleanString(req.body?.endsAt, 20) || undefined;
    if (!name) return res.status(400).json({ error: 'Academic session name is required.' });
    try {
      const created = await createSessionByPrincipal(req.dbUser!, name, setAsCurrent, startsAt, endsAt);
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to create academic session.');
    }
  });

  router.put('/principal/sessions/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid session ID.' });
    try {
      const updated = await updateSessionByPrincipal(req.dbUser!, id, {
        ...(req.body?.name !== undefined ? { name: cleanString(req.body.name, 30) } : {}),
        ...(req.body?.startsAt !== undefined ? { startsAt: cleanString(req.body.startsAt, 20) || null } : {}),
        ...(req.body?.endsAt !== undefined ? { endsAt: cleanString(req.body.endsAt, 20) || null } : {}),
        ...(typeof req.body?.isCurrent === 'boolean' ? { isCurrent: req.body.isCurrent } : {}),
      });
      if (!updated) return res.status(404).json({ error: 'Session not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update session.');
    }
  });

  router.post('/principal/terms', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const sessionId = Number(req.body?.sessionId);
    const name = cleanString(req.body?.name, 40);
    const startsAt = cleanString(req.body?.startsAt, 20) || undefined;
    const endsAt = cleanString(req.body?.endsAt, 20) || undefined;
    if (!Number.isInteger(sessionId) || !name) {
      return res.status(400).json({ error: 'Session ID and term name are required.' });
    }
    try {
      const created = await createTermByPrincipal(req.dbUser!, { sessionId, name, startsAt, endsAt });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to create term.');
    }
  });

  router.put('/principal/terms/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const termId = Number(req.params.id);
    if (!Number.isInteger(termId) || termId <= 0) return res.status(400).json({ error: 'Invalid term ID.' });
    try {
      const updated = await updateTermDatesByPrincipal(req.dbUser!, termId, {
        ...(req.body?.name !== undefined ? { name: cleanString(req.body.name, 40) } : {}),
        ...(req.body?.startsAt !== undefined ? { startsAt: cleanString(req.body.startsAt, 20) || null } : {}),
        ...(req.body?.endsAt !== undefined ? { endsAt: cleanString(req.body.endsAt, 20) || null } : {}),
      });
      if (!updated) return res.status(404).json({ error: 'Term not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update term dates.');
    }
  });

  router.post('/principal/terms/:id/activate', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const termId = Number(req.params.id);
    if (!Number.isInteger(termId) || termId <= 0) {
      return res.status(400).json({ error: 'Invalid term ID.' });
    }
    try {
      const updated = await setCurrentTermByPrincipal(req.dbUser!, termId);
      if (!updated) return res.status(404).json({ error: 'Term not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to activate term.');
    }
  });

  router.post('/principal/terms/:id/close', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const termId = Number(req.params.id);
    if (!Number.isInteger(termId) || termId <= 0) return res.status(400).json({ error: 'Invalid term ID.' });
    try {
      const updated = await closeTermByPrincipal(req.dbUser!, termId);
      if (!updated) return res.status(404).json({ error: 'Term not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to close term.');
    }
  });

  router.get('/principal/historical-records', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : undefined;
    const termId = req.query.termId ? Number(req.query.termId) : undefined;
    const classId = req.query.classId ? Number(req.query.classId) : undefined;
    try {
      const data = await getHistoricalRecordsByPrincipal(req.dbUser!, { sessionId, termId, classId });
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load historical academic records.');
    }
  });

  // STUDENT PROMOTION
  router.get('/principal/promotions/preview', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const fromSessionId = Number(req.query.fromSessionId);
    const toSessionId = Number(req.query.toSessionId);
    if (!Number.isInteger(fromSessionId) || !Number.isInteger(toSessionId)) {
      return res.status(400).json({ error: 'fromSessionId and toSessionId are required.' });
    }
    try {
      const preview = await previewPromotionByPrincipal(req.dbUser!, fromSessionId, toSessionId);
      return res.json(preview);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to preview promotions.');
    }
  });

  router.post('/principal/promotions/execute', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const fromSessionId = Number(req.body?.fromSessionId);
    const toSessionId = Number(req.body?.toSessionId);
    const notes = cleanString(req.body?.notes, 400);
    const decisions = Array.isArray(req.body?.decisions) ? req.body.decisions : [];
    if (!Number.isInteger(fromSessionId) || !Number.isInteger(toSessionId) || decisions.length === 0) {
      return res.status(400).json({ error: 'Source session, target session, and decisions are required.' });
    }
    try {
      const result = await executePromotionByPrincipal(req.dbUser!, {
        fromSessionId,
        toSessionId,
        notes: notes || undefined,
        decisions: decisions.map((d: Record<string, unknown>) => ({
          studentId: Number(d.studentId),
          action: (['promoted', 'repeated', 'demoted', 'graduated'].includes(String(d.action))
            ? String(d.action)
            : 'promoted') as 'promoted' | 'repeated' | 'demoted' | 'graduated',
          toClassId: d.toClassId ? Number(d.toClassId) : null,
          notes: cleanString(d.notes, 200) || undefined,
        })),
      });
      return res.status(201).json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to execute student promotions.');
    }
  });

  router.get('/principal/promotions/history', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const runs = await listPromotionHistoryByPrincipal(req.dbUser!);
      return res.json({ runs });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load promotion audit history.');
    }
  });

  // GRADING & ASSESSMENT CONFIGURATION
  router.get('/principal/grading-scale', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const cfg = await getGradingAndAssessmentConfig(req.dbUser!);
      return res.json({ gradingScales: cfg.gradingScales });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load grading scale.');
    }
  });

  router.put('/principal/grading-scale', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const bands = Array.isArray(req.body?.bands) ? req.body.bands : [];
    try {
      const saved = await saveGradingScaleByPrincipal(req.dbUser!, bands);
      return res.json({ gradingScales: saved });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update grading scale.');
    }
  });

  router.get('/principal/assessment-structure', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const cfg = await getGradingAndAssessmentConfig(req.dbUser!);
      return res.json({ assessmentComponents: cfg.assessmentComponents });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load assessment structure.');
    }
  });

  router.put('/principal/assessment-structure', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const components = Array.isArray(req.body?.components) ? req.body.components : [];
    try {
      const saved = await saveAssessmentStructureByPrincipal(req.dbUser!, components);
      return res.json({ assessmentComponents: saved });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update assessment structure.');
    }
  });

  // TIMETABLES (SPREADSHEET WORKSPACE, VALIDATION, VERSIONING & EXCEL IMPORT/EXPORT)
  router.get('/principal/timetables/workspace', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const classId = req.query.classId ? Number(req.query.classId) : undefined;
    if (req.query.classId && (!Number.isInteger(classId) || (classId ?? 0) <= 0)) {
      return res.status(400).json({ error: 'Invalid classId.' });
    }
    try {
      const workspace = await getPrincipalTimetableWorkspace(req.dbUser!, classId);
      return res.json(workspace);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load timetable spreadsheet workspace.');
    }
  });

  router.get('/principal/timetables/versions/:sheetId', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const sheetId = Number(req.params.sheetId);
    if (!Number.isInteger(sheetId) || sheetId <= 0) {
      return res.status(400).json({ error: 'Invalid timetable version ID.' });
    }
    try {
      const sheet = await getTimetableVersionByPrincipal(req.dbUser!, sheetId);
      if (!sheet) return res.status(404).json({ error: 'Timetable version not found.' });
      return res.json({ sheet });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load timetable version.');
    }
  });

  router.post('/principal/timetables/validate', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.body?.classId);
    if (!Number.isInteger(classId) || classId <= 0) {
      return res.status(400).json({ error: 'Valid classId is required.' });
    }
    try {
      const result = await validateTimetableDraftPayloadByPrincipal(req.dbUser!, {
        classId,
        sessionId: req.body?.sessionId ? Number(req.body.sessionId) : null,
        termId: req.body?.termId ? Number(req.body.termId) : null,
        title: req.body?.title,
        columns: req.body?.columns,
        rows: req.body?.rows,
        merges: req.body?.merges,
        cells: req.body?.cells,
        notes: req.body?.notes ?? null,
      });
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to validate timetable.');
    }
  });

  router.post('/principal/timetables/draft', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.body?.classId);
    if (!Number.isInteger(classId) || classId <= 0) {
      return res.status(400).json({ error: 'Valid classId is required.' });
    }
    try {
      const result = await saveTimetableDraftByPrincipal(req.dbUser!, {
        classId,
        sessionId: req.body?.sessionId ? Number(req.body.sessionId) : null,
        termId: req.body?.termId ? Number(req.body.termId) : null,
        title: req.body?.title,
        columns: req.body?.columns,
        rows: req.body?.rows,
        merges: req.body?.merges,
        cells: req.body?.cells,
        notes: req.body?.notes ?? null,
      });
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to save timetable draft.');
    }
  });

  router.post('/principal/timetables/publish', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.body?.classId);
    if (!Number.isInteger(classId) || classId <= 0) {
      return res.status(400).json({ error: 'Valid classId is required.' });
    }
    try {
      const result = await publishTimetableByPrincipal(req.dbUser!, {
        classId,
        sessionId: req.body?.sessionId ? Number(req.body.sessionId) : null,
        termId: req.body?.termId ? Number(req.body.termId) : null,
        title: req.body?.title,
        columns: req.body?.columns,
        rows: req.body?.rows,
        merges: req.body?.merges,
        cells: req.body?.cells,
        notes: req.body?.notes ?? null,
      });
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to publish timetable.');
    }
  });

  router.post('/principal/timetables/versions/:sheetId/restore', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const sheetId = Number(req.params.sheetId);
    if (!Number.isInteger(sheetId) || sheetId <= 0) {
      return res.status(400).json({ error: 'Invalid timetable version ID.' });
    }
    try {
      const sheet = await restoreTimetableVersionToDraftByPrincipal(req.dbUser!, sheetId);
      return res.json({ sheet });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to restore timetable version.');
    }
  });

  router.post('/principal/timetables/export-xlsx', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      let targetSheet = req.body?.sheetId
        ? await getTimetableVersionByPrincipal(req.dbUser!, Number(req.body.sheetId))
        : null;

      if (!targetSheet && req.body?.sheet && typeof req.body.sheet === 'object') {
        const classId = Number(req.body.sheet.classId);
        const workspace = await getPrincipalTimetableWorkspace(
          req.dbUser!,
          Number.isInteger(classId) && classId > 0 ? classId : undefined
        );
        const cls = workspace.classes.find((c) => c.id === classId);
        const subjMap = new Map(
          workspace.subjectsByClass
            .filter((s) => s.classId === classId)
            .map((s) => [s.subjectId, s.subjectName])
        );
        const teacherMap = new Map(
          workspace.teachersByClassSubject
            .filter((t) => t.classId === classId)
            .map((t) => [t.teacherId, t.teacherName])
        );
        targetSheet = {
          id: req.body.sheet.id ?? null,
          classId,
          className: cls?.name || req.body.sheet.className || 'Class',
          arm: cls?.arm || '',
          sessionId: req.body.sheet.sessionId ?? workspace.currentSession?.id ?? null,
          sessionName: workspace.currentSession?.name ?? null,
          termId: req.body.sheet.termId ?? workspace.currentTerm?.id ?? null,
          termName: workspace.currentTerm?.name ?? null,
          title: cleanString(req.body.sheet.title, 120) || `${formatClassLabel(cls?.name, cls?.arm)} Weekly Timetable`,
          status: req.body.sheet.status === 'published' ? 'published' : 'draft',
          versionNumber: Number(req.body.sheet.versionNumber) || 1,
          isDraft: req.body.sheet.status !== 'published',
          columns: Array.isArray(req.body.sheet.columns) ? req.body.sheet.columns : [],
          rows: Array.isArray(req.body.sheet.rows) ? req.body.sheet.rows : [],
          merges: Array.isArray(req.body.sheet.merges) ? req.body.sheet.merges : [],
          cells: (Array.isArray(req.body.sheet.cells) ? req.body.sheet.cells : []).map((c: any) => ({
            ...c,
            subjectName: c.subjectId ? subjMap.get(Number(c.subjectId)) ?? c.subjectName ?? null : null,
            teacherName: c.teacherId ? teacherMap.get(Number(c.teacherId)) ?? c.teacherName ?? null : null,
          })),
        };
      } else if (!targetSheet && req.body?.classId) {
        const classId = Number(req.body.classId);
        const workspace = await getPrincipalTimetableWorkspace(req.dbUser!, classId);
        const cls = workspace.classes.find((c) => c.id === classId);
        targetSheet =
          workspace.publishedSheet ??
          workspace.draftSheet ??
          ({
            id: null,
            classId,
            className: cls?.name || 'Class',
            arm: cls?.arm || '',
            sessionId: workspace.currentSession?.id ?? null,
            sessionName: workspace.currentSession?.name ?? null,
            termId: workspace.currentTerm?.id ?? null,
            termName: workspace.currentTerm?.name ?? null,
            isDraft: true,
            status: 'draft',
            versionNumber: 1,
            ...createDefaultTimetableTemplate(formatClassLabel(cls?.name, cls?.arm)),
          });
      }

      if (!targetSheet) {
        return res.status(400).json({ error: 'No timetable sheet data provided for export.' });
      }

      const buffer = await buildClassTimetableXlsxBuffer(targetSheet);
      const safeSlug = (targetSheet.className || 'timetable')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="dlight-${safeSlug}-timetable.xlsx"`
      );
      return res.send(buffer);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to export Excel timetable.');
    }
  });

  router.post('/principal/timetables/import-parse', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.body?.classId);
    const fileName = cleanString(req.body?.fileName, 140);
    const base64Raw = typeof req.body?.base64Data === 'string' ? req.body.base64Data : '';
    const sheetIndex =
      req.body?.sheetIndex !== undefined ? Number(req.body.sheetIndex) : undefined;

    if (!Number.isInteger(classId) || classId <= 0) {
      return res.status(400).json({ error: 'Target classId is required.' });
    }
    if (!fileName.toLowerCase().endsWith('.xlsx')) {
      return res.status(400).json({ error: 'Please upload a valid .xlsx Excel workbook.' });
    }
    const base64Clean = base64Raw.includes(';base64,')
      ? base64Raw.split(';base64,')[1].trim()
      : base64Raw.trim();
    if (!base64Clean || !/^[A-Za-z0-9+/=]+$/.test(base64Clean)) {
      return res.status(400).json({ error: 'Uploaded file is empty or corrupted.' });
    }
    const buffer = Buffer.from(base64Clean, 'base64');
    if (buffer.length === 0 || buffer.length > 4 * 1024 * 1024) {
      return res.status(400).json({ error: 'Excel file must be between 1 byte and 4 MB.' });
    }

    try {
      const workspace = await getPrincipalTimetableWorkspace(req.dbUser!, classId);
      const configuredSubjects = workspace.subjectsByClass
        .filter((s) => s.classId === classId)
        .map((s) => ({
          subjectId: s.subjectId,
          subjectName: s.subjectName,
          subjectCode: s.subjectCode,
        }));
      const assignedTeachers = workspace.teachersByClassSubject
        .filter((t) => t.classId === classId)
        .map((t) => ({
          subjectId: t.subjectId,
          teacherId: t.teacherId,
          teacherName: t.teacherName,
          teacherCode: t.teacherCode,
        }));

      const preview = await parseTimetableXlsxBuffer(buffer, {
        sheetIndex,
        configuredSubjects,
        assignedTeachers,
      });

      const validation = await validateTimetableDraftPayloadByPrincipal(req.dbUser!, {
        classId,
        sessionId: workspace.currentSession?.id ?? null,
        termId: workspace.currentTerm?.id ?? null,
        title: workspace.draftSheet?.title || 'Imported Class Timetable',
        columns: preview.columns,
        rows: preview.rows,
        merges: preview.merges,
        cells: preview.cells,
      });

      return res.json({
        preview,
        conflicts: validation.conflicts,
      });
    } catch (error: unknown) {
      if (error instanceof PortalHttpError) {
        return handlePortalError(res, error, 'Unable to parse Excel timetable.');
      }
      const message =
        error instanceof Error ? error.message : 'Unable to parse uploaded Excel workbook.';
      return res.status(400).json({ error: message });
    }
  });

  // TIMETABLES (WITH CONFLICT DETECTION - Legacy compatibility)
  router.get('/principal/timetables', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const entries = await listTimetablesByPrincipal(req.dbUser!);
      return res.json({ entries });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load timetables.');
    }
  });

  router.post('/principal/timetables', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.body?.classId);
    const subjectId = Number(req.body?.subjectId);
    const teacherId = req.body?.teacherId ? Number(req.body.teacherId) : null;
    const dayOfWeek = cleanString(req.body?.dayOfWeek, 20);
    const startTime = cleanString(req.body?.startTime, 20);
    const endTime = cleanString(req.body?.endTime, 20);
    const room = cleanString(req.body?.room, 60);

    if (!Number.isInteger(classId) || !Number.isInteger(subjectId) || !dayOfWeek || !startTime || !endTime) {
      return res.status(400).json({ error: 'Class, subject, day, start time, and end time are required.' });
    }
    try {
      const created = await saveTimetableEntryWithConflictCheck(req.dbUser!, {
        classId,
        subjectId,
        teacherId,
        dayOfWeek,
        startTime,
        endTime,
        room: room || undefined,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to add timetable period.');
    }
  });

  router.put('/principal/timetables/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    const classId = Number(req.body?.classId);
    const subjectId = Number(req.body?.subjectId);
    const teacherId = req.body?.teacherId ? Number(req.body.teacherId) : null;
    const dayOfWeek = cleanString(req.body?.dayOfWeek, 20);
    const startTime = cleanString(req.body?.startTime, 20);
    const endTime = cleanString(req.body?.endTime, 20);
    const room = cleanString(req.body?.room, 60);

    if (!Number.isInteger(id) || !Number.isInteger(classId) || !Number.isInteger(subjectId) || !dayOfWeek || !startTime || !endTime) {
      return res.status(400).json({ error: 'Valid timetable ID, class, subject, day, start time, and end time are required.' });
    }
    try {
      const updated = await saveTimetableEntryWithConflictCheck(req.dbUser!, {
        id,
        classId,
        subjectId,
        teacherId,
        dayOfWeek,
        startTime,
        endTime,
        room: room || undefined,
      });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update timetable period.');
    }
  });

  router.delete('/principal/timetables/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid timetable ID.' });
    try {
      const deleted = await deleteTimetableEntryByPrincipal(req.dbUser!, id);
      if (!deleted) return res.status(404).json({ error: 'Timetable entry not found.' });
      return res.json(deleted);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to delete timetable entry.');
    }
  });

  // ATTENDANCE & TEACHER GPS GEOFENCE
  router.get('/principal/attendance', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await getAttendanceOversightByPrincipal(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load attendance oversight.');
    }
  });

  router.get('/principal/geofence', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const geo = await getGeofenceSettingsByPrincipal(req.dbUser!);
      return res.json(geo);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load geofence settings.');
    }
  });

  router.put('/principal/geofence', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const latitude = Number(req.body?.latitude);
    const longitude = Number(req.body?.longitude);
    const radiusMeters = Number(req.body?.radiusMeters);
    const resumptionTime = cleanString(req.body?.resumptionTime, 10) || '07:45';
    const closingTime = cleanString(req.body?.closingTime, 10) || '15:30';
    try {
      const updated = await updateGeofenceSettingsByPrincipal(req.dbUser!, {
        latitude,
        longitude,
        radiusMeters: Math.round(radiusMeters),
        resumptionTime,
        closingTime,
      });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update geofence settings.');
    }
  });

  router.get('/principal/teacher-attendance-report', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const month = cleanString(req.query.month, 10) || undefined;
    try {
      const report = await getTeacherAttendanceReportByPrincipal(req.dbUser!, month);
      return res.json(report);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load teacher attendance report.');
    }
  });

  // RESULTS MONITORING & AUDIT HISTORY (Direct Teacher Publishing)
  router.get('/principal/results', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const results = await listResultsOversightByPrincipal(req.dbUser!);
      return res.json({ results });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load assessment results.');
    }
  });

  router.get('/principal/results/audit', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const classId = req.query.classId ? Number(req.query.classId) : undefined;
    const subjectId = req.query.subjectId ? Number(req.query.subjectId) : undefined;
    const termId = req.query.termId ? Number(req.query.termId) : undefined;
    try {
      const logs = await listResultAuditHistoryByPrincipal(req.dbUser!, {
        classId: classId && Number.isInteger(classId) ? classId : undefined,
        subjectId: subjectId && Number.isInteger(subjectId) ? subjectId : undefined,
        termId: termId && Number.isInteger(termId) ? termId : undefined,
      });
      return res.json({ logs });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load result audit history.');
    }
  });

  router.get(
    '/principal/report-cards/:studentId/:termId',
    ...principalGuard,
    async (req: AuthRequest, res: Response) => {
      const studentId = Number(req.params.studentId);
      const termId = Number(req.params.termId);
      const includeDrafts = req.query.includeDrafts !== 'false';
      try {
        const reportCard = await getStudentTermReportCardByPrincipal(
          req.dbUser!,
          studentId,
          termId,
          includeDrafts
        );
        return res.json({ reportCard });
      } catch (error) {
        return handlePortalError(res, error, 'Unable to load student terminal report card.');
      }
    }
  );

  router.put(
    '/principal/report-cards/:studentId/:termId/remark',
    ...principalGuard,
    async (req: AuthRequest, res: Response) => {
      const studentId = Number(req.params.studentId);
      const termId = Number(req.params.termId);
      const principalRemark =
        typeof req.body?.principalRemark === 'string' ? req.body.principalRemark : '';
      try {
        const reportCard = await savePrincipalReportRemarkByPrincipal(
          req.dbUser!,
          studentId,
          termId,
          principalRemark
        );
        return res.json({
          message: 'Principal report card remark saved.',
          reportCard,
        });
      } catch (error) {
        return handlePortalError(res, error, 'Unable to save Principal report card remark.');
      }
    }
  );

  router.get('/principal/assignments', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const list = await listAssignmentsOversightByPrincipal(req.dbUser!);
      return res.json({ assignments: list });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load assignments oversight.');
    }
  });

  // ============================================================================
  // FINANCIAL MANAGEMENT, FEE STRUCTURES & MANUAL PAYMENTS (PHASE 4)
  // ============================================================================

  router.get('/principal/finance', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await getPrincipalFinancialDashboard(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load school financial dashboard.');
    }
  });

  router.get('/principal/fee-categories', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const categories = await listFeeCategoriesByPrincipal(req.dbUser!);
      return res.json({ categories });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load fee categories.');
    }
  });

  router.post('/principal/fee-categories', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const name = cleanString(req.body?.name, 100);
    const description = cleanString(req.body?.description, 250);
    const isCompulsoryDefault = req.body?.isCompulsoryDefault !== false;
    if (name.length < 2) {
      return res.status(400).json({ error: 'Fee category name must be at least 2 characters.' });
    }
    try {
      const created = await createFeeCategoryByPrincipal(req.dbUser!, {
        name,
        description: description || undefined,
        isCompulsoryDefault,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to create fee category.');
    }
  });

  router.put('/principal/fee-categories/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid fee category ID.' });
    }
    try {
      const updated = await updateFeeCategoryByPrincipal(req.dbUser!, id, {
        ...(req.body?.name !== undefined ? { name: cleanString(req.body.name, 100) } : {}),
        ...(req.body?.description !== undefined
          ? { description: cleanString(req.body.description, 250) || null }
          : {}),
        ...(typeof req.body?.isCompulsoryDefault === 'boolean'
          ? { isCompulsoryDefault: req.body.isCompulsoryDefault }
          : {}),
        ...(typeof req.body?.isActive === 'boolean' ? { isActive: req.body.isActive } : {}),
      });
      if (!updated) return res.status(404).json({ error: 'Fee category not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update fee category.');
    }
  });

  router.delete('/principal/fee-categories/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid fee category ID.' });
    }
    try {
      const deleted = await deleteFeeCategoryByPrincipal(req.dbUser!, id);
      if (!deleted) return res.status(404).json({ error: 'Fee category not found.' });
      return res.json(deleted);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to delete fee category.');
    }
  });

  router.get('/principal/fee-structures', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const structures = await listClassFeeStructuresByPrincipal(req.dbUser!);
      return res.json({ structures });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load class fee structures.');
    }
  });

  router.post('/principal/fee-structures', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const categoryId = Number(req.body?.categoryId);
    const classId = Number(req.body?.classId);
    const termId = Number(req.body?.termId);
    const title = cleanString(req.body?.title, 150);
    const description = cleanString(req.body?.description, 300);
    const amount = Number(req.body?.amount);
    const dueDate = cleanString(req.body?.dueDate, 20);
    const isCompulsory = req.body?.isCompulsory !== false;

    if (
      !Number.isInteger(categoryId) ||
      !Number.isInteger(classId) ||
      !Number.isInteger(termId) ||
      title.length < 2 ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)
    ) {
      return res.status(400).json({
        error: 'Category, class, term, title, positive amount, and valid due date (YYYY-MM-DD) are required.',
      });
    }
    try {
      const created = await createClassFeeStructureByPrincipal(req.dbUser!, {
        categoryId,
        classId,
        termId,
        title,
        description: description || undefined,
        amount: Math.round(amount),
        dueDate,
        isCompulsory,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to save class fee structure.');
    }
  });

  router.put('/principal/fee-structures/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid fee structure ID.' });
    }
    try {
      const amount = req.body?.amount !== undefined ? Number(req.body.amount) : undefined;
      if (amount !== undefined && (!Number.isFinite(amount) || amount <= 0)) {
        return res.status(400).json({ error: 'Fee amount must be greater than zero.' });
      }
      const updated = await updateClassFeeStructureByPrincipal(req.dbUser!, id, {
        ...(req.body?.categoryId !== undefined ? { categoryId: Number(req.body.categoryId) } : {}),
        ...(req.body?.classId !== undefined ? { classId: Number(req.body.classId) } : {}),
        ...(req.body?.termId !== undefined ? { termId: Number(req.body.termId) } : {}),
        ...(req.body?.title !== undefined ? { title: cleanString(req.body.title, 150) } : {}),
        ...(req.body?.description !== undefined
          ? { description: cleanString(req.body.description, 300) || null }
          : {}),
        ...(amount !== undefined ? { amount: Math.round(amount) } : {}),
        ...(req.body?.dueDate !== undefined ? { dueDate: cleanString(req.body.dueDate, 20) } : {}),
        ...(typeof req.body?.isCompulsory === 'boolean'
          ? { isCompulsory: req.body.isCompulsory }
          : {}),
        ...(typeof req.body?.isActive === 'boolean' ? { isActive: req.body.isActive } : {}),
      });
      if (!updated) return res.status(404).json({ error: 'Fee structure not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update fee structure.');
    }
  });

  router.delete('/principal/fee-structures/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid fee structure ID.' });
    }
    try {
      const deleted = await deleteClassFeeStructureByPrincipal(req.dbUser!, id);
      if (!deleted) return res.status(404).json({ error: 'Fee structure not found.' });
      return res.json(deleted);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to delete fee structure.');
    }
  });

  router.post('/principal/fees/generate-class', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.body?.classId);
    const termId = Number(req.body?.termId);
    const structureIds = Array.isArray(req.body?.structureIds)
      ? req.body.structureIds.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)
      : undefined;
    const onlyCompulsory = Boolean(req.body?.onlyCompulsory);

    if (!Number.isInteger(classId) || !Number.isInteger(termId)) {
      return res.status(400).json({ error: 'Valid classId and termId are required.' });
    }
    try {
      const result = await generateClassBillsByPrincipal(req.dbUser!, {
        classId,
        termId,
        structureIds,
        onlyCompulsory,
      });
      return res.status(201).json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to generate class student bills.');
    }
  });

  router.get('/principal/fees', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const fees = await listFeesByPrincipal(req.dbUser!);
      return res.json({ fees });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load school fees.');
    }
  });

  router.post('/principal/fees', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const studentId = Number(req.body?.studentId);
    const termId = req.body?.termId ? Number(req.body.termId) : null;
    const categoryId = req.body?.categoryId ? Number(req.body.categoryId) : null;
    const title = cleanString(req.body?.title, 150);
    const description = cleanString(req.body?.description, 300);
    const amountDue = Number(req.body?.amountDue);
    const dueDate = cleanString(req.body?.dueDate, 20);
    const isCompulsory = req.body?.isCompulsory !== false;
    if (!Number.isInteger(studentId) || !title || !Number.isFinite(amountDue) || amountDue <= 0 || !dueDate) {
      return res.status(400).json({ error: 'Student, fee title, positive amount, and due date are required.' });
    }
    try {
      const created = await createIndividualStudentBillByPrincipal(req.dbUser!, {
        studentId,
        termId,
        categoryId,
        title,
        description: description || undefined,
        amountDue: Math.round(amountDue),
        dueDate,
        isCompulsory,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to create fee record.');
    }
  });

  router.post('/principal/fees/:id/payment', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const feeId = Number(req.params.id);
    const amount = Number(req.body?.amount);
    const rawMethod = cleanString(req.body?.paymentMethod, 40);
    const paymentMethod = rawMethod || 'Cash';
    const paymentDate =
      cleanString(req.body?.paymentDate, 20) || new Date().toISOString().slice(0, 10);
    const reference = cleanString(req.body?.reference, 120);
    const notes = cleanString(req.body?.notes, 400);
    const headerKey =
      typeof req.headers['x-idempotency-key'] === 'string' ? req.headers['x-idempotency-key'] : '';
    const idempotencyKey = cleanString(req.body?.idempotencyKey || headerKey, 120);

    if (!Number.isInteger(feeId) || !Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Valid positive payment amount is required.' });
    }
    if (!ALLOWED_PAYMENT_METHODS.includes(paymentMethod as (typeof ALLOWED_PAYMENT_METHODS)[number])) {
      return res.status(400).json({ error: 'Payment method must be Cash, Bank Transfer, or Other.' });
    }
    try {
      const result = await recordManualPaymentByPrincipal(req.dbUser!, {
        feeId,
        amount: Math.round(amount),
        paymentMethod,
        paymentDate,
        reference: reference || undefined,
        notes: notes || undefined,
        idempotencyKey: idempotencyKey || undefined,
      });
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to record fee payment.');
    }
  });

  router.post('/principal/payments/:id/reverse', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const transactionId = Number(req.params.id);
    const reason = cleanString(req.body?.reason, 400);
    const headerKey =
      typeof req.headers['x-idempotency-key'] === 'string' ? req.headers['x-idempotency-key'] : '';
    const idempotencyKey = cleanString(req.body?.idempotencyKey || headerKey, 120);

    if (!Number.isInteger(transactionId) || transactionId <= 0) {
      return res.status(400).json({ error: 'Valid payment transaction ID is required.' });
    }
    if (reason.length < 5) {
      return res.status(400).json({ error: 'Please provide a clear reversal reason (at least 5 characters).' });
    }
    try {
      const result = await reversePaymentTransactionByPrincipal(req.dbUser!, {
        transactionId,
        reason,
        idempotencyKey: idempotencyKey || undefined,
      });
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to reverse payment transaction.');
    }
  });

  router.post('/principal/payments/:id/adjust', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const transactionId = Number(req.params.id);
    const newAmount = Number(req.body?.newAmount);
    const reason = cleanString(req.body?.reason, 400);
    const headerKey =
      typeof req.headers['x-idempotency-key'] === 'string' ? req.headers['x-idempotency-key'] : '';
    const idempotencyKey = cleanString(req.body?.idempotencyKey || headerKey, 120);

    if (!Number.isInteger(transactionId) || transactionId <= 0) {
      return res.status(400).json({ error: 'Valid payment transaction ID is required.' });
    }
    if (!Number.isFinite(newAmount) || newAmount <= 0) {
      return res.status(400).json({
        error: 'Adjusted amount must be a positive whole number. Use Reverse Payment to cancel a payment completely.',
      });
    }
    if (reason.length < 5) {
      return res.status(400).json({ error: 'Please provide a clear adjustment reason (at least 5 characters).' });
    }
    try {
      const result = await adjustPaymentTransactionByPrincipal(req.dbUser!, {
        transactionId,
        newAmount: Math.round(newAmount),
        reason,
        idempotencyKey: idempotencyKey || undefined,
      });
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to adjust payment transaction.');
    }
  });

  router.get('/principal/content', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await listContentForPrincipal(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load announcements, gallery, and documents.');
    }
  });

  router.post('/principal/announcements', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const title = cleanString(req.body?.title, 180);
    const summary = cleanString(req.body?.summary, 400);
    const bodyText = cleanString(req.body?.body, 3000);
    const category = cleanString(req.body?.category, 60) || 'General';
    const audience = cleanString(req.body?.audience, 30) || 'all';
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const targetClassIds = Array.isArray(req.body?.targetClassIds)
      ? req.body.targetClassIds.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const rawPriority = cleanString(req.body?.priority, 20).toLowerCase();
    const priority: AnnouncementPriority =
      rawPriority === 'urgent' || rawPriority === 'high' ? rawPriority : 'normal';
    const startDate = cleanString(req.body?.startDate, 20) || null;
    const expiresAt = cleanString(req.body?.expiresAt, 20) || null;
    const isBanner = Boolean(req.body?.isBanner);
    const isPublished = req.body?.isPublished !== false;
    const publishedAt = cleanString(req.body?.publishedAt, 20) || new Date().toISOString().slice(0, 10);

    let imageData: string | null = null;
    let imageMimeType: string | null = null;
    if (typeof req.body?.imageData === 'string' && req.body.imageData.trim()) {
      const mime = cleanString(req.body?.imageMimeType || req.body?.mimeType, 40).toLowerCase();
      if (!ALLOWED_IMAGE_MIME_TYPES.includes(mime)) {
        return res.status(400).json({ error: 'Announcement image must be JPEG, PNG, or WebP.' });
      }
      const cleanB64 = req.body.imageData.includes(';base64,')
        ? req.body.imageData.split(';base64,')[1].trim()
        : req.body.imageData.trim();
      const buf = Buffer.from(cleanB64, 'base64');
      if (buf.length === 0 || buf.length > 2.5 * 1024 * 1024) {
        return res.status(400).json({ error: 'Announcement image must be under 2.5 MB.' });
      }
      imageData = cleanB64;
      imageMimeType = mime;
    }

    if (title.length < 3 || summary.length < 5 || bodyText.length < 10) {
      return res.status(400).json({ error: 'Title, summary, and body are required.' });
    }
    if (startDate && expiresAt && expiresAt < startDate) {
      return res.status(400).json({ error: 'Expiration date cannot be earlier than start date.' });
    }
    try {
      const created = await createAnnouncementByPrincipal({
        title,
        summary,
        body: bodyText,
        category,
        audience,
        classId,
        targetClassIds,
        priority,
        startDate,
        expiresAt,
        imageData,
        imageMimeType,
        isBanner,
        isPublished,
        publishedAt,
        authorId: req.dbUser!.id,
        updatedByUid: req.dbUser!.uid,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to publish announcement.');
    }
  });

  router.put('/principal/announcements/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid announcement ID.' });
    try {
      const targetClassIds = Array.isArray(req.body?.targetClassIds)
        ? req.body.targetClassIds.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)
        : undefined;
      const rawPriority = req.body?.priority !== undefined ? cleanString(req.body.priority, 20).toLowerCase() : undefined;
      const priority: AnnouncementPriority | undefined =
        rawPriority !== undefined
          ? rawPriority === 'urgent' || rawPriority === 'high'
            ? rawPriority
            : 'normal'
          : undefined;
      const startDate =
        req.body?.startDate !== undefined ? cleanString(req.body.startDate, 20) || null : undefined;
      const expiresAt =
        req.body?.expiresAt !== undefined ? cleanString(req.body.expiresAt, 20) || null : undefined;
      if (startDate && expiresAt && expiresAt < startDate) {
        return res.status(400).json({ error: 'Expiration date cannot be earlier than start date.' });
      }

      let imageData: string | null | undefined = undefined;
      let imageMimeType: string | null | undefined = undefined;
      if (typeof req.body?.imageData === 'string' && req.body.imageData.trim()) {
        const mime = cleanString(req.body?.imageMimeType || req.body?.mimeType, 40).toLowerCase();
        if (!ALLOWED_IMAGE_MIME_TYPES.includes(mime)) {
          return res.status(400).json({ error: 'Announcement image must be JPEG, PNG, or WebP.' });
        }
        const cleanB64 = req.body.imageData.includes(';base64,')
          ? req.body.imageData.split(';base64,')[1].trim()
          : req.body.imageData.trim();
        const buf = Buffer.from(cleanB64, 'base64');
        if (buf.length === 0 || buf.length > 2.5 * 1024 * 1024) {
          return res.status(400).json({ error: 'Announcement image must be under 2.5 MB.' });
        }
        imageData = cleanB64;
        imageMimeType = mime;
      }

      const updated = await updateAnnouncementByPrincipal(id, {
        title: req.body?.title !== undefined ? cleanString(req.body.title, 180) : undefined,
        summary: req.body?.summary !== undefined ? cleanString(req.body.summary, 400) : undefined,
        body: req.body?.body !== undefined ? cleanString(req.body.body, 3000) : undefined,
        category: req.body?.category !== undefined ? cleanString(req.body.category, 60) : undefined,
        audience: req.body?.audience !== undefined ? cleanString(req.body.audience, 30) : undefined,
        ...(targetClassIds !== undefined ? { targetClassIds } : {}),
        ...(priority !== undefined ? { priority } : {}),
        ...(startDate !== undefined ? { startDate } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
        ...(imageData !== undefined ? { imageData, imageMimeType } : {}),
        ...(Boolean(req.body?.removeImage) ? { removeImage: true } : {}),
        isBanner: typeof req.body?.isBanner === 'boolean' ? req.body.isBanner : undefined,
        isPublished: typeof req.body?.isPublished === 'boolean' ? req.body.isPublished : undefined,
        publishedAt: req.body?.publishedAt !== undefined ? cleanString(req.body.publishedAt, 20) : undefined,
        updatedByUid: req.dbUser!.uid,
      });
      if (!updated) return res.status(404).json({ error: 'Announcement not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update announcement.');
    }
  });

  router.delete('/principal/announcements/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid announcement ID.' });
    try {
      const deleted = await deleteAnnouncementByPrincipal(id);
      if (!deleted) return res.status(404).json({ error: 'Announcement not found.' });
      return res.json({ deletedId: deleted.id });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to delete announcement.');
    }
  });

  router.post('/principal/gallery/batch', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    try {
      const created = await createGalleryBatchByPrincipal(req.dbUser!, items);
      return res.status(201).json({ createdCount: created.length, items: created });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to upload gallery photos.');
    }
  });

  router.post('/principal/gallery', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const title = cleanString(req.body?.title, 150);
    const caption = cleanString(req.body?.caption, 400);
    const category = cleanString(req.body?.category, 60) as Exclude<GalleryCategory, 'All'>;
    const mimeType = cleanString(req.body?.mimeType, 40) || 'image/jpeg';
    const imageData = typeof req.body?.imageData === 'string' ? req.body.imageData.trim() : '';
    const displayOrder = Number.isInteger(req.body?.displayOrder) ? req.body.displayOrder : 0;

    if (title.length < 2 || caption.length < 3 || !ALLOWED_GALLERY_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Valid title, caption, and category are required.' });
    }
    if (!imageData || !ALLOWED_IMAGE_MIME_TYPES.includes(mimeType)) {
      return res.status(400).json({ error: 'Valid JPEG, PNG, or WebP image is required.' });
    }
    try {
      const created = await createGalleryItemByPrincipal({
        title,
        caption,
        category,
        imageData,
        mimeType,
        displayOrder,
        updatedByUid: req.dbUser!.uid,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to upload gallery image.');
    }
  });

  router.put('/principal/gallery/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid gallery ID.' });
    try {
      const updated = await updateGalleryItemByPrincipal(id, {
        title: req.body?.title !== undefined ? cleanString(req.body.title, 150) : undefined,
        caption: req.body?.caption !== undefined ? cleanString(req.body.caption, 400) : undefined,
        category: req.body?.category !== undefined ? (cleanString(req.body.category, 60) as Exclude<GalleryCategory, 'All'>) : undefined,
        imageData: typeof req.body?.imageData === 'string' ? req.body.imageData.trim() : undefined,
        mimeType: req.body?.mimeType !== undefined ? cleanString(req.body.mimeType, 40) : undefined,
        displayOrder: Number.isInteger(req.body?.displayOrder) ? req.body.displayOrder : undefined,
        isPublished: typeof req.body?.isPublished === 'boolean' ? req.body.isPublished : undefined,
        updatedByUid: req.dbUser!.uid,
      });
      if (!updated) return res.status(404).json({ error: 'Gallery item not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update gallery image.');
    }
  });

  router.delete('/principal/gallery/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid gallery ID.' });
    try {
      const deleted = await deleteGalleryItemByPrincipal(id);
      if (!deleted) return res.status(404).json({ error: 'Gallery item not found.' });
      return res.json({ deletedId: deleted.id });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to delete gallery image.');
    }
  });

  router.post('/principal/documents', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const title = cleanString(req.body?.title, 160);
    const description = cleanString(req.body?.description, 350);
    const category = cleanString(req.body?.category, 60) || 'School calendar';
    const audience = cleanString(req.body?.audience, 30) || 'both';
    const contentSummary = cleanString(req.body?.contentSummary, 2000);
    const publishedAt = cleanString(req.body?.publishedAt, 20) || new Date().toISOString().slice(0, 10);
    const isPublished = req.body?.isPublished !== false;

    if (title.length < 3 || description.length < 5) {
      return res.status(400).json({ error: 'Document title and description are required.' });
    }
    try {
      const created = await createOrUploadDocumentByPrincipal(req.dbUser!, {
        title,
        description,
        category,
        audience,
        contentSummary: contentSummary || description,
        publishedAt,
        isPublished,
        pdfData: req.body?.pdfData,
        pdfMimeType: req.body?.pdfMimeType,
        pdfFilename: req.body?.pdfFilename,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to publish document.');
    }
  });

  router.put('/principal/documents/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid document ID.' });
    try {
      const updated = await updateDocumentByPrincipal(req.dbUser!, id, {
        ...(req.body?.title !== undefined ? { title: cleanString(req.body.title, 160) } : {}),
        ...(req.body?.description !== undefined
          ? { description: cleanString(req.body.description, 350) }
          : {}),
        ...(req.body?.category !== undefined ? { category: cleanString(req.body.category, 60) } : {}),
        ...(req.body?.audience !== undefined ? { audience: cleanString(req.body.audience, 30) } : {}),
        ...(req.body?.contentSummary !== undefined
          ? { contentSummary: cleanString(req.body.contentSummary, 2000) }
          : {}),
        ...(req.body?.publishedAt !== undefined
          ? { publishedAt: cleanString(req.body.publishedAt, 20) }
          : {}),
        ...(typeof req.body?.isPublished === 'boolean' ? { isPublished: req.body.isPublished } : {}),
        ...(req.body?.pdfData !== undefined
          ? {
              pdfData: req.body.pdfData,
              pdfMimeType: req.body.pdfMimeType,
              pdfFilename: req.body.pdfFilename,
            }
          : {}),
      });
      if (!updated) return res.status(404).json({ error: 'Document not found.' });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update document.');
    }
  });

  router.delete('/principal/documents/:id', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid document ID.' });
    try {
      const deleted = await deleteDocumentByPrincipal(req.dbUser!, id);
      if (!deleted) return res.status(404).json({ error: 'Document not found.' });
      return res.json(deleted);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to delete document.');
    }
  });

  router.post('/principal/school-logo', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const result = await updateSchoolLogoByPrincipal(
        req.dbUser!,
        req.body?.imageData,
        req.body?.mimeType
      );
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update school logo.');
    }
  });

  router.delete('/principal/school-logo', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const result = await removeSchoolLogoByPrincipal(req.dbUser!);
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to remove custom school logo.');
    }
  });

  router.get('/principal/page-images', ...principalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const slots = await listPageImagesForPrincipal(req.dbUser!);
      return res.json({ slots });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load public page image slots.');
    }
  });

  router.post('/principal/page-images', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const slotKey = cleanString(req.body?.slotKey, 60);
    const altText = cleanString(req.body?.altText, 200);
    if (!slotKey) {
      return res.status(400).json({ error: 'slotKey is required.' });
    }
    try {
      const saved = await upsertPageImageByPrincipal(req.dbUser!, {
        slotKey,
        altText: altText || undefined,
        imageData: req.body?.imageData,
        mimeType: req.body?.mimeType,
      });
      return res.json(saved);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update public page image.');
    }
  });

  router.delete('/principal/page-images/:slotKey', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const slotKey = cleanString(req.params.slotKey, 60);
    if (!slotKey) return res.status(400).json({ error: 'Invalid slotKey.' });
    try {
      const deleted = await deletePageImageByPrincipal(req.dbUser!, slotKey);
      return res.json({ reset: Boolean(deleted), slotKey });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to reset public page image.');
    }
  });

  router.put('/principal/school-info', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const allowedFields = [
      'schoolName',
      'motto',
      'shortDescription',
      'address',
      'city',
      'phone',
      'secondaryPhone',
      'admissionsEmail',
      'generalEmail',
      'officeHoursWeekday',
      'officeHoursWeekend',
      'welcomeHeading',
      'welcomeMessage',
      'principalName',
      'principalTitle',
      'directorName',
      'directorTitle',
    ] as const;

    const updates: Record<string, string> = {};
    for (const key of allowedFields) {
      if (typeof req.body?.[key] === 'string' && req.body[key].trim()) {
        updates[key] = req.body[key].trim().slice(0, 1000);
      }
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid school settings fields provided.' });
    }
    try {
      const updated = await updateSchoolInfoByPrincipal(updates);
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update school settings.');
    }
  });

  router.post('/principal/notifications', ...principalGuard, async (req: AuthRequest, res: Response) => {
    const recipientRole = cleanString(req.body?.recipientRole, 30) || 'all';
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const targetClassIds = Array.isArray(req.body?.targetClassIds)
      ? req.body.targetClassIds.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const recipientUserId = req.body?.recipientUserId ? Number(req.body.recipientUserId) : null;
    const title = cleanString(req.body?.title, 150);
    const message = cleanString(req.body?.message, 1000);
    if (!title || !message) {
      return res.status(400).json({ error: 'Notification title and message are required.' });
    }
    try {
      const created = await createMultiClassNotificationByPrincipal(req.dbUser!, {
        recipientRole,
        classId,
        targetClassIds,
        recipientUserId,
        title,
        message,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to send notification.');
    }
  });

  // ============================================================================
  // SHARED AUTHENTICATED PORTAL ROUTES (NOTIFICATIONS & FILE DOWNLOADS)
  // ============================================================================
  const portalGuard = [requirePortalAuth, requirePasswordChanged];

  router.get('/portal/notifications', ...portalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await getNotificationsForUser(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load notifications.');
    }
  });

  router.post('/portal/notifications/read-all', ...portalGuard, async (req: AuthRequest, res: Response) => {
    if (req.dbUser!.role === 'director') {
      return res.status(403).json({ error: 'Forbidden: Director oversight account is strictly read-only.' });
    }
    try {
      const result = await markAllNotificationsReadForUser(req.dbUser!);
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to mark notifications read.');
    }
  });

  router.post('/portal/notifications/:id/read', ...portalGuard, async (req: AuthRequest, res: Response) => {
    if (req.dbUser!.role === 'director') {
      return res.status(403).json({ error: 'Forbidden: Director oversight account is strictly read-only.' });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid notification ID.' });
    try {
      const result = await markNotificationReadForUser(req.dbUser!, id);
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to mark notification read.');
    }
  });

  router.get('/portal/push/config', ...portalGuard, async (req: AuthRequest, res: Response) => {
    try {
      const config = await getPushConfigForUser(req.dbUser!);
      return res.json(config);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load push notification settings.');
    }
  });

  router.post('/portal/push/subscribe', ...portalGuard, async (req: AuthRequest, res: Response) => {
    if (req.dbUser!.role === 'director') {
      return res.status(403).json({ error: 'Forbidden: Director oversight account is strictly read-only.' });
    }
    try {
      const result = await upsertPushSubscriptionForUser(req.dbUser!, {
        endpoint: req.body?.endpoint,
        keys: req.body?.keys,
        categories: req.body?.categories,
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      });
      return res.status(201).json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to register browser push notifications.');
    }
  });

  router.put('/portal/push/preferences', ...portalGuard, async (req: AuthRequest, res: Response) => {
    if (req.dbUser!.role === 'director') {
      return res.status(403).json({ error: 'Forbidden: Director oversight account is strictly read-only.' });
    }
    try {
      const result = await updatePushPreferencesForUser(req.dbUser!, req.body?.categories);
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to save push notification preferences.');
    }
  });

  router.delete('/portal/push/subscribe', ...portalGuard, async (req: AuthRequest, res: Response) => {
    if (req.dbUser!.role === 'director') {
      return res.status(403).json({ error: 'Forbidden: Director oversight account is strictly read-only.' });
    }
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : undefined;
    try {
      const result = await deletePushSubscriptionForUser(req.dbUser!, endpoint);
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to unsubscribe from push notifications.');
    }
  });

  router.get('/portal/assignments/:assignmentId/attachment', ...portalGuard, async (req: AuthRequest, res: Response) => {
    const assignmentId = Number(req.params.assignmentId);
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
      return res.status(400).json({ error: 'Invalid assignment ID.' });
    }
    try {
      const file = await getAssignmentAttachmentForPortal(req.dbUser!, assignmentId);
      if (!file) return res.status(404).json({ error: 'Attachment not found.' });
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      return res.send(file.buffer);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to download attachment.');
    }
  });

  router.get('/portal/documents/:id/download', ...portalGuard, async (req: AuthRequest, res: Response) => {
    const docId = Number(req.params.id);
    if (!Number.isInteger(docId) || docId <= 0) {
      return res.status(400).json({ error: 'Invalid document ID.' });
    }
    try {
      const file = await downloadDocumentForPortal(req.dbUser!, docId);
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      return res.send(file.buffer);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to download school document.');
    }
  });

  router.get('/portal/submissions/:submissionId/attachment', ...portalGuard, async (req: AuthRequest, res: Response) => {
    const submissionId = Number(req.params.submissionId);
    if (!Number.isInteger(submissionId) || submissionId <= 0) {
      return res.status(400).json({ error: 'Invalid submission ID.' });
    }
    try {
      const file = await getSubmissionAttachmentForPortal(req.dbUser!, submissionId);
      if (!file) return res.status(404).json({ error: 'Submission file not found.' });
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      return res.send(file.buffer);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to download submission file.');
    }
  });

  // ============================================================================
  // TEACHER PORTAL ROUTES
  // ============================================================================
  const teacherGuard = [requirePortalAuth, requirePasswordChanged, requireRole('teacher')];

  router.get('/teacher/dashboard', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await getTeacherDashboardData(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load teacher portal.');
    }
  });

  router.get('/teacher/classes/:classId/students', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.params.classId);
    if (!Number.isInteger(classId) || classId <= 0) {
      return res.status(400).json({ error: 'Invalid class ID.' });
    }
    try {
      const studentsList = await getTeacherClassStudents(req.dbUser!, classId);
      return res.json({ students: studentsList });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load class roster.');
    }
  });

  router.post('/teacher/attendance/check-in', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const latitude = Number(req.body?.latitude);
    const longitude = Number(req.body?.longitude);
    const accuracyMeters = Number.isFinite(Number(req.body?.accuracyMeters))
      ? Math.round(Number(req.body.accuracyMeters))
      : undefined;
    const notes = cleanString(req.body?.notes, 200);
    try {
      const record = await gpsCheckInTeacher(req.dbUser!, {
        latitude,
        longitude,
        accuracyMeters,
        notes: notes || undefined,
      });
      return res.json(record);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to record GPS check-in.');
    }
  });

  router.post('/teacher/attendance/check-out', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const latitude = Number(req.body?.latitude);
    const longitude = Number(req.body?.longitude);
    const accuracyMeters = Number.isFinite(Number(req.body?.accuracyMeters))
      ? Math.round(Number(req.body.accuracyMeters))
      : undefined;
    try {
      const record = await gpsCheckOutTeacher(req.dbUser!, {
        latitude,
        longitude,
        accuracyMeters,
      });
      return res.json(record);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to record GPS check-out.');
    }
  });

  router.post('/teacher/attendance/verify-preview', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const latitude = Number(req.body?.latitude);
    const longitude = Number(req.body?.longitude);
    const accuracyMeters = Number.isFinite(Number(req.body?.accuracyMeters))
      ? Math.round(Number(req.body.accuracyMeters))
      : undefined;
    try {
      const result = await previewTeacherGpsDiagnostics(req.dbUser!, {
        latitude,
        longitude,
        accuracyMeters,
      });
      return res.json(result);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to verify GPS diagnostics.');
    }
  });

  router.post('/teacher/attendance/attempt-log', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const attemptType = req.body?.attemptType === 'check_out' ? 'check_out' : 'check_in';
    const rawOutcome = String(req.body?.outcome || '');
    const allowedOutcomes = new Set([
      'client_permission_denied',
      'client_timeout',
      'client_unavailable',
      'client_inaccurate_gps',
      'client_network_error',
    ]);
    const outcome = (
      allowedOutcomes.has(rawOutcome) ? rawOutcome : 'client_unavailable'
    ) as
      | 'client_permission_denied'
      | 'client_timeout'
      | 'client_unavailable'
      | 'client_inaccurate_gps'
      | 'client_network_error';
    const reason = cleanString(req.body?.reason, 350) || 'GPS verification failed.';
    const latitude = Number.isFinite(Number(req.body?.latitude)) ? Number(req.body.latitude) : null;
    const longitude = Number.isFinite(Number(req.body?.longitude)) ? Number(req.body.longitude) : null;
    const accuracyMeters = Number.isFinite(Number(req.body?.accuracyMeters))
      ? Math.round(Number(req.body.accuracyMeters))
      : null;

    try {
      const row = await recordTeacherClientGpsFailure(req.dbUser!, {
        attemptType,
        outcome,
        reason,
        latitude,
        longitude,
        accuracyMeters,
      });
      return res.status(201).json(row);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to log GPS diagnostic attempt.');
    }
  });

  router.get('/teacher/classes/:classId/attendance', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.params.classId);
    const date = cleanString(req.query.date, 20) || getLagosDateString();
    if (!Number.isInteger(classId) || classId <= 0) {
      return res.status(400).json({ error: 'Invalid class ID.' });
    }
    try {
      const records = await getTeacherClassAttendance(req.dbUser!, classId, date);
      return res.json({ records, date });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load class attendance.');
    }
  });

  router.post('/teacher/classes/:classId/attendance', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.params.classId);
    const date = cleanString(req.body?.date, 20) || getLagosDateString();
    const rawEntries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    if (!Number.isInteger(classId) || classId <= 0 || rawEntries.length === 0) {
      return res.status(400).json({ error: 'Class ID and attendance entries are required.' });
    }

    const entries = rawEntries
      .filter((e: unknown) => e && typeof e === 'object')
      .map((e: Record<string, unknown>) => ({
        studentId: Number(e.studentId),
        status: (['present', 'absent', 'late'].includes(String(e.status))
          ? String(e.status)
          : 'present') as 'present' | 'absent' | 'late',
        remarks: cleanString(e.remarks, 150),
      }))
      .filter((e: { studentId: number }) => Number.isInteger(e.studentId) && e.studentId > 0);

    try {
      const saved = await markStudentAttendanceByTeacher(req.dbUser!, classId, date, entries);
      return res.json({ saved });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to save class attendance.');
    }
  });

  router.post('/teacher/assignments', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.body?.classId);
    const subjectId = Number(req.body?.subjectId);
    const title = cleanString(req.body?.title, 180);
    const instructions = cleanString(req.body?.instructions, 2000);
    const dueDate = cleanString(req.body?.dueDate, 20);
    const maxScore = Number(req.body?.maxScore) || 20;

    if (!Number.isInteger(classId) || !Number.isInteger(subjectId) || title.length < 3 || instructions.length < 5 || !dueDate) {
      return res.status(400).json({ error: 'Class, subject, title, instructions, and due date are required.' });
    }
    try {
      const created = await createAssignmentWithAttachmentByTeacher(req.dbUser!, {
        classId,
        subjectId,
        title,
        instructions,
        dueDate,
        maxScore: Math.max(1, Math.min(100, Math.round(maxScore))),
        attachment: req.body?.attachment ?? null,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to create assignment.');
    }
  });

  router.put('/teacher/assignments/:id', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid assignment ID.' });
    try {
      const updated = await updateAssignmentByTeacher(req.dbUser!, id, {
        ...(req.body?.title !== undefined ? { title: cleanString(req.body.title, 180) } : {}),
        ...(req.body?.instructions !== undefined ? { instructions: cleanString(req.body.instructions, 2000) } : {}),
        ...(req.body?.dueDate !== undefined ? { dueDate: cleanString(req.body.dueDate, 20) } : {}),
        ...(req.body?.maxScore !== undefined ? { maxScore: Math.max(1, Math.min(100, Math.round(Number(req.body.maxScore)))) } : {}),
        removeAttachment: Boolean(req.body?.removeAttachment),
        attachment: req.body?.attachment ?? null,
      });
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update assignment.');
    }
  });

  router.delete('/teacher/assignments/:id', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid assignment ID.' });
    try {
      const deleted = await deleteAssignmentByTeacher(req.dbUser!, id);
      if (!deleted) return res.status(404).json({ error: 'Assignment not found.' });
      return res.json(deleted);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to delete assignment.');
    }
  });

  router.get('/teacher/assignments/:assignmentId/submissions', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const assignmentId = Number(req.params.assignmentId);
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
      return res.status(400).json({ error: 'Invalid assignment ID.' });
    }
    try {
      const submissions = await getAssignmentSubmissionsForTeacher(req.dbUser!, assignmentId);
      return res.json({ submissions });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load submissions.');
    }
  });

  router.post('/teacher/submissions/:submissionId/grade', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const submissionId = Number(req.params.submissionId);
    const score = Number(req.body?.score);
    const feedback = cleanString(req.body?.feedback, 500);
    const gradeReleased = Boolean(req.body?.gradeReleased);
    if (!Number.isInteger(submissionId) || !Number.isFinite(score) || score < 0) {
      return res.status(400).json({ error: 'Valid numeric score is required.' });
    }
    try {
      const updated = await gradeSubmissionWithReleaseByTeacher(
        req.dbUser!,
        submissionId,
        Math.round(score),
        feedback,
        gradeReleased
      );
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to grade submission.');
    }
  });

  router.post('/teacher/submissions/:submissionId/release-grade', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const submissionId = Number(req.params.submissionId);
    const release = req.body?.release !== undefined ? Boolean(req.body.release) : true;
    if (!Number.isInteger(submissionId) || submissionId <= 0) {
      return res.status(400).json({ error: 'Invalid submission ID.' });
    }
    try {
      const updated = await toggleSubmissionGradeReleaseByTeacher(req.dbUser!, submissionId, release);
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to update grade release visibility.');
    }
  });

  router.get('/teacher/results', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.query.classId);
    const subjectId = Number(req.query.subjectId);
    const termId = Number(req.query.termId);
    if (!Number.isInteger(classId) || !Number.isInteger(subjectId) || !Number.isInteger(termId)) {
      return res.status(400).json({ error: 'classId, subjectId, and termId are required.' });
    }
    try {
      const results = await getTeacherResultsForClassSubject(req.dbUser!, classId, subjectId, termId);
      return res.json({ results });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load assessment scores.');
    }
  });

  router.post('/teacher/results', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const studentId = Number(req.body?.studentId);
    const classId = Number(req.body?.classId);
    const subjectId = Number(req.body?.subjectId);
    const termId = Number(req.body?.termId);
    const componentScores =
      req.body?.componentScores && typeof req.body.componentScores === 'object'
        ? req.body.componentScores
        : undefined;
    const caScore = req.body?.caScore !== undefined ? Number(req.body.caScore) : undefined;
    const examScore = req.body?.examScore !== undefined ? Number(req.body.examScore) : undefined;
    const teacherRemark = cleanString(req.body?.teacherRemark, 300) || undefined;
    const publishNow = typeof req.body?.publishNow === 'boolean' ? req.body.publishNow : undefined;

    if (!Number.isInteger(studentId) || !Number.isInteger(classId) || !Number.isInteger(subjectId) || !Number.isInteger(termId)) {
      return res.status(400).json({ error: 'Valid student, class, subject, and term are required.' });
    }
    try {
      const saved = await saveDynamicResultByTeacher(req.dbUser!, {
        studentId,
        classId,
        subjectId,
        termId,
        componentScores,
        caScore,
        examScore,
        teacherRemark,
        publishNow,
      });
      return res.json(saved);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to save assessment score.');
    }
  });

  router.post('/teacher/results/publish', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.body?.classId);
    const subjectId = Number(req.body?.subjectId);
    const termId = Number(req.body?.termId);
    const studentIds = Array.isArray(req.body?.studentIds)
      ? req.body.studentIds.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)
      : undefined;
    if (!Number.isInteger(classId) || !Number.isInteger(subjectId) || !Number.isInteger(termId)) {
      return res.status(400).json({ error: 'classId, subjectId, and termId are required.' });
    }
    try {
      const published = await publishResultsByTeacher(
        req.dbUser!,
        classId,
        subjectId,
        termId,
        studentIds
      );
      return res.json(published);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to publish results.');
    }
  });

  router.get('/teacher/results/audit', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const classId = Number(req.query.classId);
    const subjectId = Number(req.query.subjectId);
    const termId = req.query.termId ? Number(req.query.termId) : undefined;
    if (!Number.isInteger(classId) || !Number.isInteger(subjectId)) {
      return res.status(400).json({ error: 'classId and subjectId are required.' });
    }
    try {
      const logs = await listResultAuditHistoryByTeacher(
        req.dbUser!,
        classId,
        subjectId,
        termId && Number.isInteger(termId) ? termId : undefined
      );
      return res.json({ logs });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load result audit history.');
    }
  });

  router.post('/teacher/announcements', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const classId = req.body?.classId ? Number(req.body.classId) : undefined;
    const targetClassIds = Array.isArray(req.body?.targetClassIds)
      ? req.body.targetClassIds.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)
      : undefined;
    const title = cleanString(req.body?.title, 180);
    const summary = cleanString(req.body?.summary, 400);
    const bodyText = cleanString(req.body?.body, 2000);
    if (title.length < 3 || summary.length < 5 || bodyText.length < 5) {
      return res.status(400).json({ error: 'Title, summary, and body are required.' });
    }
    try {
      const created = await createClassAnnouncementByTeacher(req.dbUser!, {
        classId,
        targetClassIds,
        title,
        summary,
        body: bodyText,
      });
      return res.status(201).json(created);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to post class announcement.');
    }
  });

  router.post('/teacher/notifications/:id/read', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid notification ID.' });
    try {
      const updated = await markNotificationReadForUser(req.dbUser!, id);
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to mark notification read.');
    }
  });

  router.get('/teacher/timetable/export.xlsx', ...teacherGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await getTeacherDashboardData(req.dbUser!);
      const teacherName = `${data.profile.firstName} ${data.profile.lastName}`.trim();
      const buffer = await buildTeacherTimetableXlsxBuffer(
        teacherName,
        data.timetableDays || [],
        data.timetable || []
      );
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="teaching-timetable-${data.profile.teacherCode.toLowerCase()}.xlsx"`
      );
      return res.send(buffer);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to export teaching timetable.');
    }
  });

  // ============================================================================
  // STUDENT PORTAL ROUTES
  // ============================================================================
  const studentGuard = [requirePortalAuth, requirePasswordChanged, requireRole('student')];

  router.get('/student/dashboard', ...studentGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await getStudentDashboardData(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load student portal.');
    }
  });

  router.get('/student/directories', ...studentGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await getStudentDirectories(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load class directories.');
    }
  });

  router.post('/student/assignments/:assignmentId/submit', ...studentGuard, async (req: AuthRequest, res: Response) => {
    const assignmentId = Number(req.params.assignmentId);
    const submissionText = cleanString(req.body?.submissionText, 4000);
    const isDraft = Boolean(req.body?.isDraft);
    const attachment = req.body?.attachment ?? null;
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
      return res.status(400).json({ error: 'Invalid assignment ID.' });
    }
    try {
      const saved = await submitAssignmentWithFileByStudent(req.dbUser!, assignmentId, {
        submissionText,
        isDraft,
        attachment,
      });
      return res.json(saved);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to submit assignment.');
    }
  });

  router.get(
    '/portal/receipts/:receiptNumber',
    requirePortalAuth,
    requirePasswordChanged,
    async (req: AuthRequest, res: Response) => {
      if (req.dbUser!.role === 'teacher') {
        return res.status(403).json({ error: 'Forbidden: Teachers do not have access to financial records.' });
      }
      const receiptNumber = cleanString(req.params.receiptNumber, 64);
      if (!receiptNumber) {
        return res.status(400).json({ error: 'Receipt number is required.' });
      }
      try {
        const receipt = await getReceiptByNumberForPortal(req.dbUser!, receiptNumber);
        return res.json({ receipt });
      } catch (error) {
        return handlePortalError(res, error, 'Unable to load payment receipt.');
      }
    }
  );

  router.post('/student/notifications/:id/read', ...studentGuard, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid notification ID.' });
    try {
      const updated = await markNotificationReadForUser(req.dbUser!, id);
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to mark notification read.');
    }
  });

  router.get('/student/timetable/export.xlsx', ...studentGuard, async (req: AuthRequest, res: Response) => {
    try {
      const data = await getStudentDashboardData(req.dbUser!);
      if (!data.timetableSheet) {
        return res.status(404).json({ error: 'No published class timetable available to export yet.' });
      }
      const buffer = await buildClassTimetableXlsxBuffer(data.timetableSheet);
      const classSlug = formatClassLabel(
        data.timetableSheet.className,
        data.timetableSheet.arm
      )
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="dlight-${classSlug}-timetable.xlsx"`
      );
      return res.send(buffer);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to export class timetable.');
    }
  });

  // ============================================================================
  // DIRECTOR READ-ONLY OVERSIGHT ROUTES
  // ============================================================================
  const directorGuard = [requirePortalAuth, requirePasswordChanged, requireRole('director')];

  router.use('/director', ...directorGuard, (req: AuthRequest, res: Response, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(403).json({
        error: 'Forbidden: Director oversight endpoints are strictly read-only.',
      });
    }
    return next();
  });

  router.get('/director/overview', async (req: AuthRequest, res: Response) => {
    try {
      const data = await getDirectorOverview(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load director executive overview.');
    }
  });

  router.get('/director/students', async (req: AuthRequest, res: Response) => {
    try {
      const rows = await listStudentsForDirector(req.dbUser!);
      return res.json({ students: rows });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load student records.');
    }
  });

  router.get('/director/students/:id', async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }
    try {
      const detail = await getStudentDetailForDirector(req.dbUser!, id);
      if (!detail) return res.status(404).json({ error: 'Student not found.' });
      return res.json(detail);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load student 360° profile.');
    }
  });

  router.get('/director/teachers', async (req: AuthRequest, res: Response) => {
    try {
      const rows = await listTeachersForDirector(req.dbUser!);
      return res.json({ teachers: rows });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load teacher records.');
    }
  });

  router.get('/director/teachers/:id', async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid teacher ID.' });
    }
    try {
      const detail = await getTeacherDetailForDirector(req.dbUser!, id);
      if (!detail) return res.status(404).json({ error: 'Teacher not found.' });
      return res.json(detail);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load teacher 360° profile.');
    }
  });

  router.get('/director/academics', async (req: AuthRequest, res: Response) => {
    try {
      const data = await getAcademicsForDirector(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load academic structure.');
    }
  });

  router.get('/director/classes/:id/students', async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid class ID.' });
    }
    try {
      const data = await getClassRosterForDirector(req.dbUser!, id);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load class roster.');
    }
  });

  router.get('/director/attendance', async (req: AuthRequest, res: Response) => {
    const month = cleanString(req.query.month, 16) || undefined;
    try {
      const data = await getAttendanceOversightForDirector(req.dbUser!, month);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load attendance oversight data.');
    }
  });

  router.get('/director/results', async (req: AuthRequest, res: Response) => {
    try {
      const data = await getResultsOversightForDirector(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load results and promotion oversight data.');
    }
  });

  router.get('/director/assignments', async (req: AuthRequest, res: Response) => {
    try {
      const rows = await getAssignmentsOversightForDirector(req.dbUser!);
      return res.json({ assignments: rows });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load assignments oversight.');
    }
  });

  router.get('/director/assignments/:assignmentId/submissions', async (req: AuthRequest, res: Response) => {
    const assignmentId = Number(req.params.assignmentId);
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
      return res.status(400).json({ error: 'Invalid assignment ID.' });
    }
    try {
      const data = await getAssignmentSubmissionsForDirector(req.dbUser!, assignmentId);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load assignment submissions.');
    }
  });

  router.get('/director/timetables', async (req: AuthRequest, res: Response) => {
    const rawClassId = req.query.classId ? Number(req.query.classId) : undefined;
    const classId = rawClassId && Number.isInteger(rawClassId) && rawClassId > 0 ? rawClassId : undefined;
    try {
      const data = await getTimetableWorkspaceForDirector(req.dbUser!, classId);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load timetable oversight workspace.');
    }
  });

  router.get('/director/timetables/versions/:sheetId', async (req: AuthRequest, res: Response) => {
    const sheetId = Number(req.params.sheetId);
    if (!Number.isInteger(sheetId) || sheetId <= 0) {
      return res.status(400).json({ error: 'Invalid timetable version ID.' });
    }
    try {
      const sheet = await getTimetableVersionForDirector(req.dbUser!, sheetId);
      if (!sheet) return res.status(404).json({ error: 'Timetable version not found.' });
      return res.json({ sheet });
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load timetable version.');
    }
  });

  router.get('/director/timetables/export.xlsx', async (req: AuthRequest, res: Response) => {
    const sheetId = req.query.sheetId ? Number(req.query.sheetId) : undefined;
    const classId = req.query.classId ? Number(req.query.classId) : undefined;
    try {
      let targetSheet = null;
      if (sheetId && Number.isInteger(sheetId) && sheetId > 0) {
        targetSheet = await getTimetableVersionForDirector(req.dbUser!, sheetId);
      } else {
        const workspace = await getTimetableWorkspaceForDirector(
          req.dbUser!,
          classId && Number.isInteger(classId) && classId > 0 ? classId : undefined
        );
        targetSheet = workspace.publishedSheet ?? workspace.draftSheet ?? null;
      }

      if (!targetSheet) {
        return res.status(404).json({ error: 'No saved timetable found for export.' });
      }

      const buffer = await buildClassTimetableXlsxBuffer(targetSheet);
      const classSlug = formatClassLabel(targetSheet.className, targetSheet.arm)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="dlight-${classSlug}-timetable-v${targetSheet.versionNumber}.xlsx"`
      );
      return res.send(buffer);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to export Excel timetable.');
    }
  });

  router.get('/director/finance', async (req: AuthRequest, res: Response) => {
    try {
      const data = await getFinancialDashboardForDirector(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load financial oversight ledger.');
    }
  });

  router.get('/director/content-settings', async (req: AuthRequest, res: Response) => {
    try {
      const data = await getContentAndSettingsForDirector(req.dbUser!);
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load content and school settings.');
    }
  });

  router.get('/director/reports', async (req: AuthRequest, res: Response) => {
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : undefined;
    const termId = req.query.termId ? Number(req.query.termId) : undefined;
    const classId = req.query.classId ? Number(req.query.classId) : undefined;
    try {
      const data = await getReportsAnalyticsForDirector(req.dbUser!, {
        sessionId: sessionId && Number.isInteger(sessionId) && sessionId > 0 ? sessionId : undefined,
        termId: termId && Number.isInteger(termId) && termId > 0 ? termId : undefined,
        classId: classId && Number.isInteger(classId) && classId > 0 ? classId : undefined,
      });
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load analytics reports.');
    }
  });

  router.get('/director/audit-logs', async (req: AuthRequest, res: Response) => {
    try {
      const data = await listAuditLogsForDirector(req.dbUser!, {
        search: cleanString(req.query.search, 120) || undefined,
        actorRole: cleanString(req.query.actorRole, 40) || undefined,
        targetType: cleanString(req.query.targetType, 60) || undefined,
        action: cleanString(req.query.action, 80) || undefined,
        status: cleanString(req.query.status, 24) || undefined,
        dateFrom: cleanString(req.query.dateFrom, 20) || undefined,
        dateTo: cleanString(req.query.dateTo, 20) || undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        offset: req.query.offset ? Number(req.query.offset) : undefined,
      });
      return res.json(data);
    } catch (error) {
      return handlePortalError(res, error, 'Unable to load audit logs.');
    }
  });

  return router;
}
