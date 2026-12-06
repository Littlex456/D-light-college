import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  formatClassLabel,
  getOfficialClassOrder,
  hasTimeOverlap,
  validateTimeRange,
} from '../lib/academic-helpers.ts';
import { PortalHttpError } from '../lib/portal-errors.ts';
import { formatHHMMTo12h } from '../lib/time-utils.ts';
import {
  AutomaticTimetableSlot,
  TimetableCellData,
  TimetableCellType,
  TimetableColumn,
  TimetableColumnType,
  TimetableConflict,
  TimetableMerge,
  TimetableRow,
  TimetableSheetDTO,
  buildMergeMap,
  createDefaultTimetableTemplate,
  getEffectiveCellTimeWindow,
  isLegacyPeriodsAsRowsSheet,
  normalizeDayMatchKey,
  parseHhmmMinutes,
  transposeLegacyTimetableStructure,
} from '../lib/timetable-types.ts';
import { PortalDbUser } from '../middleware/auth.ts';
import { DbTx, db, withRlsContext } from './index.ts';
import {
  academicSessions,
  academicTerms,
  appSeedFlags,
  auditLogs,
  classSubjects,
  notifications,
  schoolClasses,
  subjects,
  teacherAssignments,
  teachers,
  timetableEntries,
  timetableSheetCells,
  timetableSheets,
} from './schema.ts';

const VALID_COLUMN_TYPES = new Set<TimetableColumnType>([
  'lesson',
  'break',
  'assembly',
  'lunch',
  'activity',
]);

const VALID_CELL_TYPES = new Set<TimetableCellType>([
  'empty',
  'lesson',
  'break',
  'assembly',
  'lunch',
  'activity',
]);

const VALID_BG_COLORS = new Set(['amber', 'sky', 'emerald', 'rose', 'slate']);

const WEEKDAY_SORT_ORDER: Record<string, number> = {
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  sunday: 7,
};

const DAYS_AS_ROWS_MIGRATION_FLAG = 'dlight_timetable_days_as_rows_v1';

function getDaySortRank(label: string, fallbackOrder: number): number {
  const norm = normalizeDayMatchKey(label);
  return WEEKDAY_SORT_ORDER[norm] ?? 100 + fallbackOrder;
}

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export interface SaveTimetablePayload {
  classId: number;
  sessionId?: number | null;
  termId?: number | null;
  title?: string;
  columns: TimetableColumn[];
  rows: TimetableRow[];
  merges: TimetableMerge[];
  cells: TimetableCellData[];
  notes?: string | null;
}

