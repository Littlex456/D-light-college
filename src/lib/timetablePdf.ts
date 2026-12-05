import { jsPDF } from 'jspdf';
import { formatClassLabel } from './academic-helpers';
import { formatHHMMTo12h } from './time-utils';
import {
  AutomaticTimetableSlot,
  TimetableSheetDTO,
  buildMergeMap,
  computeDurationMinutes,
} from './timetable-types';

async function tryLoadSchoolLogo(): Promise<{ dataUrl: string; format: 'PNG' | 'JPEG' } | null> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return null;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1200);
    const res = await fetch('/api/school/logo', { signal: controller.signal });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('png') && !contentType.includes('jpeg') && !contentType.includes('jpg')) {
      return null;
    }
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to load logo'));
      reader.readAsDataURL(blob);
    });
    return {
      dataUrl,
      format: contentType.includes('png') ? 'PNG' : 'JPEG',
    };
  } catch {
    return null;
  }
}

function drawLandscapeHeader(
  doc: jsPDF,
  title: string,
  subtitle: string,
  logo: { dataUrl: string; format: 'PNG' | 'JPEG' } | null
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 24;
  const y = 20;

  doc.setFillColor(15, 33, 62);
  doc.rect(margin, y, pageWidth - margin * 2, 54, 'F');
  doc.setFillColor(197, 155, 67);
  doc.rect(margin, y + 51, pageWidth - margin * 2, 3, 'F');

  if (logo?.dataUrl) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.circle(margin + 27, y + 26, 16, 'F');
      doc.addImage(logo.dataUrl, logo.format, margin + 14, y + 13, 26, 26);
    } catch {
      // ignore logo draw failure
    }
  }

  const textX = logo?.dataUrl ? margin + 54 : margin + 14;
  doc.setTextColor(250, 247, 240);
  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.text("D'LIGHT COLLEGE", textX, y + 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(226, 212, 175);
  doc.text(title, textX, y + 38);

  doc.setTextColor(250, 247, 240);
  doc.setFontSize(8.5);
  doc.text(subtitle, pageWidth - margin - 12, y + 30, { align: 'right' });

  return y + 62;
}

