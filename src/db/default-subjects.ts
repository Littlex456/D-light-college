import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DbTx } from './index.ts';
import {
  appSeedFlags,
  assessmentResults,
  assignments,
  classSubjects,
  schoolClasses,
  subjects,
  teacherAssignments,
  timetableEntries,
} from './schema.ts';

interface DefaultSubjectSeed {
  name: string;
  code: string;
  section: 'All' | 'Junior Secondary' | 'Senior Secondary';
}

const DEFAULT_SUBJECT_CATALOG: DefaultSubjectSeed[] = [
  { name: 'English Language', code: 'ENG101', section: 'All' },
  { name: 'Mathematics', code: 'MTH101', section: 'All' },
  { name: 'Civic Education', code: 'CVE101', section: 'All' },
  { name: 'Computer Studies', code: 'CMP101', section: 'All' },
  { name: 'Agricultural Science', code: 'AGR101', section: 'All' },
  { name: 'Business Studies', code: 'BUS101', section: 'All' },
  { name: 'Religious Studies (CRS/IRS)', code: 'REL101', section: 'All' },
  { name: 'Yoruba', code: 'YOR101', section: 'All' },
  { name: 'Basic Science', code: 'BSC101', section: 'Junior Secondary' },
  { name: 'Basic Technology', code: 'BTC101', section: 'Junior Secondary' },
  { name: 'Social Studies', code: 'SOS101', section: 'Junior Secondary' },
  { name: 'Physical and Health Education', code: 'PHE101', section: 'Junior Secondary' },
  { name: 'Cultural and Creative Arts', code: 'CCA101', section: 'Junior Secondary' },
  { name: 'French Language', code: 'FRE101', section: 'Junior Secondary' },
  { name: 'Biology', code: 'BIO201', section: 'Senior Secondary' },
  { name: 'Chemistry', code: 'CHM201', section: 'Senior Secondary' },
  { name: 'Physics', code: 'PHY201', section: 'Senior Secondary' },
  { name: 'Further Mathematics', code: 'FMH201', section: 'Senior Secondary' },
  { name: 'Economics', code: 'ECO201', section: 'Senior Secondary' },
  { name: 'Literature in English', code: 'LIT201', section: 'Senior Secondary' },
  { name: 'Government', code: 'GOV201', section: 'Senior Secondary' },
  { name: 'History', code: 'HIS201', section: 'Senior Secondary' },
  { name: 'Commerce', code: 'COM201', section: 'Senior Secondary' },
  { name: 'Financial Accounting', code: 'ACC201', section: 'Senior Secondary' },
];

const JSS_SUBJECT_NAMES = [
  'English Language',
  'Mathematics',
  'Basic Science',
  'Basic Technology',
  'Social Studies',
  'Civic Education',
  'Business Studies',
  'Computer Studies',
  'Agricultural Science',
  'Physical and Health Education',
  'Cultural and Creative Arts',
  'Religious Studies (CRS/IRS)',
  'French Language',
  'Yoruba',
];

const SS_SCIENCE_SUBJECT_NAMES = [
  'English Language',
  'Mathematics',
  'Biology',
  'Chemistry',
  'Physics',
  'Further Mathematics',
  'Agricultural Science',
  'Computer Studies',
  'Civic Education',
  'Economics',
];

const SS_ART_SUBJECT_NAMES = [
  'English Language',
  'Mathematics',
  'Literature in English',
  'Government',
  'History',
  'Religious Studies (CRS/IRS)',
  'Economics',
  'Civic Education',
  'Yoruba',
];

const SS_COMMERCIAL_SUBJECT_NAMES = [
  'English Language',
  'Mathematics',
  'Economics',
  'Commerce',
  'Financial Accounting',
  'Business Studies',
  'Government',
  'Civic Education',
  'Computer Studies',
];

const CLASS_DEFAULT_SUBJECTS: Record<string, string[]> = {
  'JSS 1': JSS_SUBJECT_NAMES,
  'JSS 2': JSS_SUBJECT_NAMES,
  'JSS 3': JSS_SUBJECT_NAMES,
  'SS1 Science': SS_SCIENCE_SUBJECT_NAMES,
  'SS2 Science': SS_SCIENCE_SUBJECT_NAMES,
  'SS3 Science': SS_SCIENCE_SUBJECT_NAMES,
  'SS1 Art': SS_ART_SUBJECT_NAMES,
  'SS2 Art': SS_ART_SUBJECT_NAMES,
  'SS3 Art': SS_ART_SUBJECT_NAMES,
  'SS1 Commercial': SS_COMMERCIAL_SUBJECT_NAMES,
  'SS2 Commercial': SS_COMMERCIAL_SUBJECT_NAMES,
  'SS3 Commercial': SS_COMMERCIAL_SUBJECT_NAMES,
};

