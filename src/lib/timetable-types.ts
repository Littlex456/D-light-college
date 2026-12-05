export type TimetableColumnType = 'lesson' | 'break' | 'assembly' | 'lunch' | 'activity';
export type TimetableRowType = TimetableColumnType;
export type TimetableCellType = 'empty' | 'lesson' | 'break' | 'assembly' | 'lunch' | 'activity';

/** Horizontal column = Period / Time Slot */
export interface TimetableColumn {
  key: string;
  label: string;
  colType: TimetableColumnType;
  startTime: string;
  endTime: string;
  order: number;
}

/** Vertical row = Day (e.g. Monday, Tuesday, ... or custom label) */
export interface TimetableRow {
  key: string;
  label: string;
  order: number;
}

export interface TimetableMerge {
  id: string;
  startRowKey: string;
  startColKey: string;
  rowSpan: number;
  colSpan: number;
}

export interface TimetableCellData {
  rowKey: string;
  colKey: string;
  cellType: TimetableCellType;
  subjectId: number | null;
  subjectName?: string | null;
  subjectCode?: string | null;
  teacherId: number | null;
  teacherName?: string | null;
  room?: string | null;
  customLabel?: string | null;
  startTimeOverride?: string | null;
  endTimeOverride?: string | null;
  bgColor?: string | null;
}

export interface TimetableSheetDTO {
  id: number | null;
  classId: number;
  className?: string;
  arm?: string;
  sessionId: number | null;
  sessionName?: string | null;
  termId: number | null;
  termName?: string | null;
  title: string;
  status: 'draft' | 'published' | 'archived';
  versionNumber: number;
  isDraft: boolean;
  columns: TimetableColumn[];
  rows: TimetableRow[];
  merges: TimetableMerge[];
  cells: TimetableCellData[];
  notes?: string | null;
  publishedAt?: string | null;
  updatedAt?: string | null;
}

export type TimetableConflictCode =
  | 'TEACHER_DOUBLE_BOOKING'
  | 'CLASS_DOUBLE_BOOKING'
  | 'INVALID_SUBJECT'
  | 'INVALID_TEACHER'
  | 'TIME_OVERLAP'
  | 'INVALID_TIME'
  | 'ROOM_CONFLICT';

export interface TimetableConflict {
  id: string;
  severity: 'error' | 'warning';
  code: TimetableConflictCode;
  rowKey: string;
  colKey: string;
  message: string;
}

export interface AutomaticTimetableSlot {
  id: string;
  sheetId: number;
  classId: number;
  className: string;
  arm: string;
  subjectId: number | null;
  subjectName: string;
  subjectCode?: string | null;
  teacherId: number | null;
  teacherName: string | null;
  dayOfWeek: string;
  dayOrder: number;
  periodLabel: string;
  startTime: string;
  endTime: string;
  room: string | null;
  cellType: TimetableCellType;
  customLabel?: string | null;
}

export const DAY_NAME_ALIASES: Record<string, string> = {
  mon: 'monday',
  monday: 'monday',
  tue: 'tuesday',
  tues: 'tuesday',
  tuesday: 'tuesday',
  wed: 'wednesday',
  weds: 'wednesday',
  wednesday: 'wednesday',
  thu: 'thursday',
  thur: 'thursday',
  thurs: 'thursday',
  thursday: 'thursday',
  fri: 'friday',
  friday: 'friday',
  sat: 'saturday',
  saturday: 'saturday',
  sun: 'sunday',
  sunday: 'sunday',
};

