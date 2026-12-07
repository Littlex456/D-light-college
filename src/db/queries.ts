import fs from 'node:fs/promises';
import path from 'node:path';
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import {
  DEFAULT_ANNOUNCEMENTS,
  DEFAULT_DOCUMENTS,
  DEFAULT_GALLERY,
  DEFAULT_SCHOOL_INFO,
} from '../data/defaultContent.ts';
import {
  DEFAULT_ASSESSMENT_COMPONENTS,
  DEFAULT_GRADING_SCALE,
  OFFICIAL_CLASSES,
  normalizeClassLevelName,
} from '../lib/academic-helpers.ts';
import { hashPassword } from '../lib/portal-auth.ts';
import {
  AnnouncementPriority,
  AdmissionApplicationPayload,
  AnnouncementItem,
  ContactEnquiryPayload,
  GalleryCategory,
  GalleryItem,
  PageImagePublicEntry,
  PublicSiteData,
  SchoolDocument,
  SchoolInfo,
} from '../types/school.ts';
import { db, withRlsContext } from './index.ts';
import { runOneTimeDefaultSubjectSetup } from './default-subjects.ts';
import {
  academicSessions,
  academicTerms,
  admissionApplications,
  announcements,
  assessmentComponents,
  assessmentResults,
  assignments,
  classFeeStructures,
  classSubjects,
  contactEnquiries,
  feeCategories,
  galleryItems,
  geofenceSettings,
  gradingScales,
  notifications,
  pageImages,
  schoolClasses,
  schoolDocuments,
  schoolFees,
  schoolInfo,
  studentAttendance,
  studentPromotions,
  students,
  subjects,
  teacherAssignments,
  timetableEntries,
  users,
} from './schema.ts';

let seedPromise: Promise<void> | null = null;
const ASSETS_IMAGE_DIR = path.resolve(process.cwd(), 'src', 'assets', 'images');

async function readAssetImageAsBase64(imageUrl: string): Promise<string | null> {
  if (!imageUrl.startsWith('/src/assets/images/')) return null;
  const fileName = path.basename(imageUrl);
  const resolvedPath = path.resolve(ASSETS_IMAGE_DIR, fileName);
  if (!resolvedPath.startsWith(ASSETS_IMAGE_DIR + path.sep)) {
    return null;
  }
  try {
    const buffer = await fs.readFile(resolvedPath);
    return buffer.toString('base64');
  } catch (error) {
    console.error(`Unable to read asset image ${fileName}:`, error);
    return null;
  }
}