function sanitizeSheetStructure(raw: SaveTimetablePayload): {
  title: string;
  columns: TimetableColumn[];
  rows: TimetableRow[];
  merges: TimetableMerge[];
  cells: TimetableCellData[];
  notes: string | null;
} {
  const rawCols = Array.isArray(raw.columns) ? raw.columns : [];
  const rawRows = Array.isArray(raw.rows) ? raw.rows : [];
  const rawMerges = Array.isArray(raw.merges) ? raw.merges : [];
  const rawCells = Array.isArray(raw.cells) ? raw.cells : [];

  if (rawCols.length === 0 || rawCols.length > 24) {
    throw new PortalHttpError(400, 'Timetable must have between 1 and 24 period columns.');
  }
  if (rawRows.length === 0 || rawRows.length > 10) {
    throw new PortalHttpError(400, 'Timetable must have between 1 and 10 day rows.');
  }

  const seenColKeys = new Set<string>();
  const columns: TimetableColumn[] = [];
  rawCols.forEach((col, idx) => {
    const key = cleanText(col?.key, 40) || `col_${idx + 1}`;
    const label = cleanText(col?.label, 50);
    if (!label) {
      throw new PortalHttpError(400, `Period column #${idx + 1} label cannot be empty.`);
    }
    if (seenColKeys.has(key)) {
      throw new PortalHttpError(400, `Duplicate column key "${key}".`);
    }
    seenColKeys.add(key);
    const colType = VALID_COLUMN_TYPES.has(col?.colType) ? col.colType : 'lesson';
    const startTime = cleanText(col?.startTime, 10);
    const endTime = cleanText(col?.endTime, 10);
    columns.push({
      key,
      label,
      colType,
      startTime,
      endTime,
      order: idx,
    });
  });

  const seenRowKeys = new Set<string>();
  const rows: TimetableRow[] = [];
  rawRows.forEach((row, idx) => {
    const key = cleanText(row?.key, 40) || `row_${idx + 1}`;
    const label = cleanText(row?.label, 40);
    if (!label) {
      throw new PortalHttpError(400, `Day row #${idx + 1} label cannot be empty.`);
    }
    if (seenRowKeys.has(key)) {
      throw new PortalHttpError(400, `Duplicate row key "${key}".`);
    }
    seenRowKeys.add(key);
    rows.push({
      key,
      label,
      order: idx,
    });
  });

  const rowIdxMap = new Map(rows.map((r, i) => [r.key, i]));
  const colIdxMap = new Map(columns.map((c, i) => [c.key, i]));
  const occupiedMergeCells = new Set<string>();
  const merges: TimetableMerge[] = [];

  rawMerges.forEach((m, idx) => {
    const startR = rowIdxMap.get(m?.startRowKey);
    const startC = colIdxMap.get(m?.startColKey);
    if (startR === undefined || startC === undefined) return;
    const rowSpan = Math.max(1, Math.min(Number(m.rowSpan) || 1, rows.length - startR));
    const colSpan = Math.max(1, Math.min(Number(m.colSpan) || 1, columns.length - startC));
    if (rowSpan === 1 && colSpan === 1) return;

    let overlapsExisting = false;
    for (let r = startR; r < startR + rowSpan; r++) {
      for (let c = startC; c < startC + colSpan; c++) {
        if (occupiedMergeCells.has(`${rows[r].key}::${columns[c].key}`)) {
          overlapsExisting = true;
          break;
        }
      }
      if (overlapsExisting) break;
    }
    if (overlapsExisting) return;

    for (let r = startR; r < startR + rowSpan; r++) {
      for (let c = startC; c < startC + colSpan; c++) {
        occupiedMergeCells.add(`${rows[r].key}::${columns[c].key}`);
      }
    }

    merges.push({
      id: cleanText(m.id, 60) || `merge_${idx + 1}`,
      startRowKey: rows[startR].key,
      startColKey: columns[startC].key,
      rowSpan,
      colSpan,
    });
  });

  const mergeLookup = buildMergeMap(columns, rows, merges);
  const cellDedup = new Map<string, TimetableCellData>();

  for (const rawCell of rawCells) {
    const rowKey = cleanText(rawCell?.rowKey, 40);
    const colKey = cleanText(rawCell?.colKey, 40);
    if (!rowIdxMap.has(rowKey) || !colIdxMap.has(colKey)) continue;
    const mergeInfo = mergeLookup.get(`${rowKey}::${colKey}`);
    if (mergeInfo?.hidden) continue;

    const cellType = VALID_CELL_TYPES.has(rawCell?.cellType) ? rawCell.cellType : 'lesson';
    const subjectId =
      rawCell?.subjectId && Number.isInteger(Number(rawCell.subjectId)) && Number(rawCell.subjectId) > 0
        ? Number(rawCell.subjectId)
        : null;
    const teacherId =
      rawCell?.teacherId && Number.isInteger(Number(rawCell.teacherId)) && Number(rawCell.teacherId) > 0
        ? Number(rawCell.teacherId)
        : null;
    const room = cleanText(rawCell?.room, 60) || null;
    const customLabel = cleanText(rawCell?.customLabel, 120) || null;
    const startTimeOverride = cleanText(rawCell?.startTimeOverride, 10) || null;
    const endTimeOverride = cleanText(rawCell?.endTimeOverride, 10) || null;
    const bgColor =
      rawCell?.bgColor && VALID_BG_COLORS.has(rawCell.bgColor) ? rawCell.bgColor : null;

    if (
      cellType === 'empty' &&
      !subjectId &&
      !teacherId &&
      !room &&
      !customLabel &&
      !startTimeOverride &&
      !endTimeOverride
    ) {
      continue;
    }

    cellDedup.set(`${rowKey}::${colKey}`, {
      rowKey,
      colKey,
      cellType,
      subjectId: cellType === 'lesson' ? subjectId : null,
      teacherId: cellType === 'lesson' ? teacherId : null,
      room,
      customLabel,
      startTimeOverride,
      endTimeOverride,
      bgColor,
    });
  }

  return {
    title: cleanText(raw.title, 120) || 'Class Weekly Timetable',
    columns,
    rows,
    merges,
    cells: Array.from(cellDedup.values()),
    notes: cleanText(raw.notes, 500) || null,
  };
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Lossless one-time migration converting any stored legacy Periods-as-Rows
 * sheets into Days-as-Rows / Periods-as-Columns.
 */
export async function migrateAllTimetableSheetsToDaysAsRows(txOrDb: DbTx | typeof db = db): Promise<number> {
  const existingFlag = await txOrDb
    .select()
    .from(appSeedFlags)
    .where(eq(appSeedFlags.key, DAYS_AS_ROWS_MIGRATION_FLAG))
    .limit(1);
  if (existingFlag.length > 0) return 0;

  const sheets = await txOrDb.select().from(timetableSheets);
  let migratedCount = 0;

  for (const s of sheets) {
    const rawCols = parseJsonSafe<any[]>(s.columnsJson, []);
    const rawRows = parseJsonSafe<any[]>(s.rowsJson, []);
    const rawMerges = parseJsonSafe<TimetableMerge[]>(s.mergesJson, []);
    if (!isLegacyPeriodsAsRowsSheet(rawCols, rawRows)) continue;

    const existingCells = await txOrDb
      .select()
      .from(timetableSheetCells)
      .where(eq(timetableSheetCells.sheetId, s.id));

    const transposed = transposeLegacyTimetableStructure(
      rawCols,
      rawRows,
      rawMerges,
      existingCells
    );

    await txOrDb
      .update(timetableSheets)
      .set({
        columnsJson: JSON.stringify(transposed.columns),
        rowsJson: JSON.stringify(transposed.rows),
        mergesJson: JSON.stringify(transposed.merges),
        updatedAt: new Date(),
      })
      .where(eq(timetableSheets.id, s.id));

    for (const c of transposed.cells) {
      await txOrDb
        .update(timetableSheetCells)
        .set({ rowKey: c.rowKey, colKey: c.colKey })
        .where(eq(timetableSheetCells.id, c.id));
    }

    migratedCount += 1;
  }

  await txOrDb
    .insert(appSeedFlags)
    .values({ key: DAYS_AS_ROWS_MIGRATION_FLAG })
    .onConflictDoNothing();

  return migratedCount;
}

export async function hydrateSheetDto(
  tx: DbTx,
  sheetRow: typeof timetableSheets.$inferSelect
): Promise<TimetableSheetDTO> {
  const [cls] = await tx
    .select()
    .from(schoolClasses)
    .where(eq(schoolClasses.id, sheetRow.classId))
    .limit(1);

  const [sessionRow] = sheetRow.sessionId
    ? await tx
        .select()
        .from(academicSessions)
        .where(eq(academicSessions.id, sheetRow.sessionId))
        .limit(1)
    : [null];

  const [termRow] = sheetRow.termId
    ? await tx
        .select()
        .from(academicTerms)
        .where(eq(academicTerms.id, sheetRow.termId))
        .limit(1)
    : [null];

  const cellRows = await tx
    .select({
      rowKey: timetableSheetCells.rowKey,
      colKey: timetableSheetCells.colKey,
      cellType: timetableSheetCells.cellType,
      subjectId: timetableSheetCells.subjectId,
      liveSubjectName: subjects.name,
      subjectCode: subjects.code,
      subjectNameSnapshot: timetableSheetCells.subjectNameSnapshot,
      teacherId: timetableSheetCells.teacherId,
      liveTeacherFirst: teachers.firstName,
      liveTeacherLast: teachers.lastName,
      teacherNameSnapshot: timetableSheetCells.teacherNameSnapshot,
      room: timetableSheetCells.room,
      customLabel: timetableSheetCells.customLabel,
      startTimeOverride: timetableSheetCells.startTimeOverride,
      endTimeOverride: timetableSheetCells.endTimeOverride,
      bgColor: timetableSheetCells.bgColor,
    })
    .from(timetableSheetCells)
    .leftJoin(subjects, eq(timetableSheetCells.subjectId, subjects.id))
    .leftJoin(teachers, eq(timetableSheetCells.teacherId, teachers.id))
    .where(eq(timetableSheetCells.sheetId, sheetRow.id));

  const rawCols = parseJsonSafe<any[]>(sheetRow.columnsJson, []);
  const rawRows = parseJsonSafe<any[]>(sheetRow.rowsJson, []);
  const rawMerges = parseJsonSafe<TimetableMerge[]>(sheetRow.mergesJson, []);

  const mappedCells: TimetableCellData[] = cellRows.map((c) => ({
    rowKey: c.rowKey,
    colKey: c.colKey,
    cellType: (c.cellType as TimetableCellType) || 'lesson',
    subjectId: c.subjectId,
    subjectName: c.liveSubjectName ?? c.subjectNameSnapshot ?? null,
    subjectCode: c.subjectCode ?? null,
    teacherId: c.teacherId,
    teacherName:
      c.liveTeacherFirst && c.liveTeacherLast
        ? `${c.liveTeacherFirst} ${c.liveTeacherLast}`
        : c.teacherNameSnapshot ?? null,
    room: c.room,
    customLabel: c.customLabel,
    startTimeOverride: c.startTimeOverride,
    endTimeOverride: c.endTimeOverride,
    bgColor: c.bgColor,
  }));

  const normalized = isLegacyPeriodsAsRowsSheet(rawCols, rawRows)
    ? transposeLegacyTimetableStructure(rawCols, rawRows, rawMerges, mappedCells)
    : {
        columns: rawCols as TimetableColumn[],
        rows: rawRows as TimetableRow[],
        merges: rawMerges,
        cells: mappedCells,
      };

  return {
    id: sheetRow.id,
    classId: sheetRow.classId,
    className: cls?.name ?? '',
    arm: cls?.arm ?? '',
    sessionId: sheetRow.sessionId ?? null,
    sessionName: sessionRow?.name ?? null,
    termId: sheetRow.termId ?? null,
    termName: termRow?.name ?? null,
    title: sheetRow.title,
    status: (sheetRow.status as 'draft' | 'published' | 'archived') || 'draft',
    versionNumber: sheetRow.versionNumber,
    isDraft: sheetRow.isDraft,
    columns: normalized.columns,
    rows: normalized.rows,
    merges: normalized.merges,
    cells: normalized.cells,
    notes: sheetRow.notes ?? null,
    publishedAt: sheetRow.publishedAt ? sheetRow.publishedAt.toISOString() : null,
    updatedAt: sheetRow.updatedAt ? sheetRow.updatedAt.toISOString() : null,
  };
}

export async function validateTimetableSheetInternal(
  tx: DbTx,
  input: {
    classId: number;
    sessionId: number | null;
    termId: number | null;
    columns: TimetableColumn[];
    rows: TimetableRow[];
    merges: TimetableMerge[];
    cells: TimetableCellData[];
  }
): Promise<TimetableConflict[]> {
  const conflicts: TimetableConflict[] = [];
  const mergeLookup = buildMergeMap(input.columns, input.rows, input.merges);

  const [cls] = await tx
    .select()
    .from(schoolClasses)
    .where(eq(schoolClasses.id, input.classId))
    .limit(1);
  if (!cls) {
    throw new PortalHttpError(404, 'Selected class was not found.');
  }

  let effectiveSessionId = input.sessionId;
  if (!effectiveSessionId && input.termId) {
    const [termRow] = await tx
      .select({ sessionId: academicTerms.sessionId })
      .from(academicTerms)
      .where(eq(academicTerms.id, input.termId))
      .limit(1);
    effectiveSessionId = termRow?.sessionId ?? null;
  }

  // Validate Period columns have valid startTime < endTime
  for (const col of input.columns) {
    if (!validateTimeRange(col.startTime, col.endTime)) {
      conflicts.push({
        id: `col-time-${col.key}`,
        severity: 'error',
        code: 'INVALID_TIME',
        rowKey: input.rows[0]?.key || '',
        colKey: col.key,
        message: `Period "${col.label}" has invalid start/end times (${col.startTime || '—'} to ${col.endTime || '—'}). End time must be strictly after start time.`,
      });
    }
  }

  // Configured subjects for this class
  const configuredClassSubjects = await tx
    .select({
      subjectId: classSubjects.subjectId,
      csIsActive: classSubjects.isActive,
      availableFromSessionId: classSubjects.availableFromSessionId,
      subjectName: subjects.name,
      subjectIsActive: subjects.isActive,
    })
    .from(classSubjects)
    .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
    .where(eq(classSubjects.classId, input.classId));

  const classSubjectMap = new Map(configuredClassSubjects.map((cs) => [cs.subjectId, cs]));

  // Active teacher assignments for this class
  const classTeacherAssignments = await tx
    .select({
      teacherId: teacherAssignments.teacherId,
      subjectId: teacherAssignments.subjectId,
      firstName: teachers.firstName,
      lastName: teachers.lastName,
      employmentStatus: teachers.employmentStatus,
    })
    .from(teacherAssignments)
    .innerJoin(teachers, eq(teacherAssignments.teacherId, teachers.id))
    .where(
      and(
        eq(teacherAssignments.classId, input.classId),
        eq(teacherAssignments.isActive, true)
      )
    );

  const validTeacherSubjectSet = new Set(
    classTeacherAssignments
      .filter((ta) => ta.employmentStatus === 'active')
      .map((ta) => `${ta.teacherId}:${ta.subjectId}`)
  );

  // Other classes' published sheets (for cross-class teacher double-booking checks)
  const otherPublishedSheets = await tx
    .select({
      sheetId: timetableSheets.id,
      classId: timetableSheets.classId,
      className: schoolClasses.name,
      arm: schoolClasses.arm,
      columnsJson: timetableSheets.columnsJson,
      rowsJson: timetableSheets.rowsJson,
      mergesJson: timetableSheets.mergesJson,
    })
    .from(timetableSheets)
    .innerJoin(schoolClasses, eq(timetableSheets.classId, schoolClasses.id))
    .where(
      and(
        eq(timetableSheets.status, 'published'),
        ne(timetableSheets.classId, input.classId)
      )
    );

  const otherSheetIds = otherPublishedSheets.map((s) => s.sheetId);
  const otherCells =
    otherSheetIds.length > 0
      ? await tx
          .select({
            sheetId: timetableSheetCells.sheetId,
            rowKey: timetableSheetCells.rowKey,
            colKey: timetableSheetCells.colKey,
            cellType: timetableSheetCells.cellType,
            subjectId: timetableSheetCells.subjectId,
            subjectName: subjects.name,
            teacherId: timetableSheetCells.teacherId,
            teacherFirst: teachers.firstName,
            teacherLast: teachers.lastName,
            room: timetableSheetCells.room,
            startTimeOverride: timetableSheetCells.startTimeOverride,
            endTimeOverride: timetableSheetCells.endTimeOverride,
          })
          .from(timetableSheetCells)
          .leftJoin(subjects, eq(timetableSheetCells.subjectId, subjects.id))
          .leftJoin(teachers, eq(timetableSheetCells.teacherId, teachers.id))
          .where(
            and(
              inArray(timetableSheetCells.sheetId, otherSheetIds),
              eq(timetableSheetCells.cellType, 'lesson')
            )
          )
      : [];

  interface ExternalLessonSlot {
    classLabel: string;
    dayKey: string;
    dayLabel: string;
    startTime: string;
    endTime: string;
    teacherId: number | null;
    teacherName: string | null;
    subjectName: string;
    room: string | null;
  }

  const externalSlots: ExternalLessonSlot[] = [];
  const otherSheetMap = new Map(
    otherPublishedSheets.map((s) => {
      const rawCols = parseJsonSafe<any[]>(s.columnsJson, []);
      const rawRows = parseJsonSafe<any[]>(s.rowsJson, []);
      const rawMerges = parseJsonSafe<TimetableMerge[]>(s.mergesJson, []);
      const wasLegacy = isLegacyPeriodsAsRowsSheet(rawCols, rawRows);
      const norm = wasLegacy
        ? transposeLegacyTimetableStructure(rawCols, rawRows, rawMerges, [])
        : {
            columns: rawCols as TimetableColumn[],
            rows: rawRows as TimetableRow[],
            merges: rawMerges,
          };
      return [
        s.sheetId,
        {
          wasLegacy,
          classLabel: formatClassLabel(s.className, s.arm),
          cols: norm.columns,
          colMap: new Map(norm.columns.map((c) => [c.key, c])),
          rows: norm.rows,
          rowMap: new Map(norm.rows.map((r) => [r.key, r])),
          mergeMap: buildMergeMap(norm.columns, norm.rows, norm.merges),
        },
      ];
    })
  );

  for (const oc of otherCells) {
    const meta = otherSheetMap.get(oc.sheetId);
    if (!meta) continue;
    const effRowKey = meta.wasLegacy ? oc.colKey : oc.rowKey;
    const effColKey = meta.wasLegacy ? oc.rowKey : oc.colKey;

    const mergeInfo = meta.mergeMap.get(`${effRowKey}::${effColKey}`);
    if (mergeInfo?.hidden) continue;

    const col = meta.colMap.get(effColKey);
    const startRowIdx = meta.rows.findIndex((r) => r.key === effRowKey);
    if (!col || startRowIdx === -1) continue;

    const win = getEffectiveCellTimeWindow(
      effRowKey,
      effColKey,
      {
        rowKey: effRowKey,
        colKey: effColKey,
        cellType: 'lesson',
        subjectId: oc.subjectId,
        teacherId: oc.teacherId,
        startTimeOverride: oc.startTimeOverride,
        endTimeOverride: oc.endTimeOverride,
      },
      meta.cols,
      meta.mergeMap
    );
    if (!win || !validateTimeRange(win.startTime, win.endTime)) continue;

    const rowSpan = mergeInfo?.merge?.rowSpan ?? 1;
    for (let rOff = 0; rOff < rowSpan; rOff++) {
      const targetRow = meta.rows[startRowIdx + rOff];
      if (!targetRow) continue;
      externalSlots.push({
        classLabel: meta.classLabel,
        dayKey: normalizeDayMatchKey(targetRow.label),
        dayLabel: targetRow.label,
        startTime: win.startTime,
        endTime: win.endTime,
        teacherId: oc.teacherId,
        teacherName:
          oc.teacherFirst && oc.teacherLast ? `${oc.teacherFirst} ${oc.teacherLast}` : null,
        subjectName: oc.subjectName || 'Subject',
        room: oc.room,
      });
    }
  }

  // Also include legacy timetable_entries for classes without a published timetable_sheets
  const classesWithSheets = new Set(otherPublishedSheets.map((s) => s.classId));
  const legacyEntries = await tx
    .select({
      classId: timetableEntries.classId,
      className: schoolClasses.name,
      arm: schoolClasses.arm,
      subjectName: subjects.name,
      teacherId: timetableEntries.teacherId,
      teacherFirst: teachers.firstName,
      teacherLast: teachers.lastName,
      dayOfWeek: timetableEntries.dayOfWeek,
      startTime: timetableEntries.startTime,
      endTime: timetableEntries.endTime,
      room: timetableEntries.room,
    })
    .from(timetableEntries)
    .innerJoin(schoolClasses, eq(timetableEntries.classId, schoolClasses.id))
    .innerJoin(subjects, eq(timetableEntries.subjectId, subjects.id))
    .leftJoin(teachers, eq(timetableEntries.teacherId, teachers.id))
    .where(ne(timetableEntries.classId, input.classId));

  for (const le of legacyEntries) {
    if (classesWithSheets.has(le.classId)) continue;
    externalSlots.push({
      classLabel: formatClassLabel(le.className, le.arm),
      dayKey: normalizeDayMatchKey(le.dayOfWeek),
      dayLabel: le.dayOfWeek,
      startTime: le.startTime,
      endTime: le.endTime,
      teacherId: le.teacherId,
      teacherName:
        le.teacherFirst && le.teacherLast ? `${le.teacherFirst} ${le.teacherLast}` : null,
      subjectName: le.subjectName,
      room: le.room,
    });
  }

  const colMap = new Map(input.columns.map((c) => [c.key, c]));
  const rowMap = new Map(input.rows.map((r) => [r.key, r]));

  interface LocalLessonSlot {
    cell: TimetableCellData;
    dayKey: string;
    dayLabel: string;
    periodLabel: string;
    startTime: string;
    endTime: string;
    rowSpan: number;
    dayKeysCovered: string[];
  }

  const localLessonSlots: LocalLessonSlot[] = [];

  for (const cell of input.cells) {
    const mergeInfo = mergeLookup.get(`${cell.rowKey}::${cell.colKey}`);
    if (mergeInfo?.hidden) continue;
    if (cell.cellType !== 'lesson') continue;

    const col = colMap.get(cell.colKey);
    const row = rowMap.get(cell.rowKey);
    if (!col || !row) continue;

    const win = getEffectiveCellTimeWindow(
      cell.rowKey,
      cell.colKey,
      cell,
      input.columns,
      mergeLookup
    );
    if (!win || !validateTimeRange(win.startTime, win.endTime)) {
      conflicts.push({
        id: `cell-time-${cell.rowKey}-${cell.colKey}`,
        severity: 'error',
        code: 'INVALID_TIME',
        rowKey: cell.rowKey,
        colKey: cell.colKey,
        message: `${row.label} · ${col.label}: Start time (${win?.startTime || '—'}) must be before end time (${win?.endTime || '—'}).`,
      });
      continue;
    }

    // 1. Validate subject is configured & active for this class
    if (!cell.subjectId) {
      conflicts.push({
        id: `missing-subj-${cell.rowKey}-${cell.colKey}`,
        severity: 'error',
        code: 'INVALID_SUBJECT',
        rowKey: cell.rowKey,
        colKey: cell.colKey,
        message: `${row.label} · ${col.label}: Teaching cell is missing a subject selection.`,
      });
    } else {
      const cs = classSubjectMap.get(cell.subjectId);
      if (!cs) {
        conflicts.push({
          id: `invalid-subj-${cell.rowKey}-${cell.colKey}`,
          severity: 'error',
          code: 'INVALID_SUBJECT',
          rowKey: cell.rowKey,
          colKey: cell.colKey,
          message: `${row.label} · ${col.label}: Selected subject is not configured for ${formatClassLabel(cls.name, cls.arm)}.`,
        });
      } else if (!cs.subjectIsActive || !cs.csIsActive) {
        conflicts.push({
          id: `inactive-subj-${cell.rowKey}-${cell.colKey}`,
          severity: 'error',
          code: 'INVALID_SUBJECT',
          rowKey: cell.rowKey,
          colKey: cell.colKey,
          message: `${row.label} · ${col.label}: ${cs.subjectName} is deactivated and cannot be scheduled.`,
        });
      } else if (
        effectiveSessionId &&
        cs.availableFromSessionId &&
        effectiveSessionId < cs.availableFromSessionId
      ) {
        conflicts.push({
          id: `session-subj-${cell.rowKey}-${cell.colKey}`,
          severity: 'error',
          code: 'INVALID_SUBJECT',
          rowKey: cell.rowKey,
          colKey: cell.colKey,
          message: `${row.label} · ${col.label}: ${cs.subjectName} is scheduled to start in a future academic session.`,
        });
      }
    }

    // 2. Validate teacher assignment to (classId, subjectId)
    if (cell.teacherId) {
      if (!cell.subjectId || !validTeacherSubjectSet.has(`${cell.teacherId}:${cell.subjectId}`)) {
        conflicts.push({
          id: `invalid-teacher-${cell.rowKey}-${cell.colKey}`,
          severity: 'error',
          code: 'INVALID_TEACHER',
          rowKey: cell.rowKey,
          colKey: cell.colKey,
          message: `${row.label} · ${col.label}: Selected teacher is not actively assigned to this subject for ${formatClassLabel(cls.name, cls.arm)}.`,
        });
      }
    } else {
      conflicts.push({
        id: `warn-no-teacher-${cell.rowKey}-${cell.colKey}`,
        severity: 'warning',
        code: 'INVALID_TEACHER',
        rowKey: cell.rowKey,
        colKey: cell.colKey,
        message: `${row.label} · ${col.label}: No teacher selected yet (optional, but recommended before publishing).`,
      });
    }

    const startRowIdx = input.rows.findIndex((r) => r.key === row.key);
    const rowSpan = mergeInfo?.merge?.rowSpan ?? 1;
    const dayKeysCovered: string[] = [];
    for (let offset = 0; offset < rowSpan; offset++) {
      const targetRow = input.rows[startRowIdx + offset];
      if (targetRow) {
        dayKeysCovered.push(normalizeDayMatchKey(targetRow.label));
      }
    }

    localLessonSlots.push({
      cell,
      dayKey: normalizeDayMatchKey(row.label),
      dayLabel: row.label,
      periodLabel: col.label,
      startTime: win.startTime,
      endTime: win.endTime,
      rowSpan,
      dayKeysCovered,
    });
  }

  // 3. Within-class overlaps (class double-booking & overlapping lesson times)
  for (let i = 0; i < localLessonSlots.length; i++) {
    const a = localLessonSlots[i];
    for (let j = i + 1; j < localLessonSlots.length; j++) {
      const b = localLessonSlots[j];
      const sharesDay = a.dayKeysCovered.some((dk) => b.dayKeysCovered.includes(dk));
      if (!sharesDay) continue;

      if (hasTimeOverlap(a.dayKey, a.startTime, a.endTime, a.dayKey, b.startTime, b.endTime)) {
        const msg = `Overlapping lesson times on ${a.dayLabel}: ${a.periodLabel} (${formatHHMMTo12h(a.startTime)}–${formatHHMMTo12h(a.endTime)}) overlaps ${b.periodLabel} (${formatHHMMTo12h(b.startTime)}–${formatHHMMTo12h(b.endTime)}).`;
        conflicts.push({
          id: `local-overlap-a-${a.cell.rowKey}-${a.cell.colKey}-${b.cell.rowKey}-${b.cell.colKey}`,
          severity: 'error',
          code: a.cell.rowKey === b.cell.rowKey ? 'TIME_OVERLAP' : 'CLASS_DOUBLE_BOOKING',
          rowKey: a.cell.rowKey,
          colKey: a.cell.colKey,
          message: msg,
        });
        conflicts.push({
          id: `local-overlap-b-${b.cell.rowKey}-${b.cell.colKey}-${a.cell.rowKey}-${a.cell.colKey}`,
          severity: 'error',
          code: a.cell.rowKey === b.cell.rowKey ? 'TIME_OVERLAP' : 'CLASS_DOUBLE_BOOKING',
          rowKey: b.cell.rowKey,
          colKey: b.cell.colKey,
          message: msg,
        });
      }
    }

    // 4. Cross-class teacher double-booking & room warning
    const trimmedRoom = a.cell.room?.trim().toLowerCase() || '';
    for (const ext of externalSlots) {
      if (!a.dayKeysCovered.includes(ext.dayKey)) continue;
      if (!hasTimeOverlap(ext.dayKey, a.startTime, a.endTime, ext.dayKey, ext.startTime, ext.endTime)) {
        continue;
      }

      if (a.cell.teacherId && ext.teacherId === a.cell.teacherId) {
        conflicts.push({
          id: `ext-teacher-${a.cell.rowKey}-${a.cell.colKey}-${ext.classLabel}-${ext.startTime}`,
          severity: 'error',
          code: 'TEACHER_DOUBLE_BOOKING',
          rowKey: a.cell.rowKey,
          colKey: a.cell.colKey,
          message: `${a.dayLabel} · ${a.periodLabel}: ${ext.teacherName || 'Teacher'} is already scheduled for ${ext.classLabel} (${ext.subjectName}, ${formatHHMMTo12h(ext.startTime)}–${formatHHMMTo12h(ext.endTime)}).`,
        });
      }

      if (trimmedRoom && ext.room && ext.room.trim().toLowerCase() === trimmedRoom) {
        conflicts.push({
          id: `ext-room-${a.cell.rowKey}-${a.cell.colKey}-${ext.classLabel}-${ext.startTime}`,
          severity: 'warning',
          code: 'ROOM_CONFLICT',
          rowKey: a.cell.rowKey,
          colKey: a.cell.colKey,
          message: `${a.dayLabel} · ${a.periodLabel}: Room "${a.cell.room}" is also used by ${ext.classLabel} (${formatHHMMTo12h(ext.startTime)}–${formatHHMMTo12h(ext.endTime)}).`,
        });
      }
    }
  }

  return conflicts;
}

export async function getPrincipalTimetableWorkspace(
  actor: PortalDbUser,
  requestedClassId?: number
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    await migrateAllTimetableSheetsToDaysAsRows(tx);

    const allClasses = await tx.select().from(schoolClasses);
    allClasses.sort((a, b) => getOfficialClassOrder(a.name) - getOfficialClassOrder(b.name));

    const sessions = await tx
      .select()
      .from(academicSessions)
      .orderBy(desc(academicSessions.id));
    const terms = await tx
      .select()
      .from(academicTerms)
      .orderBy(desc(academicTerms.id));

    const currentSession = sessions.find((s) => s.isCurrent) ?? sessions[0] ?? null;
    const currentTerm = terms.find((t) => t.isCurrent) ?? terms[0] ?? null;

    const selectedClass =
      (requestedClassId ? allClasses.find((c) => c.id === requestedClassId) : null) ??
      allClasses[0] ??
      null;

    // All configured active class subjects
    const allClassSubjects = await tx
      .select({
        classId: classSubjects.classId,
        subjectId: subjects.id,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        isActive: classSubjects.isActive,
        subjectIsActive: subjects.isActive,
        availableFromSessionId: classSubjects.availableFromSessionId,
      })
      .from(classSubjects)
      .innerJoin(subjects, eq(classSubjects.subjectId, subjects.id))
      .where(and(eq(classSubjects.isActive, true), eq(subjects.isActive, true)))
      .orderBy(asc(subjects.name));

    // All active teacher assignments for subject+class
    const allTeacherAssignments = await tx
      .select({
        classId: teacherAssignments.classId,
        subjectId: teacherAssignments.subjectId,
        teacherId: teachers.id,
        firstName: teachers.firstName,
        lastName: teachers.lastName,
        teacherCode: teachers.teacherCode,
      })
      .from(teacherAssignments)
      .innerJoin(teachers, eq(teacherAssignments.teacherId, teachers.id))
      .where(
        and(
          eq(teacherAssignments.isActive, true),
          eq(teachers.employmentStatus, 'active')
        )
      )
      .orderBy(asc(teachers.firstName), asc(teachers.lastName));

    // Summary across all classes
    const allSheets = await tx
      .select()
      .from(timetableSheets)
      .orderBy(desc(timetableSheets.versionNumber), desc(timetableSheets.updatedAt));

    const sheetCellCounts = await tx
      .select({
        sheetId: timetableSheetCells.sheetId,
        lessonCount: sql<number>`count(*) filter (where ${timetableSheetCells.cellType} = 'lesson')::int`,
      })
      .from(timetableSheetCells)
      .groupBy(timetableSheetCells.sheetId);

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
        lessonCount: published ? countMap.get(published.id) ?? 0 : draft ? countMap.get(draft.id) ?? 0 : 0,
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
      } else if (publishedSheet) {
        draftSheet = {
          ...publishedSheet,
          id: null,
          status: 'draft',
          isDraft: true,
        };
      } else {
        const template = createDefaultTimetableTemplate(
          formatClassLabel(selectedClass.name, selectedClass.arm)
        );
        draftSheet = {
          id: null,
          classId: selectedClass.id,
          className: selectedClass.name,
          arm: selectedClass.arm,
          sessionId: currentSession?.id ?? null,
          sessionName: currentSession?.name ?? null,
          termId: currentTerm?.id ?? null,
          termName: currentTerm?.name ?? null,
          title: template.title,
          status: 'draft',
          versionNumber: (publishedRow?.versionNumber ?? 0) + 1,
          isDraft: true,
          columns: template.columns,
          rows: template.rows,
          merges: template.merges,
          cells: template.cells,
          notes: null,
          publishedAt: null,
          updatedAt: null,
        };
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

      conflicts = await validateTimetableSheetInternal(tx, {
        classId: selectedClass.id,
        sessionId: draftSheet.sessionId,
        termId: draftSheet.termId,
        columns: draftSheet.columns,
        rows: draftSheet.rows,
        merges: draftSheet.merges,
        cells: draftSheet.cells,
      });
    }

    return {
      classes: allClasses,
      sessions,
      terms,
      currentSession,
      currentTerm,
      selectedClassId: selectedClass?.id ?? null,
      subjectsByClass: allClassSubjects,
      teachersByClassSubject: allTeacherAssignments.map((ta) => ({
        classId: ta.classId,
        subjectId: ta.subjectId,
        teacherId: ta.teacherId,
        teacherName: `${ta.firstName} ${ta.lastName}`,
        teacherCode: ta.teacherCode,
      })),
      classSummaries,
      draftSheet,
      publishedSheet,
      versions,
      conflicts,
    };
  });
}