const SUBJECT_SEED_FLAG_KEY = 'dlight_default_subjects_v2';

function normName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

async function mergeSubjectIntoTarget(tx: DbTx, sourceId: number, targetId: number) {
  if (sourceId === targetId) return;

  // Snapshot source subject name on historical results before remapping FK
  const [sourceSub] = await tx
    .select({ name: subjects.name })
    .from(subjects)
    .where(eq(subjects.id, sourceId))
    .limit(1);

  if (sourceSub) {
    await tx
      .update(assessmentResults)
      .set({ subjectNameSnapshot: sourceSub.name })
      .where(
        and(
          eq(assessmentResults.subjectId, sourceId),
          isNull(assessmentResults.subjectNameSnapshot)
        )
      );
  }

  // Reassign class_subjects cleanly without duplicates
  const srcMappings = await tx
    .select()
    .from(classSubjects)
    .where(eq(classSubjects.subjectId, sourceId));
  for (const m of srcMappings) {
    await tx
      .insert(classSubjects)
      .values({
        classId: m.classId,
        subjectId: targetId,
        isActive: m.isActive,
        availableFromSessionId: m.availableFromSessionId,
      })
      .onConflictDoNothing({ target: [classSubjects.classId, classSubjects.subjectId] });
  }
  await tx.delete(classSubjects).where(eq(classSubjects.subjectId, sourceId));

  // Reassign teacher_assignments, timetable_entries, assignments, assessment_results
  await tx
    .update(teacherAssignments)
    .set({ subjectId: targetId })
    .where(eq(teacherAssignments.subjectId, sourceId));
  await tx
    .update(timetableEntries)
    .set({ subjectId: targetId })
    .where(eq(timetableEntries.subjectId, sourceId));
  await tx
    .update(assignments)
    .set({ subjectId: targetId })
    .where(eq(assignments.subjectId, sourceId));

  // Only remap assessment_results that do not collide on (studentId, targetId, termId)
  const existingTargetResults = await tx
    .select({
      studentId: assessmentResults.studentId,
      termId: assessmentResults.termId,
    })
    .from(assessmentResults)
    .where(eq(assessmentResults.subjectId, targetId));
  const targetKeys = new Set(existingTargetResults.map((r) => `${r.studentId}:${r.termId}`));

  const srcResults = await tx
    .select({
      id: assessmentResults.id,
      studentId: assessmentResults.studentId,
      termId: assessmentResults.termId,
    })
    .from(assessmentResults)
    .where(eq(assessmentResults.subjectId, sourceId));

  let hasCollision = false;
  for (const r of srcResults) {
    if (targetKeys.has(`${r.studentId}:${r.termId}`)) {
      hasCollision = true;
    } else {
      await tx
        .update(assessmentResults)
        .set({ subjectId: targetId })
        .where(eq(assessmentResults.id, r.id));
    }
  }

  // Only remove the old subject row when zero academic records remain pointing to it
  if (!hasCollision) {
    await tx.delete(subjects).where(eq(subjects.id, sourceId));
  } else {
    await tx
      .update(subjects)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(subjects.id, sourceId));
  }
}