async function seedInitialPublicContent(): Promise<void> {
  try {
    await withRlsContext(null, 'principal', async (tx) => {
      const existingInfo = await tx
        .select({
          id: schoolInfo.id,
          shortDescription: schoolInfo.shortDescription,
          welcomeMessage: schoolInfo.welcomeMessage,
        })
        .from(schoolInfo)
        .where(eq(schoolInfo.key, 'primary'));

      if (existingInfo.length === 0) {
        await tx
          .insert(schoolInfo)
          .values({
            key: 'primary',
            ...DEFAULT_SCHOOL_INFO,
          })
          .onConflictDoNothing({ target: schoolInfo.key });
      } else {
        const infoRow = existingInfo[0];
        if (
          /nursery/i.test(infoRow.shortDescription || '') ||
          /nursery/i.test(infoRow.welcomeMessage || '')
        ) {
          await tx
            .update(schoolInfo)
            .set({
              shortDescription: DEFAULT_SCHOOL_INFO.shortDescription,
              welcomeMessage: DEFAULT_SCHOOL_INFO.welcomeMessage,
              updatedAt: new Date(),
            })
            .where(eq(schoolInfo.id, infoRow.id));
        }
      }

      const existingAnnouncements = await tx.select({ id: announcements.id }).from(announcements).limit(1);
      if (existingAnnouncements.length === 0) {
        await tx.insert(announcements).values(
          DEFAULT_ANNOUNCEMENTS.map((item) => ({
            title: item.title,
            summary: item.summary,
            body: item.body,
            category: item.category,
            audience: 'all',
            isBanner: item.isBanner,
            isPublished: true,
            publishedAt: item.publishedAt,
          }))
        );
      }

      const existingGallery = await tx
        .select({ id: galleryItems.id, imageUrl: galleryItems.imageUrl, imageData: galleryItems.imageData })
        .from(galleryItems);

      if (existingGallery.length === 0) {
        for (const item of DEFAULT_GALLERY) {
          const imageData = await readAssetImageAsBase64(item.imageUrl);
          await tx.insert(galleryItems).values({
            title: item.title,
            caption: item.caption,
            category: item.category,
            imageUrl: item.imageUrl,
            imageData,
            mimeType: 'image/jpeg',
            displayOrder: item.displayOrder,
            isPublished: true,
          });
        }
      } else {
        for (const row of existingGallery) {
          if (!row.imageData && row.imageUrl.startsWith('/src/assets/images/')) {
            const imageData = await readAssetImageAsBase64(row.imageUrl);
            if (imageData) {
              await tx
                .update(galleryItems)
                .set({ imageData, mimeType: 'image/jpeg', updatedAt: new Date() })
                .where(eq(galleryItems.id, row.id));
            }
          }
        }
      }

      const existingDocs = await tx.select({ id: schoolDocuments.id }).from(schoolDocuments).limit(1);
      if (existingDocs.length === 0) {
        await tx
          .insert(schoolDocuments)
          .values(
            DEFAULT_DOCUMENTS.map((doc) => ({
              slug: doc.slug,
              title: doc.title,
              description: doc.description,
              category: doc.category,
              audience: 'all',
              fileSizeLabel: doc.fileSizeLabel,
              contentSummary: doc.contentSummary,
              isPublished: true,
            }))
          )
          .onConflictDoNothing({ target: schoolDocuments.slug });
      }

      // Provision initial Principal account cleanly (no hardcoded password)
      const existingPrincipal = await tx
        .select({ id: users.id, passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.role, 'principal'))
        .limit(1);

      const envPassword = process.env.PRINCIPAL_INITIAL_PASSWORD;
      if (existingPrincipal.length === 0) {
        const passwordHash =
          envPassword && envPassword.length >= 8 ? await hashPassword(envPassword) : null;
        await tx
          .insert(users)
          .values({
            uid: 'principal-wasiu-adio',
            email: 'littlex40@gmail.com',
            portalId: 'PR-PRINCIPAL',
            displayName: 'Mr. Wasiu Adio',
            role: 'principal',
            passwordHash,
            mustChangePassword: false,
            isActive: true,
          })
          .onConflictDoNothing();
      } else if (!existingPrincipal[0].passwordHash && envPassword && envPassword.length >= 8) {
        await tx
          .update(users)
          .set({ passwordHash: await hashPassword(envPassword), updatedAt: new Date() })
          .where(eq(users.id, existingPrincipal[0].id));
      }

      // Provision initial Director oversight account cleanly (no hardcoded password)
      const existingDirector = await tx
        .select({ id: users.id, passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.role, 'director'))
        .limit(1);

      const envDirectorPassword = process.env.DIRECTOR_INITIAL_PASSWORD;
      if (existingDirector.length === 0) {
        const passwordHash =
          envDirectorPassword && envDirectorPassword.length >= 8
            ? await hashPassword(envDirectorPassword)
            : null;
        const directorEmail = (
          process.env.DIRECTOR_INITIAL_EMAIL || 'director@dlightcollege.edu.ng'
        )
          .trim()
          .toLowerCase();
        await tx
          .insert(users)
          .values({
            uid: 'director-sulaimon-adio',
            email: directorEmail,
            portalId: 'DR-DIRECTOR',
            displayName: 'Mr. Sulaimon Adio',
            role: 'director',
            passwordHash,
            mustChangePassword: false,
            isActive: true,
          })
          .onConflictDoNothing();
      } else if (
        !existingDirector[0].passwordHash &&
        envDirectorPassword &&
        envDirectorPassword.length >= 8
      ) {
        await tx
          .update(users)
          .set({ passwordHash: await hashPassword(envDirectorPassword), updatedAt: new Date() })
          .where(eq(users.id, existingDirector[0].id));
      }

      // Seed starter Academic Session & Terms
      const existingSession = await tx
        .select({ id: academicSessions.id })
        .from(academicSessions)
        .limit(1);

      if (existingSession.length === 0) {
        const [session] = await tx
          .insert(academicSessions)
          .values({ name: '2026/2027', isCurrent: true })
          .returning({ id: academicSessions.id });

        if (session) {
          await tx.insert(academicTerms).values([
            {
              sessionId: session.id,
              name: 'First Term',
              isCurrent: true,
              startsAt: '2026-09-14',
              endsAt: '2026-12-11',
            },
            {
              sessionId: session.id,
              name: 'Second Term',
              isCurrent: false,
              startsAt: '2027-01-11',
              endsAt: '2027-03-26',
            },
            {
              sessionId: session.id,
              name: 'Third Term',
              isCurrent: false,
              startsAt: '2027-04-19',
              endsAt: '2027-07-16',
            },
          ]);
        }
      }

      // Normalize legacy gallery categories (remove Nursery & Primary)
      const allGalleryRows = await tx
        .select({ id: galleryItems.id, category: galleryItems.category })
        .from(galleryItems);
      for (const g of allGalleryRows) {
        if (g.category === 'Nursery & Primary') {
          await tx
            .update(galleryItems)
            .set({ category: 'Junior Secondary', updatedAt: new Date() })
            .where(eq(galleryItems.id, g.id));
        } else if (g.category === 'Secondary & STEM') {
          await tx
            .update(galleryItems)
            .set({ category: 'STEM & Labs', updatedAt: new Date() })
            .where(eq(galleryItems.id, g.id));
        }
      }

      // Remove obsolete Nursery/Primary page image slots if any exist
      await tx
        .delete(pageImages)
        .where(
          inArray(pageImages.slotKey, [
            'home_nursery',
            'home_primary',
            'academics_nursery',
            'academics_primary',
          ])
        );

      // Reconcile School Classes to strictly the 12 official Junior & Senior Secondary classes
      const officialClassIds = new Map<string, number>();
      const existingClasses = await tx.select().from(schoolClasses);

      const reassignClassForeignKeys = async (fromId: number, toId: number) => {
        if (fromId === toId) return;
        await tx.update(students).set({ classId: toId }).where(eq(students.classId, fromId));
        await tx
          .update(teacherAssignments)
          .set({ classId: toId })
          .where(eq(teacherAssignments.classId, fromId));
        await tx
          .update(timetableEntries)
          .set({ classId: toId })
          .where(eq(timetableEntries.classId, fromId));
        await tx
          .update(studentAttendance)
          .set({ classId: toId })
          .where(eq(studentAttendance.classId, fromId));
        await tx.update(assignments).set({ classId: toId }).where(eq(assignments.classId, fromId));
        await tx
          .update(assessmentResults)
          .set({ classId: toId })
          .where(eq(assessmentResults.classId, fromId));
        await tx
          .update(classFeeStructures)
          .set({ classId: toId })
          .where(eq(classFeeStructures.classId, fromId));
        await tx
          .update(announcements)
          .set({ classId: toId })
          .where(eq(announcements.classId, fromId));
        await tx
          .update(notifications)
          .set({ classId: toId })
          .where(eq(notifications.classId, fromId));
        await tx
          .update(studentPromotions)
          .set({ fromClassId: toId })
          .where(eq(studentPromotions.fromClassId, fromId));
        await tx
          .update(studentPromotions)
          .set({ toClassId: toId })
          .where(eq(studentPromotions.toClassId, fromId));

        const legacyClassSubjs = await tx
          .select()
          .from(classSubjects)
          .where(eq(classSubjects.classId, fromId));
        for (const cs of legacyClassSubjs) {
          await tx
            .insert(classSubjects)
            .values({ classId: toId, subjectId: cs.subjectId })
            .onConflictDoNothing({ target: [classSubjects.classId, classSubjects.subjectId] });
        }
        await tx.delete(classSubjects).where(eq(classSubjects.classId, fromId));
      };

      // Step 1: Identify exact existing official classes (arm === '')
      for (const row of existingClasses) {
        const match = OFFICIAL_CLASSES.find(
          (o) => o.name === row.name && (row.arm ?? '') === ''
        );
        if (match) {
          officialClassIds.set(match.name, row.id);
        }
      }

      // Step 2: Convert legacy secondary rows (e.g. 'JSS 1' + 'Navy', 'SSS 1' + 'Science') or insert missing
      for (const official of OFFICIAL_CLASSES) {
        if (officialClassIds.has(official.name)) continue;
        const legacyMatch = existingClasses.find(
          (row) => normalizeClassLevelName(row.name, row.arm) === official.name
        );
        if (legacyMatch) {
          await tx
            .update(schoolClasses)
            .set({
              name: official.name,
              arm: '',
              section: official.section,
            })
            .where(eq(schoolClasses.id, legacyMatch.id));
          officialClassIds.set(official.name, legacyMatch.id);
        } else {
          const [inserted] = await tx
            .insert(schoolClasses)
            .values({
              name: official.name,
              arm: '',
              section: official.section,
              capacity: official.defaultCapacity,
            })
            .onConflictDoNothing({ target: [schoolClasses.name, schoolClasses.arm] })
            .returning({ id: schoolClasses.id });
          if (inserted) {
            officialClassIds.set(official.name, inserted.id);
          } else {
            const [found] = await tx
              .select({ id: schoolClasses.id })
              .from(schoolClasses)
              .where(and(eq(schoolClasses.name, official.name), eq(schoolClasses.arm, '')))
              .limit(1);
            if (found) officialClassIds.set(official.name, found.id);
          }
        }
      }

      // Step 3: Reassign FKs from any remaining duplicate or non-official classes (e.g. Nursery/Primary) and remove them
      const officialIdSet = new Set(officialClassIds.values());
      const jss1Id = officialClassIds.get('JSS 1') ?? Array.from(officialIdSet)[0];
      const refreshedClasses = await tx.select().from(schoolClasses);
      for (const row of refreshedClasses) {
        if (officialIdSet.has(row.id)) continue;
        const normalizedTarget = normalizeClassLevelName(row.name, row.arm);
        const targetId = officialClassIds.get(normalizedTarget) ?? jss1Id;
        if (targetId) {
          await reassignClassForeignKeys(row.id, targetId);
        }
        await tx.delete(schoolClasses).where(eq(schoolClasses.id, row.id));
      }

      // One-time D'Light College default subject setup & correction (runs once via app_seed_flags)
      await runOneTimeDefaultSubjectSetup(tx);

      // Seed default Grading Scale (A 70-100 .. F 0-39)
      const existingGrading = await tx
        .select({ id: gradingScales.id })
        .from(gradingScales)
        .limit(1);
      if (existingGrading.length === 0) {
        for (const band of DEFAULT_GRADING_SCALE) {
          await tx
            .insert(gradingScales)
            .values({
              grade: band.grade,
              minScore: band.minScore,
              maxScore: band.maxScore,
              remark: band.remark,
              displayOrder: band.displayOrder ?? 0,
            })
            .onConflictDoNothing({ target: gradingScales.grade });
        }
      }

      // Seed default Assessment Components (Class Test: 10, CA: 20, Examination: 70)
      const existingComponents = await tx
        .select({ id: assessmentComponents.id })
        .from(assessmentComponents)
        .limit(1);
      if (existingComponents.length === 0) {
        for (const comp of DEFAULT_ASSESSMENT_COMPONENTS) {
          await tx
            .insert(assessmentComponents)
            .values({
              name: comp.name,
              maxScore: comp.maxScore,
              displayOrder: comp.displayOrder ?? 0,
              isActive: true,
            })
            .onConflictDoNothing({ target: assessmentComponents.name });
        }
      }

      // Seed default Geofence Settings (Soyoye, Abeokuta, Ogun State)
      const existingGeo = await tx
        .select({ id: geofenceSettings.id })
        .from(geofenceSettings)
        .where(eq(geofenceSettings.key, 'primary'))
        .limit(1);
      if (existingGeo.length === 0) {
        await tx
          .insert(geofenceSettings)
          .values({
            key: 'primary',
            latitude: 7.1608,
            longitude: 3.35,
            radiusMeters: 250,
            resumptionTime: '07:45',
          })
          .onConflictDoNothing({ target: geofenceSettings.key });
      }

      // Seed starter editable Fee Categories if none exist yet
      const existingFeeCats = await tx
        .select({ id: feeCategories.id })
        .from(feeCategories)
        .limit(1);
      if (existingFeeCats.length === 0) {
        const starterCategories = [
          {
            name: 'School Fees',
            description: 'Core term tuition and instructional services',
            isCompulsoryDefault: true,
          },
          {
            name: 'Examination Fees',
            description: 'Termly continuous assessment and examination materials',
            isCompulsoryDefault: true,
          },
          {
            name: 'PTA Levy',
            description: 'Parents-Teachers Association developmental levy',
            isCompulsoryDefault: true,
          },
          {
            name: 'Cultural Day Fees',
            description: 'Annual cultural heritage celebration participation fee',
            isCompulsoryDefault: false,
          },
          {
            name: 'Sports Fees',
            description: 'Inter-house athletics and physical education support',
            isCompulsoryDefault: false,
          },
        ];
        for (const cat of starterCategories) {
          await tx
            .insert(feeCategories)
            .values(cat)
            .onConflictDoNothing({ target: feeCategories.name });
        }
      }
    });
  } catch (error) {
    seedPromise = null;
    console.error('Database initial seeding skipped or failed:', error);
  }
}

