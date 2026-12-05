import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { Request, Response } from 'express';
import { DEFAULT_PUBLIC_SITE_DATA } from './src/data/defaultContent.ts';
import { eq } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import {
  getAnnouncementImagePublic,
  getPageImagePublicBySlot,
  getSchoolLogoPublic,
} from './src/db/phase4-queries.ts';
import {
  createAdmissionApplication,
  createAnnouncementByPrincipal,
  createContactEnquiry,
  createGalleryItemByPrincipal,
  deleteAnnouncementByPrincipal,
  deleteGalleryItemByPrincipal,
  getAdminFoundationSummary,
  getGalleryImageById,
  getPublicSiteData,
  getSchoolDocumentBySlug,
  updateAnnouncementByPrincipal,
  updateGalleryItemByPrincipal,
  updateSchoolInfoByPrincipal,
} from './src/db/queries.ts';
import { schoolDocuments } from './src/db/schema.ts';
import { AuthRequest, requireAuth, requirePrincipal } from './src/middleware/auth.ts';
import { createPortalRouter } from './src/routes/portal-routes.ts';
import { OFFICIAL_SECTION_CLASSES } from './src/lib/academic-helpers.ts';
import { preventDuplicateRequests } from './src/lib/idempotency.ts';
import {
  AcademicSection,
  AdmissionApplicationPayload,
  ContactEnquiryPayload,
  GalleryCategory,
} from './src/types/school.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_SECTIONS: AcademicSection[] = ['Junior Secondary', 'Senior Secondary'];
const ALLOWED_GENDERS = ['Male', 'Female'] as const;
const ALLOWED_RELATIONSHIPS = ['Father', 'Mother', 'Legal Guardian'] as const;
const ALLOWED_ENQUIRY_TYPES = ['Admissions', 'General', 'Campus Tour', 'Academics'] as const;
const ALLOWED_GALLERY_CATEGORIES: Exclude<GalleryCategory, 'All'>[] = [
  'Campus',
  'Junior Secondary',
  'Senior Secondary',
  'STEM & Labs',
];
const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[+\d\s()-]{7,20}$/;

