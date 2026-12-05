import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Award,
  CheckCircle2,
  History,
  MapPin,
  Plus,
  ShieldAlert,
  Sliders,
  Trash2,
} from 'lucide-react';
import { ActionButton, ConfirmModal, useAsyncLock } from '../../components/PortalUi';
import { CampusLocationPicker } from '../../components/CampusLocationPicker';
import { TimePicker12h } from '../../components/TimePicker12h';
import {
  ATTENDANCE_GRACE_PERIOD_MINUTES,
  evaluateAttendanceLateness,
  formatClassLabel,
} from '../../lib/academic-helpers';
import {
  formatHHMMTo12h,
  formatUtcToLagosDateTime,
  getLagosMonthString,
} from '../../lib/time-utils';

interface PanelCommonProps {
  apiFetch: <T>(url: string, options?: RequestInit) => Promise<T>;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
  onReload: () => Promise<void>;
}

// ============================================================================
// 1. STUDENT PROMOTION PANEL
// ============================================================================
export function PrincipalPromotionPanel({
  sessions,
  apiFetch,
  onSuccess,
  onError,
  onReload,
}: PanelCommonProps & {
  sessions: Array<{ id: number; name: string; isCurrent: boolean }>;
}) {
  const [fromSessionId, setFromSessionId] = useState<string>(() =>
    sessions.length > 0 ? String(sessions.find((s) => s.isCurrent)?.id ?? sessions[0].id) : ''
  );
  const [toSessionId, setToSessionId] = useState<string>(() =>
    sessions.length > 1 ? String(sessions[sessions.length - 1].id) : ''
  );
  const { isBusy, runWithLock } = useAsyncLock();
  const [previewData, setPreviewData] = useState<any>(null);
  const [decisions, setDecisions] = useState<
    Record<
      number,
      {
        action: 'promoted' | 'repeated' | 'demoted' | 'graduated';
        toClassId: string;
        notes: string;
      }
    >
  >({});
  const [runNotes, setRunNotes] = useState('');
  const [confirmExecuteOpen, setConfirmExecuteOpen] = useState(false);
  const [historyRuns, setHistoryRuns] = useState<any[]>([]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await apiFetch<{ runs: any[] }>('/api/principal/promotions/history');
      setHistoryRuns(res.runs || []);
    } catch {
      // ignore initial history errors
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  async function handlePreview() {
    if (!fromSessionId || !toSessionId) {
      onError(new Error('Select both source and destination sessions first.'));
      return;
    }
    await runWithLock('promo-preview', async () => {
      try {
        const data = await apiFetch<any>(
          `/api/principal/promotions/preview?fromSessionId=${fromSessionId}&toSessionId=${toSessionId}`
        );
        setPreviewData(data);
        const initial: Record<
          number,
          { action: 'promoted' | 'repeated' | 'demoted' | 'graduated'; toClassId: string; notes: string }
        > = {};
        for (const c of data.candidates || []) {
          initial[c.studentId] = {
            action: c.recommendedAction || 'promoted',
            toClassId: c.recommendedToClassId ? String(c.recommendedToClassId) : '',
            notes: '',
          };
        }
        setDecisions(initial);
      } catch (err) {
        onError(err);
      }
    });
  }

  async function handleExecute() {
    if (!previewData || previewData.alreadyExecuted || !previewData.candidates?.length) return;
    await runWithLock('promo-execute', async () => {
      try {
        const payloadDecisions = previewData.candidates.map((c: any) => {
          const d = decisions[c.studentId] || {
            action: c.recommendedAction,
            toClassId: c.recommendedToClassId ? String(c.recommendedToClassId) : '',
            notes: '',
          };
          return {
            studentId: c.studentId,
            action: d.action,
            toClassId: d.toClassId ? Number(d.toClassId) : null,
            notes: d.notes || undefined,
          };
        });

        const res = await apiFetch<{ processedCount: number }>('/api/principal/promotions/execute', {
          method: 'POST',
          body: JSON.stringify({
            fromSessionId: Number(fromSessionId),
            toSessionId: Number(toSessionId),
            notes: runNotes || undefined,
            decisions: payloadDecisions,
          }),
        });
        onSuccess(
          `Completed one-time session promotion for ${res.processedCount} student(s). Historical records remain preserved.`
        );
        setRunNotes('');
        setConfirmExecuteOpen(false);
        await Promise.all([loadHistory(), onReload(), handlePreview()]);
      } catch (err) {
        onError(err);
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl font-semibold text-[#0F213E] flex items-center gap-2">
              <ArrowUpRight className="w-5 h-5 text-[#8A651D]" />
              <span>Session-to-Session Student Promotion</span>
            </h2>
            <p className="text-xs text-[#64748B] mt-1">
              Runs strictly once per session transition. Review automatic placements, override individual decisions (promote, repeat, demote, or graduate), while preserving all past class, attendance, and result history.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-[#475569] mb-1">From Session</label>
            <select
              value={fromSessionId}
              onChange={(e) => {
                setFromSessionId(e.target.value);
                setPreviewData(null);
              }}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            >
              <option value="">Select Source Session...</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.isCurrent ? '(Current)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] mb-1">To New Session</label>
            <select
              value={toSessionId}
              onChange={(e) => {
                setToSessionId(e.target.value);
                setPreviewData(null);
              }}
              className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
            >
              <option value="">Select Destination Session...</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.isCurrent ? '(Current)' : ''}
                </option>
              ))}
            </select>
          </div>
          <ActionButton
            variant="primary"
            size="md"
            loading={isBusy('promo-preview')}
            loadingLabel="Preparing Preview..."
            onClick={handlePreview}
          >
            Preview Promotion List
          </ActionButton>
        </div>

        {sessions.length < 2 && (
          <p className="text-xs text-[#8A651D] bg-[#FAF7F0] border border-[#E4DFD5] p-3 rounded-md">
            Create the destination academic session under &ldquo;Sessions &amp; Timetables&rdquo; before previewing a session-to-session promotion.
          </p>
        )}

        {previewData && previewData.alreadyExecuted && (
          <div className="space-y-3 pt-3 border-t border-[#E4DFD5]">
            <div className="bg-[#FEF3C7] border border-[#FCD34D] text-[#92400E] px-4 py-3 rounded-md text-xs font-medium">
              Transition {previewData.fromSession?.name} &rarr; {previewData.toSession?.name} was already executed on{' '}
              {String(previewData.run?.createdAt).slice(0, 10)}. Repeated promotion for this transition is locked.
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                    <th className="py-2 pr-3">Student</th>
                    <th className="py-2 pr-3">Decision</th>
                    <th className="py-2 pr-3">Override</th>
                    <th className="py-2">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {(previewData.records || []).map((rec: any) => (
                    <tr key={rec.id}>
                      <td className="py-2 pr-3 font-medium">
                        {rec.studentName} ({rec.studentCode})
                      </td>
                      <td className="py-2 pr-3 capitalize font-semibold">{rec.action}</td>
                      <td className="py-2 pr-3">{rec.isOverridden ? 'Principal Override' : 'Automatic'}</td>
                      <td className="py-2 text-[#64748B]">{rec.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {previewData && !previewData.alreadyExecuted && (
          <div className="space-y-4 pt-3 border-t border-[#E4DFD5]">
            {previewData.candidates.length === 0 ? (
              <p className="text-sm text-[#64748B]">No active students eligible for promotion.</p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                        <th className="py-2 pr-3">Student</th>
                        <th className="py-2 pr-3">Current Class</th>
                        <th className="py-2 pr-3">Session Avg</th>
                        <th className="py-2 pr-3">Action (Override)</th>
                        <th className="py-2 pr-3">Target Class</th>
                        <th className="py-2">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE0]">
                      {previewData.candidates.map((c: any) => {
                        const d = decisions[c.studentId] || {
                          action: c.recommendedAction,
                          toClassId: c.recommendedToClassId ? String(c.recommendedToClassId) : '',
                          notes: '',
                        };
                        return (
                          <tr key={c.studentId}>
                            <td className="py-2 pr-3 font-medium text-[#0F213E]">
                              {c.fullName}{' '}
                              <span className="font-mono text-[#64748B]">({c.studentCode})</span>
                            </td>
                            <td className="py-2 pr-3">{c.fromClassLabel}</td>
                            <td className="py-2 pr-3 tabular-nums font-semibold">
                              {c.averageScore !== null ? `${c.averageScore}%` : '—'}
                            </td>
                            <td className="py-2 pr-3">
                              <select
                                value={d.action}
                                onChange={(e) => {
                                  const nextAction = e.target.value as
                                    | 'promoted'
                                    | 'repeated'
                                    | 'demoted'
                                    | 'graduated';
                                  setDecisions((prev) => ({
                                    ...prev,
                                    [c.studentId]: {
                                      ...d,
                                      action: nextAction,
                                      toClassId:
                                        nextAction === 'repeated'
                                          ? c.fromClassId
                                            ? String(c.fromClassId)
                                            : ''
                                          : nextAction === 'graduated'
                                            ? ''
                                            : d.toClassId,
                                    },
                                  }));
                                }}
                                className="px-2 py-1 border border-[#CBD5E1] rounded-sm bg-[#FAF7F0]"
                              >
                                <option value="promoted">Promote</option>
                                <option value="repeated">Repeat Class</option>
                                <option value="demoted">Demote</option>
                                <option value="graduated">Graduate (SS3)</option>
                              </select>
                            </td>
                            <td className="py-2 pr-3">
                              {d.action === 'graduated' ? (
                                <span className="text-[#065F46] font-semibold">Alumni / Graduated</span>
                              ) : d.action === 'repeated' ? (
                                <span className="text-[#64748B]">{c.fromClassLabel}</span>
                              ) : (
                                <select
                                  value={d.toClassId}
                                  onChange={(e) =>
                                    setDecisions((prev) => ({
                                      ...prev,
                                      [c.studentId]: { ...d, toClassId: e.target.value },
                                    }))
                                  }
                                  className="px-2 py-1 border border-[#CBD5E1] rounded-sm bg-[#FAF7F0]"
                                >
                                  <option value="">Select Class...</option>
                                  {(previewData.classes || []).map((cls: any) => (
                                    <option key={cls.id} value={cls.id}>
                                      {formatClassLabel(cls.name, cls.arm)}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </td>
                            <td className="py-2">
                              <input
                                placeholder="Reason if overridden"
                                value={d.notes}
                                onChange={(e) =>
                                  setDecisions((prev) => ({
                                    ...prev,
                                    [c.studentId]: { ...d, notes: e.target.value },
                                  }))
                                }
                                className="px-2 py-1 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm w-40"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <input
                    placeholder="Optional audit note for this promotion run..."
                    value={runNotes}
                    onChange={(e) => setRunNotes(e.target.value)}
                    className="flex-1 min-w-[240px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  />
                  <ActionButton
                    variant="gold"
                    size="md"
                    loading={isBusy('promo-execute')}
                    loadingLabel="Executing Promotion..."
                    onClick={() => setConfirmExecuteOpen(true)}
                  >
                    Execute Promotion ({previewData.candidates.length} Students)
                  </ActionButton>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Audit History */}
      <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
        <h3 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
          <History className="w-4 h-4 text-[#8A651D]" />
          <span>Promotion Audit History ({historyRuns.length})</span>
        </h3>
        {historyRuns.length === 0 ? (
          <p className="text-sm text-[#64748B]">No academic promotion transitions executed yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Transition</th>
                  <th className="py-2 pr-3">Processed</th>
                  <th className="py-2">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEAE0]">
                {historyRuns.map((run) => (
                  <tr key={run.id}>
                    <td className="py-2 pr-3 font-mono">{String(run.createdAt).slice(0, 10)}</td>
                    <td className="py-2 pr-3 font-semibold text-[#0F213E]">
                      {run.fromSessionName} &rarr; {run.toSessionName}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{run.totalProcessed} student(s)</td>
                    <td className="py-2 text-[#64748B]">{run.notes || 'Completed cleanly'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={confirmExecuteOpen}
        title="Confirm Session Promotion"
        message={
          previewData
            ? `Run the one-time promotion for ${previewData.candidates.length} student(s) from ${previewData.fromSession?.name || 'source'} to ${previewData.toSession?.name || 'destination'}? Historical results and attendance remain preserved, but this transition cannot be re-run.`
            : ''
        }
        confirmLabel="Execute Promotion"
        loadingLabel="Executing..."
        loading={isBusy('promo-execute')}
        onCancel={() => setConfirmExecuteOpen(false)}
        onConfirm={handleExecute}
      />
    </div>
  );
}

// ============================================================================
// 2. GRADING SCALE & ASSESSMENT STRUCTURE CONFIG
// ============================================================================
export function PrincipalGradingConfigPanel({
  initialScales,
  initialComponents,
  apiFetch,
  onSuccess,
  onError,
  onReload,
}: PanelCommonProps & {
  initialScales: Array<{ grade: string; minScore: number; maxScore: number; remark: string }>;
  initialComponents: Array<{ name: string; maxScore: number }>;
}) {
  const { isBusy, runWithLock } = useAsyncLock();
  const [bands, setBands] = useState(
    initialScales.length > 0
      ? initialScales.map((b) => ({
          grade: b.grade,
          minScore: String(b.minScore),
          maxScore: String(b.maxScore),
          remark: b.remark,
        }))
      : [
          { grade: 'A', minScore: '70', maxScore: '100', remark: 'Excellent' },
          { grade: 'B', minScore: '60', maxScore: '69', remark: 'Very Good' },
          { grade: 'C', minScore: '50', maxScore: '59', remark: 'Good' },
          { grade: 'D', minScore: '45', maxScore: '49', remark: 'Fair' },
          { grade: 'E', minScore: '40', maxScore: '44', remark: 'Pass' },
          { grade: 'F', minScore: '0', maxScore: '39', remark: 'Fail' },
        ]
  );

  const [components, setComponents] = useState(
    initialComponents.length > 0
      ? initialComponents.map((c) => ({ name: c.name, maxScore: String(c.maxScore) }))
      : [
          { name: 'Class Test', maxScore: '10' },
          { name: 'CA', maxScore: '20' },
          { name: 'Examination', maxScore: '70' },
        ]
  );

  useEffect(() => {
    if (initialScales.length > 0) {
      setBands(
        initialScales.map((b) => ({
          grade: b.grade,
          minScore: String(b.minScore),
          maxScore: String(b.maxScore),
          remark: b.remark,
        }))
      );
    }
  }, [initialScales]);

  useEffect(() => {
    if (initialComponents.length > 0) {
      setComponents(
        initialComponents.map((c) => ({ name: c.name, maxScore: String(c.maxScore) }))
      );
    }
  }, [initialComponents]);

  const componentSum = components.reduce((s, c) => s + (Number(c.maxScore) || 0), 0);

  async function saveGrading(e: FormEvent) {
    e.preventDefault();
    await runWithLock('save-grading', async () => {
      try {
        await apiFetch('/api/principal/grading-scale', {
          method: 'PUT',
          body: JSON.stringify({
            bands: bands.map((b) => ({
              grade: b.grade.trim(),
              minScore: Number(b.minScore),
              maxScore: Number(b.maxScore),
              remark: b.remark.trim(),
            })),
          }),
        });
        onSuccess('Saved grading boundaries (previously published results keep their original snapshot).');
        await onReload();
      } catch (err) {
        onError(err);
      }
    });
  }

  async function saveComponents(e: FormEvent) {
    e.preventDefault();
    await runWithLock('save-components', async () => {
      try {
        await apiFetch('/api/principal/assessment-structure', {
          method: 'PUT',
          body: JSON.stringify({
            components: components.map((c) => ({
              name: c.name.trim(),
              maxScore: Number(c.maxScore),
            })),
          }),
        });
        onSuccess('Saved assessment structure (Total = 100%).');
        await onReload();
      } catch (err) {
        onError(err);
      }
    });
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Grading Boundaries */}
      <form onSubmit={saveGrading} className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
              <Award className="w-4 h-4 text-[#8A651D]" />
              <span>Grading Boundaries (0–100)</span>
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Must cover 0 to 100 without overlaps or gaps. Previously published report cards stay locked to their original snapshot.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setBands((prev) => [...prev, { grade: '', minScore: '0', maxScore: '0', remark: '' }])
            }
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F213E] border border-[#CBD5E1] px-2.5 py-1 rounded-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Band</span>
          </button>
        </div>

        <div className="space-y-2">
          {bands.map((b, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs">
              <input
                required
                placeholder="Grade"
                value={b.grade}
                onChange={(e) =>
                  setBands((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, grade: e.target.value } : row))
                  )
                }
                className="col-span-2 px-2 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm font-semibold"
              />
              <input
                type="number"
                required
                min={0}
                max={100}
                value={b.minScore}
                onChange={(e) =>
                  setBands((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, minScore: e.target.value } : row))
                  )
                }
                className="col-span-2 px-2 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
              />
              <input
                type="number"
                required
                min={0}
                max={100}
                value={b.maxScore}
                onChange={(e) =>
                  setBands((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, maxScore: e.target.value } : row))
                  )
                }
                className="col-span-2 px-2 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
              />
              <input
                required
                placeholder="Remark"
                value={b.remark}
                onChange={(e) =>
                  setBands((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, remark: e.target.value } : row))
                  )
                }
                className="col-span-5 px-2 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
              />
              <button
                type="button"
                onClick={() => setBands((prev) => prev.filter((_, i) => i !== idx))}
                className="col-span-1 text-[#991B1B] p-1"
                title="Remove band"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        <ActionButton
          type="submit"
          variant="primary"
          size="sm"
          loading={isBusy('save-grading')}
          loadingLabel="Saving..."
        >
          Save Grading Scale
        </ActionButton>
      </form>

      {/* Assessment Structure */}
      <form onSubmit={saveComponents} className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#8A651D]" />
              <span>Assessment Structure</span>
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Define score components used by teachers during result entry. Total must equal 100.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setComponents((prev) => [...prev, { name: '', maxScore: '10' }])}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F213E] border border-[#CBD5E1] px-2.5 py-1 rounded-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Component</span>
          </button>
        </div>

        <div className="space-y-2">
          {components.map((c, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs">
              <input
                required
                placeholder="Component Name (e.g. Class Test)"
                value={c.name}
                onChange={(e) =>
                  setComponents((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                  )
                }
                className="col-span-7 px-2.5 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
              />
              <input
                type="number"
                required
                min={1}
                max={100}
                value={c.maxScore}
                onChange={(e) =>
                  setComponents((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, maxScore: e.target.value } : row))
                  )
                }
                className="col-span-4 px-2.5 py-1.5 bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
              />
              <button
                type="button"
                onClick={() => setComponents((prev) => prev.filter((_, i) => i !== idx))}
                className="col-span-1 text-[#991B1B] p-1"
                title="Remove component"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between pt-2">
          <span
            className={`text-xs font-semibold ${
              componentSum === 100 ? 'text-[#065F46]' : 'text-[#991B1B]'
            }`}
          >
            Total Weight: {componentSum} / 100
          </span>
          <ActionButton
            type="submit"
            variant="primary"
            size="sm"
            disabled={componentSum !== 100}
            loading={isBusy('save-components')}
            loadingLabel="Saving..."
          >
            Save Assessment Structure
          </ActionButton>
        </div>
      </form>
    </div>
  );
}

// ============================================================================
// 3. TEACHER GPS GEOFENCE SETTINGS & MONTHLY REPORT PANEL
// ============================================================================
export function PrincipalGeofenceReportPanel({
  apiFetch,
  onSuccess,
  onError,
}: Omit<PanelCommonProps, 'onReload'>) {
  const { isBusy, runWithLock } = useAsyncLock();
  const [month, setMonth] = useState(() => getLagosMonthString());
  const [geoForm, setGeoForm] = useState({
    latitude: '7.1608',
    longitude: '3.35',
    radiusMeters: '250',
    resumptionTime: '07:45',
    closingTime: '15:30',
  });
  const [savedCoords, setSavedCoords] = useState<{ latitude: number; longitude: number } | null>(
    null
  );
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [report, setReport] = useState<any>(null);

  const loadGeoAndReport = useCallback(async () => {
    try {
      const [geoRes, repRes] = await Promise.all([
        apiFetch<any>('/api/principal/geofence'),
        apiFetch<any>(`/api/principal/teacher-attendance-report?month=${month}`),
      ]);
      if (geoRes) {
        const lat = Number(geoRes.latitude ?? 7.1608);
        const lng = Number(geoRes.longitude ?? 3.35);
        setGeoForm({
          latitude: String(lat),
          longitude: String(lng),
          radiusMeters: String(geoRes.radiusMeters ?? 250),
          resumptionTime: geoRes.resumptionTime || '07:45',
          closingTime: geoRes.closingTime || '15:30',
        });
        setSavedCoords({ latitude: lat, longitude: lng });
        setLastSavedAt(geoRes.updatedAt || null);
      }
      setReport(repRes);
    } catch (err) {
      onError(err);
    }
  }, [apiFetch, month, onError]);

  useEffect(() => {
    void loadGeoAndReport();
  }, [loadGeoAndReport]);

  const handleMapCoordinateChange = useCallback((lat: number, lng: number) => {
    setGeoForm((prev) => ({
      ...prev,
      latitude: String(lat),
      longitude: String(lng),
    }));
  }, []);

  async function saveGeofence(e: FormEvent) {
    e.preventDefault();
    const lat = Number(geoForm.latitude);
    const lng = Number(geoForm.longitude);
    const radius = Math.round(Number(geoForm.radiusMeters));

    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      onError(new Error('Please select a valid school location on the map or enter valid coordinates.'));
      return;
    }
    if (!Number.isInteger(radius) || radius < 20 || radius > 5000) {
      onError(new Error('Permitted geofence radius must be between 20m and 5000m.'));
      return;
    }

    await runWithLock('save-geofence', async () => {
      try {
        const updated = await apiFetch<any>('/api/principal/geofence', {
          method: 'PUT',
          body: JSON.stringify({
            latitude: lat,
            longitude: lng,
            radiusMeters: radius,
            resumptionTime: geoForm.resumptionTime,
            closingTime: geoForm.closingTime,
          }),
        });
        setSavedCoords({ latitude: updated.latitude ?? lat, longitude: updated.longitude ?? lng });
        setLastSavedAt(updated.updatedAt || new Date().toISOString());
        onSuccess(
          `Confirmed & saved school GPS location (${lat.toFixed(6)}, ${lng.toFixed(6)}), ${radius}m radius, hours ${formatHHMMTo12h(geoForm.resumptionTime)} – ${formatHHMMTo12h(geoForm.closingTime)} WAT (15-min grace until ${formatHHMMTo12h(updated.graceCutoffTime || graceCutoff)}).`
        );
        await loadGeoAndReport();
      } catch (err) {
        onError(err);
      }
    });
  }

  const numericLat = Number.isFinite(Number(geoForm.latitude)) ? Number(geoForm.latitude) : 7.1608;
  const numericLng = Number.isFinite(Number(geoForm.longitude)) ? Number(geoForm.longitude) : 3.35;
  const numericRadius = Number.isFinite(Number(geoForm.radiusMeters))
    ? Math.max(20, Math.min(5000, Math.round(Number(geoForm.radiusMeters))))
    : 250;
  const { graceCutoffHHMM: graceCutoff } = evaluateAttendanceLateness(
    geoForm.resumptionTime || '07:45',
    geoForm.resumptionTime || '07:45',
    ATTENDANCE_GRACE_PERIOD_MINUTES
  );

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-serif text-lg font-semibold text-[#0F213E] flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#8A651D]" />
              <span>School Campus GPS Location &amp; Attendance Rules</span>
            </h2>
            <p className="text-xs text-[#64748B] mt-1">
              Search for the school or click and drag the pin on Google Maps to set the exact campus
              coordinates used for teacher GPS check-in and check-out (Nigeria Time · WAT).
            </p>
          </div>
          {lastSavedAt && (
            <span className="text-[11px] font-mono text-[#64748B] bg-[#FAF7F0] border border-[#E4DFD5] px-2.5 py-1 rounded-md">
              Last saved: {formatUtcToLagosDateTime(lastSavedAt)} WAT
            </span>
          )}
        </div>

        <CampusLocationPicker
          latitude={numericLat}
          longitude={numericLng}
          radiusMeters={numericRadius}
          savedLatitude={savedCoords?.latitude ?? null}
          savedLongitude={savedCoords?.longitude ?? null}
          onChangeCoordinates={handleMapCoordinateChange}
        />

        <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3.5 text-xs text-[#475569] flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-[#8A651D] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p>
              <strong>Attendance Hours &amp; Grace Rule (Africa/Lagos · WAT):</strong> Resumption is{' '}
              <span className="font-mono font-semibold text-[#0F213E]">
                {formatHHMMTo12h(geoForm.resumptionTime || '07:45')}
              </span>{' '}
              and closing is{' '}
              <span className="font-mono font-semibold text-[#0F213E]">
                {formatHHMMTo12h(geoForm.closingTime || '15:30')}
              </span>{' '}
              with an exact <strong>15-minute grace period</strong> (on time through{' '}
              <span className="font-mono font-semibold text-[#0F213E]">
                {formatHHMMTo12h(graceCutoff)}
              </span>
              ). Teachers can always check in after {formatHHMMTo12h(graceCutoff)}, and the server
              automatically marks those check-ins as <strong>Late</strong>.
            </p>
            <p className="text-[#64748B]">
              GPS verification against the saved campus location is required on both check-in and
              check-out. Shifts crossing midnight remain active so teachers can check out cleanly.
            </p>
          </div>
        </div>

        <form onSubmit={saveGeofence} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">Campus Latitude</label>
              <input
                type="number"
                step="any"
                required
                value={geoForm.latitude}
                onChange={(e) => setGeoForm({ ...geoForm, latitude: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">Campus Longitude</label>
              <input
                type="number"
                step="any"
                required
                value={geoForm.longitude}
                onChange={(e) => setGeoForm({ ...geoForm, longitude: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] mb-1">Permitted Radius (m)</label>
              <input
                type="number"
                min={20}
                max={5000}
                required
                value={geoForm.radiusMeters}
                onChange={(e) => setGeoForm({ ...geoForm, radiusMeters: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3">
              <label className="block text-xs font-semibold text-[#0F213E] mb-1.5">
                Official Resumption Time (AM / PM)
              </label>
              <TimePicker12h
                ariaLabel="Official resumption time"
                value={geoForm.resumptionTime}
                onChange={(val) => setGeoForm({ ...geoForm, resumptionTime: val })}
              />
              <p className="text-[11px] text-[#64748B] mt-1.5">
                Selected: <strong className="text-[#0F213E]">{formatHHMMTo12h(geoForm.resumptionTime)}</strong>{' '}
                · Grace ends <strong className="text-[#0F213E]">{formatHHMMTo12h(graceCutoff)}</strong>
              </p>
            </div>

            <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3">
              <label className="block text-xs font-semibold text-[#0F213E] mb-1.5">
                Official Closing Time (AM / PM)
              </label>
              <TimePicker12h
                ariaLabel="Official closing time"
                value={geoForm.closingTime}
                onChange={(val) => setGeoForm({ ...geoForm, closingTime: val })}
              />
              <p className="text-[11px] text-[#64748B] mt-1.5">
                Selected: <strong className="text-[#0F213E]">{formatHHMMTo12h(geoForm.closingTime)}</strong> WAT
              </p>
            </div>

            <div className="flex md:justify-end">
              <ActionButton
                type="submit"
                variant="primary"
                size="md"
                loading={isBusy('save-geofence')}
                loadingLabel="Saving location..."
                icon={<CheckCircle2 className="w-4 h-4" />}
                className="w-full md:w-auto"
              >
                Confirm &amp; Save Location
              </ActionButton>
            </div>
          </div>
        </form>
      </div>

      {/* Monthly Report & Attempt Log */}
      {report && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
                Monthly Teacher Attendance Summary
              </h3>
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="px-2.5 py-1 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
              />
            </div>
            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                    <th className="py-2 pr-3">Teacher</th>
                    <th className="py-2 pr-3">Present</th>
                    <th className="py-2 pr-3">On-Time</th>
                    <th className="py-2 pr-3">Late</th>
                    <th className="py-2">Checked Out</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {(report.monthlySummary || []).map((row: any) => (
                    <tr key={row.teacherId}>
                      <td className="py-2 pr-3 font-medium">
                        {row.teacherName} ({row.teacherCode})
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{row.daysPresent}</td>
                      <td className="py-2 pr-3 tabular-nums text-[#065F46]">{row.onTimeDays}</td>
                      <td className="py-2 pr-3 tabular-nums text-[#991B1B]">
                        {row.lateDays} ({row.totalLateMinutes}m)
                      </td>
                      <td className="py-2 tabular-nums">{row.checkedOutDays}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3">
            <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
              GPS Check-In / Out Audit Attempts ({(report.attempts || []).length})
            </h3>
            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              {(report.attempts || []).length === 0 ? (
                <p className="text-xs text-[#64748B]">No GPS verification attempts recorded yet.</p>
              ) : (
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                      <th className="py-2 pr-3">Teacher</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Dist.</th>
                      <th className="py-2 pr-3">Outcome</th>
                      <th className="py-2">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0]">
                    {report.attempts.map((a: any) => (
                      <tr key={a.id}>
                        <td className="py-2 pr-3 font-medium">
                          <p>{a.teacherName}</p>
                          <p className="text-[10px] font-mono text-[#64748B]">
                            {a.createdAt ? `${formatUtcToLagosDateTime(a.createdAt)} WAT` : a.date}
                          </p>
                        </td>
                        <td className="py-2 pr-3 capitalize">{a.attemptType.replace('_', ' ')}</td>
                        <td className="py-2 pr-3 font-mono">
                          {a.distanceMeters !== null ? `${a.distanceMeters}m` : '—'}
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`px-1.5 py-0.5 rounded-sm font-semibold ${
                              a.outcome === 'accepted'
                                ? 'bg-[#ECFDF5] text-[#065F46]'
                                : 'bg-[#FEF2F2] text-[#991B1B]'
                            }`}
                          >
                            {a.outcome}
                          </span>
                        </td>
                        <td className="py-2 text-[#64748B]">{a.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 4. HISTORICAL ACADEMIC RECORDS VIEWER
// ============================================================================
export function PrincipalHistoricalRecordsPanel({
  sessions,
  terms,
  classes,
  apiFetch,
  onError,
}: {
  sessions: Array<{ id: number; name: string }>;
  terms: Array<{ id: number; sessionId: number; name: string; isClosed?: boolean }>;
  classes: Array<{ id: number; name: string; arm: string }>;
  apiFetch: <T>(url: string, options?: RequestInit) => Promise<T>;
  onError: (err: unknown) => void;
}) {
  const { isBusy, runWithLock } = useAsyncLock();
  const [sessionId, setSessionId] = useState('');
  const [termId, setTermId] = useState('');
  const [classId, setClassId] = useState('');
  const [data, setData] = useState<{ results: any[]; attendanceSummary: any[] } | null>(null);

  async function fetchRecords() {
    await runWithLock('load-archive', async () => {
      try {
        const qs = new URLSearchParams();
        if (sessionId) qs.set('sessionId', sessionId);
        if (termId) qs.set('termId', termId);
        if (classId) qs.set('classId', classId);
        const res = await apiFetch<{ results: any[]; attendanceSummary: any[] }>(
          `/api/principal/historical-records?${qs.toString()}`
        );
        setData(res);
      } catch (err) {
        onError(err);
      }
    });
  }

  return (
    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-4">
      <div>
        <h2 className="font-serif text-xl font-semibold text-[#0F213E] flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-[#8A651D]" />
          <span>Historical Academic Records Archive</span>
        </h2>
        <p className="text-xs text-[#64748B] mt-1">
          Inspect preserved results and attendance across all academic sessions and closed terms.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <select
          value={sessionId}
          onChange={(e) => {
            setSessionId(e.target.value);
            setTermId('');
          }}
          className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
        >
          <option value="">All Academic Sessions</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          value={termId}
          onChange={(e) => setTermId(e.target.value)}
          className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
        >
          <option value="">All Terms</option>
          {terms
            .filter((t) => !sessionId || t.sessionId === Number(sessionId))
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} {t.isClosed ? '(Closed)' : ''}
              </option>
            ))}
        </select>
        <select
          value={classId}
          onChange={(e) => setClassId(e.target.value)}
          className="px-3 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
        >
          <option value="">All Classes</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {formatClassLabel(c.name, c.arm)}
            </option>
          ))}
        </select>
        <ActionButton
          variant="primary"
          size="md"
          loading={isBusy('load-archive')}
          loadingLabel="Loading archive..."
          onClick={fetchRecords}
        >
          Load Historical Archive
        </ActionButton>
      </div>

      {data && (
        <div className="space-y-4 pt-2">
          {data.attendanceSummary.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {data.attendanceSummary.map((att) => (
                <div key={att.classId} className="p-3 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md text-xs">
                  <p className="font-semibold text-[#0F213E]">
                    {formatClassLabel(att.className, att.arm)}
                  </p>
                  <p className="text-[#475569] mt-1">
                    Present: {att.present} · Late: {att.late} · Absent: {att.absent}
                  </p>
                </div>
              ))}
            </div>
          )}

          {data.results.length === 0 ? (
            <p className="text-sm text-[#64748B]">No historical result records matched your filters.</p>
          ) : (
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                    <th className="py-2 pr-3">Session / Term</th>
                    <th className="py-2 pr-3">Student</th>
                    <th className="py-2 pr-3">Class</th>
                    <th className="py-2 pr-3">Subject</th>
                    <th className="py-2 pr-3">Score</th>
                    <th className="py-2 pr-3">Grade</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {data.results.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3">
                        {r.sessionName} · {r.termName}
                      </td>
                      <td className="py-2 pr-3 font-medium">
                        {r.studentName} ({r.studentCode})
                      </td>
                      <td className="py-2 pr-3">
                        {formatClassLabel(r.className, r.arm)}
                      </td>
                      <td className="py-2 pr-3">{r.subjectName}</td>
                      <td className="py-2 pr-3 font-mono font-semibold">{r.totalScore}</td>
                      <td className="py-2 pr-3 font-semibold">{r.grade}</td>
                      <td className="py-2 capitalize">
                        {r.status === 'approved' ? 'published' : r.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
