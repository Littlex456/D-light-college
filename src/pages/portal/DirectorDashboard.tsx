import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  BookOpen,
  Calendar,
  ClipboardCheck,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  History,
  LayoutDashboard,
  Megaphone,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { ClassTimetableReadOnly } from '../../components/TimetableGridReadOnly';
import { ActionButton, EmptyState, StatusBanner, useAsyncLock } from '../../components/PortalUi';
import { useAuth } from '../../context/AuthContext';
import { formatClassLabel } from '../../lib/academic-helpers';
import { downloadAuthenticatedFile } from '../../lib/fileDownload';
import { PaymentReceiptPdfInput } from '../../lib/financePdf';
import { formatHHMMTo12h, formatUtcToLagosDateTime, getLagosMonthString } from '../../lib/time-utils';
import { TimetableConflict, TimetableSheetDTO } from '../../lib/timetable-types';
import {
  AssignmentSubmissionsModal,
  AuditDiffModal,
  ClassRosterModal,
  formatNaira,
  GeofenceCoordPreview,
  ReceiptPreviewModal,
  Student360Modal,
  StudentDetailPayload,
  Teacher360Modal,
  TeacherDetailPayload,
} from './DirectorInspectionModals';
import { PortalNavItem, PortalShell } from './PortalShell';