export async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = seedInitialPublicContent().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  await seedPromise;
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName ?? null,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Failed to synchronize user profile.', { cause: error });
  }
}

export async function getPublicSiteData(): Promise<PublicSiteData> {
  try {
    await ensureSeeded();
    const today = new Date().toISOString().slice(0, 10);

    const [infoRows, announcementRows, galleryRows, docRows, pageImgRows] = await Promise.all([
      db.select().from(schoolInfo).where(eq(schoolInfo.key, 'primary')).limit(1),
      db
        .select()
        .from(announcements)
        .where(
          and(
            eq(announcements.isPublished, true),
            inArray(announcements.audience, ['all', 'public'])
          )
        )
        .orderBy(desc(announcements.isBanner), desc(announcements.publishedAt), desc(announcements.id)),
      db
        .select({
          id: galleryItems.id,
          title: galleryItems.title,
          caption: galleryItems.caption,
          category: galleryItems.category,
          imageUrl: galleryItems.imageUrl,
          hasImageData: galleryItems.imageData,
          displayOrder: galleryItems.displayOrder,
          updatedAt: galleryItems.updatedAt,
        })
        .from(galleryItems)
        .where(eq(galleryItems.isPublished, true))
        .orderBy(asc(galleryItems.displayOrder), asc(galleryItems.id)),
      db
        .select({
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
          hasPdf: schoolDocuments.pdfData,
        })
        .from(schoolDocuments)
        .where(
          and(
            eq(schoolDocuments.isPublished, true),
            inArray(schoolDocuments.audience, ['all', 'public'])
          )
        )
        .orderBy(asc(schoolDocuments.id)),
      db
        .select({
          slotKey: pageImages.slotKey,
          pageName: pageImages.pageName,
          label: pageImages.label,
          altText: pageImages.altText,
          updatedAt: pageImages.updatedAt,
        })
        .from(pageImages),
    ]);

    const info: SchoolInfo = infoRows[0]
      ? {
          schoolName: infoRows[0].schoolName,
          motto: infoRows[0].motto,
          shortDescription: infoRows[0].shortDescription,
          address: infoRows[0].address,
          city: infoRows[0].city,
          phone: infoRows[0].phone,
          secondaryPhone: infoRows[0].secondaryPhone,
          admissionsEmail: infoRows[0].admissionsEmail,
          generalEmail: infoRows[0].generalEmail,
          officeHoursWeekday: infoRows[0].officeHoursWeekday,
          officeHoursWeekend: infoRows[0].officeHoursWeekend,
          welcomeHeading: infoRows[0].welcomeHeading,
          welcomeMessage: infoRows[0].welcomeMessage,
          principalName: infoRows[0].principalName,
          principalTitle: infoRows[0].principalTitle,
          directorName: infoRows[0].directorName,
          directorTitle: infoRows[0].directorTitle,
          logoUrl: infoRows[0].logoData
            ? `/api/school/logo?v=${new Date(infoRows[0].updatedAt).getTime()}`
            : null,
        }
      : { ...DEFAULT_SCHOOL_INFO, logoUrl: null };

    const priorityRank = (priority: string | null | undefined) =>
      priority === 'urgent' ? 0 : priority === 'high' ? 1 : 2;

    const activeAnnouncements = announcementRows
      .filter((row) => {
        if (row.startDate && row.startDate.trim() && row.startDate > today) return false;
        if (row.expiresAt && row.expiresAt.trim() && row.expiresAt < today) return false;
        return true;
      })
      .sort((a, b) => {
        const rankDiff = priorityRank(a.priority) - priorityRank(b.priority);
        if (rankDiff !== 0) return rankDiff;
        if (a.isBanner !== b.isBanner) return a.isBanner ? -1 : 1;
        return b.publishedAt.localeCompare(a.publishedAt);
      });

    const mappedAnnouncements: AnnouncementItem[] = activeAnnouncements.map((row) => ({
      id: row.id,
      title: row.title,
      summary: row.summary,
      body: row.body,
      category: row.category,
      audience: row.audience,
      priority: (row.priority === 'urgent' || row.priority === 'high'
        ? row.priority
        : 'normal') as AnnouncementPriority,
      startDate: row.startDate,
      expiresAt: row.expiresAt,
      imageUrl: row.imageData
        ? `/api/announcements/${row.id}/image?v=${new Date(row.updatedAt).getTime()}`
        : null,
      isBanner: row.isBanner,
      publishedAt: row.publishedAt,
    }));

    const mappedGallery: GalleryItem[] =
      galleryRows.length > 0
        ? galleryRows.map((row) => ({
            id: row.id,
            title: row.title,
            caption: row.caption,
            category: row.category as Exclude<GalleryCategory, 'All'>,
            imageUrl: row.hasImageData
              ? `/api/gallery/${row.id}/image?v=${new Date(row.updatedAt).getTime()}`
              : row.imageUrl,
            displayOrder: row.displayOrder,
          }))
        : DEFAULT_GALLERY;

    const mappedDocs: SchoolDocument[] =
      docRows.length > 0
        ? docRows.map((row) => ({
            id: row.id,
            slug: row.slug,
            title: row.title,
            description: row.description,
            category: row.category,
            audience: row.audience,
            fileSizeLabel: row.fileSizeLabel,
            contentSummary: row.contentSummary,
            hasPdf: Boolean(row.hasPdf),
            pdfFilename: row.pdfFilename,
            publishedAt: row.publishedAt,
          }))
        : DEFAULT_DOCUMENTS;

    const pageImagesMap: Record<string, PageImagePublicEntry> = {};
    for (const row of pageImgRows) {
      pageImagesMap[row.slotKey] = {
        slotKey: row.slotKey,
        pageName: row.pageName,
        label: row.label,
        altText: row.altText,
        imageUrl: `/api/page-images/${row.slotKey}?v=${new Date(row.updatedAt).getTime()}`,
      };
    }

    return {
      schoolInfo: info,
      announcements: mappedAnnouncements,
      gallery: mappedGallery,
      documents: mappedDocs,
      pageImages: pageImagesMap,
    };
  } catch (error) {
    console.error('Database query failed in getPublicSiteData:', error);
    throw new Error('Unable to load school information at this time.', { cause: error });
  }
}

