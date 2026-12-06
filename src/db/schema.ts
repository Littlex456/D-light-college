import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email'),
    portalId: text('portal_id').unique(),
    displayName: text('display_name'),
    role: text('role').notNull().default('student'), // strictly: 'director' | 'principal' | 'teacher' | 'student'
    passwordHash: text('password_hash'),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    tokenVersion: integer('token_version').notNull().default(1),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('users_role_idx').on(table.role),
    index('users_email_idx').on(table.email),
  ]
);

export const loginAttempts = pgTable(
  'login_attempts',
  {
    id: serial('id').primaryKey(),
    identifier: text('identifier').notNull(),
    ipAddress: text('ip_address').notNull(),
    failedCount: integer('failed_count').notNull().default(0),
    lockedUntil: timestamp('locked_until'),
    lastAttemptAt: timestamp('last_attempt_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('login_attempts_identifier_ip_idx').on(table.identifier, table.ipAddress),
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id')
      .references(() => users.id, { onDelete: 'set null' }),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    details: text('details').notNull(),
    previousValuesJson: text('previous_values_json'),
    updatedValuesJson: text('updated_values_json'),
    status: text('status').notNull().default('success'),
    failureReason: text('failure_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_actor_idx').on(table.actorUserId),
    index('audit_logs_created_idx').on(table.createdAt),
    index('audit_logs_target_type_idx').on(table.targetType),
    index('audit_logs_action_idx').on(table.action),
  ]
);

export const academicSessions = pgTable('academic_sessions', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  isCurrent: boolean('is_current').notNull().default(false),
  startsAt: text('starts_at'),
  endsAt: text('ends_at'),
  isClosed: boolean('is_closed').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const academicTerms = pgTable(
  'academic_terms',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .references(() => academicSessions.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    isCurrent: boolean('is_current').notNull().default(false),
    isClosed: boolean('is_closed').notNull().default(false),
    startsAt: text('starts_at'),
    endsAt: text('ends_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('academic_terms_session_name_idx').on(table.sessionId, table.name)]
);

export const teachers = pgTable(
  'teachers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    teacherCode: text('teacher_code').notNull().unique(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    gender: text('gender').notNull(),
    phone: text('phone'),
    email: text('email'),
    qualification: text('qualification'),
    profilePictureUrl: text('profile_picture_url'),
    employmentStatus: text('employment_status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('teachers_status_idx').on(table.employmentStatus)]
);

export const schoolClasses = pgTable(
  'school_classes',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    arm: text('arm').notNull(),
    section: text('section').notNull(),
    capacity: integer('capacity').notNull().default(40),
    classTeacherId: integer('class_teacher_id').references(() => teachers.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('school_classes_name_arm_idx').on(table.name, table.arm)]
);

export const appSeedFlags = pgTable('app_seed_flags', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  appliedAt: timestamp('applied_at').defaultNow().notNull(),
});

export const subjects = pgTable('subjects', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull().unique(),
  section: text('section').notNull().default('All'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const classSubjects = pgTable(
  'class_subjects',
  {
    id: serial('id').primaryKey(),
    classId: integer('class_id')
      .references(() => schoolClasses.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    isActive: boolean('is_active').notNull().default(true),
    availableFromSessionId: integer('available_from_session_id').references(
      () => academicSessions.id,
      { onDelete: 'set null' }
    ),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('class_subjects_class_subject_idx').on(table.classId, table.subjectId)]
);

export const students = pgTable(
  'students',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    studentCode: text('student_code').notNull().unique(),
    firstName: text('first_name').notNull(),
    middleName: text('middle_name'),
    lastName: text('last_name').notNull(),
    gender: text('gender').notNull(),
    dateOfBirth: text('date_of_birth').notNull(),
    classId: integer('class_id').references(() => schoolClasses.id, { onDelete: 'set null' }),
    profilePictureUrl: text('profile_picture_url'),
    profilePictureData: text('profile_picture_data'),
    profilePictureMimeType: text('profile_picture_mime_type'),
    guardianName: text('guardian_name').notNull(),
    guardianPhone: text('guardian_phone').notNull(),
    residentialAddress: text('residential_address'),
    enrollmentStatus: text('enrollment_status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('students_class_idx').on(table.classId),
    index('students_status_idx').on(table.enrollmentStatus),
  ]
);

export const teacherAssignments = pgTable(
  'teacher_assignments',
  {
    id: serial('id').primaryKey(),
    teacherId: integer('teacher_id')
      .references(() => teachers.id, { onDelete: 'cascade' })
      .notNull(),
    classId: integer('class_id')
      .references(() => schoolClasses.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    isClassTeacher: boolean('is_class_teacher').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    assignedByUserId: integer('assigned_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
    endedAt: timestamp('ended_at'),
  },
  (table) => [
    index('ta_teacher_active_idx').on(table.teacherId, table.isActive),
    index('ta_class_subject_idx').on(table.classId, table.subjectId),
  ]
);

export const timetableEntries = pgTable(
  'timetable_entries',
  {
    id: serial('id').primaryKey(),
    classId: integer('class_id')
      .references(() => schoolClasses.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    teacherId: integer('teacher_id')
      .references(() => teachers.id, { onDelete: 'set null' }),
    dayOfWeek: text('day_of_week').notNull(),
    startTime: text('start_time').notNull(),
    endTime: text('end_time').notNull(),
    room: text('room'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('timetable_class_idx').on(table.classId),
    index('timetable_teacher_idx').on(table.teacherId),
  ]
);

export const timetableSheets = pgTable(
  'timetable_sheets',
  {
    id: serial('id').primaryKey(),
    classId: integer('class_id')
      .references(() => schoolClasses.id, { onDelete: 'cascade' })
      .notNull(),
    sessionId: integer('session_id').references(() => academicSessions.id, {
      onDelete: 'set null',
    }),
    termId: integer('term_id').references(() => academicTerms.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    status: text('status').notNull().default('draft'), // 'draft' | 'published' | 'archived'
    versionNumber: integer('version_number').notNull().default(1),
    isDraft: boolean('is_draft').notNull().default(true),
    columnsJson: text('columns_json').notNull(),
    rowsJson: text('rows_json').notNull(),
    mergesJson: text('merges_json').notNull().default('[]'),
    notes: text('notes'),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    publishedByUserId: integer('published_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    publishedAt: timestamp('published_at'),
    archivedAt: timestamp('archived_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('tts_class_status_idx').on(table.classId, table.status),
    index('tts_term_idx').on(table.termId),
    index('tts_class_version_idx').on(table.classId, table.versionNumber),
  ]
);

export const timetableSheetCells = pgTable(
  'timetable_sheet_cells',
  {
    id: serial('id').primaryKey(),
    sheetId: integer('sheet_id')
      .references(() => timetableSheets.id, { onDelete: 'cascade' })
      .notNull(),
    rowKey: text('row_key').notNull(),
    colKey: text('col_key').notNull(),
    cellType: text('cell_type').notNull().default('lesson'), // 'empty' | 'lesson' | 'break' | 'assembly' | 'lunch' | 'activity'
    subjectId: integer('subject_id').references(() => subjects.id, {
      onDelete: 'set null',
    }),
    subjectNameSnapshot: text('subject_name_snapshot'),
    teacherId: integer('teacher_id').references(() => teachers.id, {
      onDelete: 'set null',
    }),
    teacherNameSnapshot: text('teacher_name_snapshot'),
    room: text('room'),
    customLabel: text('custom_label'),
    startTimeOverride: text('start_time_override'),
    endTimeOverride: text('end_time_override'),
    bgColor: text('bg_color'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ttsc_sheet_row_col_idx').on(table.sheetId, table.rowKey, table.colKey),
    index('ttsc_sheet_idx').on(table.sheetId),
    index('ttsc_teacher_idx').on(table.teacherId),
    index('ttsc_subject_idx').on(table.subjectId),
  ]
);

export const studentAttendance = pgTable(
  'student_attendance',
  {
    id: serial('id').primaryKey(),
    studentId: integer('student_id')
      .references(() => students.id, { onDelete: 'cascade' })
      .notNull(),
    classId: integer('class_id')
      .references(() => schoolClasses.id, { onDelete: 'cascade' })
      .notNull(),
    termId: integer('term_id').references(() => academicTerms.id, { onDelete: 'set null' }),
    date: text('date').notNull(),
    status: text('status').notNull(), // 'present' | 'absent' | 'late'
    markedByTeacherId: integer('marked_by_teacher_id').references(() => teachers.id, {
      onDelete: 'set null',
    }),
    remarks: text('remarks'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('student_attendance_student_date_idx').on(table.studentId, table.date),
    index('student_attendance_class_date_idx').on(table.classId, table.date),
  ]
);

export const geofenceSettings = pgTable('geofence_settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  radiusMeters: integer('radius_meters').notNull().default(250),
  resumptionTime: text('resumption_time').notNull().default('07:45'),
  closingTime: text('closing_time').notNull().default('15:30'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const teacherAttendance = pgTable(
  'teacher_attendance',
  {
    id: serial('id').primaryKey(),
    teacherId: integer('teacher_id')
      .references(() => teachers.id, { onDelete: 'cascade' })
      .notNull(),
    date: text('date').notNull(),
    checkInTime: text('check_in_time').notNull(),
    checkOutTime: text('check_out_time'),
    checkInAt: timestamp('check_in_at', { withTimezone: true }),
    checkOutAt: timestamp('check_out_at', { withTimezone: true }),
    checkInLat: doublePrecision('check_in_lat'),
    checkInLng: doublePrecision('check_in_lng'),
    checkInDistanceMeters: integer('check_in_distance_meters'),
    checkOutLat: doublePrecision('check_out_lat'),
    checkOutLng: doublePrecision('check_out_lng'),
    checkOutDistanceMeters: integer('check_out_distance_meters'),
    isLate: boolean('is_late').notNull().default(false),
    lateMinutes: integer('late_minutes').notNull().default(0),
    locationNote: text('location_note'),
    status: text('status').notNull().default('present'),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('teacher_attendance_teacher_date_idx').on(table.teacherId, table.date)]
);

export const teacherAttendanceAttempts = pgTable(
  'teacher_attendance_attempts',
  {
    id: serial('id').primaryKey(),
    teacherId: integer('teacher_id')
      .references(() => teachers.id, { onDelete: 'cascade' })
      .notNull(),
    date: text('date').notNull(),
    attemptType: text('attempt_type').notNull(), // 'check_in' | 'check_out'
    reportedLatitude: doublePrecision('reported_latitude'),
    reportedLongitude: doublePrecision('reported_longitude'),
    accuracyMeters: integer('accuracy_meters'),
    distanceMeters: integer('distance_meters'),
    outcome: text('outcome').notNull(), // 'accepted' | 'rejected_outside_radius' | 'rejected_duplicate' | 'rejected_invalid_gps'
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('taa_teacher_date_idx').on(table.teacherId, table.date)]
);

export const assignments = pgTable(
  'assignments',
  {
    id: serial('id').primaryKey(),
    title: text('title').notNull(),
    instructions: text('instructions').notNull(),
    classId: integer('class_id')
      .references(() => schoolClasses.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    teacherId: integer('teacher_id')
      .references(() => teachers.id, { onDelete: 'set null' }),
    dueDate: text('due_date').notNull(),
    maxScore: integer('max_score').notNull().default(20),
    attachmentName: text('attachment_name'),
    attachmentMimeType: text('attachment_mime_type'),
    attachmentData: text('attachment_data'),
    status: text('status').notNull().default('published'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('assignments_class_idx').on(table.classId),
    index('assignments_teacher_idx').on(table.teacherId),
  ]
);

export const assignmentSubmissions = pgTable(
  'assignment_submissions',
  {
    id: serial('id').primaryKey(),
    assignmentId: integer('assignment_id')
      .references(() => assignments.id, { onDelete: 'cascade' })
      .notNull(),
    studentId: integer('student_id')
      .references(() => students.id, { onDelete: 'cascade' })
      .notNull(),
    submissionText: text('submission_text').notNull(),
    attachmentName: text('attachment_name'),
    attachmentMimeType: text('attachment_mime_type'),
    attachmentData: text('attachment_data'),
    isDraft: boolean('is_draft').notNull().default(false),
    score: integer('score'),
    feedback: text('feedback'),
    gradeReleased: boolean('grade_released').notNull().default(false),
    status: text('status').notNull().default('submitted'), // 'draft' | 'submitted' | 'late_submission' | 'graded'
    submittedAt: timestamp('submitted_at').defaultNow().notNull(),
    gradedAt: timestamp('graded_at'),
  },
  (table) => [uniqueIndex('submission_assignment_student_idx').on(table.assignmentId, table.studentId)]
);

export const gradingScales = pgTable('grading_scales', {
  id: serial('id').primaryKey(),
  grade: text('grade').notNull().unique(),
  minScore: integer('min_score').notNull(),
  maxScore: integer('max_score').notNull(),
  remark: text('remark').notNull(),
  displayOrder: integer('display_order').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const assessmentComponents = pgTable('assessment_components', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  maxScore: integer('max_score').notNull(),
  displayOrder: integer('display_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const promotionRuns = pgTable(
  'promotion_runs',
  {
    id: serial('id').primaryKey(),
    fromSessionId: integer('from_session_id')
      .references(() => academicSessions.id, { onDelete: 'restrict' })
      .notNull(),
    toSessionId: integer('to_session_id')
      .references(() => academicSessions.id, { onDelete: 'restrict' })
      .notNull(),
    executedByUserId: integer('executed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('completed'),
    totalProcessed: integer('total_processed').notNull().default(0),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('promotion_runs_from_to_idx').on(table.fromSessionId, table.toSessionId)]
);

export const studentPromotions = pgTable(
  'student_promotions',
  {
    id: serial('id').primaryKey(),
    promotionRunId: integer('promotion_run_id')
      .references(() => promotionRuns.id, { onDelete: 'cascade' })
      .notNull(),
    studentId: integer('student_id')
      .references(() => students.id, { onDelete: 'cascade' })
      .notNull(),
    fromClassId: integer('from_class_id').references(() => schoolClasses.id, {
      onDelete: 'set null',
    }),
    toClassId: integer('to_class_id').references(() => schoolClasses.id, {
      onDelete: 'set null',
    }),
    action: text('action').notNull(), // 'promoted' | 'repeated' | 'demoted' | 'graduated'
    isOverridden: boolean('is_overridden').notNull().default(false),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('student_promotions_run_student_idx').on(table.promotionRunId, table.studentId)]
);

export const assessmentResults = pgTable(
  'assessment_results',
  {
    id: serial('id').primaryKey(),
    studentId: integer('student_id')
      .references(() => students.id, { onDelete: 'cascade' })
      .notNull(),
    classId: integer('class_id')
      .references(() => schoolClasses.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    termId: integer('term_id')
      .references(() => academicTerms.id, { onDelete: 'cascade' })
      .notNull(),
    teacherId: integer('teacher_id').references(() => teachers.id, { onDelete: 'set null' }),
    caScore: integer('ca_score').notNull().default(0),
    examScore: integer('exam_score').notNull().default(0),
    componentScoresJson: text('component_scores_json'),
    gradingSnapshotJson: text('grading_snapshot_json'),
    subjectNameSnapshot: text('subject_name_snapshot'),
    totalScore: integer('total_score').notNull().default(0),
    grade: text('grade').notNull().default('F'),
    remark: text('remark'),
    teacherRemark: text('teacher_remark'),
    principalRemark: text('principal_remark'),
    rejectionReason: text('rejection_reason'),
    status: text('status').notNull().default('draft'), // 'draft' | 'submitted' | 'approved' | 'rejected'
    isApproved: boolean('is_approved').notNull().default(false),
    approvedByUserId: integer('approved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    submittedAt: timestamp('submitted_at'),
    approvedAt: timestamp('approved_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('results_student_subject_term_idx').on(
      table.studentId,
      table.subjectId,
      table.termId
    ),
    index('results_class_term_idx').on(table.classId, table.termId),
  ]
);

export const feeCategories = pgTable('fee_categories', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description'),
  isCompulsoryDefault: boolean('is_compulsory_default').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const classFeeStructures = pgTable(
  'class_fee_structures',
  {
    id: serial('id').primaryKey(),
    categoryId: integer('category_id')
      .references(() => feeCategories.id, { onDelete: 'restrict' })
      .notNull(),
    classId: integer('class_id')
      .references(() => schoolClasses.id, { onDelete: 'cascade' })
      .notNull(),
    sessionId: integer('session_id')
      .references(() => academicSessions.id, { onDelete: 'cascade' })
      .notNull(),
    termId: integer('term_id')
      .references(() => academicTerms.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    description: text('description'),
    amount: integer('amount').notNull(),
    dueDate: text('due_date').notNull(),
    isCompulsory: boolean('is_compulsory').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('cfs_class_term_idx').on(table.classId, table.termId),
    index('cfs_category_idx').on(table.categoryId),
  ]
);

export const schoolFees = pgTable(
  'school_fees',
  {
    id: serial('id').primaryKey(),
    studentId: integer('student_id')
      .references(() => students.id, { onDelete: 'cascade' })
      .notNull(),
    termId: integer('term_id').references(() => academicTerms.id, { onDelete: 'set null' }),
    sessionId: integer('session_id').references(() => academicSessions.id, { onDelete: 'set null' }),
    feeStructureId: integer('fee_structure_id').references(() => classFeeStructures.id, {
      onDelete: 'set null',
    }),
    categoryId: integer('category_id').references(() => feeCategories.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    description: text('description'),
    amountDue: integer('amount_due').notNull(),
    amountPaid: integer('amount_paid').notNull().default(0),
    isCompulsory: boolean('is_compulsory').notNull().default(true),
    status: text('status').notNull().default('unpaid'), // 'unpaid' | 'partially_paid' | 'paid'
    dueDate: text('due_date').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('school_fees_student_idx').on(table.studentId),
    index('school_fees_student_term_idx').on(table.studentId, table.termId),
  ]
);

export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: serial('id').primaryKey(),
    feeId: integer('fee_id')
      .references(() => schoolFees.id, { onDelete: 'restrict' })
      .notNull(),
    studentId: integer('student_id')
      .references(() => students.id, { onDelete: 'restrict' })
      .notNull(),
    receiptNumber: text('receipt_number').notNull().unique(),
    amount: integer('amount').notNull(),
    paymentMethod: text('payment_method').notNull(), // 'Cash' | 'Bank Transfer' | 'Other'
    paymentDate: text('payment_date').notNull(),
    reference: text('reference'),
    notes: text('notes'),
    transactionType: text('transaction_type').notNull().default('payment'), // 'payment' | 'reversal' | 'adjustment'
    status: text('status').notNull().default('completed'), // 'completed' | 'reversed'
    parentTransactionId: integer('parent_transaction_id'),
    reversedAt: timestamp('reversed_at'),
    reversedByUserId: integer('reversed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    reversalReason: text('reversal_reason'),
    idempotencyKey: text('idempotency_key').unique(),
    recordedByUserId: integer('recorded_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('pt_fee_idx').on(table.feeId),
    index('pt_student_idx').on(table.studentId),
    index('pt_date_idx').on(table.paymentDate),
    index('pt_parent_idx').on(table.parentTransactionId),
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    recipientUserId: integer('recipient_user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    recipientRole: text('recipient_role').notNull().default('all'),
    classId: integer('class_id').references(() => schoolClasses.id, { onDelete: 'cascade' }),
    targetClassIdsJson: text('target_class_ids_json'),
    title: text('title').notNull(),
    message: text('message').notNull(),
    isRead: boolean('is_read').notNull().default(false),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('notifications_user_idx').on(table.recipientUserId),
    index('notifications_role_idx').on(table.recipientRole),
  ]
);

export const notificationReads = pgTable(
  'notification_reads',
  {
    id: serial('id').primaryKey(),
    notificationId: integer('notification_id')
      .references(() => notifications.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    readAt: timestamp('read_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('notification_reads_notif_user_idx').on(table.notificationId, table.userId),
  ]
);

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    categoriesJson: text('categories_json').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('push_subscriptions_user_idx').on(table.userId)]
);

// Phase 1 Public Tables
export const schoolInfo = pgTable('school_info', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  schoolName: text('school_name').notNull(),
  motto: text('motto').notNull(),
  shortDescription: text('short_description').notNull(),
  address: text('address').notNull(),
  city: text('city').notNull(),
  phone: text('phone').notNull(),
  secondaryPhone: text('secondary_phone').notNull(),
  admissionsEmail: text('admissions_email').notNull(),
  generalEmail: text('general_email').notNull(),
  officeHoursWeekday: text('office_hours_weekday').notNull(),
  officeHoursWeekend: text('office_hours_weekend').notNull(),
  welcomeHeading: text('welcome_heading').notNull(),
  welcomeMessage: text('welcome_message').notNull(),
  principalName: text('principal_name').notNull(),
  principalTitle: text('principal_title').notNull(),
  directorName: text('director_name').notNull().default('Mr. Sulaimon Adio'),
  directorTitle: text('director_title').notNull().default('Director'),
  logoData: text('logo_data'),
  logoMimeType: text('logo_mime_type'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const announcements = pgTable('announcements', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  body: text('body').notNull(),
  category: text('category').notNull(),
  audience: text('audience').notNull().default('all'), // 'all' | 'public' | 'teachers' | 'students'
  classId: integer('class_id').references(() => schoolClasses.id, { onDelete: 'set null' }),
  targetClassIdsJson: text('target_class_ids_json'),
  priority: text('priority').notNull().default('normal'), // 'normal' | 'high' | 'urgent'
  startDate: text('start_date'),
  expiresAt: text('expires_at'),
  imageData: text('image_data'),
  imageMimeType: text('image_mime_type'),
  isBanner: boolean('is_banner').notNull().default(false),
  isPublished: boolean('is_published').notNull().default(true),
  publishedAt: text('published_at').notNull(),
  authorId: integer('author_id').references(() => users.id),
  updatedByUid: text('updated_by_uid'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const galleryItems = pgTable('gallery_items', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  caption: text('caption').notNull(),
  category: text('category').notNull(),
  imageUrl: text('image_url').notNull(),
  imageData: text('image_data'),
  mimeType: text('mime_type').notNull().default('image/jpeg'),
  displayOrder: integer('display_order').notNull().default(0),
  isPublished: boolean('is_published').notNull().default(true),
  updatedByUid: text('updated_by_uid'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const schoolDocuments = pgTable('school_documents', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  category: text('category').notNull(),
  audience: text('audience').notNull().default('both'), // 'both' | 'all' | 'teachers' | 'students' | 'public'
  fileSizeLabel: text('file_size_label').notNull(),
  contentSummary: text('content_summary').notNull(),
  pdfData: text('pdf_data'),
  pdfMimeType: text('pdf_mime_type'),
  pdfFilename: text('pdf_filename'),
  publishedAt: text('published_at'),
  isPublished: boolean('is_published').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const pageImages = pgTable('page_images', {
  id: serial('id').primaryKey(),
  slotKey: text('slot_key').notNull().unique(),
  pageName: text('page_name').notNull(),
  label: text('label').notNull(),
  altText: text('alt_text').notNull(),
  imageData: text('image_data').notNull(),
  mimeType: text('mime_type').notNull().default('image/jpeg'),
  updatedByUid: text('updated_by_uid'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const admissionApplications = pgTable('admission_applications', {
  id: serial('id').primaryKey(),
  referenceCode: text('reference_code').notNull().unique(),
  studentFirstName: text('student_first_name').notNull(),
  studentMiddleName: text('student_middle_name'),
  studentLastName: text('student_last_name').notNull(),
  dateOfBirth: text('date_of_birth').notNull(),
  gender: text('gender').notNull(),
  nationality: text('nationality').notNull(),
  stateOfOrigin: text('state_of_origin').notNull(),
  applyingForSection: text('applying_for_section').notNull(),
  applyingForClass: text('applying_for_class').notNull(),
  academicSession: text('academic_session').notNull(),
  previousSchool: text('previous_school'),
  lastClassCompleted: text('last_class_completed'),
  parentFullName: text('parent_full_name').notNull(),
  parentRelationship: text('parent_relationship').notNull(),
  parentEmail: text('parent_email').notNull(),
  parentPhone: text('parent_phone').notNull(),
  residentialAddress: text('residential_address').notNull(),
  medicalNotes: text('medical_notes'),
  guardianConsent: boolean('guardian_consent').notNull().default(false),
  status: text('status').notNull().default('submitted'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const contactEnquiries = pgTable('contact_enquiries', {
  id: serial('id').primaryKey(),
  fullName: text('full_name').notNull(),
  email: text('email').notNull(),
  phone: text('phone').notNull(),
  enquiryType: text('enquiry_type').notNull(),
  subject: text('subject').notNull(),
  message: text('message').notNull(),
  status: text('status').notNull().default('new'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Relations
export const usersRelations = relations(users, ({ one, many }) => ({
  teacherProfile: one(teachers, { fields: [users.id], references: [teachers.userId] }),
  studentProfile: one(students, { fields: [users.id], references: [students.userId] }),
  announcements: many(announcements),
}));

export const teachersRelations = relations(teachers, ({ one, many }) => ({
  user: one(users, { fields: [teachers.userId], references: [users.id] }),
  assignments: many(teacherAssignments),
}));

export const studentsRelations = relations(students, ({ one }) => ({
  user: one(users, { fields: [students.userId], references: [users.id] }),
  schoolClass: one(schoolClasses, { fields: [students.classId], references: [schoolClasses.id] }),
}));

export const announcementsRelations = relations(announcements, ({ one }) => ({
  author: one(users, {
    fields: [announcements.authorId],
    references: [users.id],
  }),
}));
