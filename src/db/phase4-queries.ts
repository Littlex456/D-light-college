import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { jsPDF } from 'jspdf';
import { formatClassLabel, getOfficialClassOrder } from '../lib/academic-helpers.ts';
import { PortalDbUser } from '../middleware/auth.ts';
import { GalleryCategory } from '../types/school.ts';
import { DbTx, db, withRlsContext } from './index.ts';
import { PortalHttpError } from './portal-queries.ts';
import {
  academicSessions,
  academicTerms,
  announcements,
  auditLogs,
  classFeeStructures,
  feeCategories,
  galleryItems,
  notifications,
  pageImages,
  paymentTransactions,
  schoolClasses,
  schoolDocuments,
  schoolFees,
  schoolInfo,
  students,
  users,
} from './schema.ts';

export const ALLOWED_PAYMENT_METHODS = [
  'Cash',
  'Bank Transfer',
  'Other',
] as const;

export const ALLOWED_DOCUMENT_CATEGORIES = [
  'School calendar',
  'Examination timetable',
  'Student handbook',
  'Rules and regulations',
  'Staff documents',
  'Newsletters',
] as const;

export const PUBLIC_PAGE_IMAGE_SLOTS: Array<{
  slotKey: string;
  pageName: string;
  label: string;
  defaultAlt: string;
}> = [
  {
    slotKey: 'home_hero',
    pageName: 'Home',
    label: 'Home Hero Campus Banner',
    defaultAlt: "D'Light College campus courtyard in Soyoye, Abeokuta",
  },
  {
    slotKey: 'home_principal',
    pageName: 'Home',
    label: 'Home Principal Welcome Portrait',
    defaultAlt: "Mr. Wasiu Adio, Principal of D'Light College",
  },
  {
    slotKey: 'home_secondary',
    pageName: 'Home',
    label: 'Home Junior Secondary Pathway Card',
    defaultAlt: "Junior Secondary learners at D'Light College",
  },
  {
    slotKey: 'home_sss',
    pageName: 'Home',
    label: 'Home Senior Secondary Pathway Card',
    defaultAlt: "Senior Secondary scholars at D'Light College",
  },
  {
    slotKey: 'home_lab',
    pageName: 'Home',
    label: 'Home Science Laboratory Feature',
    defaultAlt: "Science laboratory at D'Light College",
  },
  {
    slotKey: 'about_campus',
    pageName: 'About',
    label: 'About Page Campus Overview',
    defaultAlt: "D'Light College school environment in Ogun State",
  },
  {
    slotKey: 'about_director',
    pageName: 'About',
    label: 'About Page Director Portrait',
    defaultAlt: "Mr. Sulaimon Adio, Director of D'Light College",
  },
  {
    slotKey: 'about_principal',
    pageName: 'About',
    label: 'About Page Principal Portrait',
    defaultAlt: "Mr. Wasiu Adio, Principal of D'Light College",
  },
  {
    slotKey: 'about_lab',
    pageName: 'About',
    label: 'About Page Laboratory Showcase',
    defaultAlt: "D'Light College STEM laboratory",
  },
  {
    slotKey: 'academics_jss',
    pageName: 'Academics',
    label: 'Academics Junior Secondary Image',
    defaultAlt: "Junior secondary STEM classes at D'Light College",
  },
  {
    slotKey: 'academics_sss',
    pageName: 'Academics',
    label: 'Academics Senior Secondary Image',
    defaultAlt: "Senior secondary students in Abeokuta",
  },
];

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_GALLERY_CATEGORIES = new Set<Exclude<GalleryCategory, 'All'>>([
  'Campus',
  'Junior Secondary',
  'Senior Secondary',
  'STEM & Labs',
]);

async function writePhase4AuditLog(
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

export function normalizeFeeStatus(status: string): 'unpaid' | 'partially_paid' | 'paid' {
  if (status === 'paid') return 'paid';
  if (status === 'partial' || status === 'partially_paid') return 'partially_paid';
  return 'unpaid';
}

export function resolveDocumentAudience(category: string, requestedAudience?: string): string {
  const catLower = category.trim().toLowerCase();
  if (catLower === 'student handbook') return 'students';
  if (catLower === 'staff documents') return 'teachers';
  if (
    catLower === 'school calendar' ||
    catLower === 'examination timetable' ||
    catLower === 'rules and regulations' ||
    catLower === 'newsletters'
  ) {
    return 'both';
  }
  if (
    requestedAudience &&
    ['both', 'all', 'students', 'teachers', 'public'].includes(requestedAudience)
  ) {
    return requestedAudience;
  }
  return 'both';
}

function validateImagePayload(
  rawBase64: unknown,
  rawMimeType: unknown,
  maxBytes = 2.5 * 1024 * 1024
): { data: string; mimeType: string } {
  const mimeType = typeof rawMimeType === 'string' ? rawMimeType.trim().toLowerCase() : '';
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    throw new PortalHttpError(400, 'Only JPEG, PNG, or WebP images are supported.');
  }
  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) {
    throw new PortalHttpError(400, 'Image file content is required.');
  }
  const clean = rawBase64.includes(';base64,')
    ? rawBase64.split(';base64,')[1].trim()
    : rawBase64.trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(clean)) {
    throw new PortalHttpError(400, 'Invalid base64 image payload.');
  }
  const buf = Buffer.from(clean, 'base64');
  if (buf.length === 0 || buf.length > maxBytes) {
    throw new PortalHttpError(
      400,
      `Image file must be between 1 byte and ${(maxBytes / (1024 * 1024)).toFixed(1)} MB.`
    );
  }
  return { data: clean, mimeType };
}

function validatePdfPayload(
  rawBase64: unknown,
  rawMimeType: unknown,
  rawFilename: unknown,
  maxBytes = 4 * 1024 * 1024
): { data: string; mimeType: string; filename: string; fileSizeLabel: string } {
  const mimeType = typeof rawMimeType === 'string' ? rawMimeType.trim().toLowerCase() : '';
  if (mimeType !== 'application/pdf') {
    throw new PortalHttpError(400, 'Only valid PDF (.pdf) documents are permitted.');
  }
  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) {
    throw new PortalHttpError(400, 'PDF file content is required.');
  }
  const clean = rawBase64.includes(';base64,')
    ? rawBase64.split(';base64,')[1].trim()
    : rawBase64.trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(clean)) {
    throw new PortalHttpError(400, 'Invalid base64 PDF payload.');
  }
  const buf = Buffer.from(clean, 'base64');
  if (buf.length < 5 || buf.length > maxBytes) {
    throw new PortalHttpError(
      400,
      `PDF document size must be under ${(maxBytes / (1024 * 1024)).toFixed(0)} MB.`
    );
  }
  if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new PortalHttpError(400, 'Uploaded file does not have a valid PDF signature.');
  }
  const baseName =
    typeof rawFilename === 'string' && rawFilename.trim()
      ? rawFilename.trim().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
      : 'document.pdf';
  const filename = baseName.toLowerCase().endsWith('.pdf') ? baseName : `${baseName}.pdf`;
  const kb = Math.round(buf.length / 1024);
  const fileSizeLabel = kb >= 1024 ? `${(buf.length / (1024 * 1024)).toFixed(1)} MB PDF` : `${Math.max(1, kb)} KB PDF`;
  return { data: clean, mimeType: 'application/pdf', filename, fileSizeLabel };
}

// ============================================================================
// 1. FEE CATEGORIES & CLASS FEE STRUCTURES
// ============================================================================

export async function listFeeCategoriesByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    return tx.select().from(feeCategories).orderBy(asc(feeCategories.name));
  });
}

export async function createFeeCategoryByPrincipal(
  actor: PortalDbUser,
  data: { name: string; description?: string; isCompulsoryDefault?: boolean }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const existing = await tx
      .select({ id: feeCategories.id })
      .from(feeCategories)
      .where(sql`lower(${feeCategories.name}) = ${data.name.toLowerCase()}`)
      .limit(1);
    if (existing[0]) {
      throw new PortalHttpError(400, `A fee category named "${data.name}" already exists.`);
    }

    const [created] = await tx
      .insert(feeCategories)
      .values({
        name: data.name,
        description: data.description || null,
        isCompulsoryDefault: data.isCompulsoryDefault ?? true,
        isActive: true,
      })
      .returning();

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'FEE_CATEGORY_CREATED',
      'fee_category',
      String(created.id),
      `Created fee category "${created.name}".`
    );
    return created;
  });
}