export async function getGalleryImageById(
  id: number
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  try {
    await ensureSeeded();
    const rows = await db
      .select({
        imageData: galleryItems.imageData,
        mimeType: galleryItems.mimeType,
        imageUrl: galleryItems.imageUrl,
      })
      .from(galleryItems)
      .where(eq(galleryItems.id, id))
      .limit(1);

    const row = rows[0];
    if (!row) return null;

    if (row.imageData) {
      return {
        buffer: Buffer.from(row.imageData, 'base64'),
        mimeType: row.mimeType || 'image/jpeg',
      };
    }

    const fallbackBase64 = await readAssetImageAsBase64(row.imageUrl);
    if (fallbackBase64) {
      return {
        buffer: Buffer.from(fallbackBase64, 'base64'),
        mimeType: 'image/jpeg',
      };
    }

    return null;
  } catch (error) {
    console.error('Database query failed in getGalleryImageById:', error);
    throw new Error('Unable to load gallery image.', { cause: error });
  }
}

export async function createGalleryItemByPrincipal(data: {
  title: string;
  caption: string;
  category: Exclude<GalleryCategory, 'All'>;
  imageData: string;
  mimeType: string;
  displayOrder: number;
  updatedByUid: string;
}) {
  try {
    const cleanBase64 = data.imageData.replace(/^data:[^;]+;base64,/i, '').trim();
    const now = new Date();
    const [created] = await db
      .insert(galleryItems)
      .values({
        title: data.title,
        caption: data.caption,
        category: data.category,
        imageUrl: '',
        imageData: cleanBase64,
        mimeType: data.mimeType,
        displayOrder: data.displayOrder,
        isPublished: true,
        updatedByUid: data.updatedByUid,
        updatedAt: now,
      })
      .returning({
        id: galleryItems.id,
        title: galleryItems.title,
        caption: galleryItems.caption,
        category: galleryItems.category,
        displayOrder: galleryItems.displayOrder,
      });

    const imageUrl = `/api/gallery/${created.id}/image`;
    await db
      .update(galleryItems)
      .set({ imageUrl })
      .where(eq(galleryItems.id, created.id));

    return { ...created, imageUrl: `${imageUrl}?v=${now.getTime()}` };
  } catch (error) {
    console.error('Database query failed in createGalleryItemByPrincipal:', error);
    throw new Error('Unable to save gallery photograph.', { cause: error });
  }
}