const NAV_ITEMS: PortalNavItem[] = [
  { id: 'overview', label: 'Executive Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'students', label: 'Students & 360°', icon: <GraduationCap className="w-4 h-4" /> },
  { id: 'teachers', label: 'Teachers & Staff', icon: <Users className="w-4 h-4" /> },
  { id: 'academics', label: 'Classes & Subjects', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'attendance', label: 'Attendance & GPS', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'results', label: 'Results & Promotions', icon: <Award className="w-4 h-4" /> },
  { id: 'assignments', label: 'Assignments', icon: <FileText className="w-4 h-4" /> },
  { id: 'timetables', label: 'Timetables', icon: <Calendar className="w-4 h-4" /> },
  { id: 'finance', label: 'Fees & Finance', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'content', label: 'Comms & Admissions', icon: <Megaphone className="w-4 h-4" /> },
  { id: 'settings', label: 'School Settings', icon: <Settings className="w-4 h-4" /> },
  { id: 'reports', label: 'Reports & Exports', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'audit', label: 'Audit Logs', icon: <History className="w-4 h-4" /> },
];

function downloadCsvFile(filename: string, headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>) {
  const escape = (val: unknown) => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface OverviewPayload {
  today: string;
  stats: {
    activeStudents: number;
    totalStudents: number;
    activeTeachers: number;
    totalTeachers: number;
    totalClasses: number;
    totalSubjects: number;
    activeSubjects: number;
    pendingAdmissions: number;
    totalAdmissions: number;
    newEnquiries: number;
    totalEnquiries: number;
    presentToday: number;
    absentToday: number;
    lateToday: number;
    teacherPresentToday: number;
    teacherLateToday: number;
    teacherGpsRejectionsToday: number;
    publishedResultsCount: number;
    draftResultsCount: number;
    submittedResultsCount: number;
    rejectedResultsCount: number;
    averageScoreOverall: number;
    passRatePercent: number;
    totalFeesDue: number;
    totalFeesPaid: number;
    totalFeesOutstanding: number;
    collectionRatePercent: number;
    totalPaymentsCount: number;
    totalReversedCount: number;
    publishedTimetablesCount: number;
    draftTimetablesCount: number;
    auditLogsCount: number;
  };
  currentSession: { id: number; name: string } | null;
  currentTerm: { id: number; name: string } | null;
  classes: Array<{
    id: number;
    name: string;
    arm: string;
    section: string;
    capacity: number;
    enrolledCount: number;
    classTeacherName: string | null;
  }>;
  recentAnnouncements: Array<{
    id: number;
    title: string;
    category: string;
    audience: string;
    priority: string;
    isPublished: boolean;
    publishedAt: string | null;
  }>;
  recentAudits: Array<{
    id: number;
    actorRole: string;
    actorName: string | null;
    actorPortalId: string | null;
    action: string;
    targetType: string;
    targetId: string | null;
    details: string;
    status: string;
    failureReason: string | null;
    createdAt: string;
  }>;
}

interface StudentListRow {
  id: number;
  studentCode: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  gender: string;
  classId: number | null;
  className: string | null;
  arm: string | null;
  guardianName: string;
  guardianPhone: string;
  profilePictureUrl: string | null;
  enrollmentStatus: string;
  isActive: boolean;
  totalBilled: number;
  totalPaid: number;
  outstandingBalance: number;
  attendanceTotal: number;
  attendanceRatePercent: number | null;
  resultsCount: number;
  publishedResultsCount: number;
}

interface TeacherListRow {
  id: number;
  teacherCode: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  qualification: string;
  employmentStatus: string;
  isActive: boolean;
  assignedClasses: string[];
  assignedSubjects: string[];
  isClassTeacherOf: string[];
  monthlyAttendanceDays: number;
  monthlyLateDays: number;
  assignmentsCreatedCount: number;
  resultsEnteredCount: number;
  resultsPublishedCount: number;
}

interface AuditLogEntry {
  id: number;
  actorUserId: number | null;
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
}

export function DirectorDashboard() {
  const { apiFetch, token } = useAuth();
  const { isBusy, runWithLock } = useAsyncLock();

  const [activeTab, setActiveTab] = useState<string>('overview');
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);

  // Tab datasets
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [students, setStudents] = useState<StudentListRow[]>([]);
  const [teachers, setTeachers] = useState<TeacherListRow[]>([]);
  const [academics, setAcademics] = useState<any>(null);
  const [attendanceData, setAttendanceData] = useState<any>(null);
  const [attendanceMonth, setAttendanceMonth] = useState<string>(() => getLagosMonthString());
  const [resultsData, setResultsData] = useState<any>(null);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [timetableData, setTimetableData] = useState<any>(null);
  const [selectedTimetableClassId, setSelectedTimetableClassId] = useState<number | null>(null);
  const [selectedTimetableMode, setSelectedTimetableMode] = useState<'published' | 'draft' | 'version'>('published');
  const [selectedVersionSheet, setSelectedVersionSheet] = useState<TimetableSheetDTO | null>(null);
  const [financeData, setFinanceData] = useState<any>(null);
  const [contentSettings, setContentSettings] = useState<any>(null);
  const [reportsData, setReportsData] = useState<any>(null);
  const [reportSessionId, setReportSessionId] = useState<string>('');
  const [reportTermId, setReportTermId] = useState<string>('');
  const [reportClassId, setReportClassId] = useState<string>('');

  // Audit logs filters & data
  const [auditData, setAuditData] = useState<{
    logs: AuditLogEntry[];
    totalCount: number;
    filters: { actions: string[]; targetTypes: string[]; roles: string[] };
  } | null>(null);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditRole, setAuditRole] = useState('all');
  const [auditTarget, setAuditTarget] = useState('all');
  const [auditAction, setAuditAction] = useState('all');
  const [auditStatus, setAuditStatus] = useState('all');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');
  const [auditOffset, setAuditOffset] = useState(0);

  // Inspection modals
  const [studentDetail, setStudentDetail] = useState<StudentDetailPayload | null>(null);
  const [teacherDetail, setTeacherDetail] = useState<TeacherDetailPayload | null>(null);
  const [classRoster, setClassRoster] = useState<any>(null);
  const [assignmentSubmissions, setAssignmentSubmissions] = useState<any>(null);
  const [receiptPreview, setReceiptPreview] = useState<
    (PaymentReceiptPdfInput & { outstandingBalance?: number }) | null
  >(null);
  const [selectedAuditDiff, setSelectedAuditDiff] = useState<AuditLogEntry | null>(null);

  // Local module filters / subtabs
  const [studentQuery, setStudentQuery] = useState('');
  const [studentClassFilter, setStudentClassFilter] = useState('all');
  const [studentStatusFilter, setStudentStatusFilter] = useState('all');
  const [teacherQuery, setTeacherQuery] = useState('');
  const [teacherStatusFilter, setTeacherStatusFilter] = useState('all');
  const [academicsSubTab, setAcademicsSubTab] = useState<'classes' | 'subjects' | 'allocations'>('classes');
  const [subjectQuery, setSubjectQuery] = useState('');
  const [attendanceSubTab, setAttendanceSubTab] = useState<'monthly' | 'teacher_logs' | 'gps_attempts' | 'student_logs'>('monthly');
  const [studentAttQuery, setStudentAttQuery] = useState('');
  const [resultsSubTab, setResultsSubTab] = useState<'results' | 'grading' | 'audit' | 'promotions' | 'sessions'>('results');
  const [resultStatusFilter, setResultStatusFilter] = useState('all');
  const [resultClassFilter, setResultClassFilter] = useState('all');
  const [resultQuery, setResultQuery] = useState('');
  const [assignmentQuery, setAssignmentQuery] = useState('');
  const [financeSubTab, setFinanceSubTab] = useState<'bills' | 'transactions' | 'students' | 'classes' | 'structures' | 'audit'>('bills');
  const [financeQuery, setFinanceQuery] = useState('');
  const [billStatusFilter, setBillStatusFilter] = useState('all');
  const [receiptLookupCode, setReceiptLookupCode] = useState('');
  const [contentSubTab, setContentSubTab] = useState<'announcements' | 'gallery' | 'documents' | 'notifications' | 'admissions' | 'enquiries'>('announcements');

  const loadTab = useCallback(
    async (tab: string) => {
      setError(null);
      try {
        if (tab === 'overview') {
          const res = await apiFetch<OverviewPayload>('/api/director/overview');
          setOverview(res);
        } else if (tab === 'students') {
          const res = await apiFetch<{ students: StudentListRow[] }>('/api/director/students');
          setStudents(res.students || []);
        } else if (tab === 'teachers') {
          const res = await apiFetch<{ teachers: TeacherListRow[] }>('/api/director/teachers');
          setTeachers(res.teachers || []);
        } else if (tab === 'academics') {
          const res = await apiFetch('/api/director/academics');
          setAcademics(res);
        } else if (tab === 'attendance') {
          const res = await apiFetch(
            `/api/director/attendance?month=${encodeURIComponent(attendanceMonth)}`
          );
          setAttendanceData(res);
        } else if (tab === 'results') {
          const res = await apiFetch('/api/director/results');
          setResultsData(res);
        } else if (tab === 'assignments') {
          const res = await apiFetch<{ assignments: any[] }>('/api/director/assignments');
          setAssignments(res.assignments || []);
        } else if (tab === 'timetables') {
          const qs = selectedTimetableClassId ? `?classId=${selectedTimetableClassId}` : '';
          const res = await apiFetch<any>(`/api/director/timetables${qs}`);
          setTimetableData(res);
          if (!selectedTimetableClassId && res.selectedClassId) {
            setSelectedTimetableClassId(res.selectedClassId);
          }
          setSelectedVersionSheet(null);
          if (res.publishedSheet) {
            setSelectedTimetableMode('published');
          } else if (res.draftSheet) {
            setSelectedTimetableMode('draft');
          }
        } else if (tab === 'finance') {
          const res = await apiFetch('/api/director/finance');
          setFinanceData(res);
        } else if (tab === 'content' || tab === 'settings') {
          const res = await apiFetch('/api/director/content-settings');
          setContentSettings(res);
        } else if (tab === 'reports') {
          const params = new URLSearchParams();
          if (reportSessionId) params.set('sessionId', reportSessionId);
          if (reportTermId) params.set('termId', reportTermId);
          if (reportClassId) params.set('classId', reportClassId);
          const qs = params.toString() ? `?${params.toString()}` : '';
          const res = await apiFetch(`/api/director/reports${qs}`);
          setReportsData(res);
        } else if (tab === 'audit') {
          const params = new URLSearchParams();
          if (auditSearch.trim()) params.set('search', auditSearch.trim());
          if (auditRole !== 'all') params.set('actorRole', auditRole);
          if (auditTarget !== 'all') params.set('targetType', auditTarget);
          if (auditAction !== 'all') params.set('action', auditAction);
          if (auditStatus !== 'all') params.set('status', auditStatus);
          if (auditFrom) params.set('dateFrom', auditFrom);
          if (auditTo) params.set('dateTo', auditTo);
          params.set('limit', '100');
          params.set('offset', String(auditOffset));
          const res = await apiFetch<any>(`/api/director/audit-logs?${params.toString()}`);
          setAuditData(res);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to load oversight data.');
      }
    },
    [
      apiFetch,
      attendanceMonth,
      auditAction,
      auditFrom,
      auditOffset,
      auditRole,
      auditSearch,
      auditStatus,
      auditTarget,
      auditTo,
      reportClassId,
      reportSessionId,
      reportTermId,
      selectedTimetableClassId,
    ]
  );

  useEffect(() => {
    void loadTab(activeTab);
  }, [activeTab, loadTab]);

  async function inspectStudent(studentId: number) {
    await runWithLock(`inspect-student-${studentId}`, async () => {
      try {
        const res = await apiFetch<StudentDetailPayload>(`/api/director/students/${studentId}`);
        setStudentDetail(res);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to load student 360° profile.');
      }
    });
  }

  async function inspectTeacher(teacherId: number) {
    await runWithLock(`inspect-teacher-${teacherId}`, async () => {
      try {
        const res = await apiFetch<TeacherDetailPayload>(`/api/director/teachers/${teacherId}`);
        setTeacherDetail(res);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to load teacher 360° profile.');
      }
    });
  }

  async function inspectClassRoster(classId: number) {
    await runWithLock(`inspect-class-${classId}`, async () => {
      try {
        const res = await apiFetch(`/api/director/classes/${classId}/students`);
        setClassRoster(res);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to load class roster.');
      }
    });
  }

  async function inspectSubmissions(assignmentId: number) {
    await runWithLock(`inspect-assign-${assignmentId}`, async () => {
      try {
        const res = await apiFetch(`/api/director/assignments/${assignmentId}/submissions`);
        setAssignmentSubmissions(res);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to load assignment submissions.');
      }
    });
  }

  async function inspectReceiptByNumber(receiptNumber: string) {
    await runWithLock(`inspect-receipt-${receiptNumber}`, async () => {
      try {
        const res = await apiFetch<{ receipt: PaymentReceiptPdfInput & { outstandingBalance?: number } }>(
          `/api/portal/receipts/${encodeURIComponent(receiptNumber)}`
        );
        setReceiptPreview(res.receipt);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to retrieve receipt.');
      }
    });
  }

  async function inspectTimetableVersion(sheetId: number) {
    await runWithLock(`tt-ver-${sheetId}`, async () => {
      try {
        const res = await apiFetch<{ sheet: TimetableSheetDTO }>(
          `/api/director/timetables/versions/${sheetId}`
        );
        setSelectedVersionSheet(res.sheet);
        setSelectedTimetableMode('version');
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to load timetable version.');
      }
    });
  }

  // Filtered views
  const studentClassOptions = useMemo(
    () => Array.from(new Set(students.map((s) => formatClassLabel(s.className, s.arm)))).sort(),
    [students]
  );

  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    return students.filter((s) => {
      const clsLabel = formatClassLabel(s.className, s.arm);
      if (studentClassFilter !== 'all' && clsLabel !== studentClassFilter) return false;
      if (studentStatusFilter !== 'all' && s.enrollmentStatus !== studentStatusFilter) return false;
      if (!q) return true;
      const fullName = `${s.firstName} ${s.middleName || ''} ${s.lastName}`.toLowerCase();
      return (
        fullName.includes(q) ||
        s.studentCode.toLowerCase().includes(q) ||
        s.guardianName.toLowerCase().includes(q) ||
        s.guardianPhone.toLowerCase().includes(q)
      );
    });
  }, [studentClassFilter, studentQuery, studentStatusFilter, students]);

  const filteredTeachers = useMemo(() => {
    const q = teacherQuery.trim().toLowerCase();
    return teachers.filter((t) => {
      if (teacherStatusFilter !== 'all' && t.employmentStatus !== teacherStatusFilter) return false;
      if (!q) return true;
      const name = `${t.firstName} ${t.lastName}`.toLowerCase();
      return (
        name.includes(q) ||
        t.teacherCode.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.assignedSubjects.join(' ').toLowerCase().includes(q) ||
        t.assignedClasses.join(' ').toLowerCase().includes(q)
      );
    });
  }, [teacherQuery, teacherStatusFilter, teachers]);

  const activeTimetableSheet: TimetableSheetDTO | null = useMemo(() => {
    if (!timetableData) return null;
    if (selectedTimetableMode === 'version' && selectedVersionSheet) return selectedVersionSheet;
    if (selectedTimetableMode === 'draft' && timetableData.draftSheet) return timetableData.draftSheet;
    return timetableData.publishedSheet ?? timetableData.draftSheet ?? null;
  }, [selectedTimetableMode, selectedVersionSheet, timetableData]);

  return (
    <PortalShell
      portalTitle="Director Oversight Portal"
      navItems={NAV_ITEMS}
      activeTab={activeTab}
      onSelectTab={(tab) => {
        setError(null);
        setInfoNotice(null);
        setActiveTab(tab);
      }}
    >
      <div className="space-y-6">
        {/* Explicit Executive Read-Only Oversight Banner */}
        <div className="bg-white border border-[#B58D3D] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-md bg-[#FAF7F0] border border-[#E4DFD5] flex items-center justify-center text-[#8A651D] shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <p className="font-serif text-base font-semibold text-[#0F213E]">
                Executive Read-Only Oversight Mode
              </p>
              <p className="text-xs text-[#475569] leading-relaxed">
                Complete inspection visibility across all 15 school modules, drafts, financial ledgers, and audit trails. All operational modifications are disabled for the Director role.
              </p>
            </div>
          </div>
          <ActionButton
            variant="secondary"
            size="sm"
            loading={isBusy('refresh-tab')}
            loadingLabel="Refreshing..."
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => void runWithLock('refresh-tab', () => loadTab(activeTab))}
          >
            Refresh View
          </ActionButton>
        </div>

        {error && <StatusBanner type="error" message={error} onDismiss={() => setError(null)} />}
        {infoNotice && (
          <StatusBanner type="info" message={infoNotice} onDismiss={() => setInfoNotice(null)} />
        )}

        {/* ====================================================================
            1. EXECUTIVE OVERVIEW
        ==================================================================== */}
        {activeTab === 'overview' && overview && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                  School-Wide Executive Summary
                </h1>
                <p className="text-xs text-[#64748B]">
                  {overview.currentSession?.name || 'No current session'} ·{' '}
                  {overview.currentTerm?.name || 'No active term'} · Lagos Date:{' '}
                  <span className="font-mono">{overview.today}</span>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-white border border-[#E4DFD5] rounded-lg p-4">
                <p className="text-xs text-[#64748B]">Students (Active / Total)</p>
                <p className="font-mono text-2xl font-bold text-[#0F213E] tabular-nums mt-1">
                  {overview.stats.activeStudents} / {overview.stats.totalStudents}
                </p>
                <p className="text-[11px] text-[#64748B] mt-1">
                  {overview.stats.totalClasses} classes · {overview.stats.activeSubjects} active subjects
                </p>
              </div>

              <div className="bg-white border border-[#E4DFD5] rounded-lg p-4">
                <p className="text-xs text-[#64748B]">Teaching Staff</p>
                <p className="font-mono text-2xl font-bold text-[#0F213E] tabular-nums mt-1">
                  {overview.stats.activeTeachers} / {overview.stats.totalTeachers}
                </p>
                <p className="text-[11px] text-[#64748B] mt-1">
                  Checked in today: {overview.stats.teacherPresentToday} (Late: {overview.stats.teacherLateToday}, GPS Blocked: {overview.stats.teacherGpsRejectionsToday})
                </p>
              </div>

              <div className="bg-white border border-[#E4DFD5] rounded-lg p-4">
                <p className="text-xs text-[#64748B]">Fee Collection Rate</p>
                <p className="font-mono text-2xl font-bold text-[#166534] tabular-nums mt-1">
                  {overview.stats.collectionRatePercent}%
                </p>
                <p className="text-[11px] text-[#64748B] font-mono mt-1">
                  Paid {formatNaira(overview.stats.totalFeesPaid)} / {formatNaira(overview.stats.totalFeesDue)}
                </p>
              </div>

              <div className="bg-white border border-[#E4DFD5] rounded-lg p-4">
                <p className="text-xs text-[#64748B]">Academic Results</p>
                <p className="font-mono text-2xl font-bold text-[#0F213E] tabular-nums mt-1">
                  {overview.stats.averageScoreOverall}% avg
                </p>
                <p className="text-[11px] text-[#64748B] mt-1">
                  {overview.stats.publishedResultsCount} published · {overview.stats.draftResultsCount + overview.stats.submittedResultsCount} pending
                </p>
              </div>
            </div>

            {/* Secondary Metrics Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="bg-white border border-[#E4DFD5] rounded-md p-3">
                <span className="text-[#64748B] block">Student Attendance Today</span>
                <span className="font-mono font-semibold text-[#0F213E]">
                  {overview.stats.presentToday} Present · {overview.stats.lateToday} Late ·{' '}
                  {overview.stats.absentToday} Absent
                </span>
              </div>
              <div className="bg-white border border-[#E4DFD5] rounded-md p-3">
                <span className="text-[#64748B] block">Outstanding Fee Balance</span>
                <span className="font-mono font-semibold text-[#991B1B]">
                  {formatNaira(overview.stats.totalFeesOutstanding)}
                </span>
              </div>
              <div className="bg-white border border-[#E4DFD5] rounded-md p-3">
                <span className="text-[#64748B] block">Timetables Published / Drafts</span>
                <span className="font-mono font-semibold text-[#0F213E]">
                  {overview.stats.publishedTimetablesCount} Published · {overview.stats.draftTimetablesCount} Drafts
                </span>
              </div>
              <div className="bg-white border border-[#E4DFD5] rounded-md p-3">
                <span className="text-[#64748B] block">Admissions &amp; Audit Events</span>
                <span className="font-mono font-semibold text-[#0F213E]">
                  {overview.stats.pendingAdmissions} Pending Apps · {overview.stats.auditLogsCount} Logs
                </span>
              </div>
            </div>

            {/* Classes Snapshot + Recent Audit Events */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                    Class Enrollment &amp; Class Teachers
                  </h2>
                  <ActionButton variant="ghost" size="sm" onClick={() => setActiveTab('academics')}>
                    View All
                  </ActionButton>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="border-b border-[#E4DFD5] text-[#64748B]">
                      <tr>
                        <th className="py-2 pr-3">Class</th>
                        <th className="py-2 pr-3">Section</th>
                        <th className="py-2 pr-3">Enrolled / Cap</th>
                        <th className="py-2">Class Teacher</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {overview.classes.map((c) => (
                        <tr key={c.id}>
                          <td className="py-2 pr-3 font-medium text-[#0F213E]">
                            {formatClassLabel(c.name, c.arm)}
                          </td>
                          <td className="py-2 pr-3 text-[#475569]">{c.section}</td>
                          <td className="py-2 pr-3 font-mono tabular-nums">
                            {c.enrolledCount} / {c.capacity}
                          </td>
                          <td className="py-2 text-[#475569]">{c.classTeacherName || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                    Latest Recorded School Actions
                  </h2>
                  <ActionButton variant="ghost" size="sm" onClick={() => setActiveTab('audit')}>
                    Full Audit Trail
                  </ActionButton>
                </div>
                <div className="divide-y divide-[#EFEAE0] text-xs max-h-[380px] overflow-y-auto">
                  {overview.recentAudits.map((a) => (
                    <div key={a.id} className="py-2.5 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#0F213E]">
                          {a.action} · {a.targetType}
                        </span>
                        <span className="font-mono text-[11px] text-[#64748B]">
                          {formatUtcToLagosDateTime(a.createdAt)}
                        </span>
                      </div>
                      <p className="text-[#475569]">{a.details}</p>
                      <p className="text-[11px] text-[#64748B]">
                        Actor: {a.actorName || a.actorRole} ({a.actorRole}) · Status: {a.status}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ====================================================================
            2. STUDENTS & 360° INSPECTION
        ==================================================================== */}
        {activeTab === 'students' && (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                  Student Directory &amp; 360° Records ({filteredStudents.length})
                </h1>
                <p className="text-xs text-[#64748B]">
                  Click &ldquo;Inspect 360° Record&rdquo; on any student to view grades, bills, receipts, attendance, submissions, and promotions.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-2.5" />
                  <input
                    value={studentQuery}
                    onChange={(e) => setStudentQuery(e.target.value)}
                    placeholder="Search name, ID, guardian..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-56"
                  />
                </div>
                <select
                  value={studentClassFilter}
                  onChange={(e) => setStudentClassFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  <option value="all">All Classes</option>
                  {studentClassOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={studentStatusFilter}
                  onChange={(e) => setStudentStatusFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="graduated">Graduated</option>
                  <option value="withdrawn">Withdrawn</option>
                </select>
              </div>
            </div>

            {filteredStudents.length === 0 ? (
              <EmptyState title="No matching students" description="Adjust your search or class filter." />
            ) : (
              <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                    <tr>
                      <th className="py-2.5 px-3">Student</th>
                      <th className="py-2.5 px-3">Class</th>
                      <th className="py-2.5 px-3">Guardian</th>
                      <th className="py-2.5 px-3">Attendance</th>
                      <th className="py-2.5 px-3">Results</th>
                      <th className="py-2.5 px-3">Financial Balance</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Oversight</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0]">
                    {filteredStudents.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2.5">
                            {s.profilePictureUrl ? (
                              <img
                                src={s.profilePictureUrl}
                                alt={s.firstName}
                                className="w-8 h-8 rounded-full object-cover border border-[#E4DFD5]"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-[#EFEAE0] text-[#0F213E] font-semibold flex items-center justify-center">
                                {s.firstName?.[0]}
                                {s.lastName?.[0]}
                              </div>
                            )}
                            <div>
                              <p className="font-medium text-[#0F213E]">
                                {[s.firstName, s.middleName, s.lastName].filter(Boolean).join(' ')}
                              </p>
                              <p className="font-mono text-[11px] text-[#64748B]">
                                {s.studentCode} · {s.gender}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-medium">
                          {formatClassLabel(s.className, s.arm)}
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="text-[#0F213E]">{s.guardianName}</p>
                          <p className="font-mono text-[11px] text-[#64748B]">{s.guardianPhone}</p>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          {s.attendanceRatePercent !== null
                            ? `${s.attendanceRatePercent}% (${s.attendanceTotal}d)`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          {s.publishedResultsCount} pub / {s.resultsCount} total
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          <p className={s.outstandingBalance > 0 ? 'text-[#991B1B] font-semibold' : 'text-[#166534]'}>
                            Bal: {formatNaira(s.outstandingBalance)}
                          </p>
                          <p className="text-[11px] text-[#64748B]">
                            Paid {formatNaira(s.totalPaid)} / {formatNaira(s.totalBilled)}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 uppercase font-medium">{s.enrollmentStatus}</td>
                        <td className="py-2.5 px-3 text-right">
                          <ActionButton
                            variant="secondary"
                            size="sm"
                            loading={isBusy(`inspect-student-${s.id}`)}
                            icon={<Eye className="w-3.5 h-3.5" />}
                            onClick={() => void inspectStudent(s.id)}
                          >
                            Inspect 360°
                          </ActionButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ====================================================================
            3. TEACHERS & 360° STAFF OVERSIGHT
        ==================================================================== */}
        {activeTab === 'teachers' && (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                  Teaching Staff Oversight ({filteredTeachers.length})
                </h1>
                <p className="text-xs text-[#64748B]">
                  Inspect teacher subject allocations, derived timetables, GPS punctuality, assignments, and results entered.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-2.5" />
                  <input
                    value={teacherQuery}
                    onChange={(e) => setTeacherQuery(e.target.value)}
                    placeholder="Search teacher, ID, subject..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-56"
                  />
                </div>
                <select
                  value={teacherStatusFilter}
                  onChange={(e) => setTeacherStatusFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>

            {filteredTeachers.length === 0 ? (
              <EmptyState title="No matching teachers" description="Adjust your search filter." />
            ) : (
              <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                    <tr>
                      <th className="py-2.5 px-3">Teacher</th>
                      <th className="py-2.5 px-3">Assigned Classes &amp; Subjects</th>
                      <th className="py-2.5 px-3">Month GPS Check-ins</th>
                      <th className="py-2.5 px-3">Activity Output</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Oversight</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0]">
                    {filteredTeachers.map((t) => (
                      <tr key={t.id}>
                        <td className="py-2.5 px-3">
                          <p className="font-medium text-[#0F213E]">
                            {t.firstName} {t.lastName}
                          </p>
                          <p className="font-mono text-[11px] text-[#64748B]">
                            {t.teacherCode} · {t.email}
                          </p>
                          <p className="text-[11px] text-[#64748B]">{t.qualification}</p>
                        </td>
                        <td className="py-2.5 px-3 max-w-xs">
                          <p className="text-[#0F213E] font-medium">
                            {t.assignedClasses.length > 0 ? t.assignedClasses.join(', ') : 'No classes'}
                          </p>
                          <p className="text-[11px] text-[#64748B]">
                            {t.assignedSubjects.length > 0 ? t.assignedSubjects.join(', ') : 'No subjects'}
                          </p>
                          {t.isClassTeacherOf.length > 0 && (
                            <p className="text-[11px] font-semibold text-[#8A651D]">
                              Class Teacher: {t.isClassTeacherOf.join(', ')}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          <p>{t.monthlyAttendanceDays} days</p>
                          <p className="text-[11px] text-[#64748B]">Late: {t.monthlyLateDays}</p>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          <p>{t.assignmentsCreatedCount} tasks</p>
                          <p className="text-[11px] text-[#64748B]">
                            {t.resultsPublishedCount}/{t.resultsEnteredCount} results pub
                          </p>
                        </td>
                        <td className="py-2.5 px-3 uppercase font-medium">{t.employmentStatus}</td>
                        <td className="py-2.5 px-3 text-right">
                          <ActionButton
                            variant="secondary"
                            size="sm"
                            loading={isBusy(`inspect-teacher-${t.id}`)}
                            icon={<Eye className="w-3.5 h-3.5" />}
                            onClick={() => void inspectTeacher(t.id)}
                          >
                            Inspect 360°
                          </ActionButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ====================================================================
            4. CLASSES, SUBJECTS & ALLOCATIONS
        ==================================================================== */}
        {activeTab === 'academics' && academics && (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                  Classes, Subjects &amp; Teacher Allocations
                </h1>
                <p className="text-xs text-[#64748B]">
                  Read-only inspection of all 12 school classes, curriculum subjects, and staff assignments.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['classes', `Classes (${academics.classes?.length || 0})`],
                    ['subjects', `Subjects (${academics.subjects?.length || 0})`],
                    ['allocations', `Allocations (${academics.assignments?.length || 0})`],
                  ] as const
                ).map(([key, label]) => (
                  <ActionButton
                    key={key}
                    variant={academicsSubTab === key ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => setAcademicsSubTab(key)}
                  >
                    {label}
                  </ActionButton>
                ))}
              </div>
            </div>

            {academicsSubTab === 'classes' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {academics.classes.map((c: any) => (
                  <div
                    key={c.id}
                    className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-lg p-4 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <p className="font-serif text-lg font-semibold text-[#0F213E]">
                        {formatClassLabel(c.name, c.arm)}
                      </p>
                      <p className="text-xs text-[#64748B]">{c.section}</p>
                      <p className="font-mono text-xs text-[#0F213E] mt-2">
                        Active Enrolled: <strong>{c.enrolledCount}</strong> / Capacity {c.capacity}
                      </p>
                    </div>
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      loading={isBusy(`inspect-class-${c.id}`)}
                      icon={<Eye className="w-3.5 h-3.5" />}
                      onClick={() => void inspectClassRoster(c.id)}
                    >
                      Inspect Roster &amp; Subjects
                    </ActionButton>
                  </div>
                ))}
              </div>
            )}

            {academicsSubTab === 'subjects' && (
              <div className="space-y-3">
                <input
                  value={subjectQuery}
                  onChange={(e) => setSubjectQuery(e.target.value)}
                  placeholder="Filter subjects by name, code, or section..."
                  className="px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-72"
                />
                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Code</th>
                        <th className="py-2 px-3">Subject Name</th>
                        <th className="py-2 px-3">Section</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {academics.subjects
                        .filter((s: any) => {
                          const q = subjectQuery.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            s.name.toLowerCase().includes(q) ||
                            s.code.toLowerCase().includes(q) ||
                            s.section.toLowerCase().includes(q)
                          );
                        })
                        .map((s: any) => (
                          <tr key={s.id}>
                            <td className="py-2 px-3 font-mono font-semibold">{s.code}</td>
                            <td className="py-2 px-3 font-medium text-[#0F213E]">{s.name}</td>
                            <td className="py-2 px-3 text-[#475569]">{s.section}</td>
                            <td className="py-2 px-3">
                              <span className={s.isActive ? 'text-[#166534] font-medium' : 'text-[#991B1B]'}>
                                {s.isActive ? 'Active' : 'Deactivated'}
                              </span>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {academicsSubTab === 'allocations' && (
              <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                    <tr>
                      <th className="py-2 px-3">Teacher</th>
                      <th className="py-2 px-3">Class</th>
                      <th className="py-2 px-3">Subject</th>
                      <th className="py-2 px-3">Role</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0]">
                    {academics.assignments.map((a: any) => (
                      <tr key={a.id}>
                        <td className="py-2 px-3">
                          <span className="font-medium text-[#0F213E]">{a.teacherName}</span>{' '}
                          <span className="font-mono text-[11px] text-[#64748B]">({a.teacherCode})</span>
                        </td>
                        <td className="py-2 px-3">{formatClassLabel(a.className, a.arm)}</td>
                        <td className="py-2 px-3">{a.subjectName}</td>
                        <td className="py-2 px-3">
                          {a.isClassTeacher ? 'Class Teacher & Subject Teacher' : 'Subject Teacher'}
                        </td>
                        <td className="py-2 px-3">
                          <span className={a.isActive ? 'text-[#166534] font-medium' : 'text-[#64748B]'}>
                            {a.isActive ? 'Active' : 'Ended'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ====================================================================
            5. ATTENDANCE & GPS MONITORING
        ==================================================================== */}
        {activeTab === 'attendance' && attendanceData && (
          <div className="space-y-4">
            <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                    Attendance &amp; GPS Geofence Oversight
                  </h1>
                  <p className="text-xs text-[#64748B]">
                    Resumption: <span className="font-mono">{formatHHMMTo12h(attendanceData.geofence.resumptionTime)}</span> · Grace:{' '}
                    <span className="font-mono">{attendanceData.geofence.gracePeriodMinutes} mins</span> · Closing:{' '}
                    <span className="font-mono">{formatHHMMTo12h(attendanceData.geofence.closingTime)}</span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-[#64748B]">Month:</label>
                  <input
                    type="month"
                    value={attendanceMonth}
                    onChange={(e) => setAttendanceMonth(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md font-mono"
                  />
                </div>
              </div>

              <GeofenceCoordPreview
                latitude={attendanceData.geofence.latitude}
                longitude={attendanceData.geofence.longitude}
                radiusMeters={attendanceData.geofence.radiusMeters}
              />

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['monthly', 'Monthly Staff Summary'],
                    ['teacher_logs', `Teacher GPS Logs (${attendanceData.teacherAttendance.length})`],
                    ['gps_attempts', `GPS Verification Attempts (${attendanceData.teacherAttempts.length})`],
                    ['student_logs', `Student Daily Attendance (${attendanceData.studentAttendance.length})`],
                  ] as const
                ).map(([k, label]) => (
                  <ActionButton
                    key={k}
                    variant={attendanceSubTab === k ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => setAttendanceSubTab(k)}
                  >
                    {label}
                  </ActionButton>
                ))}
              </div>

              {attendanceSubTab === 'monthly' && (
                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Teacher</th>
                        <th className="py-2 px-3">Days Checked In</th>
                        <th className="py-2 px-3">On Time</th>
                        <th className="py-2 px-3">Late</th>
                        <th className="py-2 px-3">Checked Out</th>
                        <th className="py-2 px-3">Rejected GPS Attempts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {attendanceData.monthlyTeacherSummary.map((r: any) => (
                        <tr key={r.teacherId}>
                          <td className="py-2 px-3">
                            <span className="font-medium text-[#0F213E]">{r.teacherName}</span>{' '}
                            <span className="font-mono text-[11px] text-[#64748B]">({r.teacherCode})</span>
                          </td>
                          <td className="py-2 px-3 font-mono">{r.daysCheckedIn}</td>
                          <td className="py-2 px-3 font-mono text-[#166534]">{r.onTimeDays}</td>
                          <td className="py-2 px-3 font-mono text-[#991B1B]">{r.lateDays}</td>
                          <td className="py-2 px-3 font-mono">{r.checkedOutDays}</td>
                          <td className="py-2 px-3 font-mono">{r.rejectedAttempts}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {attendanceSubTab === 'teacher_logs' && (
                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3">Teacher</th>
                        <th className="py-2 px-3">Check-In</th>
                        <th className="py-2 px-3">Check-Out</th>
                        <th className="py-2 px-3">Duration</th>
                        <th className="py-2 px-3">Punctuality</th>
                        <th className="py-2 px-3">Distance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {attendanceData.teacherAttendance.map((r: any) => (
                        <tr key={r.id}>
                          <td className="py-2 px-3 font-mono">{r.date}</td>
                          <td className="py-2 px-3 font-medium text-[#0F213E]">
                            {r.teacherName} <span className="font-mono text-[#64748B]">({r.teacherCode})</span>
                          </td>
                          <td className="py-2 px-3 font-mono">{r.checkInTime ? formatHHMMTo12h(r.checkInTime) : '—'}</td>
                          <td className="py-2 px-3 font-mono">{r.checkOutTime ? formatHHMMTo12h(r.checkOutTime) : '—'}</td>
                          <td className="py-2 px-3 font-mono">{r.durationLabel}</td>
                          <td className="py-2 px-3">
                            <span className={r.isLate ? 'text-[#991B1B] font-semibold' : 'text-[#166534]'}>
                              {r.isLate ? `Late (${r.lateMinutes}m)` : 'On Time'}
                            </span>
                          </td>
                          <td className="py-2 px-3 font-mono text-[#64748B]">
                            {r.checkInDistanceMeters !== null ? `${r.checkInDistanceMeters}m` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {attendanceSubTab === 'gps_attempts' && (
                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Timestamp</th>
                        <th className="py-2 px-3">Teacher</th>
                        <th className="py-2 px-3">Type</th>
                        <th className="py-2 px-3">Outcome</th>
                        <th className="py-2 px-3">Distance / Accuracy</th>
                        <th className="py-2 px-3">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {attendanceData.teacherAttempts.map((a: any) => (
                        <tr key={a.id}>
                          <td className="py-2 px-3 font-mono whitespace-nowrap">
                            {formatUtcToLagosDateTime(a.createdAt)}
                          </td>
                          <td className="py-2 px-3 font-medium text-[#0F213E]">
                            {a.teacherName} ({a.teacherCode})
                          </td>
                          <td className="py-2 px-3 uppercase font-mono">{a.attemptType}</td>
                          <td className="py-2 px-3">
                            <span
                              className={`uppercase font-semibold ${
                                a.outcome === 'accepted' ? 'text-[#166534]' : 'text-[#991B1B]'
                              }`}
                            >
                              {a.outcome}
                            </span>
                          </td>
                          <td className="py-2 px-3 font-mono">
                            {a.distanceMeters !== null ? `${a.distanceMeters}m` : '—'} /{' '}
                            {a.accuracyMeters !== null ? `±${a.accuracyMeters}m` : '—'}
                          </td>
                          <td className="py-2 px-3 text-[#475569]">{a.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {attendanceSubTab === 'student_logs' && (
                <div className="space-y-3">
                  <input
                    value={studentAttQuery}
                    onChange={(e) => setStudentAttQuery(e.target.value)}
                    placeholder="Filter by student name, class, date (YYYY-MM-DD), or status..."
                    className="px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-80"
                  />
                  <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                        <tr>
                          <th className="py-2 px-3">Date</th>
                          <th className="py-2 px-3">Student</th>
                          <th className="py-2 px-3">Class</th>
                          <th className="py-2 px-3">Status</th>
                          <th className="py-2 px-3">Marked By</th>
                          <th className="py-2 px-3">Remarks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE0]">
                        {attendanceData.studentAttendance
                          .filter((r: any) => {
                            const q = studentAttQuery.trim().toLowerCase();
                            if (!q) return true;
                            return (
                              r.studentName.toLowerCase().includes(q) ||
                              r.studentCode.toLowerCase().includes(q) ||
                              r.className.toLowerCase().includes(q) ||
                              r.date.includes(q) ||
                              r.status.toLowerCase().includes(q)
                            );
                          })
                          .map((r: any) => (
                            <tr key={r.id}>
                              <td className="py-2 px-3 font-mono">{r.date}</td>
                              <td className="py-2 px-3 font-medium text-[#0F213E]">
                                {r.studentName} <span className="font-mono text-[#64748B]">({r.studentCode})</span>
                              </td>
                              <td className="py-2 px-3">{formatClassLabel(r.className, r.arm)}</td>
                              <td className="py-2 px-3 uppercase font-medium">{r.status}</td>
                              <td className="py-2 px-3 text-[#475569]">{r.markedByName}</td>
                              <td className="py-2 px-3 text-[#64748B]">{r.remarks || '—'}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ====================================================================
            6. RESULTS, GRADING, PROMOTIONS & SESSIONS
        ==================================================================== */}
        {activeTab === 'results' && resultsData && (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                  Academic Results, Grading &amp; Promotions Oversight
                </h1>
                <p className="text-xs text-[#64748B]">
                  Inspect published, approved, submitted, draft, and rejected assessment results along with promotion runs.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['results', `Results (${resultsData.results.length})`],
                    ['grading', 'Grading Scale & Components'],
                    ['audit', `Result Audits (${resultsData.resultAudits.length})`],
                    ['promotions', `Promotions (${resultsData.studentPromotions.length})`],
                    ['sessions', 'Sessions & Terms'],
                  ] as const
                ).map(([k, label]) => (
                  <ActionButton
                    key={k}
                    variant={resultsSubTab === k ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => setResultsSubTab(k)}
                  >
                    {label}
                  </ActionButton>
                ))}
              </div>
            </div>

            {resultsSubTab === 'results' && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <input
                    value={resultQuery}
                    onChange={(e) => setResultQuery(e.target.value)}
                    placeholder="Search student, subject, or teacher..."
                    className="px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-60"
                  />
                  <select
                    value={resultStatusFilter}
                    onChange={(e) => setResultStatusFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  >
                    <option value="all">All Statuses</option>
                    <option value="published">Published</option>
                    <option value="approved">Approved</option>
                    <option value="submitted">Submitted</option>
                    <option value="draft">Draft</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <select
                    value={resultClassFilter}
                    onChange={(e) => setResultClassFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  >
                    <option value="all">All Classes</option>
                    {Array.from(
                      new Set<string>(resultsData.results.map((r: any) => formatClassLabel(r.className, r.arm)))
                    )
                      .sort()
                      .map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Student</th>
                        <th className="py-2 px-3">Class &amp; Subject</th>
                        <th className="py-2 px-3">Session / Term</th>
                        <th className="py-2 px-3">Scores</th>
                        <th className="py-2 px-3">Grade</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3">Teacher</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {resultsData.results
                        .filter((r: any) => {
                          if (resultStatusFilter !== 'all' && r.status !== resultStatusFilter) return false;
                          const cLabel = formatClassLabel(r.className, r.arm);
                          if (resultClassFilter !== 'all' && cLabel !== resultClassFilter) return false;
                          const q = resultQuery.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            r.studentName.toLowerCase().includes(q) ||
                            r.studentCode.toLowerCase().includes(q) ||
                            r.subjectName.toLowerCase().includes(q) ||
                            r.teacherName.toLowerCase().includes(q)
                          );
                        })
                        .slice(0, 200)
                        .map((r: any) => (
                          <tr key={r.id}>
                            <td className="py-2 px-3">
                              <span className="font-medium text-[#0F213E]">{r.studentName}</span>
                              <span className="block font-mono text-[11px] text-[#64748B]">{r.studentCode}</span>
                            </td>
                            <td className="py-2 px-3">
                              <span className="font-medium">{r.subjectName}</span>
                              <span className="block text-[11px] text-[#64748B]">
                                {formatClassLabel(r.className, r.arm)}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              {r.sessionName} · {r.termName}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums">
                              CA {r.caScore} + Exam {r.examScore} = <strong>{r.totalScore}</strong>
                            </td>
                            <td className="py-2 px-3 font-mono font-semibold">
                              {r.grade} ({r.remark})
                            </td>
                            <td className="py-2 px-3 uppercase font-medium">
                              {r.status}
                              {r.rejectionReason && (
                                <span className="block text-[11px] normal-case text-[#991B1B]">
                                  {r.rejectionReason}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-[#475569]">{r.teacherName}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {resultsSubTab === 'grading' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="border border-[#E4DFD5] rounded-md p-4 space-y-2">
                  <h3 className="font-serif text-base font-semibold text-[#0F213E]">
                    Configured Grading Scale
                  </h3>
                  <table className="w-full text-left border-collapse">
                    <thead className="border-b border-[#E4DFD5] text-[#64748B]">
                      <tr>
                        <th className="py-1.5">Grade</th>
                        <th className="py-1.5">Score Range</th>
                        <th className="py-1.5">Remark</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {resultsData.gradingScales.map((g: any) => (
                        <tr key={g.id}>
                          <td className="py-1.5 font-mono font-bold">{g.grade}</td>
                          <td className="py-1.5 font-mono">
                            {g.minScore} – {g.maxScore}
                          </td>
                          <td className="py-1.5">{g.remark}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="border border-[#E4DFD5] rounded-md p-4 space-y-2">
                  <h3 className="font-serif text-base font-semibold text-[#0F213E]">
                    Assessment Components
                  </h3>
                  <table className="w-full text-left border-collapse">
                    <thead className="border-b border-[#E4DFD5] text-[#64748B]">
                      <tr>
                        <th className="py-1.5">Component</th>
                        <th className="py-1.5">Max Score</th>
                        <th className="py-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {resultsData.assessmentComponents.map((c: any) => (
                        <tr key={c.id}>
                          <td className="py-1.5 font-medium">{c.name}</td>
                          <td className="py-1.5 font-mono">{c.maxScore}</td>
                          <td className="py-1.5">{c.isActive ? 'Active' : 'Inactive'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {resultsSubTab === 'audit' && (
              <div className="divide-y divide-[#EFEAE0] border border-[#E4DFD5] rounded-md text-xs">
                {resultsData.resultAudits.map((a: any) => (
                  <div key={a.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="font-mono font-semibold text-[#0F213E]">
                        {a.action} · Target #{a.targetId || '—'}
                      </p>
                      <p className="text-[#475569]">{a.details}</p>
                    </div>
                    <div className="text-right font-mono text-[11px] text-[#64748B] shrink-0">
                      <p>{a.actorName || a.actorRole}</p>
                      <p>{formatUtcToLagosDateTime(a.createdAt)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {resultsSubTab === 'promotions' && (
              <div className="space-y-4">
                {resultsData.promotionRuns.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {resultsData.promotionRuns.map((run: any) => (
                      <div key={run.id} className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3">
                        <p className="font-semibold text-[#0F213E]">
                          {run.fromSessionName} → {run.toSessionName} ({run.totalProcessed} students)
                        </p>
                        <p className="text-[#64748B]">
                          Executed by {run.executedByName || 'Principal'} · {formatUtcToLagosDateTime(run.createdAt)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Student</th>
                        <th className="py-2 px-3">Action</th>
                        <th className="py-2 px-3">From Class</th>
                        <th className="py-2 px-3">To Class</th>
                        <th className="py-2 px-3">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {resultsData.studentPromotions.map((p: any) => (
                        <tr key={p.id}>
                          <td className="py-2 px-3 font-medium">
                            {p.studentName} <span className="font-mono text-[#64748B]">({p.studentCode})</span>
                          </td>
                          <td className="py-2 px-3 uppercase font-semibold">
                            {p.action}
                            {p.isOverridden ? ' (Override)' : ''}
                          </td>
                          <td className="py-2 px-3">{p.fromClassName || '—'}</td>
                          <td className="py-2 px-3">{p.toClassName || 'Graduated'}</td>
                          <td className="py-2 px-3 text-[#64748B]">{p.notes || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {resultsSubTab === 'sessions' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="border border-[#E4DFD5] rounded-md p-4 space-y-2">
                  <h3 className="font-serif text-base font-semibold text-[#0F213E]">Academic Sessions</h3>
                  {resultsData.sessions.map((s: any) => (
                    <div key={s.id} className="py-2 border-b border-[#EFEAE0] last:border-b-0 flex justify-between">
                      <span className="font-medium text-[#0F213E]">{s.name}</span>
                      <span className="font-mono text-[#64748B]">
                        {s.isCurrent ? 'CURRENT' : 'Historical'}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="border border-[#E4DFD5] rounded-md p-4 space-y-2">
                  <h3 className="font-serif text-base font-semibold text-[#0F213E]">Academic Terms</h3>
                  {resultsData.terms.map((t: any) => (
                    <div key={t.id} className="py-2 border-b border-[#EFEAE0] last:border-b-0 flex justify-between">
                      <span>
                        <strong className="text-[#0F213E]">{t.name}</strong> ({t.sessionName})
                      </span>
                      <span className="font-mono text-[#64748B]">
                        {t.isCurrent ? 'ACTIVE' : t.isClosed ? 'CLOSED' : 'INACTIVE'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ====================================================================
            7. ASSIGNMENTS & SUBMISSIONS
        ==================================================================== */}
        {activeTab === 'assignments' && (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                  Assignments &amp; Student Submissions ({assignments.length})
                </h1>
                <p className="text-xs text-[#64748B]">
                  Inspect teacher assignments, grading completion, attached resources, and individual student submissions.
                </p>
              </div>
              <input
                value={assignmentQuery}
                onChange={(e) => setAssignmentQuery(e.target.value)}
                placeholder="Search title, class, subject, teacher..."
                className="px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-64"
              />
            </div>

            {assignments.length === 0 ? (
              <EmptyState title="No assignments created yet" />
            ) : (
              <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                    <tr>
                      <th className="py-2.5 px-3">Title &amp; Instructions</th>
                      <th className="py-2.5 px-3">Class &amp; Subject</th>
                      <th className="py-2.5 px-3">Teacher</th>
                      <th className="py-2.5 px-3">Due Date</th>
                      <th className="py-2.5 px-3">Submissions / Graded</th>
                      <th className="py-2.5 px-3 text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0]">
                    {assignments
                      .filter((a) => {
                        const q = assignmentQuery.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          a.title.toLowerCase().includes(q) ||
                          a.className.toLowerCase().includes(q) ||
                          a.subjectName.toLowerCase().includes(q) ||
                          a.teacherName.toLowerCase().includes(q)
                        );
                      })
                      .map((a) => (
                        <tr key={a.id}>
                          <td className="py-2.5 px-3 max-w-xs">
                            <p className="font-medium text-[#0F213E]">{a.title}</p>
                            <p className="text-[11px] text-[#64748B] truncate">{a.instructions}</p>
                          </td>
                          <td className="py-2.5 px-3">
                            <p className="font-medium">{formatClassLabel(a.className, a.arm)}</p>
                            <p className="text-[11px] text-[#64748B]">{a.subjectName}</p>
                          </td>
                          <td className="py-2.5 px-3 text-[#475569]">{a.teacherName}</td>
                          <td className="py-2.5 px-3 font-mono">{a.dueDate}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums">
                            {a.submissionCount} submitted · {a.gradedCount} graded
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              {a.attachmentName && (
                                <ActionButton
                                  variant="secondary"
                                  size="sm"
                                  icon={<Download className="w-3.5 h-3.5" />}
                                  onClick={() =>
                                    void downloadAuthenticatedFile(
                                      `/api/portal/assignments/${a.id}/attachment`,
                                      token,
                                      a.attachmentName
                                    )
                                  }
                                >
                                  File
                                </ActionButton>
                              )}
                              <ActionButton
                                variant="secondary"
                                size="sm"
                                loading={isBusy(`inspect-assign-${a.id}`)}
                                icon={<Eye className="w-3.5 h-3.5" />}
                                onClick={() => void inspectSubmissions(a.id)}
                              >
                                Submissions
                              </ActionButton>
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ====================================================================
            8. FLEXIBLE TIMETABLES (READ-ONLY INSPECTOR + XLSX EXPORT)
        ==================================================================== */}
        {activeTab === 'timetables' && timetableData && (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                  Timetable Inspector &amp; Version History
                </h1>
                <p className="text-xs text-[#64748B]">
                  Read-only access to published timetables, unpublished drafts, historical snapshots, and conflict diagnostics.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedTimetableClassId ?? ''}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    setSelectedTimetableClassId(id);
                    setSelectedVersionSheet(null);
                  }}
                  className="px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md font-medium"
                >
                  {timetableData.classes.map((c: any) => (
                    <option key={c.id} value={c.id}>
                      {formatClassLabel(c.name, c.arm)}
                    </option>
                  ))}
                </select>
                {timetableData.publishedSheet && (
                  <ActionButton
                    variant={selectedTimetableMode === 'published' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => setSelectedTimetableMode('published')}
                  >
                    Published (v{timetableData.publishedSheet.versionNumber})
                  </ActionButton>
                )}
                {timetableData.draftSheet && (
                  <ActionButton
                    variant={selectedTimetableMode === 'draft' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => setSelectedTimetableMode('draft')}
                  >
                    Draft Copy
                  </ActionButton>
                )}
                {activeTimetableSheet && (
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    icon={<FileSpreadsheet className="w-3.5 h-3.5" />}
                    onClick={() =>
                      void downloadAuthenticatedFile(
                        activeTimetableSheet.id
                          ? `/api/director/timetables/export.xlsx?sheetId=${activeTimetableSheet.id}`
                          : `/api/director/timetables/export.xlsx?classId=${selectedTimetableClassId}`,
                        token,
                        `dlight-timetable-${(activeTimetableSheet.className || 'class').toLowerCase()}.xlsx`
                      )
                    }
                  >
                    Export .xlsx
                  </ActionButton>
                )}
              </div>
            </div>

            {timetableData.conflicts?.length > 0 && (
              <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-md p-3 text-xs text-[#92400E] space-y-1">
                <p className="font-semibold">
                  Diagnostics ({timetableData.conflicts.length} potential clashes/warnings detected):
                </p>
                {timetableData.conflicts.slice(0, 6).map((c: TimetableConflict, i: number) => (
                  <p key={i}>• {c.message}</p>
                ))}
              </div>
            )}

            <ClassTimetableReadOnly sheet={activeTimetableSheet} />

            {timetableData.versions?.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[#E4DFD5]">
                <p className="text-xs font-semibold text-[#0F213E]">Saved Version Snapshots</p>
                <div className="flex flex-wrap gap-2">
                  {timetableData.versions.map((v: any) => (
                    <ActionButton
                      key={v.id}
                      variant={selectedTimetableMode === 'version' && selectedVersionSheet?.id === v.id ? 'primary' : 'secondary'}
                      size="sm"
                      loading={isBusy(`tt-ver-${v.id}`)}
                      onClick={() => void inspectTimetableVersion(v.id)}
                    >
                      v{v.versionNumber} ({v.status}, {v.lessonCount} lessons)
                    </ActionButton>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ====================================================================
            9. FEES & FINANCIAL LEDGER (READ-ONLY)
        ==================================================================== */}
        {activeTab === 'finance' && financeData && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-white border border-[#E4DFD5] rounded-lg p-4">
                <p className="text-xs text-[#64748B]">Total Billed</p>
                <p className="font-mono text-xl font-bold text-[#0F213E] tabular-nums mt-1">
                  {formatNaira(financeData.totals.totalBilled)}
                </p>
              </div>
              <div className="bg-white border border-[#E4DFD5] rounded-lg p-4">
                <p className="text-xs text-[#64748B]">Total Collected</p>
                <p className="font-mono text-xl font-bold text-[#166534] tabular-nums mt-1">
                  {formatNaira(financeData.totals.totalCollected)}
                </p>
              </div>
              <div className="bg-white border border-[#E4DFD5] rounded-lg p-4">
                <p className="text-xs text-[#64748B]">Outstanding Balance</p>
                <p className="font-mono text-xl font-bold text-[#991B1B] tabular-nums mt-1">
                  {formatNaira(financeData.totals.totalOutstanding)}
                </p>
              </div>
              <div className="bg-white border border-[#E4DFD5] rounded-lg p-4">
                <p className="text-xs text-[#64748B]">Collection Rate</p>
                <p className="font-mono text-xl font-bold text-[#0F213E] tabular-nums mt-1">
                  {financeData.totals.collectionRatePercent}%
                </p>
                <div className="w-full h-1.5 bg-[#EFEAE0] rounded-full mt-2 overflow-hidden">
                  <div
                    className="h-full bg-[#166534]"
                    style={{ width: `${Math.min(100, financeData.totals.collectionRatePercent)}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ['bills', `Bills (${financeData.bills.length})`],
                      ['transactions', `Transactions (${financeData.transactions.length})`],
                      ['students', `By Student (${financeData.studentSummaries.length})`],
                      ['classes', `By Class (${financeData.classSummaries.length})`],
                      ['structures', `Fee Structures (${financeData.structures.length})`],
                      ['audit', `Financial Audits (${financeData.financialAudits.length})`],
                    ] as const
                  ).map(([k, label]) => (
                    <ActionButton
                      key={k}
                      variant={financeSubTab === k ? 'primary' : 'secondary'}
                      size="sm"
                      onClick={() => setFinanceSubTab(k)}
                    >
                      {label}
                    </ActionButton>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    value={receiptLookupCode}
                    onChange={(e) => setReceiptLookupCode(e.target.value)}
                    placeholder="Lookup Receipt # (DLC-RCT-...)"
                    className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-48 font-mono"
                  />
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      if (receiptLookupCode.trim()) {
                        void inspectReceiptByNumber(receiptLookupCode.trim());
                      }
                    }}
                  >
                    View Receipt
                  </ActionButton>
                </div>
              </div>

              {(financeSubTab === 'bills' || financeSubTab === 'transactions' || financeSubTab === 'students') && (
                <div className="flex flex-wrap gap-2">
                  <input
                    value={financeQuery}
                    onChange={(e) => setFinanceQuery(e.target.value)}
                    placeholder="Search student, fee title, receipt #, reference..."
                    className="px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-64"
                  />
                  {financeSubTab === 'bills' && (
                    <select
                      value={billStatusFilter}
                      onChange={(e) => setBillStatusFilter(e.target.value)}
                      className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    >
                      <option value="all">All Bill Statuses</option>
                      <option value="unpaid">Unpaid</option>
                      <option value="partially_paid">Partially Paid</option>
                      <option value="paid">Paid</option>
                    </select>
                  )}
                </div>
              )}

              {financeSubTab === 'bills' && (
                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Student</th>
                        <th className="py-2 px-3">Fee Item</th>
                        <th className="py-2 px-3">Due</th>
                        <th className="py-2 px-3">Paid</th>
                        <th className="py-2 px-3">Balance</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {financeData.bills
                        .filter((b: any) => {
                          if (billStatusFilter !== 'all' && b.status !== billStatusFilter) return false;
                          const q = financeQuery.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            b.studentName.toLowerCase().includes(q) ||
                            b.studentCode.toLowerCase().includes(q) ||
                            b.title.toLowerCase().includes(q)
                          );
                        })
                        .map((b: any) => (
                          <tr key={b.id}>
                            <td className="py-2 px-3">
                              <span className="font-medium text-[#0F213E]">{b.studentName}</span>
                              <span className="block font-mono text-[11px] text-[#64748B]">
                                {b.studentCode} · {formatClassLabel(b.className, b.arm)}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              <span className="font-medium">{b.title}</span>
                              <span className="block text-[11px] text-[#64748B]">
                                {b.sessionName} · {b.termName}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-mono">{formatNaira(b.amountDue)}</td>
                            <td className="py-2 px-3 font-mono text-[#166534]">{formatNaira(b.amountPaid)}</td>
                            <td className="py-2 px-3 font-mono text-[#991B1B]">{formatNaira(b.balance)}</td>
                            <td className="py-2 px-3 uppercase font-medium">{b.status.replace('_', ' ')}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}

              {financeSubTab === 'transactions' && (
                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Receipt #</th>
                        <th className="py-2 px-3">Student</th>
                        <th className="py-2 px-3">Fee Item</th>
                        <th className="py-2 px-3">Amount</th>
                        <th className="py-2 px-3">Method &amp; Date</th>
                        <th className="py-2 px-3">Type / Status</th>
                        <th className="py-2 px-3">Recorded By</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {financeData.transactions
                        .filter((t: any) => {
                          const q = financeQuery.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            t.receiptNumber.toLowerCase().includes(q) ||
                            t.studentName.toLowerCase().includes(q) ||
                            t.studentCode.toLowerCase().includes(q) ||
                            t.feeTitle.toLowerCase().includes(q)
                          );
                        })
                        .map((t: any) => (
                          <tr key={t.id}>
                            <td className="py-2 px-3 font-mono">
                              <button
                                type="button"
                                onClick={() => void inspectReceiptByNumber(t.receiptNumber)}
                                className="text-[#8A651D] font-semibold hover:underline cursor-pointer"
                              >
                                {t.receiptNumber}
                              </button>
                            </td>
                            <td className="py-2 px-3">
                              {t.studentName} <span className="font-mono text-[#64748B]">({t.studentCode})</span>
                            </td>
                            <td className="py-2 px-3">{t.feeTitle}</td>
                            <td className="py-2 px-3 font-mono font-semibold">{formatNaira(t.amount)}</td>
                            <td className="py-2 px-3 font-mono">
                              {t.paymentMethod} · {t.paymentDate}
                            </td>
                            <td className="py-2 px-3 uppercase">
                              {t.transactionType} · {t.status}
                            </td>
                            <td className="py-2 px-3 text-[#475569]">{t.recordedByName || '—'}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}

              {financeSubTab === 'students' && (
                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Student</th>
                        <th className="py-2 px-3">Class</th>
                        <th className="py-2 px-3">Bills</th>
                        <th className="py-2 px-3">Billed</th>
                        <th className="py-2 px-3">Paid</th>
                        <th className="py-2 px-3">Outstanding</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {financeData.studentSummaries
                        .filter((s: any) => {
                          const q = financeQuery.trim().toLowerCase();
                          if (!q) return true;
                          return s.studentName.toLowerCase().includes(q) || s.studentCode.toLowerCase().includes(q);
                        })
                        .map((s: any) => (
                          <tr key={s.studentId}>
                            <td className="py-2 px-3 font-medium">
                              {s.studentName} ({s.studentCode})
                            </td>
                            <td className="py-2 px-3">{s.classLabel}</td>
                            <td className="py-2 px-3 font-mono">{s.billsCount}</td>
                            <td className="py-2 px-3 font-mono">{formatNaira(s.totalBilled)}</td>
                            <td className="py-2 px-3 font-mono text-[#166534]">{formatNaira(s.totalPaid)}</td>
                            <td className="py-2 px-3 font-mono text-[#991B1B]">
                              {formatNaira(s.outstandingBalance)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}

              {financeSubTab === 'classes' && (
                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Class</th>
                        <th className="py-2 px-3">Paid / Total Bills</th>
                        <th className="py-2 px-3">Total Billed</th>
                        <th className="py-2 px-3">Collected</th>
                        <th className="py-2 px-3">Outstanding</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {financeData.classSummaries.map((c: any) => (
                        <tr key={c.classLabel}>
                          <td className="py-2 px-3 font-medium text-[#0F213E]">{c.classLabel}</td>
                          <td className="py-2 px-3 font-mono">
                            {c.paidBills} / {c.totalBills}
                          </td>
                          <td className="py-2 px-3 font-mono">{formatNaira(c.totalBilled)}</td>
                          <td className="py-2 px-3 font-mono text-[#166534]">{formatNaira(c.totalPaid)}</td>
                          <td className="py-2 px-3 font-mono text-[#991B1B]">
                            {formatNaira(c.outstandingBalance)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {financeSubTab === 'structures' && (
                <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                      <tr>
                        <th className="py-2 px-3">Class</th>
                        <th className="py-2 px-3">Fee Structure</th>
                        <th className="py-2 px-3">Category</th>
                        <th className="py-2 px-3">Session / Term</th>
                        <th className="py-2 px-3">Amount</th>
                        <th className="py-2 px-3">Type</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {financeData.structures.map((s: any) => (
                        <tr key={s.id}>
                          <td className="py-2 px-3 font-medium">{formatClassLabel(s.className, s.arm)}</td>
                          <td className="py-2 px-3">{s.title}</td>
                          <td className="py-2 px-3">{s.categoryName}</td>
                          <td className="py-2 px-3">
                            {s.sessionName} · {s.termName}
                          </td>
                          <td className="py-2 px-3 font-mono font-semibold">{formatNaira(s.amount)}</td>
                          <td className="py-2 px-3">{s.isCompulsory ? 'Compulsory' : 'Optional'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {financeSubTab === 'audit' && (
                <div className="divide-y divide-[#EFEAE0] border border-[#E4DFD5] rounded-md text-xs">
                  {financeData.financialAudits.map((a: any) => (
                    <div key={a.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="font-mono font-semibold text-[#0F213E]">
                          {a.action} · {a.targetType} #{a.targetId || '—'}
                        </p>
                        <p className="text-[#475569]">{a.details}</p>
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B] shrink-0">
                        {formatUtcToLagosDateTime(a.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ====================================================================
            10. COMMUNICATIONS, DOCUMENTS, ADMISSIONS & ENQUIRIES
        ==================================================================== */}
        {activeTab === 'content' && contentSettings && (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['announcements', `Announcements (${contentSettings.announcements.length})`],
                  ['gallery', `Gallery (${contentSettings.gallery.length})`],
                  ['documents', `Documents (${contentSettings.documents.length})`],
                  ['notifications', `Notifications (${contentSettings.notifications.length})`],
                  ['admissions', `Admissions (${contentSettings.admissions.length})`],
                  ['enquiries', `Enquiries (${contentSettings.enquiries.length})`],
                ] as const
              ).map(([k, label]) => (
                <ActionButton
                  key={k}
                  variant={contentSubTab === k ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setContentSubTab(k)}
                >
                  {label}
                </ActionButton>
              ))}
            </div>

            {contentSubTab === 'announcements' && (
              <div className="divide-y divide-[#EFEAE0] border border-[#E4DFD5] rounded-md text-xs">
                {contentSettings.announcements.map((a: any) => (
                  <div key={a.id} className="p-4 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-serif text-base font-semibold text-[#0F213E]">{a.title}</p>
                      <span className="font-mono text-[11px] text-[#64748B]">
                        {a.isPublished ? 'PUBLISHED' : 'DRAFT / UNPUBLISHED'} · {a.audience} · {a.priority}
                      </span>
                    </div>
                    <p className="text-[#475569]">{a.body}</p>
                  </div>
                ))}
              </div>
            )}

            {contentSubTab === 'gallery' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                {contentSettings.gallery.map((g: any) => (
                  <div key={g.id} className="border border-[#E4DFD5] rounded-md overflow-hidden bg-[#FAF7F0]">
                    {g.imageUrl && (
                      <img src={g.imageUrl} alt={g.title} className="w-full h-36 object-cover" />
                    )}
                    <div className="p-3 space-y-1">
                      <p className="font-semibold text-[#0F213E]">{g.title}</p>
                      <p className="text-[#64748B]">{g.caption}</p>
                      <p className="font-mono text-[11px]">
                        {g.category} · {g.isPublished ? 'Published' : 'Draft'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {contentSubTab === 'documents' && (
              <div className="divide-y divide-[#EFEAE0] border border-[#E4DFD5] rounded-md text-xs">
                {contentSettings.documents.map((d: any) => (
                  <div key={d.id} className="p-3.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-[#0F213E]">{d.title}</p>
                      <p className="text-[#64748B]">
                        {d.category} · Audience: {d.audience} · {d.isPublished ? 'Published' : 'Draft'}
                      </p>
                    </div>
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      icon={<Download className="w-3.5 h-3.5" />}
                      onClick={() =>
                        void downloadAuthenticatedFile(
                          `/api/portal/documents/${d.id}/download`,
                          token,
                          d.pdfFilename || `${d.slug}.pdf`
                        )
                      }
                    >
                      Download PDF
                    </ActionButton>
                  </div>
                ))}
              </div>
            )}

            {contentSubTab === 'notifications' && (
              <div className="divide-y divide-[#EFEAE0] border border-[#E4DFD5] rounded-md text-xs">
                {contentSettings.notifications.map((n: any) => (
                  <div key={n.id} className="p-3 flex justify-between gap-3">
                    <div>
                      <p className="font-semibold text-[#0F213E]">{n.title}</p>
                      <p className="text-[#475569]">{n.message}</p>
                    </div>
                    <div className="text-right font-mono text-[11px] text-[#64748B] shrink-0">
                      <p>{n.recipientRole || 'Targeted User'}</p>
                      <p>{formatUtcToLagosDateTime(n.createdAt)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {contentSubTab === 'admissions' && (
              <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                    <tr>
                      <th className="py-2 px-3">Ref</th>
                      <th className="py-2 px-3">Applicant</th>
                      <th className="py-2 px-3">Class</th>
                      <th className="py-2 px-3">Parent / Guardian</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0]">
                    {contentSettings.admissions.map((a: any) => (
                      <tr key={a.id}>
                        <td className="py-2 px-3 font-mono">{a.referenceCode}</td>
                        <td className="py-2 px-3 font-medium">
                          {a.studentFirstName} {a.studentLastName}
                        </td>
                        <td className="py-2 px-3">
                          {a.applyingForSection} · {a.applyingForClass}
                        </td>
                        <td className="py-2 px-3">
                          {a.parentFullName} ({a.parentPhone})
                        </td>
                        <td className="py-2 px-3 uppercase font-medium">{a.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {contentSubTab === 'enquiries' && (
              <div className="divide-y divide-[#EFEAE0] border border-[#E4DFD5] rounded-md text-xs">
                {contentSettings.enquiries.map((e: any) => (
                  <div key={e.id} className="p-3.5 space-y-1">
                    <div className="flex justify-between">
                      <span className="font-semibold text-[#0F213E]">
                        {e.fullName} ({e.email}) · {e.subject}
                      </span>
                      <span className="uppercase font-mono">{e.status}</span>
                    </div>
                    <p className="text-[#475569]">{e.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ====================================================================
            11. SCHOOL SETTINGS & SYSTEM CONFIGURATION (READ-ONLY)
        ==================================================================== */}
        {activeTab === 'settings' && contentSettings && (
          <div className="space-y-4">
            <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-3 text-xs">
              <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                School Identity &amp; System Configuration
              </h1>
              {contentSettings.schoolInfo && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-4">
                  <div className="space-y-1.5">
                    <p className="font-serif text-lg font-semibold text-[#0F213E]">
                      {contentSettings.schoolInfo.schoolName}
                    </p>
                    <p className="text-[#475569]">{contentSettings.schoolInfo.motto}</p>
                    <p className="text-[#475569]">{contentSettings.schoolInfo.address}</p>
                    <p className="font-mono text-[#0F213E]">
                      {contentSettings.schoolInfo.phone} · {contentSettings.schoolInfo.email}
                    </p>
                    <p className="text-[#475569]">
                      Principal: <strong>{contentSettings.schoolInfo.principalName}</strong> · Admissions:{' '}
                      {contentSettings.schoolInfo.admissionsStatus}
                    </p>
                  </div>
                  {contentSettings.schoolInfo.logoUrl && (
                    <div className="flex items-center md:justify-end">
                      <img
                        src={contentSettings.schoolInfo.logoUrl}
                        alt="School crest"
                        className="w-24 h-24 object-contain bg-white border border-[#E4DFD5] rounded-md p-2"
                      />
                    </div>
                  )}
                </div>
              )}

              <GeofenceCoordPreview
                latitude={contentSettings.geofence.latitude}
                longitude={contentSettings.geofence.longitude}
                radiusMeters={contentSettings.geofence.radiusMeters}
              />

              <h2 className="font-serif text-lg font-semibold text-[#0F213E] pt-2">
                Public Page Image Slots ({contentSettings.pageImageSlots.length})
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {contentSettings.pageImageSlots.map((slot: any) => (
                  <div key={slot.slotKey} className="border border-[#E4DFD5] rounded-md p-3 space-y-2">
                    <p className="font-semibold text-[#0F213E]">{slot.label}</p>
                    <p className="text-[11px] text-[#64748B]">
                      {slot.pageName} · {slot.hasCustomUpload ? 'Custom Upload Active' : 'Default Asset'}
                    </p>
                    {slot.imageUrl ? (
                      <img
                        src={slot.imageUrl}
                        alt={slot.altText || slot.label}
                        className="w-full h-28 object-cover rounded-sm border border-[#E4DFD5]"
                      />
                    ) : (
                      <div className="w-full h-28 rounded-sm border border-dashed border-[#CBD5E1] bg-[#FAF7F0] flex items-center justify-center text-[11px] text-[#64748B]">
                        Built-in campus photograph active
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ====================================================================
            12. REPORTS & ANALYTICS + CSV EXPORTS
        ==================================================================== */}
        {activeTab === 'reports' && reportsData && (
          <div className="space-y-5">
            <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                    Reports &amp; Executive Analytics
                  </h1>
                  <p className="text-xs text-[#64748B]">
                    Cross-module academic, attendance, punctuality, and financial analytics with CSV exports.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <select
                    value={reportSessionId}
                    onChange={(e) => setReportSessionId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  >
                    <option value="">All Sessions</option>
                    {reportsData.sessions.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={reportTermId}
                    onChange={(e) => setReportTermId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  >
                    <option value="">All Terms</option>
                    {reportsData.terms.map((t: any) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={reportClassId}
                    onChange={(e) => setReportClassId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  >
                    <option value="">All Classes</option>
                    {reportsData.classes.map((c: any) => (
                      <option key={c.id} value={c.id}>
                        {formatClassLabel(c.name, c.arm)}
                      </option>
                    ))}
                  </select>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    icon={<Download className="w-3.5 h-3.5" />}
                    onClick={() =>
                      downloadCsvFile(
                        'dlight-class-analytics.csv',
                        [
                          'Class',
                          'Section',
                          'Active Students',
                          'Published Results',
                          'Unpublished Results',
                          'Average Score',
                          'Pass Rate %',
                          'Attendance Rate %',
                          'Total Billed (NGN)',
                          'Total Paid (NGN)',
                          'Outstanding (NGN)',
                          'Collection Rate %',
                        ],
                        reportsData.classAnalytics.map((c: any) => [
                          c.className,
                          c.section,
                          c.activeStudents,
                          c.publishedResultsCount,
                          c.unpublishedResultsCount,
                          c.averageScore ?? '',
                          c.passRatePercent ?? '',
                          c.attendanceRatePercent ?? '',
                          c.totalBilled,
                          c.totalPaid,
                          c.outstandingBalance,
                          c.collectionRatePercent ?? '',
                        ])
                      )
                    }
                  >
                    Export Class CSV
                  </ActionButton>
                </div>
              </div>

              <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                    <tr>
                      <th className="py-2 px-3">Class</th>
                      <th className="py-2 px-3">Students</th>
                      <th className="py-2 px-3">Avg Score</th>
                      <th className="py-2 px-3">Pass Rate</th>
                      <th className="py-2 px-3">Attendance</th>
                      <th className="py-2 px-3">Billed / Paid</th>
                      <th className="py-2 px-3">Collection %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0]">
                    {reportsData.classAnalytics.map((c: any) => (
                      <tr key={c.classId}>
                        <td className="py-2 px-3 font-medium text-[#0F213E]">{c.className}</td>
                        <td className="py-2 px-3 font-mono">{c.activeStudents}</td>
                        <td className="py-2 px-3 font-mono">
                          {c.averageScore !== null ? `${c.averageScore}%` : '—'}
                        </td>
                        <td className="py-2 px-3 font-mono">
                          {c.passRatePercent !== null ? `${c.passRatePercent}%` : '—'}
                        </td>
                        <td className="py-2 px-3 font-mono">
                          {c.attendanceRatePercent !== null ? `${c.attendanceRatePercent}%` : '—'}
                        </td>
                        <td className="py-2 px-3 font-mono">
                          {formatNaira(c.totalPaid)} / {formatNaira(c.totalBilled)}
                        </td>
                        <td className="py-2 px-3 font-mono">
                          {c.collectionRatePercent !== null ? `${c.collectionRatePercent}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-[#E4DFD5] rounded-md p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="font-serif text-base font-semibold text-[#0F213E]">
                      Subject Performance Analytics
                    </h3>
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      icon={<Download className="w-3 h-3" />}
                      onClick={() =>
                        downloadCsvFile(
                          'dlight-subject-analytics.csv',
                          ['Subject', 'Published Results', 'Average Score', 'Pass Rate %', 'Distinctions (>=70)'],
                          reportsData.subjectAnalytics.map((s: any) => [
                            s.subjectName,
                            s.resultsCount,
                            s.averageScore,
                            s.passRatePercent,
                            s.distinctionCount,
                          ])
                        )
                      }
                    >
                      CSV
                    </ActionButton>
                  </div>
                  <div className="max-h-60 overflow-y-auto divide-y divide-[#EFEAE0] text-xs">
                    {reportsData.subjectAnalytics.map((s: any) => (
                      <div key={s.subjectName} className="py-2 flex items-center justify-between">
                        <span className="font-medium text-[#0F213E]">{s.subjectName}</span>
                        <span className="font-mono text-[#475569]">
                          {s.averageScore}% avg · {s.passRatePercent}% pass ({s.resultsCount})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border border-[#E4DFD5] rounded-md p-4 space-y-3 text-xs">
                  <h3 className="font-serif text-base font-semibold text-[#0F213E]">
                    Payment Methods, Teacher Punctuality &amp; Promotions
                  </h3>
                  <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded p-3">
                    <p className="font-semibold text-[#0F213E]">Teacher GPS Punctuality</p>
                    <p className="font-mono text-[#475569] mt-1">
                      Total Check-ins: {reportsData.teacherAttendanceSummary.totalCheckins} · On Time:{' '}
                      {reportsData.teacherAttendanceSummary.onTimeCheckins} · Late:{' '}
                      {reportsData.teacherAttendanceSummary.lateCheckins} (
                      {reportsData.teacherAttendanceSummary.punctualityRatePercent ?? 0}% punctual)
                    </p>
                  </div>
                  <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded p-3">
                    <p className="font-semibold text-[#0F213E]">Payment Channels</p>
                    {reportsData.paymentMethods.map((m: any) => (
                      <p key={m.method} className="font-mono text-[#475569] mt-1">
                        {m.method}: {m.count} payments · {formatNaira(m.amount)}
                      </p>
                    ))}
                  </div>
                  <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded p-3">
                    <p className="font-semibold text-[#0F213E]">Promotion Outcomes</p>
                    <p className="font-mono text-[#475569] mt-1">
                      Promoted: {reportsData.promotionSummary.promoted} · Repeated:{' '}
                      {reportsData.promotionSummary.repeated} · Graduated:{' '}
                      {reportsData.promotionSummary.graduated}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ====================================================================
            13. AUDIT LOGS & ACTION MONITORING
        ==================================================================== */}
        {activeTab === 'audit' && auditData && (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                  School-Wide Audit Trail ({auditData.totalCount} events)
                </h1>
                <p className="text-xs text-[#64748B]">
                  Searchable, immutable record of logins, failures, academic edits, manual payments, promotions, and configurations.
                </p>
              </div>
              <ActionButton
                variant="secondary"
                size="sm"
                icon={<Download className="w-3.5 h-3.5" />}
                onClick={() =>
                  downloadCsvFile(
                    'dlight-audit-logs.csv',
                    ['ID', 'Timestamp (WAT)', 'Actor', 'Role', 'Action', 'Module', 'Target ID', 'Status', 'Failure Reason', 'Details'],
                    auditData.logs.map((l) => [
                      l.id,
                      formatUtcToLagosDateTime(l.createdAt),
                      l.actorName || l.actorPortalId || l.actorRole,
                      l.actorRole,
                      l.action,
                      l.targetType,
                      l.targetId ?? '',
                      l.status,
                      l.failureReason ?? '',
                      l.details,
                    ])
                  )
                }
              >
                Export Filtered CSV
              </ActionButton>
            </div>

            {/* Filter Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs">
              <input
                value={auditSearch}
                onChange={(e) => {
                  setAuditOffset(0);
                  setAuditSearch(e.target.value);
                }}
                placeholder="Search actor, details, target..."
                className="px-2.5 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-md lg:col-span-2"
              />
              <select
                value={auditRole}
                onChange={(e) => {
                  setAuditOffset(0);
                  setAuditRole(e.target.value);
                }}
                className="px-2.5 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="all">All Roles</option>
                {auditData.filters.roles.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <select
                value={auditTarget}
                onChange={(e) => {
                  setAuditOffset(0);
                  setAuditTarget(e.target.value);
                }}
                className="px-2.5 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="all">All Modules</option>
                {auditData.filters.targetTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <select
                value={auditAction}
                onChange={(e) => {
                  setAuditOffset(0);
                  setAuditAction(e.target.value);
                }}
                className="px-2.5 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="all">All Actions</option>
                {auditData.filters.actions.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
              <select
                value={auditStatus}
                onChange={(e) => {
                  setAuditOffset(0);
                  setAuditStatus(e.target.value);
                }}
                className="px-2.5 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              >
                <option value="all">All Outcomes</option>
                <option value="success">Success Only</option>
                <option value="failure">Failures Only</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[#64748B]">Date range:</span>
              <input
                type="date"
                value={auditFrom}
                onChange={(e) => {
                  setAuditOffset(0);
                  setAuditFrom(e.target.value);
                }}
                className="px-2 py-1 bg-[#FAF7F0] border border-[#CBD5E1] rounded font-mono"
              />
              <span>to</span>
              <input
                type="date"
                value={auditTo}
                onChange={(e) => {
                  setAuditOffset(0);
                  setAuditTo(e.target.value);
                }}
                className="px-2 py-1 bg-[#FAF7F0] border border-[#CBD5E1] rounded font-mono"
              />
            </div>

            <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-[#FAF7F0] text-[#475569] border-b border-[#E4DFD5]">
                  <tr>
                    <th className="py-2 px-3">Timestamp (WAT)</th>
                    <th className="py-2 px-3">Actor</th>
                    <th className="py-2 px-3">Action / Module</th>
                    <th className="py-2 px-3">Summary</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {auditData.logs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 px-3 font-mono whitespace-nowrap">
                        {formatUtcToLagosDateTime(l.createdAt)}
                      </td>
                      <td className="py-2 px-3">
                        <span className="font-medium text-[#0F213E]">
                          {l.actorName || l.actorRole}
                        </span>
                        <span className="block font-mono text-[11px] text-[#64748B]">
                          {l.actorPortalId || l.actorRole}
                        </span>
                      </td>
                      <td className="py-2 px-3">
                        <span className="font-mono font-semibold text-[#0F213E] block">
                          {l.action}
                        </span>
                        <span className="font-mono text-[11px] text-[#64748B]">
                          {l.targetType} {l.targetId ? `#${l.targetId}` : ''}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-[#475569] max-w-md">
                        {l.details}
                        {l.failureReason && (
                          <span className="block text-[11px] text-[#991B1B]">
                            Reason: {l.failureReason}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`uppercase font-semibold ${
                            l.status === 'failure' ? 'text-[#991B1B]' : 'text-[#166534]'
                          }`}
                        >
                          {l.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right">
                        <ActionButton
                          variant="secondary"
                          size="sm"
                          icon={<Eye className="w-3.5 h-3.5" />}
                          onClick={() => setSelectedAuditDiff(l)}
                        >
                          Inspect
                        </ActionButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {auditData.totalCount > 100 && (
              <div className="flex items-center justify-between text-xs pt-2">
                <span className="font-mono text-[#64748B]">
                  Showing {auditOffset + 1} – {Math.min(auditOffset + auditData.logs.length, auditData.totalCount)} of{' '}
                  {auditData.totalCount}
                </span>
                <div className="flex gap-2">
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    disabled={auditOffset === 0}
                    onClick={() => setAuditOffset((o) => Math.max(0, o - 100))}
                  >
                    Previous 100
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    disabled={auditOffset + 100 >= auditData.totalCount}
                    onClick={() => setAuditOffset((o) => o + 100)}
                  >
                    Next 100
                  </ActionButton>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Inspection Modals */}
      <Student360Modal
        detail={studentDetail}
        onClose={() => setStudentDetail(null)}
        onInspectReceipt={(num) => void inspectReceiptByNumber(num)}
        token={token}
      />
      <Teacher360Modal detail={teacherDetail} onClose={() => setTeacherDetail(null)} />
      <ClassRosterModal
        data={classRoster}
        onClose={() => setClassRoster(null)}
        onInspectStudent={(sid) => void inspectStudent(sid)}
      />
      <AssignmentSubmissionsModal
        data={assignmentSubmissions}
        onClose={() => setAssignmentSubmissions(null)}
        token={token}
      />
      <ReceiptPreviewModal receipt={receiptPreview} onClose={() => setReceiptPreview(null)} />
      <AuditDiffModal log={selectedAuditDiff} onClose={() => setSelectedAuditDiff(null)} />
    </PortalShell>
  );
}