export async function updateFeeCategoryByPrincipal(
  actor: PortalDbUser,
  categoryId: number,
  data: { name?: string; description?: string | null; isCompulsoryDefault?: boolean; isActive?: boolean }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx
      .select()
      .from(feeCategories)
      .where(eq(feeCategories.id, categoryId))
      .limit(1);
    if (!existing) return null;

    if (data.name && data.name.toLowerCase() !== existing.name.toLowerCase()) {
      const dup = await tx
        .select({ id: feeCategories.id })
        .from(feeCategories)
        .where(sql`lower(${feeCategories.name}) = ${data.name.toLowerCase()}`)
        .limit(1);
      if (dup[0]) {
        throw new PortalHttpError(400, `A fee category named "${data.name}" already exists.`);
      }
    }

    const [updated] = await tx
      .update(feeCategories)
      .set({
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.isCompulsoryDefault !== undefined
          ? { isCompulsoryDefault: data.isCompulsoryDefault }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(feeCategories.id, categoryId))
      .returning();

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'FEE_CATEGORY_UPDATED',
      'fee_category',
      String(categoryId),
      `Updated fee category "${updated.name}".`
    );
    return updated;
  });
}

export async function deleteFeeCategoryByPrincipal(actor: PortalDbUser, categoryId: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [inStructures] = await tx
      .select({ id: classFeeStructures.id })
      .from(classFeeStructures)
      .where(eq(classFeeStructures.categoryId, categoryId))
      .limit(1);
    if (inStructures) {
      throw new PortalHttpError(
        400,
        'This category is referenced by class fee structures. Archive it instead to preserve records.'
      );
    }
    const [inFees] = await tx
      .select({ id: schoolFees.id })
      .from(schoolFees)
      .where(eq(schoolFees.categoryId, categoryId))
      .limit(1);
    if (inFees) {
      throw new PortalHttpError(
        400,
        'This category is linked to issued student bills. Archive it instead to preserve historical billing.'
      );
    }

    const [deleted] = await tx
      .delete(feeCategories)
      .where(eq(feeCategories.id, categoryId))
      .returning({ id: feeCategories.id });
    return deleted ?? null;
  });
}

export async function listClassFeeStructuresByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    return tx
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
      .orderBy(desc(classFeeStructures.termId), asc(schoolClasses.name), asc(classFeeStructures.title));
  });
}

export async function createClassFeeStructureByPrincipal(
  actor: PortalDbUser,
  data: {
    categoryId: number;
    classId: number;
    termId: number;
    title: string;
    description?: string;
    amount: number;
    dueDate: string;
    isCompulsory: boolean;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [cat] = await tx
      .select()
      .from(feeCategories)
      .where(eq(feeCategories.id, data.categoryId))
      .limit(1);
    if (!cat) throw new PortalHttpError(404, 'Fee category not found.');

    const [cls] = await tx
      .select()
      .from(schoolClasses)
      .where(eq(schoolClasses.id, data.classId))
      .limit(1);
    if (!cls) throw new PortalHttpError(404, 'Selected class not found.');

    const [term] = await tx
      .select()
      .from(academicTerms)
      .where(eq(academicTerms.id, data.termId))
      .limit(1);
    if (!term) throw new PortalHttpError(404, 'Selected academic term not found.');

    const [created] = await tx
      .insert(classFeeStructures)
      .values({
        categoryId: data.categoryId,
        classId: data.classId,
        sessionId: term.sessionId,
        termId: data.termId,
        title: data.title,
        description: data.description || null,
        amount: data.amount,
        dueDate: data.dueDate,
        isCompulsory: data.isCompulsory,
        isActive: true,
      })
      .returning();

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'FEE_STRUCTURE_CREATED',
      'class_fee_structure',
      String(created.id),
      `Configured "${created.title}" (₦${created.amount.toLocaleString('en-NG')}) for ${formatClassLabel(cls.name, cls.arm)}.`
    );
    return created;
  });
}

export async function updateClassFeeStructureByPrincipal(
  actor: PortalDbUser,
  structureId: number,
  data: {
    categoryId?: number;
    classId?: number;
    termId?: number;
    title?: string;
    description?: string | null;
    amount?: number;
    dueDate?: string;
    isCompulsory?: boolean;
    isActive?: boolean;
  }
) {
  // IMPORTANT: Updating a class fee structure NEVER modifies already generated school_fees bills.
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx
      .select()
      .from(classFeeStructures)
      .where(eq(classFeeStructures.id, structureId))
      .limit(1);
    if (!existing) return null;

    let sessionId = existing.sessionId;
    if (data.termId && data.termId !== existing.termId) {
      const [term] = await tx
        .select()
        .from(academicTerms)
        .where(eq(academicTerms.id, data.termId))
        .limit(1);
      if (!term) throw new PortalHttpError(404, 'Selected academic term not found.');
      sessionId = term.sessionId;
    }

    const [updated] = await tx
      .update(classFeeStructures)
      .set({
        ...(data.categoryId !== undefined ? { categoryId: data.categoryId } : {}),
        ...(data.classId !== undefined ? { classId: data.classId } : {}),
        ...(data.termId !== undefined ? { termId: data.termId, sessionId } : {}),
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.amount !== undefined ? { amount: data.amount } : {}),
        ...(data.dueDate !== undefined ? { dueDate: data.dueDate } : {}),
        ...(data.isCompulsory !== undefined ? { isCompulsory: data.isCompulsory } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(classFeeStructures.id, structureId))
      .returning();

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'FEE_STRUCTURE_UPDATED',
      'class_fee_structure',
      String(structureId),
      `Updated future fee structure "${updated.title}" (₦${updated.amount.toLocaleString('en-NG')}) without altering existing student bills.`
    );
    return updated;
  });
}

export async function deleteClassFeeStructureByPrincipal(actor: PortalDbUser, structureId: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [deleted] = await tx
      .delete(classFeeStructures)
      .where(eq(classFeeStructures.id, structureId))
      .returning({ id: classFeeStructures.id });
    if (deleted) {
      await writePhase4AuditLog(
        tx,
        actor.id,
        'principal',
        'FEE_STRUCTURE_DELETED',
        'class_fee_structure',
        String(structureId),
        `Removed fee structure #${structureId} (existing generated student bills remain intact).`
      );
    }
    return deleted ?? null;
  });
}

// ============================================================================
// 2. BILLING GENERATION & MANUAL PAYMENT RECORDING
// ============================================================================

export async function generateClassBillsByPrincipal(
  actor: PortalDbUser,
  data: {
    classId: number;
    termId: number;
    structureIds?: number[];
    onlyCompulsory?: boolean;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [cls] = await tx
      .select()
      .from(schoolClasses)
      .where(eq(schoolClasses.id, data.classId))
      .limit(1);
    if (!cls) throw new PortalHttpError(404, 'Selected class not found.');

    const [term] = await tx
      .select()
      .from(academicTerms)
      .where(eq(academicTerms.id, data.termId))
      .limit(1);
    if (!term) throw new PortalHttpError(404, 'Selected academic term not found.');

    const structures = await tx
      .select()
      .from(classFeeStructures)
      .where(
        and(
          eq(classFeeStructures.classId, data.classId),
          eq(classFeeStructures.termId, data.termId),
          eq(classFeeStructures.isActive, true)
        )
      );

    const selectedStructures = structures.filter((st) => {
      if (data.onlyCompulsory && !st.isCompulsory) return false;
      if (Array.isArray(data.structureIds) && data.structureIds.length > 0) {
        return data.structureIds.includes(st.id);
      }
      return true;
    });

    if (selectedStructures.length === 0) {
      throw new PortalHttpError(
        400,
        `No active fee structures match ${formatClassLabel(cls.name, cls.arm)} for ${term.name}.`
      );
    }

    const activeStudents = await tx
      .select({
        id: students.id,
        userId: students.userId,
        studentCode: students.studentCode,
      })
      .from(students)
      .where(and(eq(students.classId, data.classId), eq(students.enrollmentStatus, 'active')));

    if (activeStudents.length === 0) {
      throw new PortalHttpError(
        400,
        `There are no active enrolled students in ${formatClassLabel(cls.name, cls.arm)}.`
      );
    }

    const studentIds = activeStudents.map((s) => s.id);
    const existingBills = await tx
      .select({
        studentId: schoolFees.studentId,
        feeStructureId: schoolFees.feeStructureId,
      })
      .from(schoolFees)
      .where(
        and(
          inArray(schoolFees.studentId, studentIds),
          eq(schoolFees.termId, data.termId)
        )
      );

    const existingKeys = new Set(
      existingBills
        .filter((b) => b.feeStructureId !== null)
        .map((b) => `${b.studentId}:${b.feeStructureId}`)
    );

    let billsCreated = 0;
    let skippedDuplicates = 0;

    for (const student of activeStudents) {
      let studentGotBill = false;
      for (const st of selectedStructures) {
        const key = `${student.id}:${st.id}`;
        if (existingKeys.has(key)) {
          skippedDuplicates += 1;
          continue;
        }
        await tx.insert(schoolFees).values({
          studentId: student.id,
          termId: data.termId,
          sessionId: term.sessionId,
          feeStructureId: st.id,
          categoryId: st.categoryId,
          title: st.title,
          description: st.description,
          amountDue: st.amount,
          amountPaid: 0,
          isCompulsory: st.isCompulsory,
          status: 'unpaid',
          dueDate: st.dueDate,
        });
        existingKeys.add(key);
        billsCreated += 1;
        studentGotBill = true;
      }

      if (studentGotBill) {
        await tx.insert(notifications).values({
          recipientUserId: student.userId,
          recipientRole: 'students',
          title: `New Term Bills Generated (${term.name})`,
          message: `School fee bills for ${formatClassLabel(cls.name, cls.arm)} — ${term.name} are now available in your Fees & Payments portal.`,
          createdByUserId: actor.id,
        });
      }
    }

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'CLASS_BILLS_GENERATED',
      'school_fee',
      `${data.classId}:${data.termId}`,
      `Generated ${billsCreated} bills for ${formatClassLabel(cls.name, cls.arm)} — ${term.name} (${skippedDuplicates} already billed skipped).`
    );

    return {
      billsCreated,
      skippedDuplicates,
      studentCount: activeStudents.length,
      structureCount: selectedStructures.length,
    };
  });
}

