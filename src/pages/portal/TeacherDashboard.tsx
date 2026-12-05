import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  Megaphone,
  Printer,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  UserCheck,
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
import {
  ATTENDANCE_GRACE_PERIOD_MINUTES,
  evaluateAttendanceLateness,
  formatClassLabel,
  getMaxAcceptableGpsAccuracyMeters,
} from '../../lib/academic-helpers';
import {
  downloadAuthenticatedFile,
  readFileAsAttachment,
  UploadedAttachmentPayload,
} from '../../lib/fileDownload';
import {
  formatHHMMTo12h,
  formatUtcToLagosDateTime,
  getLagosDateString,
  getLagosWeekdayName,
} from '../../lib/time-utils';
import { normalizeDayMatchKey } from '../../lib/timetable-types';
import { TeacherTimetableReadOnly } from '../../components/TimetableGridReadOnly';
import { downloadTeacherTimetablePdf } from '../../lib/timetablePdf';
import { PortalNavItem, PortalShell } from './PortalShell';

const NAV_ITEMS: PortalNavItem[] = [
  { id: 'overview', label: 'Dashboard Overview', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'classes', label: 'Assigned Classes & Students', icon: <Users className="w-4 h-4" /> },
  { id: 'attendance', label: 'Mark Attendance', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'assignments', label: 'Assignments & Grading', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'scores', label: 'Assessment Scores', icon: <Award className="w-4 h-4" /> },
  { id: 'timetable', label: 'Teaching Timetable', icon: <Calendar className="w-4 h-4" /> },
  { id: 'notices', label: 'Notices & Documents', icon: <Megaphone className="w-4 h-4" /> },
];

function computePreviewGrade(
  total: number,
  scales: Array<{ grade: string; minScore: number; maxScore: number; remark: string }>
) {
  const match = scales.find((s) => total >= s.minScore && total <= s.maxScore);
  return match || { grade: '—', remark: '' };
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

type GpsPermissionState = 'checking' | 'granted' | 'prompt' | 'denied' | 'unsupported';
type GpsVerificationStage =
  | 'idle'
  | 'requesting_gps'
  | 'retrying_gps'
  | 'verifying_server'
  | 'success'
  | 'error';

type GpsErrorType =
  | 'https_required'
  | 'unsupported'
  | 'permission_denied'
  | 'position_unavailable'
  | 'timeout'
  | 'inaccurate_gps'
  | 'network_error'
  | 'server_rejected';

interface GpsVerificationFeedback {
  stage: GpsVerificationStage;
  actionType?: 'check_in' | 'check_out' | 'preview';
  statusText: string;
  errorType?: GpsErrorType;
  detail?: string;
  accuracyMeters?: number;
  maxAccuracyMeters?: number;
  distanceMeters?: number;
  permittedRadiusMeters?: number;
  recordedTime?: string;
  isLate?: boolean;
  lateMinutes?: number;
  graceCutoffTime?: string;
  attemptCount?: number;
  crossedMidnight?: boolean;
  durationLabel?: string | null;
}

interface GpsDiagnosticsSnapshot {
  deviceGpsStatus: 'untested' | 'checking' | 'working' | 'failed';
  lastAccuracyMeters: number | null;
  lastDistanceMeters: number | null;
  withinCampus: boolean | null;
  lastReason: string | null;
  lastCheckedAtIso: string | null;
}

class GpsClientError extends Error {
  errorType: GpsErrorType;
  accuracyMeters?: number;
  maxAccuracyMeters?: number;

  constructor(
    errorType: GpsErrorType,
    message: string,
    extra?: { accuracyMeters?: number; maxAccuracyMeters?: number }
  ) {
    super(message);
    this.errorType = errorType;
    this.accuracyMeters = extra?.accuracyMeters;
    this.maxAccuracyMeters = extra?.maxAccuracyMeters;
  }
}

function isSecureOriginForGeolocation(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return window.location.protocol === 'https:' || isLocal;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    err.name === 'TypeError' ||
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('temporarily unavailable')
  );
}

function readSinglePosition(timeoutMs: number): Promise<{
  latitude: number;
  longitude: number;
  accuracyMeters: number;
}> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const latitude = pos.coords.latitude;
        const longitude = pos.coords.longitude;
        const rawAcc = pos.coords.accuracy;
        const accuracyMeters = Number.isFinite(rawAcc) ? Math.round(rawAcc) : Number.NaN;

        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          reject(
            new GpsClientError(
              'position_unavailable',
              'Unable to get your location. Check your GPS and try again.'
            )
          );
          return;
        }

        resolve({
          latitude,
          longitude,
          accuracyMeters,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(
            new GpsClientError(
              'permission_denied',
              'Location permission denied. Enable it in your browser settings.'
            )
          );
        } else if (err.code === err.TIMEOUT) {
          reject(
            new GpsClientError(
              'timeout',
              'Unable to get your location. Check your GPS and try again.'
            )
          );
        } else {
          reject(
            new GpsClientError(
              'position_unavailable',
              'Unable to get your location. Check your GPS and try again.'
            )
          );
        }
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
    );
  });
}

async function acquireReliableGpsLocation(
  maxAcceptableAccuracyMeters: number,
  onProgress: (info: { stage: 'requesting_gps' | 'retrying_gps'; statusText: string; attempt: number }) => void
): Promise<{
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  attemptsUsed: number;
}> {
  if (!isSecureOriginForGeolocation()) {
    throw new GpsClientError(
      'https_required',
      'HTTPS is required in production for GPS attendance verification. Please open this portal over https://.'
    );
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new GpsClientError(
      'unsupported',
      'Browser GPS location services are not supported on this device or browser.'
    );
  }

  const maxAttempts = 3;
  let lastError: GpsClientError | null = null;
  let bestLowAccuracyReading: {
    latitude: number;
    longitude: number;
    accuracyMeters: number;
  } | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    onProgress({
      stage: attempt === 1 ? 'requesting_gps' : 'retrying_gps',
      statusText:
        attempt === 1
          ? 'Getting your location...'
          : lastError?.errorType === 'inaccurate_gps'
            ? 'Location accuracy is too low. Trying again...'
            : 'Unable to get your location. Trying again...',
      attempt,
    });

    try {
      const reading = await readSinglePosition(attempt === 1 ? 11000 : 14000);
      if (!Number.isFinite(reading.accuracyMeters) || reading.accuracyMeters > maxAcceptableAccuracyMeters) {
        const measured = Number.isFinite(reading.accuracyMeters) ? reading.accuracyMeters : 9999;
        if (!bestLowAccuracyReading || measured < bestLowAccuracyReading.accuracyMeters) {
          bestLowAccuracyReading = { ...reading, accuracyMeters: measured };
        }
        lastError = new GpsClientError(
          'inaccurate_gps',
          `GPS accuracy (±${measured}m) is outside the required ±${maxAcceptableAccuracyMeters}m threshold. Move near a window or outdoors and retry.`,
          { accuracyMeters: measured, maxAccuracyMeters: maxAcceptableAccuracyMeters }
        );
        if (attempt < maxAttempts) {
          onProgress({
            stage: 'retrying_gps',
            statusText: 'Location accuracy is too low. Trying again...',
            attempt,
          });
          await waitMs(1300);
          continue;
        }
        throw lastError;
      }

      return {
        ...reading,
        attemptsUsed: attempt,
      };
    } catch (err) {
      const gpsErr =
        err instanceof GpsClientError
          ? err
          : new GpsClientError(
              'position_unavailable',
              'Unable to get your location. Check your GPS and try again.'
            );
      lastError = gpsErr;

      if (gpsErr.errorType === 'permission_denied') {
        throw gpsErr;
      }
      if (attempt < maxAttempts) {
        await waitMs(attempt * 1000);
        continue;
      }
      if (bestLowAccuracyReading && gpsErr.errorType !== 'inaccurate_gps') {
        throw new GpsClientError(
          'inaccurate_gps',
          `GPS accuracy (±${bestLowAccuracyReading.accuracyMeters}m) is too low for campus verification (max ±${maxAcceptableAccuracyMeters}m).`,
          {
            accuracyMeters: bestLowAccuracyReading.accuracyMeters,
            maxAccuracyMeters: maxAcceptableAccuracyMeters,
          }
        );
      }
      throw gpsErr;
    }
  }

  throw (
    lastError ||
    new GpsClientError(
      'position_unavailable',
      'Unable to get your location. Check your GPS and try again.'
    )
  );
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

