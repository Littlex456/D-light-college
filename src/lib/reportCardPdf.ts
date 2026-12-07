import { jsPDF } from 'jspdf';
import { formatClassLabel } from './academic-helpers';

export interface ReportCardSubjectItem {
  subjectName: string;
  subjectCode: string;
  caScore: number;
  examScore: number;
  componentScoresJson?: string | null;
  gradingSnapshotJson?: string | null;
  totalScore: number;
  grade: string;
  remark: string | null;
  teacherRemark?: string | null;
  principalRemark?: string | null;
  teacherName?: string | null;
  status?: string | null;
}

export interface ReportCardPdfInput {
  studentName: string;
  studentCode: string;
  gender: string;
  profilePictureUrl?: string | null;
  className: string;
  arm: string;
  sessionName: string;
  termName: string;
  classTeacherName?: string | null;
  rank?: number | null;
  totalStudentsInClass?: number | null;
  principalRemark?: string | null;
  isDraftPreview?: boolean;
  subjects: ReportCardSubjectItem[];
  totalScoreSum: number;
  averageScore: number;
  attendanceSummary: {
    presentDays: number;
    lateDays: number;
    absentDays: number;
    totalMarked: number;
  };
  assessmentComponents: Array<{ name: string; maxScore: number }>;
  gradingScales: Array<{ grade: string; minScore: number; maxScore: number; remark: string }>;
}