export async function createIndividualStudentBillByPrincipal(
  actor: PortalDbUser,
  data: {
    studentId: number;
    termId: number | null;
    categoryId?: number | null;
    title: string;
    description?: string;
    amountDue: number;
    dueDate: string;
    isCompulsory?: boolean;
  }
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [student] = await tx
      .select({ id: students.id, userId: students.userId, studentCode: students.studentCode })
      .from(students)
      .where(eq(students.id, data.studentId))
      .limit(1);
    if (!student) throw new PortalHttpError(404, 'Selected student not found.');

    let sessionId: number | null = null;
    if (data.termId) {
      const [term] = await tx
        .select({ id: academicTerms.id, sessionId: academicTerms.sessionId })
        .from(academicTerms)
        .where(eq(academicTerms.id, data.termId))
        .limit(1);
      if (!term) throw new PortalHttpError(404, 'Selected term not found.');
      sessionId = term.sessionId;
    }

    const [created] = await tx
      .insert(schoolFees)
      .values({
        studentId: data.studentId,
        termId: data.termId,
        sessionId,
        categoryId: data.categoryId ?? null,
        title: data.title,
        description: data.description || null,
        amountDue: data.amountDue,
        amountPaid: 0,
        isCompulsory: data.isCompulsory ?? true,
        status: 'unpaid',
        dueDate: data.dueDate,
      })
      .returning();

    await tx.insert(notifications).values({
      recipientUserId: student.userId,
      recipientRole: 'students',
      title: `New Fee Issued: ${data.title}`,
      message: `A bill of ₦${data.amountDue.toLocaleString('en-NG')} (due ${data.dueDate}) has been added to your account.`,
      createdByUserId: actor.id,
    });

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'FEE_CREATED',
      'school_fee',
      String(created.id),
      `Issued individual bill "${data.title}" (₦${data.amountDue.toLocaleString('en-NG')}) to ${student.studentCode}.`
    );
    return created;
  });
}

export async function recordManualPaymentByPrincipal(
  actor: PortalDbUser,
  data: {
    feeId: number;
    amount: number;
    paymentMethod: string;
    paymentDate: string;
    reference?: string;
    notes?: string;
    idempotencyKey?: string;
  }
) {
  if (!Number.isInteger(data.amount) || data.amount <= 0) {
    throw new PortalHttpError(400, 'Payment amount must be a positive whole number.');
  }
  if (!ALLOWED_PAYMENT_METHODS.includes(data.paymentMethod as (typeof ALLOWED_PAYMENT_METHODS)[number])) {
    throw new PortalHttpError(
      400,
      `Payment method must be one of: ${ALLOWED_PAYMENT_METHODS.join(', ')}.`
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.paymentDate)) {
    throw new PortalHttpError(400, 'Payment date must be in YYYY-MM-DD format.');
  }

  const trimmedRef = typeof data.reference === 'string' ? data.reference.trim().slice(0, 120) : '';
  const trimmedNotes = typeof data.notes === 'string' ? data.notes.trim().slice(0, 400) : '';
  const cleanIdempotencyKey =
    typeof data.idempotencyKey === 'string' && data.idempotencyKey.trim()
      ? data.idempotencyKey.trim().slice(0, 120)
      : null;

  return withRlsContext(actor.id, 'principal', async (tx) => {
    if (cleanIdempotencyKey) {
      const [existingByKey] = await tx
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.idempotencyKey, cleanIdempotencyKey))
        .limit(1);
      if (existingByKey) {
        if (existingByKey.feeId === data.feeId && existingByKey.amount === data.amount) {
          const [feeRow] = await tx
            .select()
            .from(schoolFees)
            .where(eq(schoolFees.id, existingByKey.feeId))
            .limit(1);
          return {
            fee: feeRow
              ? {
                  ...feeRow,
                  status: normalizeFeeStatus(feeRow.status),
                  balance: Math.max(0, feeRow.amountDue - feeRow.amountPaid),
                }
              : null,
            transaction: existingByKey,
            deduplicated: true,
          };
        }
        throw new PortalHttpError(409, 'This submission key was already used for another transaction.');
      }
    }

    const [existing] = await tx
      .select()
      .from(schoolFees)
      .where(eq(schoolFees.id, data.feeId))
      .for('update')
      .limit(1);
    if (!existing) {
      throw new PortalHttpError(404, 'Student fee bill not found.');
    }

    const outstanding = existing.amountDue - existing.amountPaid;
    if (outstanding <= 0) {
      throw new PortalHttpError(400, 'This fee bill has already been paid in full.');
    }
    if (data.amount > outstanding) {
      throw new PortalHttpError(
        400,
        `Payment of ₦${data.amount.toLocaleString('en-NG')} exceeds the outstanding balance of ₦${outstanding.toLocaleString('en-NG')}. Overpayment is not allowed.`
      );
    }

    if (trimmedRef) {
      const [dupRef] = await tx
        .select({ id: paymentTransactions.id, receiptNumber: paymentTransactions.receiptNumber })
        .from(paymentTransactions)
        .where(
          and(
            eq(paymentTransactions.feeId, existing.id),
            eq(paymentTransactions.transactionType, 'payment'),
            eq(paymentTransactions.status, 'completed'),
            sql`lower(trim(${paymentTransactions.reference})) = ${trimmedRef.toLowerCase()}`
          )
        )
        .limit(1);
      if (dupRef) {
        throw new PortalHttpError(
          409,
          `A completed payment with reference "${trimmedRef}" (${dupRef.receiptNumber}) already exists on this bill.`
        );
      }
    } else if (!cleanIdempotencyKey) {
      const cutoff = new Date(Date.now() - 8000);
      const [recentIdentical] = await tx
        .select({ id: paymentTransactions.id, createdAt: paymentTransactions.createdAt })
        .from(paymentTransactions)
        .where(
          and(
            eq(paymentTransactions.feeId, existing.id),
            eq(paymentTransactions.transactionType, 'payment'),
            eq(paymentTransactions.status, 'completed'),
            eq(paymentTransactions.amount, data.amount),
            eq(paymentTransactions.paymentMethod, data.paymentMethod),
            eq(paymentTransactions.paymentDate, data.paymentDate)
          )
        )
        .orderBy(desc(paymentTransactions.id))
        .limit(1);
      if (recentIdentical && recentIdentical.createdAt >= cutoff) {
        throw new PortalHttpError(
          409,
          'An identical payment was just recorded for this bill. Please check Payment History before trying again.'
        );
      }
    }

    const [student] = await tx
      .select({ id: students.id, userId: students.userId, studentCode: students.studentCode })
      .from(students)
      .where(eq(students.id, existing.studentId))
      .limit(1);

    const receiptNumber = `DLC-RCT-${data.paymentDate.replace(/-/g, '')}-${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()}`;

    const [createdTx] = await tx
      .insert(paymentTransactions)
      .values({
        feeId: existing.id,
        studentId: existing.studentId,
        receiptNumber,
        amount: data.amount,
        paymentMethod: data.paymentMethod,
        paymentDate: data.paymentDate,
        reference: trimmedRef || null,
        notes: trimmedNotes || null,
        transactionType: 'payment',
        status: 'completed',
        idempotencyKey: cleanIdempotencyKey,
        recordedByUserId: actor.id,
      })
      .returning();

    const nextPaid = existing.amountPaid + data.amount;
    const nextStatus = nextPaid >= existing.amountDue ? 'paid' : 'partially_paid';

    const [updatedFee] = await tx
      .update(schoolFees)
      .set({
        amountPaid: nextPaid,
        status: nextStatus,
        updatedAt: new Date(),
      })
      .where(eq(schoolFees.id, existing.id))
      .returning();

    if (student) {
      await tx.insert(notifications).values({
        recipientUserId: student.userId,
        recipientRole: 'students',
        title: `Payment Recorded (${receiptNumber})`,
        message: `Your payment of ₦${data.amount.toLocaleString('en-NG')} towards "${existing.title}" via ${data.paymentMethod} has been confirmed. Receipt #${receiptNumber}.`,
        createdByUserId: actor.id,
      });
    }

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'FEE_PAYMENT_RECORDED',
      'payment_transaction',
      receiptNumber,
      `Recorded ₦${data.amount.toLocaleString('en-NG')} (${data.paymentMethod}) on fee #${existing.id} for ${student?.studentCode ?? existing.studentId} (Status: ${nextStatus}).`,
      {
        previousValues: {
          feeId: existing.id,
          amountPaid: existing.amountPaid,
          status: existing.status,
        },
        updatedValues: {
          receiptNumber,
          paymentAmount: data.amount,
          paymentMethod: data.paymentMethod,
          amountPaid: nextPaid,
          status: nextStatus,
        },
      }
    );

    return {
      fee: {
        ...updatedFee,
        status: normalizeFeeStatus(updatedFee.status),
        balance: Math.max(0, updatedFee.amountDue - updatedFee.amountPaid),
      },
      transaction: createdTx,
    };
  });
}