export async function runOneTimeDefaultSubjectSetup(tx: DbTx): Promise<void> {
  // Always backfill snapshot name on any published results missing a snapshot
  await tx.execute(sql`
    UPDATE assessment_results ar
    SET subject_name_snapshot = s.name
    FROM subjects s
    WHERE ar.subject_id = s.id
      AND ar.subject_name_snapshot IS NULL
      AND (ar.is_approved = true OR ar.status IN ('published', 'approved'))
  `);

  const alreadyRun = await tx
    .select({ id: appSeedFlags.id })
    .from(appSeedFlags)
    .where(eq(appSeedFlags.key, SUBJECT_SEED_FLAG_KEY))
    .limit(1);

  if (alreadyRun.length > 0) {
    return;
  }

  // 1. Consolidate legacy CRS/IRS or Nigerian Languages entries if present
  const existingSubjectsInitial = await tx.select().from(subjects);

  const ensureSingleSubject = async (seed: DefaultSubjectSeed): Promise<number> => {
    const current = await tx.select().from(subjects);
    const byName = current.find((s) => normName(s.name) === normName(seed.name));
    if (byName) return byName.id;

    const byCode = current.find((s) => s.code.toUpperCase() === seed.code.toUpperCase());
    if (byCode) return byCode.id;

    const [inserted] = await tx
      .insert(subjects)
      .values({
        name: seed.name,
        code: seed.code,
        section: seed.section,
        isActive: true,
      })
      .returning({ id: subjects.id });
    return inserted.id;
  };

  // Deduplicate exact-name duplicates (e.g. duplicate Chemistry CMS001 vs CHM201)
  const byNormName = new Map<string, typeof existingSubjectsInitial>();
  for (const s of existingSubjectsInitial) {
    const key = normName(s.name);
    const arr = byNormName.get(key) ?? [];
    arr.push(s);
    byNormName.set(key, arr);
  }
  for (const [, dupes] of byNormName.entries()) {
    if (dupes.length <= 1) continue;
    dupes.sort((a, b) => a.id - b.id);
    const primary = dupes[0];
    for (let i = 1; i < dupes.length; i += 1) {
      await mergeSubjectIntoTarget(tx, dupes[i].id, primary.id);
    }
  }

  // Reconcile separate CRS / IRS -> Religious Studies (CRS/IRS)
  const relSeed = DEFAULT_SUBJECT_CATALOG.find((s) => s.code === 'REL101')!;
  const afterDedupe = await tx.select().from(subjects);
  const legacyRelRows = afterDedupe.filter((s) => {
    const n = normName(s.name);
    return (
      n === 'christian religious studies' ||
      n === 'islamic religious studies' ||
      n === 'christian religious studies (crs)' ||
      n === 'islamic religious studies (irs)' ||
      n === 'crs' ||
      n === 'irs'
    );
  });
  if (legacyRelRows.length > 0) {
    const relTargetId = await ensureSingleSubject(relSeed);
    for (const oldRow of legacyRelRows) {
      await mergeSubjectIntoTarget(tx, oldRow.id, relTargetId);
    }
  }

  // Reconcile Nigerian Languages -> Yoruba
  const yorSeed = DEFAULT_SUBJECT_CATALOG.find((s) => s.code === 'YOR101')!;
  const afterRel = await tx.select().from(subjects);
  const legacyLangRows = afterRel.filter((s) => {
    const n = normName(s.name);
    return n === 'nigerian languages' || n === 'nigerian language';
  });
  if (legacyLangRows.length > 0) {
    const existingYor = afterRel.find((s) => normName(s.name) === 'yoruba');
    if (existingYor) {
      for (const oldRow of legacyLangRows) {
        await mergeSubjectIntoTarget(tx, oldRow.id, existingYor.id);
      }
    } else {
      // Rename the primary Nigerian Languages row directly to Yoruba after snapshotting results
      const [firstOld, ...restOld] = legacyLangRows;
      await tx
        .update(assessmentResults)
        .set({ subjectNameSnapshot: firstOld.name })
        .where(
          and(
            eq(assessmentResults.subjectId, firstOld.id),
            isNull(assessmentResults.subjectNameSnapshot)
          )
        );
      await tx
        .update(subjects)
        .set({ name: yorSeed.name, updatedAt: new Date() })
        .where(eq(subjects.id, firstOld.id));
      for (const extra of restOld) {
        await mergeSubjectIntoTarget(tx, extra.id, firstOld.id);
      }
    }
  }

  // 2. Ensure all 24 canonical D'Light College default subjects exist
  const subjectIdByName = new Map<string, number>();
  for (const seed of DEFAULT_SUBJECT_CATALOG) {
    const id = await ensureSingleSubject(seed);
    subjectIdByName.set(normName(seed.name), id);
  }

  // 3. Link each of the 12 official classes to its default curriculum subjects (duplicate-safe)
  const officialClasses = await tx.select().from(schoolClasses);
  const targetClassNames = Object.keys(CLASS_DEFAULT_SUBJECTS);
  const matchedClasses = officialClasses.filter((c) => targetClassNames.includes(c.name));

  for (const cls of matchedClasses) {
    const subjectNames = CLASS_DEFAULT_SUBJECTS[cls.name] ?? [];
    for (const subjName of subjectNames) {
      const subjectId = subjectIdByName.get(normName(subjName));
      if (!subjectId) continue;
      await tx
        .insert(classSubjects)
        .values({
          classId: cls.id,
          subjectId,
          isActive: true,
        })
        .onConflictDoNothing({ target: [classSubjects.classId, classSubjects.subjectId] });
    }
  }

  // 4. Mark one-time initialization complete so Principal edits/deletions are never overwritten
  await tx
    .insert(appSeedFlags)
    .values({ key: SUBJECT_SEED_FLAG_KEY })
    .onConflictDoNothing({ target: appSeedFlags.key });
}

export async function backfillAllExistingResultSnapshots(tx: DbTx): Promise<void> {
  await tx.execute(sql`
    UPDATE assessment_results ar
    SET subject_name_snapshot = s.name
    FROM subjects s
    WHERE ar.subject_id = s.id
      AND ar.subject_name_snapshot IS NULL
      AND (ar.is_approved = true OR ar.status IN ('published', 'approved'))
  `);
}

export function normalizeSubjectNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