export function TeacherDashboard() {
  const { apiFetch, token } = useAuth();
  const { isBusy, runWithLock } = useAsyncLock();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [statusNotice, setStatusNotice] = useState('');
  const [errorNotice, setErrorNotice] = useState('');
  const [data, setData] = useState<any>(null);

  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [classStudents, setClassStudents] = useState<any[]>([]);
  const [attendanceDate, setAttendanceDate] = useState(() => getLagosDateString());
  const [attendanceMap, setAttendanceMap] = useState<
    Record<number, { status: 'present' | 'absent' | 'late'; remarks: string }>
  >({});

  const [editingAssignmentId, setEditingAssignmentId] = useState<number | null>(null);
  const [assignmentForm, setAssignmentForm] = useState({
    assignmentKey: '',
    title: '',
    instructions: '',
    dueDate: getLagosDateString(),
    maxScore: '20',
  });
  const [assignmentFile, setAssignmentFile] = useState<UploadedAttachmentPayload | null>(null);
  const [removeAttachmentOnEdit, setRemoveAttachmentOnEdit] = useState(false);
  const [confirmDeleteAssignment, setConfirmDeleteAssignment] = useState<any | null>(null);

  const [activeAssignmentId, setActiveAssignmentId] = useState<number | null>(null);
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [gradeInputs, setGradeInputs] = useState<
    Record<number, { score: string; feedback: string; gradeReleased: boolean }>
  >({});

  const [scorePairKey, setScorePairKey] = useState('');
  const [scoreTermId, setScoreTermId] = useState('');
  const [scoreStudents, setScoreStudents] = useState<any[]>([]);
  const [scoreInputs, setScoreInputs] = useState<
    Record<
      number,
      {
        components: Record<string, string>;
        teacherRemark: string;
        status: 'published' | 'draft';
      }
    >
  >({});
  const [resultAuditLogs, setResultAuditLogs] = useState<any[]>([]);
  const [confirmPublishAll, setConfirmPublishAll] = useState(false);

  const [classNoticeForm, setClassNoticeForm] = useState({
    targetClassIds: [] as number[],
    title: '',
    summary: '',
    body: '',
  });

  const [gpsPermission, setGpsPermission] = useState<GpsPermissionState>(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return 'unsupported';
    return 'checking';
  });
  const [gpsFeedback, setGpsFeedback] = useState<GpsVerificationFeedback>({
    stage: 'idle',
    statusText: '',
  });
  const [gpsDiag, setGpsDiag] = useState<GpsDiagnosticsSnapshot>({
    deviceGpsStatus: 'untested',
    lastAccuracyMeters: null,
    lastDistanceMeters: null,
    withinCampus: null,
    lastReason: null,
    lastCheckedAtIso: null,
  });
  const isHttpsSecure = isSecureOriginForGeolocation();

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsPermission('unsupported');
      return;
    }

    let cancelled = false;
    let statusObj: PermissionStatus | null = null;
    const handlePermChange = () => {
      if (!cancelled && statusObj) {
        setGpsPermission(statusObj.state as GpsPermissionState);
      }
    };

    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((res) => {
          if (cancelled) return;
          statusObj = res;
          setGpsPermission(res.state as GpsPermissionState);
          res.addEventListener('change', handlePermChange);
        })
        .catch(() => {
          if (!cancelled) setGpsPermission('prompt');
        });
    } else {
      setGpsPermission('prompt');
    }

    return () => {
      cancelled = true;
      if (statusObj) {
        statusObj.removeEventListener('change', handlePermChange);
      }
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await apiFetch<any>('/api/teacher/dashboard');
      setData(payload);

      if (payload.assignments?.length > 0) {
        const first = payload.assignments[0];
        setSelectedClassId((prev) => prev || String(first.classId));
        setAssignmentForm((prev) => ({
          ...prev,
          assignmentKey: prev.assignmentKey || `${first.classId}:${first.subjectId}`,
        }));
        setScorePairKey((prev) => prev || `${first.classId}:${first.subjectId}`);
        setClassNoticeForm((prev) => ({
          ...prev,
          targetClassIds:
            prev.targetClassIds.length > 0 ? prev.targetClassIds : [first.classId],
        }));
      }

      const activeTerm = payload.terms?.find((t: any) => t.isCurrent) || payload.terms?.[0];
      if (activeTerm) {
        setScoreTermId((prev) => prev || String(activeTerm.id));
      }
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Unable to load teacher portal.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (!selectedClassId) return;
    let cancelled = false;
    (async () => {
      try {
        const [rosterRes, attRes] = await Promise.all([
          apiFetch<{ students: any[] }>(`/api/teacher/classes/${selectedClassId}/students`),
          apiFetch<{ records: any[] }>(
            `/api/teacher/classes/${selectedClassId}/attendance?date=${attendanceDate}`
          ),
        ]);
        if (cancelled) return;
        setClassStudents(rosterRes.students);
        const existingMap = new Map(attRes.records.map((r) => [r.studentId, r]));
        const nextMap: Record<number, { status: 'present' | 'absent' | 'late'; remarks: string }> = {};
        for (const st of rosterRes.students) {
          const rec = existingMap.get(st.id);
          nextMap[st.id] = {
            status: (rec?.status as 'present' | 'absent' | 'late') || 'present',
            remarks: rec?.remarks || '',
          };
        }
        setAttendanceMap(nextMap);
      } catch (err) {
        if (!cancelled) {
          setErrorNotice(err instanceof Error ? err.message : 'Unable to load class roster.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedClassId, attendanceDate, apiFetch]);

  const loadScoreSheet = useCallback(async () => {
    if (!scorePairKey || !scoreTermId || !data) return;
    const [cid, sid] = scorePairKey.split(':');
    if (!cid || !sid) return;
    try {
      const [rosterRes, resList, auditRes] = await Promise.all([
        apiFetch<{ students: any[] }>(`/api/teacher/classes/${cid}/students`),
        apiFetch<{ results: any[] }>(
          `/api/teacher/results?classId=${cid}&subjectId=${sid}&termId=${scoreTermId}`
        ),
        apiFetch<{ logs: any[] }>(
          `/api/teacher/results/audit?classId=${cid}&subjectId=${sid}&termId=${scoreTermId}`
        ).catch(() => ({ logs: [] })),
      ]);
      setScoreStudents(rosterRes.students);
      setResultAuditLogs(auditRes.logs || []);
      const resMap = new Map(resList.results.map((r) => [r.studentId, r]));
      const activeComps: Array<{ name: string; maxScore: number }> =
        data.assessmentComponents || [];

      const nextScores: Record<
        number,
        {
          components: Record<string, string>;
          teacherRemark: string;
          status: 'published' | 'draft';
        }
      > = {};

      for (const st of rosterRes.students) {
        const existing = resMap.get(st.id);
        const parsed = parseComponentScores(existing?.componentScoresJson);
        const compValues: Record<string, string> = {};
        for (const comp of activeComps) {
          if (parsed[comp.name] !== undefined) {
            compValues[comp.name] = String(parsed[comp.name]);
          } else if (existing) {
            compValues[comp.name] = comp.name.toLowerCase().includes('exam')
              ? String(existing.examScore ?? 0)
              : '0';
          } else {
            compValues[comp.name] = '0';
          }
        }

        nextScores[st.id] = {
          components: compValues,
          teacherRemark: existing?.teacherRemark || '',
          status: normalizeResultStatus(existing?.status, existing?.isApproved),
        };
      }
      setScoreInputs(nextScores);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Unable to load assessment scores.');
    }
  }, [scorePairKey, scoreTermId, data, apiFetch]);

  useEffect(() => {
    void loadScoreSheet();
  }, [loadScoreSheet]);

  const uniqueAssignedClasses = Array.from(
    new Map<number, { classId: number; className: string; arm: string }>(
      (data?.assignments || []).map((a: any) => [
        a.classId,
        { classId: a.classId, className: a.className, arm: a.arm },
      ])
    ).values()
  );

  const uniqueAssignedSubjects = Array.from(
    new Set<string>(
      (data?.assignments || [])
        .map((a: any) => String(a.subjectName || '').trim())
        .filter(Boolean)
    )
  );
  const classTeacherRoles = uniqueAssignedClasses.filter((c) =>
    (data?.assignments || []).some((a: any) => a.classId === c.classId && a.isClassTeacher)
  );

  const today = data?.todayLagosDate || getLagosDateString();
  const todayWeekday = getLagosWeekdayName();
  const todaysTimetable = (data?.timetable || [])
    .filter(
      (slot: any) => normalizeDayMatchKey(slot.dayOfWeek) === normalizeDayMatchKey(todayWeekday)
    )
    .sort((a: any, b: any) => String(a.startTime).localeCompare(String(b.startTime)));

  const pendingAssignmentsToGrade =
    data?.assignmentGradingSummary?.pendingAssignments ||
    (data?.createdAssignments || []).filter((asg: any) => Number(asg.pendingGradingCount || 0) > 0);
  const totalPendingToGrade =
    data?.assignmentGradingSummary?.totalPendingToGrade ??
    pendingAssignmentsToGrade.reduce(
      (sum: number, asg: any) => sum + Number(asg.pendingGradingCount || 0),
      0
    );

  const upcomingAssignmentDeadlines = (data?.createdAssignments || [])
    .filter((asg: any) => String(asg.dueDate || '') >= today)
    .sort((a: any, b: any) => String(a.dueDate).localeCompare(String(b.dueDate)))
    .slice(0, 4);

  const teacherInitials = data?.profile
    ? `${data.profile.firstName?.[0] || ''}${data.profile.lastName?.[0] || ''}`.toUpperCase() || 'TR'
    : 'TR';

  const todayCheck = data?.attendanceHistory?.find((a: any) => a.date === today);
  const openShiftCheck = data?.openAttendanceRecord || null;
  const activeShiftCheck =
    openShiftCheck && (!todayCheck || openShiftCheck.id !== todayCheck.id)
      ? openShiftCheck
      : todayCheck || null;
  const activeComponents: Array<{ name: string; maxScore: number }> =
    data?.assessmentComponents || [];
  const gradingScales: Array<{ grade: string; minScore: number; maxScore: number; remark: string }> =
    data?.gradingScales || [];
  const currentTermObj = (data?.terms || []).find((t: any) => t.isCurrent);
  const selectedScoreTermObj = (data?.terms || []).find(
    (t: any) => String(t.id) === scoreTermId
  );

  function showSuccess(msg: string) {
    setErrorNotice('');
    setStatusNotice(msg);
  }

  function showError(err: unknown) {
    setStatusNotice('');
    setErrorNotice(err instanceof Error ? err.message : 'Operation failed.');
  }

  const permittedRadiusMeters = data?.geofence?.radiusMeters ?? 250;
  const maxAcceptableAccuracy =
    data?.geofence?.maxAcceptableAccuracyMeters ??
    getMaxAcceptableGpsAccuracyMeters(permittedRadiusMeters);
  const resumptionTimeStr = data?.geofence?.resumptionTime ?? '07:45';
  const closingTimeStr = data?.geofence?.closingTime ?? '15:30';
  const graceCutoffStr =
    data?.geofence?.graceCutoffTime ??
    evaluateAttendanceLateness(
      resumptionTimeStr,
      resumptionTimeStr,
      ATTENDANCE_GRACE_PERIOD_MINUTES
    ).graceCutoffHHMM;

  async function logClientGpsFailure(
    attemptType: 'check_in' | 'check_out',
    errType: GpsErrorType,
    reason: string,
    accuracyMeters?: number
  ) {
    try {
      await apiFetch('/api/teacher/attendance/attempt-log', {
        method: 'POST',
        body: JSON.stringify({
          attemptType,
          errorCode: errType,
          reason,
          accuracyMeters,
        }),
      });
    } catch {
      // Ignore audit-log failures cleanly so primary user feedback remains clear
    }
  }

  async function apiFetchWithTransientRetry<T>(
    url: string,
    options: RequestInit,
    retries = 2
  ): Promise<T> {
    let lastErr: unknown;
    for (let i = 0; i <= retries; i++) {
      try {
        return await apiFetch<T>(url, options);
      } catch (err) {
        lastErr = err;
        if (!isTransientNetworkError(err) || i === retries) {
          throw err;
        }
        await waitMs(1000 * (i + 1));
      }
    }
    throw lastErr;
  }

  async function runGpsAttendance(actionType: 'check_in' | 'check_out') {
    await runWithLock('gps-check', async () => {
      setErrorNotice('');
      setStatusNotice('');
      setGpsDiag((prev) => ({ ...prev, deviceGpsStatus: 'checking' }));
      setGpsFeedback({
        stage: 'requesting_gps',
        actionType,
        statusText: 'Getting your location...',
      });

      try {
        const coords = await acquireReliableGpsLocation(maxAcceptableAccuracy, (progress) => {
          setGpsFeedback({
            stage: progress.stage,
            actionType,
            statusText: progress.statusText,
            attemptCount: progress.attempt,
          });
        });

        setGpsPermission('granted');
        setGpsDiag((prev) => ({
          ...prev,
          deviceGpsStatus: 'working',
          lastAccuracyMeters: coords.accuracyMeters,
          lastCheckedAtIso: new Date().toISOString(),
        }));

        setGpsFeedback({
          stage: 'verifying_server',
          actionType,
          statusText: 'Verifying your location...',
          accuracyMeters: coords.accuracyMeters,
          maxAccuracyMeters: maxAcceptableAccuracy,
          attemptCount: coords.attemptsUsed,
        });

        const endpoint =
          actionType === 'check_in'
            ? '/api/teacher/attendance/check-in'
            : '/api/teacher/attendance/check-out';
        const rec = await apiFetchWithTransientRetry<any>(endpoint, {
          method: 'POST',
          body: JSON.stringify(
            actionType === 'check_in'
              ? { ...coords, notes: 'Campus GPS check-in' }
              : coords
          ),
        });

        const dist =
          actionType === 'check_in' ? rec.checkInDistanceMeters : rec.checkOutDistanceMeters;
        const recordedTime = actionType === 'check_in' ? rec.checkInTime : rec.checkOutTime;
        const formattedTime = formatHHMMTo12h(recordedTime);
        const formattedResumption = formatHHMMTo12h(resumptionTimeStr);
        const formattedCutoff = formatHHMMTo12h(rec.graceCutoffTime || graceCutoffStr);
        const graceInfo =
          actionType === 'check_in'
            ? rec.isLate
              ? `Checked in at ${formattedTime} WAT · Marked Late (${rec.lateMinutes}m after ${formattedResumption}; past ${formattedCutoff} grace cutoff)`
              : `Checked in at ${formattedTime} WAT · On Time (within 15-min grace period ending ${formattedCutoff})`
            : `Checked out at ${formattedTime} WAT${rec.crossedMidnight ? ' (+1 day)' : ''}${rec.durationLabel ? ` · Shift duration: ${rec.durationLabel}` : ''}`;

        setGpsDiag({
          deviceGpsStatus: 'working',
          lastAccuracyMeters: coords.accuracyMeters,
          lastDistanceMeters: dist ?? null,
          withinCampus: true,
          lastReason: null,
          lastCheckedAtIso: new Date().toISOString(),
        });

        setGpsFeedback({
          stage: 'success',
          actionType,
          statusText: 'Location verified.',
          detail: graceInfo,
          accuracyMeters: coords.accuracyMeters,
          distanceMeters: dist,
          permittedRadiusMeters,
          recordedTime,
          isLate: Boolean(rec.isLate),
          lateMinutes: rec.lateMinutes ?? 0,
          graceCutoffTime: rec.graceCutoffTime || graceCutoffStr,
          crossedMidnight: Boolean(rec.crossedMidnight),
          durationLabel: rec.durationLabel || null,
        });

        showSuccess(
          actionType === 'check_in'
            ? `Location verified. GPS Check-In recorded at ${formattedTime} WAT (${dist}m from campus — ${
                rec.isLate ? `Late by ${rec.lateMinutes}m` : 'On Time'
              }).`
            : `Location verified. GPS Check-Out recorded at ${formattedTime} WAT (${dist}m from campus).`
        );
        await loadDashboard();
      } catch (err) {
        const nowIso = new Date().toISOString();
        if (err instanceof GpsClientError) {
          if (err.errorType === 'permission_denied') {
            setGpsPermission('denied');
          }
          const exactHeadline =
            err.errorType === 'permission_denied'
              ? 'Location permission denied. Enable it in your browser settings.'
              : err.errorType === 'https_required'
                ? 'HTTPS required for GPS attendance verification.'
                : 'Unable to get your location. Check your GPS and try again.';

          setGpsDiag((prev) => ({
            ...prev,
            deviceGpsStatus: err.errorType === 'inaccurate_gps' ? 'working' : 'failed',
            lastAccuracyMeters: err.accuracyMeters ?? prev.lastAccuracyMeters,
            lastReason: err.message,
            lastCheckedAtIso: nowIso,
          }));

          setGpsFeedback({
            stage: 'error',
            actionType,
            errorType: err.errorType,
            statusText: exactHeadline,
            detail: err.message,
            accuracyMeters: err.accuracyMeters,
            maxAccuracyMeters: err.maxAccuracyMeters,
          });
          await logClientGpsFailure(actionType, err.errorType, err.message, err.accuracyMeters);
          showError(new Error(exactHeadline));
        } else {
          const isNet = isTransientNetworkError(err);
          const msg = isNet
            ? 'Network connection interrupted while verifying your location on the server. Please check your connection and try again.'
            : err instanceof Error
              ? err.message
              : 'Campus GPS verification failed.';
          const distMatch = /(\d+)m\s+from campus/i.exec(msg);
          setGpsDiag((prev) => ({
            ...prev,
            deviceGpsStatus: isNet ? prev.deviceGpsStatus : 'working',
            lastDistanceMeters: distMatch ? Number(distMatch[1]) : prev.lastDistanceMeters,
            withinCampus: distMatch ? false : prev.withinCampus,
            lastReason: msg,
            lastCheckedAtIso: nowIso,
          }));
          setGpsFeedback({
            stage: 'error',
            actionType,
            errorType: isNet ? 'network_error' : 'server_rejected',
            statusText: isNet
              ? 'Unable to reach server to verify location.'
              : 'Campus GPS verification failed.',
            detail: msg,
          });
          if (isNet) {
            await logClientGpsFailure(actionType, 'network_error', msg);
          }
          showError(new Error(msg));
        }
        await loadDashboard();
      }
    });
  }

  async function runGpsPreviewDiagnostic() {
    await runWithLock('gps-check', async () => {
      setErrorNotice('');
      setStatusNotice('');
      setGpsDiag((prev) => ({ ...prev, deviceGpsStatus: 'checking' }));
      setGpsFeedback({
        stage: 'requesting_gps',
        actionType: 'preview',
        statusText: 'Getting your location...',
      });

      try {
        const coords = await acquireReliableGpsLocation(maxAcceptableAccuracy, (progress) => {
          setGpsFeedback({
            stage: progress.stage,
            actionType: 'preview',
            statusText: progress.statusText,
            attemptCount: progress.attempt,
          });
        });

        setGpsPermission('granted');
        setGpsFeedback({
          stage: 'verifying_server',
          actionType: 'preview',
          statusText: 'Verifying your location...',
          accuracyMeters: coords.accuracyMeters,
          maxAccuracyMeters: maxAcceptableAccuracy,
        });

        const preview = await apiFetchWithTransientRetry<any>('/api/teacher/attendance/verify-preview', {
          method: 'POST',
          body: JSON.stringify(coords),
        });

        setGpsDiag({
          deviceGpsStatus: 'working',
          lastAccuracyMeters: preview.accuracyMeters ?? coords.accuracyMeters,
          lastDistanceMeters: preview.distanceMeters ?? null,
          withinCampus: Boolean(preview.withinCampus),
          lastReason: preview.withinCampus ? null : preview.reason,
          lastCheckedAtIso: preview.serverNowIso || new Date().toISOString(),
        });

        setGpsFeedback({
          stage: preview.withinCampus ? 'success' : 'error',
          actionType: 'preview',
          statusText: preview.withinCampus
            ? 'Location verified.'
            : 'GPS signal locked, outside campus boundary.',
          detail: preview.reason,
          accuracyMeters: preview.accuracyMeters ?? coords.accuracyMeters,
          maxAccuracyMeters: preview.maxAcceptableAccuracyMeters ?? maxAcceptableAccuracy,
          distanceMeters: preview.distanceMeters,
          permittedRadiusMeters: preview.permittedRadiusMeters ?? permittedRadiusMeters,
        });
      } catch (err) {
        const nowIso = new Date().toISOString();
        if (err instanceof GpsClientError) {
          if (err.errorType === 'permission_denied') {
            setGpsPermission('denied');
          }
          const headline =
            err.errorType === 'permission_denied'
              ? 'Location permission denied. Enable it in your browser settings.'
              : 'Unable to get your location. Check your GPS and try again.';
          setGpsDiag((prev) => ({
            ...prev,
            deviceGpsStatus: err.errorType === 'inaccurate_gps' ? 'working' : 'failed',
            lastAccuracyMeters: err.accuracyMeters ?? prev.lastAccuracyMeters,
            lastReason: err.message,
            lastCheckedAtIso: nowIso,
          }));
          setGpsFeedback({
            stage: 'error',
            actionType: 'preview',
            errorType: err.errorType,
            statusText: headline,
            detail: err.message,
            accuracyMeters: err.accuracyMeters,
            maxAccuracyMeters: err.maxAccuracyMeters,
          });
        } else {
          const msg = err instanceof Error ? err.message : 'Unable to test GPS signal.';
          setGpsDiag((prev) => ({
            ...prev,
            lastReason: msg,
            lastCheckedAtIso: nowIso,
          }));
          setGpsFeedback({
            stage: 'error',
            actionType: 'preview',
            errorType: isTransientNetworkError(err) ? 'network_error' : 'server_rejected',
            statusText: 'GPS diagnostic check failed.',
            detail: msg,
          });
        }
      }
    });
  }

  async function handleGpsCheckIn() {
    await runGpsAttendance('check_in');
  }

  async function handleGpsCheckOut() {
    await runGpsAttendance('check_out');
  }

  const draftCountInSheet = scoreStudents.filter(
    (st) => (scoreInputs[st.id]?.status || 'draft') !== 'published'
  ).length;

  return (
    <PortalShell
      portalTitle="Teacher Workspace"
      navItems={NAV_ITEMS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
    >
      <div className="space-y-6">
        {statusNotice && (
          <StatusBanner
            type="success"
            message={statusNotice}
            onDismiss={() => setStatusNotice('')}
          />
        )}
        {errorNotice && (
          <StatusBanner
            type="error"
            message={errorNotice}
            onDismiss={() => setErrorNotice('')}
          />
        )}

        {loading && !data ? (
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-8 text-sm text-[#475569]">
            Loading Teacher Workspace...
          </div>
        ) : (
          data && (
            <>
              {/* OVERVIEW & GPS CHECK-IN */}
              {activeTab === 'overview' && (
                <div className="space-y-6">
                  {/* Profile & Assignment Identity Header */}
                  <section className="bg-white border border-[#E4DFD5] rounded-lg p-6">
                    <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
                      <div className="flex flex-col sm:flex-row sm:items-center gap-5">
                        {data.profile.profilePictureUrl ? (
                          <img
                            src={data.profile.profilePictureUrl}
                            alt={`${data.profile.firstName} ${data.profile.lastName}`}
                            referrerPolicy="no-referrer"
                            className="w-20 h-20 rounded-full object-cover border-2 border-[#B58D3D] shrink-0"
                          />
                        ) : (
                          <div className="w-20 h-20 rounded-full bg-[#0F213E] text-[#F9F6F0] border-2 border-[#B58D3D] flex items-center justify-center font-serif text-2xl font-semibold shrink-0">
                            {teacherInitials}
                          </div>
                        )}

                        <div className="space-y-1.5 min-w-0">
                          <p className="font-mono text-xs uppercase tracking-widest text-[#8A651D]">
                            Staff Profile · Principal Managed
                          </p>
                          <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#0F213E]">
                            {data.profile.firstName} {data.profile.lastName}
                          </h1>
                          <p className="text-sm text-[#475569] flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="font-mono font-semibold text-[#0F213E]">
                              {data.profile.teacherCode}
                            </span>
                            <span>·</span>
                            <span className="capitalize font-medium text-[#065F46]">
                              {data.profile.accountStatus || data.profile.employmentStatus || 'Active'}
                            </span>
                            {data.currentAcademicPeriod && (
                              <>
                                <span>·</span>
                                <span>
                                  {data.currentAcademicPeriod.sessionName} · {data.currentAcademicPeriod.termName}
                                </span>
                              </>
                            )}
                            {classTeacherRoles.length > 0 && (
                              <>
                                <span>·</span>
                                <span className="text-[#8A651D] font-medium">
                                  Class Teacher ({classTeacherRoles.map((c) => formatClassLabel(c.className, c.arm)).join(', ')})
                                </span>
                              </>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0">
                        <Link
                          to="/change-password"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F213E] bg-[#FAF7F0] border border-[#CBD5E1] hover:border-[#8A651D] rounded-md transition-colors"
                        >
                          <KeyRound className="w-3.5 h-3.5 text-[#8A651D]" />
                          <span>Change Password</span>
                        </Link>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-5 pt-5 border-t border-[#EFEAE0] text-sm">
                      <div>
                        <p className="text-xs text-[#64748B]">Assigned Classes</p>
                        <p className="font-medium text-[#0F213E] mt-0.5">
                          {uniqueAssignedClasses.length > 0
                            ? uniqueAssignedClasses.map((c) => formatClassLabel(c.className, c.arm)).join(', ')
                            : 'Not yet assigned'}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#64748B]">Assigned Subjects</p>
                        <p className="font-medium text-[#0F213E] mt-0.5">
                          {uniqueAssignedSubjects.length > 0
                            ? uniqueAssignedSubjects.join(', ')
                            : 'Not yet assigned'}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#64748B]">Qualification &amp; Gender</p>
                        <p className="font-medium text-[#0F213E] mt-0.5">
                          {data.profile.qualification || '—'} · {data.profile.gender || '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#64748B]">Staff Contact</p>
                        <p className="font-medium text-[#0F213E] truncate mt-0.5">
                          {data.profile.phone || '—'}
                          {data.profile.email ? ` · ${data.profile.email}` : ''}
                        </p>
                      </div>
                    </div>
                  </section>

                  {/* 4-Card KPI Summary Strip */}
                  <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 flex flex-col justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-[#64748B] uppercase tracking-wide">
                          Today&apos;s Check-In Status
                        </p>
                        <p className="font-serif text-xl font-semibold text-[#0F213E] mt-1">
                          {!activeShiftCheck
                            ? 'Not Checked In'
                            : activeShiftCheck.checkOutTime
                              ? 'Checked Out'
                              : activeShiftCheck.isLate
                                ? 'Checked In · Late'
                                : 'Checked In · On Time'}
                        </p>
                        <p className="text-xs text-[#475569] mt-1 tabular-nums">
                          {activeShiftCheck ? (
                            <>
                              In: {formatHHMMTo12h(activeShiftCheck.checkInTime)}
                              {activeShiftCheck.checkOutTime
                                ? ` · Out: ${formatHHMMTo12h(activeShiftCheck.checkOutTime)}`
                                : ' · Shift open'}
                            </>
                          ) : (
                            `Resumption ${formatHHMMTo12h(resumptionTimeStr)} · ${ATTENDANCE_GRACE_PERIOD_MINUTES}m grace`
                          )}
                        </p>
                      </div>
                      <a
                        href="#teacher-gps-card"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A651D] hover:underline"
                      >
                        <span>{activeShiftCheck?.checkOutTime ? 'View GPS Log' : 'GPS Attendance Actions'}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </a>
                    </div>

                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 flex flex-col justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-[#64748B] uppercase tracking-wide">
                          Today&apos;s Teaching Load
                        </p>
                        <p className="font-serif text-xl font-semibold text-[#0F213E] mt-1 tabular-nums">
                          {todaysTimetable.length} {todaysTimetable.length === 1 ? 'Period' : 'Periods'}
                        </p>
                        <p className="text-xs text-[#475569] mt-1 tabular-nums">
                          {todaysTimetable.length > 0
                            ? `${todayWeekday}: ${formatHHMMTo12h(todaysTimetable[0].startTime)} – ${formatHHMMTo12h(todaysTimetable[todaysTimetable.length - 1].endTime)}`
                            : `No scheduled classes on ${todayWeekday}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('timetable')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A651D] hover:underline cursor-pointer text-left"
                      >
                        <span>Teaching Timetable</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 flex flex-col justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-[#64748B] uppercase tracking-wide">
                          Assigned Classes
                        </p>
                        <p className="font-serif text-xl font-semibold text-[#0F213E] mt-1 tabular-nums">
                          {uniqueAssignedClasses.length}{' '}
                          {uniqueAssignedClasses.length === 1 ? 'Class' : 'Classes'}
                        </p>
                        <p className="text-xs text-[#475569] mt-1 tabular-nums">
                          {data.assignments.length} subject-class{' '}
                          {data.assignments.length === 1 ? 'allocation' : 'allocations'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('classes')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A651D] hover:underline cursor-pointer text-left"
                      >
                        <span>Class Rosters</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 flex flex-col justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-[#64748B] uppercase tracking-wide">
                          Pending Assignments to Grade
                        </p>
                        <p className="font-serif text-xl font-semibold text-[#0F213E] mt-1 tabular-nums">
                          {totalPendingToGrade}{' '}
                          {totalPendingToGrade === 1 ? 'Submission' : 'Submissions'}
                        </p>
                        <p className="text-xs text-[#475569] mt-1 tabular-nums">
                          Across {pendingAssignmentsToGrade.length}{' '}
                          {pendingAssignmentsToGrade.length === 1 ? 'assignment' : 'assignments'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('assignments')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A651D] hover:underline cursor-pointer text-left"
                      >
                        <span>Assignments &amp; Grading</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </section>

                  {/* Main 2-Column Overview Workspace */}
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                    {/* Left Column: Today's Teaching Timetable & GPS Check-In */}
                    <div className="xl:col-span-7 space-y-6">
                      {/* Today's Teaching Timetable */}
                      <section className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                              Today&apos;s Teaching Timetable ({todayWeekday})
                            </h2>
                            <p className="text-xs text-[#64748B] tabular-nums">
                              {today} · West Africa Time (WAT)
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setActiveTab('timetable')}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A651D] hover:underline cursor-pointer"
                          >
                            <span>Full Weekly Timetable</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {todaysTimetable.length === 0 ? (
                          <div className="p-4 border border-[#E4DFD5] rounded-md bg-[#FAF7F0] text-sm text-[#475569]">
                            No published lessons scheduled for you on {todayWeekday}. Check the full weekly timetable for other days.
                          </div>
                        ) : (
                          <div className="divide-y divide-[#EFEAE0] border border-[#E4DFD5] rounded-md">
                            {todaysTimetable.map((slot: any) => (
                              <div
                                key={slot.id}
                                className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-[#0F213E]">
                                    {slot.subjectName} · {formatClassLabel(slot.className, slot.arm)}
                                  </p>
                                  <p className="text-xs text-[#64748B] mt-0.5">
                                    {slot.periodLabel}
                                    {slot.room ? ` · Room ${slot.room}` : ''}
                                  </p>
                                </div>
                                <div className="font-mono text-xs font-semibold text-[#0F213E] tabular-nums shrink-0">
                                  {formatHHMMTo12h(slot.startTime)} – {formatHHMMTo12h(slot.endTime)}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </section>

                      {/* Teacher GPS Geofenced Check-In / Out & Diagnostics */}
                      <section
                        id="teacher-gps-card"
                        className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[#8A651D]">
                            <MapPin className="w-4 h-4" />
                            <span className="font-mono text-xs uppercase tracking-wider">
                              GPS Attendance Check-In &amp; Out ({today} · WAT)
                            </span>
                          </div>
                          <span
                            className={`text-xs font-semibold ${
                              !isHttpsSecure || gpsPermission === 'denied' || gpsPermission === 'unsupported'
                                ? 'text-[#991B1B]'
                                : gpsPermission === 'granted'
                                  ? 'text-[#065F46]'
                                  : 'text-[#92400E]'
                            }`}
                          >
                            {!isHttpsSecure
                              ? 'HTTPS Required'
                              : gpsPermission === 'granted'
                                ? 'Location Granted'
                                : gpsPermission === 'denied'
                                  ? 'Location Blocked'
                                  : gpsPermission === 'unsupported'
                                    ? 'GPS Unsupported'
                                    : 'Permission Needed'}
                          </span>
                        </div>

                        <div className="text-xs text-[#475569] bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-2.5 space-y-1">
                          <p>
                            Campus Radius: <strong className="tabular-nums">{permittedRadiusMeters}m</strong> · School Hours:{' '}
                            <strong className="font-mono tabular-nums">
                              {formatHHMMTo12h(resumptionTimeStr)} – {formatHHMMTo12h(closingTimeStr)}
                            </strong>
                          </p>
                          <p className="flex items-center gap-1 text-[11px] text-[#64748B]">
                            <Clock className="w-3 h-3 text-[#8A651D] shrink-0" />
                            <span>
                              15-min grace period until{' '}
                              <strong className="font-mono text-[#0F213E] tabular-nums">
                                {formatHHMMTo12h(graceCutoffStr)}
                              </strong>
                              . Late check-ins remain allowed and are marked Late.
                            </span>
                          </p>
                        </div>

                        {!isHttpsSecure && (
                          <div className="p-3 bg-[#FEF2F2] border border-[#FCA5A5] rounded-md text-xs text-[#991B1B] space-y-1">
                            <p className="font-semibold flex items-center gap-1.5">
                              <Lock className="w-3.5 h-3.5 shrink-0" />
                              <span>HTTPS Connection Required</span>
                            </p>
                            <p>
                              Browsers disable GPS geolocation on non-HTTPS websites in production.
                              Reload this school portal over <strong>https://</strong> to check in.
                            </p>
                          </div>
                        )}

                        {activeShiftCheck ? (
                          <div className="space-y-2 text-sm">
                            <div className="p-2.5 rounded-md bg-[#ECFDF5] border border-[#A7F3D0] space-y-1">
                              <p className="text-[#065F46] font-medium flex items-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                                <span className="tabular-nums">
                                  Checked in{activeShiftCheck.date !== today ? ` (${activeShiftCheck.date})` : ''} at{' '}
                                  {formatHHMMTo12h(activeShiftCheck.checkInTime)}
                                  {activeShiftCheck.checkInDistanceMeters !== null &&
                                  activeShiftCheck.checkInDistanceMeters !== undefined
                                    ? ` (${activeShiftCheck.checkInDistanceMeters}m)`
                                    : ''}
                                </span>
                              </p>
                              {activeShiftCheck.isLate ? (
                                <p className="text-xs text-[#991B1B] font-semibold">
                                  Marked Late ({activeShiftCheck.lateMinutes} min after{' '}
                                  {formatHHMMTo12h(resumptionTimeStr)} resumption; after{' '}
                                  {formatHHMMTo12h(graceCutoffStr)} grace cutoff)
                                </p>
                              ) : (
                                <p className="text-xs text-[#065F46]">
                                  Recorded On Time (within {formatHHMMTo12h(resumptionTimeStr)}–
                                  {formatHHMMTo12h(graceCutoffStr)} window)
                                </p>
                              )}
                            </div>
                            {activeShiftCheck.checkOutTime ? (
                              <p className="text-xs text-[#475569] font-medium tabular-nums">
                                Checked out via GPS at {formatHHMMTo12h(activeShiftCheck.checkOutTime)}
                                {activeShiftCheck.crossedMidnight ? ' (+1 day)' : ''}
                                {activeShiftCheck.durationLabel ? ` · ${activeShiftCheck.durationLabel}` : ''}
                                {activeShiftCheck.checkOutDistanceMeters !== null &&
                                activeShiftCheck.checkOutDistanceMeters !== undefined
                                  ? ` (${activeShiftCheck.checkOutDistanceMeters}m from campus)`
                                  : ''}
                              </p>
                            ) : (
                              <ActionButton
                                variant="primary"
                                size="md"
                                disabled={!isHttpsSecure}
                                loading={isBusy('gps-check')}
                                loadingLabel={
                                  gpsFeedback.stage === 'verifying_server'
                                    ? 'Verifying your location...'
                                    : gpsFeedback.stage === 'retrying_gps'
                                      ? 'Retrying GPS lock...'
                                      : 'Getting your location...'
                                }
                                icon={<MapPin className="w-4 h-4" />}
                                onClick={handleGpsCheckOut}
                                className="w-full"
                              >
                                {activeShiftCheck.date !== today
                                  ? `Verify GPS & Check Out (${activeShiftCheck.date} shift)`
                                  : 'Verify GPS & Check Out'}
                              </ActionButton>
                            )}
                          </div>
                        ) : (
                          <ActionButton
                            variant="primary"
                            size="md"
                            disabled={!isHttpsSecure}
                            loading={isBusy('gps-check')}
                            loadingLabel={
                              gpsFeedback.stage === 'verifying_server'
                                ? 'Verifying your location...'
                                : gpsFeedback.stage === 'retrying_gps'
                                  ? 'Retrying GPS lock...'
                                  : 'Getting your location...'
                            }
                            icon={<MapPin className="w-4 h-4" />}
                            onClick={handleGpsCheckIn}
                            className="w-full"
                          >
                            Verify GPS &amp; Check In
                          </ActionButton>
                        )}

                        {/* Live GPS Verification Progress & Results */}
                        {gpsFeedback.stage !== 'idle' && (
                          <div
                            className={`p-3 rounded-md border text-xs space-y-2 ${
                              gpsFeedback.stage === 'error'
                                ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]'
                                : gpsFeedback.stage === 'success'
                                  ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                                  : 'bg-[#FAF7F0] border-[#CBD5E1] text-[#0F213E]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-semibold flex items-center gap-1.5">
                                {gpsFeedback.stage === 'requesting_gps' ||
                                gpsFeedback.stage === 'retrying_gps' ||
                                gpsFeedback.stage === 'verifying_server' ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                ) : gpsFeedback.stage === 'success' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span>{gpsFeedback.statusText}</span>
                              </p>
                            </div>

                            {gpsFeedback.detail && <p className="leading-relaxed">{gpsFeedback.detail}</p>}

                            {(gpsFeedback.distanceMeters !== undefined ||
                              gpsFeedback.accuracyMeters !== undefined) && (
                              <p className="font-mono text-[11px] tabular-nums">
                                {gpsFeedback.distanceMeters !== undefined
                                  ? `Distance: ${gpsFeedback.distanceMeters}m / ${gpsFeedback.permittedRadiusMeters ?? permittedRadiusMeters}m`
                                  : ''}
                                {gpsFeedback.accuracyMeters !== undefined
                                  ? `${gpsFeedback.distanceMeters !== undefined ? ' · ' : ''}Accuracy: ±${gpsFeedback.accuracyMeters}m (max ±${gpsFeedback.maxAccuracyMeters ?? maxAcceptableAccuracy}m)`
                                  : ''}
                              </p>
                            )}

                            {gpsFeedback.stage === 'error' &&
                              (!activeShiftCheck || !activeShiftCheck.checkOutTime) && (
                                <button
                                  type="button"
                                  disabled={isBusy('gps-check') || !isHttpsSecure}
                                  onClick={() => {
                                    if (gpsFeedback.actionType === 'preview') {
                                      void runGpsPreviewDiagnostic();
                                    } else {
                                      void runGpsAttendance(
                                        activeShiftCheck && !activeShiftCheck.checkOutTime
                                          ? 'check_out'
                                          : 'check_in'
                                      );
                                    }
                                  }}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-white border border-[#FCA5A5] text-[#991B1B] hover:bg-[#FEE2E2] rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  <span>Retry Location Check</span>
                                </button>
                              )}
                          </div>
                        )}

                        {/* Teacher GPS Troubleshooting & Diagnostics */}
                        <div className="border border-[#E4DFD5] bg-[#FAF7F0] rounded-md p-3 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#0F213E]">GPS Diagnostics</span>
                            <button
                              type="button"
                              disabled={isBusy('gps-check') || !isHttpsSecure}
                              onClick={() => void runGpsPreviewDiagnostic()}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white border border-[#CBD5E1] text-[#0F213E] hover:border-[#8A651D] rounded cursor-pointer disabled:opacity-50"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Test GPS Signal</span>
                            </button>
                          </div>

                          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                            <div>
                              <span className="text-[#64748B]">Permission: </span>
                              <strong
                                className={
                                  gpsPermission === 'granted'
                                    ? 'text-[#065F46]'
                                    : gpsPermission === 'denied' || gpsPermission === 'unsupported'
                                      ? 'text-[#991B1B]'
                                      : 'text-[#0F213E]'
                                }
                              >
                                {gpsPermission === 'granted'
                                  ? 'Granted'
                                  : gpsPermission === 'denied'
                                    ? 'Blocked'
                                    : gpsPermission === 'unsupported'
                                      ? 'Unsupported'
                                      : gpsPermission === 'checking'
                                        ? 'Checking...'
                                        : 'Prompt'}
                              </strong>
                            </div>
                            <div>
                              <span className="text-[#64748B]">Device GPS: </span>
                              <strong className="text-[#0F213E] capitalize">
                                {gpsDiag.deviceGpsStatus === 'untested'
                                  ? 'Ready'
                                  : gpsDiag.deviceGpsStatus}
                              </strong>
                            </div>
                            <div>
                              <span className="text-[#64748B]">Accuracy: </span>
                              <strong className="font-mono text-[#0F213E] tabular-nums">
                                {gpsDiag.lastAccuracyMeters !== null
                                  ? `±${gpsDiag.lastAccuracyMeters}m`
                                  : `Max ±${maxAcceptableAccuracy}m`}
                              </strong>
                            </div>
                            <div>
                              <span className="text-[#64748B]">Distance: </span>
                              <strong
                                className={`font-mono tabular-nums ${
                                  gpsDiag.withinCampus === true
                                    ? 'text-[#065F46]'
                                    : gpsDiag.withinCampus === false
                                      ? 'text-[#991B1B]'
                                      : 'text-[#0F213E]'
                                }`}
                              >
                                {gpsDiag.lastDistanceMeters !== null
                                  ? `${gpsDiag.lastDistanceMeters}m / ${permittedRadiusMeters}m`
                                  : 'Not tested'}
                              </strong>
                            </div>
                          </div>

                          {gpsDiag.lastReason && (
                            <p className="text-[11px] text-[#991B1B] leading-snug">
                              Last failure
                              {gpsDiag.lastCheckedAtIso
                                ? ` (${formatUtcToLagosDateTime(gpsDiag.lastCheckedAtIso)} WAT)`
                                : ''}
                              : {gpsDiag.lastReason}
                            </p>
                          )}
                        </div>

                        {/* Browser Settings Recovery Instructions when Permission Denied */}
                        {gpsPermission === 'denied' && (
                          <div className="p-3 bg-[#FFFBEB] border border-[#FCD34D] rounded-md text-[11px] text-[#78350F] space-y-1.5">
                            <p className="font-semibold flex items-center gap-1.5">
                              <ShieldAlert className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                              <span>How to Re-Enable Location Access</span>
                            </p>
                            <p>
                              Once location permission is blocked, browsers will not show the prompt
                              popup automatically again. Enable it in site settings, then click{' '}
                              <strong>Retry Location Check</strong>:
                            </p>
                            <ul className="list-disc pl-4 space-y-0.5">
                              <li>
                                <strong>Chrome / Edge (Desktop &amp; Android):</strong> Click the
                                lock/tune icon in the address bar → <em>Site settings / Permissions</em>{' '}
                                → set <strong>Location</strong> to <strong>Allow</strong>.
                              </li>
                              <li>
                                <strong>iPhone / iPad Safari:</strong> Open{' '}
                                <em>Settings → Privacy &amp; Security → Location Services → Safari Websites</em>{' '}
                                (set <em>While Using App</em>), and tap <em>aA → Website Settings</em> in
                                Safari → <strong>Location: Allow</strong>.
                              </li>
                              <li>
                                <strong>Safari (Mac) / Firefox:</strong> Open Website Settings from
                                the address bar or menu and change <strong>Location</strong> from{' '}
                                <em>Deny/Block</em> to <strong>Allow</strong>.
                              </li>
                            </ul>
                          </div>
                        )}

                        <p className="text-[11px] text-[#64748B] flex items-start gap-1.5 pt-1">
                          <ShieldAlert className="w-3.5 h-3.5 text-[#8A651D] shrink-0 mt-0.5" />
                          <span>
                            Attendance is never saved unless GPS verification succeeds on the server.
                          </span>
                        </p>
                      </section>
                    </div>

                    {/* Right Column: Pending Grading, Upcoming Reminders, Notifications & Announcements */}
                    <div className="xl:col-span-5 space-y-6">
                      {/* Pending Assignments to Review or Grade */}
                      <section className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                              Pending Assignments to Grade
                            </h2>
                            <p className="text-xs text-[#64748B] tabular-nums">
                              {totalPendingToGrade} ungraded · {data.assignmentGradingSummary?.totalSubmitted ?? 0} total submitted
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setActiveTab('assignments')}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A651D] hover:underline cursor-pointer"
                          >
                            <span>Open Grading</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {pendingAssignmentsToGrade.length === 0 ? (
                          <div className="p-4 border border-[#E4DFD5] rounded-md bg-[#FAF7F0] text-sm text-[#475569]">
                            All submitted student assignments have been graded.
                          </div>
                        ) : (
                          <div className="divide-y divide-[#EFEAE0] border border-[#E4DFD5] rounded-md">
                            {pendingAssignmentsToGrade.slice(0, 5).map((asg: any) => (
                              <div key={asg.id} className="p-3.5 flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="font-semibold text-sm text-[#0F213E] truncate">
                                    {asg.title}
                                  </p>
                                  <p className="text-xs text-[#64748B] mt-0.5">
                                    {formatClassLabel(asg.className, asg.arm)} · {asg.subjectName} · Due{' '}
                                    <span className="tabular-nums">{asg.dueDate}</span>
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <p className="text-xs font-semibold text-[#92400E] tabular-nums">
                                    {asg.pendingGradingCount} to grade
                                  </p>
                                  <p className="text-[11px] text-[#64748B] tabular-nums">
                                    {asg.submittedCount} submitted
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </section>

                      {/* Upcoming School Activities & Reminders */}
                      <section className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                            Upcoming Activities &amp; Reminders
                          </h2>
                          <button
                            type="button"
                            onClick={() => setActiveTab('scores')}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A651D] hover:underline cursor-pointer"
                          >
                            <span>Assessment Scores</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="space-y-2.5 text-sm">
                          {currentTermObj && (
                            <div className="p-3 border border-[#E4DFD5] rounded-md bg-[#FAF7F0]">
                              <p className="font-semibold text-[#0F213E] text-xs uppercase tracking-wide">
                                Academic Term Status
                              </p>
                              <p className="text-sm text-[#334155] mt-1">
                                {currentTermObj.name} ·{' '}
                                {currentTermObj.isResultEntryOpen
                                  ? 'Result entry and direct publishing are open.'
                                  : 'Result entry is currently closed by the Principal.'}
                              </p>
                            </div>
                          )}

                          {upcomingAssignmentDeadlines.length > 0 && (
                            <div className="border border-[#E4DFD5] rounded-md divide-y divide-[#EFEAE0]">
                              {upcomingAssignmentDeadlines.map((asg: any) => (
                                <div key={asg.id} className="p-3 flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-[#0F213E] truncate">
                                      Assignment Due: {asg.title}
                                    </p>
                                    <p className="text-[11px] text-[#64748B]">
                                      {formatClassLabel(asg.className, asg.arm)} · {asg.subjectName}
                                    </p>
                                  </div>
                                  <span className="font-mono text-xs text-[#8A651D] tabular-nums shrink-0">
                                    {asg.dueDate}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          {!currentTermObj && upcomingAssignmentDeadlines.length === 0 && (
                            <p className="text-xs text-[#64748B]">
                              No upcoming assignment deadlines or term alerts scheduled.
                            </p>
                          )}
                        </div>
                      </section>

                      {/* Recent Notifications & Announcements */}
                      <section className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                              Notifications &amp; Announcements
                            </h2>
                            <p className="text-xs text-[#64748B] tabular-nums">
                              {data.unreadNotificationCount ?? 0} unread alerts · {(data.announcements || []).length} active notices
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setActiveTab('notices')}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A651D] hover:underline cursor-pointer"
                          >
                            <span>Notices &amp; Documents</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {(data.notifications || []).length === 0 && (data.announcements || []).length === 0 ? (
                          <div className="p-4 border border-[#E4DFD5] rounded-md bg-[#FAF7F0] text-sm text-[#475569]">
                            No recent school announcements or notifications.
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {(data.announcements || []).slice(0, 2).map((ann: any) => (
                              <div
                                key={`ann-${ann.id}`}
                                className="p-3 border border-[#E4DFD5] rounded-md bg-[#FAF7F0]"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <p className="font-semibold text-sm text-[#0F213E]">{ann.title}</p>
                                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#8A651D] shrink-0">
                                    {ann.priority || 'Notice'}
                                  </span>
                                </div>
                                <p className="text-xs text-[#475569] mt-1 line-clamp-2">
                                  {ann.summary || ann.body}
                                </p>
                              </div>
                            ))}

                            {(data.notifications || []).slice(0, 3).map((notif: any) => (
                              <div
                                key={`notif-${notif.id}`}
                                className="p-3 border border-[#EFEAE0] rounded-md flex items-start justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-[#0F213E]">
                                    {notif.title}
                                  </p>
                                  <p className="text-xs text-[#64748B] mt-0.5 line-clamp-2">
                                    {notif.message}
                                  </p>
                                </div>
                                {!notif.isRead && (
                                  <span className="text-[11px] font-semibold text-[#8A651D] shrink-0">
                                    New
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </section>
                    </div>
                  </div>

                  {/* Assigned Classes & Recent GPS Attempts */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                          My Assigned Classes &amp; Subjects
                        </h2>
                        <button
                          type="button"
                          onClick={() => setActiveTab('classes')}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A651D] hover:underline cursor-pointer"
                        >
                          <span>View Rosters</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {data.assignments.length === 0 ? (
                        <EmptyState
                          icon={<Users className="w-5 h-5" />}
                          title="No classes assigned yet"
                          description="Ask the Principal to assign your classes and subjects before entering attendance or scores."
                        />
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {data.assignments.map((a: any) => (
                            <div key={a.id} className="p-3 border border-[#E4DFD5] rounded-md bg-[#FAF7F0]">
                              <p className="text-xs text-[#64748B]">{a.section}</p>
                              <p className="font-semibold text-[#0F213E]">
                                {formatClassLabel(a.className, a.arm)}
                              </p>
                              <p className="text-sm text-[#475569] mt-0.5">{a.subjectName}</p>
                              {a.isClassTeacher && (
                                <p className="text-xs font-semibold text-[#8A651D] mt-1">
                                  Class Teacher
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                      <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                        Recent GPS Attendance Log &amp; Verification Attempts
                      </h2>
                      {(data.attendanceAttempts || []).length === 0 ? (
                        <p className="text-sm text-[#64748B]">No GPS verification attempts recorded yet.</p>
                      ) : (
                        <div className="space-y-2 max-h-56 overflow-y-auto text-xs">
                          {data.attendanceAttempts.map((att: any) => (
                            <div
                              key={att.id}
                              className="p-2.5 border border-[#EFEAE0] rounded-sm flex items-start justify-between gap-2"
                            >
                              <div>
                                <p className="font-semibold text-[#0F213E] capitalize tabular-nums">
                                  {att.date}
                                  {att.createdAt ? ` · ${formatUtcToLagosDateTime(att.createdAt).split(', ')[1] || ''} WAT` : ''} ·{' '}
                                  {att.attemptType.replace('_', ' ')}
                                </p>
                                <p className="text-[#64748B]">{att.reason}</p>
                              </div>
                              <span
                                className={`text-xs font-semibold shrink-0 capitalize ${
                                  att.outcome === 'accepted' ? 'text-[#065F46]' : 'text-[#991B1B]'
                                }`}
                              >
                                {att.outcome}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* ASSIGNED CLASSES & STUDENT ROSTERS */}
              {activeTab === 'classes' && (
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                      Student Roster (Assigned Classes Only)
                    </h2>
                    <select
                      value={selectedClassId}
                      onChange={(e) => setSelectedClassId(e.target.value)}
                      className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    >
                      {uniqueAssignedClasses.map((c) => (
                        <option key={c.classId} value={c.classId}>
                          {formatClassLabel(c.className, c.arm)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {classStudents.length === 0 ? (
                    <p className="text-sm text-[#64748B]">No active students in this class.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm border-collapse">
                        <thead>
                          <tr className="border-b border-[#E4DFD5] text-xs uppercase text-[#64748B]">
                            <th className="py-2 pr-4">Photo</th>
                            <th className="py-2 pr-4">Student ID</th>
                            <th className="py-2 pr-4">Full Name</th>
                            <th className="py-2 pr-4">Gender</th>
                            <th className="py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFEAE0]">
                          {classStudents.map((st) => (
                            <tr key={st.id}>
                              <td className="py-2.5 pr-4">
                                {st.profilePictureUrl ? (
                                  <img
                                    src={st.profilePictureUrl}
                                    alt={st.firstName}
                                    className="w-8 h-8 rounded-full object-cover border border-[#E4DFD5]"
                                  />
                                ) : (
                                  <div className="w-8 h-8 rounded-full bg-[#EFEAE0] text-[#0F213E] text-xs font-semibold flex items-center justify-center">
                                    {st.firstName?.[0]}
                                    {st.lastName?.[0]}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 pr-4 font-mono text-xs">{st.studentCode}</td>
                              <td className="py-2.5 pr-4 font-medium">
                                {[st.firstName, st.middleName, st.lastName].filter(Boolean).join(' ')}
                              </td>
                              <td className="py-2.5 pr-4">{st.gender}</td>
                              <td className="py-2.5 capitalize text-xs">{st.enrollmentStatus}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* MARK STUDENT ATTENDANCE (MANUAL ONLY) */}
              {activeTab === 'attendance' && (
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                        Daily Student Attendance (Manual Entry)
                      </h2>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        Mark Present, Absent, or Late manually. Closed terms lock historical attendance.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <select
                        value={selectedClassId}
                        onChange={(e) => setSelectedClassId(e.target.value)}
                        className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      >
                        {uniqueAssignedClasses.map((c) => (
                          <option key={c.classId} value={c.classId}>
                            {formatClassLabel(c.className, c.arm)}
                          </option>
                        ))}
                      </select>
                      <input
                        type="date"
                        value={attendanceDate}
                        onChange={(e) => setAttendanceDate(e.target.value)}
                        className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      />
                      {classStudents.length > 0 && !currentTermObj?.isClosed && (
                        <ActionButton
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            const next: Record<
                              number,
                              { status: 'present' | 'absent' | 'late'; remarks: string }
                            > = {};
                            for (const st of classStudents) {
                              next[st.id] = {
                                status: 'present',
                                remarks: attendanceMap[st.id]?.remarks || '',
                              };
                            }
                            setAttendanceMap(next);
                          }}
                          className="border-[#B58D3D]"
                        >
                          Mark All Present
                        </ActionButton>
                      )}
                    </div>
                  </div>

                  {currentTermObj?.isClosed && (
                    <div className="bg-[#FEF3C7] border border-[#FCD34D] text-[#92400E] px-4 py-2.5 rounded-md text-xs font-medium">
                      The current academic term ({currentTermObj.name}) is closed. Attendance records are read-only.
                    </div>
                  )}

                  {classStudents.length === 0 ? (
                    <EmptyState
                      icon={<ClipboardCheck className="w-5 h-5" />}
                      title="No students in this class"
                      description="Select an assigned class with enrolled students to mark daily attendance."
                    />
                  ) : (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        await runWithLock('save-attendance', async () => {
                          try {
                            const entries = classStudents.map((st) => ({
                              studentId: st.id,
                              status: attendanceMap[st.id]?.status || 'present',
                              remarks: attendanceMap[st.id]?.remarks || '',
                            }));
                            await apiFetch(`/api/teacher/classes/${selectedClassId}/attendance`, {
                              method: 'POST',
                              body: JSON.stringify({ date: attendanceDate, entries }),
                            });
                            showSuccess(`Saved attendance for ${attendanceDate}.`);
                          } catch (err) {
                            showError(err);
                          }
                        });
                      }}
                      className="space-y-4"
                    >
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm border-collapse">
                          <thead>
                            <tr className="border-b border-[#E4DFD5] text-xs uppercase text-[#64748B]">
                              <th className="py-2 pr-4">Student</th>
                              <th className="py-2 pr-4">Status</th>
                              <th className="py-2">Remarks</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EFEAE0]">
                            {classStudents.map((st) => (
                              <tr key={st.id}>
                                <td className="py-2 pr-4 font-medium">
                                  {st.firstName} {st.lastName}{' '}
                                  <span className="font-mono text-xs text-[#64748B]">
                                    ({st.studentCode})
                                  </span>
                                </td>
                                <td className="py-2 pr-4">
                                  <select
                                    disabled={Boolean(currentTermObj?.isClosed)}
                                    value={attendanceMap[st.id]?.status || 'present'}
                                    onChange={(e) =>
                                      setAttendanceMap((prev) => ({
                                        ...prev,
                                        [st.id]: {
                                          status: e.target.value as 'present' | 'absent' | 'late',
                                          remarks: prev[st.id]?.remarks || '',
                                        },
                                      }))
                                    }
                                    className="px-2.5 py-1 text-xs border border-[#CBD5E1] rounded-sm bg-[#FAF7F0]"
                                  >
                                    <option value="present">Present</option>
                                    <option value="absent">Absent</option>
                                    <option value="late">Late</option>
                                  </select>
                                </td>
                                <td className="py-2">
                                  <input
                                    disabled={Boolean(currentTermObj?.isClosed)}
                                    placeholder="Optional note"
                                    value={attendanceMap[st.id]?.remarks || ''}
                                    onChange={(e) =>
                                      setAttendanceMap((prev) => ({
                                        ...prev,
                                        [st.id]: {
                                          status: prev[st.id]?.status || 'present',
                                          remarks: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full px-2.5 py-1 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {!currentTermObj?.isClosed && (
                        <ActionButton
                          type="submit"
                          variant="primary"
                          size="md"
                          loading={isBusy('save-attendance')}
                          loadingLabel="Saving attendance..."
                        >
                          Save Class Attendance
                        </ActionButton>
                      )}
                    </form>
                  )}
                </div>
              )}

              {/* ASSIGNMENTS, ATTACHMENTS & SUBMISSION RELEASE WORKFLOW */}
              {activeTab === 'assignments' && (
                <div className="space-y-6">
                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                        {editingAssignmentId ? 'Edit Assignment' : 'Create Class Assignment'}
                      </h2>
                      {editingAssignmentId && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAssignmentId(null);
                            setAssignmentFile(null);
                            setRemoveAttachmentOnEdit(false);
                            setAssignmentForm((prev) => ({
                              ...prev,
                              title: '',
                              instructions: '',
                            }));
                          }}
                          className="text-xs text-[#64748B] underline"
                        >
                          Cancel Edit
                        </button>
                      )}
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const [classId, subjectId] = assignmentForm.assignmentKey
                          .split(':')
                          .map(Number);
                        await runWithLock('save-assignment', async () => {
                          try {
                            if (editingAssignmentId) {
                              await apiFetch(`/api/teacher/assignments/${editingAssignmentId}`, {
                                method: 'PUT',
                                body: JSON.stringify({
                                  title: assignmentForm.title,
                                  instructions: assignmentForm.instructions,
                                  dueDate: assignmentForm.dueDate,
                                  maxScore: Number(assignmentForm.maxScore),
                                  removeAttachment: removeAttachmentOnEdit,
                                  attachment: assignmentFile,
                                }),
                              });
                              setEditingAssignmentId(null);
                              showSuccess('Assignment changes saved.');
                            } else {
                              await apiFetch('/api/teacher/assignments', {
                                method: 'POST',
                                body: JSON.stringify({
                                  classId,
                                  subjectId,
                                  title: assignmentForm.title,
                                  instructions: assignmentForm.instructions,
                                  dueDate: assignmentForm.dueDate,
                                  maxScore: Number(assignmentForm.maxScore),
                                  attachment: assignmentFile,
                                }),
                              });
                              showSuccess('Assignment published and students notified.');
                            }
                            setAssignmentFile(null);
                            setRemoveAttachmentOnEdit(false);
                            setAssignmentForm((prev) => ({
                              ...prev,
                              title: '',
                              instructions: '',
                            }));
                            await loadDashboard();
                          } catch (err) {
                            showError(err);
                          }
                        });
                      }}
                      className="grid grid-cols-1 sm:grid-cols-2 gap-4"
                    >
                      <select
                        required
                        disabled={Boolean(editingAssignmentId)}
                        value={assignmentForm.assignmentKey}
                        onChange={(e) =>
                          setAssignmentForm({ ...assignmentForm, assignmentKey: e.target.value })
                        }
                        className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md disabled:opacity-60"
                      >
                        <option value="">Select Class &amp; Subject...</option>
                        {data.assignments.map((a: any) => (
                          <option key={a.id} value={`${a.classId}:${a.subjectId}`}>
                            {formatClassLabel(a.className, a.arm)} · {a.subjectName}
                          </option>
                        ))}
                      </select>
                      <input
                        required
                        placeholder="Assignment Title"
                        value={assignmentForm.title}
                        onChange={(e) => setAssignmentForm({ ...assignmentForm, title: e.target.value })}
                        className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      />
                      <input
                        type="date"
                        required
                        value={assignmentForm.dueDate}
                        onChange={(e) =>
                          setAssignmentForm({ ...assignmentForm, dueDate: e.target.value })
                        }
                        className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      />
                      <input
                        type="number"
                        required
                        min={1}
                        max={100}
                        placeholder="Max Score"
                        value={assignmentForm.maxScore}
                        onChange={(e) =>
                          setAssignmentForm({ ...assignmentForm, maxScore: e.target.value })
                        }
                        className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      />
                      <textarea
                        required
                        rows={3}
                        placeholder="Detailed instructions for students..."
                        value={assignmentForm.instructions}
                        onChange={(e) =>
                          setAssignmentForm({ ...assignmentForm, instructions: e.target.value })
                        }
                        className="sm:col-span-2 px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      />
                      <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 bg-[#FAF7F0] border border-[#E4DFD5] p-3 rounded-md text-xs">
                        <div>
                          <p className="font-semibold text-[#0F213E]">
                            Attachment (PDF, DOC/DOCX, or Image — max 3 MB)
                          </p>
                          <input
                            type="file"
                            accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file) {
                                setAssignmentFile(null);
                                return;
                              }
                              try {
                                const payload = await readFileAsAttachment(file, 3 * 1024 * 1024);
                                setAssignmentFile(payload);
                              } catch (err) {
                                showError(err);
                                e.target.value = '';
                              }
                            }}
                            className="mt-1 block text-xs text-[#475569]"
                          />
                          {assignmentFile && (
                            <p className="text-[#065F46] mt-1">Ready: {assignmentFile.name}</p>
                          )}
                        </div>
                        {editingAssignmentId && (
                          <label className="flex items-center gap-1.5 text-xs">
                            <input
                              type="checkbox"
                              checked={removeAttachmentOnEdit}
                              onChange={(e) => setRemoveAttachmentOnEdit(e.target.checked)}
                            />
                            <span>Remove existing attachment</span>
                          </label>
                        )}
                      </div>
                      <ActionButton
                        type="submit"
                        variant="primary"
                        size="md"
                        loading={isBusy('save-assignment')}
                        loadingLabel={editingAssignmentId ? 'Saving changes...' : 'Publishing...'}
                        className="sm:col-span-2"
                      >
                        {editingAssignmentId ? 'Save Assignment Changes' : 'Publish Assignment'}
                      </ActionButton>
                    </form>
                  </div>

                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                    <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
                      Published Assignments &amp; Student Submissions
                    </h3>
                    {data.createdAssignments.length === 0 ? (
                      <EmptyState
                        icon={<BookOpen className="w-5 h-5" />}
                        title="No assignments published yet"
                        description="Create an assignment above to share homework and worksheets with your students."
                      />
                    ) : (
                    <div className="space-y-3">
                      {data.createdAssignments.map((asg: any) => (
                        <div key={asg.id} className="border border-[#E4DFD5] rounded-md p-4 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-semibold text-[#0F213E]">{asg.title}</p>
                              <p className="text-xs text-[#64748B] tabular-nums">
                                {formatClassLabel(asg.className, asg.arm)} · {asg.subjectName} · Due{' '}
                                {asg.dueDate} · Max {asg.maxScore} pts · {asg.submittedCount ?? 0} submitted (
                                {asg.pendingGradingCount ?? 0} to grade)
                              </p>
                              {asg.attachmentName && (
                                <ActionButton
                                  variant="ghost"
                                  size="sm"
                                  loading={isBusy(`dl-asg-${asg.id}`)}
                                  loadingLabel="Downloading..."
                                  icon={<Download className="w-3.5 h-3.5 text-[#8A651D]" />}
                                  onClick={() =>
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
                                    })
                                  }
                                  className="mt-1 px-2 text-[#8A651D] underline"
                                >
                                  Download Worksheet ({asg.attachmentName})
                                </ActionButton>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <ActionButton
                                variant="secondary"
                                size="sm"
                                icon={<Edit3 className="w-3 h-3" />}
                                onClick={() => {
                                  setEditingAssignmentId(asg.id);
                                  setAssignmentFile(null);
                                  setRemoveAttachmentOnEdit(false);
                                  setAssignmentForm({
                                    assignmentKey: `${asg.classId}:${asg.subjectId}`,
                                    title: asg.title,
                                    instructions: asg.instructions,
                                    dueDate: asg.dueDate,
                                    maxScore: String(asg.maxScore),
                                  });
                                }}
                              >
                                Edit
                              </ActionButton>
                              <ActionButton
                                variant="danger"
                                size="sm"
                                icon={<Trash2 className="w-3 h-3" />}
                                onClick={() => setConfirmDeleteAssignment(asg)}
                              >
                                Delete
                              </ActionButton>
                              <ActionButton
                                variant="primary"
                                size="sm"
                                loading={isBusy(`view-subs-${asg.id}`)}
                                loadingLabel="Loading..."
                                onClick={() =>
                                  void runWithLock(`view-subs-${asg.id}`, async () => {
                                    try {
                                      const res = await apiFetch<{ submissions: any[] }>(
                                        `/api/teacher/assignments/${asg.id}/submissions`
                                      );
                                      setActiveAssignmentId(asg.id);
                                      setSubmissions(res.submissions);
                                      const next: Record<
                                        number,
                                        { score: string; feedback: string; gradeReleased: boolean }
                                      > = {};
                                      for (const s of res.submissions) {
                                        next[s.id] = {
                                          score: s.score !== null ? String(s.score) : '',
                                          feedback: s.feedback || '',
                                          gradeReleased: Boolean(s.gradeReleased),
                                        };
                                      }
                                      setGradeInputs(next);
                                    } catch (err) {
                                      showError(err);
                                    }
                                  })
                                }
                              >
                                View &amp; Grade Submissions
                              </ActionButton>
                            </div>
                          </div>

                          {activeAssignmentId === asg.id && (
                            <div className="pt-3 border-t border-[#EFEAE0] space-y-3">
                              {submissions.length === 0 ? (
                                <p className="text-xs text-[#64748B]">No submissions received yet.</p>
                              ) : (
                                submissions.map((sub) => (
                                  <div
                                    key={sub.id}
                                    className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3 space-y-2 text-xs"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <p className="font-semibold text-[#0F213E]">
                                        {sub.studentName} ({sub.studentCode})
                                      </p>
                                      <div className="flex items-center gap-2">
                                        <span
                                          className={`px-2 py-0.5 rounded-sm font-semibold capitalize ${
                                            sub.status === 'late_submission'
                                              ? 'bg-[#FEF3C7] text-[#92400E]'
                                              : sub.status === 'draft'
                                                ? 'bg-[#F1F5F9] text-[#475569]'
                                                : 'bg-[#ECFDF5] text-[#065F46]'
                                          }`}
                                        >
                                          {sub.status.replace('_', ' ')}
                                        </span>
                                        <span className="text-[#64748B]">
                                          {sub.gradeReleased ? 'Grade Released' : 'Grade Hidden'}
                                        </span>
                                      </div>
                                    </div>
                                    <p className="text-[#475569] whitespace-pre-wrap">
                                      {sub.submissionText}
                                    </p>
                                    {sub.attachmentName && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void downloadAuthenticatedFile(
                                            `/api/portal/submissions/${sub.id}/attachment`,
                                            token,
                                            sub.attachmentName
                                          )
                                        }
                                        className="inline-flex items-center gap-1 text-[#0F213E] underline font-medium"
                                      >
                                        <Download className="w-3.5 h-3.5" />
                                        <span>Download Student Upload ({sub.attachmentName})</span>
                                      </button>
                                    )}

                                    {!sub.isDraft && (
                                      <div className="flex flex-wrap gap-2 items-center pt-1">
                                        <input
                                          type="number"
                                          min={0}
                                          max={asg.maxScore}
                                          placeholder="Score"
                                          value={gradeInputs[sub.id]?.score ?? ''}
                                          onChange={(e) =>
                                            setGradeInputs((prev) => ({
                                              ...prev,
                                              [sub.id]: {
                                                ...prev[sub.id],
                                                score: e.target.value,
                                              },
                                            }))
                                          }
                                          className="w-20 px-2 py-1 bg-white border border-[#CBD5E1] rounded-sm"
                                        />
                                        <input
                                          placeholder="Teacher Feedback"
                                          value={gradeInputs[sub.id]?.feedback ?? ''}
                                          onChange={(e) =>
                                            setGradeInputs((prev) => ({
                                              ...prev,
                                              [sub.id]: {
                                                ...prev[sub.id],
                                                feedback: e.target.value,
                                              },
                                            }))
                                          }
                                          className="flex-1 min-w-[180px] px-2 py-1 bg-white border border-[#CBD5E1] rounded-sm"
                                        />
                                        <label className="flex items-center gap-1 text-xs">
                                          <input
                                            type="checkbox"
                                            checked={gradeInputs[sub.id]?.gradeReleased ?? false}
                                            onChange={(e) =>
                                              setGradeInputs((prev) => ({
                                                ...prev,
                                                [sub.id]: {
                                                  ...prev[sub.id],
                                                  gradeReleased: e.target.checked,
                                                },
                                              }))
                                            }
                                          />
                                          <span>Release Grade to Student</span>
                                        </label>
                                         <ActionButton
                                          variant="primary"
                                          size="sm"
                                          loading={isBusy(`grade-sub-${sub.id}`)}
                                          loadingLabel="Saving..."
                                          onClick={() =>
                                            void runWithLock(`grade-sub-${sub.id}`, async () => {
                                              try {
                                                const payload = gradeInputs[sub.id];
                                                await apiFetch(`/api/teacher/submissions/${sub.id}/grade`, {
                                                  method: 'POST',
                                                  body: JSON.stringify({
                                                    score: Number(payload?.score || 0),
                                                    feedback: payload?.feedback || '',
                                                    gradeReleased: Boolean(payload?.gradeReleased),
                                                  }),
                                                });
                                                showSuccess(`Saved grade for ${sub.studentName}.`);
                                                const refreshed = await apiFetch<{ submissions: any[] }>(
                                                  `/api/teacher/assignments/${asg.id}/submissions`
                                                );
                                                setSubmissions(refreshed.submissions);
                                              } catch (err) {
                                                showError(err);
                                              }
                                            })
                                          }
                                        >
                                          Save Grade
                                        </ActionButton>
                                        {sub.score !== null && (
                                          <ActionButton
                                            variant="secondary"
                                            size="sm"
                                            loading={isBusy(`release-sub-${sub.id}`)}
                                            loadingLabel="Updating..."
                                            onClick={() =>
                                              void runWithLock(`release-sub-${sub.id}`, async () => {
                                                try {
                                                  await apiFetch(
                                                    `/api/teacher/submissions/${sub.id}/release-grade`,
                                                    {
                                                      method: 'POST',
                                                      body: JSON.stringify({ release: !sub.gradeReleased }),
                                                    }
                                                  );
                                                  showSuccess(
                                                    !sub.gradeReleased
                                                      ? `Released grade for ${sub.studentName}.`
                                                      : `Hid grade for ${sub.studentName}.`
                                                  );
                                                  const refreshed = await apiFetch<{ submissions: any[] }>(
                                                    `/api/teacher/assignments/${asg.id}/submissions`
                                                  );
                                                  setSubmissions(refreshed.submissions);
                                                } catch (err) {
                                                  showError(err);
                                                }
                                              })
                                            }
                                          >
                                            {sub.gradeReleased ? 'Hide Grade' : 'Release Now'}
                                          </ActionButton>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                ))
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                    )}
                  </div>
                </div>
              )}

              {/* DIRECT ASSESSMENT SCORES & RESULT PUBLISHING */}
              {activeTab === 'scores' && (
                <div className="space-y-6">
                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                          Enter &amp; Publish Assessment Scores
                        </h2>
                        <p className="text-xs text-[#64748B] mt-0.5">
                          Save scores as drafts or publish directly so students can view their results immediately. Published scores can still be corrected while the term is open, and every change is logged.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <select
                          value={scorePairKey}
                          onChange={(e) => setScorePairKey(e.target.value)}
                          className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                        >
                          {data.assignments.map((a: any) => (
                            <option key={a.id} value={`${a.classId}:${a.subjectId}`}>
                              {formatClassLabel(a.className, a.arm)} · {a.subjectName}
                            </option>
                          ))}
                        </select>
                        <select
                          value={scoreTermId}
                          onChange={(e) => setScoreTermId(e.target.value)}
                          className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                        >
                          {data.terms.map((t: any) => (
                            <option key={t.id} value={t.id}>
                              {t.name} {t.isClosed ? '(Closed)' : ''}
                            </option>
                          ))}
                        </select>
                        <ActionButton
                          variant="gold"
                          size="sm"
                          icon={<Send className="w-3.5 h-3.5" />}
                          loading={isBusy('publish-all-results')}
                          loadingLabel="Publishing results..."
                          disabled={
                            Boolean(selectedScoreTermObj?.isClosed) ||
                            scoreStudents.length === 0 ||
                            draftCountInSheet === 0
                          }
                          onClick={() => setConfirmPublishAll(true)}
                        >
                          Publish All Drafts{draftCountInSheet > 0 ? ` (${draftCountInSheet})` : ''}
                        </ActionButton>
                      </div>
                    </div>

                    {selectedScoreTermObj?.isClosed && (
                      <div className="bg-[#FEF3C7] border border-[#FCD34D] text-[#92400E] px-4 py-2.5 rounded-md text-xs font-medium">
                        This term is closed and assessment scores are permanently locked.
                      </div>
                    )}

                    {scoreStudents.length === 0 ? (
                      <EmptyState
                        icon={<Award className="w-5 h-5" />}
                        title="No enrolled students in this class"
                        description="Students enrolled in your assigned class will appear here for score entry."
                      />
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                              <th className="py-2 pr-3">Student</th>
                              {activeComponents.map((comp) => (
                                <th key={comp.name} className="py-2 pr-3">
                                  {comp.name} ({comp.maxScore})
                                </th>
                              ))}
                              <th className="py-2 pr-3">Total / Grade</th>
                              <th className="py-2 pr-3">Teacher Remark</th>
                              <th className="py-2 pr-3">Status</th>
                              <th className="py-2">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EFEAE0]">
                            {scoreStudents.map((st) => {
                              const row = scoreInputs[st.id] || {
                                components: {},
                                teacherRemark: '',
                                status: 'draft' as const,
                              };
                              const total = activeComponents.reduce(
                                (sum, comp) => sum + (Number(row.components[comp.name]) || 0),
                                0
                              );
                              const preview = computePreviewGrade(total, gradingScales);
                              const isLocked = Boolean(selectedScoreTermObj?.isClosed);
                              const isPublished = row.status === 'published';

                              const saveStudentScore = async (publishNow: boolean) => {
                                const lockKey = `score-${st.id}`;
                                await runWithLock(lockKey, async () => {
                                  const [cid, sid] = scorePairKey.split(':').map(Number);
                                  const componentPayload: Record<string, number> = {};
                                  for (const comp of activeComponents) {
                                    componentPayload[comp.name] = Number(
                                      row.components[comp.name] || 0
                                    );
                                  }
                                  try {
                                    await apiFetch('/api/teacher/results', {
                                      method: 'POST',
                                      body: JSON.stringify({
                                        studentId: st.id,
                                        classId: cid,
                                        subjectId: sid,
                                        termId: Number(scoreTermId),
                                        componentScores: componentPayload,
                                        teacherRemark: row.teacherRemark || undefined,
                                        publishNow,
                                      }),
                                    });
                                    showSuccess(
                                      isPublished
                                        ? `Updated published result for ${st.firstName} ${st.lastName}.`
                                        : publishNow
                                          ? `Published result for ${st.firstName} ${st.lastName}. It is now visible on the student's dashboard.`
                                          : `Saved draft score for ${st.firstName} ${st.lastName}.`
                                    );
                                    await loadScoreSheet();
                                  } catch (err) {
                                    showError(err);
                                  }
                                });
                              };

                              return (
                                <tr key={st.id}>
                                  <td className="py-2.5 pr-3 font-medium text-[#0F213E]">
                                    {st.firstName} {st.lastName}{' '}
                                    <span className="font-mono text-[#64748B]">({st.studentCode})</span>
                                  </td>
                                  {activeComponents.map((comp) => (
                                    <td key={comp.name} className="py-2.5 pr-3">
                                      <input
                                        type="number"
                                        disabled={isLocked}
                                        min={0}
                                        max={comp.maxScore}
                                        value={row.components[comp.name] ?? '0'}
                                        onChange={(e) =>
                                          setScoreInputs((prev) => ({
                                            ...prev,
                                            [st.id]: {
                                              ...row,
                                              components: {
                                                ...row.components,
                                                [comp.name]: e.target.value,
                                              },
                                            },
                                          }))
                                        }
                                        className="w-16 px-2 py-1 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm disabled:opacity-60"
                                      />
                                    </td>
                                  ))}
                                  <td className="py-2.5 pr-3 font-mono font-semibold">
                                    {total} ({preview.grade})
                                  </td>
                                  <td className="py-2.5 pr-3">
                                    <input
                                      disabled={isLocked}
                                      placeholder="Teacher remark"
                                      value={row.teacherRemark}
                                      onChange={(e) =>
                                        setScoreInputs((prev) => ({
                                          ...prev,
                                          [st.id]: { ...row, teacherRemark: e.target.value },
                                        }))
                                      }
                                      className="w-36 px-2 py-1 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm disabled:opacity-60"
                                    />
                                  </td>
                                  <td className="py-2.5 pr-3">
                                    <span
                                      className={`px-2 py-0.5 rounded-sm font-semibold ${
                                        isPublished
                                          ? 'bg-[#ECFDF5] text-[#065F46]'
                                          : 'bg-[#F1F5F9] text-[#475569]'
                                      }`}
                                    >
                                      {isPublished ? 'Published' : 'Draft'}
                                    </span>
                                  </td>
                                  <td className="py-2.5">
                                    {!isLocked && (
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        {isPublished ? (
                                          <ActionButton
                                            variant="primary"
                                            size="sm"
                                            loading={isBusy(`score-${st.id}`)}
                                            loadingLabel="Updating..."
                                            onClick={() => void saveStudentScore(true)}
                                          >
                                            Update Result
                                          </ActionButton>
                                        ) : (
                                          <>
                                            <ActionButton
                                              variant="secondary"
                                              size="sm"
                                              loading={isBusy(`score-${st.id}`)}
                                              loadingLabel="Saving..."
                                              onClick={() => void saveStudentScore(false)}
                                            >
                                              Save Draft
                                            </ActionButton>
                                            <ActionButton
                                              variant="gold"
                                              size="sm"
                                              loading={isBusy(`score-${st.id}`)}
                                              loadingLabel="Publishing..."
                                              onClick={() => void saveStudentScore(true)}
                                            >
                                              Publish
                                            </ActionButton>
                                          </>
                                        )}
                                      </div>
                                    )}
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
                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
                          <History className="w-4 h-4 text-[#8A651D]" />
                          <span>Result Change History</span>
                        </h3>
                        <p className="text-xs text-[#64748B]">
                          Every draft save, publication, and post-publish score edit is recorded automatically.
                        </p>
                      </div>
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        icon={<RefreshCw className="w-3.5 h-3.5" />}
                        loading={isBusy('refresh-score-audit')}
                        loadingLabel="Refreshing..."
                        onClick={() =>
                          void runWithLock('refresh-score-audit', async () => {
                            await loadScoreSheet();
                          })
                        }
                      >
                        Refresh History
                      </ActionButton>
                    </div>

                    {resultAuditLogs.length === 0 ? (
                      <p className="text-xs text-[#64748B]">
                        No score edits or publications logged for this subject and term yet.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
                        {resultAuditLogs.map((log) => (
                          <div
                            key={log.id}
                            className="p-3 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md flex flex-wrap items-start justify-between gap-2"
                          >
                            <div className="space-y-0.5">
                              <span className="inline-block px-2 py-0.5 text-[11px] font-semibold bg-white border border-[#CBD5E1] text-[#0F213E] rounded-sm mr-2">
                                {formatAuditActionLabel(log.action)}
                              </span>
                              <span className="text-[#0F213E]">{log.details}</span>
                              {log.actorName && (
                                <p className="text-[11px] text-[#64748B]">
                                  By {log.actorName}
                                  {log.actorPortalId ? ` (${log.actorPortalId})` : ''}
                                </p>
                              )}
                            </div>
                            <span className="text-[11px] font-mono text-[#64748B] shrink-0">
                              {formatUtcToLagosDateTime(log.createdAt)} WAT
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TEACHING TIMETABLE (AUTO-GENERATED FROM PUBLISHED CLASS SHEETS) */}
              {activeTab === 'timetable' && (
                <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                        My Teaching Timetable
                      </h2>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        {(data.timetable || []).length} scheduled lesson
                        {(data.timetable || []).length === 1 ? '' : 's'} · Automatically synced from published class timetables
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        icon={<FileSpreadsheet className="w-3.5 h-3.5" />}
                        disabled={(data.timetable || []).length === 0}
                        loading={isBusy('export-teacher-timetable-xlsx')}
                        loadingLabel="Exporting..."
                        onClick={() =>
                          void runWithLock('export-teacher-timetable-xlsx', async () => {
                            try {
                              await downloadAuthenticatedFile(
                                '/api/teacher/timetable/export.xlsx',
                                token,
                                `dlight-teaching-timetable-${(data.profile?.teacherCode || 'staff').toLowerCase()}.xlsx`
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
                        disabled={(data.timetable || []).length === 0}
                        loading={isBusy('export-teacher-timetable-pdf')}
                        loadingLabel="Generating PDF..."
                        onClick={() =>
                          void runWithLock('export-teacher-timetable-pdf', async () => {
                            try {
                              await downloadTeacherTimetablePdf(
                                `${data.profile?.firstName || ''} ${data.profile?.lastName || ''}`.trim() ||
                                  'Teacher',
                                data.profile?.teacherCode || 'STAFF',
                                data.timetable || [],
                                data.timetableDays || []
                              );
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
                  <TeacherTimetableReadOnly
                    days={data.timetableDays || []}
                    slots={data.timetable || []}
                  />
                </div>
              )}

              {/* CLASS ANNOUNCEMENTS (STRICTLY ASSIGNED CLASSES), NOTIFICATIONS & DOCUMENTS */}
              {activeTab === 'notices' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
                    <div>
                      <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                        Post Class Announcement
                      </h2>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        Teachers may send announcements only to their assigned class(es).
                      </p>
                    </div>
                    <form
                      onSubmit={async (e: FormEvent) => {
                        e.preventDefault();
                        await runWithLock('post-notice', async () => {
                          try {
                            await apiFetch('/api/teacher/announcements', {
                              method: 'POST',
                              body: JSON.stringify({
                                targetClassIds: classNoticeForm.targetClassIds,
                                title: classNoticeForm.title,
                                summary: classNoticeForm.summary,
                                body: classNoticeForm.body,
                              }),
                            });
                            setClassNoticeForm((prev) => ({
                              ...prev,
                              title: '',
                              summary: '',
                              body: '',
                            }));
                            showSuccess('Posted announcement to selected assigned class(es).');
                            await loadDashboard();
                          } catch (err) {
                            showError(err);
                          }
                        });
                      }}
                      className="space-y-3"
                    >
                      <div className="p-3 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md space-y-1.5">
                        <p className="text-xs font-semibold text-[#0F213E]">
                          Select Assigned Class(es)
                        </p>
                        <div className="grid grid-cols-2 gap-1.5 text-xs">
                          {uniqueAssignedClasses.map((c) => (
                            <label key={c.classId} className="flex items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={classNoticeForm.targetClassIds.includes(c.classId)}
                                onChange={(e) =>
                                  setClassNoticeForm((prev) => ({
                                    ...prev,
                                    targetClassIds: e.target.checked
                                      ? [...prev.targetClassIds, c.classId]
                                      : prev.targetClassIds.filter((id) => id !== c.classId),
                                  }))
                                }
                              />
                              <span>{formatClassLabel(c.className, c.arm)}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                      <input
                        required
                        placeholder="Announcement Title"
                        value={classNoticeForm.title}
                        onChange={(e) =>
                          setClassNoticeForm({ ...classNoticeForm, title: e.target.value })
                        }
                        className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      />
                      <input
                        required
                        placeholder="Short Summary"
                        value={classNoticeForm.summary}
                        onChange={(e) =>
                          setClassNoticeForm({ ...classNoticeForm, summary: e.target.value })
                        }
                        className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      />
                      <textarea
                        required
                        rows={3}
                        placeholder="Class notice details..."
                        value={classNoticeForm.body}
                        onChange={(e) =>
                          setClassNoticeForm({ ...classNoticeForm, body: e.target.value })
                        }
                        className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      />
                      <ActionButton
                        type="submit"
                        variant="primary"
                        size="md"
                        loading={isBusy('post-notice')}
                        loadingLabel="Posting..."
                      >
                        Post to Assigned Class(es)
                      </ActionButton>
                    </form>
                  </div>

                  <div className="space-y-6">
                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                      <h2 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
                        <Bell className="w-4 h-4 text-[#8A651D]" />
                        <span>Notifications</span>
                      </h2>
                      {data.notifications.length === 0 ? (
                        <p className="text-sm text-[#64748B]">No notifications yet.</p>
                      ) : (
                        <div className="space-y-2 max-h-56 overflow-y-auto">
                          {data.notifications.map((n: any) => (
                            <div
                              key={n.id}
                              className={`border rounded-md p-3 text-xs ${
                                n.isRead
                                  ? 'border-[#EFEAE0] bg-white'
                                  : 'border-[#B58D3D] bg-[#FAF7F0]'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className="font-semibold text-[#0F213E]">{n.title}</p>
                                {!n.isRead && (
                                  <ActionButton
                                    variant="secondary"
                                    size="sm"
                                    loading={isBusy(`mark-read-${n.id}`)}
                                    loadingLabel="Saving..."
                                    onClick={() =>
                                      void runWithLock(`mark-read-${n.id}`, async () => {
                                        try {
                                          await apiFetch(`/api/portal/notifications/${n.id}/read`, {
                                            method: 'POST',
                                          });
                                          await loadDashboard();
                                        } catch (err) {
                                          showError(err);
                                        }
                                      })
                                    }
                                  >
                                    Mark read
                                  </ActionButton>
                                )}
                              </div>
                              <p className="text-[#475569] mt-0.5">{n.message}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                      <h2 className="font-serif text-lg font-semibold text-[#0F213E]">
                        School &amp; Staff Announcements
                      </h2>
                      {(data.announcements || []).length === 0 ? (
                        <p className="text-sm text-[#64748B]">No active announcements right now.</p>
                      ) : (
                        <div className="space-y-3 max-h-60 overflow-y-auto">
                          {(data.announcements || []).map((ann: any) => (
                            <div key={ann.id} className="border-b border-[#EFEAE0] pb-3 space-y-1.5 text-xs">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-semibold text-[#0F213E]">{ann.title}</p>
                                {ann.priority && ann.priority !== 'normal' && (
                                  <span className="px-1.5 py-0.5 text-[10px] font-semibold uppercase bg-[#0F213E] text-[#FAF7F0] rounded-sm">
                                    {ann.priority}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-[#64748B]">
                                {ann.category} · {ann.publishedAt}
                              </p>
                              {ann.imageUrl && (
                                <img
                                  src={ann.imageUrl}
                                  alt={ann.title}
                                  className="w-full max-h-40 object-cover rounded-sm border border-[#E4DFD5]"
                                />
                              )}
                              <p className="text-[#475569]">{ann.body}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
                      <h2 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[#8A651D]" />
                        <span>Teacher Resources &amp; Staff Documents</span>
                      </h2>
                      {(data.documents || []).length === 0 ? (
                        <p className="text-sm text-[#64748B]">No staff documents published yet.</p>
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
                              icon={<Download className="w-3 h-3" />}
                              loading={isBusy(`dl-doc-${doc.id}`)}
                              loadingLabel="Downloading..."
                              onClick={() =>
                                void runWithLock(`dl-doc-${doc.id}`, async () => {
                                  try {
                                    await downloadAuthenticatedFile(
                                      `/api/portal/documents/${doc.id}/download`,
                                      token,
                                      doc.pdfFilename || `${doc.slug}.pdf`
                                    );
                                  } catch (err) {
                                    showError(err);
                                  }
                                })
                              }
                            >
                              Download PDF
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

      <ConfirmModal
        isOpen={Boolean(confirmDeleteAssignment)}
        danger
        title="Delete Assignment"
        message={
          confirmDeleteAssignment
            ? `Delete "${confirmDeleteAssignment.title}" and remove it from student views? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete Assignment"
        loadingLabel="Deleting..."
        loading={isBusy('delete-assignment')}
        onCancel={() => setConfirmDeleteAssignment(null)}
        onConfirm={async () => {
          if (!confirmDeleteAssignment) return;
          await runWithLock('delete-assignment', async () => {
            try {
              await apiFetch(`/api/teacher/assignments/${confirmDeleteAssignment.id}`, {
                method: 'DELETE',
              });
              showSuccess('Deleted assignment.');
              setConfirmDeleteAssignment(null);
              await loadDashboard();
            } catch (err) {
              showError(err);
            }
          });
        }}
      />

      <ConfirmModal
        isOpen={confirmPublishAll}
        title="Publish All Draft Results"
        message="Students will immediately see all draft results for this class, subject, and term on their dashboard. You can still update scores afterward while the term stays open."
        confirmLabel="Publish Results Now"
        loadingLabel="Publishing results..."
        loading={isBusy('publish-all-results')}
        onCancel={() => setConfirmPublishAll(false)}
        onConfirm={async () => {
          await runWithLock('publish-all-results', async () => {
            const [cid, sid] = scorePairKey.split(':').map(Number);
            try {
              const res = await apiFetch<{ publishedCount: number }>(
                '/api/teacher/results/publish',
                {
                  method: 'POST',
                  body: JSON.stringify({
                    classId: cid,
                    subjectId: sid,
                    termId: Number(scoreTermId),
                  }),
                }
              );
              showSuccess(
                `Published ${res.publishedCount} result(s). Students can now view them on their dashboards.`
              );
              setConfirmPublishAll(false);
              await loadScoreSheet();
            } catch (err) {
              showError(err);
            }
          });
        }}
      />
    </PortalShell>
  );
}