export async function reversePaymentTransactionByPrincipal(
  actor: PortalDbUser,
  data: {
    transactionId: number;
    reason: string;
    idempotencyKey?: string;
  }
) {
  const reason = typeof data.reason === 'string' ? data.reason.trim().slice(0, 400) : '';
  if (reason.length < 5) {
    throw new PortalHttpError(400, 'Please enter a clear reason (at least 5 characters) for reversing this payment.');
  }
  const cleanIdempotencyKey =
    typeof data.idempotencyKey === 'string' && data.idempotencyKey.trim()
      ? data.idempotencyKey.trim().slice(0, 120)
      : null;

  return withRlsContext(actor.id, 'principal', async (tx) => {
    if (cleanIdempotencyKey) {
      const [existingByKey] = await tx
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.idempotencyKey, cleanIdempotencyKey))
        .limit(1);
      if (existingByKey) {
        const [feeRow] = await tx
          .select()
          .from(schoolFees)
          .where(eq(schoolFees.id, existingByKey.feeId))
          .limit(1);
        return {
          fee: feeRow
            ? {
                ...feeRow,
                status: normalizeFeeStatus(feeRow.status),
                balance: Math.max(0, feeRow.amountDue - feeRow.amountPaid),
              }
            : null,
          reversalTransaction: existingByKey,
          deduplicated: true,
        };
      }
    }

    const [original] = await tx
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.id, data.transactionId))
      .for('update')
      .limit(1);
    if (!original) {
      throw new PortalHttpError(404, 'Payment transaction not found.');
    }
    if (original.transactionType !== 'payment') {
      throw new PortalHttpError(400, 'Only original payment entries can be reversed.');
    }
    if (original.status === 'reversed') {
      throw new PortalHttpError(400, `Payment ${original.receiptNumber} has already been reversed.`);
    }

    const [existingFee] = await tx
      .select()
      .from(schoolFees)
      .where(eq(schoolFees.id, original.feeId))
      .for('update')
      .limit(1);
    if (!existingFee) {
      throw new PortalHttpError(404, 'Parent student bill not found.');
    }

    const linkedAdjustments = await tx
      .select({ amount: paymentTransactions.amount })
      .from(paymentTransactions)
      .where(
        and(
          eq(paymentTransactions.parentTransactionId, original.id),
          eq(paymentTransactions.transactionType, 'adjustment')
        )
      );
    const adjustmentSum = linkedAdjustments.reduce((sum, row) => sum + row.amount, 0);
    const effectiveAmount = original.amount + adjustmentSum;

    if (effectiveAmount <= 0 || existingFee.amountPaid < effectiveAmount) {
      throw new PortalHttpError(
        400,
        'Unable to reverse this transaction because the calculated bill balance would become invalid.'
      );
    }

    const now = new Date();
    const today = now.toISOString().slice(0, 10);

    // Stamp reversal metadata ONLY; never overwrite original amount, date, receipt number, or delete row
    await tx
      .update(paymentTransactions)
      .set({
        status: 'reversed',
        reversedAt: now,
        reversedByUserId: actor.id,
        reversalReason: reason,
      })
      .where(eq(paymentTransactions.id, original.id));

    const reversalReceipt = `DLC-REV-${today.replace(/-/g, '')}-${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()}`;

    const [reversalTx] = await tx
      .insert(paymentTransactions)
      .values({
        feeId: original.feeId,
        studentId: original.studentId,
        receiptNumber: reversalReceipt,
        amount: -effectiveAmount,
        paymentMethod: original.paymentMethod,
        paymentDate: today,
        reference: original.receiptNumber,
        notes: `Reversal of ${original.receiptNumber}: ${reason}`,
        transactionType: 'reversal',
        status: 'completed',
        parentTransactionId: original.id,
        idempotencyKey: cleanIdempotencyKey,
        recordedByUserId: actor.id,
      })
      .returning();

    const nextPaid = Math.max(0, existingFee.amountPaid - effectiveAmount);
    const nextStatus =
      nextPaid >= existingFee.amountDue ? 'paid' : nextPaid > 0 ? 'partially_paid' : 'unpaid';

    const [updatedFee] = await tx
      .update(schoolFees)
      .set({
        amountPaid: nextPaid,
        status: nextStatus,
        updatedAt: now,
      })
      .where(eq(schoolFees.id, existingFee.id))
      .returning();

    const [student] = await tx
      .select({ id: students.id, userId: students.userId, studentCode: students.studentCode })
      .from(students)
      .where(eq(students.id, original.studentId))
      .limit(1);

    if (student) {
      await tx.insert(notifications).values({
        recipientUserId: student.userId,
        recipientRole: 'students',
        title: `Payment Reversed (${original.receiptNumber})`,
        message: `Receipt ${original.receiptNumber} (₦${effectiveAmount.toLocaleString('en-NG')}) on "${existingFee.title}" was reversed by the Principal. Voucher: ${reversalReceipt}. Reason: ${reason}`,
        createdByUserId: actor.id,
      });
    }

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'FEE_PAYMENT_REVERSED',
      'payment_transaction',
      original.receiptNumber,
      `Reversed ${original.receiptNumber} (₦${effectiveAmount.toLocaleString('en-NG')}) via voucher ${reversalReceipt} for ${student?.studentCode ?? original.studentId}. Reason: ${reason}`,
      {
        previousValues: {
          transactionStatus: original.status,
          feeAmountPaid: existingFee.amountPaid,
          feeStatus: existingFee.status,
        },
        updatedValues: {
          transactionStatus: 'reversed',
          reversalVoucher: reversalReceipt,
          reversedAmount: effectiveAmount,
          feeAmountPaid: nextPaid,
          feeStatus: nextStatus,
        },
      }
    );

    return {
      fee: {
        ...updatedFee,
        status: normalizeFeeStatus(updatedFee.status),
        balance: Math.max(0, updatedFee.amountDue - updatedFee.amountPaid),
      },
      reversalTransaction: reversalTx,
      originalTransactionId: original.id,
    };
  });
}

