import { useMemo, useState } from 'react';
import { Award, Download, Eye, FileText, Search, X } from 'lucide-react';
import { ActionButton, EmptyState, useAsyncLock } from '../../components/PortalUi';
import { formatClassLabel } from '../../lib/academic-helpers';
import { generateReportCardPdf, ReportCardPdfInput } from '../../lib/reportCardPdf';

interface PrincipalResultRow {
  id: number;
  studentId: number;
  studentCode: string;
  studentName: string;
  classId: number;
  className: string;
  arm: string;
  subjectName: string;
  termId: number;
  termName: string;
  sessionName: string;
  totalScore: number;
  principalRemark?: string | null;
  status?: string | null;
  isApproved?: boolean;
}

interface PrincipalReportCardDetail extends ReportCardPdfInput {
  studentId: number;
  termId: number;
  publishedCount: number;
  draftCount: number;
}

interface PrincipalReportCardsPanelProps {
  resultsList: PrincipalResultRow[];
  terms: Array<{ id: number; name: string; isCurrent: boolean }>;
  classes: Array<{ id: number; name: string; arm: string }>;
  apiFetch: <T = any>(url: string, options?: RequestInit) => Promise<T>;
  onSuccess: (message: string) => void;
  onError: (err: unknown) => void;
  onReload: () => Promise<void>;
}

