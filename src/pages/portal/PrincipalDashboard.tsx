import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Award,
  BookOpen,
  Calendar,
  Camera,
  Check,
  ClipboardCheck,
  Copy,
  CreditCard,
  Download,
  Edit3,
  GraduationCap,
  History,
  LayoutDashboard,
  Megaphone,
  RefreshCw,
  Settings,
  Users,
} from 'lucide-react';
import {
  ActionButton,
  ConfirmModal,
  EmptyState,
  StatusBanner,
  useAsyncLock,
} from '../../components/PortalUi';
import { useAuth } from '../../context/AuthContext';
import { useSiteData } from '../../context/SiteDataContext';
import { formatClassLabel } from '../../lib/academic-helpers';
import { downloadAuthenticatedFile, readFileAsAttachment } from '../../lib/fileDownload';
import { formatHHMMTo12h, formatUtcToLagosDateTime } from '../../lib/time-utils';
import { PortalNavItem, PortalShell } from './PortalShell';
import {
  PrincipalGeofenceReportPanel,
  PrincipalGradingConfigPanel,
  PrincipalHistoricalRecordsPanel,
  PrincipalPromotionPanel,
} from './PrincipalPhase3Panels';
import {
  PrincipalFeesFinancePanel,
  PrincipalMediaContentPanel,
  PrincipalSettingsMediaPanel,
} from './PrincipalPhase4Panels';
import { PrincipalSubjectsPanel } from './PrincipalSubjectsPanel';
import { PrincipalTimetablePanel } from './PrincipalTimetablePanel';
import { PrincipalReportCardsPanel } from './PrincipalReportCardsPanel';

interface IssuedCredential {
  portalId: string;
  temporaryPassword: string;
  fullName: string;
  role: string;
}

interface OverviewPayload {
  stats: {
    activeStudents: number;
    totalStudents: number;
    activeTeachers: number;
    totalTeachers: number;
    totalClasses: number;
    totalSubjects: number;
    pendingAdmissions: number;
    newEnquiries: number;
    presentToday: number;
    publishedResultsCount: number;
    draftResultsCount: number;
    totalFeesDue: number;
    totalFeesPaid: number;
  };
  sessions: Array<{
    id: number;
    name: string;
    isCurrent: boolean;
    startsAt?: string | null;
    endsAt?: string | null;
  }>;
  terms: Array<{
    id: number;
    sessionId: number;
    name: string;
    isCurrent: boolean;
    isClosed?: boolean;
    startsAt?: string | null;
    endsAt?: string | null;
  }>;
  classes: Array<{
    id: number;
    name: string;
    arm: string;
    section: string;
    capacity: number;
    enrolledCount?: number;
    classTeacherId: number | null;
  }>;
  subjects: Array<{ id: number; name: string; code: string; section: string; isActive?: boolean }>;
  gradingScales?: Array<{ grade: string; minScore: number; maxScore: number; remark: string }>;
  assessmentComponents?: Array<{ name: string; maxScore: number }>;
  admissions: Array<{
    id: number;
    referenceCode: string;
    studentFirstName: string;
    studentLastName: string;
    applyingForSection: string;
    applyingForClass: string;
    parentFullName: string;
    parentPhone: string;
    status: string;
    createdAt: string;
  }>;
  enquiries: Array<{
    id: number;
    fullName: string;
    email: string;
    enquiryType: string;
    subject: string;
    message: string;
    status: string;
    createdAt: string;
  }>;
  auditLogs: Array<{
    id: number;
    actorRole: string;
    action: string;
    targetType: string;
    targetId: string | null;
    details: string;
    createdAt: string;
  }>;
}

const NAV_ITEMS: PortalNavItem[] = [
  { id: 'overview', label: 'Overview & Admissions', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'students', label: 'Students (DS)', icon: <GraduationCap className="w-4 h-4" /> },
  { id: 'teachers', label: 'Teachers (WT)', icon: <Users className="w-4 h-4" /> },
  { id: 'academics', label: 'Classes & Subjects', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'promotions', label: 'Student Promotion', icon: <ArrowUpRight className="w-4 h-4" /> },
  { id: 'timetables', label: 'Sessions & Timetables', icon: <Calendar className="w-4 h-4" /> },
  { id: 'attendance', label: 'Attendance, GPS & Tasks', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'results', label: 'Grading & Results', icon: <Award className="w-4 h-4" /> },
  { id: 'fees', label: 'School Fees', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'content', label: 'Announcements & Media', icon: <Megaphone className="w-4 h-4" /> },
  { id: 'settings', label: 'School Settings', icon: <Settings className="w-4 h-4" /> },
];