export async function adjustPaymentTransactionByPrincipal(
  actor: PortalDbUser,
  data: {
    transactionId: number;
    newAmount: number;
    reason: string;
    idempotencyKey?: string;
  }
) {
  if (!Number.isInteger(data.newAmount) || data.newAmount <= 0) {
    throw new PortalHttpError(
      400,
      'Adjusted amount must be a positive whole number. To cancel a payment completely, use Reverse Payment.'
    );
  }
  const reason = typeof data.reason === 'string' ? data.reason.trim().slice(0, 400) : '';
  if (reason.length < 5) {
    throw new PortalHttpError(400, 'Please provide a clear reason (at least 5 characters) for this payment adjustment.');
  }
  const cleanIdempotencyKey =
    typeof data.idempotencyKey === 'string' && data.idempotencyKey.trim()
      ? data.idempotencyKey.trim().slice(0, 120)
      : null;

  return withRlsContext(actor.id, 'principal', async (tx) => {
    if (cleanIdempotencyKey) {
      const [existingByKey] = await tx
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.idempotencyKey, cleanIdempotencyKey))
        .limit(1);
      if (existingByKey) {
        const [feeRow] = await tx
          .select()
          .from(schoolFees)
          .where(eq(schoolFees.id, existingByKey.feeId))
          .limit(1);
        return {
          fee: feeRow
            ? {
                ...feeRow,
                status: normalizeFeeStatus(feeRow.status),
                balance: Math.max(0, feeRow.amountDue - feeRow.amountPaid),
              }
            : null,
          adjustmentTransaction: existingByKey,
          deduplicated: true,
        };
      }
    }

    const [original] = await tx
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.id, data.transactionId))
      .for('update')
      .limit(1);
    if (!original) {
      throw new PortalHttpError(404, 'Payment transaction not found.');
    }
    if (original.transactionType !== 'payment') {
      throw new PortalHttpError(400, 'Adjustments can only be applied to an original payment transaction.');
    }
    if (original.status === 'reversed') {
      throw new PortalHttpError(400, 'A reversed payment cannot be adjusted.');
    }

    const [existingFee] = await tx
      .select()
      .from(schoolFees)
      .where(eq(schoolFees.id, original.feeId))
      .for('update')
      .limit(1);
    if (!existingFee) {
      throw new PortalHttpError(404, 'Parent student bill not found.');
    }

    const linkedAdjustments = await tx
      .select({ amount: paymentTransactions.amount })
      .from(paymentTransactions)
      .where(
        and(
          eq(paymentTransactions.parentTransactionId, original.id),
          eq(paymentTransactions.transactionType, 'adjustment')
        )
      );
    const adjustmentSum = linkedAdjustments.reduce((sum, row) => sum + row.amount, 0);
    const currentEffective = original.amount + adjustmentSum;

    if (data.newAmount === currentEffective) {
      throw new PortalHttpError(
        400,
        `Adjusted amount is already ₦${currentEffective.toLocaleString('en-NG')}.`
      );
    }

    const delta = data.newAmount - currentEffective;
    const nextPaid = existingFee.amountPaid + delta;
    if (nextPaid < 0) {
      throw new PortalHttpError(400, 'Adjustment would produce a negative total paid on this bill.');
    }
    if (nextPaid > existingFee.amountDue) {
      throw new PortalHttpError(
        400,
        `Adjustment would increase total paid on this bill to ₦${nextPaid.toLocaleString('en-NG')}, exceeding the billed amount of ₦${existingFee.amountDue.toLocaleString('en-NG')}.`
      );
    }

    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const adjReceipt = `DLC-ADJ-${today.replace(/-/g, '')}-${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()}`;

    const [adjustmentTx] = await tx
      .insert(paymentTransactions)
      .values({
        feeId: original.feeId,
        studentId: original.studentId,
        receiptNumber: adjReceipt,
        amount: delta,
        paymentMethod: original.paymentMethod,
        paymentDate: today,
        reference: original.receiptNumber,
        notes: `Adjusted ${original.receiptNumber} (₦${currentEffective.toLocaleString('en-NG')} → ₦${data.newAmount.toLocaleString('en-NG')}): ${reason}`,
        transactionType: 'adjustment',
        status: 'completed',
        parentTransactionId: original.id,
        idempotencyKey: cleanIdempotencyKey,
        recordedByUserId: actor.id,
      })
      .returning();

    const nextStatus =
      nextPaid >= existingFee.amountDue ? 'paid' : nextPaid > 0 ? 'partially_paid' : 'unpaid';

    const [updatedFee] = await tx
      .update(schoolFees)
      .set({
        amountPaid: nextPaid,
        status: nextStatus,
        updatedAt: now,
      })
      .where(eq(schoolFees.id, existingFee.id))
      .returning();

    const [student] = await tx
      .select({ id: students.id, userId: students.userId, studentCode: students.studentCode })
      .from(students)
      .where(eq(students.id, original.studentId))
      .limit(1);

    if (student) {
      await tx.insert(notifications).values({
        recipientUserId: student.userId,
        recipientRole: 'students',
        title: `Payment Adjusted (${original.receiptNumber})`,
        message: `Your payment ${original.receiptNumber} on "${existingFee.title}" was adjusted from ₦${currentEffective.toLocaleString('en-NG')} to ₦${data.newAmount.toLocaleString('en-NG')}. Adjustment voucher: ${adjReceipt}.`,
        createdByUserId: actor.id,
      });
    }

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'FEE_PAYMENT_ADJUSTED',
      'payment_transaction',
      original.receiptNumber,
      `Adjusted ${original.receiptNumber} from ₦${currentEffective.toLocaleString('en-NG')} to ₦${data.newAmount.toLocaleString('en-NG')} (delta ${delta >= 0 ? '+' : ''}₦${delta.toLocaleString('en-NG')}, voucher ${adjReceipt}) for ${student?.studentCode ?? original.studentId}. Reason: ${reason}`,
      {
        previousValues: {
          effectiveAmount: currentEffective,
          feeAmountPaid: existingFee.amountPaid,
          feeStatus: existingFee.status,
        },
        updatedValues: {
          effectiveAmount: data.newAmount,
          delta,
          voucher: adjReceipt,
          feeAmountPaid: nextPaid,
          feeStatus: nextStatus,
        },
      }
    );

    return {
      fee: {
        ...updatedFee,
        status: normalizeFeeStatus(updatedFee.status),
        balance: Math.max(0, updatedFee.amountDue - updatedFee.amountPaid),
      },
      adjustmentTransaction: adjustmentTx,
      currentEffectiveAmount: data.newAmount,
    };
  });
}

