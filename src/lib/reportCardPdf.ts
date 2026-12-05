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

export function generateReportCardPdf(data: ReportCardPdfInput): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  let y = 40;

  // Deep Navy Header Banner
  doc.setFillColor(15, 33, 62);
  doc.rect(margin, y, pageWidth - margin * 2, 76, 'F');

  // Muted Gold accent bar
  doc.setFillColor(181, 141, 61);
  doc.rect(margin, y + 72, pageWidth - margin * 2, 4, 'F');

  // Crest Circle
  doc.setDrawColor(181, 141, 61);
  doc.setLineWidth(1.5);
  doc.circle(margin + 34, y + 36, 20, 'S');
  doc.setTextColor(214, 180, 107);
  doc.setFont('times', 'bold');
  doc.setFontSize(13);
  doc.text('DLC', margin + 34, y + 41, { align: 'center' });

  // School Name & Motto
  doc.setTextColor(250, 247, 240);
  doc.setFont('times', 'bold');
  doc.setFontSize(19);
  doc.text("D'LIGHT COLLEGE", pageWidth / 2 + 12, y + 28, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(214, 180, 107);
  doc.text('INSPIRING MINDS, SHAPING FUTURES', pageWidth / 2 + 12, y + 43, { align: 'center' });

  doc.setTextColor(226, 232, 240);
  doc.setFontSize(8.5);
  doc.text('Soyoye, Abeokuta, Ogun State, Nigeria · Official Terminal Report Card', pageWidth / 2 + 12, y + 58, {
    align: 'center',
  });

  y += 96;

  // Student Details Box
  doc.setFillColor(250, 247, 240);
  doc.setDrawColor(228, 223, 213);
  doc.rect(margin, y, pageWidth - margin * 2, 72, 'FD');

  doc.setTextColor(15, 33, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Student Name: ${data.studentName}`, margin + 12, y + 20);
  doc.text(`Student ID: ${data.studentCode}`, margin + 320, y + 20);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Class: ${formatClassLabel(data.className, data.arm)}`, margin + 12, y + 38);
  doc.text(`Academic Session: ${data.sessionName}`, margin + 320, y + 38);
  doc.text(`Gender: ${data.gender}`, margin + 12, y + 56);
  doc.text(`Term: ${data.termName}`, margin + 320, y + 56);

  y += 90;

  // Determine dynamic columns
  const components =
    data.assessmentComponents.length > 0
      ? data.assessmentComponents
      : [
          { name: 'CA', maxScore: 30 },
          { name: 'Examination', maxScore: 70 },
        ];

  const tableWidth = pageWidth - margin * 2;
  const subjectColW = 145;
  const compColW = Math.min(54, Math.floor(170 / Math.max(1, components.length)));
  const totalColW = 48;
  const gradeColW = 40;
  const remarkColW = tableWidth - subjectColW - compColW * components.length - totalColW - gradeColW;

  // Table Header
  doc.setFillColor(15, 33, 62);
  doc.rect(margin, y, tableWidth, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);

  let cx = margin + 8;
  doc.text('Subject', cx, y + 16);
  cx += subjectColW;
  for (const comp of components) {
    const label = `${comp.name.slice(0, 9)} (${comp.maxScore})`;
    doc.text(label, cx, y + 16);
    cx += compColW;
  }
  doc.text('Total', cx, y + 16);
  cx += totalColW;
  doc.text('Grade', cx, y + 16);
  cx += gradeColW;
  doc.text('Remark', cx, y + 16);

  y += 26;

  // Table Rows
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  for (let i = 0; i < data.subjects.length; i += 1) {
    const row = data.subjects[i];
    if (y > 720) {
      doc.addPage();
      y = 40;
    }

    if (i % 2 === 0) {
      doc.setFillColor(255, 255, 255);
    } else {
      doc.setFillColor(250, 247, 240);
    }
    doc.setDrawColor(228, 223, 213);
    doc.rect(margin, y, tableWidth, 22, 'FD');

    const compScores = parseComponentScores(row.componentScoresJson);
    cx = margin + 8;
    doc.setTextColor(15, 33, 62);
    doc.setFont('helvetica', 'bold');
    doc.text(row.subjectName.slice(0, 26), cx, y + 14);
    cx += subjectColW;

    doc.setFont('helvetica', 'normal');
    for (const comp of components) {
      const val =
        compScores[comp.name] !== undefined
          ? String(compScores[comp.name])
          : comp.name.toLowerCase().includes('exam')
            ? String(row.examScore)
            : String(row.caScore);
      doc.text(val, cx + 10, y + 14);
      cx += compColW;
    }

    doc.setFont('helvetica', 'bold');
    doc.text(String(row.totalScore), cx + 6, y + 14);
    cx += totalColW;
    doc.text(row.grade, cx + 8, y + 14);
    cx += gradeColW;

    doc.setFont('helvetica', 'normal');
    const remarkText = (row.teacherRemark || row.remark || '').slice(0, Math.floor(remarkColW / 4.5));
    doc.text(remarkText, cx, y + 14);

    y += 22;
  }

  y += 18;

  // Attendance & Performance Summary Cards
  const boxWidth = (tableWidth - 16) / 2;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(228, 223, 213);
  doc.rect(margin, y, boxWidth, 74, 'FD');
  doc.rect(margin + boxWidth + 16, y, boxWidth, 74, 'FD');

  doc.setTextColor(15, 33, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('OVERALL ACADEMIC PERFORMANCE', margin + 12, y + 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Published Subjects: ${data.subjects.length}`, margin + 12, y + 36);
  doc.text(`Aggregate Score: ${data.totalScoreSum}`, margin + 12, y + 50);
  doc.text(`Term Average: ${data.averageScore}%`, margin + 12, y + 64);

  const attX = margin + boxWidth + 28;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('TERM ATTENDANCE SUMMARY', attX, y + 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Days Marked: ${data.attendanceSummary.totalMarked}`, attX, y + 36);
  doc.text(
    `Present: ${data.attendanceSummary.presentDays} · Late: ${data.attendanceSummary.lateDays}`,
    attX,
    y + 50
  );
  doc.text(`Absent: ${data.attendanceSummary.absentDays}`, attX, y + 64);

  y += 92;

  // Principal & Teacher Remarks
  const principalRemark =
    data.subjects.find((s) => s.principalRemark)?.principalRemark ||
    'Official published terminal results — verified by the subject teacher & recorded in school audit logs.';
  doc.setFillColor(250, 247, 240);
  doc.rect(margin, y, tableWidth, 48, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Result Note:', margin + 12, y + 18);
  doc.setFont('helvetica', 'normal');
  doc.text(principalRemark.slice(0, 95), margin + 12, y + 34);

  y += 64;

  // Grading Key Snapshot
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

  if (scaleToShow.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    const scaleLine = scaleToShow
      .map((g: { grade: string; minScore: number; maxScore: number; remark: string }) => `${g.grade}: ${g.minScore}-${g.maxScore} (${g.remark})`)
      .join('  |  ');
    doc.text(`Grading Scale: ${scaleLine}`, margin, y, { maxWidth: tableWidth });
    y += 28;
  }

  // Signature Line
  doc.setDrawColor(15, 33, 62);
  doc.line(pageWidth - margin - 180, y + 20, pageWidth - margin, y + 20);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 33, 62);
  doc.text('Mr. Wasiu Adio', pageWidth - margin - 90, y + 34, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text("Principal, D'Light College", pageWidth - margin - 90, y + 46, { align: 'center' });

  const safeFilename = `${data.studentCode}-${data.sessionName.replace(/[^0-9a-z]/gi, '-')}-${data.termName.replace(/\s+/g, '-')}-Report-Card.pdf`;
  doc.save(safeFilename);
}