export async function downloadClassTimetablePdf(sheet: TimetableSheetDTO): Promise<void> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const logo = await tryLoadSchoolLogo();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 24;
  const tableWidth = pageWidth - margin * 2;

  const classLabel = formatClassLabel(sheet.className, sheet.arm) || sheet.title;
  const versionText =
    sheet.status === 'published'
      ? `Published Version ${sheet.versionNumber}`
      : 'Draft Preview';
  const termMeta = [sheet.sessionName, sheet.termName, versionText].filter(Boolean).join('  |  ');

  let y = drawLandscapeHeader(
    doc,
    `WEEKLY CLASS TIMETABLE — ${classLabel.toUpperCase()}`,
    termMeta,
    logo
  );

  // Days vertically as rows, Periods horizontally as columns
  const dayColW = 72;
  const periodCount = Math.max(1, sheet.columns.length);
  const periodColW = (tableWidth - dayColW) / periodCount;
  const headerH = 38;

  doc.setFillColor(233, 223, 200);
  doc.rect(margin, y, tableWidth, headerH, 'F');
  doc.setDrawColor(15, 33, 62);
  doc.setLineWidth(0.7);
  doc.rect(margin, y, tableWidth, headerH);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 33, 62);
  doc.text('Day', margin + 8, y + 22);

  sheet.columns.forEach((col, cIdx) => {
    const x = margin + dayColW + cIdx * periodColW;
    doc.line(x, y, x, y + headerH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 33, 62);
    doc.text(col.label, x + periodColW / 2, y + 14, {
      align: 'center',
      maxWidth: periodColW - 6,
    });

    const dur = computeDurationMinutes(col.startTime, col.endTime);
    const timeRangeText = `${formatHHMMTo12h(col.startTime)}–${formatHHMMTo12h(col.endTime)}`;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.3);
    doc.setTextColor(71, 85, 105);
    doc.text(dur ? `${timeRangeText}` : timeRangeText, x + periodColW / 2, y + 25, {
      align: 'center',
      maxWidth: periodColW - 4,
    });
    if (dur) {
      doc.setFontSize(6);
      doc.setTextColor(138, 101, 29);
      doc.text(`(${dur}m)`, x + periodColW / 2, y + 34, { align: 'center' });
    }
  });

  y += headerH;

  const cellMap = new Map(sheet.cells.map((c) => [`${c.rowKey}::${c.colKey}`, c]));
  const mergeLookup = buildMergeMap(sheet.columns, sheet.rows, sheet.merges);

  const availableH = pageHeight - y - 30;
  const rowH = Math.max(42, Math.min(72, Math.floor(availableH / Math.max(1, sheet.rows.length))));

  sheet.rows.forEach((row, rIdx) => {
    const ry = y + rIdx * rowH;

    doc.setFillColor(248, 246, 240);
    doc.rect(margin, ry, dayColW, rowH, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.5);
    doc.rect(margin, ry, dayColW, rowH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 33, 62);
    doc.text(row.label, margin + 8, ry + rowH / 2 + 3, { maxWidth: dayColW - 12 });

    sheet.columns.forEach((col, cIdx) => {
      const mergeInfo = mergeLookup.get(`${row.key}::${col.key}`);
      if (mergeInfo?.hidden) return;

      const cx = margin + dayColW + cIdx * periodColW;
      const spanCols = mergeInfo?.merge?.colSpan ?? 1;
      const spanRows = mergeInfo?.merge?.rowSpan ?? 1;
      const boxW = spanCols * periodColW;
      const boxH = spanRows * rowH;

      const dataCell = cellMap.get(`${row.key}::${col.key}`);
      const effType = dataCell?.cellType ?? (col.colType !== 'lesson' ? col.colType : 'empty');

      if (effType === 'break' || effType === 'assembly' || effType === 'lunch' || effType === 'activity') {
        if (effType === 'lunch') {
          doc.setFillColor(220, 252, 231);
        } else if (effType === 'activity') {
          doc.setFillColor(239, 246, 255);
        } else {
          doc.setFillColor(254, 243, 199);
        }
        doc.rect(cx, ry, boxW, boxH, 'F');
        doc.setDrawColor(203, 213, 225);
        doc.rect(cx, ry, boxW, boxH);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(120, 53, 15);
        doc.text(
          dataCell?.customLabel || col.label,
          cx + boxW / 2,
          ry + boxH / 2 + 2,
          { align: 'center', maxWidth: boxW - 8 }
        );
      } else if (effType === 'lesson' && dataCell && (dataCell.subjectName || dataCell.subjectId)) {
        doc.setFillColor(255, 255, 255);
        doc.rect(cx, ry, boxW, boxH, 'F');
        doc.setDrawColor(203, 213, 225);
        doc.rect(cx, ry, boxW, boxH);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(15, 33, 62);
        const startY = ry + Math.max(12, boxH / 2 - 8);
        doc.text(dataCell.subjectName || 'Lesson', cx + boxW / 2, startY, {
          align: 'center',
          maxWidth: boxW - 6,
        });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(71, 85, 105);
        const metaParts = [
          dataCell.teacherName || '',
          dataCell.room ? dataCell.room : '',
        ].filter(Boolean);
        if (metaParts.length > 0) {
          doc.text(metaParts.join(' · '), cx + boxW / 2, startY + 11, {
            align: 'center',
            maxWidth: boxW - 6,
          });
        }
        if (dataCell.startTimeOverride && dataCell.endTimeOverride) {
          doc.setFontSize(6);
          doc.text(
            `${formatHHMMTo12h(dataCell.startTimeOverride)}–${formatHHMMTo12h(dataCell.endTimeOverride)}`,
            cx + boxW / 2,
            startY + 20,
            { align: 'center', maxWidth: boxW - 6 }
          );
        }
      } else {
        doc.setFillColor(252, 252, 251);
        doc.rect(cx, ry, boxW, boxH, 'F');
        doc.setDrawColor(203, 213, 225);
        doc.rect(cx, ry, boxW, boxH);
      }
    });
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Generated by D'Light College Portal · Days as Rows / Periods as Columns · Africa/Lagos (WAT)`,
    margin,
    pageHeight - 12
  );

  const safeName = classLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  doc.save(`dlight-${safeName}-timetable.pdf`);
}