export async function getReceiptByNumberForPortal(actor: PortalDbUser, receiptNumber: string) {
  if (actor.role === 'teacher') {
    throw new PortalHttpError(403, 'Forbidden: Teachers do not have access to financial records.');
  }

  return withRlsContext(actor.id, actor.role, async (tx) => {
    const [row] = await tx
      .select({
        id: paymentTransactions.id,
        feeId: paymentTransactions.feeId,
        studentId: paymentTransactions.studentId,
        studentUserId: students.userId,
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
      .where(eq(paymentTransactions.receiptNumber, receiptNumber.trim()))
      .limit(1);

    if (!row) {
      throw new PortalHttpError(404, 'Receipt not found.');
    }

    if (actor.role === 'student' && row.studentUserId !== actor.id) {
      throw new PortalHttpError(403, 'Forbidden: You may only access your own payment receipts.');
    }

    let effectiveAmount = row.amount;
    if (row.transactionType === 'payment') {
      const adjs = await tx
        .select({ amount: paymentTransactions.amount })
        .from(paymentTransactions)
        .where(
          and(
            eq(paymentTransactions.parentTransactionId, row.id),
            eq(paymentTransactions.transactionType, 'adjustment')
          )
        );
      effectiveAmount =
        row.status === 'reversed' ? 0 : row.amount + adjs.reduce((sum, a) => sum + a.amount, 0);
    }

    const [school] = await tx
      .select({
        schoolName: schoolInfo.schoolName,
        motto: schoolInfo.motto,
        address: schoolInfo.address,
        city: schoolInfo.city,
        principalName: schoolInfo.principalName,
      })
      .from(schoolInfo)
      .where(eq(schoolInfo.key, 'primary'))
      .limit(1);

    return {
      ...row,
      effectiveAmount,
      outstandingBalance: Math.max(0, row.feeAmountDue - row.feeAmountPaid),
      school: school ?? null,
    };
  });
}

export async function getPrincipalFinancialDashboard(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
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
      tx
        .select()
        .from(academicSessions)
        .orderBy(desc(academicSessions.isCurrent), desc(academicSessions.id)),
      tx
        .select({
          id: students.id,
          classId: students.classId,
          enrollmentStatus: students.enrollmentStatus,
        })
        .from(students),
      tx
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          targetType: auditLogs.targetType,
          targetId: auditLogs.targetId,
          details: auditLogs.details,
          actorName: users.displayName,
          actorPortalId: users.portalId,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorUserId, users.id))
        .where(
          or(
            inArray(auditLogs.targetType, [
              'payment_transaction',
              'school_fee',
              'class_fee_structure',
              'fee_category',
            ]),
            sql`${auditLogs.action} LIKE 'FEE_%' OR ${auditLogs.action} = 'CLASS_BILLS_GENERATED'`
          )
        )
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(80),
    ]);

    const adjustmentByParent = new Map<number, number>();
    for (const row of rawTransactions) {
      if (row.transactionType === 'adjustment' && row.parentTransactionId) {
        adjustmentByParent.set(
          row.parentTransactionId,
          (adjustmentByParent.get(row.parentTransactionId) ?? 0) + row.amount
        );
      }
    }

    const transactions = rawTransactions.map((row) => ({
      ...row,
      effectiveAmount:
        row.transactionType === 'payment'
          ? row.status === 'reversed'
            ? 0
            : row.amount + (adjustmentByParent.get(row.id) ?? 0)
          : row.amount,
    }));

    const bills = rawBills.map((b) => ({
      ...b,
      status: normalizeFeeStatus(b.status),
      balance: Math.max(0, b.amountDue - b.amountPaid),
    }));

    const totalBilled = bills.reduce((sum, b) => sum + b.amountDue, 0);
    const totalCollected = bills.reduce((sum, b) => sum + b.amountPaid, 0);
    const totalOutstanding = bills.reduce((sum, b) => sum + b.balance, 0);

    // Aggregate Student-Level Statuses
    const studentMap = new Map<
      number,
      {
        studentId: number;
        studentName: string;
        studentCode: string;
        classId: number | null;
        classLabel: string;
        billCount: number;
        totalBilled: number;
        totalPaid: number;
        totalOutstanding: number;
      }
    >();
    for (const b of bills) {
      const existing = studentMap.get(b.studentId);
      const classLabel = b.className ? formatClassLabel(b.className, b.arm) : 'Unassigned';
      if (existing) {
        existing.billCount += 1;
        existing.totalBilled += b.amountDue;
        existing.totalPaid += b.amountPaid;
        existing.totalOutstanding += b.balance;
      } else {
        studentMap.set(b.studentId, {
          studentId: b.studentId,
          studentName: b.studentName,
          studentCode: b.studentCode,
          classId: b.classId,
          classLabel,
          billCount: 1,
          totalBilled: b.amountDue,
          totalPaid: b.amountPaid,
          totalOutstanding: b.balance,
        });
      }
    }

    const studentSummaries = Array.from(studentMap.values())
      .map((s) => {
        const status: 'paid' | 'partially_paid' | 'unpaid' =
          s.totalOutstanding === 0 && s.totalBilled > 0
            ? 'paid'
            : s.totalPaid > 0
              ? 'partially_paid'
              : 'unpaid';
        return { ...s, status };
      })
      .sort((a, b) => b.totalOutstanding - a.totalOutstanding || a.studentName.localeCompare(b.studentName));

    const fullyPaidStudentsCount = studentSummaries.filter((s) => s.status === 'paid').length;
    const partiallyPaidStudentsCount = studentSummaries.filter(
      (s) => s.status === 'partially_paid'
    ).length;
    const unpaidStudentsCount = studentSummaries.filter((s) => s.status === 'unpaid').length;

    // Collection Summary by Class (all 12 official classes sorted in official order)
    const sortedClasses = [...allClasses].sort(
      (a, b) => getOfficialClassOrder(a.name) - getOfficialClassOrder(b.name)
    );
    const activeEnrolledByClass = new Map<number, number>();
    for (const st of activeStudents) {
      if (st.classId && st.enrollmentStatus === 'active') {
        activeEnrolledByClass.set(st.classId, (activeEnrolledByClass.get(st.classId) ?? 0) + 1);
      }
    }

    const byClass = sortedClasses.map((cls) => {
      const classBills = bills.filter((b) => b.classId === cls.id);
      const classStudents = studentSummaries.filter((s) => s.classId === cls.id);
      const cBilled = classBills.reduce((sum, b) => sum + b.amountDue, 0);
      const cCollected = classBills.reduce((sum, b) => sum + b.amountPaid, 0);
      const cOutstanding = classBills.reduce((sum, b) => sum + b.balance, 0);
      return {
        classId: cls.id,
        classLabel: formatClassLabel(cls.name, cls.arm),
        section: cls.section,
        totalStudents: activeEnrolledByClass.get(cls.id) ?? 0,
        billedStudents: classStudents.length,
        fullyPaidStudents: classStudents.filter((s) => s.status === 'paid').length,
        partiallyPaidStudents: classStudents.filter((s) => s.status === 'partially_paid').length,
        unpaidStudents: classStudents.filter((s) => s.status === 'unpaid').length,
        totalBilled: cBilled,
        totalCollected: cCollected,
        totalOutstanding: cOutstanding,
        collectionRate: cBilled > 0 ? Math.round((cCollected / cBilled) * 100) : 0,
      };
    });

    function buildStudentBucketsForBills(scopedBills: typeof bills) {
      const map = new Map<number, { billed: number; paid: number; outstanding: number }>();
      for (const b of scopedBills) {
        const cur = map.get(b.studentId) ?? { billed: 0, paid: 0, outstanding: 0 };
        cur.billed += b.amountDue;
        cur.paid += b.amountPaid;
        cur.outstanding += b.balance;
        map.set(b.studentId, cur);
      }
      let paid = 0;
      let partial = 0;
      let unpaid = 0;
      for (const v of map.values()) {
        if (v.outstanding === 0 && v.billed > 0) paid += 1;
        else if (v.paid > 0) partial += 1;
        else unpaid += 1;
      }
      return {
        billedStudents: map.size,
        fullyPaidStudents: paid,
        partiallyPaidStudents: partial,
        unpaidStudents: unpaid,
      };
    }

    // Collection Summary by Term
    const byTerm = allTerms.map((term) => {
      const termBills = bills.filter((b) => b.termId === term.id);
      const tBilled = termBills.reduce((sum, b) => sum + b.amountDue, 0);
      const tCollected = termBills.reduce((sum, b) => sum + b.amountPaid, 0);
      const tOutstanding = termBills.reduce((sum, b) => sum + b.balance, 0);
      const buckets = buildStudentBucketsForBills(termBills);
      return {
        termId: term.id,
        termName: term.name,
        sessionId: term.sessionId,
        sessionName: term.sessionName,
        isCurrent: term.isCurrent,
        billCount: termBills.length,
        ...buckets,
        totalBilled: tBilled,
        totalCollected: tCollected,
        totalOutstanding: tOutstanding,
        collectionRate: tBilled > 0 ? Math.round((tCollected / tBilled) * 100) : 0,
      };
    });

    // Collection Summary by Session
    const bySession = allSessions.map((sess) => {
      const sessBills = bills.filter((b) => b.sessionId === sess.id);
      const sBilled = sessBills.reduce((sum, b) => sum + b.amountDue, 0);
      const sCollected = sessBills.reduce((sum, b) => sum + b.amountPaid, 0);
      const sOutstanding = sessBills.reduce((sum, b) => sum + b.balance, 0);
      const buckets = buildStudentBucketsForBills(sessBills);
      return {
        sessionId: sess.id,
        sessionName: sess.name,
        isCurrent: sess.isCurrent,
        billCount: sessBills.length,
        ...buckets,
        totalBilled: sBilled,
        totalCollected: sCollected,
        totalOutstanding: sOutstanding,
        collectionRate: sBilled > 0 ? Math.round((sCollected / sBilled) * 100) : 0,
      };
    });

    return {
      summary: {
        totalBilled,
        totalCollected,
        totalOutstanding,
        paidCount: bills.filter((b) => b.status === 'paid').length,
        partialCount: bills.filter((b) => b.status === 'partially_paid').length,
        unpaidCount: bills.filter((b) => b.status === 'unpaid').length,
        fullyPaidStudentsCount,
        partiallyPaidStudentsCount,
        unpaidStudentsCount,
        totalBilledStudentsCount: studentSummaries.length,
        transactionCount: transactions.filter((t) => t.transactionType === 'payment').length,
        reversedCount: transactions.filter(
          (t) => t.transactionType === 'payment' && t.status === 'reversed'
        ).length,
        adjustmentCount: transactions.filter((t) => t.transactionType === 'adjustment').length,
      },
      categories,
      structures,
      bills,
      transactions,
      studentSummaries,
      reports: {
        byClass,
        byTerm,
        bySession,
      },
      financialAuditLogs: financialAudits,
    };
  });
}