export async function getTimetableVersionByPrincipal(actor: PortalDbUser, sheetId: number) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [sheetRow] = await tx
      .select()
      .from(timetableSheets)
      .where(eq(timetableSheets.id, sheetId))
      .limit(1);
    if (!sheetRow) return null;
    return hydrateSheetDto(tx, sheetRow);
  });
}

export async function validateTimetableDraftPayloadByPrincipal(
  actor: PortalDbUser,
  raw: SaveTimetablePayload
) {
  const clean = sanitizeSheetStructure(raw);
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const conflicts = await validateTimetableSheetInternal(tx, {
      classId: raw.classId,
      sessionId: raw.sessionId ?? null,
      termId: raw.termId ?? null,
      columns: clean.columns,
      rows: clean.rows,
      merges: clean.merges,
      cells: clean.cells,
    });
    return { conflicts };
  });
}

async function upsertDraftSheetInTx(
  tx: DbTx,
  actorId: number,
  raw: SaveTimetablePayload,
  clean: ReturnType<typeof sanitizeSheetStructure>
) {
  const existingDrafts = await tx
    .select()
    .from(timetableSheets)
    .where(and(eq(timetableSheets.classId, raw.classId), eq(timetableSheets.status, 'draft')))
    .limit(1);

  const publishedRows = await tx
    .select({ maxVer: sql<number>`COALESCE(MAX(${timetableSheets.versionNumber}), 0)::int` })
    .from(timetableSheets)
    .where(
      and(
        eq(timetableSheets.classId, raw.classId),
        inArray(timetableSheets.status, ['published', 'archived'])
      )
    );
  const nextDraftVersion = (publishedRows[0]?.maxVer ?? 0) + 1;

  const subjIds = Array.from(
    new Set(clean.cells.map((c) => c.subjectId).filter((id): id is number => Boolean(id)))
  );
  const teacherIds = Array.from(
    new Set(clean.cells.map((c) => c.teacherId).filter((id): id is number => Boolean(id)))
  );

  const subjRows =
    subjIds.length > 0
      ? await tx
          .select({ id: subjects.id, name: subjects.name })
          .from(subjects)
          .where(inArray(subjects.id, subjIds))
      : [];
  const teacherRows =
    teacherIds.length > 0
      ? await tx
          .select({ id: teachers.id, firstName: teachers.firstName, lastName: teachers.lastName })
          .from(teachers)
          .where(inArray(teachers.id, teacherIds))
      : [];

  const subjNameMap = new Map(subjRows.map((s) => [s.id, s.name]));
  const teacherNameMap = new Map(
    teacherRows.map((t) => [t.id, `${t.firstName} ${t.lastName}`])
  );

  let draftRow: typeof timetableSheets.$inferSelect;
  if (existingDrafts[0]) {
    const [updated] = await tx
      .update(timetableSheets)
      .set({
        sessionId: raw.sessionId ?? null,
        termId: raw.termId ?? null,
        title: clean.title,
        versionNumber: nextDraftVersion,
        isDraft: true,
        columnsJson: JSON.stringify(clean.columns),
        rowsJson: JSON.stringify(clean.rows),
        mergesJson: JSON.stringify(clean.merges),
        notes: clean.notes,
        updatedAt: new Date(),
      })
      .where(eq(timetableSheets.id, existingDrafts[0].id))
      .returning();
    draftRow = updated;
    await tx.delete(timetableSheetCells).where(eq(timetableSheetCells.sheetId, draftRow.id));
  } else {
    const [created] = await tx
      .insert(timetableSheets)
      .values({
        classId: raw.classId,
        sessionId: raw.sessionId ?? null,
        termId: raw.termId ?? null,
        title: clean.title,
        status: 'draft',
        versionNumber: nextDraftVersion,
        isDraft: true,
        columnsJson: JSON.stringify(clean.columns),
        rowsJson: JSON.stringify(clean.rows),
        mergesJson: JSON.stringify(clean.merges),
        notes: clean.notes,
        createdByUserId: actorId,
      })
      .returning();
    draftRow = created;
  }

  if (clean.cells.length > 0) {
    await tx.insert(timetableSheetCells).values(
      clean.cells.map((c) => ({
        sheetId: draftRow.id,
        rowKey: c.rowKey,
        colKey: c.colKey,
        cellType: c.cellType,
        subjectId: c.subjectId,
        subjectNameSnapshot: c.subjectId ? subjNameMap.get(c.subjectId) ?? null : null,
        teacherId: c.teacherId,
        teacherNameSnapshot: c.teacherId ? teacherNameMap.get(c.teacherId) ?? null : null,
        room: c.room ?? null,
        customLabel: c.customLabel ?? null,
        startTimeOverride: c.startTimeOverride ?? null,
        endTimeOverride: c.endTimeOverride ?? null,
        bgColor: c.bgColor ?? null,
      }))
    );
  }

  return { draftRow, subjNameMap, teacherNameMap };
}