export async function updateGalleryItemByPrincipal(
  id: number,
  data: {
    title?: string;
    caption?: string;
    category?: Exclude<GalleryCategory, 'All'>;
    imageData?: string;
    mimeType?: string;
    displayOrder?: number;
    isPublished?: boolean;
    updatedByUid: string;
  }
) {
  try {
    const cleanBase64 =
      data.imageData !== undefined
        ? data.imageData.replace(/^data:[^;]+;base64,/i, '').trim()
        : undefined;
    const now = new Date();
    const [updated] = await db
      .update(galleryItems)
      .set({
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.caption !== undefined ? { caption: data.caption } : {}),
        ...(data.category !== undefined ? { category: data.category } : {}),
        ...(cleanBase64 !== undefined
          ? { imageData: cleanBase64, imageUrl: `/api/gallery/${id}/image` }
          : {}),
        ...(data.mimeType !== undefined ? { mimeType: data.mimeType } : {}),
        ...(data.displayOrder !== undefined ? { displayOrder: data.displayOrder } : {}),
        ...(data.isPublished !== undefined ? { isPublished: data.isPublished } : {}),
        updatedByUid: data.updatedByUid,
        updatedAt: now,
      })
      .where(eq(galleryItems.id, id))
      .returning({
        id: galleryItems.id,
        title: galleryItems.title,
        caption: galleryItems.caption,
        category: galleryItems.category,
        imageUrl: galleryItems.imageUrl,
        displayOrder: galleryItems.displayOrder,
        isPublished: galleryItems.isPublished,
      });

    return updated ?? null;
  } catch (error) {
    console.error('Database query failed in updateGalleryItemByPrincipal:', error);
    throw new Error('Unable to update gallery photograph.', { cause: error });
  }
}