function parseComponentScores(json?: string | null): Record<string, number> {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeResultStatus(status?: string | null, isApproved?: boolean): 'published' | 'draft' {
  if (status === 'published' || status === 'approved' || isApproved) {
    return 'published';
  }
  return 'draft';
}

function formatAuditActionLabel(action: string): string {
  switch (action) {
    case 'RESULT_PUBLISHED':
      return 'Published';
    case 'RESULTS_BATCH_PUBLISHED':
      return 'Published All Drafts';
    case 'RESULT_UPDATED_AFTER_PUBLISH':
      return 'Updated Published Result';
    case 'RESULT_DRAFT_SAVED':
      return 'Draft Saved';
    default:
      return action.replace(/_/g, ' ');
  }
}

export function PrincipalDashboard() {
  const { apiFetch, token } = useAuth();
  const { siteData, refreshSiteData } = useSiteData();
  const { isBusy, runWithLock } = useAsyncLock();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [statusNotice, setStatusNotice] = useState('');
  const [errorNotice, setErrorNotice] = useState('');
  const [issuedCredential, setIssuedCredential] = useState<IssuedCredential | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [studentsList, setStudentsList] = useState<any[]>([]);
  const [teachersList, setTeachersList] = useState<any[]>([]);
  const [academicsData, setAcademicsData] = useState<any>(null);
  const [attendanceData, setAttendanceData] = useState<any>(null);
  const [resultsList, setResultsList] = useState<any[]>([]);
  const [resultAuditLogs, setResultAuditLogs] = useState<any[]>([]);
  const [assignmentsList, setAssignmentsList] = useState<any[]>([]);
  const [contentData, setContentData] = useState<any>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    loadingLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  // Forms state
  const [studentForm, setStudentForm] = useState({
    firstName: '',
    middleName: '',
    lastName: '',
    gender: 'Male',
    dateOfBirth: '2014-05-12',
    classId: '',
    guardianName: '',
    guardianPhone: '',
    residentialAddress: '',
  });
  const [teacherForm, setTeacherForm] = useState({
    firstName: '',
    lastName: '',
    gender: 'Male',
    phone: '',
    email: '',
    qualification: 'B.Sc (Ed)',
  });

  const [editingClassId, setEditingClassId] = useState<number | null>(null);
  const [editClassForm, setEditClassForm] = useState({
    name: '',
    arm: '',
    section: 'Junior Secondary',
    capacity: '35',
    classTeacherId: '',
  });
  const [rosterView, setRosterView] = useState<any>(null);

  const [assignForm, setAssignForm] = useState({
    teacherId: '',
    classId: '',
    subjectId: '',
    isClassTeacher: false,
  });

  const [sessionForm, setSessionForm] = useState({ name: '', startsAt: '', endsAt: '' });
  const [termForm, setTermForm] = useState({ sessionId: '', name: '', startsAt: '', endsAt: '' });
  const [termDatesEdit, setTermDatesEdit] = useState<
    Record<number, { startsAt: string; endsAt: string }>
  >({});

  const [resultFilter, setResultFilter] = useState<'all' | 'published' | 'draft'>('all');

  const [schoolSettingsForm, setSchoolSettingsForm] = useState({
    schoolName: "D'Light College",
    motto: 'Inspiring Minds, Shaping Futures',
    address: 'Soyoye, Abeokuta',
    city: 'Ogun State, Nigeria',
    phone: '+234 809 412 8800',
    secondaryPhone: '+234 802 745 3190',
    admissionsEmail: 'admissions@dlightcollege.edu.ng',
    generalEmail: 'hello@dlightcollege.edu.ng',
    principalName: 'Mr. Wasiu Adio',
    directorName: 'Mr. Sulaimon Adio',
    welcomeHeading: '',
    welcomeMessage: '',
  });

  const loadAllPrincipalData = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, st, tc, ac, att, res, resAudit, asg, cnt, siteRes] = await Promise.all([
        apiFetch<OverviewPayload>('/api/principal/overview'),
        apiFetch<{ students: any[] }>('/api/principal/students'),
        apiFetch<{ teachers: any[] }>('/api/principal/teachers'),
        apiFetch<any>('/api/principal/academics'),
        apiFetch<any>('/api/principal/attendance'),
        apiFetch<{ results: any[] }>('/api/principal/results'),
        apiFetch<{ logs: any[] }>('/api/principal/results/audit'),
        apiFetch<{ assignments: any[] }>('/api/principal/assignments'),
        apiFetch<any>('/api/principal/content'),
        fetch('/api/public/site-data', { cache: 'no-store' }).then((r) => r.json()),
      ]);

      setOverview(ov);
      setStudentsList(st.students);
      setTeachersList(tc.teachers);
      setAcademicsData(ac);
      setAttendanceData(att);
      setResultsList(res.results);
      setResultAuditLogs(resAudit.logs || []);
      setAssignmentsList(asg.assignments);
      setContentData(cnt);

      const nextTermDates: Record<number, { startsAt: string; endsAt: string }> = {};
      for (const term of ov.terms || []) {
        nextTermDates[term.id] = {
          startsAt: term.startsAt || '',
          endsAt: term.endsAt || '',
        };
      }
      setTermDatesEdit(nextTermDates);

      if (siteRes?.schoolInfo) {
        setSchoolSettingsForm((prev) => ({
          ...prev,
          schoolName: siteRes.schoolInfo.schoolName || prev.schoolName,
          motto: siteRes.schoolInfo.motto || prev.motto,
          address: siteRes.schoolInfo.address || prev.address,
          city: siteRes.schoolInfo.city || prev.city,
          phone: siteRes.schoolInfo.phone || prev.phone,
          secondaryPhone: siteRes.schoolInfo.secondaryPhone || prev.secondaryPhone,
          admissionsEmail: siteRes.schoolInfo.admissionsEmail || prev.admissionsEmail,
          generalEmail: siteRes.schoolInfo.generalEmail || prev.generalEmail,
          principalName: siteRes.schoolInfo.principalName || prev.principalName,
          directorName: siteRes.schoolInfo.directorName || prev.directorName,
          welcomeHeading: siteRes.schoolInfo.welcomeHeading || '',
          welcomeMessage: siteRes.schoolInfo.welcomeMessage || '',
        }));
      }
    } catch (error) {
      setErrorNotice(error instanceof Error ? error.message : 'Failed to load principal dashboard.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadAllPrincipalData();
  }, [loadAllPrincipalData]);

  const showSuccess = useCallback((msg: string) => {
    setErrorNotice('');
    setStatusNotice(msg);
  }, []);

  const showError = useCallback((err: unknown) => {
    setStatusNotice('');
    setErrorNotice(err instanceof Error ? err.message : 'Operation failed.');
  }, []);

  async function handleRegisterStudent(e: FormEvent) {
    e.preventDefault();
    await runWithLock('register-student', async () => {
      try {
        const res = await apiFetch<{ credentials: IssuedCredential }>('/api/principal/students', {
          method: 'POST',
          body: JSON.stringify({
            ...studentForm,
            classId: Number(studentForm.classId),
          }),
        });
        setIssuedCredential(res.credentials);
        setStudentForm({
          firstName: '',
          middleName: '',
          lastName: '',
          gender: 'Male',
          dateOfBirth: '2014-05-12',
          classId: studentForm.classId,
          guardianName: '',
          guardianPhone: '',
          residentialAddress: '',
        });
        showSuccess(`Registered student ${res.credentials.fullName} (${res.credentials.portalId}).`);
        await loadAllPrincipalData();
      } catch (err) {
        showError(err);
      }
    });
  }

  async function handleUploadStudentPhoto(studentId: number, file: File | undefined) {
    if (!file) return;
    await runWithLock(`student-photo-${studentId}`, async () => {
      try {
        const payload = await readFileAsAttachment(file, 1.5 * 1024 * 1024);
        await apiFetch(`/api/principal/students/${studentId}/photo`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showSuccess('Updated student profile photograph.');
        await loadAllPrincipalData();
      } catch (err) {
        showError(err);
      }
    });
  }

  async function handleRegisterTeacher(e: FormEvent) {
    e.preventDefault();
    await runWithLock('register-teacher', async () => {
      try {
        const res = await apiFetch<{ credentials: IssuedCredential }>('/api/principal/teachers', {
          method: 'POST',
          body: JSON.stringify(teacherForm),
        });
        setIssuedCredential(res.credentials);
        setTeacherForm({
          firstName: '',
          lastName: '',
          gender: 'Male',
          phone: '',
          email: '',
          qualification: 'B.Sc (Ed)',
        });
        showSuccess(`Registered teacher ${res.credentials.fullName} (${res.credentials.portalId}).`);
        await loadAllPrincipalData();
      } catch (err) {
        showError(err);
      }
    });
  }

  async function handleResetTempPassword(userId: number) {
    await runWithLock(`reset-pw-${userId}`, async () => {
      try {
        const res = await apiFetch<IssuedCredential>(`/api/principal/users/${userId}/reset-password`, {
          method: 'POST',
        });
        setIssuedCredential(res);
        showSuccess(`Issued fresh 6-digit temporary password for ${res.portalId}.`);
      } catch (err) {
        showError(err);
      }
    });
  }

  const filteredResults = resultsList.filter((r) =>
    resultFilter === 'all' ? true : normalizeResultStatus(r.status, r.isApproved) === resultFilter
  );

  return (
    <PortalShell
      portalTitle="Principal Office"
      navItems={NAV_ITEMS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
    >
      <div className="space-y-6">
        {statusNotice && (
          <StatusBanner type="success" message={statusNotice} onDismiss={() => setStatusNotice('')} />
        )}
        {errorNotice && (
          <StatusBanner type="error" message={errorNotice} onDismiss={() => setErrorNotice('')} />
        )}

        {/* One-time Issued Credentials Box */}
        {issuedCredential && (
          <div className="bg-[#0F213E] text-[#FAF7F0] rounded-lg p-5 border border-[#B58D3D] space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-xs uppercase tracking-widest text-[#D6B46B]">
                  One-Time Portal Credentials · Share Securely
                </p>
                <h3 className="font-serif text-xl font-semibold mt-1">
                  {issuedCredential.fullName} ({issuedCredential.role})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIssuedCredential(null)}
                className="text-xs text-[#CBD5E1] hover:text-white underline"
              >
                Dismiss
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#19335D] rounded-md p-4">
              <div>
                <p className="text-xs text-[#CBD5E1]">Assigned Portal ID</p>
                <p className="font-mono text-lg font-semibold text-white">
                  {issuedCredential.portalId}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#CBD5E1]">Temporary 6-Digit Password</p>
                <p className="font-mono text-lg font-semibold text-[#D6B46B]">
                  {issuedCredential.temporaryPassword}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#CBD5E1]">
              <span>
                The user must replace this temporary password immediately on first login.
              </span>
              <ActionButton
                variant="gold"
                size="sm"
                icon={copiedId ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                onClick={() => {
                  void navigator.clipboard.writeText(
                    `Portal ID: ${issuedCredential.portalId}\nTemporary Password: ${issuedCredential.temporaryPassword}`
                  );
                  setCopiedId(true);
                  setTimeout(() => setCopiedId(false), 2000);
                }}
              >
                {copiedId ? 'Copied' : 'Copy Credentials'}
              </ActionButton>
            </div>
          </div>
        )}

        {loading && !overview ? (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-8 text-sm text-[#475569]">
            Loading Principal Office records...
          </div>
        ) : (
          <>
            {/* OVERVIEW & ADMISSIONS */}
            {activeTab === 'overview' && overview && (
              <div className="space-y-6">
                <div>
                  <h1 className="font-serif text-2xl font-semibold text-[#0F213E]">
                    School Overview &amp; Admissions Desk
                  </h1>
                  <p className="text-sm text-[#475569] mt-1">
                    Executive snapshot across D&apos;Light College Soyoye Campus, Abeokuta.
                  </p>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    { label: 'Active Students', value: overview.stats.activeStudents },
                    { label: 'Active Teachers', value: overview.stats.activeTeachers },
                    { label: 'Pending Admissions', value: overview.stats.pendingAdmissions },
                    { label: 'Published Results', value: overview.stats.publishedResultsCount ?? 0 },
                    { label: 'Official Classes', value: overview.stats.totalClasses },
                    { label: 'Subjects', value: overview.stats.totalSubjects },
                    { label: 'Fees Collected (₦)', value: overview.stats.totalFeesPaid.toLocaleString() },
                    { label: 'Fees Billed (₦)', value: overview.stats.totalFeesDue.toLocaleString() },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="bg-white border border-[#E4DFD5] rounded-lg p-4 space-y-1"
                    >
                      <p className="text-xs font-medium text-[#64748B]">{stat.label}</p>
                      <p className="text-2xl font-semibold text-[#0F213E] tabular-nums">
                        {stat.value}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Admissions Applications */}
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-4">
                  <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                    Admission Applications
                  </h2>
                  {overview.admissions.length === 0 ? (
                    <EmptyState
                      title="No Admission Applications"
                      description="New online admission requests submitted from the school website will appear here."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm border-collapse">
                        <thead>
                          <tr className="border-b border-[#E4DFD5] text-xs uppercase text-[#64748B]">
                            <th className="py-2 pr-4">Ref</th>
                            <th className="py-2 pr-4">Applicant</th>
                            <th className="py-2 pr-4">Class</th>
                            <th className="py-2 pr-4">Parent / Phone</th>
                            <th className="py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFEAE0]">
                          {overview.admissions.map((app) => (
                            <tr key={app.id}>
                              <td className="py-2.5 pr-4 font-mono text-xs">{app.referenceCode}</td>
                              <td className="py-2.5 pr-4 font-medium">
                                {app.studentFirstName} {app.studentLastName}
                              </td>
                              <td className="py-2.5 pr-4 text-[#475569]">
                                {app.applyingForSection} · {app.applyingForClass}
                              </td>
                              <td className="py-2.5 pr-4 text-[#475569]">
                                {app.parentFullName} ({app.parentPhone})
                              </td>
                              <td className="py-2.5">
                                <select
                                  value={app.status}
                                  disabled={isBusy(`admission-${app.id}`)}
                                  onChange={(e) => {
                                    const nextStatus = e.target.value;
                                    void runWithLock(`admission-${app.id}`, async () => {
                                      try {
                                        await apiFetch(`/api/principal/admissions/${app.id}`, {
                                          method: 'PATCH',
                                          body: JSON.stringify({ status: nextStatus }),
                                        });
                                        showSuccess(`Updated application ${app.referenceCode}.`);
                                        await loadAllPrincipalData();
                                      } catch (err) {
                                        showError(err);
                                      }
                                    });
                                  }}
                                  className="px-2.5 py-1.5 text-xs border border-[#CBD5E1] rounded-sm bg-[#FAF7F0] disabled:opacity-60"
                                >
                                  <option value="submitted">Submitted</option>
                                  <option value="under_review">Under Review</option>
                                  <option value="admitted">Admitted</option>
                                  <option value="waitlisted">Waitlisted</option>
                                </select>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Enquiries & Audit Log */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-3">
                    <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                      Public Contact Enquiries
                    </h2>
                    {overview.enquiries.length === 0 ? (
                      <p className="text-sm text-[#64748B]">No contact enquiries received yet.</p>
                    ) : (
                      <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                        {overview.enquiries.map((enq) => (
                          <div key={enq.id} className="border border-[#EFEAE0] rounded-md p-3 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F213E]">{enq.subject}</span>
                              <select
                                value={enq.status}
                                disabled={isBusy(`enquiry-${enq.id}`)}
                                onChange={(e) => {
                                  const nextStatus = e.target.value;
                                  void runWithLock(`enquiry-${enq.id}`, async () => {
                                    try {
                                      await apiFetch(`/api/principal/enquiries/${enq.id}`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({ status: nextStatus }),
                                      });
                                      showSuccess(`Updated enquiry status.`);
                                      await loadAllPrincipalData();
                                    } catch (err) {
                                      showError(err);
                                    }
                                  });
                                }}
                                className="px-2 py-1 border border-[#CBD5E1] rounded-sm bg-[#FAF7F0] disabled:opacity-60"
                              >
                                <option value="new">New</option>
                                <option value="in_progress">In Progress</option>
                                <option value="resolved">Resolved</option>
                              </select>
                            </div>
                            <p className="text-[#475569]">
                              {enq.fullName} · {enq.email}
                            </p>
                            <p className="text-[#64748B]">{enq.message}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-3">
                    <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                      Recent Audit Activity
                    </h2>
                    {overview.auditLogs.length === 0 ? (
                      <p className="text-sm text-[#64748B]">No administrative actions logged yet.</p>
                    ) : (
                      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                        {overview.auditLogs.map((log) => (
                          <div key={log.id} className="border-b border-[#EFEAE0] pb-2 text-xs">
                            <span className="font-mono text-[#8A651D]">{log.action}</span> ·{' '}
                            <span className="text-[#0F213E]">{log.details}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* STUDENTS TAB */}
            {activeTab === 'students' && (
              <div className="space-y-6">
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                    Register New Student (Generates DS-XXXXXX &amp; 6-Digit Temp Password)
                  </h2>
                  <form onSubmit={handleRegisterStudent} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <input
                      required
                      placeholder="First Name *"
                      value={studentForm.firstName}
                      onChange={(e) => setStudentForm({ ...studentForm, firstName: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <input
                      placeholder="Middle Name"
                      value={studentForm.middleName}
                      onChange={(e) => setStudentForm({ ...studentForm, middleName: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <input
                      required
                      placeholder="Surname *"
                      value={studentForm.lastName}
                      onChange={(e) => setStudentForm({ ...studentForm, lastName: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <select
                      value={studentForm.gender}
                      onChange={(e) => setStudentForm({ ...studentForm, gender: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                    </select>
                    <input
                      type="date"
                      required
                      value={studentForm.dateOfBirth}
                      onChange={(e) => setStudentForm({ ...studentForm, dateOfBirth: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <select
                      required
                      value={studentForm.classId}
                      onChange={(e) => setStudentForm({ ...studentForm, classId: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    >
                      <option value="">Select Official Class *</option>
                      {overview?.classes.map((cls) => (
                        <option key={cls.id} value={cls.id}>
                          {formatClassLabel(cls.name, cls.arm)} ({cls.enrolledCount ?? 0}/{cls.capacity})
                        </option>
                      ))}
                    </select>
                    <input
                      required
                      placeholder="Guardian Full Name *"
                      value={studentForm.guardianName}
                      onChange={(e) => setStudentForm({ ...studentForm, guardianName: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <input
                      required
                      placeholder="Guardian Phone *"
                      value={studentForm.guardianPhone}
                      onChange={(e) => setStudentForm({ ...studentForm, guardianPhone: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <input
                      placeholder="Residential Address"
                      value={studentForm.residentialAddress}
                      onChange={(e) =>
                        setStudentForm({ ...studentForm, residentialAddress: e.target.value })
                      }
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <div className="sm:col-span-3">
                      <ActionButton
                        type="submit"
                        variant="primary"
                        loading={isBusy('register-student')}
                        loadingLabel="Registering Student..."
                      >
                        Register Student &amp; Generate Credentials
                      </ActionButton>
                    </div>
                  </form>
                </div>

                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
                    Student Directory ({studentsList.length})
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm border-collapse">
                      <thead>
                        <tr className="border-b border-[#E4DFD5] text-xs uppercase text-[#64748B]">
                          <th className="py-2 pr-4">Photo</th>
                          <th className="py-2 pr-4">Student ID</th>
                          <th className="py-2 pr-4">Name</th>
                          <th className="py-2 pr-4">Class</th>
                          <th className="py-2 pr-4">Guardian</th>
                          <th className="py-2 pr-4">Status</th>
                          <th className="py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE0]">
                        {studentsList.map((st) => (
                          <tr key={st.id}>
                            <td className="py-2.5 pr-4">
                              <div className="flex items-center gap-2">
                                {st.profilePictureUrl ? (
                                  <img
                                    src={st.profilePictureUrl}
                                    alt={st.firstName}
                                    className="w-9 h-9 rounded-full object-cover border border-[#E4DFD5]"
                                  />
                                ) : (
                                  <div className="w-9 h-9 rounded-full bg-[#EFEAE0] text-[#0F213E] text-xs font-semibold flex items-center justify-center">
                                    {st.firstName?.[0]}
                                    {st.lastName?.[0]}
                                  </div>
                                )}
                                <label
                                  className={`inline-flex items-center gap-1 text-[11px] font-medium text-[#8A651D] ${
                                    isBusy(`student-photo-${st.id}`)
                                      ? 'opacity-50 pointer-events-none'
                                      : 'cursor-pointer hover:underline'
                                  }`}
                                >
                                  <Camera className="w-3.5 h-3.5" />
                                  <span>
                                    {isBusy(`student-photo-${st.id}`) ? 'Uploading...' : 'Upload'}
                                  </span>
                                  <input
                                    type="file"
                                    disabled={isBusy(`student-photo-${st.id}`)}
                                    accept="image/jpeg,image/png,image/webp"
                                    className="hidden"
                                    onChange={(e) => {
                                      void handleUploadStudentPhoto(st.id, e.target.files?.[0]);
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                              </div>
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-xs font-semibold">
                              {st.studentCode}
                            </td>
                            <td className="py-2.5 pr-4 font-medium">
                              {st.firstName} {st.lastName}
                            </td>
                            <td className="py-2.5 pr-4">
                              <select
                                value={st.classId || ''}
                                disabled={isBusy(`student-class-${st.id}`)}
                                onChange={(e) => {
                                  const nextClassId = e.target.value ? Number(e.target.value) : null;
                                  void runWithLock(`student-class-${st.id}`, async () => {
                                    try {
                                      await apiFetch(`/api/principal/students/${st.id}`, {
                                        method: 'PUT',
                                        body: JSON.stringify({ classId: nextClassId }),
                                      });
                                      showSuccess(`Updated class for ${st.studentCode}.`);
                                      await loadAllPrincipalData();
                                    } catch (err) {
                                      showError(err);
                                    }
                                  });
                                }}
                                className="px-2 py-1.5 text-xs border border-[#CBD5E1] rounded-sm bg-[#FAF7F0] disabled:opacity-60"
                              >
                                {st.enrollmentStatus !== 'active' && (
                                  <option value="">Unassigned</option>
                                )}
                                {overview?.classes.map((cls) => (
                                  <option key={cls.id} value={cls.id}>
                                    {formatClassLabel(cls.name, cls.arm)} ({cls.enrolledCount ?? 0}/
                                    {cls.capacity})
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2.5 pr-4 text-xs text-[#475569]">
                              {st.guardianName} · {st.guardianPhone}
                            </td>
                            <td className="py-2.5 pr-4">
                              <select
                                value={st.enrollmentStatus}
                                disabled={isBusy(`student-status-${st.id}`)}
                                onChange={(e) => {
                                  const nextStatus = e.target.value;
                                  void runWithLock(`student-status-${st.id}`, async () => {
                                    try {
                                      await apiFetch(`/api/principal/students/${st.id}`, {
                                        method: 'PUT',
                                        body: JSON.stringify({ enrollmentStatus: nextStatus }),
                                      });
                                      showSuccess(`Updated status for ${st.studentCode}.`);
                                      await loadAllPrincipalData();
                                    } catch (err) {
                                      showError(err);
                                    }
                                  });
                                }}
                                className="px-2 py-1.5 text-xs border border-[#CBD5E1] rounded-sm bg-[#FAF7F0] disabled:opacity-60"
                              >
                                <option value="active">Active</option>
                                <option value="graduated">Graduated</option>
                                <option value="suspended">Suspended</option>
                                <option value="withdrawn">Withdrawn</option>
                              </select>
                            </td>
                            <td className="py-2.5">
                              <ActionButton
                                variant="ghost"
                                size="sm"
                                loading={isBusy(`reset-pw-${st.userId}`)}
                                loadingLabel="Resetting..."
                                onClick={() => void handleResetTempPassword(st.userId)}
                              >
                                Reset Temp Password
                              </ActionButton>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TEACHERS TAB */}
            {activeTab === 'teachers' && (
              <div className="space-y-6">
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                    Register New Teacher (Generates WT-XXXXXX &amp; 6-Digit Temp Password)
                  </h2>
                  <form onSubmit={handleRegisterTeacher} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <input
                      required
                      placeholder="First Name *"
                      value={teacherForm.firstName}
                      onChange={(e) => setTeacherForm({ ...teacherForm, firstName: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <input
                      required
                      placeholder="Surname *"
                      value={teacherForm.lastName}
                      onChange={(e) => setTeacherForm({ ...teacherForm, lastName: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <select
                      value={teacherForm.gender}
                      onChange={(e) => setTeacherForm({ ...teacherForm, gender: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                    </select>
                    <input
                      placeholder="Phone Number"
                      value={teacherForm.phone}
                      onChange={(e) => setTeacherForm({ ...teacherForm, phone: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <input
                      type="email"
                      placeholder="Email Address"
                      value={teacherForm.email}
                      onChange={(e) => setTeacherForm({ ...teacherForm, email: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <input
                      placeholder="Qualification (e.g. B.Ed, M.Sc)"
                      value={teacherForm.qualification}
                      onChange={(e) =>
                        setTeacherForm({ ...teacherForm, qualification: e.target.value })
                      }
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                    <div className="sm:col-span-3">
                      <ActionButton
                        type="submit"
                        variant="primary"
                        loading={isBusy('register-teacher')}
                        loadingLabel="Registering Teacher..."
                      >
                        Register Teacher &amp; Generate Credentials
                      </ActionButton>
                    </div>
                  </form>
                </div>

                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
                    Academic Staff ({teachersList.length})
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm border-collapse">
                      <thead>
                        <tr className="border-b border-[#E4DFD5] text-xs uppercase text-[#64748B]">
                          <th className="py-2 pr-4">Teacher ID</th>
                          <th className="py-2 pr-4">Name</th>
                          <th className="py-2 pr-4">Qualification</th>
                          <th className="py-2 pr-4">Status</th>
                          <th className="py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE0]">
                        {teachersList.map((tc) => (
                          <tr key={tc.id}>
                            <td className="py-2.5 pr-4 font-mono text-xs font-semibold">
                              {tc.teacherCode}
                            </td>
                            <td className="py-2.5 pr-4 font-medium">
                              {tc.firstName} {tc.lastName}
                            </td>
                            <td className="py-2.5 pr-4 text-xs text-[#475569]">
                              {tc.qualification || '—'}
                            </td>
                            <td className="py-2.5 pr-4">
                              <select
                                value={tc.employmentStatus}
                                disabled={isBusy(`teacher-status-${tc.id}`)}
                                onChange={(e) => {
                                  const nextStatus = e.target.value;
                                  void runWithLock(`teacher-status-${tc.id}`, async () => {
                                    try {
                                      await apiFetch(`/api/principal/teachers/${tc.id}`, {
                                        method: 'PUT',
                                        body: JSON.stringify({ employmentStatus: nextStatus }),
                                      });
                                      showSuccess(`Updated staff status for ${tc.teacherCode}.`);
                                      await loadAllPrincipalData();
                                    } catch (err) {
                                      showError(err);
                                    }
                                  });
                                }}
                                className="px-2 py-1.5 text-xs border border-[#CBD5E1] rounded-sm bg-[#FAF7F0] disabled:opacity-60"
                              >
                                <option value="active">Active</option>
                                <option value="on_leave">On Leave</option>
                                <option value="inactive">Inactive</option>
                              </select>
                            </td>
                            <td className="py-2.5">
                              <ActionButton
                                variant="ghost"
                                size="sm"
                                loading={isBusy(`reset-pw-${tc.userId}`)}
                                loadingLabel="Resetting..."
                                onClick={() => void handleResetTempPassword(tc.userId)}
                              >
                                Reset Temp Password
                              </ActionButton>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ACADEMICS: OFFICIAL 12 CLASSES, SUBJECTS, CLASS-SUBJECTS & TEACHER ASSIGNMENTS */}
            {activeTab === 'academics' && academicsData && (
              <div className="space-y-6">
                <PrincipalSubjectsPanel
                  academicsData={academicsData}
                  apiFetch={apiFetch}
                  onSuccess={showSuccess}
                  onError={showError}
                  onReload={loadAllPrincipalData}
                  onQuickAssignTeacher={(classId, subjectId) => {
                    setAssignForm((prev) => ({
                      ...prev,
                      classId: String(classId),
                      subjectId: String(subjectId),
                    }));
                    document
                      .getElementById('principal-assign-teacher-panel')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }}
                />

                {/* Official 12 Classes Manager & Roster Viewer */}
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <div>
                    <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                      Official School Classes ({academicsData.classes.length})
                    </h2>
                    <p className="text-xs text-[#64748B] mt-1">
                      D&apos;Light College uses strictly the 12 official Junior and Senior Secondary classes (JSS 1–3 and SS1–SS3 Science, Art, and Commercial). You can update capacity and assign each class teacher below.
                    </p>
                  </div>

                  {editingClassId && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runWithLock('save-class-config', async () => {
                          try {
                            await apiFetch(`/api/principal/classes/${editingClassId}`, {
                              method: 'PUT',
                              body: JSON.stringify({
                                capacity: Number(editClassForm.capacity) || 35,
                                classTeacherId: editClassForm.classTeacherId
                                  ? Number(editClassForm.classTeacherId)
                                  : null,
                              }),
                            });
                            setEditingClassId(null);
                            showSuccess('Updated class configuration.');
                            await loadAllPrincipalData();
                          } catch (err) {
                            showError(err);
                          }
                        });
                      }}
                      className="p-4 bg-[#FAF7F0] border border-[#B58D3D] rounded-md grid grid-cols-1 sm:grid-cols-4 gap-3 items-center"
                    >
                      <div>
                        <p className="text-[11px] uppercase tracking-wider text-[#64748B]">
                          Official Class
                        </p>
                        <p className="font-semibold text-sm text-[#0F213E]">
                          {formatClassLabel(editClassForm.name, editClassForm.arm)} ·{' '}
                          {editClassForm.section}
                        </p>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#64748B] mb-0.5">Capacity</label>
                        <input
                          type="number"
                          min={1}
                          max={200}
                          value={editClassForm.capacity}
                          onChange={(e) =>
                            setEditClassForm({ ...editClassForm, capacity: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#64748B] mb-0.5">
                          Class Teacher
                        </label>
                        <select
                          value={editClassForm.classTeacherId}
                          onChange={(e) =>
                            setEditClassForm({ ...editClassForm, classTeacherId: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                        >
                          <option value="">No Class Teacher</option>
                          {academicsData.teachers.map((t: any) => (
                            <option key={t.id} value={t.id}>
                              {t.firstName} {t.lastName}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex gap-2 justify-end pt-3 sm:pt-0">
                        <ActionButton
                          type="submit"
                          variant="primary"
                          size="sm"
                          loading={isBusy('save-class-config')}
                          loadingLabel="Saving..."
                        >
                          Save
                        </ActionButton>
                        <ActionButton
                          variant="secondary"
                          size="sm"
                          disabled={isBusy('save-class-config')}
                          onClick={() => setEditingClassId(null)}
                        >
                          Cancel
                        </ActionButton>
                      </div>
                    </form>
                  )}

                  <div className="overflow-x-auto max-h-80 overflow-y-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                          <th className="py-2 pr-3">Section</th>
                          <th className="py-2 pr-3">Class</th>
                          <th className="py-2 pr-3">Capacity</th>
                          <th className="py-2 pr-3">Class Teacher</th>
                          <th className="py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE0]">
                        {academicsData.classes.map((cls: any) => {
                          const ct = academicsData.teachers.find(
                            (t: any) => t.id === cls.classTeacherId
                          );
                          return (
                            <tr key={cls.id}>
                              <td className="py-2 pr-3 text-[#64748B]">{cls.section}</td>
                              <td className="py-2 pr-3 font-semibold text-[#0F213E]">
                                {formatClassLabel(cls.name, cls.arm)}
                              </td>
                              <td className="py-2 pr-3 tabular-nums">
                                {cls.enrolledCount ?? 0} / {cls.capacity}
                              </td>
                              <td className="py-2 pr-3">
                                {ct ? `${ct.firstName} ${ct.lastName}` : '—'}
                              </td>
                              <td className="py-2 flex flex-wrap gap-2">
                                <ActionButton
                                  variant="ghost"
                                  size="sm"
                                  icon={<Edit3 className="w-3 h-3" />}
                                  onClick={() => {
                                    setEditingClassId(cls.id);
                                    setEditClassForm({
                                      name: cls.name,
                                      arm: cls.arm,
                                      section: cls.section,
                                      capacity: String(cls.capacity || 35),
                                      classTeacherId: cls.classTeacherId
                                        ? String(cls.classTeacherId)
                                        : '',
                                    });
                                  }}
                                >
                                  Edit
                                </ActionButton>
                                <ActionButton
                                  variant="ghost"
                                  size="sm"
                                  loading={isBusy(`roster-${cls.id}`)}
                                  loadingLabel="Loading..."
                                  onClick={() => {
                                    void runWithLock(`roster-${cls.id}`, async () => {
                                      try {
                                        const roster = await apiFetch<any>(
                                          `/api/principal/classes/${cls.id}/students`
                                        );
                                        setRosterView(roster);
                                      } catch (err) {
                                        showError(err);
                                      }
                                    });
                                  }}
                                >
                                  View Roster &amp; Subjects
                                </ActionButton>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {rosterView && (
                    <div className="p-4 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <h3 className="font-serif text-base font-semibold text-[#0F213E]">
                          {formatClassLabel(rosterView.schoolClass.name, rosterView.schoolClass.arm)} Roster ·{' '}
                          {rosterView.enrolledCount}/{rosterView.schoolClass.capacity} Students
                        </h3>
                        <button
                          type="button"
                          onClick={() => setRosterView(null)}
                          className="text-xs text-[#64748B] underline"
                        >
                          Close Roster
                        </button>
                      </div>
                      <div className="text-xs text-[#475569]">
                        <span className="font-semibold text-[#0F213E]">Assigned Class Subjects: </span>
                        {rosterView.subjects?.length
                          ? rosterView.subjects.map((s: any) => s.subjectName).join(', ')
                          : 'No subjects linked yet'}
                      </div>
                      {rosterView.students.length === 0 ? (
                        <p className="text-xs text-[#64748B]">No students currently placed in this class.</p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {rosterView.students.map((st: any) => (
                            <div
                              key={st.id}
                              className="flex items-center gap-2.5 p-2 bg-white border border-[#E4DFD5] rounded-sm text-xs"
                            >
                              {st.profilePictureUrl ? (
                                <img
                                  src={st.profilePictureUrl}
                                  alt={st.firstName}
                                  className="w-8 h-8 rounded-full object-cover"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-[#0F213E] text-white flex items-center justify-center font-semibold">
                                  {st.firstName?.[0]}
                                  {st.lastName?.[0]}
                                </div>
                              )}
                              <div>
                                <p className="font-semibold text-[#0F213E]">
                                  {st.firstName} {st.lastName}
                                </p>
                                <p className="font-mono text-[11px] text-[#64748B]">
                                  {st.studentCode} · {st.gender}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Assign Teacher to Class + Subject */}
                <div
                  id="principal-assign-teacher-panel"
                  className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4"
                >
                  <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                    Assign Teachers to Classes &amp; Subjects
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    Ending or reassigning an assignment preserves all historical student attendance, assignments, and results.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runWithLock('save-teacher-assign', async () => {
                        try {
                          await apiFetch('/api/principal/teacher-assignments', {
                            method: 'POST',
                            body: JSON.stringify({
                              teacherId: Number(assignForm.teacherId),
                              classId: Number(assignForm.classId),
                              subjectId: Number(assignForm.subjectId),
                              isClassTeacher: assignForm.isClassTeacher,
                            }),
                          });
                          showSuccess('Teacher assignment saved.');
                          await loadAllPrincipalData();
                        } catch (err) {
                          showError(err);
                        }
                      });
                    }}
                    className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-center"
                  >
                    <select
                      required
                      value={assignForm.teacherId}
                      onChange={(e) => setAssignForm({ ...assignForm, teacherId: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    >
                      <option value="">Select Teacher...</option>
                      {academicsData.teachers.map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.firstName} {t.lastName} ({t.teacherCode})
                        </option>
                      ))}
                    </select>
                    <select
                      required
                      value={assignForm.classId}
                      onChange={(e) => setAssignForm({ ...assignForm, classId: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    >
                      <option value="">Select Class...</option>
                      {academicsData.classes.map((c: any) => (
                        <option key={c.id} value={c.id}>
                          {formatClassLabel(c.name, c.arm)}
                        </option>
                      ))}
                    </select>
                    <select
                      required
                      value={assignForm.subjectId}
                      onChange={(e) => setAssignForm({ ...assignForm, subjectId: e.target.value })}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    >
                      <option value="">Select Subject...</option>
                      {academicsData.subjects
                        .filter((s: any) => s.isActive !== false)
                        .map((s: any) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.code})
                          </option>
                        ))}
                    </select>
                    <label className="flex items-center gap-2 text-xs font-medium text-[#0F213E]">
                      <input
                        type="checkbox"
                        checked={assignForm.isClassTeacher}
                        onChange={(e) =>
                          setAssignForm({ ...assignForm, isClassTeacher: e.target.checked })
                        }
                      />
                      <span>Set as Class Teacher</span>
                    </label>
                    <div className="sm:col-span-4">
                      <ActionButton
                        type="submit"
                        variant="primary"
                        loading={isBusy('save-teacher-assign')}
                        loadingLabel="Saving Assignment..."
                      >
                        Save Assignment
                      </ActionButton>
                    </div>
                  </form>

                  <div className="overflow-x-auto pt-2">
                    <table className="w-full text-left text-sm border-collapse">
                      <thead>
                        <tr className="border-b border-[#E4DFD5] text-xs uppercase text-[#64748B]">
                          <th className="py-2 pr-4">Teacher</th>
                          <th className="py-2 pr-4">Class</th>
                          <th className="py-2 pr-4">Subject</th>
                          <th className="py-2 pr-4">Role</th>
                          <th className="py-2 pr-4">Status</th>
                          <th className="py-2">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE0]">
                        {academicsData.assignments.map((a: any) => (
                          <tr key={a.id}>
                            <td className="py-2 pr-4 font-medium">
                              {a.teacherName} ({a.teacherCode})
                            </td>
                            <td className="py-2 pr-4">{formatClassLabel(a.className, a.arm)}</td>
                            <td className="py-2 pr-4">{a.subjectName}</td>
                            <td className="py-2 pr-4 text-xs">
                              {a.isClassTeacher ? 'Class Teacher + Subject' : 'Subject Teacher'}
                            </td>
                            <td className="py-2 pr-4 text-xs">
                              {a.isActive ? 'Active' : 'Ended (History Preserved)'}
                            </td>
                            <td className="py-2">
                              {a.isActive && (
                                <ActionButton
                                  variant="ghost"
                                  size="sm"
                                  loading={isBusy(`end-assign-${a.id}`)}
                                  loadingLabel="Ending..."
                                  className="text-[#991B1B]"
                                  onClick={() =>
                                    setConfirmDialog({
                                      title: 'End Teacher Assignment',
                                      message: `End ${a.teacherName}'s assignment for ${formatClassLabel(a.className, a.arm)} (${a.subjectName})? All historical results and attendance remain preserved.`,
                                      confirmLabel: 'End Assignment',
                                      loadingLabel: 'Ending...',
                                      danger: true,
                                      onConfirm: async () => {
                                        await runWithLock(`end-assign-${a.id}`, async () => {
                                          try {
                                            await apiFetch(
                                              `/api/principal/teacher-assignments/${a.id}`,
                                              {
                                                method: 'DELETE',
                                              }
                                            );
                                            showSuccess('Ended teacher assignment cleanly.');
                                            await loadAllPrincipalData();
                                          } catch (err) {
                                            showError(err);
                                          } finally {
                                            setConfirmDialog(null);
                                          }
                                        });
                                      },
                                    })
                                  }
                                >
                                  End Assignment
                                </ActionButton>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* PROMOTIONS TAB */}
            {activeTab === 'promotions' && overview && (
              <PrincipalPromotionPanel
                sessions={overview.sessions}
                apiFetch={apiFetch}
                onSuccess={showSuccess}
                onError={showError}
                onReload={loadAllPrincipalData}
              />
            )}

            {/* SESSIONS & TIMETABLES TAB */}
            {activeTab === 'timetables' && overview && (
              <div className="space-y-6">
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-5">
                  <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                    Academic Sessions &amp; Terms
                  </h2>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runWithLock('create-session', async () => {
                          try {
                            await apiFetch('/api/principal/sessions', {
                              method: 'POST',
                              body: JSON.stringify({
                                name: sessionForm.name,
                                startsAt: sessionForm.startsAt || undefined,
                                endsAt: sessionForm.endsAt || undefined,
                                setAsCurrent: true,
                              }),
                            });
                            setSessionForm({ name: '', startsAt: '', endsAt: '' });
                            showSuccess('Created new academic session with First, Second, and Third Terms.');
                            await loadAllPrincipalData();
                          } catch (err) {
                            showError(err);
                          }
                        });
                      }}
                      className="p-4 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md space-y-2"
                    >
                      <p className="text-xs font-semibold text-[#0F213E]">Create New Academic Session</p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          required
                          placeholder="e.g. 2027/2028"
                          value={sessionForm.name}
                          onChange={(e) => setSessionForm({ ...sessionForm, name: e.target.value })}
                          className="px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                        />
                        <input
                          type="date"
                          title="Session Start Date"
                          value={sessionForm.startsAt}
                          onChange={(e) =>
                            setSessionForm({ ...sessionForm, startsAt: e.target.value })
                          }
                          className="px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                        />
                        <input
                          type="date"
                          title="Session End Date"
                          value={sessionForm.endsAt}
                          onChange={(e) => setSessionForm({ ...sessionForm, endsAt: e.target.value })}
                          className="px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                        />
                      </div>
                      <ActionButton
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={isBusy('create-session')}
                        loadingLabel="Creating Session..."
                      >
                        Create &amp; Activate Session
                      </ActionButton>
                    </form>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runWithLock('create-term', async () => {
                          try {
                            await apiFetch('/api/principal/terms', {
                              method: 'POST',
                              body: JSON.stringify({
                                sessionId: Number(termForm.sessionId),
                                name: termForm.name,
                                startsAt: termForm.startsAt || undefined,
                                endsAt: termForm.endsAt || undefined,
                              }),
                            });
                            setTermForm({ sessionId: '', name: '', startsAt: '', endsAt: '' });
                            showSuccess('Added term to session.');
                            await loadAllPrincipalData();
                          } catch (err) {
                            showError(err);
                          }
                        });
                      }}
                      className="p-4 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md space-y-2"
                    >
                      <p className="text-xs font-semibold text-[#0F213E]">Add Custom Term</p>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <select
                          required
                          value={termForm.sessionId}
                          onChange={(e) => setTermForm({ ...termForm, sessionId: e.target.value })}
                          className="px-2 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                        >
                          <option value="">Session...</option>
                          {overview.sessions.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                        <input
                          required
                          placeholder="Term Name"
                          value={termForm.name}
                          onChange={(e) => setTermForm({ ...termForm, name: e.target.value })}
                          className="px-2 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                        />
                        <input
                          type="date"
                          value={termForm.startsAt}
                          onChange={(e) => setTermForm({ ...termForm, startsAt: e.target.value })}
                          className="px-2 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                        />
                        <input
                          type="date"
                          value={termForm.endsAt}
                          onChange={(e) => setTermForm({ ...termForm, endsAt: e.target.value })}
                          className="px-2 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                        />
                      </div>
                      <ActionButton
                        type="submit"
                        variant="gold"
                        size="sm"
                        loading={isBusy('create-term')}
                        loadingLabel="Creating Term..."
                      >
                        Create Term
                      </ActionButton>
                    </form>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {overview.terms.map((term) => {
                      const session = overview.sessions.find((s) => s.id === term.sessionId);
                      const editDates = termDatesEdit[term.id] || { startsAt: '', endsAt: '' };
                      return (
                        <div
                          key={term.id}
                          className={`p-4 rounded-md border space-y-2 ${
                            term.isCurrent
                              ? 'border-[#B58D3D] bg-[#FAF7F0]'
                              : 'border-[#E4DFD5] bg-white'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-xs text-[#64748B]">{session?.name}</p>
                              <p className="font-semibold text-[#0F213E]">{term.name}</p>
                            </div>
                            {term.isClosed && (
                              <span className="px-2 py-0.5 text-[11px] font-semibold bg-[#EFEAE0] text-[#475569] rounded-sm">
                                Closed
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                            <input
                              type="date"
                              value={editDates.startsAt}
                              onChange={(e) =>
                                setTermDatesEdit((prev) => ({
                                  ...prev,
                                  [term.id]: { ...editDates, startsAt: e.target.value },
                                }))
                              }
                              className="px-2 py-1 border border-[#CBD5E1] rounded-sm bg-white"
                            />
                            <input
                              type="date"
                              value={editDates.endsAt}
                              onChange={(e) =>
                                setTermDatesEdit((prev) => ({
                                  ...prev,
                                  [term.id]: { ...editDates, endsAt: e.target.value },
                                }))
                              }
                              className="px-2 py-1 border border-[#CBD5E1] rounded-sm bg-white"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs pt-1">
                            <ActionButton
                              variant="secondary"
                              size="sm"
                              loading={isBusy(`save-term-dates-${term.id}`)}
                              loadingLabel="Saving..."
                              onClick={() => {
                                void runWithLock(`save-term-dates-${term.id}`, async () => {
                                  try {
                                    await apiFetch(`/api/principal/terms/${term.id}`, {
                                      method: 'PUT',
                                      body: JSON.stringify({
                                        startsAt: editDates.startsAt || null,
                                        endsAt: editDates.endsAt || null,
                                      }),
                                    });
                                    showSuccess(`Updated dates for ${term.name}.`);
                                    await loadAllPrincipalData();
                                  } catch (err) {
                                    showError(err);
                                  }
                                });
                              }}
                            >
                              Save Dates
                            </ActionButton>

                            {term.isCurrent ? (
                              <span className="font-semibold text-[#8A651D]">Current Term</span>
                            ) : (
                              !term.isClosed && (
                                <ActionButton
                                  variant="primary"
                                  size="sm"
                                  loading={isBusy(`activate-term-${term.id}`)}
                                  loadingLabel="Activating..."
                                  onClick={() => {
                                    void runWithLock(`activate-term-${term.id}`, async () => {
                                      try {
                                        await apiFetch(`/api/principal/terms/${term.id}/activate`, {
                                          method: 'POST',
                                        });
                                        showSuccess(`Activated ${term.name}.`);
                                        await loadAllPrincipalData();
                                      } catch (err) {
                                        showError(err);
                                      }
                                    });
                                  }}
                                >
                                  Activate
                                </ActionButton>
                              )
                            )}

                            {!term.isClosed && (
                              <ActionButton
                                variant="ghost"
                                size="sm"
                                loading={isBusy(`close-term-${term.id}`)}
                                loadingLabel="Closing..."
                                className="text-[#991B1B]"
                                onClick={() =>
                                  setConfirmDialog({
                                    title: `Close ${term.name}?`,
                                    message: `Closing ${session?.name || ''} ${term.name} locks all published results and historical records for that term so they cannot be altered afterward.`,
                                    confirmLabel: 'Close Term',
                                    loadingLabel: 'Closing...',
                                    danger: true,
                                    onConfirm: async () => {
                                      await runWithLock(`close-term-${term.id}`, async () => {
                                        try {
                                          await apiFetch(`/api/principal/terms/${term.id}/close`, {
                                            method: 'POST',
                                          });
                                          showSuccess(`Closed ${term.name} (historical records locked).`);
                                          await loadAllPrincipalData();
                                        } catch (err) {
                                          showError(err);
                                        } finally {
                                          setConfirmDialog(null);
                                        }
                                      });
                                    },
                                  })
                                }
                              >
                                Close Term
                              </ActionButton>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Historical Academic Records */}
                <PrincipalHistoricalRecordsPanel
                  sessions={overview.sessions}
                  terms={overview.terms}
                  classes={overview.classes}
                  apiFetch={apiFetch}
                  onError={showError}
                />

                {/* Flexible Spreadsheet-Style Timetable Builder */}
                <PrincipalTimetablePanel
                  apiFetch={apiFetch}
                  token={token}
                  onSuccess={showSuccess}
                  onError={showError}
                  onGlobalReload={loadAllPrincipalData}
                />
              </div>
            )}

            {/* ATTENDANCE, GPS GEOFENCING & ASSIGNMENTS OVERSIGHT TAB */}
            {activeTab === 'attendance' && attendanceData && (
              <div className="space-y-6">
                <PrincipalGeofenceReportPanel
                  apiFetch={apiFetch}
                  onSuccess={showSuccess}
                  onError={showError}
                />

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                    <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                      Student Attendance Log (Manual)
                    </h2>
                    <div className="max-h-80 overflow-y-auto overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                            <th className="py-2 pr-3">Date</th>
                            <th className="py-2 pr-3">Student</th>
                            <th className="py-2 pr-3">Class</th>
                            <th className="py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFEAE0]">
                          {attendanceData.studentAttendance.map((row: any) => (
                            <tr key={row.id}>
                              <td className="py-2 pr-3 font-mono">{row.date}</td>
                              <td className="py-2 pr-3">{row.studentName}</td>
                              <td className="py-2 pr-3">
                                {formatClassLabel(row.className, row.arm)}
                              </td>
                              <td className="py-2 capitalize font-semibold">{row.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                    <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                      Teacher Daily Check-In / Out Log (GPS)
                    </h2>
                    <div className="max-h-80 overflow-y-auto overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                            <th className="py-2 pr-3">Date</th>
                            <th className="py-2 pr-3">Teacher</th>
                            <th className="py-2 pr-3">In</th>
                            <th className="py-2 pr-3">Out</th>
                            <th className="py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFEAE0]">
                          {attendanceData.teacherAttendance.map((row: any) => (
                            <tr key={row.id}>
                              <td className="py-2 pr-3 font-mono">{row.date}</td>
                              <td className="py-2 pr-3">{row.teacherName}</td>
                              <td className="py-2 pr-3 font-mono whitespace-nowrap">
                                {formatHHMMTo12h(row.checkInTime)}
                                {row.checkInDistanceMeters !== null &&
                                row.checkInDistanceMeters !== undefined
                                  ? ` (${row.checkInDistanceMeters}m)`
                                  : ''}
                              </td>
                              <td className="py-2 pr-3 font-mono whitespace-nowrap">
                                {row.checkOutTime ? (
                                  <>
                                    {formatHHMMTo12h(row.checkOutTime)}
                                    {row.crossedMidnight ? ' (+1d)' : ''}
                                    {row.durationLabel ? ` · ${row.durationLabel}` : ''}
                                  </>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2">
                                {row.isLate ? (
                                  <span className="text-[#991B1B] font-semibold">
                                    Late ({row.lateMinutes}m)
                                  </span>
                                ) : (
                                  <span className="text-[#065F46] font-semibold">On Time</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                  <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                    Assignments Oversight ({assignmentsList.length})
                  </h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm border-collapse">
                      <thead>
                        <tr className="border-b border-[#E4DFD5] text-xs uppercase text-[#64748B]">
                          <th className="py-2 pr-4">Title</th>
                          <th className="py-2 pr-4">Class &amp; Subject</th>
                          <th className="py-2 pr-4">Teacher</th>
                          <th className="py-2 pr-4">Due Date</th>
                          <th className="py-2 pr-4">Attachment</th>
                          <th className="py-2">Submissions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE0]">
                        {assignmentsList.map((asg) => (
                          <tr key={asg.id}>
                            <td className="py-2.5 pr-4 font-medium">{asg.title}</td>
                            <td className="py-2.5 pr-4 text-xs text-[#475569]">
                              {formatClassLabel(asg.className, asg.arm)} · {asg.subjectName}
                            </td>
                            <td className="py-2.5 pr-4 text-xs">{asg.teacherName}</td>
                            <td className="py-2.5 pr-4 font-mono text-xs">{asg.dueDate}</td>
                            <td className="py-2.5 pr-4 text-xs">
                              {asg.attachmentName ? (
                                <ActionButton
                                  variant="ghost"
                                  size="sm"
                                  icon={<Download className="w-3.5 h-3.5" />}
                                  loading={isBusy(`dl-asg-${asg.id}`)}
                                  loadingLabel="Downloading..."
                                  onClick={() => {
                                    void runWithLock(`dl-asg-${asg.id}`, async () => {
                                      try {
                                        await downloadAuthenticatedFile(
                                          `/api/portal/assignments/${asg.id}/attachment`,
                                          token,
                                          asg.attachmentName
                                        );
                                      } catch (err) {
                                        showError(err);
                                      }
                                    });
                                  }}
                                >
                                  {asg.attachmentName}
                                </ActionButton>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-2.5 tabular-nums font-semibold">{asg.submissionCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* GRADING, ASSESSMENT CONFIG & DIRECT RESULTS OVERSIGHT TAB */}
            {activeTab === 'results' && overview && (
              <div className="space-y-6">
                <PrincipalGradingConfigPanel
                  initialScales={overview.gradingScales || []}
                  initialComponents={overview.assessmentComponents || []}
                  apiFetch={apiFetch}
                  onSuccess={showSuccess}
                  onError={showError}
                  onReload={loadAllPrincipalData}
                />

                <PrincipalReportCardsPanel
                  resultsList={resultsList}
                  terms={overview.terms || []}
                  classes={overview.classes || []}
                  apiFetch={apiFetch}
                  onSuccess={showSuccess}
                  onError={showError}
                  onReload={loadAllPrincipalData}
                />

                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                        School Results Overview (Direct Teacher Publishing)
                      </h2>
                      <p className="text-xs text-[#64748B] mt-1">
                        Teachers publish results directly for their assigned classes and subjects. Published results appear immediately on students&apos; dashboards while all edits remain logged below.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {(['all', 'published', 'draft'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setResultFilter(st)}
                          className={`px-3 py-1.5 rounded-sm capitalize font-medium border cursor-pointer ${
                            resultFilter === st
                              ? 'bg-[#0F213E] text-[#FAF7F0] border-[#0F213E]'
                              : 'bg-[#FAF7F0] text-[#475569] border-[#CBD5E1]'
                          }`}
                        >
                          {st === 'all' ? 'All Results' : st === 'published' ? 'Published' : 'Drafts'}
                        </button>
                      ))}
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        icon={<RefreshCw className="w-3.5 h-3.5" />}
                        loading={isBusy('refresh-results')}
                        loadingLabel="Refreshing..."
                        onClick={() => {
                          void runWithLock('refresh-results', async () => {
                            await loadAllPrincipalData();
                          });
                        }}
                      >
                        Refresh
                      </ActionButton>
                    </div>
                  </div>

                  {filteredResults.length === 0 ? (
                    <EmptyState
                      title="No Results Found"
                      description="No student results match the selected filter yet."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                            <th className="py-2 pr-3">Student</th>
                            <th className="py-2 pr-3">Class &amp; Subject</th>
                            <th className="py-2 pr-3">Teacher</th>
                            <th className="py-2 pr-3">Term</th>
                            <th className="py-2 pr-3">Components &amp; Total</th>
                            <th className="py-2 pr-3">Grade</th>
                            <th className="py-2 pr-3">Remark</th>
                            <th className="py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFEAE0]">
                          {filteredResults.map((r) => {
                            const compScores = parseComponentScores(r.componentScoresJson);
                            const compLabel = Object.keys(compScores).length
                              ? Object.entries(compScores)
                                  .map(([k, v]) => `${k}:${v}`)
                                  .join(' · ')
                              : `CA:${r.caScore} · Exam:${r.examScore}`;
                            const normStatus = normalizeResultStatus(r.status, r.isApproved);
                            return (
                              <tr key={r.id}>
                                <td className="py-2.5 pr-3 font-medium text-[#0F213E]">
                                  {r.studentName} ({r.studentCode})
                                </td>
                                <td className="py-2.5 pr-3 text-[#475569]">
                                  {formatClassLabel(r.className, r.arm)} · {r.subjectName}
                                </td>
                                <td className="py-2.5 pr-3 text-[#475569]">
                                  {r.teacherName || 'Assigned Teacher'}
                                </td>
                                <td className="py-2.5 pr-3">{r.termName}</td>
                                <td className="py-2.5 pr-3 font-mono tabular-nums">
                                  <span className="text-[#64748B]">{compLabel}</span> ={' '}
                                  <strong className="text-[#0F213E]">{r.totalScore}</strong>
                                </td>
                                <td className="py-2.5 pr-3 font-semibold">{r.grade}</td>
                                <td className="py-2.5 pr-3 text-[#475569]">
                                  {r.teacherRemark || r.remark || '—'}
                                </td>
                                <td className="py-2.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-sm font-semibold ${
                                      normStatus === 'published'
                                        ? 'bg-[#ECFDF5] text-[#065F46]'
                                        : 'bg-[#F1F5F9] text-[#475569]'
                                    }`}
                                  >
                                    {normStatus === 'published' ? 'Published' : 'Draft'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Result Change Audit History */}
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <History className="w-5 h-5 text-[#8A651D]" />
                      <div>
                        <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
                          Result Change Audit History
                        </h3>
                        <p className="text-xs text-[#64748B]">
                          Complete record of every result draft saved, published, and updated by teachers.
                        </p>
                      </div>
                    </div>
                  </div>

                  {resultAuditLogs.length === 0 ? (
                    <p className="text-sm text-[#64748B]">No result changes recorded yet.</p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto divide-y divide-[#EFEAE0] text-xs">
                      {resultAuditLogs.map((log) => (
                        <div key={log.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div className="space-y-0.5">
                            <span className="inline-block px-2 py-0.5 mr-2 text-[11px] font-semibold bg-[#FAF7F0] border border-[#E4DFD5] rounded-sm text-[#0F213E]">
                              {formatAuditActionLabel(log.action)}
                            </span>
                            <span className="text-[#0F213E] font-medium">{log.details}</span>
                            {log.actorName && (
                              <span className="text-[#64748B] ml-2">
                                · by {log.actorName}
                                {log.actorPortalId ? ` (${log.actorPortalId})` : ''}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-[#64748B] font-mono">
                            {formatUtcToLagosDateTime(log.createdAt)} WAT
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SCHOOL FEES TAB */}
            {activeTab === 'fees' && overview && (
              <PrincipalFeesFinancePanel
                apiFetch={apiFetch}
                studentsList={studentsList}
                classes={overview.classes}
                terms={overview.terms}
                onSuccess={showSuccess}
                onError={showError}
                onRefreshDashboard={loadAllPrincipalData}
              />
            )}

            {/* CONTENT: ANNOUNCEMENTS, GALLERY, DOCUMENTS, NOTIFICATIONS */}
            {activeTab === 'content' && contentData && overview && (
              <PrincipalMediaContentPanel
                apiFetch={apiFetch}
                token={token}
                contentData={contentData}
                classes={overview.classes}
                onSuccess={showSuccess}
                onError={showError}
                onRefreshAll={async () => {
                  await Promise.all([loadAllPrincipalData(), refreshSiteData()]);
                }}
              />
            )}

            {/* SCHOOL SETTINGS TAB */}
            {activeTab === 'settings' && (
              <PrincipalSettingsMediaPanel
                apiFetch={apiFetch}
                schoolSettingsForm={schoolSettingsForm}
                setSchoolSettingsForm={setSchoolSettingsForm}
                logoUrl={siteData.schoolInfo.logoUrl}
                onSuccess={showSuccess}
                onError={showError}
                onRefreshAll={async () => {
                  await Promise.all([loadAllPrincipalData(), refreshSiteData()]);
                }}
              />
            )}
          </>
        )}
      </div>

      <ConfirmModal
        isOpen={Boolean(confirmDialog)}
        title={confirmDialog?.title || 'Confirm Action'}
        message={confirmDialog?.message || ''}
        confirmLabel={confirmDialog?.confirmLabel || 'Confirm'}
        loadingLabel={confirmDialog?.loadingLabel || 'Processing...'}
        danger={confirmDialog?.danger}
        onConfirm={() => confirmDialog?.onConfirm() ?? Promise.resolve()}
        onCancel={() => setConfirmDialog(null)}
      />
    </PortalShell>
  );
}