export function normalizeDayMatchKey(label: string): string {
  const cleaned = String(label || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return DAY_NAME_ALIASES[cleaned] || cleaned;
}

export function parseHhmmMinutes(hhmm: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || '').trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function computeDurationMinutes(startTime: string, endTime: string): number {
  const s = parseHhmmMinutes(startTime);
  const e = parseHhmmMinutes(endTime);
  if (s === null || e === null || e <= s) return 0;
  return e - s;
}

export function formatDurationLabel(startTime: string, endTime: string): string {
  const mins = computeDurationMinutes(startTime, endTime);
  return mins > 0 ? `${mins}m` : '';
}

/**
 * Mandatory spreadsheet orientation:
 * - Days vertically as rows (Monday .. Friday)
 * - Periods / time slots horizontally as columns (Assembly, Period 1 .. Break .. Period 8)
 */
export function createDefaultTimetableTemplate(classLabel: string): {
  title: string;
  columns: TimetableColumn[];
  rows: TimetableRow[];
  merges: TimetableMerge[];
  cells: TimetableCellData[];
} {
  const rows: TimetableRow[] = [
    { key: 'row_mon', label: 'Monday', order: 0 },
    { key: 'row_tue', label: 'Tuesday', order: 1 },
    { key: 'row_wed', label: 'Wednesday', order: 2 },
    { key: 'row_thu', label: 'Thursday', order: 3 },
    { key: 'row_fri', label: 'Friday', order: 4 },
  ];

  const columns: TimetableColumn[] = [
    {
      key: 'col_assembly',
      label: 'Assembly',
      colType: 'assembly',
      startTime: '07:45',
      endTime: '08:00',
      order: 0,
    },
    {
      key: 'col_p1',
      label: 'Period 1',
      colType: 'lesson',
      startTime: '08:00',
      endTime: '08:40',
      order: 1,
    },
    {
      key: 'col_p2',
      label: 'Period 2',
      colType: 'lesson',
      startTime: '08:40',
      endTime: '09:20',
      order: 2,
    },
    {
      key: 'col_p3',
      label: 'Period 3',
      colType: 'lesson',
      startTime: '09:20',
      endTime: '10:00',
      order: 3,
    },
    {
      key: 'col_break1',
      label: 'Short Break',
      colType: 'break',
      startTime: '10:00',
      endTime: '10:20',
      order: 4,
    },
    {
      key: 'col_p4',
      label: 'Period 4',
      colType: 'lesson',
      startTime: '10:20',
      endTime: '11:00',
      order: 5,
    },
    {
      key: 'col_p5',
      label: 'Period 5',
      colType: 'lesson',
      startTime: '11:00',
      endTime: '11:40',
      order: 6,
    },
    {
      key: 'col_p6',
      label: 'Period 6',
      colType: 'lesson',
      startTime: '11:40',
      endTime: '12:20',
      order: 7,
    },
    {
      key: 'col_lunch',
      label: 'Lunch Break',
      colType: 'lunch',
      startTime: '12:20',
      endTime: '13:00',
      order: 8,
    },
    {
      key: 'col_p7',
      label: 'Period 7',
      colType: 'lesson',
      startTime: '13:00',
      endTime: '13:40',
      order: 9,
    },
    {
      key: 'col_p8',
      label: 'Period 8',
      colType: 'lesson',
      startTime: '13:40',
      endTime: '14:20',
      order: 10,
    },
  ];

  // Assembly, Short Break, and Lunch Break span vertically down across all 5 weekdays
  const merges: TimetableMerge[] = [
    {
      id: 'merge_assembly',
      startRowKey: 'row_mon',
      startColKey: 'col_assembly',
      rowSpan: 5,
      colSpan: 1,
    },
    {
      id: 'merge_break1',
      startRowKey: 'row_mon',
      startColKey: 'col_break1',
      rowSpan: 5,
      colSpan: 1,
    },
    {
      id: 'merge_lunch',
      startRowKey: 'row_mon',
      startColKey: 'col_lunch',
      rowSpan: 5,
      colSpan: 1,
    },
  ];

  const cells: TimetableCellData[] = [
    {
      rowKey: 'row_mon',
      colKey: 'col_assembly',
      cellType: 'assembly',
      subjectId: null,
      teacherId: null,
      customLabel: 'Morning Assembly & Devotion',
      bgColor: 'amber',
    },
    {
      rowKey: 'row_mon',
      colKey: 'col_break1',
      cellType: 'break',
      subjectId: null,
      teacherId: null,
      customLabel: 'Short Break',
      bgColor: 'amber',
    },
    {
      rowKey: 'row_mon',
      colKey: 'col_lunch',
      cellType: 'lunch',
      subjectId: null,
      teacherId: null,
      customLabel: 'Lunch & Midday Recess',
      bgColor: 'emerald',
    },
  ];

  return {
    title: `${classLabel} Weekly Timetable`,
    columns,
    rows,
    merges,
    cells,
  };
}

export function isLegacyPeriodsAsRowsSheet(
  rawColumns: any[],
  rawRows: any[]
): boolean {
  if (!Array.isArray(rawColumns) || !Array.isArray(rawRows) || rawColumns.length === 0 || rawRows.length === 0) {
    return false;
  }
  const colsHaveTimes = rawColumns.some((c) => typeof c?.startTime === 'string' && c.startTime.length > 0);
  const rowsHaveTimes = rawRows.some((r) => typeof r?.startTime === 'string' && r.startTime.length > 0);
  return !colsHaveTimes && rowsHaveTimes;
}

export function transposeLegacyTimetableStructure<TCell extends { rowKey: string; colKey: string }>(
  rawColumns: any[],
  rawRows: any[],
  rawMerges: TimetableMerge[],
  rawCells: TCell[]
): {
  columns: TimetableColumn[];
  rows: TimetableRow[];
  merges: TimetableMerge[];
  cells: TCell[];
} {
  const columns: TimetableColumn[] = rawRows.map((r, idx) => ({
    key: String(r?.key || `col_${idx + 1}`),
    label: String(r?.label || `Period ${idx + 1}`),
    colType: (r?.rowType as TimetableColumnType) || 'lesson',
    startTime: String(r?.startTime || '08:00'),
    endTime: String(r?.endTime || '08:40'),
    order: idx,
  }));

  const rows: TimetableRow[] = rawColumns.map((c, idx) => ({
    key: String(c?.key || `row_${idx + 1}`),
    label: String(c?.label || `Day ${idx + 1}`),
    order: idx,
  }));

  const merges: TimetableMerge[] = (rawMerges || []).map((m) => ({
    id: m.id,
    startRowKey: m.startColKey,
    startColKey: m.startRowKey,
    rowSpan: Math.max(1, Number(m.colSpan) || 1),
    colSpan: Math.max(1, Number(m.rowSpan) || 1),
  }));

  const cells: TCell[] = (rawCells || []).map((c) => ({
    ...c,
    rowKey: c.colKey,
    colKey: c.rowKey,
  }));

  return { columns, rows, merges, cells };
}

export function getExcelColLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export interface MergeLookupResult {
  hidden: boolean;
  merge: TimetableMerge | null;
  masterRowKey: string;
  masterColKey: string;
}

export function buildMergeMap(
  columns: TimetableColumn[],
  rows: TimetableRow[],
  merges: TimetableMerge[]
): Map<string, MergeLookupResult> {
  const rowIdxMap = new Map(rows.map((r, i) => [r.key, i]));
  const colIdxMap = new Map(columns.map((c, i) => [c.key, i]));
  const map = new Map<string, MergeLookupResult>();

  for (const m of merges) {
    const startR = rowIdxMap.get(m.startRowKey);
    const startC = colIdxMap.get(m.startColKey);
    if (startR === undefined || startC === undefined) continue;
    const rowSpan = Math.max(1, Math.min(m.rowSpan, rows.length - startR));
    const colSpan = Math.max(1, Math.min(m.colSpan, columns.length - startC));
    const normalizedMerge: TimetableMerge = { ...m, rowSpan, colSpan };

    for (let r = startR; r < startR + rowSpan; r++) {
      for (let c = startC; c < startC + colSpan; c++) {
        const rk = rows[r].key;
        const ck = columns[c].key;
        const isMaster = r === startR && c === startC;
        map.set(`${rk}::${ck}`, {
          hidden: !isMaster,
          merge: isMaster ? normalizedMerge : null,
          masterRowKey: m.startRowKey,
          masterColKey: m.startColKey,
        });
      }
    }
  }
  return map;
}

export function getEffectiveCellTimeWindow(
  rowKey: string,
  colKey: string,
  cell: TimetableCellData | undefined,
  columns: TimetableColumn[],
  mergeLookup: Map<string, MergeLookupResult>
): { startTime: string; endTime: string } | null {
  const colIdxMap = new Map(columns.map((c, i) => [c.key, i]));
  const col = columns.find((c) => c.key === colKey);
  if (!col) return null;

  const startTime = (cell?.startTimeOverride || '').trim() || col.startTime;
  let endTime = (cell?.endTimeOverride || '').trim() || col.endTime;

  const mergeInfo = mergeLookup.get(`${rowKey}::${colKey}`);
  if (mergeInfo?.merge && mergeInfo.merge.colSpan > 1 && !cell?.endTimeOverride) {
    const startIdx = colIdxMap.get(colKey);
    if (startIdx !== undefined) {
      const endCol = columns[Math.min(columns.length - 1, startIdx + mergeInfo.merge.colSpan - 1)];
      if (endCol) {
        endTime = endCol.endTime;
      }
    }
  }

  return { startTime, endTime };
}