function cleanString(value: unknown, maxLength = 300): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateReferenceCode(): string {
  const randomHex = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `DLC-2026-${randomHex}`;
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '18mb' }));
  app.use('/api', preventDuplicateRequests());

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', school: "D'Light College" });
  });

  app.get('/api/public/site-data', async (_req: Request, res: Response) => {
    try {
      const data = await getPublicSiteData();
      res.json(data);
    } catch (error) {
      console.error('Error serving /api/public/site-data, returning structured fallback:', error);
      res.json(DEFAULT_PUBLIC_SITE_DATA);
    }
  });

  app.get('/api/school/logo', async (_req: Request, res: Response) => {
    try {
      const logo = await getSchoolLogoPublic();
      if (!logo) {
        return res.status(404).json({ error: 'School logo not configured.' });
      }
      res.setHeader('Content-Type', logo.mimeType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.send(logo.buffer);
    } catch (error) {
      console.error('Failed to serve school logo:', error);
      return res.status(500).json({ error: 'Unable to load school logo.' });
    }
  });

  app.get('/api/page-images/:slotKey', async (req: Request, res: Response) => {
    const rawKey = typeof req.params.slotKey === 'string' ? req.params.slotKey : '';
    const slotKey = rawKey.trim().replace(/[^a-z0-9_]/gi, '');
    if (!slotKey) {
      return res.status(400).json({ error: 'Invalid page image slot key.' });
    }
    try {
      const image = await getPageImagePublicBySlot(slotKey);
      if (!image) {
        return res.status(404).json({ error: 'Page image not found.' });
      }
      res.setHeader('Content-Type', image.mimeType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.send(image.buffer);
    } catch (error) {
      console.error('Failed to serve page image:', error);
      return res.status(500).json({ error: 'Unable to load page image.' });
    }
  });

  app.get('/api/announcements/:id/image', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid announcement image identifier.' });
    }
    try {
      const image = await getAnnouncementImagePublic(id);
      if (!image) {
        return res.status(404).json({ error: 'Announcement image not found.' });
      }
      res.setHeader('Content-Type', image.mimeType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.send(image.buffer);
    } catch (error) {
      console.error('Failed to serve announcement image:', error);
      return res.status(500).json({ error: 'Unable to load announcement image.' });
    }
  });

  app.get('/api/gallery/:id/image', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid gallery image identifier.' });
    }

    try {
      const image = await getGalleryImageById(id);
      if (!image) {
        return res.status(404).json({ error: 'Gallery image not found.' });
      }
      res.setHeader('Content-Type', image.mimeType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.send(image.buffer);
    } catch (error) {
      console.error('Failed to serve gallery image from database:', error);
      return res.status(500).json({ error: 'Unable to load gallery image.' });
    }
  });

  app.get('/api/resources/:slug', async (req: Request, res: Response) => {
    const rawSlug = typeof req.params.slug === 'string' ? req.params.slug : '';
    const slug = rawSlug.trim().replace(/[^a-z0-9-]/gi, '');
    if (!slug) {
      return res.status(400).json({ error: 'Invalid resource identifier.' });
    }

    try {
      const doc = await getSchoolDocumentBySlug(slug);
      if (!doc) {
        return res.status(404).json({ error: 'Resource document not found.' });
      }

      const rawRows = await db
        .select({
          pdfData: schoolDocuments.pdfData,
          pdfFilename: schoolDocuments.pdfFilename,
        })
        .from(schoolDocuments)
        .where(eq(schoolDocuments.slug, slug))
        .limit(1);

      if (rawRows[0]?.pdfData) {
        const buf = Buffer.from(rawRows[0].pdfData, 'base64');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${rawRows[0].pdfFilename || `${slug}.pdf`}"`
        );
        return res.send(buf);
      }

      const htmlContent = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(doc.title)} — D'Light College</title>
  <style>
    body { font-family: Georgia, serif; color: #0F213E; background: #FAF7F0; margin: 48px auto; max-width: 760px; line-height: 1.7; padding: 0 24px; }
    header { border-bottom: 2px solid #B58D3D; padding-bottom: 18px; margin-bottom: 28px; }
    .kicker { font-family: sans-serif; font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; color: #475569; }
    h1 { margin: 8px 0 6px; font-size: 28px; }
    .motto { font-style: italic; color: #8A6924; margin: 0; }
    section { background: #FFFFFF; border: 1px solid #E4DFD5; padding: 28px; border-radius: 6px; }
    footer { margin-top: 28px; font-family: sans-serif; font-size: 13px; color: #475569; }
  </style>
</head>
<body>
  <header>
    <div class="kicker">D'Light College · ${escapeHtml(doc.category)}</div>
    <h1>${escapeHtml(doc.title)}</h1>
    <p class="motto">Inspiring Minds, Shaping Futures</p>
  </header>
  <section>
    <p><strong>Overview:</strong> ${escapeHtml(doc.description)}</p>
    <p>${escapeHtml(doc.contentSummary)}</p>
  </section>
  <footer>
    Soyoye, Abeokuta, Ogun State, Nigeria · admissions@dlightcollege.edu.ng · +234 809 412 8800
  </footer>
</body>
</html>`;

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${slug}.html"`);
      return res.send(htmlContent);
    } catch (error) {
      console.error('Failed to generate downloadable resource:', error);
      return res.status(500).json({ error: 'Unable to download resource at this time.' });
    }
  });

  app.post('/api/admissions', async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const fieldErrors: Record<string, string> = {};

    const studentFirstName = cleanString(body.studentFirstName, 80);
    const studentMiddleName = cleanString(body.studentMiddleName, 80);
    const studentLastName = cleanString(body.studentLastName, 80);
    const dateOfBirth = cleanString(body.dateOfBirth, 20);
    const gender = cleanString(body.gender, 20);
    const nationality = cleanString(body.nationality, 80);
    const stateOfOrigin = cleanString(body.stateOfOrigin, 80);
    const applyingForSection = cleanString(body.applyingForSection, 40);
    const applyingForClass = cleanString(body.applyingForClass, 40);
    const academicSession = cleanString(body.academicSession, 30);
    const previousSchool = cleanString(body.previousSchool, 150);
    const lastClassCompleted = cleanString(body.lastClassCompleted, 60);
    const parentFullName = cleanString(body.parentFullName, 120);
    const parentRelationship = cleanString(body.parentRelationship, 40);
    const parentEmail = cleanString(body.parentEmail, 120).toLowerCase();
    const parentPhone = cleanString(body.parentPhone, 30);
    const residentialAddress = cleanString(body.residentialAddress, 300);
    const medicalNotes = cleanString(body.medicalNotes, 400);
    const guardianConsent = Boolean(body.guardianConsent);

    if (studentFirstName.length < 2) fieldErrors.studentFirstName = 'Student first name is required.';
    if (studentLastName.length < 2) fieldErrors.studentLastName = 'Student surname is required.';
    if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      fieldErrors.dateOfBirth = 'Enter a valid date of birth.';
    }
    if (!ALLOWED_GENDERS.includes(gender as (typeof ALLOWED_GENDERS)[number])) {
      fieldErrors.gender = 'Select Male or Female.';
    }
    if (nationality.length < 2) fieldErrors.nationality = 'Nationality is required.';
    if (stateOfOrigin.length < 2) fieldErrors.stateOfOrigin = 'State of origin is required.';
    if (!ALLOWED_SECTIONS.includes(applyingForSection as AcademicSection)) {
      fieldErrors.applyingForSection = 'Select Junior Secondary or Senior Secondary.';
    } else if (
      !OFFICIAL_SECTION_CLASSES[applyingForSection as AcademicSection].includes(applyingForClass)
    ) {
      fieldErrors.applyingForClass = 'Select one of the official classes for this section.';
    }
    if (academicSession.length < 4) fieldErrors.academicSession = 'Select an academic session.';
    if (parentFullName.length < 3) fieldErrors.parentFullName = 'Parent or guardian full name is required.';
    if (!ALLOWED_RELATIONSHIPS.includes(parentRelationship as (typeof ALLOWED_RELATIONSHIPS)[number])) {
      fieldErrors.parentRelationship = 'Select relationship to child.';
    }
    if (!EMAIL_REGEX.test(parentEmail)) fieldErrors.parentEmail = 'Enter a valid email address.';
    if (!PHONE_REGEX.test(parentPhone)) fieldErrors.parentPhone = 'Enter a valid phone number.';
    if (residentialAddress.length < 6) {
      fieldErrors.residentialAddress = 'Enter your full residential address.';
    }
    if (!guardianConsent) {
      fieldErrors.guardianConsent = 'Please confirm that the information provided is accurate.';
    }

    if (Object.keys(fieldErrors).length > 0) {
      return res.status(400).json({
        error: 'Please review the highlighted admission fields and try again.',
        fieldErrors,
      });
    }

    const payload: AdmissionApplicationPayload = {
      studentFirstName,
      studentMiddleName: studentMiddleName || undefined,
      studentLastName,
      dateOfBirth,
      gender: gender as 'Male' | 'Female',
      nationality,
      stateOfOrigin,
      applyingForSection: applyingForSection as AcademicSection,
      applyingForClass,
      academicSession,
      previousSchool: previousSchool || undefined,
      lastClassCompleted: lastClassCompleted || undefined,
      parentFullName,
      parentRelationship: parentRelationship as 'Father' | 'Mother' | 'Legal Guardian',
      parentEmail,
      parentPhone,
      residentialAddress,
      medicalNotes: medicalNotes || undefined,
      guardianConsent,
    };

    try {
      const referenceCode = generateReferenceCode();
      const created = await createAdmissionApplication(payload, referenceCode);
      return res.status(201).json({
        message: 'Admission application submitted successfully.',
        referenceCode: created.referenceCode,
        submittedAt: created.createdAt,
      });
    } catch (error) {
      console.error('Failed to process admission application:', error);
      return res.status(500).json({
        error: 'We could not complete your submission right now. Please try again shortly.',
      });
    }
  });

  app.post('/api/enquiries', async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const fieldErrors: Record<string, string> = {};

    const fullName = cleanString(body.fullName, 120);
    const email = cleanString(body.email, 120).toLowerCase();
    const phone = cleanString(body.phone, 30);
    const enquiryType = cleanString(body.enquiryType, 40);
    const subject = cleanString(body.subject, 160);
    const message = cleanString(body.message, 2000);

    if (fullName.length < 2) fieldErrors.fullName = 'Your full name is required.';
    if (!EMAIL_REGEX.test(email)) fieldErrors.email = 'Enter a valid email address.';
    if (!PHONE_REGEX.test(phone)) fieldErrors.phone = 'Enter a valid phone number.';
    if (!ALLOWED_ENQUIRY_TYPES.includes(enquiryType as (typeof ALLOWED_ENQUIRY_TYPES)[number])) {
      fieldErrors.enquiryType = 'Select an enquiry category.';
    }
    if (subject.length < 3) fieldErrors.subject = 'Please provide a brief subject.';
    if (message.length < 10) fieldErrors.message = 'Please enter a message of at least 10 characters.';

    if (Object.keys(fieldErrors).length > 0) {
      return res.status(400).json({
        error: 'Please review the highlighted fields and try again.',
        fieldErrors,
      });
    }

    const payload: ContactEnquiryPayload = {
      fullName,
      email,
      phone,
      enquiryType: enquiryType as ContactEnquiryPayload['enquiryType'],
      subject,
      message,
    };

    try {
      const created = await createContactEnquiry(payload);
      return res.status(201).json({
        message: 'Your enquiry has been received by our admissions & front office team.',
        enquiryId: created.id,
        submittedAt: created.createdAt,
      });
    } catch (error) {
      console.error('Failed to process contact enquiry:', error);
      return res.status(500).json({
        error: 'We could not send your enquiry right now. Please try again shortly.',
      });
    }
  });

  // Principal-Only Management Foundation Routes (Phase 2 Dashboard API)
  app.get('/api/admin/summary', requireAuth, requirePrincipal, async (_req: AuthRequest, res: Response) => {
    try {
      const summary = await getAdminFoundationSummary();
      return res.json(summary);
    } catch (error) {
      console.error('Failed to retrieve admin summary:', error);
      return res.status(500).json({ error: 'Unable to retrieve summary.' });
    }
  });

  app.post('/api/admin/gallery', requireAuth, requirePrincipal, async (req: AuthRequest, res: Response) => {
    const title = cleanString(req.body?.title, 150);
    const caption = cleanString(req.body?.caption, 400);
    const category = cleanString(req.body?.category, 60) as Exclude<GalleryCategory, 'All'>;
    const mimeType = cleanString(req.body?.mimeType, 40) || 'image/jpeg';
    const imageData = typeof req.body?.imageData === 'string' ? req.body.imageData.trim() : '';
    const displayOrder = Number.isInteger(req.body?.displayOrder) ? req.body.displayOrder : 0;

    if (title.length < 2 || caption.length < 5 || !ALLOWED_GALLERY_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Valid title, caption, and category are required.' });
    }
    if (!imageData || !ALLOWED_IMAGE_MIME_TYPES.includes(mimeType)) {
      return res.status(400).json({ error: 'Valid JPEG, PNG, or WebP image data is required.' });
    }

    try {
      const created = await createGalleryItemByPrincipal({
        title,
        caption,
        category,
        imageData,
        mimeType,
        displayOrder,
        updatedByUid: req.user!.uid,
      });
      return res.status(201).json(created);
    } catch (error) {
      console.error('Failed to create gallery item:', error);
      return res.status(500).json({ error: 'Unable to create gallery image.' });
    }
  });

  app.put('/api/admin/gallery/:id', requireAuth, requirePrincipal, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid gallery item ID.' });
    }

    const title = req.body?.title !== undefined ? cleanString(req.body.title, 150) : undefined;
    const caption = req.body?.caption !== undefined ? cleanString(req.body.caption, 400) : undefined;
    const category =
      req.body?.category !== undefined
        ? (cleanString(req.body.category, 60) as Exclude<GalleryCategory, 'All'>)
        : undefined;
    if (category !== undefined && !ALLOWED_GALLERY_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Invalid gallery category.' });
    }
    const imageData = typeof req.body?.imageData === 'string' ? req.body.imageData.trim() : undefined;
    const mimeType = req.body?.mimeType !== undefined ? cleanString(req.body.mimeType, 40) : undefined;
    if (mimeType !== undefined && !ALLOWED_IMAGE_MIME_TYPES.includes(mimeType)) {
      return res.status(400).json({ error: 'Unsupported image format.' });
    }

    try {
      const updated = await updateGalleryItemByPrincipal(id, {
        title,
        caption,
        category,
        imageData,
        mimeType,
        displayOrder: Number.isInteger(req.body?.displayOrder) ? req.body.displayOrder : undefined,
        isPublished: typeof req.body?.isPublished === 'boolean' ? req.body.isPublished : undefined,
        updatedByUid: req.user!.uid,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Gallery item not found.' });
      }
      return res.json(updated);
    } catch (error) {
      console.error('Failed to update gallery item:', error);
      return res.status(500).json({ error: 'Unable to update gallery item.' });
    }
  });

  app.delete('/api/admin/gallery/:id', requireAuth, requirePrincipal, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid gallery item ID.' });
    }

    try {
      const deleted = await deleteGalleryItemByPrincipal(id);
      if (!deleted) {
        return res.status(404).json({ error: 'Gallery item not found.' });
      }
      return res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete gallery item:', error);
      return res.status(500).json({ error: 'Unable to delete gallery item.' });
    }
  });

  app.post('/api/admin/announcements', requireAuth, requirePrincipal, async (req: AuthRequest, res: Response) => {
    const title = cleanString(req.body?.title, 180);
    const summary = cleanString(req.body?.summary, 400);
    const bodyText = cleanString(req.body?.body, 3000);
    const category = cleanString(req.body?.category, 60) || 'General';
    const publishedAt = cleanString(req.body?.publishedAt, 20) || new Date().toISOString().slice(0, 10);
    const isBanner = Boolean(req.body?.isBanner);

    if (title.length < 3 || summary.length < 5 || bodyText.length < 10) {
      return res.status(400).json({ error: 'Announcement title, summary, and body are required.' });
    }

    try {
      const created = await createAnnouncementByPrincipal({
        title,
        summary,
        body: bodyText,
        category,
        isBanner,
        publishedAt,
        authorId: req.dbUser!.id,
        updatedByUid: req.user!.uid,
      });
      return res.status(201).json(created);
    } catch (error) {
      console.error('Failed to create announcement:', error);
      return res.status(500).json({ error: 'Unable to publish announcement.' });
    }
  });

  app.put('/api/admin/announcements/:id', requireAuth, requirePrincipal, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid announcement ID.' });
    }

    try {
      const updated = await updateAnnouncementByPrincipal(id, {
        title: req.body?.title !== undefined ? cleanString(req.body.title, 180) : undefined,
        summary: req.body?.summary !== undefined ? cleanString(req.body.summary, 400) : undefined,
        body: req.body?.body !== undefined ? cleanString(req.body.body, 3000) : undefined,
        category: req.body?.category !== undefined ? cleanString(req.body.category, 60) : undefined,
        isBanner: typeof req.body?.isBanner === 'boolean' ? req.body.isBanner : undefined,
        isPublished: typeof req.body?.isPublished === 'boolean' ? req.body.isPublished : undefined,
        publishedAt: req.body?.publishedAt !== undefined ? cleanString(req.body.publishedAt, 20) : undefined,
        updatedByUid: req.user!.uid,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Announcement not found.' });
      }
      return res.json(updated);
    } catch (error) {
      console.error('Failed to update announcement:', error);
      return res.status(500).json({ error: 'Unable to update announcement.' });
    }
  });

  app.delete('/api/admin/announcements/:id', requireAuth, requirePrincipal, async (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid announcement ID.' });
    }

    try {
      const deleted = await deleteAnnouncementByPrincipal(id);
      if (!deleted) {
        return res.status(404).json({ error: 'Announcement not found.' });
      }
      return res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete announcement:', error);
      return res.status(500).json({ error: 'Unable to delete announcement.' });
    }
  });

  app.put('/api/admin/school-info', requireAuth, requirePrincipal, async (req: AuthRequest, res: Response) => {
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
      return res.status(400).json({ error: 'No valid school information fields provided.' });
    }

    try {
      const updated = await updateSchoolInfoByPrincipal(updates);
      return res.json(updated);
    } catch (error) {
      console.error('Failed to update school info:', error);
      return res.status(500).json({ error: 'Unable to update school information.' });
    }
  });

  app.use('/api', createPortalRouter());

  const distDir = path.resolve(__dirname, 'dist');
  const hasDistBuild = fs.existsSync(path.join(distDir, 'index.html'));
  const isExplicitDev =
    process.env.NODE_ENV === 'development' || process.env.npm_lifecycle_event === 'dev';
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    process.env.npm_lifecycle_event === 'start' ||
    (!isExplicitDev && hasDistBuild);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const isHmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        ...(isHmrDisabled ? { hmr: false } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    if (!hasDistBuild) {
      try {
        const { build } = await import('vite');
        await build();
      } catch (buildError) {
        console.error('Failed to build production assets on startup:', buildError);
      }
    }
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('sw-push.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.all('/api/*', (_req: Request, res: Response) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`D'Light College server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