export async function deleteGalleryItemByPrincipal(id: number) {
  try {
    const deleted = await db
      .delete(galleryItems)
      .where(eq(galleryItems.id, id))
      .returning({ id: galleryItems.id });
    return deleted[0] ?? null;
  } catch (error) {
    console.error('Database query failed in deleteGalleryItemByPrincipal:', error);
    throw new Error('Unable to delete gallery photograph.', { cause: error });
  }
}

export async function createAnnouncementByPrincipal(data: {
  title: string;
  summary: string;
  body: string;
  category: string;
  audience?: string;
  classId?: number | null;
  targetClassIds?: number[];
  priority?: AnnouncementPriority;
  startDate?: string | null;
  expiresAt?: string | null;
  imageData?: string | null;
  imageMimeType?: string | null;
  isBanner: boolean;
  isPublished?: boolean;
  publishedAt: string;
  authorId: number;
  updatedByUid: string;
}) {
  try {
    const cleanClassIds = Array.isArray(data.targetClassIds)
      ? Array.from(new Set(data.targetClassIds.filter((id) => Number.isInteger(id) && id > 0)))
      : [];
    const primaryClassId =
      data.classId ?? (cleanClassIds.length === 1 ? cleanClassIds[0] : null);
    const targetClassIdsJson =
      cleanClassIds.length > 0 ? JSON.stringify(cleanClassIds) : null;
    const priority =
      data.priority === 'urgent' || data.priority === 'high' ? data.priority : 'normal';

    const [created] = await db
      .insert(announcements)
      .values({
        title: data.title,
        summary: data.summary,
        body: data.body,
        category: data.category,
        audience: data.audience || 'all',
        classId: primaryClassId,
        targetClassIdsJson,
        priority,
        startDate: data.startDate || null,
        expiresAt: data.expiresAt || null,
        imageData: data.imageData || null,
        imageMimeType: data.imageData ? data.imageMimeType || 'image/jpeg' : null,
        isBanner: data.isBanner,
        isPublished: data.isPublished ?? true,
        publishedAt: data.publishedAt,
        authorId: data.authorId,
        updatedByUid: data.updatedByUid,
        updatedAt: new Date(),
      })
      .returning();
    return {
      ...created,
      imageData: undefined,
      imageUrl: created.imageData ? `/api/announcements/${created.id}/image` : null,
    };
  } catch (error) {
    console.error('Database query failed in createAnnouncementByPrincipal:', error);
    throw new Error('Unable to create announcement.', { cause: error });
  }
}