export async function saveTimetableDraftByPrincipal(
  actor: PortalDbUser,
  raw: SaveTimetablePayload
) {
  const clean = sanitizeSheetStructure(raw);
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [cls] = await tx
      .select()
      .from(schoolClasses)
      .where(eq(schoolClasses.id, raw.classId))
      .limit(1);
    if (!cls) throw new PortalHttpError(404, 'Selected class was not found.');

    const { draftRow } = await upsertDraftSheetInTx(tx, actor.id, raw, clean);
    const hydrated = await hydrateSheetDto(tx, draftRow);
    const conflicts = await validateTimetableSheetInternal(tx, {
      classId: raw.classId,
      sessionId: raw.sessionId ?? null,
      termId: raw.termId ?? null,
      columns: clean.columns,
      rows: clean.rows,
      merges: clean.merges,
      cells: clean.cells,
    });

    await tx.insert(auditLogs).values({
      actorUserId: actor.id,
      actorRole: 'principal',
      action: 'TIMETABLE_DRAFT_SAVED',
      targetType: 'timetable_sheet',
      targetId: String(draftRow.id),
      details: `Saved draft timetable for ${formatClassLabel(cls.name, cls.arm)}.`,
    });

    return { sheet: hydrated, conflicts };
  });
}

export async function publishTimetableByPrincipal(
  actor: PortalDbUser,
  raw: SaveTimetablePayload
) {
  const clean = sanitizeSheetStructure(raw);
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [cls] = await tx
      .select()
      .from(schoolClasses)
      .where(eq(schoolClasses.id, raw.classId))
      .limit(1);
    if (!cls) throw new PortalHttpError(404, 'Selected class was not found.');

    const conflicts = await validateTimetableSheetInternal(tx, {
      classId: raw.classId,
      sessionId: raw.sessionId ?? null,
      termId: raw.termId ?? null,
      columns: clean.columns,
      rows: clean.rows,
      merges: clean.merges,
      cells: clean.cells,
    });

    const blockingErrors = conflicts.filter((c) => c.severity === 'error');
    if (blockingErrors.length > 0) {
      throw new PortalHttpError(
        409,
        `Cannot publish timetable: ${blockingErrors[0].message}${blockingErrors.length > 1 ? ` (+${blockingErrors.length - 1} more conflict${blockingErrors.length - 1 === 1 ? '' : 's'})` : ''}`,
        'TIMETABLE_VALIDATION_FAILED',
        { conflicts }
      );
    }

    const { subjNameMap, teacherNameMap } = await upsertDraftSheetInTx(tx, actor.id, raw, clean);

    const prevPublishedRows = await tx
      .select()
      .from(timetableSheets)
      .where(
        and(eq(timetableSheets.classId, raw.classId), eq(timetableSheets.status, 'published'))
      );

    const affectedTeacherIds = new Set<number>();
    if (prevPublishedRows.length > 0) {
      const prevIds = prevPublishedRows.map((p) => p.id);
      const prevTeacherCells = await tx
        .select({ teacherId: timetableSheetCells.teacherId })
        .from(timetableSheetCells)
        .where(inArray(timetableSheetCells.sheetId, prevIds));
      for (const pc of prevTeacherCells) {
        if (pc.teacherId) affectedTeacherIds.add(pc.teacherId);
      }

      await tx
        .update(timetableSheets)
        .set({
          status: 'archived',
          isDraft: false,
          archivedAt: new Date(),
        })
        .where(inArray(timetableSheets.id, prevIds));
    }

    const versionRows = await tx
      .select({ maxVer: sql<number>`COALESCE(MAX(${timetableSheets.versionNumber}), 0)::int` })
      .from(timetableSheets)
      .where(
        and(
          eq(timetableSheets.classId, raw.classId),
          inArray(timetableSheets.status, ['published', 'archived'])
        )
      );
    const nextVersion = (versionRows[0]?.maxVer ?? 0) + 1;

    const [publishedRow] = await tx
      .insert(timetableSheets)
      .values({
        classId: raw.classId,
        sessionId: raw.sessionId ?? null,
        termId: raw.termId ?? null,
        title: clean.title,
        status: 'published',
        versionNumber: nextVersion,
        isDraft: false,
        columnsJson: JSON.stringify(clean.columns),
        rowsJson: JSON.stringify(clean.rows),
        mergesJson: JSON.stringify(clean.merges),
        notes: clean.notes,
        createdByUserId: actor.id,
        publishedByUserId: actor.id,
        publishedAt: new Date(),
      })
      .returning();

    if (clean.cells.length > 0) {
      await tx.insert(timetableSheetCells).values(
        clean.cells.map((c) => ({
          sheetId: publishedRow.id,
          rowKey: c.rowKey,
          colKey: c.colKey,
          cellType: c.cellType,
          subjectId: c.subjectId,
          subjectNameSnapshot: c.subjectId ? subjNameMap.get(c.subjectId) ?? null : null,
          teacherId: c.teacherId,
          teacherNameSnapshot: c.teacherId ? teacherNameMap.get(c.teacherId) ?? null : null,
          room: c.room ?? null,
          customLabel: c.customLabel ?? null,
          startTimeOverride: c.startTimeOverride ?? null,
          endTimeOverride: c.endTimeOverride ?? null,
          bgColor: c.bgColor ?? null,
        }))
      );
    }

    // Sync legacy timetable_entries for backward compatibility
    await tx.delete(timetableEntries).where(eq(timetableEntries.classId, raw.classId));
    const mergeLookup = buildMergeMap(clean.columns, clean.rows, clean.merges);
    const rowMap = new Map(clean.rows.map((r) => [r.key, r]));
    const legacyInserts: Array<typeof timetableEntries.$inferInsert> = [];

    for (const c of clean.cells) {
      if (c.cellType !== 'lesson' || !c.subjectId) continue;
      if (c.teacherId) affectedTeacherIds.add(c.teacherId);
      const mergeInfo = mergeLookup.get(`${c.rowKey}::${c.colKey}`);
      if (mergeInfo?.hidden) continue;
      const win = getEffectiveCellTimeWindow(c.rowKey, c.colKey, c, clean.columns, mergeLookup);
      const startRowIdx = clean.rows.findIndex((r) => r.key === c.rowKey);
      const rowSpan = mergeInfo?.merge?.rowSpan ?? 1;
      for (let offset = 0; offset < rowSpan; offset++) {
        const targetRow = clean.rows[startRowIdx + offset] ?? rowMap.get(c.rowKey);
        if (!targetRow || !win) continue;
        legacyInserts.push({
          classId: raw.classId,
          subjectId: c.subjectId,
          teacherId: c.teacherId ?? null,
          dayOfWeek: targetRow.label,
          startTime: win.startTime,
          endTime: win.endTime,
          room: c.room ?? null,
        });
      }
    }
    if (legacyInserts.length > 0) {
      await tx.insert(timetableEntries).values(legacyInserts);
    }

    await tx
      .update(timetableSheets)
      .set({ versionNumber: nextVersion + 1, updatedAt: new Date() })
      .where(and(eq(timetableSheets.classId, raw.classId), eq(timetableSheets.status, 'draft')));

    const classLabel = formatClassLabel(cls.name, cls.arm);
    await tx.insert(notifications).values({
      recipientRole: 'students',
      classId: raw.classId,
      targetClassIdsJson: JSON.stringify([raw.classId]),
      title: `Timetable Published (v${nextVersion}): ${classLabel}`,
      message: `The ${classLabel} class timetable has been published (Version ${nextVersion}). Check your timetable tab for your updated weekly schedule.`,
      createdByUserId: actor.id,
    });

    if (affectedTeacherIds.size > 0) {
      const teacherUsers = await tx
        .select({ id: teachers.id, userId: teachers.userId })
        .from(teachers)
        .where(inArray(teachers.id, Array.from(affectedTeacherIds)));
      if (teacherUsers.length > 0) {
        await tx.insert(notifications).values(
          teacherUsers.map((t) => ({
            recipientUserId: t.userId,
            recipientRole: 'teachers',
            title: `Teaching Timetable Updated: ${classLabel} (v${nextVersion})`,
            message: `The ${classLabel} timetable (Version ${nextVersion}) has been published. Your automatically generated teaching timetable reflects the latest schedule.`,
            createdByUserId: actor.id,
          }))
        );
      }
    }

    await tx.insert(auditLogs).values({
      actorUserId: actor.id,
      actorRole: 'principal',
      action: 'TIMETABLE_PUBLISHED',
      targetType: 'timetable_sheet',
      targetId: String(publishedRow.id),
      details: `Published ${classLabel} timetable Version ${nextVersion} (${legacyInserts.length} scheduled lesson slots).`,
    });

    const publishedDto = await hydrateSheetDto(tx, publishedRow);
    return { publishedSheet: publishedDto, conflicts };
  });
}

