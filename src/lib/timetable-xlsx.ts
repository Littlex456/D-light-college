import ExcelJS from 'exceljs';
import { formatHHMMTo12h } from './time-utils.ts';
import {
  AutomaticTimetableSlot,
  TimetableCellData,
  TimetableCellType,
  TimetableColumn,
  TimetableColumnType,
  TimetableMerge,
  TimetableRow,
  TimetableSheetDTO,
  buildMergeMap,
  computeDurationMinutes,
  getEffectiveCellTimeWindow,
  isLegacyPeriodsAsRowsSheet,
  normalizeDayMatchKey,
  transposeLegacyTimetableStructure,
} from './timetable-types.ts';

export interface ImportDiagnostic {
  severity: 'error' | 'warning' | 'info';
  rowKey?: string;
  colKey?: string;
  message: string;
}

export interface ParsedExcelTimetablePreview {
  sheetName: string;
  sheetNames: string[];
  columns: TimetableColumn[];
  rows: TimetableRow[];
  merges: TimetableMerge[];
  cells: TimetableCellData[];
  diagnostics: ImportDiagnostic[];
}

function cellTextFromExcel(cellValue: ExcelJS.CellValue): string {
  if (cellValue === null || cellValue === undefined) return '';
  if (typeof cellValue === 'string') return cellValue.trim();
  if (typeof cellValue === 'number' || typeof cellValue === 'boolean') return String(cellValue);
  if (cellValue instanceof Date) {
    const hh = String(cellValue.getUTCHours()).padStart(2, '0');
    const mm = String(cellValue.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }
  if (typeof cellValue === 'object') {
    if ('richText' in cellValue && Array.isArray(cellValue.richText)) {
      return cellValue.richText.map((part) => part.text).join('').trim();
    }
    if ('result' in cellValue) {
      return cellTextFromExcel(cellValue.result as ExcelJS.CellValue);
    }
    if ('text' in cellValue && typeof cellValue.text === 'string') {
      return cellValue.text.trim();
    }
  }
  return '';
}

function parseExcelColRef(ref: string): { row: number; col: number } | null {
  const m = /^([A-Z]+)(\d+)$/i.exec(ref.trim());
  if (!m) return null;
  const letters = m[1].toUpperCase();
  const row = Number(m[2]);
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return { row, col };
}

function parseTimeToken(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase();
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(cleaned);
  if (!match) return null;
  let hour = Number(match[1]);
  const min = Number(match[2] ?? '0');
  const meridiem = match[3];
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  if (hour < 0 || hour > 23 || min < 0 || min > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function parseTimeRangeText(text: string): { startTime: string; endTime: string } | null {
  const normalized = text.replace(/[–—]/g, '-');
  const match =
    /(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i.exec(
      normalized
    );
  if (!match) return null;
  const startTime = parseTimeToken(match[1]);
  const endTime = parseTimeToken(match[2]);
  if (!startTime || !endTime) return null;
  return { startTime, endTime };
}

function detectSpecialActivityType(text: string): TimetableColumnType | null {
  const lower = text.trim().toLowerCase();
  if (!lower) return null;
  if (/\b(assembly|devotion|morning\s+talk)\b/.test(lower)) return 'assembly';
  if (/\b(lunch|midday|dining)\b/.test(lower)) return 'lunch';
  if (/\b(break|recess)\b/.test(lower)) return 'break';
  if (/\b(sports|club|prep|activity|library|co-curricular)\b/.test(lower)) return 'activity';
  return null;
}

const KNOWN_DAY_WORDS = new Set([
  'monday',
  'mon',
  'tuesday',
  'tue',
  'tues',
  'wednesday',
  'wed',
  'thursday',
  'thu',
  'thur',
  'thurs',
  'friday',
  'fri',
  'saturday',
  'sat',
  'sunday',
  'sun',
]);

export async function buildClassTimetableXlsxBuffer(
  sheet: TimetableSheetDTO,
  schoolName = "D'Light College"
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = schoolName;
  workbook.created = new Date();

  const safeSheetTitle =
    (sheet.className || sheet.title || 'Timetable')
      .replace(/[\\/*?:[\]]/g, '')
      .slice(0, 31) || 'Timetable';

  const ws = workbook.addWorksheet(safeSheetTitle, {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 4 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
  });

  const totalCols = 1 + Math.max(1, sheet.columns.length);
  const endColLetter = ws.getColumn(totalCols).letter;

  // Row 1: School Banner
  ws.mergeCells(`A1:${endColLetter}1`);
  const bannerCell = ws.getCell('A1');
  bannerCell.value = `${schoolName.toUpperCase()} — CLASS TIMETABLE`;
  bannerCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFAF7F0' } };
  bannerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F213E' } };
  bannerCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  // Row 2: Subtitle & Version
  ws.mergeCells(`A2:${endColLetter}2`);
  const metaCell = ws.getCell('A2');
  const statusTag = sheet.status === 'published' ? `Published v${sheet.versionNumber}` : 'Draft';
  const termInfo = [sheet.sessionName, sheet.termName].filter(Boolean).join(' · ');
  metaCell.value = `${sheet.title}${termInfo ? `  |  ${termInfo}` : ''}  |  ${statusTag}`;
  metaCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF0F213E' } };
  metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFAF7F0' } };
  metaCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 20;

  ws.getRow(3).height = 8;

  // Row 4: Table Headers (Day in Col A, Periods horizontally across Columns B..)
  const headerRow = ws.getRow(4);
  headerRow.height = 38;

  const dayHeader = headerRow.getCell(1);
  dayHeader.value = 'Day';
  dayHeader.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F213E' } };
  dayHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9DFC8' } };
  dayHeader.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  dayHeader.border = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'medium', color: { argb: 'FF0F213E' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };
  ws.getColumn(1).width = 16;

  sheet.columns.forEach((col, cIdx) => {
    const cell = headerRow.getCell(2 + cIdx);
    const durMins = computeDurationMinutes(col.startTime, col.endTime);
    const timeStr = `${formatHHMMTo12h(col.startTime)} – ${formatHHMMTo12h(col.endTime)}`;
    cell.value = `${col.label}\n${timeStr}${durMins ? ` (${durMins}m)` : ''}`;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F213E' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: {
        argb:
          col.colType === 'lunch'
            ? 'FFDCFCE7'
            : col.colType !== 'lesson'
              ? 'FFFEF3C7'
              : 'FFE9DFC8',
      },
    };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = { ...dayHeader.border };
    ws.getColumn(2 + cIdx).width = 22;
  });

  const cellMap = new Map(sheet.cells.map((c) => [`${c.rowKey}::${c.colKey}`, c]));
  const mergeLookup = buildMergeMap(sheet.columns, sheet.rows, sheet.merges);
  const startDataRow = 5;

  sheet.rows.forEach((row, rIdx) => {
    const excelRowIdx = startDataRow + rIdx;
    const xlRow = ws.getRow(excelRowIdx);

    const dCell = xlRow.getCell(1);
    dCell.value = row.label;
    dCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F213E' } };
    dCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    dCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    dCell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };

    let maxLines = 2;

    sheet.columns.forEach((col, cIdx) => {
      const excelColIdx = 2 + cIdx;
      const mergeInfo = mergeLookup.get(`${row.key}::${col.key}`);
      const xlCell = xlRow.getCell(excelColIdx);

      xlCell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };

      if (mergeInfo?.hidden) {
        return;
      }

      const dataCell = cellMap.get(`${row.key}::${col.key}`);
      const effectiveType: TimetableCellType =
        dataCell?.cellType ?? (col.colType !== 'lesson' ? col.colType : 'empty');

      if (
        effectiveType === 'break' ||
        effectiveType === 'assembly' ||
        effectiveType === 'lunch' ||
        effectiveType === 'activity'
      ) {
        const label = dataCell?.customLabel || col.label;
        xlCell.value = label;
        xlCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF78350F' } };
        xlCell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: {
            argb:
              effectiveType === 'lunch'
                ? 'FFDCFCE7'
                : effectiveType === 'activity'
                  ? 'FFEFF6FF'
                  : 'FFFEF3C7',
          },
        };
        xlCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      } else if (effectiveType === 'lesson' && dataCell && (dataCell.subjectName || dataCell.subjectId)) {
        const lines: string[] = [];
        if (dataCell.subjectName) lines.push(dataCell.subjectName);
        if (dataCell.teacherName) lines.push(dataCell.teacherName);
        if (dataCell.room) lines.push(`Room: ${dataCell.room}`);
        if (dataCell.startTimeOverride && dataCell.endTimeOverride) {
          lines.push(
            `(${formatHHMMTo12h(dataCell.startTimeOverride)} – ${formatHHMMTo12h(dataCell.endTimeOverride)})`
          );
        }
        maxLines = Math.max(maxLines, lines.length);
        xlCell.value = lines.join('\n');
        xlCell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        xlCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
        xlCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      } else {
        xlCell.value = '';
        xlCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFAFAFA' } };
      }
    });

    xlRow.height = Math.max(34, maxLines * 15 + 10);
  });

  // Apply Excel horizontal and vertical cell merges
  for (const m of sheet.merges) {
    const rIdx = sheet.rows.findIndex((r) => r.key === m.startRowKey);
    const cIdx = sheet.columns.findIndex((c) => c.key === m.startColKey);
    if (rIdx === -1 || cIdx === -1) continue;
    const top = startDataRow + rIdx;
    const left = 2 + cIdx;
    const bottom = Math.min(startDataRow + sheet.rows.length - 1, top + m.rowSpan - 1);
    const right = Math.min(1 + sheet.columns.length, left + m.colSpan - 1);
    if (bottom > top || right > left) {
      ws.mergeCells(top, left, bottom, right);
    }
  }

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}

export async function buildTeacherTimetableXlsxBuffer(
  teacherName: string,
  daysArg: string[],
  slots: AutomaticTimetableSlot[],
  schoolName = "D'Light College"
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = schoolName;

  const days =
    daysArg.length > 0 ? daysArg : Array.from(new Set(slots.map((s) => s.dayOfWeek)));

  const timeWindowMap = new Map<
    string,
    { key: string; label: string; startTime: string; endTime: string }
  >();
  for (const s of slots) {
    const key = `${s.startTime}-${s.endTime}`;
    if (!timeWindowMap.has(key)) {
      timeWindowMap.set(key, {
        key,
        label: s.periodLabel || 'Lesson',
        startTime: s.startTime,
        endTime: s.endTime,
      });
    }
  }
  const timeWindows = Array.from(timeWindowMap.values()).sort((a, b) =>
    a.startTime.localeCompare(b.startTime)
  );

  const ws = workbook.addWorksheet('Teaching Timetable', {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 3 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
  });

  const totalCols = Math.max(2, 1 + timeWindows.length);
  const endColLetter = ws.getColumn(totalCols).letter;

  ws.mergeCells(`A1:${endColLetter}1`);
  const titleCell = ws.getCell('A1');
  titleCell.value = `${schoolName.toUpperCase()} — TEACHING TIMETABLE (${teacherName})`;
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFAF7F0' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F213E' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  // Row 3: Header (Day on left, Time Slots / Periods horizontally)
  const header = ws.getRow(3);
  header.height = 36;
  const dayH = header.getCell(1);
  dayH.value = 'Day';
  dayH.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F213E' } };
  dayH.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9DFC8' } };
  dayH.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getColumn(1).width = 16;

  timeWindows.forEach((win, idx) => {
    const cell = header.getCell(2 + idx);
    cell.value = `${win.label}\n${formatHHMMTo12h(win.startTime)} – ${formatHHMMTo12h(win.endTime)}`;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F213E' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9DFC8' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    ws.getColumn(2 + idx).width = 22;
  });

  days.forEach((day, rIdx) => {
    const row = ws.getRow(4 + rIdx);
    const dCell = row.getCell(1);
    dCell.value = day;
    dCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F213E' } };
    dCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    dCell.alignment = { horizontal: 'left', vertical: 'middle' };

    timeWindows.forEach((win, cIdx) => {
      const matches = slots.filter(
        (s) => s.dayOfWeek === day && `${s.startTime}-${s.endTime}` === win.key
      );
      const cell = row.getCell(2 + cIdx);
      if (matches.length > 0) {
        cell.value = matches
          .map((m) => {
            const cls = m.arm ? `${m.className} (${m.arm})` : m.className;
            return [m.subjectName, cls, m.room ? `Room: ${m.room}` : ''].filter(Boolean).join('\n');
          })
          .join('\n---\n');
      } else {
        cell.value = '';
      }
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
    row.height = 44;
  });

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}

export async function parseTimetableXlsxBuffer(
  buffer: Buffer,
  options: {
    sheetIndex?: number;
    configuredSubjects: Array<{ subjectId: number; subjectName: string; subjectCode: string }>;
    assignedTeachers: Array<{
      subjectId: number;
      teacherId: number;
      teacherName: string;
      teacherCode: string;
    }>;
  }
): Promise<ParsedExcelTimetablePreview> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);

  if (workbook.worksheets.length === 0) {
    throw new Error('The uploaded Excel workbook contains no worksheets.');
  }

  const sheetNames = workbook.worksheets.map((ws) => ws.name);
  const idx =
    options.sheetIndex !== undefined &&
    options.sheetIndex >= 0 &&
    options.sheetIndex < workbook.worksheets.length
      ? options.sheetIndex
      : 0;
  const ws = workbook.worksheets[idx];
  const diagnostics: ImportDiagnostic[] = [];

  // Build merge lookup from Excel model
  const excelMergeMaster = new Map<
    string,
    { masterRow: number; masterCol: number; rowSpan: number; colSpan: number }
  >();
  const rawMerges: string[] = Array.isArray(ws.model?.merges) ? ws.model.merges : [];
  for (const rangeStr of rawMerges) {
    const [startRef, endRef] = String(rangeStr).split(':');
    const s = parseExcelColRef(startRef || '');
    const e = parseExcelColRef(endRef || '');
    if (!s || !e) continue;
    const rowSpan = e.row - s.row + 1;
    const colSpan = e.col - s.col + 1;
    for (let r = s.row; r <= e.row; r++) {
      for (let c = s.col; c <= e.col; c++) {
        excelMergeMaster.set(`${r}:${c}`, {
          masterRow: s.row,
          masterCol: s.col,
          rowSpan,
          colSpan,
        });
      }
    }
  }

  // Subject lookup map
  const subjectLookup = new Map<string, { subjectId: number; subjectName: string }>();
  for (const s of options.configuredSubjects) {
    subjectLookup.set(s.subjectName.trim().toLowerCase(), {
      subjectId: s.subjectId,
      subjectName: s.subjectName,
    });
    subjectLookup.set(s.subjectCode.trim().toLowerCase(), {
      subjectId: s.subjectId,
      subjectName: s.subjectName,
    });
  }

  const maxScanRow = Math.min(12, ws.rowCount || 12);
  const maxColScan = Math.min(25, ws.columnCount || 25);

  // Detect whether workbook is Days-as-Rows (new canonical) OR Legacy Days-as-Columns
  let daysAsRowsHeaderIdx = -1;
  let daysAsRowsScore = -1;
  let legacyHeaderIdx = -1;
  let legacyScore = -1;

  for (let r = 1; r <= maxScanRow; r++) {
    const row = ws.getRow(r);
    let legacyDayHits = 0;
    let periodColHits = 0;
    let firstColDayLabel = false;

    for (let c = 1; c <= maxColScan; c++) {
      const txt = cellTextFromExcel(row.getCell(c).value).toLowerCase();
      if (!txt) continue;
      if (KNOWN_DAY_WORDS.has(txt)) {
        legacyDayHits += 3;
      }
      if (/^day$/.test(txt) && c <= 2) {
        periodColHits += 4;
      }
      if (parseTimeRangeText(txt) || /^(period|p\d+|break|short break|lunch|assembly)/.test(txt)) {
        periodColHits += 2;
      }
    }

    // Also inspect vertical Day column entries immediately below row r
    let verticalDaysCount = 0;
    for (let dr = r + 1; dr <= Math.min(r + 8, ws.rowCount); dr++) {
      const col1Txt = cellTextFromExcel(ws.getRow(dr).getCell(1).value).toLowerCase();
      if (KNOWN_DAY_WORDS.has(col1Txt)) verticalDaysCount += 1;
    }
    if (verticalDaysCount >= 2) firstColDayLabel = true;

    const dRowsScore = periodColHits + (firstColDayLabel ? verticalDaysCount * 3 : 0);
    if (dRowsScore > daysAsRowsScore && (periodColHits >= 4 || (firstColDayLabel && periodColHits >= 2))) {
      daysAsRowsScore = dRowsScore;
      daysAsRowsHeaderIdx = r;
    }

    if (legacyDayHits > legacyScore && legacyDayHits >= 6) {
      legacyScore = legacyDayHits;
      legacyHeaderIdx = r;
    }
  }

  // Case A: Canonical Days-as-Rows, Periods-as-Columns Excel sheet
  if (daysAsRowsHeaderIdx !== -1 && daysAsRowsScore >= legacyScore) {
    const headerRow = ws.getRow(daysAsRowsHeaderIdx);
    let dayColNum = 1;
    const periodColsRaw: Array<{
      colNum: number;
      label: string;
      colType: TimetableColumnType;
      startTime: string;
      endTime: string;
    }> = [];

    let fallbackMinuteCursor = 8 * 60;
    for (let c = 1; c <= maxColScan; c++) {
      const rawTxt = cellTextFromExcel(headerRow.getCell(c).value);
      if (!rawTxt) continue;
      if (c === 1 && /^(day|days|weekday)$/i.test(rawTxt.trim())) {
        dayColNum = c;
        continue;
      }

      const lines = rawTxt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const headerLabel = (lines[0] || `Period ${periodColsRaw.length + 1}`).slice(0, 40);
      let parsedTimes = parseTimeRangeText(rawTxt);
      if (!parsedTimes && daysAsRowsHeaderIdx + 1 <= ws.rowCount) {
        // Optional subheader row with time range if Col 1 below is empty
        const subFirst = cellTextFromExcel(ws.getRow(daysAsRowsHeaderIdx + 1).getCell(dayColNum).value);
        if (!subFirst || /^time$/i.test(subFirst)) {
          parsedTimes = parseTimeRangeText(
            cellTextFromExcel(ws.getRow(daysAsRowsHeaderIdx + 1).getCell(c).value)
          );
        }
      }

      if (!parsedTimes) {
        const sh = String(Math.floor(fallbackMinuteCursor / 60)).padStart(2, '0');
        const sm = String(fallbackMinuteCursor % 60).padStart(2, '0');
        const actHint = detectSpecialActivityType(headerLabel);
        const endMins = fallbackMinuteCursor + (actHint ? 20 : 40);
        const eh = String(Math.floor(endMins / 60)).padStart(2, '0');
        const em = String(endMins % 60).padStart(2, '0');
        parsedTimes = { startTime: `${sh}:${sm}`, endTime: `${eh}:${em}` };
        fallbackMinuteCursor = endMins;
      } else {
        const sM = Number(parsedTimes.startTime.slice(0, 2)) * 60 + Number(parsedTimes.startTime.slice(3, 5));
        const eM = Number(parsedTimes.endTime.slice(0, 2)) * 60 + Number(parsedTimes.endTime.slice(3, 5));
        if (eM > sM) fallbackMinuteCursor = eM;
      }

      const colType = detectSpecialActivityType(headerLabel) ?? 'lesson';
      periodColsRaw.push({
        colNum: c,
        label: headerLabel,
        colType,
        startTime: parsedTimes.startTime,
        endTime: parsedTimes.endTime,
      });
    }

    if (periodColsRaw.length === 0) {
      throw new Error('No period columns found in the timetable header row.');
    }

    const columns: TimetableColumn[] = periodColsRaw.slice(0, 24).map((pc, i) => ({
      key: `col_${i + 1}`,
      label: pc.label,
      colType: pc.colType,
      startTime: pc.startTime,
      endTime: pc.endTime,
      order: i,
    }));
    const colNumToKey = new Map(periodColsRaw.slice(0, 24).map((pc, i) => [pc.colNum, columns[i].key]));
    const colNumToIdx = new Map(periodColsRaw.slice(0, 24).map((pc, i) => [pc.colNum, i]));

    const rows: TimetableRow[] = [];
    const rowNumToKey = new Map<number, string>();
    const rowNumToIdx = new Map<number, number>();
    const cells: TimetableCellData[] = [];
    const merges: TimetableMerge[] = [];

    for (let r = daysAsRowsHeaderIdx + 1; r <= ws.rowCount; r++) {
      const xlRow = ws.getRow(r);
      const dayLabel = cellTextFromExcel(xlRow.getCell(dayColNum).value);
      if (!dayLabel || /^time$/i.test(dayLabel)) continue;

      const rowPeriodTexts = periodColsRaw
        .slice(0, 24)
        .map((pc) => cellTextFromExcel(xlRow.getCell(pc.colNum).value));
      if (!dayLabel && rowPeriodTexts.every((t) => !t)) continue;

      const rowKey = `row_${rows.length + 1}`;
      rows.push({
        key: rowKey,
        label: dayLabel.slice(0, 40),
        order: rows.length,
      });
      rowNumToKey.set(r, rowKey);
      rowNumToIdx.set(r, rows.length - 1);
      if (rows.length >= 10) break;
    }

    if (rows.length === 0) {
      throw new Error('No weekday rows found under the Day column header.');
    }

    const processedMasters = new Set<string>();
    for (const [excelRowNum, rowKey] of rowNumToKey.entries()) {
      const xlRow = ws.getRow(excelRowNum);
      const rowObj = rows[rowNumToIdx.get(excelRowNum)!];

      for (const pc of periodColsRaw.slice(0, 24)) {
        const colKey = colNumToKey.get(pc.colNum)!;
        const mergeInfo = excelMergeMaster.get(`${excelRowNum}:${pc.colNum}`);
        if (mergeInfo) {
          const masterKey = `${mergeInfo.masterRow}:${mergeInfo.masterCol}`;
          if (mergeInfo.masterRow !== excelRowNum || mergeInfo.masterCol !== pc.colNum) {
            continue;
          }
          if (!processedMasters.has(masterKey)) {
            processedMasters.add(masterKey);
            const startRowIdx = rowNumToIdx.get(excelRowNum) ?? 0;
            const startColIdx = colNumToIdx.get(pc.colNum) ?? 0;
            const clampedRowSpan = Math.max(1, Math.min(mergeInfo.rowSpan, rows.length - startRowIdx));
            const clampedColSpan = Math.max(1, Math.min(mergeInfo.colSpan, columns.length - startColIdx));
            if (clampedRowSpan > 1 || clampedColSpan > 1) {
              merges.push({
                id: `imp_merge_${merges.length + 1}`,
                startRowKey: rowKey,
                startColKey: colKey,
                rowSpan: clampedRowSpan,
                colSpan: clampedColSpan,
              });
            }
          }
        }

        const rawCellText = cellTextFromExcel(xlRow.getCell(pc.colNum).value);
        if (!rawCellText) {
          if (pc.colType !== 'lesson') {
            cells.push({
              rowKey,
              colKey,
              cellType: pc.colType,
              subjectId: null,
              teacherId: null,
              customLabel: pc.label,
              bgColor: pc.colType === 'lunch' ? 'emerald' : 'amber',
            });
          }
          continue;
        }

        const activityType =
          pc.colType !== 'lesson' ? pc.colType : detectSpecialActivityType(rawCellText);
        if (activityType) {
          cells.push({
            rowKey,
            colKey,
            cellType: activityType,
            subjectId: null,
            teacherId: null,
            customLabel: rawCellText.slice(0, 120),
            bgColor: activityType === 'lunch' ? 'emerald' : 'amber',
          });
          continue;
        }

        const parsedLesson = parseLessonCellContent(
          rawCellText,
          `${rowObj.label} · ${pc.label}`,
          rowKey,
          colKey,
          subjectLookup,
          options.assignedTeachers,
          diagnostics
        );
        cells.push(parsedLesson);
      }
    }

    return {
      sheetName: ws.name,
      sheetNames,
      columns,
      rows,
      merges,
      cells,
      diagnostics,
    };
  }

  // Case B: Legacy Days-as-Columns Excel file -> import cleanly AND transpose automatically into Days-as-Rows!
  if (legacyHeaderIdx === -1) {
    throw new Error(
      'Could not locate a timetable header row containing period columns (e.g. Period 1, Break, Lunch) or weekday rows (Monday–Friday).'
    );
  }

  const headerRow = ws.getRow(legacyHeaderIdx);
  let periodColNum: number | null = null;
  let timeColNum: number | null = null;
  const dayColumnsRaw: Array<{ colNum: number; label: string }> = [];

  for (let c = 1; c <= Math.min(15, ws.columnCount || 15); c++) {
    const label = cellTextFromExcel(headerRow.getCell(c).value);
    if (!label) continue;
    const lower = label.toLowerCase();
    if (/^(period|slot|row|label|session)/.test(lower) && periodColNum === null) {
      periodColNum = c;
    } else if (/^(time|duration|hours)/.test(lower) && timeColNum === null) {
      timeColNum = c;
    } else {
      dayColumnsRaw.push({ colNum: c, label });
    }
  }

  if (dayColumnsRaw.length === 0) {
    throw new Error('No day columns found in the uploaded timetable sheet.');
  }

  const legacyCols = dayColumnsRaw.slice(0, 10).map((dc, i) => ({
    key: `col_${i + 1}`,
    label: dc.label.slice(0, 40),
    order: i,
  }));
  const excelColToKey = new Map(dayColumnsRaw.slice(0, 10).map((dc, i) => [dc.colNum, legacyCols[i].key]));
  const excelColToIndex = new Map(dayColumnsRaw.slice(0, 10).map((dc, i) => [dc.colNum, i]));

  const legacyRows: Array<{
    key: string;
    label: string;
    rowType: TimetableColumnType;
    startTime: string;
    endTime: string;
    order: number;
  }> = [];
  const rowNumToKey = new Map<number, string>();
  const rowNumToIdx = new Map<number, number>();
  const legacyCells: TimetableCellData[] = [];
  const legacyMerges: TimetableMerge[] = [];
  let fallbackMinuteCursor = 8 * 60;

  for (let r = legacyHeaderIdx + 1; r <= ws.rowCount; r++) {
    const xlRow = ws.getRow(r);
    const rawPeriodLabel = periodColNum ? cellTextFromExcel(xlRow.getCell(periodColNum).value) : '';
    const rawTimeLabel = timeColNum ? cellTextFromExcel(xlRow.getCell(timeColNum).value) : '';
    const rowDayTexts = dayColumnsRaw
      .slice(0, 10)
      .map((dc) => cellTextFromExcel(xlRow.getCell(dc.colNum).value));
    if (!rawPeriodLabel && !rawTimeLabel && rowDayTexts.every((t) => !t)) continue;

    const rowKey = `row_${legacyRows.length + 1}`;
    let parsedTimes = rawTimeLabel ? parseTimeRangeText(rawTimeLabel) : null;
    if (!parsedTimes && rawPeriodLabel) parsedTimes = parseTimeRangeText(rawPeriodLabel);
    if (!parsedTimes) {
      const sh = String(Math.floor(fallbackMinuteCursor / 60)).padStart(2, '0');
      const sm = String(fallbackMinuteCursor % 60).padStart(2, '0');
      const endMins = fallbackMinuteCursor + 40;
      const eh = String(Math.floor(endMins / 60)).padStart(2, '0');
      const em = String(endMins % 60).padStart(2, '0');
      parsedTimes = { startTime: `${sh}:${sm}`, endTime: `${eh}:${em}` };
      fallbackMinuteCursor = endMins;
    } else {
      const sM = Number(parsedTimes.startTime.slice(0, 2)) * 60 + Number(parsedTimes.startTime.slice(3, 5));
      const eM = Number(parsedTimes.endTime.slice(0, 2)) * 60 + Number(parsedTimes.endTime.slice(3, 5));
      if (eM > sM) fallbackMinuteCursor = eM;
    }

    const rowActivityHint =
      detectSpecialActivityType(rawPeriodLabel) ||
      (rowDayTexts.length > 0 && rowDayTexts.every((t) => !t || Boolean(detectSpecialActivityType(t)))
        ? detectSpecialActivityType(rowDayTexts.find(Boolean) || '')
        : null);

    const rowLabel = (
      rawPeriodLabel ||
      (rowActivityHint ? rowDayTexts.find(Boolean) : '') ||
      `Period ${legacyRows.length + 1}`
    ).slice(0, 50);

    legacyRows.push({
      key: rowKey,
      label: rowLabel,
      rowType: rowActivityHint ?? 'lesson',
      startTime: parsedTimes.startTime,
      endTime: parsedTimes.endTime,
      order: legacyRows.length,
    });
    rowNumToKey.set(r, rowKey);
    rowNumToIdx.set(r, legacyRows.length - 1);
  }

  const processedMasters = new Set<string>();
  for (const [excelRowNum, rowKey] of rowNumToKey.entries()) {
    const xlRow = ws.getRow(excelRowNum);
    const rowObj = legacyRows[rowNumToIdx.get(excelRowNum)!];

    for (const dc of dayColumnsRaw.slice(0, 10)) {
      const colKey = excelColToKey.get(dc.colNum)!;
      const mergeInfo = excelMergeMaster.get(`${excelRowNum}:${dc.colNum}`);
      if (mergeInfo) {
        const masterKey = `${mergeInfo.masterRow}:${mergeInfo.masterCol}`;
        if (mergeInfo.masterRow !== excelRowNum || mergeInfo.masterCol !== dc.colNum) continue;
        if (!processedMasters.has(masterKey)) {
          processedMasters.add(masterKey);
          const startColIdx = excelColToIndex.get(dc.colNum) ?? 0;
          const startRowIdx = rowNumToIdx.get(excelRowNum) ?? 0;
          const clampedColSpan = Math.max(1, Math.min(mergeInfo.colSpan, legacyCols.length - startColIdx));
          const clampedRowSpan = Math.max(1, Math.min(mergeInfo.rowSpan, legacyRows.length - startRowIdx));
          if (clampedRowSpan > 1 || clampedColSpan > 1) {
            legacyMerges.push({
              id: `imp_merge_${legacyMerges.length + 1}`,
              startRowKey: rowKey,
              startColKey: colKey,
              rowSpan: clampedRowSpan,
              colSpan: clampedColSpan,
            });
          }
        }
      }

      const rawCellText = cellTextFromExcel(xlRow.getCell(dc.colNum).value);
      if (!rawCellText) {
        if (rowObj.rowType !== 'lesson') {
          legacyCells.push({
            rowKey,
            colKey,
            cellType: rowObj.rowType,
            subjectId: null,
            teacherId: null,
            customLabel: rowObj.label,
            bgColor: rowObj.rowType === 'lunch' ? 'emerald' : 'amber',
          });
        }
        continue;
      }

      const activityType =
        rowObj.rowType !== 'lesson' ? rowObj.rowType : detectSpecialActivityType(rawCellText);
      if (activityType) {
        legacyCells.push({
          rowKey,
          colKey,
          cellType: activityType,
          subjectId: null,
          teacherId: null,
          customLabel: rawCellText.slice(0, 120),
          bgColor: activityType === 'lunch' ? 'emerald' : 'amber',
        });
        continue;
      }

      legacyCells.push(
        parseLessonCellContent(
          rawCellText,
          `${dc.label} · ${rowObj.label}`,
          rowKey,
          colKey,
          subjectLookup,
          options.assignedTeachers,
          diagnostics
        )
      );
    }
  }

  const transposed = isLegacyPeriodsAsRowsSheet(legacyCols, legacyRows)
    ? transposeLegacyTimetableStructure(legacyCols, legacyRows, legacyMerges, legacyCells)
    : {
        columns: legacyCols as unknown as TimetableColumn[],
        rows: legacyRows as unknown as TimetableRow[],
        merges: legacyMerges,
        cells: legacyCells,
      };

  diagnostics.unshift({
    severity: 'info',
    message:
      'Detected a column-day Excel workbook and automatically formatted it with Days as rows and Periods as columns.',
  });

  return {
    sheetName: ws.name,
    sheetNames,
    columns: transposed.columns,
    rows: transposed.rows,
    merges: transposed.merges,
    cells: transposed.cells,
    diagnostics,
  };
}

function parseLessonCellContent(
  rawCellText: string,
  cellLabel: string,
  rowKey: string,
  colKey: string,
  subjectLookup: Map<string, { subjectId: number; subjectName: string }>,
  assignedTeachers: Array<{
    subjectId: number;
    teacherId: number;
    teacherName: string;
    teacherCode: string;
  }>,
  diagnostics: ImportDiagnostic[]
): TimetableCellData {
  const lines = rawCellText
    .split(/\r?\n|\s*\|\s*/)
    .map((l) => l.trim())
    .filter(Boolean);

  let subjectText = lines[0] || '';
  let teacherText = '';
  let roomText = '';
  let overrideTimes: { startTime: string; endTime: string } | null = null;

  if (lines.length === 1) {
    const parenMatch = /^(.+?)\s*\(([^)]+)\)\s*(?:\[([^\]]+)\])?$/.exec(subjectText);
    if (parenMatch) {
      subjectText = parenMatch[1].trim();
      teacherText = parenMatch[2].trim();
      if (parenMatch[3]) roomText = parenMatch[3].trim();
    } else if (subjectText.includes(' - ')) {
      const parts = subjectText.split(' - ');
      subjectText = parts[0].trim();
      teacherText = parts.slice(1).join(' - ').trim();
    }
  } else {
    for (let lIdx = 1; lIdx < lines.length; lIdx++) {
      const line = lines[lIdx];
      const maybeTime = parseTimeRangeText(line);
      if (maybeTime && !overrideTimes) {
        overrideTimes = maybeTime;
      } else if (/^(room|rm|lab|venue)\s*:/i.test(line)) {
        roomText = line.replace(/^(room|rm|lab|venue)\s*:/i, '').trim();
      } else if (!teacherText) {
        teacherText = line;
      } else if (!roomText) {
        roomText = line;
      }
    }
  }

  const matchedSubj = subjectLookup.get(subjectText.toLowerCase()) ?? null;
  if (!matchedSubj) {
    diagnostics.push({
      severity: 'error',
      rowKey,
      colKey,
      message: `${cellLabel}: Subject "${subjectText}" is not configured for this class.`,
    });
  }

  let matchedTeacher: { teacherId: number; teacherName: string } | null = null;
  if (teacherText && matchedSubj) {
    const normT = teacherText.toLowerCase();
    const assignedForSubj = assignedTeachers.filter(
      (t) => t.subjectId === matchedSubj.subjectId
    );
    const found = assignedForSubj.find(
      (t) =>
        t.teacherName.toLowerCase() === normT ||
        t.teacherCode.toLowerCase() === normT ||
        t.teacherName.toLowerCase().includes(normT)
    );
    if (found) {
      matchedTeacher = { teacherId: found.teacherId, teacherName: found.teacherName };
    } else {
      diagnostics.push({
        severity: 'error',
        rowKey,
        colKey,
        message: `${cellLabel}: Teacher "${teacherText}" is not assigned to ${matchedSubj.subjectName} for this class.`,
      });
    }
  } else if (matchedSubj && !teacherText) {
    const assignedForSubj = assignedTeachers.filter(
      (t) => t.subjectId === matchedSubj.subjectId
    );
    if (assignedForSubj.length === 1) {
      matchedTeacher = {
        teacherId: assignedForSubj[0].teacherId,
        teacherName: assignedForSubj[0].teacherName,
      };
    }
  }

  return {
    rowKey,
    colKey,
    cellType: 'lesson',
    subjectId: matchedSubj?.subjectId ?? null,
    subjectName: matchedSubj?.subjectName ?? subjectText,
    teacherId: matchedTeacher?.teacherId ?? null,
    teacherName: matchedTeacher?.teacherName ?? (teacherText || null),
    room: roomText ? roomText.slice(0, 60) : null,
    startTimeOverride: overrideTimes?.startTime ?? null,
    endTimeOverride: overrideTimes?.endTime ?? null,
  };
}

export function normalizePublishedSheetTimeWindow(
  rowKey: string,
  colKey: string,
  cell: TimetableCellData | undefined,
  sheet: TimetableSheetDTO
) {
  const mergeLookup = buildMergeMap(sheet.columns, sheet.rows, sheet.merges);
  return getEffectiveCellTimeWindow(rowKey, colKey, cell, sheet.columns, mergeLookup);
}