export async function updateAnnouncementByPrincipal(
  id: number,
  data: {
    title?: string;
    summary?: string;
    body?: string;
    category?: string;
    audience?: string;
    classId?: number | null;
    targetClassIds?: number[] | null;
    priority?: AnnouncementPriority;
    startDate?: string | null;
    expiresAt?: string | null;
    imageData?: string | null;
    imageMimeType?: string | null;
    removeImage?: boolean;
    isBanner?: boolean;
    isPublished?: boolean;
    publishedAt?: string;
    updatedByUid: string;
  }
) {
  try {
    const cleanClassIds = Array.isArray(data.targetClassIds)
      ? Array.from(new Set(data.targetClassIds.filter((cid) => Number.isInteger(cid) && cid > 0)))
      : null;

    const [updated] = await db
      .update(announcements)
      .set({
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.summary !== undefined ? { summary: data.summary } : {}),
        ...(data.body !== undefined ? { body: data.body } : {}),
        ...(data.category !== undefined ? { category: data.category } : {}),
        ...(data.audience !== undefined ? { audience: data.audience } : {}),
        ...(data.classId !== undefined ? { classId: data.classId } : {}),
        ...(cleanClassIds !== null
          ? {
              targetClassIdsJson: cleanClassIds.length > 0 ? JSON.stringify(cleanClassIds) : null,
              classId: cleanClassIds.length === 1 ? cleanClassIds[0] : null,
            }
          : {}),
        ...(data.priority !== undefined
          ? {
              priority:
                data.priority === 'urgent' || data.priority === 'high' ? data.priority : 'normal',
            }
          : {}),
        ...(data.startDate !== undefined ? { startDate: data.startDate } : {}),
        ...(data.expiresAt !== undefined ? { expiresAt: data.expiresAt } : {}),
        ...(data.removeImage
          ? { imageData: null, imageMimeType: null }
          : data.imageData !== undefined
            ? {
                imageData: data.imageData,
                imageMimeType: data.imageData ? data.imageMimeType || 'image/jpeg' : null,
              }
            : {}),
        ...(data.isBanner !== undefined ? { isBanner: data.isBanner } : {}),
        ...(data.isPublished !== undefined ? { isPublished: data.isPublished } : {}),
        ...(data.publishedAt !== undefined ? { publishedAt: data.publishedAt } : {}),
        updatedByUid: data.updatedByUid,
        updatedAt: new Date(),
      })
      .where(eq(announcements.id, id))
      .returning();

    if (!updated) return null;
    return {
      ...updated,
      imageData: undefined,
      imageUrl: updated.imageData
        ? `/api/announcements/${updated.id}/image?v=${new Date(updated.updatedAt).getTime()}`
        : null,
    };
  } catch (error) {
    console.error('Database query failed in updateAnnouncementByPrincipal:', error);
    throw new Error('Unable to update announcement.', { cause: error });
  }
}