export async function restoreTimetableVersionToDraftByPrincipal(
  actor: PortalDbUser,
  sourceSheetId: number
) {
  return withRlsContext(actor.id, 'principal', async (tx) => {
    const [sourceRow] = await tx
      .select()
      .from(timetableSheets)
      .where(eq(timetableSheets.id, sourceSheetId))
      .limit(1);
    if (!sourceRow) throw new PortalHttpError(404, 'Timetable version not found.');

    const hydratedSource = await hydrateSheetDto(tx, sourceRow);
    const { draftRow } = await upsertDraftSheetInTx(
      tx,
      actor.id,
      {
        classId: hydratedSource.classId,
        sessionId: hydratedSource.sessionId,
        termId: hydratedSource.termId,
        title: hydratedSource.title,
        columns: hydratedSource.columns,
        rows: hydratedSource.rows,
        merges: hydratedSource.merges,
        cells: hydratedSource.cells,
        notes: hydratedSource.notes,
      },
      {
        title: hydratedSource.title,
        columns: hydratedSource.columns,
        rows: hydratedSource.rows,
        merges: hydratedSource.merges,
        cells: hydratedSource.cells,
        notes: hydratedSource.notes ?? null,
      }
    );

    await tx.insert(auditLogs).values({
      actorUserId: actor.id,
      actorRole: 'principal',
      action: 'TIMETABLE_VERSION_RESTORED',
      targetType: 'timetable_sheet',
      targetId: String(draftRow.id),
      details: `Restored Version ${sourceRow.versionNumber} into active draft for class #${sourceRow.classId}.`,
    });

    return hydrateSheetDto(tx, draftRow);
  });
}

