# D'Light College — Production & Deployment Guide

This guide covers configuring, migrating, securing, building, and running the **D'Light College** public website and School Management System (`React + TypeScript + Vite + Express + Drizzle ORM + PostgreSQL`).

---

## 1. Environment Variables

Create your `.env` (or configure secrets in your hosting platform) using `.env.example`:

- `SQL_HOST` — PostgreSQL host IP / Unix socket path (Cloud SQL region: `europe-west2`).
- `SQL_DB_NAME` — PostgreSQL database name.
- `SQL_USER` / `SQL_PASSWORD` — Least-privilege application role credentials used at runtime by `src/db/index.ts`.
- `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD` — Administrative role credentials used for schema push (`drizzle-kit`) and Row-Level Security setup (`src/db/setup-rls.ts`).
- `SESSION_SECRET` — Long random secret (32+ characters) used to sign authenticated portal tokens (`src/lib/portal-auth.ts`).
- `PRINCIPAL_INITIAL_PASSWORD` — Secure initial password used only when provisioning the Principal account (`PR-PRINCIPAL`) for the first time.

Never commit `.env`, database credentials, or private keys to source control.

---

## 2. Database Schema & Row-Level Security (RLS)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Push the Drizzle schema (`src/db/schema.ts`) via `drizzle-kit`:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
3. **CRITICAL — Apply PostgreSQL Row-Level Security Policies**:
   Running `drizzle-kit push` resets table policies unless the SQL RLS script is applied afterwards. Always execute:
   ```bash
   npx tsx src/db/setup-rls.ts
   ```
   This enables `ENABLE ROW LEVEL SECURITY` and installs `USING` / `WITH CHECK` policies across all 21 portal, academic, and financial tables (`students`, `teachers`, `student_results`, `student_attendance`, `teacher_attendance`, `school_fees`, `payment_transactions`, `fee_categories`, `class_fee_structures`, etc.) scoped by `app.current_user_id` and `app.current_role`.

---

## 3. PostgreSQL Media & Document Storage

All Principal-managed media and school files are persisted directly in PostgreSQL (`bytea` / base64 payloads validated server-side for MIME type, PDF `%PDF-` signature, and file size limits) so no external bucket or ephemeral disk storage is required:

- **School Logo**: Stored in `school_info` (`GET /api/school/logo`).
- **Public Page Images**: Stored in `page_images` (`GET /api/page-images/:slotKey`).
- **Gallery Photographs**: Stored in `gallery_items` (`GET /api/gallery/:id/image`), supporting multi-image batch upload and publish/unpublish visibility toggles.
- **Announcement Banners & Images**: Stored in `announcements` (`GET /api/announcements/:id/image`) with `startDate`, `expiresAt`, and `priority`.
- **School Documents (PDF)**: Stored in `school_documents` and served exclusively via authenticated RBAC checks (`GET /api/portal/documents/:id/download`), enforcing:
  - `Student handbook` → Students only
  - `Staff documents` → Teachers only
  - `School calendar`, `Examination timetable`, `Rules and regulations`, `Newsletters` → Students & Teachers

---

## 4. Roles & Initial Access

The system strictly enforces three application roles (`principal`, `teacher`, `student`) with zero public student or teacher registration:

1. **Principal**: Logs in at `/login` with Principal ID `PR-PRINCIPAL` (or configured Principal email) and `PRINCIPAL_INITIAL_PASSWORD` (rotate immediately after first sign-in if temporary).
2. **Teachers (`WT-XXXXXX`) & Students (`DS-XXXXXX`)**: Created exclusively by the Principal inside the Principal Dashboard, receiving a random unique Portal ID and 6-digit temporary password with mandatory first-login password rotation.

---

## 5. Build, Verification & Production Start

- **Typecheck**:
  ```bash
  npm run lint
  ```
- **Production Frontend Build** (`dist/`):
  ```bash
  npm run build
  ```
- **Start Full-Stack Server** (port `3000` by default):
  ```bash
  NODE_ENV=production npm start
  ```
  `server.ts` serves both the `/api/*` Express backend routes and the built Vite SPA (`dist/index.html`) with fallback routing.
  If deploying to Vercel or Cloud Run alongside PostgreSQL, configure `NODE_ENV=production`, all `SQL_*` + `SESSION_SECRET` environment variables, and ensure Cloud SQL private/authorized networking is enabled.