export async function downloadTeacherTimetablePdf(
  teacherName: string,
  teacherCode: string,
  slots: AutomaticTimetableSlot[],
  daysArg?: string[]
): Promise<void> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const logo = await tryLoadSchoolLogo();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 24;
  const tableWidth = pageWidth - margin * 2;

  let y = drawLandscapeHeader(
    doc,
    `TEACHING TIMETABLE — ${teacherName.toUpperCase()}`,
    `Staff ID: ${teacherCode}  |  ${slots.length} Scheduled Lesson${slots.length === 1 ? '' : 's'}`,
    logo
  );

  const days =
    daysArg && daysArg.length > 0
      ? daysArg
      : Array.from(new Set(slots.map((s) => s.dayOfWeek)));

  const timeWindowsMap = new Map<
    string,
    { key: string; label: string; startTime: string; endTime: string }
  >();
  for (const s of slots) {
    const key = `${s.startTime}-${s.endTime}`;
    if (!timeWindowsMap.has(key)) {
      timeWindowsMap.set(key, {
        key,
        label: s.periodLabel || 'Lesson',
        startTime: s.startTime,
        endTime: s.endTime,
      });
    }
  }
  const timeWindows = Array.from(timeWindowsMap.values()).sort((a, b) =>
    a.startTime.localeCompare(b.startTime)
  );

  if (days.length === 0 || timeWindows.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(71, 85, 105);
    doc.text('No scheduled teaching lessons found.', margin, y + 30);
    doc.save(`dlight-teaching-timetable-${teacherCode.toLowerCase()}.pdf`);
    return;
  }

  // Days vertically as rows, Time Slots horizontally as columns
  const dayColW = 78;
  const slotColW = (tableWidth - dayColW) / timeWindows.length;
  const headerH = 38;

  doc.setFillColor(233, 223, 200);
  doc.rect(margin, y, tableWidth, headerH, 'F');
  doc.setDrawColor(15, 33, 62);
  doc.rect(margin, y, tableWidth, headerH);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 33, 62);
  doc.text('Day', margin + 8, y + 22);

  timeWindows.forEach((win, idx) => {
    const x = margin + dayColW + idx * slotColW;
    doc.line(x, y, x, y + headerH);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 33, 62);
    doc.text(win.label, x + slotColW / 2, y + 14, {
      align: 'center',
      maxWidth: slotColW - 6,
    });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `${formatHHMMTo12h(win.startTime)}–${formatHHMMTo12h(win.endTime)}`,
      x + slotColW / 2,
      y + 27,
      { align: 'center', maxWidth: slotColW - 6 }
    );
  });

  y += headerH;

  const availableH = pageHeight - y - 30;
  const rowH = Math.max(42, Math.min(72, Math.floor(availableH / days.length)));

  days.forEach((day, rIdx) => {
    const ry = y + rIdx * rowH;
    doc.setFillColor(248, 246, 240);
    doc.rect(margin, ry, dayColW, rowH, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, ry, dayColW, rowH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 33, 62);
    doc.text(day, margin + 8, ry + rowH / 2 + 3, { maxWidth: dayColW - 12 });

    timeWindows.forEach((win, cIdx) => {
      const cx = margin + dayColW + cIdx * slotColW;
      const matching = slots.filter(
        (s) => s.dayOfWeek === day && `${s.startTime}-${s.endTime}` === win.key
      );
      doc.setFillColor(255, 255, 255);
      doc.rect(cx, ry, slotColW, rowH, 'F');
      doc.setDrawColor(203, 213, 225);
      doc.rect(cx, ry, slotColW, rowH);

      if (matching.length > 0) {
        const first = matching[0];
        const clsText = formatClassLabel(first.className, first.arm);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(15, 33, 62);
        doc.text(first.subjectName, cx + slotColW / 2, ry + 16, {
          align: 'center',
          maxWidth: slotColW - 6,
        });
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(138, 101, 29);
        doc.text(clsText, cx + slotColW / 2, ry + 27, {
          align: 'center',
          maxWidth: slotColW - 6,
        });
        if (first.room) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.5);
          doc.setTextColor(100, 116, 139);
          doc.text(first.room, cx + slotColW / 2, ry + 37, {
            align: 'center',
            maxWidth: slotColW - 6,
          });
        }
      }
    });
  });

  doc.save(`dlight-teaching-timetable-${teacherCode.toLowerCase()}.pdf`);
}