// ============================================================================
// 3. GALLERY BATCH UPLOAD
// ============================================================================

export async function createGalleryBatchByPrincipal(
  actor: PortalDbUser,
  rawItems: Array<{
    title?: unknown;
    caption?: unknown;
    category?: unknown;
    imageData?: unknown;
    mimeType?: unknown;
    displayOrder?: unknown;
    isPublished?: unknown;
  }>
) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new PortalHttpError(400, 'Please select at least one image to upload.');
  }
  if (rawItems.length > 12) {
    throw new PortalHttpError(400, 'Please upload up to 12 images per batch.');
  }

  const validated = rawItems.map((item, idx) => {
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 150) : '';
    const caption = typeof item.caption === 'string' ? item.caption.trim().slice(0, 400) : '';
    const category = (
      typeof item.category === 'string' ? item.category.trim() : 'Campus'
    ) as Exclude<GalleryCategory, 'All'>;
    if (title.length < 2) {
      throw new PortalHttpError(400, `Image #${idx + 1}: Title must be at least 2 characters.`);
    }
    if (!ALLOWED_GALLERY_CATEGORIES.has(category)) {
      throw new PortalHttpError(400, `Image #${idx + 1}: Invalid gallery category.`);
    }
    const validatedImage = validateImagePayload(item.imageData, item.mimeType, 2.5 * 1024 * 1024);
    const displayOrder = Number.isInteger(Number(item.displayOrder))
      ? Number(item.displayOrder)
      : idx;
    const isPublished = item.isPublished !== false;

    return {
      title,
      caption: caption || `${title} — D'Light College campus highlight.`,
      category,
      imageData: validatedImage.data,
      mimeType: validatedImage.mimeType,
      displayOrder,
      isPublished,
    };
  });

  return withRlsContext(actor.id, 'principal', async (tx) => {
    const createdItems = [];
    for (const item of validated) {
      const [inserted] = await tx
        .insert(galleryItems)
        .values({
          title: item.title,
          caption: item.caption,
          category: item.category,
          imageUrl: '',
          imageData: item.imageData,
          mimeType: item.mimeType,
          displayOrder: item.displayOrder,
          isPublished: item.isPublished,
          updatedByUid: actor.uid,
          updatedAt: new Date(),
        })
        .returning({
          id: galleryItems.id,
          title: galleryItems.title,
          caption: galleryItems.caption,
          category: galleryItems.category,
          displayOrder: galleryItems.displayOrder,
          isPublished: galleryItems.isPublished,
        });

      const imageUrl = `/api/gallery/${inserted.id}/image`;
      await tx.update(galleryItems).set({ imageUrl }).where(eq(galleryItems.id, inserted.id));
      createdItems.push({ ...inserted, imageUrl });
    }

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'GALLERY_BATCH_UPLOADED',
      'gallery_item',
      String(createdItems.length),
      `Uploaded ${createdItems.length} photo(s) to the school gallery.`
    );

    return createdItems;
  });
}

// ============================================================================
// 4. ANNOUNCEMENT IMAGE SERVING & PORTAL PDF DOCUMENTS WITH STRICT RBAC
// ============================================================================

export async function getAnnouncementImagePublic(id: number) {
  const rows = await db
    .select({
      imageData: announcements.imageData,
      imageMimeType: announcements.imageMimeType,
    })
    .from(announcements)
    .where(eq(announcements.id, id))
    .limit(1);

  const row = rows[0];
  if (!row || !row.imageData) return null;
  return {
    buffer: Buffer.from(row.imageData, 'base64'),
    mimeType: row.imageMimeType || 'image/jpeg',
  };
}

export async function createOrUploadDocumentByPrincipal(
  actor: PortalDbUser,
  data: {
    title: string;
    description: string;
    category: string;
    audience?: string;
    contentSummary?: string;
    publishedAt?: string;
    isPublished?: boolean;
    pdfData?: unknown;
    pdfMimeType?: unknown;
    pdfFilename?: unknown;
  }
) {
  const effectiveAudience = resolveDocumentAudience(data.category, data.audience);
  const hasPdfInput = typeof data.pdfData === 'string' && data.pdfData.trim().length > 0;
  const pdfFile = hasPdfInput
    ? validatePdfPayload(data.pdfData, data.pdfMimeType, data.pdfFilename)
    : null;

  return withRlsContext(actor.id, 'principal', async (tx) => {
    const baseSlug = data.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 48);
    const slug = `${baseSlug || 'school-doc'}-${Date.now().toString(36)}`;
    const publishedAt =
      data.publishedAt && /^\d{4}-\d{2}-\d{2}$/.test(data.publishedAt)
        ? data.publishedAt
        : new Date().toISOString().slice(0, 10);

    const [created] = await tx
      .insert(schoolDocuments)
      .values({
        slug,
        title: data.title,
        description: data.description,
        category: data.category,
        audience: effectiveAudience,
        fileSizeLabel: pdfFile ? pdfFile.fileSizeLabel : 'PDF Resource',
        contentSummary: data.contentSummary || data.description,
        pdfData: pdfFile ? pdfFile.data : null,
        pdfMimeType: pdfFile ? pdfFile.mimeType : null,
        pdfFilename: pdfFile ? pdfFile.filename : null,
        publishedAt,
        isPublished: data.isPublished ?? true,
        updatedAt: new Date(),
      })
      .returning({
        id: schoolDocuments.id,
        slug: schoolDocuments.slug,
        title: schoolDocuments.title,
        description: schoolDocuments.description,
        category: schoolDocuments.category,
        audience: schoolDocuments.audience,
        fileSizeLabel: schoolDocuments.fileSizeLabel,
        contentSummary: schoolDocuments.contentSummary,
        pdfFilename: schoolDocuments.pdfFilename,
        publishedAt: schoolDocuments.publishedAt,
        isPublished: schoolDocuments.isPublished,
      });

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'DOCUMENT_CREATED',
      'school_document',
      slug,
      `Published ${data.category} "${data.title}" (audience: ${effectiveAudience}).`
    );

    return { ...created, hasPdf: Boolean(pdfFile) };
  });
}

export async function updateDocumentByPrincipal(
  actor: PortalDbUser,
  docId: number,
  data: {
    title?: string;
    description?: string;
    category?: string;
    audience?: string;
    contentSummary?: string;
    publishedAt?: string;
    isPublished?: boolean;
    pdfData?: unknown;
    pdfMimeType?: unknown;
    pdfFilename?: unknown;
  }
) {
  const hasPdfInput = typeof data.pdfData === 'string' && data.pdfData.trim().length > 0;
  const pdfFile = hasPdfInput
    ? validatePdfPayload(data.pdfData, data.pdfMimeType, data.pdfFilename)
    : null;

  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [existing] = await tx
      .select()
      .from(schoolDocuments)
      .where(eq(schoolDocuments.id, docId))
      .limit(1);
    if (!existing) return null;

    const nextCategory = data.category ?? existing.category;
    const nextAudience = resolveDocumentAudience(nextCategory, data.audience ?? existing.audience);

    const [updated] = await tx
      .update(schoolDocuments)
      .set({
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        category: nextCategory,
        audience: nextAudience,
        ...(data.contentSummary !== undefined ? { contentSummary: data.contentSummary } : {}),
        ...(data.publishedAt !== undefined ? { publishedAt: data.publishedAt } : {}),
        ...(data.isPublished !== undefined ? { isPublished: data.isPublished } : {}),
        ...(pdfFile
          ? {
              pdfData: pdfFile.data,
              pdfMimeType: pdfFile.mimeType,
              pdfFilename: pdfFile.filename,
              fileSizeLabel: pdfFile.fileSizeLabel,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(schoolDocuments.id, docId))
      .returning({
        id: schoolDocuments.id,
        slug: schoolDocuments.slug,
        title: schoolDocuments.title,
        description: schoolDocuments.description,
        category: schoolDocuments.category,
        audience: schoolDocuments.audience,
        fileSizeLabel: schoolDocuments.fileSizeLabel,
        contentSummary: schoolDocuments.contentSummary,
        pdfFilename: schoolDocuments.pdfFilename,
        publishedAt: schoolDocuments.publishedAt,
        isPublished: schoolDocuments.isPublished,
      });

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'DOCUMENT_UPDATED',
      'school_document',
      updated.slug,
      `Updated document "${updated.title}" (audience: ${updated.audience}, published=${updated.isPublished}).`
    );

    return {
      ...updated,
      hasPdf: Boolean(pdfFile || existing.pdfData),
    };
  });
}

