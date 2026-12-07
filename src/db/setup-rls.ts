import dotenv from 'dotenv';
import { Pool } from 'pg';

dotenv.config();

async function applyRlsPolicies() {
  const databaseUrl = process.env.DATABASE_URL;
  const useSsl =
    process.env.SQL_SSL === 'true' ||
    (typeof databaseUrl === 'string' && databaseUrl.includes('sslmode=require'));

  let pool: Pool;
  if (databaseUrl) {
    pool = new Pool({
      connectionString: databaseUrl,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      max: 2,
    });
  } else {
    const host = process.env.SQL_HOST;
    const database = process.env.SQL_DB_NAME;
    const user = process.env.SQL_ADMIN_USER || process.env.SQL_USER;
    const password = process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD;

    if (!host || !database || !user || !password) {
      throw new Error(
        'DATABASE_URL or SQL_HOST, SQL_DB_NAME, SQL_ADMIN_USER, and SQL_ADMIN_PASSWORD are required.'
      );
    }

    pool = new Pool({
      host,
      port: process.env.SQL_PORT ? Number(process.env.SQL_PORT) : undefined,
      database,
      user,
      password,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      max: 2,
    });
  }

  const statements = [
    `CREATE OR REPLACE FUNCTION public.app_user_id()
     RETURNS integer
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
     AS $$ SELECT NULLIF(current_setting('app.current_user_id', true), '')::integer; $$;`,

    `CREATE OR REPLACE FUNCTION public.app_role()
     RETURNS text
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
     AS $$ SELECT COALESCE(current_setting('app.current_role', true), ''); $$;`,

    `CREATE OR REPLACE FUNCTION public.app_teacher_id()
     RETURNS integer
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
     AS $$ SELECT id FROM public.teachers WHERE user_id = public.app_user_id() LIMIT 1; $$;`,

    `CREATE OR REPLACE FUNCTION public.app_student_id()
     RETURNS integer
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
     AS $$ SELECT id FROM public.students WHERE user_id = public.app_user_id() LIMIT 1; $$;`,

    `CREATE OR REPLACE FUNCTION public.app_student_class_id()
     RETURNS integer
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
     AS $$ SELECT class_id FROM public.students WHERE user_id = public.app_user_id() LIMIT 1; $$;`,

    // 1. Audit Logs (Director has school-wide SELECT oversight; no UPDATE/DELETE; Director INSERT only for own auth/password events)
    `ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS audit_principal_all ON public.audit_logs;`,
    `DROP POLICY IF EXISTS audit_director_select ON public.audit_logs;`,
    `DROP POLICY IF EXISTS audit_actor_insert ON public.audit_logs;`,
    `DROP POLICY IF EXISTS audit_teacher_select ON public.audit_logs;`,
    `CREATE POLICY audit_principal_all ON public.audit_logs FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY audit_director_select ON public.audit_logs FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY audit_actor_insert ON public.audit_logs FOR INSERT WITH CHECK ((actor_user_id = public.app_user_id() AND (public.app_role() <> 'director' OR action IN ('PASSWORD_CHANGED', 'PORTAL_LOGIN', 'PORTAL_LOGOUT'))) OR (public.app_role() = 'system_auth' AND actor_user_id IS NULL AND action = 'PORTAL_LOGIN_FAILED'));`,
    `CREATE POLICY audit_teacher_select ON public.audit_logs FOR SELECT USING (public.app_role() = 'teacher' AND target_type = 'assessment_result' AND EXISTS (SELECT 1 FROM public.teacher_assignments ta WHERE ta.teacher_id = public.app_teacher_id() AND ta.is_active = true AND (target_id = ta.class_id::text || ':' || ta.subject_id::text OR target_id LIKE ta.class_id::text || ':' || ta.subject_id::text || ':%')));`,

    // 2. Teachers
    `ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS teachers_principal_all ON public.teachers;`,
    `DROP POLICY IF EXISTS teachers_director_select ON public.teachers;`,
    `DROP POLICY IF EXISTS teachers_staff_student_select ON public.teachers;`,
    `CREATE POLICY teachers_principal_all ON public.teachers FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY teachers_director_select ON public.teachers FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY teachers_staff_student_select ON public.teachers FOR SELECT USING (public.app_role() IN ('teacher', 'student'));`,

    // 3. Students
    `ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS students_principal_all ON public.students;`,
    `DROP POLICY IF EXISTS students_director_select ON public.students;`,
    `DROP POLICY IF EXISTS students_teacher_select ON public.students;`,
    `DROP POLICY IF EXISTS students_student_select ON public.students;`,
    `CREATE POLICY students_principal_all ON public.students FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY students_director_select ON public.students FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY students_teacher_select ON public.students FOR SELECT USING (public.app_role() = 'teacher' AND EXISTS (SELECT 1 FROM public.teacher_assignments ta WHERE ta.teacher_id = public.app_teacher_id() AND ta.class_id = class_id AND ta.is_active = true));`,
    `CREATE POLICY students_student_select ON public.students FOR SELECT USING (public.app_role() = 'student' AND (user_id = public.app_user_id() OR class_id = public.app_student_class_id()));`,

    // 4. Teacher Assignments
    `ALTER TABLE public.teacher_assignments ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS ta_principal_all ON public.teacher_assignments;`,
    `DROP POLICY IF EXISTS ta_director_select ON public.teacher_assignments;`,
    `DROP POLICY IF EXISTS ta_teacher_select ON public.teacher_assignments;`,
    `DROP POLICY IF EXISTS ta_student_select ON public.teacher_assignments;`,
    `CREATE POLICY ta_principal_all ON public.teacher_assignments FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY ta_director_select ON public.teacher_assignments FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY ta_teacher_select ON public.teacher_assignments FOR SELECT USING (public.app_role() = 'teacher' AND teacher_id = public.app_teacher_id());`,
    `CREATE POLICY ta_student_select ON public.teacher_assignments FOR SELECT USING (public.app_role() = 'student' AND class_id = public.app_student_class_id() AND is_active = true);`,

    // 5. Student Attendance
    `ALTER TABLE public.student_attendance ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS sa_principal_all ON public.student_attendance;`,
    `DROP POLICY IF EXISTS sa_director_select ON public.student_attendance;`,
    `DROP POLICY IF EXISTS sa_teacher_rw ON public.student_attendance;`,
    `DROP POLICY IF EXISTS sa_student_select ON public.student_attendance;`,
    `CREATE POLICY sa_principal_all ON public.student_attendance FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY sa_director_select ON public.student_attendance FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY sa_teacher_rw ON public.student_attendance FOR ALL USING (public.app_role() = 'teacher' AND EXISTS (SELECT 1 FROM public.teacher_assignments ta WHERE ta.teacher_id = public.app_teacher_id() AND ta.class_id = class_id AND ta.is_active = true)) WITH CHECK (public.app_role() = 'teacher' AND EXISTS (SELECT 1 FROM public.teacher_assignments ta WHERE ta.teacher_id = public.app_teacher_id() AND ta.class_id = class_id AND ta.is_active = true));`,
    `CREATE POLICY sa_student_select ON public.student_attendance FOR SELECT USING (public.app_role() = 'student' AND student_id = public.app_student_id());`,

    // 6. Teacher Attendance & Attempts & Geofence
    `ALTER TABLE public.geofence_settings ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS geo_principal_all ON public.geofence_settings;`,
    `DROP POLICY IF EXISTS geo_director_select ON public.geofence_settings;`,
    `DROP POLICY IF EXISTS geo_teacher_select ON public.geofence_settings;`,
    `CREATE POLICY geo_principal_all ON public.geofence_settings FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY geo_director_select ON public.geofence_settings FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY geo_teacher_select ON public.geofence_settings FOR SELECT USING (public.app_role() = 'teacher');`,

    `ALTER TABLE public.teacher_attendance ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS t_att_principal_all ON public.teacher_attendance;`,
    `DROP POLICY IF EXISTS t_att_director_select ON public.teacher_attendance;`,
    `DROP POLICY IF EXISTS t_att_teacher_rw ON public.teacher_attendance;`,
    `CREATE POLICY t_att_principal_all ON public.teacher_attendance FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY t_att_director_select ON public.teacher_attendance FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY t_att_teacher_rw ON public.teacher_attendance FOR ALL USING (public.app_role() = 'teacher' AND teacher_id = public.app_teacher_id()) WITH CHECK (public.app_role() = 'teacher' AND teacher_id = public.app_teacher_id());`,

    `ALTER TABLE public.teacher_attendance_attempts ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS taa_principal_all ON public.teacher_attendance_attempts;`,
    `DROP POLICY IF EXISTS taa_director_select ON public.teacher_attendance_attempts;`,
    `DROP POLICY IF EXISTS taa_teacher_rw ON public.teacher_attendance_attempts;`,
    `CREATE POLICY taa_principal_all ON public.teacher_attendance_attempts FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY taa_director_select ON public.teacher_attendance_attempts FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY taa_teacher_rw ON public.teacher_attendance_attempts FOR ALL USING (public.app_role() = 'teacher' AND teacher_id = public.app_teacher_id()) WITH CHECK (public.app_role() = 'teacher' AND teacher_id = public.app_teacher_id());`,

    // 7. Assignments & Submissions
    `ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS assign_principal_all ON public.assignments;`,
    `DROP POLICY IF EXISTS assign_director_select ON public.assignments;`,
    `DROP POLICY IF EXISTS assign_teacher_select ON public.assignments;`,
    `DROP POLICY IF EXISTS assign_teacher_write ON public.assignments;`,
    `DROP POLICY IF EXISTS assign_teacher_update ON public.assignments;`,
    `DROP POLICY IF EXISTS assign_teacher_delete ON public.assignments;`,
    `DROP POLICY IF EXISTS assign_teacher_rw ON public.assignments;`,
    `DROP POLICY IF EXISTS assign_student_select ON public.assignments;`,
    `CREATE POLICY assign_principal_all ON public.assignments FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY assign_director_select ON public.assignments FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY assign_teacher_rw ON public.assignments FOR ALL USING (public.app_role() = 'teacher' AND EXISTS (SELECT 1 FROM public.teacher_assignments ta WHERE ta.teacher_id = public.app_teacher_id() AND ta.class_id = class_id AND ta.subject_id = subject_id AND ta.is_active = true)) WITH CHECK (public.app_role() = 'teacher' AND EXISTS (SELECT 1 FROM public.teacher_assignments ta WHERE ta.teacher_id = public.app_teacher_id() AND ta.class_id = class_id AND ta.subject_id = subject_id AND ta.is_active = true));`,
    `CREATE POLICY assign_student_select ON public.assignments FOR SELECT USING (public.app_role() = 'student' AND class_id = public.app_student_class_id());`,

    `ALTER TABLE public.assignment_submissions ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS sub_principal_all ON public.assignment_submissions;`,
    `DROP POLICY IF EXISTS sub_director_select ON public.assignment_submissions;`,
    `DROP POLICY IF EXISTS sub_teacher_rw ON public.assignment_submissions;`,
    `DROP POLICY IF EXISTS sub_student_rw ON public.assignment_submissions;`,
    `CREATE POLICY sub_principal_all ON public.assignment_submissions FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY sub_director_select ON public.assignment_submissions FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY sub_teacher_rw ON public.assignment_submissions FOR ALL USING (public.app_role() = 'teacher' AND EXISTS (SELECT 1 FROM public.assignments a JOIN public.teacher_assignments ta ON ta.class_id = a.class_id AND ta.subject_id = a.subject_id WHERE a.id = assignment_id AND ta.teacher_id = public.app_teacher_id() AND ta.is_active = true)) WITH CHECK (public.app_role() = 'teacher' AND EXISTS (SELECT 1 FROM public.assignments a JOIN public.teacher_assignments ta ON ta.class_id = a.class_id AND ta.subject_id = a.subject_id WHERE a.id = assignment_id AND ta.teacher_id = public.app_teacher_id() AND ta.is_active = true));`,
    `CREATE POLICY sub_student_rw ON public.assignment_submissions FOR ALL USING (public.app_role() = 'student' AND student_id = public.app_student_id()) WITH CHECK (public.app_role() = 'student' AND student_id = public.app_student_id());`,

    // 8. Grading Scales, Assessment Components, Promotions, Assessment Results
    `ALTER TABLE public.grading_scales ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS gs_principal_all ON public.grading_scales;`,
    `DROP POLICY IF EXISTS gs_director_select ON public.grading_scales;`,
    `DROP POLICY IF EXISTS gs_staff_student_select ON public.grading_scales;`,
    `CREATE POLICY gs_principal_all ON public.grading_scales FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY gs_director_select ON public.grading_scales FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY gs_staff_student_select ON public.grading_scales FOR SELECT USING (public.app_role() IN ('teacher', 'student'));`,

    `ALTER TABLE public.assessment_components ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS ac_principal_all ON public.assessment_components;`,
    `DROP POLICY IF EXISTS ac_director_select ON public.assessment_components;`,
    `DROP POLICY IF EXISTS ac_staff_student_select ON public.assessment_components;`,
    `CREATE POLICY ac_principal_all ON public.assessment_components FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY ac_director_select ON public.assessment_components FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY ac_staff_student_select ON public.assessment_components FOR SELECT USING (public.app_role() IN ('teacher', 'student'));`,

    `ALTER TABLE public.promotion_runs ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS promo_runs_principal_all ON public.promotion_runs;`,
    `DROP POLICY IF EXISTS promo_runs_director_select ON public.promotion_runs;`,
    `CREATE POLICY promo_runs_principal_all ON public.promotion_runs FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY promo_runs_director_select ON public.promotion_runs FOR SELECT USING (public.app_role() = 'director');`,

    `ALTER TABLE public.student_promotions ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS sp_principal_all ON public.student_promotions;`,
    `DROP POLICY IF EXISTS sp_director_select ON public.student_promotions;`,
    `DROP POLICY IF EXISTS sp_student_select ON public.student_promotions;`,
    `CREATE POLICY sp_principal_all ON public.student_promotions FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY sp_director_select ON public.student_promotions FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY sp_student_select ON public.student_promotions FOR SELECT USING (public.app_role() = 'student' AND student_id = public.app_student_id());`,

    `ALTER TABLE public.assessment_results ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS res_principal_all ON public.assessment_results;`,
    `DROP POLICY IF EXISTS res_director_select ON public.assessment_results;`,
    `DROP POLICY IF EXISTS res_teacher_rw ON public.assessment_results;`,
    `DROP POLICY IF EXISTS res_student_select ON public.assessment_results;`,
    `CREATE POLICY res_principal_all ON public.assessment_results FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY res_director_select ON public.assessment_results FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY res_teacher_rw ON public.assessment_results FOR ALL USING (public.app_role() = 'teacher' AND EXISTS (SELECT 1 FROM public.teacher_assignments ta WHERE ta.teacher_id = public.app_teacher_id() AND ta.class_id = class_id AND ta.subject_id = subject_id AND ta.is_active = true)) WITH CHECK (public.app_role() = 'teacher' AND EXISTS (SELECT 1 FROM public.teacher_assignments ta WHERE ta.teacher_id = public.app_teacher_id() AND ta.class_id = class_id AND ta.subject_id = subject_id AND ta.is_active = true));`,
    `CREATE POLICY res_student_select ON public.assessment_results FOR SELECT USING (public.app_role() = 'student' AND student_id = public.app_student_id() AND is_approved = true AND status IN ('published', 'approved'));`,

    // 9. Notifications & Reads (Director can read all notifications & read-statuses, strictly no writes)
    `ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS notif_principal_all ON public.notifications;`,
    `DROP POLICY IF EXISTS notif_director_select ON public.notifications;`,
    `DROP POLICY IF EXISTS notif_teacher_select ON public.notifications;`,
    `DROP POLICY IF EXISTS notif_teacher_insert ON public.notifications;`,
    `DROP POLICY IF EXISTS notif_teacher_update ON public.notifications;`,
    `DROP POLICY IF EXISTS notif_student_select ON public.notifications;`,
    `DROP POLICY IF EXISTS notif_student_update ON public.notifications;`,
    `CREATE POLICY notif_principal_all ON public.notifications FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY notif_director_select ON public.notifications FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY notif_teacher_select ON public.notifications FOR SELECT USING (public.app_role() = 'teacher' AND (recipient_user_id = public.app_user_id() OR (recipient_user_id IS NULL AND recipient_role IN ('all', 'teachers'))));`,
    `CREATE POLICY notif_teacher_insert ON public.notifications FOR INSERT WITH CHECK (public.app_role() = 'teacher' AND recipient_role = 'students');`,
    `CREATE POLICY notif_teacher_update ON public.notifications FOR UPDATE USING (public.app_role() = 'teacher' AND recipient_user_id = public.app_user_id());`,
    `CREATE POLICY notif_student_select ON public.notifications FOR SELECT USING (public.app_role() = 'student' AND (recipient_user_id = public.app_user_id() OR (recipient_user_id IS NULL AND recipient_role IN ('all', 'students'))));`,
    `CREATE POLICY notif_student_update ON public.notifications FOR UPDATE USING (public.app_role() = 'student' AND recipient_user_id = public.app_user_id());`,

    `ALTER TABLE public.notification_reads ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS nr_principal_all ON public.notification_reads;`,
    `DROP POLICY IF EXISTS nr_director_select ON public.notification_reads;`,
    `DROP POLICY IF EXISTS nr_self_rw ON public.notification_reads;`,
    `CREATE POLICY nr_principal_all ON public.notification_reads FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY nr_director_select ON public.notification_reads FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY nr_self_rw ON public.notification_reads FOR ALL USING (public.app_role() <> 'director' AND user_id = public.app_user_id()) WITH CHECK (public.app_role() <> 'director' AND user_id = public.app_user_id());`,

    // 10. Phase 4 Financial Tables (Principal manages; Director has full SELECT oversight; Students read only their own bills & payment history)
    `ALTER TABLE public.fee_categories ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS fee_cat_principal_all ON public.fee_categories;`,
    `DROP POLICY IF EXISTS fee_cat_director_select ON public.fee_categories;`,
    `CREATE POLICY fee_cat_principal_all ON public.fee_categories FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY fee_cat_director_select ON public.fee_categories FOR SELECT USING (public.app_role() = 'director');`,

    `ALTER TABLE public.class_fee_structures ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS cfs_principal_all ON public.class_fee_structures;`,
    `DROP POLICY IF EXISTS cfs_director_select ON public.class_fee_structures;`,
    `CREATE POLICY cfs_principal_all ON public.class_fee_structures FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY cfs_director_select ON public.class_fee_structures FOR SELECT USING (public.app_role() = 'director');`,

    `ALTER TABLE public.school_fees ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS fees_principal_all ON public.school_fees;`,
    `DROP POLICY IF EXISTS fees_director_select ON public.school_fees;`,
    `DROP POLICY IF EXISTS fees_student_select ON public.school_fees;`,
    `CREATE POLICY fees_principal_all ON public.school_fees FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY fees_director_select ON public.school_fees FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY fees_student_select ON public.school_fees FOR SELECT USING (public.app_role() = 'student' AND student_id = public.app_student_id());`,

    `ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS pt_principal_all ON public.payment_transactions;`,
    `DROP POLICY IF EXISTS pt_director_select ON public.payment_transactions;`,
    `DROP POLICY IF EXISTS pt_student_select ON public.payment_transactions;`,
    `CREATE POLICY pt_principal_all ON public.payment_transactions FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY pt_director_select ON public.payment_transactions FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY pt_student_select ON public.payment_transactions FOR SELECT USING (public.app_role() = 'student' AND student_id = public.app_student_id());`,

    // 11. Browser Push Subscriptions (Strictly owner-managed for non-director; Director/Principal read-only inspection)
    `ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS push_sub_self_rw ON public.push_subscriptions;`,
    `DROP POLICY IF EXISTS push_sub_principal_select ON public.push_subscriptions;`,
    `DROP POLICY IF EXISTS push_sub_director_select ON public.push_subscriptions;`,
    `CREATE POLICY push_sub_self_rw ON public.push_subscriptions FOR ALL USING (public.app_role() <> 'director' AND user_id = public.app_user_id()) WITH CHECK (public.app_role() <> 'director' AND user_id = public.app_user_id());`,
    `CREATE POLICY push_sub_principal_select ON public.push_subscriptions FOR SELECT USING (public.app_role() = 'principal');`,
    `CREATE POLICY push_sub_director_select ON public.push_subscriptions FOR SELECT USING (public.app_role() = 'director');`,

    // 12. Internal One-Time Setup Flags (Strictly Principal/Seed write; Director SELECT)
    `ALTER TABLE public.app_seed_flags ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS asf_principal_all ON public.app_seed_flags;`,
    `DROP POLICY IF EXISTS asf_director_select ON public.app_seed_flags;`,
    `CREATE POLICY asf_principal_all ON public.app_seed_flags FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY asf_director_select ON public.app_seed_flags FOR SELECT USING (public.app_role() = 'director');`,

    // 13. Flexible Spreadsheet Timetables (Director reads ALL drafts, published, archived; strictly no write)
    `ALTER TABLE public.timetable_sheets ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS tts_principal_all ON public.timetable_sheets;`,
    `DROP POLICY IF EXISTS tts_director_select ON public.timetable_sheets;`,
    `DROP POLICY IF EXISTS tts_teacher_select ON public.timetable_sheets;`,
    `DROP POLICY IF EXISTS tts_student_select ON public.timetable_sheets;`,
    `CREATE POLICY tts_principal_all ON public.timetable_sheets FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY tts_director_select ON public.timetable_sheets FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY tts_teacher_select ON public.timetable_sheets FOR SELECT USING (public.app_role() = 'teacher' AND status = 'published');`,
    `CREATE POLICY tts_student_select ON public.timetable_sheets FOR SELECT USING (public.app_role() = 'student' AND status = 'published' AND class_id = public.app_student_class_id());`,

    `ALTER TABLE public.timetable_sheet_cells ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS ttsc_principal_all ON public.timetable_sheet_cells;`,
    `DROP POLICY IF EXISTS ttsc_director_select ON public.timetable_sheet_cells;`,
    `DROP POLICY IF EXISTS ttsc_teacher_select ON public.timetable_sheet_cells;`,
    `DROP POLICY IF EXISTS ttsc_student_select ON public.timetable_sheet_cells;`,
    `CREATE POLICY ttsc_principal_all ON public.timetable_sheet_cells FOR ALL USING (public.app_role() = 'principal') WITH CHECK (public.app_role() = 'principal');`,
    `CREATE POLICY ttsc_director_select ON public.timetable_sheet_cells FOR SELECT USING (public.app_role() = 'director');`,
    `CREATE POLICY ttsc_teacher_select ON public.timetable_sheet_cells FOR SELECT USING (public.app_role() = 'teacher' AND EXISTS (SELECT 1 FROM public.timetable_sheets ts WHERE ts.id = sheet_id AND ts.status = 'published'));`,
    `CREATE POLICY ttsc_student_select ON public.timetable_sheet_cells FOR SELECT USING (public.app_role() = 'student' AND EXISTS (SELECT 1 FROM public.timetable_sheets ts WHERE ts.id = sheet_id AND ts.status = 'published' AND ts.class_id = public.app_student_class_id()));`,
  ];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const stmt of statements) {
      await client.query(stmt);
    }
    await client.query('COMMIT');
    console.log(`Applied ${statements.length} PostgreSQL RLS policy statements cleanly.`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

applyRlsPolicies().catch((err) => {
  console.error('Failed to apply RLS policies:', err);
  process.exit(1);
});