function parseComponentScores(json?: string | null): Record<string, number> {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function resolveOverallGrade(
  averageScore: number,
  scales: Array<{ grade: string; minScore: number; maxScore: number; remark: string }>
): { grade: string; remark: string } {
  const rounded = Math.round(averageScore);
  for (const band of scales) {
    if (rounded >= band.minScore && rounded <= band.maxScore) {
      return { grade: band.grade, remark: band.remark };
    }
  }
  if (rounded >= 75) return { grade: 'A1', remark: 'Excellent' };
  if (rounded >= 70) return { grade: 'B2', remark: 'Very Good' };
  if (rounded >= 65) return { grade: 'B3', remark: 'Good' };
  if (rounded >= 60) return { grade: 'C4', remark: 'Credit' };
  if (rounded >= 55) return { grade: 'C5', remark: 'Credit' };
  if (rounded >= 50) return { grade: 'C6', remark: 'Credit' };
  if (rounded >= 45) return { grade: 'D7', remark: 'Pass' };
  if (rounded >= 40) return { grade: 'E8', remark: 'Pass' };
  return { grade: 'F9', remark: 'Needs Improvement' };
}

async function fetchPassportImageDataUrl(url?: string | null): Promise<{ dataUrl: string; format: 'JPEG' | 'PNG' } | null> {
  if (!url || typeof window === 'undefined') return null;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);
    const resp = await fetch(url, { signal: controller.signal, credentials: 'same-origin' });
    window.clearTimeout(timer);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob.type.startsWith('image/')) return null;

    // Normalize through canvas to JPEG/PNG so jsPDF supports WebP too
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 160;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, 160, 160);
      const scale = Math.max(160 / img.width, 160 / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      ctx.drawImage(img, (160 - drawW) / 2, (160 - drawH) / 2, drawW, drawH);
      return { dataUrl: canvas.toDataURL('image/jpeg', 0.88), format: 'JPEG' };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

export async function generateReportCardPdf(data: ReportCardPdfInput): Promise<void> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 38;
  const contentWidth = pageWidth - margin * 2;
  let y = 36;

  const ensureSpace = (requiredHeight: number) => {
    if (y + requiredHeight > pageHeight - 40) {
      doc.addPage();
      y = 38;
    }
  };

  // Optional student passport photo
  const passportImg = await fetchPassportImageDataUrl(data.profilePictureUrl);

  // Deep Navy Header Banner
  doc.setFillColor(15, 33, 62);
  doc.rect(margin, y, contentWidth, 80, 'F');

  // Muted Gold accent bar
  doc.setFillColor(181, 141, 61);
  doc.rect(margin, y + 76, contentWidth, 4, 'F');

  // Crest Circle
  doc.setDrawColor(181, 141, 61);
  doc.setLineWidth(1.5);
  doc.circle(margin + 36, y + 38, 21, 'S');
  doc.setTextColor(214, 180, 107);
  doc.setFont('times', 'bold');
  doc.setFontSize(13);
  doc.text('DLC', margin + 36, y + 43, { align: 'center' });

  // School Name & Motto
  const titleCenterX = passportImg ? pageWidth / 2 - 8 : pageWidth / 2 + 10;
  doc.setTextColor(250, 247, 240);
  doc.setFont('times', 'bold');
  doc.setFontSize(19);
  doc.text("D'LIGHT COLLEGE", titleCenterX, y + 29, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(214, 180, 107);
  doc.text('INSPIRING MINDS, SHAPING FUTURES', titleCenterX, y + 44, { align: 'center' });

  doc.setTextColor(226, 232, 240);
  doc.setFontSize(8.5);
  doc.text(
    `Soyoye, Abeokuta, Ogun State, Nigeria · ${data.isDraftPreview ? 'Term Report Sheet (Includes Drafts)' : 'Official Terminal Report Card'}`,
    titleCenterX,
    y + 60,
    { align: 'center' }
  );

  if (passportImg) {
    doc.setDrawColor(181, 141, 61);
    doc.setLineWidth(1.2);
    doc.rect(pageWidth - margin - 66, y + 10, 54, 54, 'S');
    doc.addImage(passportImg.dataUrl, passportImg.format, pageWidth - margin - 65, y + 11, 52, 52);
  }

  y += 94;

  // Student Details Box
  doc.setFillColor(250, 247, 240);
  doc.setDrawColor(228, 223, 213);
  doc.rect(margin, y, contentWidth, 82, 'FD');

  const leftColX = margin + 12;
  const rightColX = margin + 276;

  doc.setTextColor(15, 33, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Student Name: ${data.studentName}`, leftColX, y + 19);
  doc.text(`Student ID: ${data.studentCode}`, rightColX, y + 19);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Class: ${formatClassLabel(data.className, data.arm)}`, leftColX, y + 37);
  doc.text(`Academic Session: ${data.sessionName}`, rightColX, y + 37);

  doc.text(`Gender: ${data.gender || '—'}`, leftColX, y + 54);
  doc.text(`Term: ${data.termName}`, rightColX, y + 54);

  const classTeacherDisplay = data.classTeacherName?.trim() || 'Assigned Form Teacher';
  const positionDisplay =
    typeof data.rank === 'number' &&
    data.rank > 0 &&
    typeof data.totalStudentsInClass === 'number' &&
    data.totalStudentsInClass > 0
      ? `${formatOrdinal(data.rank)} of ${data.totalStudentsInClass}`
      : '—';

  doc.text(`Class Teacher: ${classTeacherDisplay.slice(0, 34)}`, leftColX, y + 71);
  doc.text(`Class Position: ${positionDisplay}`, rightColX, y + 71);

  y += 98;

  // Determine dynamic assessment columns
  const components =
    data.assessmentComponents.length > 0
      ? data.assessmentComponents
      : [
          { name: 'CA', maxScore: 30 },
          { name: 'Examination', maxScore: 70 },
        ];

  const subjectColW = 136;
  const compColW = Math.min(54, Math.floor(172 / Math.max(1, components.length)));
  const totalColW = 46;
  const gradeColW = 40;
  const remarkColW =
    contentWidth - subjectColW - compColW * components.length - totalColW - gradeColW;

  const drawTableHeader = () => {
    doc.setFillColor(15, 33, 62);
    doc.rect(margin, y, contentWidth, 26, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);

    let cx = margin + 8;
    doc.text('Subject', cx, y + 16);
    cx += subjectColW;
    for (const comp of components) {
      const label = `${comp.name.slice(0, 9)} (${comp.maxScore})`;
      doc.text(label, cx + compColW / 2 - 4, y + 16, { align: 'center' });
      cx += compColW;
    }
    doc.text('Total', cx + totalColW / 2 - 4, y + 16, { align: 'center' });
    cx += totalColW;
    doc.text('Grade', cx + gradeColW / 2 - 4, y + 16, { align: 'center' });
    cx += gradeColW;
    doc.text('Teacher / Grade Remark', cx, y + 16);
    y += 26;
  };

  drawTableHeader();

  // Table Rows
  for (let i = 0; i < data.subjects.length; i += 1) {
    const row = data.subjects[i];
    const remarkSource = (row.teacherRemark || row.remark || '—').trim();
    const draftSuffix = row.status === 'draft' ? ' [Draft]' : '';
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    const wrappedRemark = doc.splitTextToSize(`${remarkSource}${draftSuffix}`, Math.max(60, remarkColW - 10));
    const subjectLines = doc.splitTextToSize(row.subjectName, subjectColW - 14);
    const maxLines = Math.max(1, wrappedRemark.length, subjectLines.length);
    const rowH = Math.max(22, 10 + maxLines * 11);

    if (y + rowH > pageHeight - 48) {
      doc.addPage();
      y = 38;
      drawTableHeader();
    }

    doc.setFillColor(i % 2 === 0 ? 255 : 250, i % 2 === 0 ? 255 : 247, i % 2 === 0 ? 255 : 240);
    doc.setDrawColor(228, 223, 213);
    doc.rect(margin, y, contentWidth, rowH, 'FD');

    const compScores = parseComponentScores(row.componentScoresJson);
    let cx = margin + 8;
    doc.setTextColor(15, 33, 62);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(subjectLines.slice(0, 2), cx, y + 14);
    cx += subjectColW;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    for (const comp of components) {
      const val =
        compScores[comp.name] !== undefined
          ? String(compScores[comp.name])
          : comp.name.toLowerCase().includes('exam')
            ? String(row.examScore)
            : String(row.caScore);
      doc.text(val, cx + compColW / 2 - 4, y + 14, { align: 'center' });
      cx += compColW;
    }

    doc.setFont('helvetica', 'bold');
    doc.text(String(row.totalScore), cx + totalColW / 2 - 4, y + 14, { align: 'center' });
    cx += totalColW;
    doc.text(row.grade, cx + gradeColW / 2 - 4, y + 14, { align: 'center' });
    cx += gradeColW;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(71, 85, 105);
    doc.text(wrappedRemark.slice(0, 2), cx, y + 14);

    y += rowH;
  }

  y += 16;

  // Attendance & Performance Summary Cards
  ensureSpace(96);
  const scaleToShow = (() => {
    const snap = data.subjects.find((s) => s.gradingSnapshotJson)?.gradingSnapshotJson;
    if (snap) {
      try {
        const parsed = JSON.parse(snap);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch {
        // fallback to active scale
      }
    }
    return data.gradingScales;
  })();

  const overallGradeInfo = resolveOverallGrade(data.averageScore, scaleToShow);
  const maxAggregate = data.subjects.length * 100;
  const attendancePct =
    data.attendanceSummary.totalMarked > 0
      ? Math.round(
          ((data.attendanceSummary.presentDays + data.attendanceSummary.lateDays) /
            data.attendanceSummary.totalMarked) *
            100
        )
      : 0;

  const boxWidth = (contentWidth - 14) / 2;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(228, 223, 213);
  doc.rect(margin, y, boxWidth, 82, 'FD');
  doc.rect(margin + boxWidth + 14, y, boxWidth, 82, 'FD');

  doc.setTextColor(15, 33, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('OVERALL ACADEMIC PERFORMANCE', margin + 12, y + 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Subjects Assessed: ${data.subjects.length}`, margin + 12, y + 35);
  doc.text(`Aggregate Score: ${data.totalScoreSum} / ${maxAggregate}`, margin + 12, y + 50);
  doc.text(
    `Term Average: ${data.averageScore}%   ·   Overall Grade: ${overallGradeInfo.grade}`,
    margin + 12,
    y + 65
  );

  const attX = margin + boxWidth + 26;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('TERM ATTENDANCE SUMMARY', attX, y + 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`School Days Marked: ${data.attendanceSummary.totalMarked}`, attX, y + 35);
  doc.text(
    `Present: ${data.attendanceSummary.presentDays}   ·   Late: ${data.attendanceSummary.lateDays}   ·   Absent: ${data.attendanceSummary.absentDays}`,
    attX,
    y + 50
  );
  doc.text(
    `Attendance Rate: ${data.attendanceSummary.totalMarked > 0 ? `${attendancePct}%` : 'No records yet'}`,
    attX,
    y + 65
  );

  y += 96;

  // Teacher & Principal Remarks Section
  const teacherHighlights = data.subjects
    .filter((s) => s.teacherRemark && s.teacherRemark.trim().length > 0)
    .slice(0, 4)
    .map((s) => `${s.subjectName}: ${s.teacherRemark!.trim()}`);

  const teacherSummaryText =
    teacherHighlights.length > 0
      ? teacherHighlights.join(' | ')
      : `Completed ${data.subjects.length} subject assessment(s) with a term average of ${data.averageScore}% (${overallGradeInfo.remark}).`;

  const principalRemarkText =
    (data.principalRemark && data.principalRemark.trim()) ||
    data.subjects.find((s) => s.principalRemark && s.principalRemark.trim())?.principalRemark?.trim() ||
    'Official terminal academic report — verified and recorded by D\'Light College.';

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  const teacherLines = doc.splitTextToSize(teacherSummaryText, contentWidth - 24);
  const principalLines = doc.splitTextToSize(principalRemarkText, contentWidth - 24);
  const remarksBoxHeight = 46 + teacherLines.length * 11.5 + principalLines.length * 11.5;

  ensureSpace(remarksBoxHeight + 16);
  doc.setFillColor(250, 247, 240);
  doc.setDrawColor(228, 223, 213);
  doc.rect(margin, y, contentWidth, remarksBoxHeight, 'FD');

  let ry = y + 17;
  doc.setTextColor(15, 33, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text("Teachers' Remarks:", margin + 12, ry);
  ry += 13;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(51, 65, 85);
  doc.text(teacherLines, margin + 12, ry);
  ry += teacherLines.length * 11.5 + 8;

  doc.setTextColor(15, 33, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text("Principal's Remark:", margin + 12, ry);
  ry += 13;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(51, 65, 85);
  doc.text(principalLines, margin + 12, ry);

  y += remarksBoxHeight + 16;

  // Grading Key Snapshot + Signature Block
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  const scaleLine =
    scaleToShow.length > 0
      ? `Grading Scale: ${scaleToShow
          .map(
            (g: { grade: string; minScore: number; maxScore: number; remark: string }) =>
              `${g.grade}: ${g.minScore}-${g.maxScore} (${g.remark})`
          )
          .join('  |  ')}`
      : '';
  const scaleLines = scaleLine ? doc.splitTextToSize(scaleLine, contentWidth) : [];
  const footerBlockHeight = scaleLines.length * 11 + 66;

  ensureSpace(footerBlockHeight);

  if (scaleLines.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(71, 85, 105);
    doc.text(scaleLines, margin, y);
    y += scaleLines.length * 11 + 14;
  }

  // Footer verification + Principal signature
  const generatedLabel = new Date().toLocaleDateString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Issued: ${generatedLabel}`, margin, y + 24);
  doc.text(`Ref: ${data.studentCode} · ${data.termName} (${data.sessionName})`, margin, y + 36);

  doc.setDrawColor(15, 33, 62);
  doc.line(pageWidth - margin - 180, y + 18, pageWidth - margin, y + 18);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 33, 62);
  doc.text('Mr. Wasiu Adio', pageWidth - margin - 90, y + 31, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text("Principal, D'Light College", pageWidth - margin - 90, y + 43, { align: 'center' });

  const safeFilename = `${data.studentCode}-${data.sessionName.replace(/[^0-9a-z]/gi, '-')}-${data.termName.replace(/\s+/g, '-')}-Report-Card.pdf`;
  doc.save(safeFilename);
}