function parseCompScores(json?: string | null): Record<string, number> {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function PrincipalReportCardsPanel({
  resultsList,
  terms,
  classes,
  apiFetch,
  onSuccess,
  onError,
  onReload,
}: PrincipalReportCardsPanelProps) {
  const { isBusy, runWithLock } = useAsyncLock();
  const [termFilter, setTermFilter] = useState<string>('all');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [includeDrafts, setIncludeDrafts] = useState(true);
  const [previewCard, setPreviewCard] = useState<PrincipalReportCardDetail | null>(null);
  const [remarkDraft, setRemarkDraft] = useState('');

  const groupedCards = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        studentId: number;
        studentName: string;
        studentCode: string;
        classId: number;
        className: string;
        arm: string;
        termId: number;
        termName: string;
        sessionName: string;
        subjectCount: number;
        publishedCount: number;
        draftCount: number;
        totalScoreSum: number;
        averageScore: number;
        principalRemark: string | null;
      }
    >();

    for (const row of resultsList) {
      const key = `${row.studentId}::${row.termId}`;
      const isPub = row.status === 'published' || row.status === 'approved' || Boolean(row.isApproved);
      const existing = map.get(key) ?? {
        key,
        studentId: row.studentId,
        studentName: row.studentName,
        studentCode: row.studentCode,
        classId: row.classId,
        className: row.className,
        arm: row.arm,
        termId: row.termId,
        termName: row.termName,
        sessionName: row.sessionName,
        subjectCount: 0,
        publishedCount: 0,
        draftCount: 0,
        totalScoreSum: 0,
        averageScore: 0,
        principalRemark: null,
      };
      existing.subjectCount += 1;
      if (isPub) existing.publishedCount += 1;
      else existing.draftCount += 1;
      existing.totalScoreSum += Number(row.totalScore || 0);
      if (!existing.principalRemark && row.principalRemark && row.principalRemark.trim()) {
        existing.principalRemark = row.principalRemark.trim();
      }
      map.set(key, existing);
    }

    return Array.from(map.values())
      .map((item) => ({
        ...item,
        averageScore:
          item.subjectCount > 0
            ? Math.round((item.totalScoreSum / item.subjectCount) * 10) / 10
            : 0,
      }))
      .sort((a, b) => b.termId - a.termId || a.studentName.localeCompare(b.studentName));
  }, [resultsList]);

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return groupedCards.filter((card) => {
      if (termFilter !== 'all' && String(card.termId) !== termFilter) return false;
      if (classFilter !== 'all' && String(card.classId) !== classFilter) return false;
      if (
        q &&
        !card.studentName.toLowerCase().includes(q) &&
        !card.studentCode.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [groupedCards, termFilter, classFilter, searchQuery]);

  async function fetchReportCard(studentId: number, termId: number, draftsFlag: boolean) {
    const res = await apiFetch<{ reportCard: PrincipalReportCardDetail }>(
      `/api/principal/report-cards/${studentId}/${termId}?includeDrafts=${draftsFlag ? 'true' : 'false'}`
    );
    return res.reportCard;
  }

  async function handleOpenPreview(studentId: number, termId: number) {
    await runWithLock(`preview-${studentId}-${termId}`, async () => {
      try {
        const card = await fetchReportCard(studentId, termId, includeDrafts);
        setPreviewCard(card);
        setRemarkDraft(card.principalRemark || '');
      } catch (err) {
        onError(err);
      }
    });
  }

  async function handleDownloadRowPdf(studentId: number, termId: number) {
    await runWithLock(`pdf-${studentId}-${termId}`, async () => {
      try {
        const card = await fetchReportCard(studentId, termId, includeDrafts);
        await generateReportCardPdf(card);
        onSuccess(`Downloaded report card PDF for ${card.studentName} (${card.termName}).`);
      } catch (err) {
        onError(err);
      }
    });
  }

  async function handleSaveRemark() {
    if (!previewCard) return;
    await runWithLock(`save-remark-${previewCard.studentId}-${previewCard.termId}`, async () => {
      try {
        const res = await apiFetch<{ message: string; reportCard: PrincipalReportCardDetail }>(
          `/api/principal/report-cards/${previewCard.studentId}/${previewCard.termId}/remark`,
          {
            method: 'PUT',
            body: JSON.stringify({ principalRemark: remarkDraft }),
          }
        );
        setPreviewCard(res.reportCard);
        setRemarkDraft(res.reportCard.principalRemark || '');
        onSuccess(res.message || 'Principal report card remark saved.');
        await onReload();
      } catch (err) {
        onError(err);
      }
    });
  }

  return (
    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-[#0F213E] flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#8A651D]" />
            <span>Student Termly Report Cards &amp; Principal Remarks</span>
          </h2>
          <p className="text-xs text-[#64748B] mt-1">
            Preview any student&apos;s term report sheet, record your Principal&apos;s remark, and download official formatted D&apos;Light College PDF report cards.
          </p>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-[#475569] bg-[#FAF7F0] border border-[#E4DFD5] px-3 py-1.5 rounded-md cursor-pointer">
          <input
            type="checkbox"
            checked={includeDrafts}
            onChange={(e) => setIncludeDrafts(e.target.checked)}
            className="rounded border-[#CBD5E1]"
          />
          <span>Include draft scores when previewing/downloading</span>
        </label>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-2.5" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search student name or DS ID..."
            className="w-full pl-8 pr-3 py-2 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
          />
        </div>

        <select
          aria-label="Filter report cards by term"
          value={termFilter}
          onChange={(e) => setTermFilter(e.target.value)}
          className="px-3 py-2 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
        >
          <option value="all">All Academic Terms</option>
          {terms.map((t) => (
            <option key={t.id} value={String(t.id)}>
              {t.name}
              {t.isCurrent ? ' (Current)' : ''}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter report cards by class"
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          className="px-3 py-2 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
        >
          <option value="all">All Classes</option>
          {classes.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {formatClassLabel(c.name, c.arm)}
            </option>
          ))}
        </select>
      </div>

      {filteredCards.length === 0 ? (
        <EmptyState
          icon={<Award className="w-5 h-5" />}
          title="No Termly Report Cards Yet"
          description="Once teachers record or publish assessment scores for a term, each student's downloadable report card will appear here."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                <th className="py-2 pr-3">Student</th>
                <th className="py-2 pr-3">Class &amp; Term</th>
                <th className="py-2 pr-3">Subjects</th>
                <th className="py-2 pr-3">Term Total / Avg</th>
                <th className="py-2 pr-3">Principal&apos;s Remark</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFEAE0]">
              {filteredCards.map((card) => (
                <tr key={card.key}>
                  <td className="py-2.5 pr-3">
                    <p className="font-semibold text-[#0F213E]">{card.studentName}</p>
                    <p className="font-mono text-[11px] text-[#64748B]">{card.studentCode}</p>
                  </td>
                  <td className="py-2.5 pr-3 text-[#475569]">
                    <p className="font-medium text-[#0F213E]">
                      {formatClassLabel(card.className, card.arm)}
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      {card.sessionName} · {card.termName}
                    </p>
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-sm bg-[#ECFDF5] text-[#065F46] font-semibold">
                        {card.publishedCount} Published
                      </span>
                      {card.draftCount > 0 && (
                        <span className="px-2 py-0.5 rounded-sm bg-[#FEF3C7] text-[#92400E] font-semibold">
                          {card.draftCount} Draft
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 font-mono tabular-nums">
                    <span className="font-semibold text-[#0F213E]">{card.averageScore}%</span>
                    <span className="text-[#64748B] ml-1.5">({card.totalScoreSum} pts)</span>
                  </td>
                  <td className="py-2.5 pr-3 max-w-[220px]">
                    {card.principalRemark ? (
                      <p className="text-[#0F213E] line-clamp-2">{card.principalRemark}</p>
                    ) : (
                      <span className="text-[#94A3B8] italic">No Principal remark added</span>
                    )}
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="inline-flex items-center gap-2">
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        icon={<Eye className="w-3.5 h-3.5" />}
                        loading={isBusy(`preview-${card.studentId}-${card.termId}`)}
                        loadingLabel="Loading..."
                        onClick={() => void handleOpenPreview(card.studentId, card.termId)}
                      >
                        Preview &amp; Remark
                      </ActionButton>
                      <ActionButton
                        variant="gold"
                        size="sm"
                        icon={<Download className="w-3.5 h-3.5" />}
                        loading={isBusy(`pdf-${card.studentId}-${card.termId}`)}
                        loadingLabel="PDF..."
                        onClick={() => void handleDownloadRowPdf(card.studentId, card.termId)}
                      >
                        Download PDF
                      </ActionButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Preview & Principal Remark Modal */}
      {previewCard && (
        <div className="fixed inset-0 z-50 bg-[#0F213E]/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#E4DFD5] rounded-lg max-w-4xl w-full max-h-[90vh] overflow-y-auto shadow-xl">
            {/* Modal Header */}
            <div className="bg-[#0F213E] text-[#FAF7F0] px-6 py-4 border-b-4 border-[#B58D3D] flex items-center justify-between gap-4 sticky top-0 z-10">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-widest text-[#D6B46B]">
                  Official Terminal Report Card Preview
                </p>
                <h3 className="font-serif text-lg font-semibold mt-0.5">
                  {previewCard.studentName} ({previewCard.studentCode}) ·{' '}
                  {formatClassLabel(previewCard.className, previewCard.arm)}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close report card preview"
                onClick={() => setPreviewCard(null)}
                className="p-1.5 text-[#CBD5E1] hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-xs">
              {previewCard.isDraftPreview && (
                <div className="bg-[#FEF3C7] border border-[#FCD34D] text-[#92400E] px-3.5 py-2.5 rounded-md font-medium">
                  This preview currently includes {previewCard.draftCount} draft subject score(s) alongside{' '}
                  {previewCard.publishedCount} published score(s). Uncheck &ldquo;Include draft scores&rdquo; if you want a published-only PDF.
                </div>
              )}

              {/* Student & Performance Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-4">
                <div>
                  <p className="text-[#64748B]">Session &amp; Term</p>
                  <p className="font-semibold text-[#0F213E]">
                    {previewCard.sessionName} · {previewCard.termName}
                  </p>
                </div>
                <div>
                  <p className="text-[#64748B]">Class Teacher</p>
                  <p className="font-semibold text-[#0F213E]">
                    {previewCard.classTeacherName || 'Assigned Form Teacher'}
                  </p>
                </div>
                <div>
                  <p className="text-[#64748B]">Aggregate / Average</p>
                  <p className="font-mono font-semibold text-[#0F213E]">
                    {previewCard.totalScoreSum} / {previewCard.subjects.length * 100} (
                    {previewCard.averageScore}%)
                  </p>
                </div>
                <div>
                  <p className="text-[#64748B]">Class Position &amp; Attendance</p>
                  <p className="font-semibold text-[#0F213E]">
                    {previewCard.rank && previewCard.totalStudentsInClass
                      ? `#${previewCard.rank} of ${previewCard.totalStudentsInClass}`
                      : '—'}{' '}
                    · {previewCard.attendanceSummary.presentDays}/{previewCard.attendanceSummary.totalMarked} days
                  </p>
                </div>
              </div>

              {/* Subject Breakdown Table */}
              <div className="overflow-x-auto border border-[#E4DFD5] rounded-md">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#0F213E] text-white text-[11px] uppercase">
                      <th className="py-2 px-3">Subject</th>
                      {(previewCard.assessmentComponents.length > 0
                        ? previewCard.assessmentComponents
                        : [
                            { name: 'CA', maxScore: 30 },
                            { name: 'Examination', maxScore: 70 },
                          ]
                      ).map((comp) => (
                        <th key={comp.name} className="py-2 px-2 text-center">
                          {comp.name} ({comp.maxScore})
                        </th>
                      ))}
                      <th className="py-2 px-2 text-center">Total</th>
                      <th className="py-2 px-2 text-center">Grade</th>
                      <th className="py-2 px-3">Teacher Remark</th>
                      <th className="py-2 px-2 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEAE0]">
                    {previewCard.subjects.map((subj) => {
                      const comps =
                        previewCard.assessmentComponents.length > 0
                          ? previewCard.assessmentComponents
                          : [
                              { name: 'CA', maxScore: 30 },
                              { name: 'Examination', maxScore: 70 },
                            ];
                      const parsed = parseCompScores(subj.componentScoresJson);
                      return (
                        <tr key={subj.subjectCode + subj.subjectName} className="even:bg-[#FAF7F0]">
                          <td className="py-2 px-3 font-medium text-[#0F213E]">{subj.subjectName}</td>
                          {comps.map((comp) => {
                            const val =
                              parsed[comp.name] !== undefined
                                ? parsed[comp.name]
                                : comp.name.toLowerCase().includes('exam')
                                  ? subj.examScore
                                  : subj.caScore;
                            return (
                              <td key={comp.name} className="py-2 px-2 text-center font-mono tabular-nums">
                                {val}
                              </td>
                            );
                          })}
                          <td className="py-2 px-2 text-center font-mono font-semibold text-[#0F213E]">
                            {subj.totalScore}
                          </td>
                          <td className="py-2 px-2 text-center font-semibold text-[#0F213E]">
                            {subj.grade}
                          </td>
                          <td className="py-2 px-3 text-[#475569]">
                            {subj.teacherRemark || subj.remark || '—'}
                          </td>
                          <td className="py-2 px-2 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-sm font-semibold ${
                                subj.status === 'published'
                                  ? 'bg-[#ECFDF5] text-[#065F46]'
                                  : 'bg-[#FEF3C7] text-[#92400E]'
                              }`}
                            >
                              {subj.status === 'published' ? 'Published' : 'Draft'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Principal's Remark Editor */}
              <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-4 space-y-3">
                <label
                  htmlFor="principal-report-remark"
                  className="block font-semibold text-[#0F213E]"
                >
                  Principal&apos;s Official Terminal Remark
                </label>
                <textarea
                  id="principal-report-remark"
                  rows={3}
                  maxLength={500}
                  value={remarkDraft}
                  onChange={(e) => setRemarkDraft(e.target.value)}
                  placeholder="Enter official Principal comment (e.g., An impressive performance across Science and Mathematics. Keep up the discipline next term.)"
                  className="w-full px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[11px] text-[#64748B]">
                    {remarkDraft.trim().length}/500 characters · Appears directly on the student&apos;s portal and PDF report card.
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      loading={isBusy(
                        `save-remark-${previewCard.studentId}-${previewCard.termId}`
                      )}
                      loadingLabel="Saving..."
                      onClick={() => void handleSaveRemark()}
                    >
                      Save Principal Remark
                    </ActionButton>
                    <ActionButton
                      variant="gold"
                      size="sm"
                      icon={<Download className="w-3.5 h-3.5" />}
                      loading={isBusy('modal-download-pdf')}
                      loadingLabel="Preparing PDF..."
                      onClick={() =>
                        void runWithLock('modal-download-pdf', async () => {
                          await generateReportCardPdf({
                            ...previewCard,
                            principalRemark: remarkDraft.trim() || previewCard.principalRemark,
                          });
                        })
                      }
                    >
                      Download Report Card PDF
                    </ActionButton>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