export async function deleteAnnouncementByPrincipal(id: number) {
  try {
    const deleted = await db
      .delete(announcements)
      .where(eq(announcements.id, id))
      .returning({ id: announcements.id });
    return deleted[0] ?? null;
  } catch (error) {
    console.error('Database query failed in deleteAnnouncementByPrincipal:', error);
    throw new Error('Unable to delete announcement.', { cause: error });
  }
}

export async function updateSchoolInfoByPrincipal(data: Partial<SchoolInfo>) {
  try {
    const [updated] = await db
      .update(schoolInfo)
      .set({
        ...data,
        updatedAt: new Date(),
      })
      .where(eq(schoolInfo.key, 'primary'))
      .returning();

    return updated ?? null;
  } catch (error) {
    console.error('Database query failed in updateSchoolInfoByPrincipal:', error);
    throw new Error('Unable to update school information.', { cause: error });
  }
}

export async function getSchoolDocumentBySlug(slug: string): Promise<SchoolDocument | null> {
  try {
    await ensureSeeded();
    const rows = await db
      .select()
      .from(schoolDocuments)
      .where(
        and(
          eq(schoolDocuments.slug, slug),
          eq(schoolDocuments.isPublished, true),
          inArray(schoolDocuments.audience, ['all', 'public'])
        )
      )
      .limit(1);

    if (rows[0]) {
      return {
        id: rows[0].id,
        slug: rows[0].slug,
        title: rows[0].title,
        description: rows[0].description,
        category: rows[0].category,
        fileSizeLabel: rows[0].fileSizeLabel,
        contentSummary: rows[0].contentSummary,
      };
    }

    return DEFAULT_DOCUMENTS.find((d) => d.slug === slug) ?? null;
  } catch (error) {
    console.error('Database query failed in getSchoolDocumentBySlug:', error);
    throw new Error('Unable to load requested school document.', { cause: error });
  }
}

export async function createAdmissionApplication(
  payload: AdmissionApplicationPayload,
  referenceCode: string
) {
  try {
    const [inserted] = await db
      .insert(admissionApplications)
      .values({
        referenceCode,
        studentFirstName: payload.studentFirstName,
        studentMiddleName: payload.studentMiddleName || null,
        studentLastName: payload.studentLastName,
        dateOfBirth: payload.dateOfBirth,
        gender: payload.gender,
        nationality: payload.nationality,
        stateOfOrigin: payload.stateOfOrigin,
        applyingForSection: payload.applyingForSection,
        applyingForClass: payload.applyingForClass,
        academicSession: payload.academicSession,
        previousSchool: payload.previousSchool || null,
        lastClassCompleted: payload.lastClassCompleted || null,
        parentFullName: payload.parentFullName,
        parentRelationship: payload.parentRelationship,
        parentEmail: payload.parentEmail,
        parentPhone: payload.parentPhone,
        residentialAddress: payload.residentialAddress,
        medicalNotes: payload.medicalNotes || null,
        guardianConsent: payload.guardianConsent,
        status: 'submitted',
      })
      .returning({
        id: admissionApplications.id,
        referenceCode: admissionApplications.referenceCode,
        createdAt: admissionApplications.createdAt,
      });

    return inserted;
  } catch (error) {
    console.error('Database query failed in createAdmissionApplication:', error);
    throw new Error('Unable to save admission application. Please try again.', { cause: error });
  }
}

export async function createContactEnquiry(payload: ContactEnquiryPayload) {
  try {
    const [inserted] = await db
      .insert(contactEnquiries)
      .values({
        fullName: payload.fullName,
        email: payload.email,
        phone: payload.phone,
        enquiryType: payload.enquiryType,
        subject: payload.subject,
        message: payload.message,
        status: 'new',
      })
      .returning({
        id: contactEnquiries.id,
        createdAt: contactEnquiries.createdAt,
      });

    return inserted;
  } catch (error) {
    console.error('Database query failed in createContactEnquiry:', error);
    throw new Error('Unable to save your enquiry. Please try again.', { cause: error });
  }
}

export async function getAdminFoundationSummary() {
  try {
    const [admissionsCount, enquiriesCount, announcementsCount, galleryCount] = await Promise.all([
      db.select({ value: count() }).from(admissionApplications),
      db.select({ value: count() }).from(contactEnquiries),
      db.select({ value: count() }).from(announcements),
      db.select({ value: count() }).from(galleryItems),
    ]);

    return {
      admissionsCount: Number(admissionsCount[0]?.value ?? 0),
      enquiriesCount: Number(enquiriesCount[0]?.value ?? 0),
      announcementsCount: Number(announcementsCount[0]?.value ?? 0),
      galleryCount: Number(galleryCount[0]?.value ?? 0),
    };
  } catch (error) {
    console.error('Database query failed in getAdminFoundationSummary:', error);
    throw new Error('Unable to retrieve school summary.', { cause: error });
  }
}