function buildFallbackDocumentPdf(doc: {
  title: string;
  category: string;
  description: string;
  contentSummary: string;
  publishedAt: string | null;
}): Buffer {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const w = pdf.internal.pageSize.getWidth();
  pdf.setFillColor(15, 33, 62);
  pdf.rect(40, 40, w - 80, 72, 'F');
  pdf.setFillColor(181, 141, 61);
  pdf.rect(40, 108, w - 80, 4, 'F');

  pdf.setTextColor(250, 247, 240);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(18);
  pdf.text("D'LIGHT COLLEGE", w / 2, 70, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(214, 180, 107);
  pdf.text('SOYOYE, ABEOKUTA, OGUN STATE · OFFICIAL SCHOOL DOCUMENT', w / 2, 92, {
    align: 'center',
  });

  pdf.setTextColor(15, 33, 62);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(16);
  pdf.text(doc.title, 40, 152, { maxWidth: w - 80 });

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.setTextColor(71, 85, 105);
  pdf.text(
    `Category: ${doc.category}   |   Published: ${doc.publishedAt || 'Current Session'}`,
    40,
    180
  );

  pdf.setTextColor(15, 33, 62);
  pdf.setFontSize(11);
  pdf.text(doc.description, 40, 212, { maxWidth: w - 80 });
  pdf.text(doc.contentSummary, 40, 255, { maxWidth: w - 80 });

  return Buffer.from(pdf.output('arraybuffer'));
}

export async function downloadDocumentForPortal(actor: PortalDbUser, docId: number) {
  return withRlsContext(actor.id, actor.role, async (tx) => {
    const [doc] = await tx
      .select()
      .from(schoolDocuments)
      .where(eq(schoolDocuments.id, docId))
      .limit(1);

    if (!doc) {
      throw new PortalHttpError(404, 'School document not found.');
    }

    const aud = resolveDocumentAudience(doc.category, doc.audience);

    if (actor.role !== 'principal' && actor.role !== 'director') {
      if (!doc.isPublished) {
        throw new PortalHttpError(403, 'Forbidden: This document is not currently published.');
      }
      const allowedForStudent = ['students', 'both', 'all', 'public'].includes(aud);
      const allowedForTeacher = ['teachers', 'both', 'all', 'public'].includes(aud);
      if (actor.role === 'student' && !allowedForStudent) {
        throw new PortalHttpError(
          403,
          'Forbidden: This document is restricted to teaching staff.'
        );
      }
      if (actor.role === 'teacher' && !allowedForTeacher) {
        throw new PortalHttpError(
          403,
          'Forbidden: This document is restricted to students.'
        );
      }
    }

    const buffer = doc.pdfData
      ? Buffer.from(doc.pdfData, 'base64')
      : buildFallbackDocumentPdf({
          title: doc.title,
          category: doc.category,
          description: doc.description,
          contentSummary: doc.contentSummary,
          publishedAt: doc.publishedAt,
        });

    const filename = doc.pdfFilename || `${doc.slug}.pdf`;
    return { buffer, mimeType: 'application/pdf', filename };
  });
}

// ============================================================================
// 5. SCHOOL LOGO & PUBLIC PAGE IMAGE SLOTS
// ============================================================================

export async function getSchoolLogoPublic() {
  const [row] = await db
    .select({
      logoData: schoolInfo.logoData,
      logoMimeType: schoolInfo.logoMimeType,
    })
    .from(schoolInfo)
    .where(eq(schoolInfo.key, 'primary'))
    .limit(1);

  if (!row || !row.logoData) return null;
  return {
    buffer: Buffer.from(row.logoData, 'base64'),
    mimeType: row.logoMimeType || 'image/png',
  };
}

export async function updateSchoolLogoByPrincipal(
  actor: PortalDbUser,
  imageData: unknown,
  mimeType: unknown
) {
  const validated = validateImagePayload(imageData, mimeType, 2 * 1024 * 1024);
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [updated] = await tx
      .update(schoolInfo)
      .set({
        logoData: validated.data,
        logoMimeType: validated.mimeType,
        updatedAt: new Date(),
      })
      .where(eq(schoolInfo.key, 'primary'))
      .returning({ id: schoolInfo.id });

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'SCHOOL_LOGO_UPDATED',
      'school_info',
      'primary',
      'Updated official D\'Light College school logo.'
    );

    return {
      updated: Boolean(updated),
      logoUrl: `/api/school/logo?v=${Date.now()}`,
    };
  });
}

export async function removeSchoolLogoByPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    await tx
      .update(schoolInfo)
      .set({ logoData: null, logoMimeType: null, updatedAt: new Date() })
      .where(eq(schoolInfo.key, 'primary'));

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'SCHOOL_LOGO_REMOVED',
      'school_info',
      'primary',
      'Reverted school logo to default crest.'
    );
    return { logoUrl: null };
  });
}

export async function listPageImagesForPrincipal(actor: PortalDbUser) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const saved = await tx
      .select({
        slotKey: pageImages.slotKey,
        pageName: pageImages.pageName,
        label: pageImages.label,
        altText: pageImages.altText,
        updatedAt: pageImages.updatedAt,
      })
      .from(pageImages);

    const savedMap = new Map(saved.map((r) => [r.slotKey, r]));
    return PUBLIC_PAGE_IMAGE_SLOTS.map((slot) => {
      const custom = savedMap.get(slot.slotKey);
      return {
        slotKey: slot.slotKey,
        pageName: slot.pageName,
        label: slot.label,
        altText: custom?.altText ?? slot.defaultAlt,
        hasCustomImage: Boolean(custom),
        imageUrl: custom
          ? `/api/page-images/${slot.slotKey}?v=${new Date(custom.updatedAt).getTime()}`
          : null,
        updatedAt: custom?.updatedAt ?? null,
      };
    });
  });
}

export async function upsertPageImageByPrincipal(
  actor: PortalDbUser,
  data: {
    slotKey: string;
    altText?: string;
    imageData: unknown;
    mimeType: unknown;
  }
) {
  const slot = PUBLIC_PAGE_IMAGE_SLOTS.find((s) => s.slotKey === data.slotKey);
  if (!slot) {
    throw new PortalHttpError(400, 'Invalid public page image slot key.');
  }

  const validated = validateImagePayload(data.imageData, data.mimeType, 2.5 * 1024 * 1024);
  const altText =
    typeof data.altText === 'string' && data.altText.trim()
      ? data.altText.trim().slice(0, 200)
      : slot.defaultAlt;

  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [saved] = await tx
      .insert(pageImages)
      .values({
        slotKey: slot.slotKey,
        pageName: slot.pageName,
        label: slot.label,
        altText,
        imageData: validated.data,
        mimeType: validated.mimeType,
        updatedByUid: actor.uid,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: pageImages.slotKey,
        set: {
          altText,
          imageData: validated.data,
          mimeType: validated.mimeType,
          updatedByUid: actor.uid,
          updatedAt: new Date(),
        },
      })
      .returning({
        slotKey: pageImages.slotKey,
        pageName: pageImages.pageName,
        label: pageImages.label,
        altText: pageImages.altText,
        updatedAt: pageImages.updatedAt,
      });

    await writePhase4AuditLog(
      tx,
      actor.id,
      'principal',
      'PAGE_IMAGE_UPDATED',
      'page_image',
      slot.slotKey,
      `Updated public website image for ${slot.label}.`
    );

    return {
      ...saved,
      hasCustomImage: true,
      imageUrl: `/api/page-images/${saved.slotKey}?v=${new Date(saved.updatedAt).getTime()}`,
    };
  });
}

export async function deletePageImageByPrincipal(actor: PortalDbUser, slotKey: string) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [deleted] = await tx
      .delete(pageImages)
      .where(eq(pageImages.slotKey, slotKey))
      .returning({ slotKey: pageImages.slotKey });
    if (deleted) {
      await writePhase4AuditLog(
        tx,
        actor.id,
        'principal',
        'PAGE_IMAGE_RESET',
        'page_image',
        slotKey,
        `Reset public image slot "${slotKey}" to default campus photography.`
      );
    }
    return deleted ?? null;
  });
}

export async function getPageImagePublicBySlot(slotKey: string) {
  const rows = await db
    .select({
      imageData: pageImages.imageData,
      mimeType: pageImages.mimeType,
    })
    .from(pageImages)
    .where(eq(pageImages.slotKey, slotKey))
    .limit(1);

  const row = rows[0];
  if (!row || !row.imageData) return null;
  return {
    buffer: Buffer.from(row.imageData, 'base64'),
    mimeType: row.mimeType || 'image/jpeg',
  };
}
