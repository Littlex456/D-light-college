import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  Calendar,
  Check,
  ClipboardCheck,
  Clock,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  KeyRound,
  Paperclip,
  Printer,
  Receipt,
  Search,
  Users,
} from 'lucide-react';
import { ActionButton, EmptyState, StatusBanner, useAsyncLock } from '../../components/PortalUi';
import { ClassTimetableReadOnly } from '../../components/TimetableGridReadOnly';
import { useAuth } from '../../context/AuthContext';
import { formatClassLabel } from '../../lib/academic-helpers';
import { downloadAuthenticatedFile, readFileAsAttachment, UploadedAttachmentPayload } from '../../lib/fileDownload';
import { generateFeeInvoicePdf, generatePaymentReceiptPdf, printPaymentReceipt } from '../../lib/financePdf';
import { generateReportCardPdf } from '../../lib/reportCardPdf';
import {
  formatHHMMTo12h,
  getLagosDateString,
  getLagosWeekdayName,
} from '../../lib/time-utils';
import {
  buildMergeMap,
  getEffectiveCellTimeWindow,
  normalizeDayMatchKey,
} from '../../lib/timetable-types';
import { downloadClassTimetablePdf } from '../../lib/timetablePdf';
import { ClassmateDirectoryItem, TeacherDirectoryItem } from '../../types/school';
import { PortalNavItem, PortalShell } from './PortalShell';

const NAV_ITEMS: PortalNavItem[] = [
  { id: 'overview', label: 'Dashboard Overview', icon: <GraduationCap className="w-4 h-4" /> },
  { id: 'directories', label: 'Classmates & Teachers', icon: <Users className="w-4 h-4" /> },
  { id: 'timetable', label: 'Class Timetable', icon: <Calendar className="w-4 h-4" /> },
  { id: 'attendance', label: 'Attendance History', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'assignments', label: 'Assignments', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'results', label: 'Results & Report Card', icon: <Award className="w-4 h-4" /> },
  { id: 'fees', label: 'Fees & Payments', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'notices', label: 'Notices & Documents', icon: <Bell className="w-4 h-4" /> },
];

function getInitials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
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