export async function getTeacherPublishedTimetable(tx: DbTx, teacherId: number): Promise<{
  slots: AutomaticTimetableSlot[];
  days: string[];
}> {
  const publishedSheets = await tx
    .select({
      sheetId: timetableSheets.id,
      classId: timetableSheets.classId,
      className: schoolClasses.name,
      arm: schoolClasses.arm,
      columnsJson: timetableSheets.columnsJson,
      rowsJson: timetableSheets.rowsJson,
      mergesJson: timetableSheets.mergesJson,
    })
    .from(timetableSheets)
    .innerJoin(schoolClasses, eq(timetableSheets.classId, schoolClasses.id))
    .where(eq(timetableSheets.status, 'published'));

  const sheetIds = publishedSheets.map((s) => s.sheetId);
  const teacherCells =
    sheetIds.length > 0
      ? await tx
          .select({
            id: timetableSheetCells.id,
            sheetId: timetableSheetCells.sheetId,
            rowKey: timetableSheetCells.rowKey,
            colKey: timetableSheetCells.colKey,
            cellType: timetableSheetCells.cellType,
            subjectId: timetableSheetCells.subjectId,
            liveSubjectName: subjects.name,
            subjectCode: subjects.code,
            subjectNameSnapshot: timetableSheetCells.subjectNameSnapshot,
            teacherId: timetableSheetCells.teacherId,
            room: timetableSheetCells.room,
            customLabel: timetableSheetCells.customLabel,
            startTimeOverride: timetableSheetCells.startTimeOverride,
            endTimeOverride: timetableSheetCells.endTimeOverride,
          })
          .from(timetableSheetCells)
          .leftJoin(subjects, eq(timetableSheetCells.subjectId, subjects.id))
          .where(
            and(
              inArray(timetableSheetCells.sheetId, sheetIds),
              eq(timetableSheetCells.teacherId, teacherId),
              eq(timetableSheetCells.cellType, 'lesson')
            )
          )
      : [];

  const sheetMeta = new Map(
    publishedSheets.map((s) => {
      const rawCols = parseJsonSafe<any[]>(s.columnsJson, []);
      const rawRows = parseJsonSafe<any[]>(s.rowsJson, []);
      const rawMerges = parseJsonSafe<TimetableMerge[]>(s.mergesJson, []);
      const wasLegacy = isLegacyPeriodsAsRowsSheet(rawCols, rawRows);
      const norm = wasLegacy
        ? transposeLegacyTimetableStructure(rawCols, rawRows, rawMerges, [])
        : {
            columns: rawCols as TimetableColumn[],
            rows: rawRows as TimetableRow[],
            merges: rawMerges,
          };
      return [
        s.sheetId,
        {
          ...s,
          wasLegacy,
          cols: norm.columns,
          colMap: new Map(norm.columns.map((c) => [c.key, c])),
          rows: norm.rows,
          mergeLookup: buildMergeMap(norm.columns, norm.rows, norm.merges),
        },
      ];
    })
  );

  const slots: AutomaticTimetableSlot[] = [];
  const daySet = new Map<string, { label: string; rank: number }>();

  for (const cell of teacherCells) {
    const meta = sheetMeta.get(cell.sheetId);
    if (!meta) continue;
    const effRowKey = meta.wasLegacy ? cell.colKey : cell.rowKey;
    const effColKey = meta.wasLegacy ? cell.rowKey : cell.colKey;

    const mergeInfo = meta.mergeLookup.get(`${effRowKey}::${effColKey}`);
    if (mergeInfo?.hidden) continue;

    const col = meta.colMap.get(effColKey);
    const startRowIdx = meta.rows.findIndex((r) => r.key === effRowKey);
    if (!col || startRowIdx === -1) continue;

    const win = getEffectiveCellTimeWindow(
      effRowKey,
      effColKey,
      {
        rowKey: effRowKey,
        colKey: effColKey,
        cellType: 'lesson',
        subjectId: cell.subjectId,
        teacherId: cell.teacherId,
        startTimeOverride: cell.startTimeOverride,
        endTimeOverride: cell.endTimeOverride,
      },
      meta.cols,
      meta.mergeLookup
    );
    if (!win) continue;

    const colSpan = mergeInfo?.merge?.colSpan ?? 1;
    const startColIdx = meta.cols.findIndex((c) => c.key === effColKey);
    const endCol =
      colSpan > 1 && startColIdx !== -1
        ? meta.cols[Math.min(meta.cols.length - 1, startColIdx + colSpan - 1)]
        : null;
    const periodLabel =
      endCol && endCol.key !== col.key ? `${col.label} – ${endCol.label}` : col.label;

    const rowSpan = mergeInfo?.merge?.rowSpan ?? 1;
    for (let offset = 0; offset < rowSpan; offset++) {
      const row = meta.rows[startRowIdx + offset];
      if (!row) continue;
      const rank = getDaySortRank(row.label, row.order);
      daySet.set(normalizeDayMatchKey(row.label), { label: row.label, rank });
      slots.push({
        id: `${cell.id}-${row.key}`,
        sheetId: cell.sheetId,
        classId: meta.classId,
        className: meta.className,
        arm: meta.arm,
        subjectId: cell.subjectId,
        subjectName: cell.liveSubjectName ?? cell.subjectNameSnapshot ?? 'Subject',
        subjectCode: cell.subjectCode ?? null,
        teacherId,
        teacherName: null,
        dayOfWeek: row.label,
        dayOrder: rank,
        periodLabel,
        startTime: win.startTime,
        endTime: win.endTime,
        room: cell.room,
        cellType: 'lesson',
        customLabel: cell.customLabel,
      });
    }
  }

  // Fallback for legacy timetable_entries if a class hasn't published a spreadsheet sheet yet
  const classesWithSheets = new Set(publishedSheets.map((s) => s.classId));
  const legacyRows = await tx
    .select({
      id: timetableEntries.id,
      classId: timetableEntries.classId,
      className: schoolClasses.name,
      arm: schoolClasses.arm,
      subjectId: timetableEntries.subjectId,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      dayOfWeek: timetableEntries.dayOfWeek,
      startTime: timetableEntries.startTime,
      endTime: timetableEntries.endTime,
      room: timetableEntries.room,
    })
    .from(timetableEntries)
    .innerJoin(schoolClasses, eq(timetableEntries.classId, schoolClasses.id))
    .innerJoin(subjects, eq(timetableEntries.subjectId, subjects.id))
    .where(eq(timetableEntries.teacherId, teacherId));

  for (const le of legacyRows) {
    if (classesWithSheets.has(le.classId)) continue;
    const rank = getDaySortRank(le.dayOfWeek, 99);
    daySet.set(normalizeDayMatchKey(le.dayOfWeek), { label: le.dayOfWeek, rank });
    slots.push({
      id: `legacy-${le.id}`,
      sheetId: 0,
      classId: le.classId,
      className: le.className,
      arm: le.arm,
      subjectId: le.subjectId,
      subjectName: le.subjectName,
      subjectCode: le.subjectCode,
      teacherId,
      teacherName: null,
      dayOfWeek: le.dayOfWeek,
      dayOrder: rank,
      periodLabel: 'Period',
      startTime: le.startTime,
      endTime: le.endTime,
      room: le.room,
      cellType: 'lesson',
    });
  }

  slots.sort((a, b) => {
    if (a.dayOrder !== b.dayOrder) return a.dayOrder - b.dayOrder;
    const aMin = parseHhmmMinutes(a.startTime) ?? 0;
    const bMin = parseHhmmMinutes(b.startTime) ?? 0;
    return aMin - bMin;
  });

  const days = Array.from(daySet.values())
    .sort((a, b) => a.rank - b.rank)
    .map((d) => d.label);

  return { slots, days };
}

