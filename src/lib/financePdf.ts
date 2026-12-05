import { jsPDF } from 'jspdf';
import { formatClassLabel } from './academic-helpers';

export interface FeeInvoicePdfInput {
  billId: number;
  studentName: string;
  studentCode: string;
  className?: string | null;
  arm?: string | null;
  sessionName?: string | null;
  termName?: string | null;
  categoryName?: string | null;
  title: string;
  description?: string | null;
  isCompulsory?: boolean;
  amountDue: number;
  amountPaid: number;
  status: string;
  dueDate: string;
}

export interface PaymentReceiptPdfInput {
  receiptNumber: string;
  paymentDate: string;
  paymentMethod: string;
  amount: number;
  effectiveAmount?: number | null;
  reference?: string | null;
  notes?: string | null;
  transactionType?: string | null;
  status?: string | null;
  reversalReason?: string | null;
  studentName: string;
  studentCode: string;
  className?: string | null;
  arm?: string | null;
  feeTitle: string;
  sessionName?: string | null;
  termName?: string | null;
  feeAmountDue: number;
  feeAmountPaid: number;
  recordedByName?: string | null;
}

function formatNgnPdf(amount: number): string {
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}NGN ${Math.abs(rounded).toLocaleString('en-US')}.00`;
}

function formatNairaHtml(amount: number): string {
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}&#8358;${Math.abs(rounded).toLocaleString('en-NG')}.00`;
}

function formatStatusLabel(status: string): string {
  if (status === 'paid') return 'PAID';
  if (status === 'partially_paid' || status === 'partial') return 'PARTIALLY PAID';
  return 'UNPAID';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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
      reader.onerror = () => reject(new Error('Failed to read logo'));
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

function drawSchoolLetterhead(
  doc: jsPDF,
  subtitle: string,
  logo: { dataUrl: string; format: 'PNG' | 'JPEG' } | null
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const y = 40;

  doc.setFillColor(15, 33, 62);
  doc.rect(margin, y, pageWidth - margin * 2, 76, 'F');

  doc.setFillColor(181, 141, 61);
  doc.rect(margin, y + 72, pageWidth - margin * 2, 4, 'F');

  if (logo?.dataUrl) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.circle(margin + 34, y + 36, 21, 'F');
      doc.addImage(logo.dataUrl, logo.format, margin + 17, y + 19, 34, 34);
    } catch {
      doc.setDrawColor(181, 141, 61);
      doc.setLineWidth(1.5);
      doc.circle(margin + 34, y + 36, 20, 'S');
      doc.setTextColor(214, 180, 107);
      doc.setFont('times', 'bold');
      doc.setFontSize(13);
      doc.text('DLC', margin + 34, y + 41, { align: 'center' });
    }
  } else {
    doc.setDrawColor(181, 141, 61);
    doc.setLineWidth(1.5);
    doc.circle(margin + 34, y + 36, 20, 'S');
    doc.setTextColor(214, 180, 107);
    doc.setFont('times', 'bold');
    doc.setFontSize(13);
    doc.text('DLC', margin + 34, y + 41, { align: 'center' });
  }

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
  doc.text(`Soyoye, Abeokuta, Ogun State, Nigeria  |  ${subtitle}`, pageWidth / 2 + 12, y + 58, {
    align: 'center',
  });

  return y + 96;
}

