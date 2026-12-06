import { useEffect } from 'react';
import { Download, Eye, FileText, MapPin, Printer, X } from 'lucide-react';
import { TeacherTimetableReadOnly } from '../../components/TimetableGridReadOnly';
import { ActionButton } from '../../components/PortalUi';
import { formatClassLabel } from '../../lib/academic-helpers';
import { downloadAuthenticatedFile } from '../../lib/fileDownload';
import {
  generatePaymentReceiptPdf,
  PaymentReceiptPdfInput,
  printPaymentReceipt,
} from '../../lib/financePdf';
import { formatHHMMTo12h, formatUtcToLagosDateTime } from '../../lib/time-utils';
import { AutomaticTimetableSlot } from '../../lib/timetable-types';

export function formatNaira(amount: number): string {
  const n = Math.round(Number(amount) || 0);
  const sign = n < 0 ? '-' : '';
  return `${sign}₦${Math.abs(n).toLocaleString('en-NG')}`;
}

export function DirectorModalFrame({
  isOpen,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-5xl',
  children,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#0B182E]/65 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className={`bg-white border border-[#E4DFD5] rounded-lg w-full ${maxWidth} max-h-[90vh] flex flex-col shadow-xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E4DFD5] bg-[#FAF7F0] flex items-start justify-between gap-4 rounded-t-lg shrink-0">
          <div className="min-w-0">
            <h3 className="font-serif text-xl font-semibold text-[#0F213E] truncate">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-[#64748B] mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspection dialog"
            className="p-1.5 text-[#64748B] hover:text-[#0F213E] hover:bg-white rounded-md border border-transparent hover:border-[#E4DFD5] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">{children}</div>
      </div>
    </div>
  );
}

export interface StudentDetailPayload {
  student: {
    id: number;
    studentCode: string;
    firstName: string;
    middleName: string | null;
    lastName: string;
    gender: string;
    dateOfBirth: string;
    className: string | null;
    arm: string | null;
    section: string | null;
    guardianName: string;
    guardianPhone: string;
    residentialAddress: string | null;
    profilePictureUrl: string | null;
    enrollmentStatus: string;
    mustChangePassword: boolean;
    isActive: boolean;
    createdAt: string;
  };
  attendance: Array<{
    id: number;
    date: string;
    status: string;
    remarks: string | null;
    className: string | null;
    markedByName: string;
  }>;
  results: Array<{
    id: number;
    className: string;
    subjectName: string;
    termName: string;
    sessionName: string;
    teacherName: string;
    caScore: number;
    examScore: number;
    totalScore: number;
    grade: string;
    remark: string;
    teacherRemark: string | null;
    principalRemark: string | null;
    rejectionReason: string | null;
    status: string;
  }>;
  fees: Array<{
    id: number;
    title: string;
    categoryName: string | null;
    termName: string | null;
    sessionName: string | null;
    amountDue: number;
    amountPaid: number;
    balance: number;
    isCompulsory: boolean;
    status: string;
    dueDate: string;
  }>;
  payments: Array<{
    id: number;
    feeTitle: string;
    receiptNumber: string;
    amount: number;
    paymentMethod: string;
    paymentDate: string;
    reference: string | null;
    transactionType: string;
    status: string;
    reversalReason: string | null;
    recordedByName: string | null;
  }>;
  feeSummary: {
    totalBilled: number;
    totalPaid: number;
    outstandingBalance: number;
  };
  classAssignments: Array<{
    id: number;
    title: string;
    subjectName: string;
    teacherName: string;
    dueDate: string;
    maxScore: number;
    attachmentName: string | null;
  }>;
  submissions: Array<{
    id: number;
    assignmentId: number;
    assignmentTitle: string;
    subjectName: string;
    maxScore: number;
    submissionText: string | null;
    attachmentName: string | null;
    isDraft: boolean;
    score: number | null;
    feedback: string | null;
    gradeReleased: boolean;
    status: string;
    submittedAt: string | null;
  }>;
  promotions: Array<{
    id: number;
    action: string;
    isOverridden: boolean;
    notes: string | null;
    fromClassName: string | null;
    toClassName: string | null;
    createdAt: string;
  }>;
}

export function Student360Modal({
  detail,
  onClose,
  onInspectReceipt,
  token,
}: {
  detail: StudentDetailPayload | null;
  onClose: () => void;
  onInspectReceipt: (receiptNumber: string) => void;
  token: string | null;
}) {
  if (!detail) return null;
  const { student, attendance, results, fees, payments, feeSummary, submissions, promotions } = detail;
  const fullName = [student.firstName, student.middleName, student.lastName]
    .filter(Boolean)
    .join(' ');
  const presentCount = attendance.filter((a) => a.status === 'present' || a.status === 'late').length;
  const attRate = attendance.length > 0 ? Math.round((presentCount / attendance.length) * 100) : null;

  return (
    <DirectorModalFrame
      isOpen={Boolean(detail)}
      onClose={onClose}
      title={`${fullName} · ${student.studentCode}`}
      subtitle={`360° Student Inspection Record · ${formatClassLabel(student.className, student.arm)} · Status: ${student.enrollmentStatus}`}
    >
      {/* Identity Header */}
      <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center gap-4">
        {student.profilePictureUrl ? (
          <img
            src={student.profilePictureUrl}
            alt={fullName}
            className="w-16 h-16 rounded-full object-cover border border-[#D8D0C2] shrink-0"
          />
        ) : (
          <div className="w-16 h-16 rounded-full bg-[#0F213E] text-[#FAF7F0] font-serif text-xl font-semibold flex items-center justify-center shrink-0">
            {student.firstName?.[0]}
            {student.lastName?.[0]}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-2 text-xs flex-1">
          <div>
            <span className="text-[#64748B] block">Gender &amp; DOB</span>
            <span className="font-medium text-[#0F213E]">
              {student.gender} · <span className="font-mono">{student.dateOfBirth}</span>
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block">Guardian</span>
            <span className="font-medium text-[#0F213E]">
              {student.guardianName} (<span className="font-mono">{student.guardianPhone}</span>)
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block">Account Security</span>
            <span className="font-medium text-[#0F213E]">
              {student.isActive ? 'Active Account' : 'Deactivated'} ·{' '}
              {student.mustChangePassword ? 'Temp Password Pending' : 'Password Set'}
            </span>
          </div>
          <div className="sm:col-span-3">
            <span className="text-[#64748B]">Residential Address: </span>
            <span className="text-[#0F213E]">{student.residentialAddress || 'Not specified'}</span>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="border border-[#E4DFD5] rounded-md p-3">
          <p className="text-[#64748B]">Total Billed</p>
          <p className="font-mono text-base font-bold text-[#0F213E] tabular-nums">
            {formatNaira(feeSummary.totalBilled)}
          </p>
        </div>
        <div className="border border-[#E4DFD5] rounded-md p-3">
          <p className="text-[#64748B]">Total Paid</p>
          <p className="font-mono text-base font-bold text-[#166534] tabular-nums">
            {formatNaira(feeSummary.totalPaid)}
          </p>
        </div>
        <div className="border border-[#E4DFD5] rounded-md p-3">
          <p className="text-[#64748B]">Outstanding Balance</p>
          <p className="font-mono text-base font-bold text-[#991B1B] tabular-nums">
            {formatNaira(feeSummary.outstandingBalance)}
          </p>
        </div>
        <div className="border border-[#E4DFD5] rounded-md p-3">
          <p className="text-[#64748B]">Attendance Rate</p>
          <p className="font-mono text-base font-bold text-[#0F213E] tabular-nums">
            {attRate !== null ? `${attRate}% (${presentCount}/${attendance.length})` : 'No marks yet'}
          </p>
        </div>
      </div>

      {/* Academic Results (including drafts / submitted / rejected) */}
      <div className="space-y-2">
        <h4 className="font-serif text-base font-semibold text-[#0F213E]">
          Academic Results ({results.length})
        </h4>
        {results.length === 0 ? (
          <p className="text-xs text-[#64748B] italic">No assessment results recorded yet.</p>
        ) : (
          <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                <tr>
                  <th className="py-2 px-3">Session / Term</th>
                  <th className="py-2 px-3">Subject</th>
                  <th className="py-2 px-3">CA / Exam / Total</th>
                  <th className="py-2 px-3">Grade</th>
                  <th className="py-2 px-3">Workflow Status</th>
                  <th className="py-2 px-3">Teacher</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEAE0]">
                {results.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 px-3 whitespace-nowrap">
                      {r.sessionName} · {r.termName}
                    </td>
                    <td className="py-2 px-3 font-medium text-[#0F213E]">{r.subjectName}</td>
                    <td className="py-2 px-3 font-mono tabular-nums">
                      {r.caScore} + {r.examScore} = <strong>{r.totalScore}</strong>
                    </td>
                    <td className="py-2 px-3 font-mono font-semibold">{r.grade}</td>
                    <td className="py-2 px-3">
                      <span className="uppercase font-medium text-[11px]">{r.status}</span>
                      {r.rejectionReason && (
                        <span className="block text-[11px] text-[#991B1B]">
                          Rejected: {r.rejectionReason}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-[#475569]">{r.teacherName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Fees & Payment Receipts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <h4 className="font-serif text-base font-semibold text-[#0F213E]">
            Assigned Bills ({fees.length})
          </h4>
          {fees.length === 0 ? (
            <p className="text-xs text-[#64748B] italic">No bills assigned.</p>
          ) : (
            <div className="border border-[#E4DFD5] rounded-md divide-y divide-[#EFEAE0] text-xs">
              {fees.map((f) => (
                <div key={f.id} className="p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-[#0F213E] truncate">{f.title}</p>
                    <p className="text-[11px] text-[#64748B]">
                      {f.sessionName || '—'} · {f.termName || '—'} · Due {f.dueDate}
                    </p>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <p className="font-semibold text-[#0F213E]">{formatNaira(f.amountDue)}</p>
                    <p className="text-[11px] text-[#64748B]">
                      Paid {formatNaira(f.amountPaid)} · Bal {formatNaira(f.balance)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <h4 className="font-serif text-base font-semibold text-[#0F213E]">
            Payment Ledger ({payments.length})
          </h4>
          {payments.length === 0 ? (
            <p className="text-xs text-[#64748B] italic">No payment transactions recorded.</p>
          ) : (
            <div className="border border-[#E4DFD5] rounded-md divide-y divide-[#EFEAE0] text-xs">
              {payments.map((p) => (
                <div key={p.id} className="p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onInspectReceipt(p.receiptNumber)}
                      className="font-mono font-semibold text-[#8A651D] hover:underline cursor-pointer"
                    >
                      {p.receiptNumber}
                    </button>
                    <p className="text-[11px] text-[#475569] truncate">
                      {p.feeTitle} · {p.paymentMethod} · {p.paymentDate}
                    </p>
                    {p.reversalReason && (
                      <p className="text-[11px] text-[#991B1B]">Reversed: {p.reversalReason}</p>
                    )}
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <p className="font-semibold text-[#0F213E]">{formatNaira(p.amount)}</p>
                    <p className="text-[11px] uppercase text-[#64748B]">
                      {p.transactionType} · {p.status}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Submissions & Attendance & Promotions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <h4 className="font-serif text-base font-semibold text-[#0F213E]">
            Assignment Submissions ({submissions.length})
          </h4>
          {submissions.length === 0 ? (
            <p className="text-xs text-[#64748B] italic">No assignment submissions recorded.</p>
          ) : (
            <div className="border border-[#E4DFD5] rounded-md divide-y divide-[#EFEAE0] text-xs">
              {submissions.map((s) => (
                <div key={s.id} className="p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-[#0F213E] truncate">
                      {s.assignmentTitle} ({s.subjectName})
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      Status: {s.isDraft ? 'Draft' : s.status}
                      {s.score !== null ? ` · Score: ${s.score}/${s.maxScore}` : ''}
                    </p>
                  </div>
                  {s.attachmentName && (
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      icon={<Download className="w-3 h-3" />}
                      onClick={() =>
                        void downloadAuthenticatedFile(
                          `/api/portal/submissions/${s.id}/attachment`,
                          token,
                          s.attachmentName || 'submission'
                        )
                      }
                    >
                      File
                    </ActionButton>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <h4 className="font-serif text-base font-semibold text-[#0F213E]">
            Attendance &amp; Promotion History
          </h4>
          {promotions.length > 0 && (
            <div className="border border-[#E4DFD5] rounded-md p-3 bg-[#FAF7F0] text-xs space-y-1">
              {promotions.map((p) => (
                <div key={p.id}>
                  <span className="font-semibold uppercase text-[#0F213E]">{p.action}</span>:{' '}
                  {p.fromClassName || '—'} → {p.toClassName || 'Graduated'}
                  {p.isOverridden ? ' (Overridden)' : ''}
                </div>
              ))}
            </div>
          )}
          <div className="border border-[#E4DFD5] rounded-md max-h-48 overflow-y-auto divide-y divide-[#EFEAE0] text-xs">
            {attendance.length === 0 ? (
              <p className="p-3 text-[#64748B] italic">No attendance records.</p>
            ) : (
              attendance.slice(0, 25).map((a) => (
                <div key={a.id} className="px-3 py-2 flex items-center justify-between">
                  <span className="font-mono text-[#0F213E]">{a.date}</span>
                  <span className="uppercase font-medium text-[#475569]">{a.status}</span>
                  <span className="text-[#64748B] truncate max-w-[160px]">{a.markedByName}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </DirectorModalFrame>
  );
}

export interface TeacherDetailPayload {
  teacher: {
    id: number;
    teacherCode: string;
    firstName: string;
    lastName: string;
    gender: string;
    phone: string;
    email: string;
    qualification: string;
    employmentStatus: string;
    mustChangePassword: boolean;
    isActive: boolean;
  };
  allocations: Array<{
    id: number;
    className: string;
    arm: string;
    subjectName: string;
    subjectCode: string;
    isClassTeacher: boolean;
    isActive: boolean;
  }>;
  attendanceRecords: Array<{
    id: number;
    date: string;
    checkInTime: string | null;
    checkOutTime: string | null;
    checkInDistanceMeters: number | null;
    checkOutDistanceMeters: number | null;
    isLate: boolean;
    lateMinutes: number;
    status: string;
    durationLabel: string;
  }>;
  gpsAttempts: Array<{
    id: number;
    date: string;
    attemptType: string;
    accuracyMeters: number | null;
    distanceMeters: number | null;
    outcome: string;
    reason: string;
    createdAt: string;
  }>;
  createdAssignments: Array<{
    id: number;
    title: string;
    className: string;
    subjectName: string;
    dueDate: string;
    submissionCount: number;
    gradedCount: number;
  }>;
  resultEntries: Array<{
    id: number;
    className: string;
    subjectName: string;
    studentName: string;
    studentCode: string;
    termName: string;
    sessionName: string;
    totalScore: number;
    grade: string;
    status: string;
  }>;
  teachingSchedule: {
    days: string[];
    slots: AutomaticTimetableSlot[];
  };
}

export function Teacher360Modal({
  detail,
  onClose,
}: {
  detail: TeacherDetailPayload | null;
  onClose: () => void;
}) {
  if (!detail) return null;
  const {
    teacher,
    allocations,
    attendanceRecords,
    gpsAttempts,
    createdAssignments,
    resultEntries,
    teachingSchedule,
  } = detail;
  const fullName = `${teacher.firstName} ${teacher.lastName}`.trim();

  return (
    <DirectorModalFrame
      isOpen={Boolean(detail)}
      onClose={onClose}
      title={`${fullName} · ${teacher.teacherCode}`}
      subtitle={`360° Staff Oversight · ${teacher.qualification} · Status: ${teacher.employmentStatus}`}
    >
      <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div>
          <span className="text-[#64748B] block">Email</span>
          <span className="font-medium text-[#0F213E]">{teacher.email}</span>
        </div>
        <div>
          <span className="text-[#64748B] block">Phone</span>
          <span className="font-mono font-medium text-[#0F213E]">{teacher.phone}</span>
        </div>
        <div>
          <span className="text-[#64748B] block">Account Status</span>
          <span className="font-medium text-[#0F213E]">
            {teacher.isActive ? 'Active' : 'Suspended'} ·{' '}
            {teacher.mustChangePassword ? 'Temp Password Pending' : 'Password Set'}
          </span>
        </div>
      </div>

      {/* Allocations */}
      <div className="space-y-2">
        <h4 className="font-serif text-base font-semibold text-[#0F213E]">
          Class &amp; Subject Allocations ({allocations.length})
        </h4>
        {allocations.length === 0 ? (
          <p className="text-xs text-[#64748B] italic">No allocations found.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
            {allocations.map((a) => (
              <div
                key={a.id}
                className={`border rounded-md p-2.5 ${
                  a.isActive
                    ? 'bg-white border-[#E4DFD5]'
                    : 'bg-[#FAF7F0] border-dashed border-[#CBD5E1] opacity-75'
                }`}
              >
                <p className="font-semibold text-[#0F213E]">
                  {formatClassLabel(a.className, a.arm)} · {a.subjectName}
                </p>
                <p className="text-[11px] text-[#64748B]">
                  {a.isClassTeacher ? 'Class Teacher · ' : ''}
                  {a.isActive ? 'Active Allocation' : 'Ended'}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Teaching Timetable */}
      <div className="space-y-2">
        <h4 className="font-serif text-base font-semibold text-[#0F213E]">
          Derived Teaching Timetable
        </h4>
        <TeacherTimetableReadOnly
          days={teachingSchedule.days}
          slots={teachingSchedule.slots}
        />
      </div>

      {/* GPS Attendance & Attempts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <h4 className="font-serif text-base font-semibold text-[#0F213E]">
            GPS Attendance History ({attendanceRecords.length})
          </h4>
          <div className="border border-[#E4DFD5] rounded-md max-h-56 overflow-y-auto divide-y divide-[#EFEAE0] text-xs">
            {attendanceRecords.length === 0 ? (
              <p className="p-3 text-[#64748B] italic">No check-ins recorded.</p>
            ) : (
              attendanceRecords.map((r) => (
                <div key={r.id} className="p-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-mono font-semibold text-[#0F213E]">{r.date}</p>
                    <p className="text-[11px] text-[#64748B]">
                      In: {r.checkInTime ? formatHHMMTo12h(r.checkInTime) : '—'} · Out:{' '}
                      {r.checkOutTime ? formatHHMMTo12h(r.checkOutTime) : '—'} ({r.durationLabel})
                    </p>
                  </div>
                  <div className="text-right font-mono text-[11px]">
                    <p className={r.isLate ? 'text-[#991B1B] font-semibold' : 'text-[#166534]'}>
                      {r.isLate ? `Late (${r.lateMinutes}m)` : 'On Time'}
                    </p>
                    <p className="text-[#64748B]">
                      {r.checkInDistanceMeters !== null ? `${r.checkInDistanceMeters}m` : '—'}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="font-serif text-base font-semibold text-[#0F213E]">
            Recent GPS Verification Attempts ({gpsAttempts.length})
          </h4>
          <div className="border border-[#E4DFD5] rounded-md max-h-56 overflow-y-auto divide-y divide-[#EFEAE0] text-xs">
            {gpsAttempts.length === 0 ? (
              <p className="p-3 text-[#64748B] italic">No GPS verification attempts logged.</p>
            ) : (
              gpsAttempts.map((g) => (
                <div key={g.id} className="p-2.5 space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-[#0F213E]">
                      {g.date} · {g.attemptType.toUpperCase()}
                    </span>
                    <span
                      className={`text-[11px] font-semibold uppercase ${
                        g.outcome === 'accepted' ? 'text-[#166534]' : 'text-[#991B1B]'
                      }`}
                    >
                      {g.outcome}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#475569]">{g.reason}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Assignments & Results Entered */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <h4 className="font-serif text-base font-semibold text-[#0F213E]">
            Assignments Created ({createdAssignments.length})
          </h4>
          <div className="border border-[#E4DFD5] rounded-md max-h-48 overflow-y-auto divide-y divide-[#EFEAE0] text-xs">
            {createdAssignments.length === 0 ? (
              <p className="p-3 text-[#64748B] italic">No assignments created.</p>
            ) : (
              createdAssignments.map((a) => (
                <div key={a.id} className="p-2.5 flex items-center justify-between">
                  <div>
                    <p className="font-medium text-[#0F213E]">{a.title}</p>
                    <p className="text-[11px] text-[#64748B]">
                      {a.className} · {a.subjectName} · Due {a.dueDate}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-[#475569]">
                    {a.gradedCount}/{a.submissionCount} graded
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="font-serif text-base font-semibold text-[#0F213E]">
            Recent Results Entered ({resultEntries.length})
          </h4>
          <div className="border border-[#E4DFD5] rounded-md max-h-48 overflow-y-auto divide-y divide-[#EFEAE0] text-xs">
            {resultEntries.length === 0 ? (
              <p className="p-3 text-[#64748B] italic">No assessment results entered.</p>
            ) : (
              resultEntries.slice(0, 30).map((r) => (
                <div key={r.id} className="p-2.5 flex items-center justify-between">
                  <div>
                    <p className="font-medium text-[#0F213E]">
                      {r.studentName} ({r.studentCode})
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      {r.className} · {r.subjectName} · {r.termName}
                    </p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-[#0F213E]">
                    {r.totalScore} ({r.grade}) · {r.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </DirectorModalFrame>
  );
}

export function ReceiptPreviewModal({
  receipt,
  onClose,
}: {
  receipt: (PaymentReceiptPdfInput & { outstandingBalance?: number }) | null;
  onClose: () => void;
}) {
  if (!receipt) return null;
  const outstanding =
    receipt.outstandingBalance ?? Math.max(0, receipt.feeAmountDue - receipt.feeAmountPaid);

  return (
    <DirectorModalFrame
      isOpen={Boolean(receipt)}
      onClose={onClose}
      title={`Official Receipt · ${receipt.receiptNumber}`}
      subtitle={`${receipt.studentName} (${receipt.studentCode}) · ${receipt.feeTitle}`}
      maxWidth="max-w-xl"
    >
      <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-4 space-y-2.5 text-xs">
        <div className="flex justify-between">
          <span className="text-[#64748B]">Receipt Number</span>
          <span className="font-mono font-bold text-[#0F213E]">{receipt.receiptNumber}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#64748B]">Student</span>
          <span className="font-medium text-[#0F213E]">
            {receipt.studentName} ({receipt.studentCode})
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#64748B]">Class</span>
          <span className="font-medium text-[#0F213E]">
            {formatClassLabel(receipt.className, receipt.arm)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#64748B]">Fee Item</span>
          <span className="font-medium text-[#0F213E]">{receipt.feeTitle}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#64748B]">Method &amp; Date</span>
          <span className="font-mono text-[#0F213E]">
            {receipt.paymentMethod} · {receipt.paymentDate}
          </span>
        </div>
        <div className="flex justify-between border-t border-[#E4DFD5] pt-2">
          <span className="font-semibold text-[#0F213E]">Transaction Amount</span>
          <span className="font-mono font-bold text-sm text-[#0F213E]">
            {formatNaira(receipt.amount)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#64748B]">Total Fee Billed / Paid</span>
          <span className="font-mono text-[#475569]">
            {formatNaira(receipt.feeAmountDue)} / {formatNaira(receipt.feeAmountPaid)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#64748B]">Remaining Fee Balance</span>
          <span className="font-mono font-semibold text-[#991B1B]">{formatNaira(outstanding)}</span>
        </div>
        {receipt.reference && (
          <div className="flex justify-between">
            <span className="text-[#64748B]">Reference</span>
            <span className="font-mono text-[#0F213E]">{receipt.reference}</span>
          </div>
        )}
        {receipt.recordedByName && (
          <div className="flex justify-between">
            <span className="text-[#64748B]">Recorded By</span>
            <span className="text-[#0F213E]">{receipt.recordedByName}</span>
          </div>
        )}
        {receipt.reversalReason && (
          <div className="text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded p-2">
            Reversal Reason: {receipt.reversalReason}
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-2">
        <ActionButton
          variant="secondary"
          size="sm"
          icon={<Printer className="w-3.5 h-3.5" />}
          onClick={() => void printPaymentReceipt(receipt)}
        >
          Print Receipt
        </ActionButton>
        <ActionButton
          variant="primary"
          size="sm"
          icon={<Download className="w-3.5 h-3.5" />}
          onClick={() => void generatePaymentReceiptPdf(receipt)}
        >
          Download PDF
        </ActionButton>
      </div>
    </DirectorModalFrame>
  );
}

export function AuditDiffModal({
  log,
  onClose,
}: {
  log: {
    id: number;
    actorRole: string;
    actorName: string | null;
    actorPortalId: string | null;
    action: string;
    targetType: string;
    targetId: string | null;
    details: string;
    previousValues: unknown;
    updatedValues: unknown;
    status: string;
    failureReason: string | null;
    createdAt: string;
  } | null;
  onClose: () => void;
}) {
  if (!log) return null;

  return (
    <DirectorModalFrame
      isOpen={Boolean(log)}
      onClose={onClose}
      title={`Audit Event #${log.id} · ${log.action}`}
      subtitle={`${formatUtcToLagosDateTime(log.createdAt)} · Actor: ${log.actorName || log.actorRole} (${log.actorPortalId || log.actorRole})`}
      maxWidth="max-w-3xl"
    >
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3">
        <div>
          <span className="text-[#64748B] block">Module / Target</span>
          <span className="font-mono font-semibold text-[#0F213E]">
            {log.targetType} {log.targetId ? `#${log.targetId}` : ''}
          </span>
        </div>
        <div>
          <span className="text-[#64748B] block">Actor Role</span>
          <span className="uppercase font-semibold text-[#0F213E]">{log.actorRole}</span>
        </div>
        <div>
          <span className="text-[#64748B] block">Status</span>
          <span
            className={`uppercase font-semibold ${
              log.status === 'failure' ? 'text-[#991B1B]' : 'text-[#166534]'
            }`}
          >
            {log.status}
          </span>
        </div>
        <div>
          <span className="text-[#64748B] block">Timestamp (WAT)</span>
          <span className="font-mono text-[#0F213E]">{formatUtcToLagosDateTime(log.createdAt)}</span>
        </div>
      </div>

      <div className="space-y-1">
        <p className="text-xs font-semibold text-[#0F213E]">Recorded Summary</p>
        <p className="text-sm text-[#334155] bg-white border border-[#E4DFD5] rounded-md p-3">
          {log.details}
        </p>
        {log.failureReason && (
          <p className="text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md p-2.5">
            Failure Reason: {log.failureReason}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-[#0F213E] flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-[#8A651D]" />
            Previous Values
          </p>
          <pre className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3 text-[11px] font-mono text-[#334155] overflow-x-auto max-h-64 whitespace-pre-wrap">
            {log.previousValues !== null && log.previousValues !== undefined
              ? JSON.stringify(log.previousValues, null, 2)
              : 'No previous state snapshot captured for this event type.'}
          </pre>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-[#0F213E] flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5 text-[#8A651D]" />
            Updated / New Values
          </p>
          <pre className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3 text-[11px] font-mono text-[#334155] overflow-x-auto max-h-64 whitespace-pre-wrap">
            {log.updatedValues !== null && log.updatedValues !== undefined
              ? JSON.stringify(log.updatedValues, null, 2)
              : 'No updated state snapshot captured for this event type.'}
          </pre>
        </div>
      </div>
    </DirectorModalFrame>
  );
}

export function AssignmentSubmissionsModal({
  data,
  onClose,
  token,
}: {
  data: {
    assignment: {
      id: number;
      title: string;
      instructions: string;
      className: string;
      arm: string;
      subjectName: string;
      teacherName: string;
      dueDate: string;
      maxScore: number;
      attachmentName: string | null;
    };
    submissions: Array<{
      id: number;
      studentCode: string;
      studentName: string;
      submissionText: string | null;
      attachmentName: string | null;
      isDraft: boolean;
      score: number | null;
      feedback: string | null;
      gradeReleased: boolean;
      status: string;
      submittedAt: string | null;
    }>;
  } | null;
  onClose: () => void;
  token: string | null;
}) {
  if (!data) return null;
  const { assignment, submissions } = data;

  return (
    <DirectorModalFrame
      isOpen={Boolean(data)}
      onClose={onClose}
      title={assignment.title}
      subtitle={`${formatClassLabel(assignment.className, assignment.arm)} · ${assignment.subjectName} · Teacher: ${assignment.teacherName} · Due ${assignment.dueDate}`}
    >
      <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-4 space-y-2 text-xs">
        <p className="text-[#334155] leading-relaxed">{assignment.instructions}</p>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="font-mono text-[#0F213E]">Max Score: {assignment.maxScore}</span>
          {assignment.attachmentName && (
            <ActionButton
              variant="secondary"
              size="sm"
              icon={<Download className="w-3.5 h-3.5" />}
              onClick={() =>
                void downloadAuthenticatedFile(
                  `/api/portal/assignments/${assignment.id}/attachment`,
                  token,
                  assignment.attachmentName || 'assignment-file'
                )
              }
            >
              Download Question File ({assignment.attachmentName})
            </ActionButton>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="font-serif text-base font-semibold text-[#0F213E]">
          Student Submissions ({submissions.length})
        </h4>
        {submissions.length === 0 ? (
          <p className="text-xs text-[#64748B] italic">No submissions yet.</p>
        ) : (
          <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                <tr>
                  <th className="py-2 px-3">Student</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3">Score</th>
                  <th className="py-2 px-3">Teacher Feedback</th>
                  <th className="py-2 px-3">Attachment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEAE0]">
                {submissions.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 px-3">
                      <span className="font-medium text-[#0F213E] block">{s.studentName}</span>
                      <span className="font-mono text-[11px] text-[#64748B]">{s.studentCode}</span>
                    </td>
                    <td className="py-2 px-3">
                      <span className="uppercase font-medium">{s.isDraft ? 'Draft' : s.status}</span>
                      {s.submittedAt && (
                        <span className="block font-mono text-[11px] text-[#64748B]">
                          {formatUtcToLagosDateTime(s.submittedAt)}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums">
                      {s.score !== null ? `${s.score} / ${assignment.maxScore}` : 'Pending'}
                      {s.score !== null && (
                        <span className="block text-[11px] text-[#64748B]">
                          {s.gradeReleased ? 'Released' : 'Hidden from student'}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-[#475569] max-w-xs">
                      {s.feedback || s.submissionText || '—'}
                    </td>
                    <td className="py-2 px-3">
                      {s.attachmentName ? (
                        <ActionButton
                          variant="secondary"
                          size="sm"
                          icon={<Download className="w-3 h-3" />}
                          onClick={() =>
                            void downloadAuthenticatedFile(
                              `/api/portal/submissions/${s.id}/attachment`,
                              token,
                              s.attachmentName || 'submission'
                            )
                          }
                        >
                          Download
                        </ActionButton>
                      ) : (
                        <span className="text-[#94A3B8]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DirectorModalFrame>
  );
}

export function ClassRosterModal({
  data,
  onClose,
  onInspectStudent,
}: {
  data: {
    classInfo: {
      id: number;
      name: string;
      arm: string;
      section: string;
      capacity: number;
      label: string;
    };
    students: Array<{
      id: number;
      studentCode: string;
      firstName: string;
      middleName: string | null;
      lastName: string;
      gender: string;
      guardianName: string;
      guardianPhone: string;
      enrollmentStatus: string;
      profilePictureUrl: string | null;
    }>;
    subjects: Array<{
      id: number;
      subjectName: string;
      subjectCode: string;
      isActive: boolean;
      subjectIsActive: boolean;
    }>;
    teachers: Array<{
      id: number;
      teacherId: number;
      teacherName: string;
      teacherCode: string;
      subjectName: string;
      isClassTeacher: boolean;
    }>;
  } | null;
  onClose: () => void;
  onInspectStudent: (studentId: number) => void;
}) {
  if (!data) return null;

  return (
    <DirectorModalFrame
      isOpen={Boolean(data)}
      onClose={onClose}
      title={`${data.classInfo.label} · Class Inspection`}
      subtitle={`${data.classInfo.section} · ${data.students.length} Students · ${data.subjects.length} Subjects`}
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <h4 className="font-serif text-base font-semibold text-[#0F213E]">
            Assigned Teachers ({data.teachers.length})
          </h4>
          <div className="border border-[#E4DFD5] rounded-md divide-y divide-[#EFEAE0] text-xs">
            {data.teachers.length === 0 ? (
              <p className="p-3 text-[#64748B] italic">No active teacher allocations.</p>
            ) : (
              data.teachers.map((t) => (
                <div key={t.id} className="p-2.5 flex items-center justify-between">
                  <div>
                    <p className="font-medium text-[#0F213E]">{t.teacherName}</p>
                    <p className="text-[11px] text-[#64748B]">
                      {t.teacherCode} · {t.subjectName}
                    </p>
                  </div>
                  {t.isClassTeacher && (
                    <span className="text-[11px] font-semibold text-[#8A651D]">Class Teacher</span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="font-serif text-base font-semibold text-[#0F213E]">
            Class Subjects ({data.subjects.length})
          </h4>
          <div className="border border-[#E4DFD5] rounded-md divide-y divide-[#EFEAE0] max-h-52 overflow-y-auto text-xs">
            {data.subjects.map((s) => (
              <div key={s.id} className="p-2.5 flex items-center justify-between">
                <span className="font-medium text-[#0F213E]">
                  {s.subjectName} ({s.subjectCode})
                </span>
                <span className={s.isActive && s.subjectIsActive ? 'text-[#166534]' : 'text-[#94A3B8]'}>
                  {s.isActive && s.subjectIsActive ? 'Active' : 'Inactive'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="font-serif text-base font-semibold text-[#0F213E]">
          Enrolled Students ({data.students.length} / Capacity {data.classInfo.capacity})
        </h4>
        <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
              <tr>
                <th className="py-2 px-3">Student ID</th>
                <th className="py-2 px-3">Full Name</th>
                <th className="py-2 px-3">Gender</th>
                <th className="py-2 px-3">Guardian</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFEAE0]">
              {data.students.map((st) => (
                <tr key={st.id}>
                  <td className="py-2 px-3 font-mono font-medium">{st.studentCode}</td>
                  <td className="py-2 px-3 font-medium text-[#0F213E]">
                    {[st.firstName, st.middleName, st.lastName].filter(Boolean).join(' ')}
                  </td>
                  <td className="py-2 px-3">{st.gender}</td>
                  <td className="py-2 px-3 text-[#475569]">
                    {st.guardianName} ({st.guardianPhone})
                  </td>
                  <td className="py-2 px-3 uppercase">{st.enrollmentStatus}</td>
                  <td className="py-2 px-3 text-right">
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      icon={<Eye className="w-3 h-3" />}
                      onClick={() => {
                        onClose();
                        onInspectStudent(st.id);
                      }}
                    >
                      360° Record
                    </ActionButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </DirectorModalFrame>
  );
}

export function GeofenceCoordPreview({
  latitude,
  longitude,
  radiusMeters,
}: {
  latitude: number;
  longitude: number;
  radiusMeters: number;
}) {
  return (
    <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3 flex items-center justify-between gap-3 text-xs">
      <div className="flex items-center gap-2">
        <MapPin className="w-4 h-4 text-[#8A651D] shrink-0" />
        <div>
          <p className="font-mono font-semibold text-[#0F213E]">
            {latitude.toFixed(6)}, {longitude.toFixed(6)}
          </p>
          <p className="text-[#64748B]">Permitted GPS Check-In Radius: {radiusMeters}m</p>
        </div>
      </div>
    </div>
  );
}