export async function getStudentPublishedTimetable(
  tx: DbTx,
  classId: number
): Promise<{
  sheet: TimetableSheetDTO | null;
  slots: AutomaticTimetableSlot[];
}> {
  const [publishedRow] = await tx
    .select()
    .from(timetableSheets)
    .where(and(eq(timetableSheets.classId, classId), eq(timetableSheets.status, 'published')))
    .orderBy(desc(timetableSheets.versionNumber))
    .limit(1);

  if (publishedRow) {
    const sheet = await hydrateSheetDto(tx, publishedRow);
    const mergeLookup = buildMergeMap(sheet.columns, sheet.rows, sheet.merges);
    const colMap = new Map(sheet.columns.map((c) => [c.key, c]));

    const slots: AutomaticTimetableSlot[] = [];
    for (const c of sheet.cells) {
      if (c.cellType !== 'lesson') continue;
      const mergeInfo = mergeLookup.get(`${c.rowKey}::${c.colKey}`);
      if (mergeInfo?.hidden) continue;
      const col = colMap.get(c.colKey);
      const startRowIdx = sheet.rows.findIndex((r) => r.key === c.rowKey);
      if (!col || startRowIdx === -1) continue;
      const win = getEffectiveCellTimeWindow(c.rowKey, c.colKey, c, sheet.columns, mergeLookup);
      if (!win) continue;

      const colSpan = mergeInfo?.merge?.colSpan ?? 1;
      const startColIdx = sheet.columns.findIndex((cc) => cc.key === c.colKey);
      const endCol =
        colSpan > 1 && startColIdx !== -1
          ? sheet.columns[Math.min(sheet.columns.length - 1, startColIdx + colSpan - 1)]
          : null;
      const periodLabel =
        endCol && endCol.key !== col.key ? `${col.label} – ${endCol.label}` : col.label;

      const rowSpan = mergeInfo?.merge?.rowSpan ?? 1;
      for (let offset = 0; offset < rowSpan; offset++) {
        const row = sheet.rows[startRowIdx + offset];
        if (!row) continue;
        slots.push({
          id: `${publishedRow.id}-${row.key}-${c.colKey}`,
          sheetId: publishedRow.id,
          classId,
          className: sheet.className || '',
          arm: sheet.arm || '',
          subjectId: c.subjectId,
          subjectName: c.subjectName || 'Subject',
          subjectCode: c.subjectCode || null,
          teacherId: c.teacherId,
          teacherName: c.teacherName || null,
          dayOfWeek: row.label,
          dayOrder: getDaySortRank(row.label, row.order),
          periodLabel,
          startTime: win.startTime,
          endTime: win.endTime,
          room: c.room || null,
          cellType: 'lesson',
          customLabel: c.customLabel || null,
        });
      }
    }

    slots.sort((a, b) => {
      if (a.dayOrder !== b.dayOrder) return a.dayOrder - b.dayOrder;
      return (parseHhmmMinutes(a.startTime) ?? 0) - (parseHhmmMinutes(b.startTime) ?? 0);
    });
    return { sheet, slots };
  }

  // Fallback to legacy timetable_entries if no spreadsheet published yet
  const legacyRows = await tx
    .select({
      id: timetableEntries.id,
      subjectId: timetableEntries.subjectId,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      teacherId: timetableEntries.teacherId,
      teacherName: sql<string | null>`CASE WHEN ${teachers.id} IS NOT NULL THEN ${teachers.firstName} || ' ' || ${teachers.lastName} ELSE NULL END`,
      dayOfWeek: timetableEntries.dayOfWeek,
      startTime: timetableEntries.startTime,
      endTime: timetableEntries.endTime,
      room: timetableEntries.room,
    })
    .from(timetableEntries)
    .innerJoin(subjects, eq(timetableEntries.subjectId, subjects.id))
    .leftJoin(teachers, eq(timetableEntries.teacherId, teachers.id))
    .where(eq(timetableEntries.classId, classId))
    .orderBy(asc(timetableEntries.dayOfWeek), asc(timetableEntries.startTime));

  return {
    sheet: null,
    slots: legacyRows.map((le) => ({
      id: `legacy-${le.id}`,
      sheetId: 0,
      classId,
      className: '',
      arm: '',
      subjectId: le.subjectId,
      subjectName: le.subjectName,
      subjectCode: le.subjectCode,
      teacherId: le.teacherId,
      teacherName: le.teacherName,
      dayOfWeek: le.dayOfWeek,
      dayOrder: getDaySortRank(le.dayOfWeek, 99),
      periodLabel: 'Period',
      startTime: le.startTime,
      endTime: le.endTime,
      room: le.room,
      cellType: 'lesson',
    })),
  };
}