export async function generateFeeInvoicePdf(data: FeeInvoicePdfInput): Promise<void> {
  const logo = await tryLoadSchoolLogo();
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const tableWidth = pageWidth - margin * 2;
  let y = drawSchoolLetterhead(doc, 'Official Student Fee Invoice', logo);

  const invoiceCode = `DLC-INV-${String(data.billId).padStart(5, '0')}`;
  const outstanding = Math.max(0, data.amountDue - data.amountPaid);

  doc.setTextColor(15, 33, 62);
  doc.setFont('times', 'bold');
  doc.setFontSize(16);
  doc.text('STUDENT FEE INVOICE', margin, y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(138, 101, 29);
  doc.text(`Invoice #: ${invoiceCode}`, pageWidth - margin, y, { align: 'right' });

  y += 18;

  // Student & Billing Info Box
  doc.setFillColor(250, 247, 240);
  doc.setDrawColor(228, 223, 213);
  doc.rect(margin, y, tableWidth, 84, 'FD');

  doc.setTextColor(15, 33, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Student Name: ${data.studentName}`, margin + 12, y + 22);
  doc.text(`Student ID: ${data.studentCode}`, margin + 310, y + 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const classLabel = data.className
    ? formatClassLabel(data.className, data.arm)
    : 'Assigned Class';
  doc.text(`Class: ${classLabel}`, margin + 12, y + 42);
  doc.text(
    `Session / Term: ${data.sessionName || 'Current'} - ${data.termName || 'Current Term'}`,
    margin + 310,
    y + 42
  );
  doc.text(`Payment Deadline: ${data.dueDate}`, margin + 12, y + 62);
  doc.text(`Status: ${formatStatusLabel(data.status)}`, margin + 310, y + 62);

  y += 108;

  // Fee Table Header
  doc.setFillColor(15, 33, 62);
  doc.rect(margin, y, tableWidth, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Fee Item & Description', margin + 10, y + 17);
  doc.text('Type', margin + 275, y + 17);
  doc.text('Amount (NGN)', pageWidth - margin - 10, y + 17, { align: 'right' });

  y += 26;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(228, 223, 213);
  doc.rect(margin, y, tableWidth, 58, 'FD');

  doc.setTextColor(15, 33, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(data.title, margin + 10, y + 20, { maxWidth: 250 });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const desc = data.description || data.categoryName || 'Official school billing item';
  doc.text(desc, margin + 10, y + 36, { maxWidth: 250 });

  doc.setTextColor(15, 33, 62);
  doc.setFontSize(9);
  doc.text(data.isCompulsory === false ? 'Optional' : 'Compulsory', margin + 275, y + 24);
  doc.setFont('helvetica', 'bold');
  doc.text(formatNgnPdf(data.amountDue), pageWidth - margin - 10, y + 24, { align: 'right' });

  y += 78;

  // Totals Box
  const summaryX = pageWidth - margin - 240;
  doc.setFillColor(250, 247, 240);
  doc.setDrawColor(228, 223, 213);
  doc.rect(summaryX, y, 240, 82, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Amount Billed:', summaryX + 12, y + 22);
  doc.text(formatNgnPdf(data.amountDue), pageWidth - margin - 12, y + 22, { align: 'right' });

  doc.text('Amount Paid to Date:', summaryX + 12, y + 42);
  doc.text(formatNgnPdf(data.amountPaid), pageWidth - margin - 12, y + 42, { align: 'right' });

  doc.setDrawColor(181, 141, 61);
  doc.line(summaryX + 10, y + 52, pageWidth - margin - 10, y + 52);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 33, 62);
  doc.text('Outstanding Balance:', summaryX + 12, y + 70);
  doc.text(formatNgnPdf(outstanding), pageWidth - margin - 12, y + 70, { align: 'right' });

  y += 116;

  // Payment Note & Bursary Sign-off
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    "Note: All fee payments are verified and recorded manually by the Office of the Principal / School Bursary at D'Light College, Soyoye, Abeokuta. Keep your receipt number safe after settlement.",
    margin,
    y,
    { maxWidth: tableWidth }
  );

  y += 58;
  doc.setDrawColor(15, 33, 62);
  doc.line(pageWidth - margin - 180, y, pageWidth - margin, y);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 33, 62);
  doc.text('Mr. Wasiu Adio', pageWidth - margin - 90, y + 14, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text("Principal, D'Light College", pageWidth - margin - 90, y + 26, { align: 'center' });

  doc.save(`${invoiceCode}-${data.studentCode}.pdf`);
}

function resolveReceiptHeading(data: PaymentReceiptPdfInput): {
  title: string;
  amountLabel: string;
  badgeText: string | null;
  isNegativeOrVoid: boolean;
} {
  if (data.transactionType === 'reversal') {
    return {
      title: 'PAYMENT REVERSAL VOUCHER',
      amountLabel: 'Amount Reversed',
      badgeText: 'REVERSAL ENTRY',
      isNegativeOrVoid: true,
    };
  }
  if (data.transactionType === 'adjustment') {
    return {
      title: 'PAYMENT ADJUSTMENT VOUCHER',
      amountLabel: 'Adjustment Delta',
      badgeText: 'AUDIT ADJUSTMENT',
      isNegativeOrVoid: data.amount < 0,
    };
  }
  if (data.status === 'reversed') {
    return {
      title: 'PAYMENT RECEIPT (REVERSED)',
      amountLabel: 'Original Amount (Voided)',
      badgeText: 'REVERSED — NOT VALID FOR CLEARANCE',
      isNegativeOrVoid: true,
    };
  }
  return {
    title: 'OFFICIAL PAYMENT RECEIPT',
    amountLabel: 'Amount Received',
    badgeText: null,
    isNegativeOrVoid: false,
  };
}

export async function generatePaymentReceiptPdf(data: PaymentReceiptPdfInput): Promise<void> {
  const logo = await tryLoadSchoolLogo();
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const tableWidth = pageWidth - margin * 2;
  const heading = resolveReceiptHeading(data);

  let y = drawSchoolLetterhead(doc, 'Official Fee Payment Receipt', logo);

  doc.setTextColor(heading.isNegativeOrVoid ? 153 : 15, heading.isNegativeOrVoid ? 27 : 33, heading.isNegativeOrVoid ? 27 : 62);
  doc.setFont('times', 'bold');
  doc.setFontSize(15);
  doc.text(heading.title, margin, y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(heading.isNegativeOrVoid ? 153 : 6, heading.isNegativeOrVoid ? 27 : 95, heading.isNegativeOrVoid ? 27 : 70);
  doc.text(`Receipt #: ${data.receiptNumber}`, pageWidth - margin, y, { align: 'right' });

  if (heading.badgeText) {
    y += 16;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(153, 27, 27);
    doc.text(
      `STATUS: ${heading.badgeText}${data.reversalReason ? ` (${data.reversalReason})` : ''}`,
      margin,
      y,
      { maxWidth: tableWidth }
    );
  }

  y += 18;

  // Student & Receipt Meta Box
  doc.setFillColor(250, 247, 240);
  doc.setDrawColor(228, 223, 213);
  doc.rect(margin, y, tableWidth, 94, 'FD');

  doc.setTextColor(15, 33, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Received From: ${data.studentName}`, margin + 12, y + 22);
  doc.text(`Student ID: ${data.studentCode}`, margin + 310, y + 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const classLabel = data.className
    ? formatClassLabel(data.className, data.arm)
    : 'Assigned Class';
  doc.text(`Class: ${classLabel}`, margin + 12, y + 42);
  doc.text(`Payment Date: ${data.paymentDate}`, margin + 310, y + 42);
  doc.text(`Payment Method: ${data.paymentMethod}`, margin + 12, y + 62);
  doc.text(`Reference: ${data.reference || 'Bursary Manual Entry'}`, margin + 310, y + 62);
  doc.text(
    `Academic Period: ${data.sessionName || 'Current'} - ${data.termName || 'Current Term'}`,
    margin + 12,
    y + 82
  );

  y += 118;

  // Payment Breakdown Table
  doc.setFillColor(15, 33, 62);
  doc.rect(margin, y, tableWidth, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Fee Applied To', margin + 10, y + 17);
  doc.text(heading.amountLabel, pageWidth - margin - 10, y + 17, { align: 'right' });

  y += 26;
  const rowHeight = data.notes ? 56 : 44;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(228, 223, 213);
  doc.rect(margin, y, tableWidth, rowHeight, 'FD');

  doc.setTextColor(15, 33, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(data.feeTitle, margin + 10, y + 19, { maxWidth: 340 });
  if (data.notes) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Notes: ${data.notes}`, margin + 10, y + 34, { maxWidth: 340 });
  }

  doc.setTextColor(heading.isNegativeOrVoid ? 153 : 6, heading.isNegativeOrVoid ? 27 : 95, heading.isNegativeOrVoid ? 27 : 70);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(formatNgnPdf(data.amount), pageWidth - margin - 10, y + 26, { align: 'right' });

  y += rowHeight + 22;

  // Balance Status Box
  const remaining = Math.max(0, data.feeAmountDue - data.feeAmountPaid);
  doc.setFillColor(250, 247, 240);
  doc.setDrawColor(228, 223, 213);
  doc.rect(margin, y, tableWidth, 76, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Total Bill Charged:', margin + 12, y + 22);
  doc.text(formatNgnPdf(data.feeAmountDue), pageWidth - margin - 12, y + 22, { align: 'right' });

  doc.text('Cumulative Amount Paid on Bill:', margin + 12, y + 41);
  doc.text(formatNgnPdf(data.feeAmountPaid), pageWidth - margin - 12, y + 41, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 33, 62);
  doc.text('Outstanding Balance on Bill:', margin + 12, y + 60);
  doc.text(formatNgnPdf(remaining), pageWidth - margin - 12, y + 60, { align: 'right' });

  y += 110;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Recorded By: ${data.recordedByName || 'Principal'}  |  Generated electronically from verified D'Light College bursary records.`,
    margin,
    y
  );

  y += 52;
  doc.setDrawColor(15, 33, 62);
  doc.line(pageWidth - margin - 180, y, pageWidth - margin, y);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 33, 62);
  doc.text('Mr. Wasiu Adio', pageWidth - margin - 90, y + 14, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text("Principal, D'Light College", pageWidth - margin - 90, y + 26, { align: 'center' });

  doc.save(`${data.receiptNumber}-${data.studentCode}.pdf`);
}

export async function printPaymentReceipt(data: PaymentReceiptPdfInput): Promise<void> {
  if (typeof document === 'undefined') return;
  const logo = await tryLoadSchoolLogo();
  const heading = resolveReceiptHeading(data);
  const classLabel = data.className
    ? formatClassLabel(data.className, data.arm)
    : 'Assigned Class';
  const remaining = Math.max(0, data.feeAmountDue - data.feeAmountPaid);

  const logoHtml = logo?.dataUrl
    ? `<img src="${logo.dataUrl}" alt="D'Light College Logo" style="width:52px;height:52px;border-radius:9999px;background:#fff;padding:2px;object-fit:contain;" />`
    : `<div style="width:52px;height:52px;border-radius:9999px;border:2px solid #B58D3D;display:flex;align-items:center;justify-content:center;color:#D6B46B;font-family:Georgia,serif;font-weight:bold;font-size:15px;">DLC</div>`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(data.receiptNumber)} — D'Light College Receipt</title>
  <style>
    @page { size: A4; margin: 18mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0F213E; margin: 0; padding: 12px; background: #fff; }
    .sheet { max-width: 720px; margin: 0 auto; border: 1px solid #E4DFD5; padding: 24px; }
    .header { background: #0F213E; color: #FAF7F0; padding: 18px 20px; border-bottom: 4px solid #B58D3D; display: flex; align-items: center; gap: 16px; }
    .header-text { flex: 1; text-align: center; padding-right: 40px; }
    .school-name { font-family: Georgia, serif; font-size: 22px; font-weight: bold; letter-spacing: 0.04em; margin: 0; }
    .motto { color: #D6B46B; font-size: 10px; letter-spacing: 0.14em; margin: 4px 0; text-transform: uppercase; }
    .address { color: #E2E8F0; font-size: 10.5px; margin: 0; }
    .title-row { display: flex; justify-content: space-between; align-items: baseline; margin: 20px 0 12px; gap: 12px; }
    .doc-title { font-family: Georgia, serif; font-size: 18px; font-weight: bold; margin: 0; color: ${heading.isNegativeOrVoid ? '#991B1B' : '#0F213E'}; }
    .receipt-no { font-family: monospace; font-size: 13px; font-weight: bold; color: ${heading.isNegativeOrVoid ? '#991B1B' : '#065F46'}; }
    .status-alert { background: #FEF2F2; border: 1px solid #FECACA; color: #991B1B; padding: 8px 12px; font-size: 11px; font-weight: bold; margin-bottom: 12px; }
    .meta-box { background: #FAF7F0; border: 1px solid #E4DFD5; padding: 14px 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; font-size: 12px; margin-bottom: 18px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 12px; }
    th { background: #0F213E; color: #fff; text-align: left; padding: 9px 12px; font-size: 11px; text-transform: uppercase; }
    th.right, td.right { text-align: right; }
    td { border: 1px solid #E4DFD5; padding: 12px; vertical-align: top; }
    .amount-cell { font-weight: bold; font-size: 14px; color: ${heading.isNegativeOrVoid ? '#991B1B' : '#065F46'}; white-space: nowrap; }
    .totals { background: #FAF7F0; border: 1px solid #E4DFD5; padding: 14px 16px; font-size: 12px; space-y: 6px; margin-bottom: 24px; }
    .total-row { display: flex; justify-content: space-between; padding: 4px 0; }
    .total-row.final { border-top: 1px solid #B58D3D; margin-top: 6px; padding-top: 8px; font-weight: bold; font-size: 13px; }
    .footer-note { font-size: 10.5px; color: #475569; margin-bottom: 36px; }
    .sig-wrap { display: flex; justify-content: flex-end; }
    .sig-box { width: 200px; text-align: center; border-top: 1px solid #0F213E; padding-top: 6px; font-size: 11px; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      ${logoHtml}
      <div class="header-text">
        <p class="school-name">D'LIGHT COLLEGE</p>
        <p class="motto">Inspiring Minds, Shaping Futures</p>
        <p class="address">Soyoye, Abeokuta, Ogun State, Nigeria &nbsp;|&nbsp; Official Fee Payment Receipt</p>
      </div>
    </div>

    <div class="title-row">
      <h1 class="doc-title">${escapeHtml(heading.title)}</h1>
      <span class="receipt-no">Receipt #: ${escapeHtml(data.receiptNumber)}</span>
    </div>

    ${
      heading.badgeText
        ? `<div class="status-alert">STATUS: ${escapeHtml(heading.badgeText)}${
            data.reversalReason ? ` — ${escapeHtml(data.reversalReason)}` : ''
          }</div>`
        : ''
    }

    <div class="meta-box">
      <div><strong>Received From:</strong> ${escapeHtml(data.studentName)}</div>
      <div><strong>Student ID:</strong> ${escapeHtml(data.studentCode)}</div>
      <div><strong>Class:</strong> ${escapeHtml(classLabel)}</div>
      <div><strong>Payment Date:</strong> ${escapeHtml(data.paymentDate)}</div>
      <div><strong>Payment Method:</strong> ${escapeHtml(data.paymentMethod)}</div>
      <div><strong>Reference:</strong> ${escapeHtml(data.reference || 'Bursary Manual Entry')}</div>
      <div style="grid-column: span 2;"><strong>Academic Period:</strong> ${escapeHtml(
        data.sessionName || 'Current'
      )} — ${escapeHtml(data.termName || 'Current Term')}</div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Fee Applied To</th>
          <th class="right">${escapeHtml(heading.amountLabel)} (NGN)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <strong>${escapeHtml(data.feeTitle)}</strong>
            ${
              data.notes
                ? `<div style="margin-top:4px;font-size:11px;color:#475569;">Notes: ${escapeHtml(
                    data.notes
                  )}</div>`
                : ''
            }
          </td>
          <td class="right amount-cell">${formatNairaHtml(data.amount)}</td>
        </tr>
      </tbody>
    </table>

    <div class="totals">
      <div class="total-row">
        <span>Total Bill Charged:</span>
        <span>${formatNairaHtml(data.feeAmountDue)}</span>
      </div>
      <div class="total-row">
        <span>Cumulative Amount Paid on Bill:</span>
        <span>${formatNairaHtml(data.feeAmountPaid)}</span>
      </div>
      <div class="total-row final">
        <span>Outstanding Balance on Bill:</span>
        <span>${formatNairaHtml(remaining)}</span>
      </div>
    </div>

    <p class="footer-note">
      Recorded By: ${escapeHtml(
        data.recordedByName || 'Principal'
      )} &nbsp;|&nbsp; Printed from verified D'Light College manual bursary records.
    </p>

    <div class="sig-wrap">
      <div class="sig-box">
        <strong>Mr. Wasiu Adio</strong><br />
        <span style="color:#475569;">Principal, D'Light College</span>
      </div>
    </div>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  await new Promise<void>((resolve) => {
    const cleanup = () => {
      window.setTimeout(() => {
        iframe.remove();
        resolve();
      }, 600);
    };
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        cleanup();
      }
    };
    iframe.srcdoc = html;
  });
}