export function StudentDashboard() {
  const { apiFetch, token } = useAuth();
  const { isBusy, runWithLock } = useAsyncLock();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [statusNotice, setStatusNotice] = useState('');
  const [errorNotice, setErrorNotice] = useState('');
  const [data, setData] = useState<any>(null);
  const [directories, setDirectories] = useState<{
    classmates: ClassmateDirectoryItem[];
    teachers: TeacherDirectoryItem[];
  }>({ classmates: [], teachers: [] });

  const [submissionTexts, setSubmissionTexts] = useState<Record<number, string>>({});
  const [submissionAttachments, setSubmissionAttachments] = useState<
    Record<number, UploadedAttachmentPayload | null>
  >({});
  const [submittingAssignmentId, setSubmittingAssignmentId] = useState<number | null>(null);
  const [selectedReportTermId, setSelectedReportTermId] = useState<string>('');
  const [feeFilter, setFeeFilter] = useState<'all' | 'unpaid' | 'partially_paid' | 'paid'>('all');
  const [feeSearch, setFeeSearch] = useState('');
  const [receiptSearch, setReceiptSearch] = useState('');

  const loadStudentPortal = useCallback(async () => {
    setLoading(true);
    try {
      const [dashboardPayload, dirPayload] = await Promise.all([
        apiFetch<any>('/api/student/dashboard'),
        apiFetch<{ classmates: ClassmateDirectoryItem[]; teachers: TeacherDirectoryItem[] }>(
          '/api/student/directories'
        ),
      ]);
      setData(dashboardPayload);
      setDirectories(dirPayload);

      const initialDrafts: Record<number, string> = {};
      for (const asg of dashboardPayload.assignments || []) {
        initialDrafts[asg.id] = asg.mySubmission?.submissionText || '';
      }
      setSubmissionTexts(initialDrafts);

      const cards = dashboardPayload.reportCards || [];
      if (cards.length > 0) {
        setSelectedReportTermId((prev) =>
          prev && cards.some((c: any) => String(c.termId) === prev) ? prev : String(cards[0].termId)
        );
      } else {
        setSelectedReportTermId('');
      }
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Unable to load student portal.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadStudentPortal();
  }, [loadStudentPortal]);

  const presentCount = (data?.attendance || []).filter((a: any) => a.status === 'present').length;
  const totalAttendance = (data?.attendance || []).length;

  const fullStudentName = data
    ? [data.profile.firstName, data.profile.middleName, data.profile.lastName]
        .filter(Boolean)
        .join(' ')
    : '';

  const reportCards: any[] = data?.reportCards || [];
  const activeReportCard =
    reportCards.find((c) => String(c.termId) === selectedReportTermId) || reportCards[0] || null;

  const dynamicComponents: Array<{ name: string; maxScore: number }> =
    (data?.assessmentComponents || []).length > 0
      ? data.assessmentComponents
      : [
          { name: 'CA', maxScore: 30 },
          { name: 'Examination', maxScore: 70 },
        ];

  const handleAssignmentSubmit = async (asg: any, isDraft: boolean) => {
    await runWithLock(`asg-submit-${asg.id}`, async () => {
      setErrorNotice('');
      setStatusNotice('');
      setSubmittingAssignmentId(asg.id);
      try {
        await apiFetch(`/api/student/assignments/${asg.id}/submit`, {
          method: 'POST',
          body: JSON.stringify({
            submissionText: submissionTexts[asg.id] || '',
            isDraft,
            attachment: submissionAttachments[asg.id] || null,
          }),
        });
        setSubmissionAttachments((prev) => ({ ...prev, [asg.id]: null }));
        setStatusNotice(
          isDraft
            ? `Saved draft for "${asg.title}".`
            : `Submitted assignment "${asg.title}" successfully.`
        );
        await loadStudentPortal();
      } catch (err) {
        setErrorNotice(err instanceof Error ? err.message : 'Unable to submit assignment.');
      } finally {
        setSubmittingAssignmentId(null);
      }
    });
  };

  const handleDownloadFile = async (url: string, fallbackName: string, lockKey: string) => {
    await runWithLock(lockKey, async () => {
      setErrorNotice('');
      try {
        await downloadAuthenticatedFile(url, token, fallbackName);
      } catch (err) {
        setErrorNotice(err instanceof Error ? err.message : 'Unable to download file.');
      }
    });
  };

  return (
    <PortalShell
      portalTitle="Student Portal"
      navItems={NAV_ITEMS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
    >
      <div className="space-y-6">
        {statusNotice && (
          <div className="print:hidden">
            <StatusBanner
              type="success"
              message={statusNotice}
              onDismiss={() => setStatusNotice('')}
            />
          </div>
        )}
        {errorNotice && (
          <div className="print:hidden">
            <StatusBanner
              type="error"
              message={errorNotice}
              onDismiss={() => setErrorNotice('')}
            />
          </div>
        )}

        {loading && !data ? (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-8 text-sm text-[#475569]">
            Loading Student Portal...
          </div>
        ) : (
          data && (
            <>
              {/* DASHBOARD OVERVIEW */}
              {activeTab === 'overview' && (() => {
                const todayLagos = data.todayLagosDate || getLagosDateString();
                const todayWeekday = getLagosWeekdayName();
                const todayNorm = normalizeDayMatchKey(todayWeekday);

                const attendanceRows: any[] = data.attendance || [];
                const lateCount = attendanceRows.filter((a) => a.status === 'late').length;
                const attendedCount = presentCount + lateCount;
                const attendancePercent =
                  totalAttendance > 0 ? Math.round((attendedCount / totalAttendance) * 100) : null;
                const todayAttendanceRow = attendanceRows.find((a) => a.date === todayLagos) || null;
                const latestAttendanceRow = todayAttendanceRow || attendanceRows[0] || null;
                const accountStatusRaw =
                  data.profile.accountStatus || data.profile.enrollmentStatus || 'active';

                const allAssignments: any[] = data.assignments || [];
                const pendingAssignments = allAssignments.filter(
                  (asg) => !asg.mySubmission || asg.mySubmission.status === 'draft'
                );
                const overduePendingCount = pendingAssignments.filter(
                  (asg) => asg.dueDate && asg.dueDate < todayLagos
                ).length;
                const upcomingDeadlines = [...pendingAssignments]
                  .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')))
                  .slice(0, 4);

                const latestReportCard = reportCards[0] || null;
                const feesList: any[] = data.fees || [];
                const totalOutstanding =
                  data.financialSummary?.totalOutstanding ??
                  feesList.reduce((acc, f) => acc + Math.max(0, (f.amountDue || 0) - (f.amountPaid || 0)), 0);
                const unpaidBillsCount = feesList.filter(
                  (f) => f.status !== 'paid' && (f.balance ?? f.amountDue - f.amountPaid) > 0
                ).length;

                // Resolve Today's full timetable sequence (including Assembly/Break/Lunch from published sheet)
                const todayScheduleItems: Array<{
                  id: string;
                  periodLabel: string;
                  startTime: string;
                  endTime: string;
                  cellType: string;
                  title: string;
                  subtitle: string | null;
                  room: string | null;
                }> = [];

                if (data.timetableSheet) {
                  const sheet = data.timetableSheet;
                  const rows: any[] = sheet.rows || [];
                  const cols: any[] = sheet.columns || [];
                  const merges: any[] = sheet.merges || [];
                  const cells: any[] = sheet.cells || [];
                  const todayRowIdx = rows.findIndex(
                    (r) => normalizeDayMatchKey(r.label) === todayNorm
                  );
                  if (todayRowIdx !== -1) {
                    const todayRow = rows[todayRowIdx];
                    const mergeLookup = buildMergeMap(cols, rows, merges);
                    const cellMap = new Map(cells.map((c) => [`${c.rowKey}::${c.colKey}`, c]));

                    for (let cIdx = 0; cIdx < cols.length; cIdx++) {
                      const col = cols[cIdx];
                      const mInfo = mergeLookup.get(`${todayRow.key}::${col.key}`);
                      const lookupRowKey = mInfo?.masterRowKey || todayRow.key;
                      const lookupColKey = mInfo?.masterColKey || col.key;
                      if (mInfo?.hidden && mInfo.masterColKey !== col.key) {
                        continue;
                      }
                      const cell = cellMap.get(`${lookupRowKey}::${lookupColKey}`);
                      const effType =
                        cell?.cellType ?? (col.colType !== 'lesson' ? col.colType : 'empty');
                      if (effType === 'empty' && col.colType === 'lesson') {
                        continue;
                      }
                      const win = getEffectiveCellTimeWindow(
                        lookupRowKey,
                        lookupColKey,
                        cell,
                        cols,
                        mergeLookup
                      );
                      const periodLabel =
                        mInfo?.merge && mInfo.merge.colSpan > 1 && cols[cIdx + mInfo.merge.colSpan - 1]
                          ? `${col.label} – ${cols[cIdx + mInfo.merge.colSpan - 1].label}`
                          : col.label;
                      todayScheduleItems.push({
                        id: `${todayRow.key}-${col.key}`,
                        periodLabel,
                        startTime: win?.startTime || col.startTime,
                        endTime: win?.endTime || col.endTime,
                        cellType: effType,
                        title:
                          effType === 'lesson'
                            ? cell?.subjectName || 'Lesson'
                            : cell?.customLabel || col.label,
                        subtitle: effType === 'lesson' ? cell?.teacherName || null : null,
                        room: cell?.room || null,
                      });
                    }
                  }
                } else {
                  for (const slot of data.timetable || []) {
                    if (normalizeDayMatchKey(slot.dayOfWeek) !== todayNorm) continue;
                    todayScheduleItems.push({
                      id: slot.id,
                      periodLabel: slot.periodLabel,
                      startTime: slot.startTime,
                      endTime: slot.endTime,
                      cellType: slot.cellType || 'lesson',
                      title: slot.subjectName,
                      subtitle: slot.teacherName || null,
                      room: slot.room || null,
                    });
                  }
                }

                const recentAnnouncements = (data.announcements || []).slice(0, 3);
                const recentNotifications = (data.notifications || []).slice(0, 3);

                return (
                  <div className="space-y-6">
                    {/* Student Identity & Academic Profile Banner */}
                    <section className="bg-white border border-[#E4DFD5] rounded-lg p-5 sm:p-6 space-y-5">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="flex items-center gap-4 min-w-0">
                          {data.profile.profilePictureUrl ? (
                            <img
                              src={data.profile.profilePictureUrl}
                              alt={fullStudentName}
                              referrerPolicy="no-referrer"
                              className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover border-2 border-[#B58D3D] shrink-0"
                            />
                          ) : (
                            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#0F213E] text-[#FAF7F0] flex items-center justify-center font-serif text-xl font-semibold border-2 border-[#B58D3D] shrink-0">
                              {getInitials(fullStudentName)}
                            </div>
                          )}
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                              <span className="text-[#8A651D] font-semibold">Student Account</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono font-semibold text-[#0F213E] tabular-nums">
                                {data.profile.studentCode}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={`font-semibold capitalize ${
                                  accountStatusRaw === 'active'
                                    ? 'text-[#065F46]'
                                    : 'text-[#991B1B]'
                                }`}
                              >
                                Status: {accountStatusRaw}
                              </span>
                            </div>
                            <h1 className="font-serif text-2xl sm:text-[26px] font-semibold text-[#0F213E] leading-tight">
                              {fullStudentName}
                            </h1>
                            <p className="text-xs text-[#475569]">
                              {data.currentClass
                                ? formatClassLabel(data.currentClass.name, data.currentClass.arm)
                                : 'Pending Class Placement'}
                              <span aria-hidden="true"> · </span>
                              {data.currentAcademicPeriod
                                ? `${data.currentAcademicPeriod.sessionName} · ${data.currentAcademicPeriod.termName}`
                                : 'Academic Period Pending'}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Link
                            to="/change-password"
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0F213E] bg-[#FAF7F0] hover:bg-[#EFEAE0] border border-[#E4DFD5] rounded-md transition-colors whitespace-nowrap"
                          >
                            <KeyRound className="w-3.5 h-3.5 text-[#8A651D]" />
                            <span>Change Password</span>
                          </Link>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pt-4 border-t border-[#EFEAE0] text-sm">
                        <div>
                          <p className="text-xs text-[#64748B]">Student ID</p>
                          <p className="font-mono font-semibold text-[#0F213E] tabular-nums">
                            {data.profile.studentCode}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-[#64748B]">Current Class</p>
                          <p className="font-semibold text-[#0F213E]">
                            {data.currentClass
                              ? formatClassLabel(data.currentClass.name, data.currentClass.arm)
                              : 'Pending Placement'}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-[#64748B]">Academic Session</p>
                          <p className="font-medium text-[#0F213E]">
                            {data.currentAcademicPeriod?.sessionName || 'Not Configured'}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-[#64748B]">Current Term</p>
                          <p className="font-medium text-[#0F213E]">
                            {data.currentAcademicPeriod?.termName || 'Not Configured'}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-[#64748B]">Class Teacher</p>
                          <p className="font-medium text-[#0F213E]">
                            {data.currentClass?.classTeacherName || 'Assigned by Office'}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-[#64748B]">Parent / Guardian</p>
                          <p className="font-medium text-[#0F213E] truncate" title={data.profile.guardianName}>
                            {data.profile.guardianName}
                          </p>
                          <p className="font-mono text-[11px] text-[#64748B] tabular-nums">
                            {data.profile.guardianPhone}
                          </p>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#64748B]">
                        Official student records and profile photos are managed exclusively by the Principal&apos;s office.
                      </p>
                    </section>

                    {/* 4-Card Summary Strip */}
                    <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                      {/* Attendance */}
                      <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 flex flex-col justify-between space-y-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs text-[#64748B]">
                            <span>Attendance</span>
                            <ClipboardCheck className="w-4 h-4 text-[#8A651D]" />
                          </div>
                          <p className="font-serif text-2xl font-bold text-[#0F213E] tabular-nums">
                            {attendancePercent !== null ? `${attendancePercent}%` : '—'}
                          </p>
                          <p className="text-xs text-[#475569] tabular-nums">
                            {totalAttendance > 0
                              ? `${attendedCount} of ${totalAttendance} days (${presentCount} present, ${lateCount} late)`
                              : 'No attendance marked yet'}
                          </p>
                          <p className="text-[11px] text-[#64748B] capitalize">
                            {todayAttendanceRow
                              ? `Today (${todayLagos}): ${todayAttendanceRow.status}`
                              : latestAttendanceRow
                                ? `Last marked (${latestAttendanceRow.date}): ${latestAttendanceRow.status}`
                                : 'Daily status pending'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('attendance')}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F213E] hover:text-[#8A651D] cursor-pointer w-fit"
                        >
                          <span>Attendance History</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Pending Assignments */}
                      <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 flex flex-col justify-between space-y-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs text-[#64748B]">
                            <span>Pending Assignments</span>
                            <BookOpen className="w-4 h-4 text-[#8A651D]" />
                          </div>
                          <p className="font-serif text-2xl font-bold text-[#0F213E] tabular-nums">
                            {pendingAssignments.length}
                          </p>
                          <p className="text-xs text-[#475569] tabular-nums">
                            {pendingAssignments.length === 0
                              ? 'All class assignments submitted'
                              : `${pendingAssignments.length} awaiting final submission`}
                          </p>
                          {overduePendingCount > 0 ? (
                            <p className="text-[11px] font-semibold text-[#991B1B] tabular-nums">
                              {overduePendingCount} past due date
                            </p>
                          ) : (
                            <p className="text-[11px] text-[#64748B] tabular-nums">
                              {allAssignments.length} total posted for your class
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('assignments')}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F213E] hover:text-[#8A651D] cursor-pointer w-fit"
                        >
                          <span>Open Assignments</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Latest Published Results */}
                      <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 flex flex-col justify-between space-y-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs text-[#64748B]">
                            <span>Recent Academic Result</span>
                            <Award className="w-4 h-4 text-[#8A651D]" />
                          </div>
                          <p className="font-serif text-2xl font-bold text-[#0F213E] tabular-nums">
                            {latestReportCard ? `${latestReportCard.averageScore}%` : '—'}
                          </p>
                          <p className="text-xs text-[#475569] tabular-nums">
                            {latestReportCard
                              ? `${latestReportCard.termName} · ${latestReportCard.subjects.length} published subject${latestReportCard.subjects.length === 1 ? '' : 's'}`
                              : 'No published results yet'}
                          </p>
                          <p className="text-[11px] text-[#64748B]">
                            {latestReportCard
                              ? latestReportCard.sessionName
                              : 'Only teacher-published scores appear'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('results')}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F213E] hover:text-[#8A651D] cursor-pointer w-fit"
                        >
                          <span>View Report Card</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Outstanding School Fees */}
                      <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 flex flex-col justify-between space-y-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs text-[#64748B]">
                            <span>Outstanding Fees</span>
                            <CreditCard className="w-4 h-4 text-[#8A651D]" />
                          </div>
                          <p
                            className={`font-serif text-2xl font-bold tabular-nums ${
                              totalOutstanding > 0 ? 'text-[#8A651D]' : 'text-[#065F46]'
                            }`}
                          >
                            ₦{Number(totalOutstanding).toLocaleString('en-NG')}
                          </p>
                          <p className="text-xs text-[#475569] tabular-nums">
                            {totalOutstanding > 0
                              ? `${unpaidBillsCount} unpaid or partial bill${unpaidBillsCount === 1 ? '' : 's'}`
                              : feesList.length > 0
                                ? 'All assigned fees settled'
                                : 'No bills assigned yet'}
                          </p>
                          <p className="text-[11px] text-[#64748B] tabular-nums">
                            Paid: ₦{Number(data.financialSummary?.totalPaid ?? 0).toLocaleString('en-NG')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('fees')}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F213E] hover:text-[#8A651D] cursor-pointer w-fit"
                        >
                          <span>Fees &amp; Receipts</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </section>

                    {/* Detailed Dashboard Sections */}
                    <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                      {/* Left Column: Today's Timetable & Most Recent Results */}
                      <div className="xl:col-span-7 space-y-6">
                        <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 sm:p-6 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                                Today&apos;s Timetable ({todayWeekday})
                              </h2>
                              <p className="text-xs text-[#64748B] font-mono tabular-nums">
                                {todayLagos} · Africa/Lagos
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveTab('timetable')}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F213E] hover:text-[#8A651D] cursor-pointer"
                            >
                              <span>Full Weekly Timetable</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {todayScheduleItems.length === 0 ? (
                            <p className="text-sm text-[#64748B] py-3">
                              No lessons scheduled for {todayWeekday}. Open the full weekly timetable to review upcoming school days.
                            </p>
                          ) : (
                            <div className="divide-y divide-[#EFEAE0]">
                              {todayScheduleItems.map((slot) => {
                                const isSpecial = slot.cellType !== 'lesson';
                                return (
                                  <div
                                    key={slot.id}
                                    className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      <span className="font-mono tabular-nums text-[#0F213E] font-semibold whitespace-nowrap w-36 shrink-0">
                                        {formatHHMMTo12h(slot.startTime)} – {formatHHMMTo12h(slot.endTime)}
                                      </span>
                                      <div className="min-w-0">
                                        <p
                                          className={`font-semibold truncate ${
                                            isSpecial ? 'text-[#8A651D]' : 'text-[#0F213E]'
                                          }`}
                                        >
                                          {slot.title}
                                        </p>
                                        <p className="text-[11px] text-[#64748B] truncate">
                                          {slot.periodLabel}
                                          {slot.subtitle ? ` · ${slot.subtitle}` : ''}
                                          {slot.room ? ` · ${slot.room}` : ''}
                                        </p>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 sm:p-6 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                                Recent Published Results
                              </h2>
                              <p className="text-xs text-[#64748B]">
                                {latestReportCard
                                  ? `${latestReportCard.sessionName} · ${latestReportCard.termName} · Term Average: ${latestReportCard.averageScore}%`
                                  : 'Published terminal assessment performance'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveTab('results')}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F213E] hover:text-[#8A651D] cursor-pointer"
                            >
                              <span>Full Report Card</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {!latestReportCard ? (
                            <p className="text-sm text-[#64748B] py-2">
                              No term results have been published for your account yet. Draft or unpublished scores remain hidden until released by your teachers.
                            </p>
                          ) : (
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs border-collapse">
                                <thead>
                                  <tr className="border-b border-[#E4DFD5] text-[#64748B]">
                                    <th className="py-2 pr-3 font-medium">Subject</th>
                                    <th className="py-2 pr-3 font-medium text-right">Score</th>
                                    <th className="py-2 pr-3 font-medium text-center">Grade</th>
                                    <th className="py-2 font-medium">Remark</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#EFEAE0]">
                                  {latestReportCard.subjects.slice(0, 6).map((subj: any) => (
                                    <tr key={subj.id || subj.subjectCode}>
                                      <td className="py-2 pr-3 font-medium text-[#0F213E]">
                                        {subj.subjectName}
                                      </td>
                                      <td className="py-2 pr-3 text-right font-mono tabular-nums font-semibold">
                                        {subj.totalScore}
                                      </td>
                                      <td className="py-2 pr-3 text-center font-semibold text-[#0F213E]">
                                        {subj.grade}
                                      </td>
                                      <td className="py-2 text-[#475569]">
                                        {subj.teacherRemark || subj.remark}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                              {latestReportCard.subjects.length > 6 && (
                                <p className="text-[11px] text-[#64748B] pt-2">
                                  Showing 6 of {latestReportCard.subjects.length} published subjects.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Right Column: Upcoming Deadlines & Recent Announcements/Notifications */}
                      <div className="xl:col-span-5 space-y-6">
                        <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 sm:p-6 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                                Upcoming Assignment Deadlines
                              </h2>
                              <p className="text-xs text-[#64748B] tabular-nums">
                                {pendingAssignments.length} pending submission
                                {pendingAssignments.length === 1 ? '' : 's'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveTab('assignments')}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F213E] hover:text-[#8A651D] cursor-pointer"
                            >
                              <span>All Assignments</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {upcomingDeadlines.length === 0 ? (
                            <p className="text-sm text-[#64748B] py-2">
                              You have no pending assignments right now.
                            </p>
                          ) : (
                            <div className="divide-y divide-[#EFEAE0]">
                              {upcomingDeadlines.map((asg) => {
                                const isOverdue = Boolean(asg.dueDate && asg.dueDate < todayLagos);
                                const isDraft = asg.mySubmission?.status === 'draft';
                                return (
                                  <div key={asg.id} className="py-2.5 space-y-1 text-xs">
                                    <div className="flex items-start justify-between gap-2">
                                      <p className="font-semibold text-[#0F213E]">{asg.title}</p>
                                      <span
                                        className={`font-mono tabular-nums whitespace-nowrap font-semibold ${
                                          isOverdue ? 'text-[#991B1B]' : 'text-[#8A651D]'
                                        }`}
                                      >
                                        {isOverdue ? `Overdue (${asg.dueDate})` : `Due ${asg.dueDate}`}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-[#64748B]">
                                      {asg.subjectName}
                                      <span aria-hidden="true"> · </span>
                                      {isDraft ? 'Saved Draft' : 'Not Submitted'}
                                      <span aria-hidden="true"> · </span>
                                      <span className="tabular-nums">Max {asg.maxScore} pts</span>
                                    </p>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 sm:p-6 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                                Recent Notices &amp; Alerts
                              </h2>
                              <p className="text-xs text-[#64748B] tabular-nums">
                                {data.unreadNotificationCount || 0} unread notification
                                {(data.unreadNotificationCount || 0) === 1 ? '' : 's'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveTab('notices')}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F213E] hover:text-[#8A651D] cursor-pointer"
                            >
                              <span>All Notices</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {recentNotifications.length === 0 && recentAnnouncements.length === 0 ? (
                            <p className="text-sm text-[#64748B] py-2">
                              No active school announcements or alerts right now.
                            </p>
                          ) : (
                            <div className="divide-y divide-[#EFEAE0] text-xs">
                              {recentNotifications.map((n: any) => (
                                <div key={`notif-${n.id}`} className="py-2.5 space-y-0.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="font-semibold text-[#0F213E]">{n.title}</p>
                                    {!n.isRead && (
                                      <span className="text-[11px] font-semibold text-[#8A651D] whitespace-nowrap">
                                        Unread
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[#475569] line-clamp-2">{n.message}</p>
                                </div>
                              ))}
                              {recentAnnouncements.map((ann: any) => (
                                <div key={`ann-${ann.id}`} className="py-2.5 space-y-0.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="font-semibold text-[#0F213E]">{ann.title}</p>
                                    <span className="text-[11px] font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                                      {ann.publishedAt}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#8A651D]">{ann.category}</p>
                                  <p className="text-[#475569] line-clamp-2">
                                    {ann.summary || ann.body}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </section>
                  </div>
                );
              })()}

              {/* CLASSMATES & TEACHERS DIRECTORY (STRICT PRIVACY) */}
              {activeTab === 'directories' && (
                <div className="space-y-6">
                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                    <div>
                      <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                        Classmates Directory
                      </h2>
                      <p className="text-xs text-[#64748B] mt-1">
                        Showing basic classmate profiles only (name, photo, age, and class).
                      </p>
                    </div>
                    {directories.classmates.length === 0 ? (
                      <EmptyState
                        icon={<Users className="w-5 h-5" />}
                        title="No Classmates Listed"
                        description="Classmates enrolled in your current class will appear here."
                      />
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {directories.classmates.map((mate) => (
                          <div
                            key={mate.id}
                            className="flex items-center gap-3.5 p-4 border border-[#E4DFD5] rounded-md bg-[#FAF7F0]"
                          >
                            {mate.profilePictureUrl ? (
                              <img
                                src={mate.profilePictureUrl}
                                alt={mate.fullName}
                                className="w-12 h-12 rounded-full object-cover border border-[#E4DFD5] shrink-0"
                              />
                            ) : (
                              <div className="w-12 h-12 rounded-full bg-[#0F213E] text-[#FAF7F0] flex items-center justify-center font-serif font-semibold shrink-0">
                                {getInitials(mate.fullName)}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="font-semibold text-sm text-[#0F213E] truncate">
                                {mate.fullName}
                              </p>
                              <p className="text-xs text-[#475569]">
                                {formatClassLabel(mate.className, mate.arm)}
                                {mate.age !== null ? ` · Age ${mate.age}` : ''}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                    <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                      Subject Teachers Directory
                    </h2>
                    {directories.teachers.length === 0 ? (
                      <p className="text-sm text-[#64748B]">No teachers assigned to your class yet.</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {directories.teachers.map((tc) => (
                          <div
                            key={tc.id}
                            className="flex items-start gap-3.5 p-4 border border-[#E4DFD5] rounded-md bg-white"
                          >
                            {tc.profilePictureUrl ? (
                              <img
                                src={tc.profilePictureUrl}
                                alt={tc.fullName}
                                className="w-12 h-12 rounded-full object-cover border border-[#E4DFD5] shrink-0"
                              />
                            ) : (
                              <div className="w-12 h-12 rounded-full bg-[#EFEAE0] text-[#0F213E] flex items-center justify-center font-serif font-semibold shrink-0">
                                {getInitials(tc.fullName)}
                              </div>
                            )}
                            <div className="min-w-0 space-y-0.5">
                              <p className="font-semibold text-sm text-[#0F213E] truncate">
                                {tc.fullName}
                              </p>
                              {tc.qualification && (
                                <p className="text-xs text-[#8A651D]">{tc.qualification}</p>
                              )}
                              <p className="text-xs text-[#475569]">{tc.subjects.join(', ')}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* CLASS TIMETABLE (PUBLISHED SHEET ONLY) */}
              {activeTab === 'timetable' && (
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                        Class Timetable
                      </h2>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        {data.timetableSheet
                          ? `${formatClassLabel(data.timetableSheet.className, data.timetableSheet.arm)} · Published Version v${data.timetableSheet.versionNumber}`
                          : 'Published weekly schedule for your registered class'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        icon={<FileSpreadsheet className="w-3.5 h-3.5" />}
                        disabled={!data.timetableSheet}
                        loading={isBusy('export-student-timetable-xlsx')}
                        loadingLabel="Exporting..."
                        onClick={() =>
                          void runWithLock('export-student-timetable-xlsx', async () => {
                            try {
                              await downloadAuthenticatedFile(
                                '/api/student/timetable/export.xlsx',
                                token,
                                `dlight-class-timetable.xlsx`
                              );
                            } catch (err) {
                              setErrorNotice(
                                err instanceof Error ? err.message : 'Unable to export Excel timetable.'
                              );
                            }
                          })
                        }
                      >
                        Export Excel
                      </ActionButton>
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        icon={<Printer className="w-3.5 h-3.5" />}
                        disabled={!data.timetableSheet}
                        loading={isBusy('export-student-timetable-pdf')}
                        loadingLabel="Generating PDF..."
                        onClick={() =>
                          void runWithLock('export-student-timetable-pdf', async () => {
                            if (!data.timetableSheet) return;
                            try {
                              await downloadClassTimetablePdf(data.timetableSheet);
                            } catch (err) {
                              setErrorNotice(
                                err instanceof Error ? err.message : 'Unable to generate PDF timetable.'
                              );
                            }
                          })
                        }
                      >
                        Print / PDF
                      </ActionButton>
                    </div>
                  </div>
                  <ClassTimetableReadOnly
                    sheet={data.timetableSheet ?? null}
                    fallbackSlots={data.timetable || []}
                  />
                </div>
              )}

              {/* ATTENDANCE HISTORY */}
              {activeTab === 'attendance' && (
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <div>
                    <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                      My Attendance History
                    </h2>
                    <p className="text-xs text-[#64748B] mt-1">
                      Attendance is recorded by your assigned class teacher.
                    </p>
                  </div>
                  {data.attendance.length === 0 ? (
                    <EmptyState
                      icon={<ClipboardCheck className="w-5 h-5" />}
                      title="No Attendance Records Yet"
                      description="Daily attendance logs marked by your class teacher will appear here."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm border-collapse">
                        <thead>
                          <tr className="border-b border-[#E4DFD5] text-xs uppercase text-[#64748B]">
                            <th className="py-2 pr-4">Date</th>
                            <th className="py-2 pr-4">Status</th>
                            <th className="py-2">Remarks</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFEAE0]">
                          {data.attendance.map((row: any) => (
                            <tr key={row.id}>
                              <td className="py-2 pr-4 font-mono text-xs">{row.date}</td>
                              <td className="py-2 pr-4 capitalize font-semibold">{row.status}</td>
                              <td className="py-2 text-xs text-[#64748B]">{row.remarks || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* ASSIGNMENTS & FILE SUBMISSIONS */}
              {activeTab === 'assignments' && (
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                    Class Assignments &amp; Homework
                  </h2>
                  {data.assignments.length === 0 ? (
                    <EmptyState
                      icon={<BookOpen className="w-5 h-5" />}
                      title="No Assignments Posted"
                      description="Homework and class assignments shared by your subject teachers will appear here."
                    />
                  ) : (
                    <div className="space-y-4">
                      {data.assignments.map((asg: any) => {
                        const sub = asg.mySubmission;
                        const isLockedAfterRelease =
                          sub?.status === 'graded' && sub?.gradeReleased === true;
                        const selectedFile = submissionAttachments[asg.id];

                        const statusLabel = !sub
                          ? 'Not Submitted'
                          : sub.status === 'draft'
                            ? 'Saved Draft'
                            : sub.status === 'late_submission'
                              ? 'Late Submission'
                              : sub.status === 'graded'
                                ? sub.gradeReleased
                                  ? `Graded · ${sub.score ?? 0}/${asg.maxScore}`
                                  : 'Submitted & Graded — Pending teacher grade release'
                                : 'Submitted';

                        const statusClass = !sub
                          ? 'bg-[#F1F5F9] border-[#CBD5E1] text-[#475569]'
                          : sub.status === 'draft'
                            ? 'bg-[#FAF7F0] border-[#D6B46B] text-[#8A651D]'
                            : sub.status === 'late_submission'
                              ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#92400E]'
                              : sub.status === 'graded' && !sub.gradeReleased
                                ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A]'
                                : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]';

                        return (
                          <div key={asg.id} className="border border-[#E4DFD5] rounded-md p-4 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="font-semibold text-[#0F213E]">{asg.title}</p>
                                <p className="text-xs text-[#64748B]">
                                  {asg.subjectName} · {asg.teacherName} · Due {asg.dueDate} · Max{' '}
                                  {asg.maxScore} pts
                                </p>
                              </div>
                              <span
                                className={`text-xs font-semibold border px-2.5 py-1 rounded-sm ${statusClass}`}
                              >
                                {statusLabel}
                              </span>
                            </div>

                            <p className="text-sm text-[#475569] whitespace-pre-line">
                              {asg.instructions}
                            </p>

                            {/* Teacher Worksheet Attachment */}
                            {asg.attachmentName && (
                              <div className="flex flex-wrap items-center gap-2">
                                <ActionButton
                                  variant="secondary"
                                  size="sm"
                                  loading={isBusy(`asg-dl-${asg.id}`)}
                                  loadingLabel="Downloading..."
                                  icon={<Download className="w-3.5 h-3.5 text-[#8A651D]" />}
                                  onClick={() =>
                                    handleDownloadFile(
                                      `/api/portal/assignments/${asg.id}/attachment`,
                                      asg.attachmentName,
                                      `asg-dl-${asg.id}`
                                    )
                                  }
                                >
                                  Download Worksheet ({asg.attachmentName})
                                </ActionButton>
                              </div>
                            )}

                            {/* Released Teacher Feedback */}
                            {sub?.gradeReleased && sub?.feedback && (
                              <div className="bg-[#FAF7F0] border border-[#E4DFD5] p-3 rounded-sm text-xs">
                                <span className="font-semibold text-[#0F213E]">Teacher Feedback: </span>
                                <span className="text-[#475569]">{sub.feedback}</span>
                              </div>
                            )}

                            {/* Student Existing Uploaded File */}
                            {sub?.attachmentName && (
                              <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569]">
                                <span>Your uploaded file:</span>
                                <button
                                  type="button"
                                  disabled={isBusy(`sub-dl-${sub.id}`)}
                                  onClick={() =>
                                    handleDownloadFile(
                                      `/api/portal/submissions/${sub.id}/attachment`,
                                      sub.attachmentName,
                                      `sub-dl-${sub.id}`
                                    )
                                  }
                                  className="inline-flex items-center gap-1 text-[#0F213E] font-semibold underline disabled:opacity-50"
                                >
                                  <Paperclip className="w-3 h-3" />
                                  <span>{isBusy(`sub-dl-${sub.id}`) ? 'Downloading...' : sub.attachmentName}</span>
                                </button>
                              </div>
                            )}

                            <div className="space-y-2.5 pt-1">
                              <textarea
                                rows={3}
                                disabled={isLockedAfterRelease}
                                placeholder="Type your assignment answer or notes here..."
                                value={submissionTexts[asg.id] ?? ''}
                                onChange={(e) =>
                                  setSubmissionTexts((prev) => ({
                                    ...prev,
                                    [asg.id]: e.target.value,
                                  }))
                                }
                                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md disabled:opacity-60"
                              />

                              {!isLockedAfterRelease && (
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#CBD5E1] rounded-sm cursor-pointer hover:border-[#0F213E]">
                                      <Paperclip className="w-3.5 h-3.5 text-[#8A651D]" />
                                      <span>Attach File (PDF/Word/Image, max 3MB)</span>
                                      <input
                                        type="file"
                                        accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp"
                                        className="hidden"
                                        onChange={async (e) => {
                                          const file = e.target.files?.[0];
                                          if (!file) return;
                                          setErrorNotice('');
                                          try {
                                            const payload = await readFileAsAttachment(
                                              file,
                                              3 * 1024 * 1024
                                            );
                                            setSubmissionAttachments((prev) => ({
                                              ...prev,
                                              [asg.id]: payload,
                                            }));
                                          } catch (err) {
                                            setErrorNotice(
                                              err instanceof Error
                                                ? err.message
                                                : 'Unable to attach file.'
                                            );
                                          }
                                        }}
                                      />
                                    </label>
                                    {selectedFile && (
                                      <span className="inline-flex items-center gap-2 text-[#0F213E] font-medium">
                                        {selectedFile.name}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSubmissionAttachments((prev) => ({
                                              ...prev,
                                              [asg.id]: null,
                                            }))
                                          }
                                          className="text-[#991B1B] underline"
                                        >
                                          Clear
                                        </button>
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <ActionButton
                                      variant="secondary"
                                      size="sm"
                                      loading={submittingAssignmentId === asg.id || isBusy(`asg-submit-${asg.id}`)}
                                      loadingLabel="Saving Draft..."
                                      onClick={() => handleAssignmentSubmit(asg, true)}
                                    >
                                      Save Draft
                                    </ActionButton>
                                    <ActionButton
                                      variant="primary"
                                      size="sm"
                                      loading={submittingAssignmentId === asg.id || isBusy(`asg-submit-${asg.id}`)}
                                      loadingLabel="Submitting..."
                                      onClick={() => handleAssignmentSubmit(asg, false)}
                                    >
                                      {sub && sub.status !== 'draft'
                                        ? 'Resubmit Final'
                                        : 'Submit Assignment'}
                                    </ActionButton>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* PUBLISHED RESULTS & PRINTABLE / PDF REPORT CARD */}
              {activeTab === 'results' && (
                <div className="space-y-5">
                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
                    <div>
                      <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                        Official Terminal Report Card
                      </h2>
                      <p className="text-xs text-[#64748B]">
                        Published term results from your teachers appear here immediately.
                      </p>
                    </div>

                    {reportCards.length > 0 && activeReportCard && (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Select Term Report Card"
                          value={String(activeReportCard.termId)}
                          onChange={(e) => setSelectedReportTermId(e.target.value)}
                          className="px-3 py-2 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                        >
                          {reportCards.map((card: any) => (
                            <option key={card.termId} value={String(card.termId)}>
                              {card.sessionName} · {card.termName}
                            </option>
                          ))}
                        </select>

                        <ActionButton
                          variant="gold"
                          size="sm"
                          loading={isBusy('report-pdf')}
                          loadingLabel="Preparing PDF..."
                          icon={<Download className="w-3.5 h-3.5" />}
                          onClick={() =>
                            void runWithLock('report-pdf', async () => {
                              await generateReportCardPdf({
                                studentName: fullStudentName,
                                studentCode: data.profile.studentCode,
                                gender: data.profile.gender,
                                profilePictureUrl: data.profile.profilePictureUrl,
                                className: activeReportCard.className,
                                arm: activeReportCard.arm,
                                sessionName: activeReportCard.sessionName,
                                termName: activeReportCard.termName,
                                classTeacherName: data.currentClass?.classTeacherName ?? null,
                                principalRemark:
                                  activeReportCard.subjects.find((s: any) => s.principalRemark)
                                    ?.principalRemark ?? null,
                                subjects: activeReportCard.subjects,
                                totalScoreSum: activeReportCard.totalScoreSum,
                                averageScore: activeReportCard.averageScore,
                                attendanceSummary: activeReportCard.attendanceSummary,
                                assessmentComponents: dynamicComponents,
                                gradingScales: data.gradingScales || [],
                              });
                            })
                          }
                        >
                          Download PDF
                        </ActionButton>

                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0F213E] text-[#FAF7F0] rounded-md"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Print Report Card</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {!activeReportCard ? (
                    <EmptyState
                      icon={<Award className="w-5 h-5" />}
                      title="No Published Results Yet"
                      description="Term results published by your teachers will appear here immediately."
                    />
                  ) : (
                    <div className="bg-white border border-[#E4DFD5] rounded-lg overflow-hidden">
                      {/* Printable School Banner */}
                      <div className="bg-[#0F213E] text-[#FAF7F0] px-6 py-5 border-b-4 border-[#B58D3D] flex flex-wrap items-center justify-between gap-4">
                        <div className="flex items-center gap-3.5">
                          <div className="w-12 h-12 rounded-full border-2 border-[#B58D3D] flex items-center justify-center font-serif font-bold text-[#D6B46B]">
                            DLC
                          </div>
                          <div>
                            <h3 className="font-serif text-xl font-bold tracking-wide">
                              D'LIGHT COLLEGE
                            </h3>
                            <p className="text-[11px] uppercase tracking-widest text-[#D6B46B]">
                              Inspiring Minds, Shaping Futures
                            </p>
                            <p className="text-xs text-[#CBD5E1] mt-0.5">
                              Soyoye, Abeokuta, Ogun State, Nigeria · Official Terminal Report Card
                            </p>
                          </div>
                        </div>
                        {data.profile.profilePictureUrl && (
                          <img
                            src={data.profile.profilePictureUrl}
                            alt={fullStudentName}
                            className="w-14 h-14 rounded-md object-cover border border-[#B58D3D]"
                          />
                        )}
                      </div>

                      <div className="p-6 space-y-6">
                        {/* Student Academic Details */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-4 text-xs">
                          <div>
                            <p className="text-[#64748B]">Student Name</p>
                            <p className="font-semibold text-sm text-[#0F213E]">{fullStudentName}</p>
                          </div>
                          <div>
                            <p className="text-[#64748B]">Student ID</p>
                            <p className="font-mono font-semibold text-sm text-[#0F213E]">
                              {data.profile.studentCode}
                            </p>
                          </div>
                          <div>
                            <p className="text-[#64748B]">Gender</p>
                            <p className="font-medium text-[#0F213E]">{data.profile.gender}</p>
                          </div>
                          <div>
                            <p className="text-[#64748B]">Class</p>
                            <p className="font-semibold text-[#0F213E]">
                              {formatClassLabel(activeReportCard.className, activeReportCard.arm)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[#64748B]">Academic Session</p>
                            <p className="font-semibold text-[#0F213E]">
                              {activeReportCard.sessionName}
                            </p>
                          </div>
                          <div>
                            <p className="text-[#64748B]">Term</p>
                            <p className="font-semibold text-[#0F213E]">
                              {activeReportCard.termName}
                            </p>
                          </div>
                        </div>

                        {/* Subject Grades Table */}
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-sm border-collapse">
                            <thead>
                              <tr className="bg-[#0F213E] text-white text-xs uppercase">
                                <th className="py-2.5 px-3">Subject</th>
                                {dynamicComponents.map((comp) => (
                                  <th key={comp.name} className="py-2.5 px-3 text-center">
                                    {comp.name} ({comp.maxScore})
                                  </th>
                                ))}
                                <th className="py-2.5 px-3 text-center">Total (100)</th>
                                <th className="py-2.5 px-3 text-center">Grade</th>
                                <th className="py-2.5 px-3">Remark</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EFEAE0]">
                              {activeReportCard.subjects.map((subj: any) => {
                                const parsed = parseComponentScores(subj.componentScoresJson);
                                return (
                                  <tr key={subj.id || subj.subjectCode} className="even:bg-[#FAF7F0]">
                                    <td className="py-2.5 px-3 font-medium text-[#0F213E]">
                                      {subj.subjectName}
                                    </td>
                                    {dynamicComponents.map((comp) => {
                                      const val =
                                        parsed[comp.name] !== undefined
                                          ? parsed[comp.name]
                                          : comp.name.toLowerCase().includes('exam')
                                            ? subj.examScore
                                            : subj.caScore;
                                      return (
                                        <td key={comp.name} className="py-2.5 px-3 text-center tabular-nums">
                                          {val}
                                        </td>
                                      );
                                    })}
                                    <td className="py-2.5 px-3 text-center font-semibold tabular-nums">
                                      {subj.totalScore}
                                    </td>
                                    <td className="py-2.5 px-3 text-center font-semibold text-[#0F213E]">
                                      {subj.grade}
                                    </td>
                                    <td className="py-2.5 px-3 text-xs text-[#475569]">
                                      {subj.teacherRemark || subj.remark}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        {/* Overall Academic & Attendance Summaries */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="border border-[#E4DFD5] rounded-md p-4 space-y-1.5 text-xs">
                            <p className="font-semibold text-[#0F213E] uppercase tracking-wider">
                              Overall Academic Performance
                            </p>
                            <p className="text-[#475569]">
                              Published Subjects:{' '}
                              <span className="font-semibold text-[#0F213E]">
                                {activeReportCard.subjects.length}
                              </span>
                            </p>
                            <p className="text-[#475569]">
                              Aggregate Score:{' '}
                              <span className="font-semibold text-[#0F213E] tabular-nums">
                                {activeReportCard.totalScoreSum}
                              </span>
                            </p>
                            <p className="text-[#475569]">
                              Term Average:{' '}
                              <span className="font-semibold text-[#0F213E] tabular-nums">
                                {activeReportCard.averageScore}%
                              </span>
                            </p>
                          </div>

                          <div className="border border-[#E4DFD5] rounded-md p-4 space-y-1.5 text-xs">
                            <p className="font-semibold text-[#0F213E] uppercase tracking-wider">
                              Term Attendance Summary
                            </p>
                            <p className="text-[#475569]">
                              Days Marked:{' '}
                              <span className="font-semibold text-[#0F213E]">
                                {activeReportCard.attendanceSummary.totalMarked}
                              </span>
                            </p>
                            <p className="text-[#475569]">
                              Present:{' '}
                              <span className="font-semibold text-[#065F46]">
                                {activeReportCard.attendanceSummary.presentDays}
                              </span>{' '}
                              · Late:{' '}
                              <span className="font-semibold text-[#8A651D]">
                                {activeReportCard.attendanceSummary.lateDays}
                              </span>{' '}
                              · Absent:{' '}
                              <span className="font-semibold text-[#991B1B]">
                                {activeReportCard.attendanceSummary.absentDays}
                              </span>
                            </p>
                          </div>
                        </div>

                        {/* Principal's Remark & Grading Scale Key */}
                        <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-4 space-y-2 text-xs">
                          <p className="font-semibold text-[#0F213E]">Principal's Remark:</p>
                          <p className="text-[#475569]">
                            {activeReportCard.subjects.find((s: any) => s.principalRemark)
                              ?.principalRemark ||
                              'Official terminal academic report · D\'Light College.'}
                          </p>
                          <div className="pt-2 border-t border-[#E4DFD5] flex flex-wrap justify-between items-end gap-4">
                            <p className="text-[11px] text-[#64748B]">
                              Grading Key:{' '}
                              {(() => {
                                const snap = activeReportCard.subjects.find(
                                  (s: any) => s.gradingSnapshotJson
                                )?.gradingSnapshotJson;
                                let list = data.gradingScales || [];
                                if (snap) {
                                  try {
                                    const parsed = JSON.parse(snap);
                                    if (Array.isArray(parsed) && parsed.length > 0) list = parsed;
                                  } catch {
                                    // keep default
                                  }
                                }
                                return list
                                  .map(
                                    (g: any) =>
                                      `${g.grade}: ${g.minScore}–${g.maxScore} (${g.remark})`
                                  )
                                  .join(' · ');
                              })()}
                            </p>
                            <div className="text-center pt-2">
                              <div className="w-40 border-b border-[#0F213E] mb-1" />
                              <p className="font-semibold text-[#0F213E]">Mr. Wasiu Adio</p>
                              <p className="text-[11px] text-[#64748B]">
                                Principal, D'Light College
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* FEES & PAYMENTS */}
              {activeTab === 'fees' && (() => {
                const feesList: any[] = data.fees || [];
                const paymentHistory: any[] = data.paymentHistory || [];
                const totalBilled =
                  data.financialSummary?.totalBilled ??
                  feesList.reduce((acc, f) => acc + (f.amountDue || 0), 0);
                const totalPaid =
                  data.financialSummary?.totalPaid ??
                  feesList.reduce((acc, f) => acc + (f.amountPaid || 0), 0);
                const totalOutstanding =
                  data.financialSummary?.totalOutstanding ?? Math.max(0, totalBilled - totalPaid);
                const fq = feeSearch.trim().toLowerCase();
                const visibleFees = feesList.filter((f: any) => {
                  const normStatus = f.status === 'partial' ? 'partially_paid' : f.status;
                  const matchesStatus = feeFilter === 'all' || normStatus === feeFilter;
                  const matchesQuery =
                    !fq ||
                    String(f.title || '').toLowerCase().includes(fq) ||
                    String(f.termName || '').toLowerCase().includes(fq) ||
                    String(f.sessionName || '').toLowerCase().includes(fq);
                  return matchesStatus && matchesQuery;
                });
                const rq = receiptSearch.trim().toLowerCase();
                const visiblePayments = paymentHistory.filter((tx: any) => {
                  if (!rq) return true;
                  return (
                    String(tx.receiptNumber || '').toLowerCase().includes(rq) ||
                    String(tx.feeTitle || '').toLowerCase().includes(rq) ||
                    String(tx.reference || '').toLowerCase().includes(rq)
                  );
                });
                const formatSignedNaira = (amt: number) => {
                  const rounded = Math.round(amt);
                  return rounded < 0
                    ? `-₦${Math.abs(rounded).toLocaleString('en-NG')}`
                    : `₦${rounded.toLocaleString('en-NG')}`;
                };

                return (
                  <div className="space-y-6">
                    {/* Summary Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="bg-white border border-[#E4DFD5] rounded-lg p-5">
                        <p className="text-xs uppercase tracking-wider text-[#64748B]">Total Billed</p>
                        <p className="font-serif text-2xl font-bold text-[#0F213E] mt-1 tabular-nums">
                          ₦{totalBilled.toLocaleString('en-NG')}
                        </p>
                        <p className="text-xs text-[#64748B] mt-1">{feesList.length} assigned bill(s)</p>
                      </div>
                      <div className="bg-white border border-[#E4DFD5] rounded-lg p-5">
                        <p className="text-xs uppercase tracking-wider text-[#64748B]">Total Paid</p>
                        <p className="font-serif text-2xl font-bold text-[#065F46] mt-1 tabular-nums">
                          ₦{totalPaid.toLocaleString('en-NG')}
                        </p>
                        <p className="text-xs text-[#64748B] mt-1">
                          {paymentHistory.filter((p: any) => p.transactionType === 'payment' && p.status !== 'reversed').length}{' '}
                          active payment(s)
                        </p>
                      </div>
                      <div className="bg-white border border-[#E4DFD5] rounded-lg p-5">
                        <p className="text-xs uppercase tracking-wider text-[#64748B]">Total Outstanding</p>
                        <p className="font-serif text-2xl font-bold text-[#8A651D] mt-1 tabular-nums">
                          ₦{totalOutstanding.toLocaleString('en-NG')}
                        </p>
                        <p className="text-xs text-[#64748B] mt-1">
                          {totalBilled > 0 && totalOutstanding === 0
                            ? 'All assigned fees settled'
                            : 'Manual payment at school bursary office'}
                        </p>
                      </div>
                    </div>

                    {/* Individual Bills & Downloadable Invoices */}
                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                            Assigned Fee Bills &amp; Invoices
                          </h2>
                          <p className="text-xs text-[#64748B]">
                            Download an official PDF invoice for any bill before settling at the school bursary.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-2.5" />
                            <input
                              value={feeSearch}
                              onChange={(e) => setFeeSearch(e.target.value)}
                              placeholder="Search fee or term..."
                              className="pl-8 pr-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-44"
                            />
                          </div>
                          {(['all', 'unpaid', 'partially_paid', 'paid'] as const).map((statusKey) => (
                            <button
                              key={statusKey}
                              type="button"
                              onClick={() => setFeeFilter(statusKey)}
                              className={`px-2.5 py-1 text-xs font-semibold rounded-sm border ${
                                feeFilter === statusKey
                                  ? 'bg-[#0F213E] text-[#FAF7F0] border-[#0F213E]'
                                  : 'bg-[#FAF7F0] text-[#475569] border-[#E4DFD5]'
                              }`}
                            >
                              {statusKey === 'all'
                                ? 'All'
                                : statusKey === 'partially_paid'
                                  ? 'Partially Paid'
                                  : statusKey === 'paid'
                                    ? 'Paid'
                                    : 'Unpaid'}
                            </button>
                          ))}
                        </div>
                      </div>

                      {visibleFees.length === 0 ? (
                        <EmptyState
                          icon={<CreditCard className="w-5 h-5" />}
                          title="No Fee Bills Match This View"
                          description="Assigned school fees and downloadable invoices will appear here."
                        />
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="border-b border-[#E4DFD5] text-[11px] uppercase text-[#64748B]">
                                <th className="py-2 pr-4">Fee &amp; Period</th>
                                <th className="py-2 pr-4">Charged</th>
                                <th className="py-2 pr-4">Paid</th>
                                <th className="py-2 pr-4">Balance</th>
                                <th className="py-2 pr-4">Deadline</th>
                                <th className="py-2 pr-4">Status</th>
                                <th className="py-2 text-right">Invoice PDF</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EFEAE0]">
                              {visibleFees.map((f: any) => {
                                const normStatus = f.status === 'partial' ? 'partially_paid' : f.status;
                                const balance = f.balance ?? Math.max(0, f.amountDue - f.amountPaid);
                                return (
                                  <tr key={f.id}>
                                    <td className="py-3 pr-4">
                                      <p className="font-semibold text-[#0F213E]">{f.title}</p>
                                      <p className="text-[11px] text-[#64748B]">
                                        {f.sessionName || 'Current'} · {f.termName || 'General'} ·{' '}
                                        {f.isCompulsory === false ? 'Optional' : 'Compulsory'}
                                      </p>
                                      {f.description && (
                                        <p className="text-[11px] text-[#475569] mt-0.5">{f.description}</p>
                                      )}
                                    </td>
                                    <td className="py-3 pr-4 tabular-nums">
                                      ₦{Number(f.amountDue).toLocaleString('en-NG')}
                                    </td>
                                    <td className="py-3 pr-4 tabular-nums text-[#065F46] font-semibold">
                                      ₦{Number(f.amountPaid).toLocaleString('en-NG')}
                                    </td>
                                    <td className="py-3 pr-4 tabular-nums font-semibold text-[#0F213E]">
                                      ₦{Number(balance).toLocaleString('en-NG')}
                                    </td>
                                    <td className="py-3 pr-4 font-mono">{f.dueDate}</td>
                                    <td className="py-3 pr-4">
                                      <span
                                        className={`inline-block px-2 py-0.5 text-[11px] font-semibold border rounded-sm ${
                                          normStatus === 'paid'
                                            ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                                            : normStatus === 'partially_paid'
                                              ? 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]'
                                              : 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                                        }`}
                                      >
                                        {normStatus === 'partially_paid'
                                          ? 'Partially paid'
                                          : normStatus === 'paid'
                                            ? 'Paid'
                                            : 'Unpaid'}
                                      </span>
                                    </td>
                                    <td className="py-3 text-right">
                                      <ActionButton
                                        variant="secondary"
                                        size="sm"
                                        icon={<Download className="w-3 h-3" />}
                                        loading={isBusy(`stu-inv-${f.id}`)}
                                        loadingLabel="Preparing..."
                                        onClick={() =>
                                          void runWithLock(`stu-inv-${f.id}`, async () => {
                                            await generateFeeInvoicePdf({
                                              billId: f.id,
                                              studentName: fullStudentName,
                                              studentCode: data.profile.studentCode,
                                              className: data.currentClass?.name || data.classInfo?.name,
                                              arm: data.currentClass?.arm || data.classInfo?.arm,
                                              sessionName: f.sessionName,
                                              termName: f.termName,
                                              title: f.title,
                                              description: f.description,
                                              isCompulsory: f.isCompulsory,
                                              amountDue: f.amountDue,
                                              amountPaid: f.amountPaid,
                                              status: normStatus,
                                              dueDate: f.dueDate,
                                            });
                                          })
                                        }
                                      >
                                        Invoice
                                      </ActionButton>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Immutable Payment History & Printable / Downloadable Receipts */}
                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
                            Payment History &amp; Official Receipts
                          </h3>
                          <p className="text-xs text-[#64748B]">
                            Download PDF receipts or print copies for payments recorded by the school bursary.
                          </p>
                        </div>
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-2.5" />
                          <input
                            value={receiptSearch}
                            onChange={(e) => setReceiptSearch(e.target.value)}
                            placeholder="Search receipt # or fee..."
                            className="pl-8 pr-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-52"
                          />
                        </div>
                      </div>

                      {visiblePayments.length === 0 ? (
                        <EmptyState
                          icon={<Receipt className="w-5 h-5" />}
                          title="No Fee Payments Recorded Yet"
                          description="Official bursary receipts will appear here once a payment is confirmed."
                        />
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="border-b border-[#E4DFD5] text-[11px] uppercase text-[#64748B]">
                                <th className="py-2 pr-4">Receipt #</th>
                                <th className="py-2 pr-4">Date</th>
                                <th className="py-2 pr-4">Fee Item</th>
                                <th className="py-2 pr-4">Method &amp; Ref</th>
                                <th className="py-2 pr-4">Amount</th>
                                <th className="py-2 pr-4">Status</th>
                                <th className="py-2 text-right">Receipt PDF &amp; Print</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EFEAE0]">
                              {visiblePayments.map((tx: any) => {
                                const isReversed = tx.status === 'reversed';
                                const isReversalRow = tx.transactionType === 'reversal';
                                const isAdjRow = tx.transactionType === 'adjustment';
                                const receiptPayload = {
                                  receiptNumber: tx.receiptNumber,
                                  paymentDate: tx.paymentDate,
                                  paymentMethod: tx.paymentMethod,
                                  amount: tx.amount,
                                  effectiveAmount: tx.effectiveAmount,
                                  reference: tx.reference,
                                  notes: tx.notes,
                                  transactionType: tx.transactionType,
                                  status: tx.status,
                                  reversalReason: tx.reversalReason,
                                  studentName: fullStudentName,
                                  studentCode: data.profile.studentCode,
                                  className: data.currentClass?.name || data.classInfo?.name,
                                  arm: data.currentClass?.arm || data.classInfo?.arm,
                                  feeTitle: tx.feeTitle,
                                  sessionName: tx.sessionName,
                                  termName: tx.termName,
                                  feeAmountDue: tx.feeAmountDue,
                                  feeAmountPaid: tx.feeAmountPaid,
                                  recordedByName: tx.recordedByName || 'Mr. Wasiu Adio (Principal)',
                                };
                                return (
                                  <tr key={tx.id} className={isReversed ? 'bg-[#FEF2F2]/40' : ''}>
                                    <td className="py-3 pr-4 font-mono font-semibold text-[#0F213E]">
                                      {tx.receiptNumber}
                                    </td>
                                    <td className="py-3 pr-4 tabular-nums">{tx.paymentDate}</td>
                                    <td className="py-3 pr-4">
                                      <p className="font-medium text-[#0F213E]">{tx.feeTitle}</p>
                                      <p className="text-[11px] text-[#64748B]">
                                        {tx.sessionName || 'Current'} · {tx.termName || 'General'}
                                      </p>
                                      {tx.notes && (
                                        <p className="text-[11px] text-[#475569] mt-0.5">{tx.notes}</p>
                                      )}
                                    </td>
                                    <td className="py-3 pr-4">
                                      <p>{tx.paymentMethod}</p>
                                      <p className="text-[11px] text-[#64748B]">{tx.reference || '—'}</p>
                                    </td>
                                    <td
                                      className={`py-3 pr-4 tabular-nums font-bold ${
                                        isReversed
                                          ? 'line-through text-[#991B1B]'
                                          : Number(tx.amount) < 0
                                            ? 'text-[#991B1B]'
                                            : 'text-[#065F46]'
                                      }`}
                                    >
                                      {formatSignedNaira(Number(tx.amount))}
                                    </td>
                                    <td className="py-3 pr-4">
                                      <span
                                        className={`inline-block px-2 py-0.5 text-[11px] font-semibold border rounded-sm ${
                                          isReversed || isReversalRow
                                            ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                                            : isAdjRow
                                              ? 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]'
                                              : 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                                        }`}
                                      >
                                        {isReversalRow
                                          ? 'Reversal'
                                          : isAdjRow
                                            ? 'Adjustment'
                                            : isReversed
                                              ? 'Reversed'
                                              : 'Confirmed'}
                                      </span>
                                    </td>
                                    <td className="py-3 text-right">
                                      <div className="inline-flex items-center gap-2">
                                        <ActionButton
                                          variant="primary"
                                          size="sm"
                                          icon={<Download className="w-3 h-3" />}
                                          loading={isBusy(`stu-rct-dl-${tx.id}`)}
                                          loadingLabel="Saving..."
                                          onClick={() =>
                                            void runWithLock(`stu-rct-dl-${tx.id}`, async () => {
                                              await generatePaymentReceiptPdf(receiptPayload);
                                            })
                                          }
                                        >
                                          PDF
                                        </ActionButton>
                                        <ActionButton
                                          variant="secondary"
                                          size="sm"
                                          icon={<Printer className="w-3 h-3" />}
                                          loading={isBusy(`stu-rct-prt-${tx.id}`)}
                                          loadingLabel="Printing..."
                                          onClick={() =>
                                            void runWithLock(`stu-rct-prt-${tx.id}`, async () => {
                                              await printPaymentReceipt(receiptPayload);
                                            })
                                          }
                                        >
                                          Print
                                        </ActionButton>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* NOTICES, ANNOUNCEMENTS & DOCUMENTS */}
              {activeTab === 'notices' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                    <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                      School &amp; Class Announcements
                    </h2>
                    {data.announcements.length === 0 ? (
                      <EmptyState
                        icon={<Bell className="w-5 h-5" />}
                        title="No Active Announcements"
                        description="School and class updates from the Principal will appear here."
                      />
                    ) : (
                      data.announcements.map((ann: any) => (
                        <div key={ann.id} className="border-b border-[#EFEAE0] pb-4 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-sm text-[#0F213E]">{ann.title}</p>
                            {ann.priority && ann.priority !== 'normal' && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold uppercase bg-[#0F213E] text-[#FAF7F0] rounded-sm">
                                {ann.priority}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#64748B]">
                            {ann.category} · {ann.publishedAt}
                          </p>
                          {ann.imageUrl && (
                            <img
                              src={ann.imageUrl}
                              alt={ann.title}
                              className="w-full max-h-48 object-cover rounded-md border border-[#E4DFD5]"
                            />
                          )}
                          <p className="text-xs text-[#475569] leading-relaxed">{ann.body}</p>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="space-y-6">
                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
                          <Bell className="w-4 h-4 text-[#8A651D]" />
                          <span>Notifications</span>
                          {(data.unreadNotificationCount || 0) > 0 && (
                            <span className="text-[11px] font-semibold bg-[#B58D3D] text-[#0F213E] px-2 py-0.5 rounded-full">
                              {data.unreadNotificationCount} unread
                            </span>
                          )}
                        </h2>
                        {(data.unreadNotificationCount || 0) > 0 && (
                          <ActionButton
                            variant="ghost"
                            size="sm"
                            loading={isBusy('mark-all-read')}
                            loadingLabel="Marking..."
                            onClick={() =>
                              void runWithLock('mark-all-read', async () => {
                                try {
                                  await apiFetch('/api/portal/notifications/read-all', {
                                    method: 'POST',
                                  });
                                  await loadStudentPortal();
                                } catch (err) {
                                  setErrorNotice(
                                    err instanceof Error
                                      ? err.message
                                      : 'Unable to mark notifications read.'
                                  );
                                }
                              })
                            }
                          >
                            Mark all read
                          </ActionButton>
                        )}
                      </div>
                      {data.notifications.length === 0 ? (
                        <EmptyState
                          icon={<Bell className="w-5 h-5" />}
                          title="No Notifications Yet"
                          description="Important reminders and result alerts will appear here."
                        />
                      ) : (
                        data.notifications.map((n: any) => (
                          <div
                            key={n.id}
                            className={`border rounded-md p-3 text-xs flex items-start justify-between gap-3 ${
                              n.isRead
                                ? 'border-[#EFEAE0] bg-white'
                                : 'border-[#D6B46B] bg-[#FAF7F0]'
                            }`}
                          >
                            <div>
                              <p className="font-semibold text-[#0F213E]">{n.title}</p>
                              <p className="text-[#475569] mt-0.5">{n.message}</p>
                            </div>
                            {!n.isRead && (
                              <ActionButton
                                variant="primary"
                                size="sm"
                                loading={isBusy(`read-notif-${n.id}`)}
                                loadingLabel="Saving..."
                                icon={<Check className="w-3 h-3" />}
                                onClick={() =>
                                  void runWithLock(`read-notif-${n.id}`, async () => {
                                    try {
                                      await apiFetch(`/api/portal/notifications/${n.id}/read`, {
                                        method: 'POST',
                                      });
                                      await loadStudentPortal();
                                    } catch (err) {
                                      setErrorNotice(
                                        err instanceof Error
                                          ? err.message
                                          : 'Unable to mark notification read.'
                                      );
                                    }
                                  })
                                }
                              >
                                Mark read
                              </ActionButton>
                            )}
                          </div>
                        ))
                      )}
                    </div>

                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                      <h2 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[#8A651D]" />
                        <span>Student Documents &amp; Handbooks</span>
                      </h2>
                      {data.documents.length === 0 ? (
                        <EmptyState
                          icon={<FileText className="w-5 h-5" />}
                          title="No Documents Published"
                          description="School calendars, handbooks, and circulars will appear here."
                        />
                      ) : (
                        data.documents.map((doc: any) => (
                          <div
                            key={doc.id}
                            className="border border-[#EFEAE0] rounded-md p-3 text-xs flex items-start justify-between gap-3"
                          >
                            <div className="space-y-1">
                              <p className="font-semibold text-[#0F213E]">{doc.title}</p>
                              <p className="text-[11px] text-[#8A651D]">
                                {doc.category} · {doc.fileSizeLabel} · Published {doc.publishedAt || '—'}
                              </p>
                              <p className="text-[#475569]">{doc.description}</p>
                            </div>
                            <ActionButton
                              variant="primary"
                              size="sm"
                              loading={isBusy(`dl-doc-${doc.id}`)}
                              loadingLabel="Downloading..."
                              icon={<Download className="w-3 h-3" />}
                              onClick={() =>
                                handleDownloadFile(
                                  `/api/portal/documents/${doc.id}/download`,
                                  doc.pdfFilename || `${doc.slug}.pdf`,
                                  `dl-doc-${doc.id}`
                                )
                              }
                            >
                              PDF
                            </ActionButton>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )
        )}
      </div>
    </PortalShell>
  );
}
