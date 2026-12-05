import { ChangeEvent, KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Clipboard,
  ClipboardPaste,
  Columns3,
  Combine,
  Download,
  Eraser,
  FileSpreadsheet,
  History,
  Plus,
  Printer,
  Redo2,
  RotateCcw,
  Rows3,
  Save,
  Send,
  Split,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  ActionButton,
  ConfirmModal,
  useAsyncLock,
} from '../../components/PortalUi';
import { TimePicker12h } from '../../components/TimePicker12h';
import { ClassTimetableReadOnly } from '../../components/TimetableGridReadOnly';
import { formatClassLabel, hasTimeOverlap, validateTimeRange } from '../../lib/academic-helpers';
import { formatHHMMTo12h, formatUtcToLagosDateTime } from '../../lib/time-utils';
import { downloadClassTimetablePdf } from '../../lib/timetablePdf';
import {
  TimetableCellData,
  TimetableCellType,
  TimetableColumn,
  TimetableColumnType,
  TimetableConflict,
  TimetableMerge,
  TimetableRow,
  TimetableSheetDTO,
  buildMergeMap,
  computeDurationMinutes,
  getEffectiveCellTimeWindow,
  getExcelColLetter,
  normalizeDayMatchKey,
} from '../../lib/timetable-types';

interface ClassItem {
  id: number;
  name: string;
  arm: string;
  section: string;
}

interface ClassSubjectOption {
  classId: number;
  subjectId: number;
  subjectName: string;
  subjectCode: string;
}

interface TeacherSubjectOption {
  classId: number;
  subjectId: number;
  teacherId: number;
  teacherName: string;
  teacherCode: string;
}

interface ClassSummaryItem {
  classId: number;
  className: string;
  arm: string;
  hasDraft: boolean;
  publishedVersion: number | null;
  publishedAt: string | null;
  lessonCount: number;
  lastUpdatedAt: string | null;
}

interface VersionMetaItem {
  id: number;
  versionNumber: number;
  status: string;
  title: string;
  publishedAt: string | null;
  archivedAt: string | null;
  lessonCount: number;
}

interface WorkspacePayload {
  classes: ClassItem[];
  currentSession: { id: number; name: string } | null;
  currentTerm: { id: number; name: string } | null;
  selectedClassId: number | null;
  subjectsByClass: ClassSubjectOption[];
  teachersByClassSubject: TeacherSubjectOption[];
  classSummaries: ClassSummaryItem[];
  draftSheet: TimetableSheetDTO | null;
  publishedSheet: TimetableSheetDTO | null;
  versions: VersionMetaItem[];
  conflicts: TimetableConflict[];
}

interface GridSnapshot {
  title: string;
  columns: TimetableColumn[];
  rows: TimetableRow[];
  merges: TimetableMerge[];
  cells: TimetableCellData[];
}

interface ImportDiagnostic {
  severity: 'error' | 'warning' | 'info';
  rowKey?: string;
  colKey?: string;
  message: string;
}

interface GuidedImportState {
  fileName: string;
  base64Data: string;
  sheetName: string;
  sheetNames: string[];
  selectedSheetIndex: number;
  columns: TimetableColumn[];
  rows: TimetableRow[];
  merges: TimetableMerge[];
  cells: TimetableCellData[];
  diagnostics: ImportDiagnostic[];
  conflicts: TimetableConflict[];
}

interface PrincipalTimetablePanelProps {
  apiFetch: <T = any>(path: string, init?: RequestInit) => Promise<T>;
  token: string | null;
  onSuccess: (message: string) => void;
  onError: (err: unknown) => void;
  onGlobalReload?: () => Promise<void>;
}

const CELL_TINT_CLASSES: Record<string, string> = {
  amber: 'bg-[#FEF3C7] text-[#78350F]',
  emerald: 'bg-[#ECFDF5] text-[#065F46]',
  sky: 'bg-[#EFF6FF] text-[#1E3A8A]',
  rose: 'bg-[#FFF1F2] text-[#881337]',
  slate: 'bg-[#F1F5F9] text-[#334155]',
};

function cloneSnapshot(snap: GridSnapshot): GridSnapshot {
  return {
    title: snap.title,
    columns: snap.columns.map((c) => ({ ...c })),
    rows: snap.rows.map((r) => ({ ...r })),
    merges: snap.merges.map((m) => ({ ...m })),
    cells: snap.cells.map((c) => ({ ...c })),
  };
}

export function PrincipalTimetablePanel({
  apiFetch,
  token,
  onSuccess,
  onError,
  onGlobalReload,
}: PrincipalTimetablePanelProps) {
  const { isBusy, runWithLock } = useAsyncLock();
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(true);
  const [selectedClassId, setSelectedClassId] = useState<number>(0);

  // Editable spreadsheet state:
  // rows = Days vertically (Monday..Friday), columns = Periods horizontally (Assembly, Period 1..)
  const [grid, setGrid] = useState<GridSnapshot>({
    title: 'Class Weekly Timetable',
    columns: [],
    rows: [],
    merges: [],
    cells: [],
  });
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [termId, setTermId] = useState<number | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<GridSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<GridSnapshot[]>([]);

  // Selection & inline editing
  const [activeCoord, setActiveCoord] = useState<{ rowKey: string; colKey: string } | null>(null);
  const [selectionAnchor, setSelectionAnchor] = useState<{ rowKey: string; colKey: string } | null>(
    null
  );
  const [editingCellKey, setEditingCellKey] = useState<string | null>(null);
  const [clipboardCell, setClipboardCell] = useState<TimetableCellData | null>(null);

  // Server conflicts
  const [serverConflicts, setServerConflicts] = useState<TimetableConflict[]>([]);

  // Historical / published version preview
  const [viewingVersionId, setViewingVersionId] = useState<number | 'draft'>('draft');
  const [historicalPreviewSheet, setHistoricalPreviewSheet] = useState<TimetableSheetDTO | null>(
    null
  );

  // Guided Excel Import Modal
  const [importModal, setImportModal] = useState<GuidedImportState | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Publish confirmation modal
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);

  const loadWorkspace = useCallback(
    async (targetClassId?: number) => {
      setLoadingWorkspace(true);
      try {
        const query = targetClassId ? `?classId=${targetClassId}` : '';
        const data = await apiFetch<WorkspacePayload>(
          `/api/principal/timetables/workspace${query}`
        );
        setWorkspace(data);
        const resolvedClassId = data.selectedClassId ?? data.classes[0]?.id ?? 0;
        setSelectedClassId(resolvedClassId);

        if (data.draftSheet) {
          setGrid({
            title: data.draftSheet.title,
            columns: data.draftSheet.columns,
            rows: data.draftSheet.rows,
            merges: data.draftSheet.merges,
            cells: data.draftSheet.cells,
          });
          setSessionId(data.draftSheet.sessionId ?? data.currentSession?.id ?? null);
          setTermId(data.draftSheet.termId ?? data.currentTerm?.id ?? null);
          setActiveCoord(
            data.draftSheet.rows[0] && data.draftSheet.columns[0]
              ? { rowKey: data.draftSheet.rows[0].key, colKey: data.draftSheet.columns[0].key }
              : null
          );
          setSelectionAnchor(null);
        }
        setUndoStack([]);
        setRedoStack([]);
        setEditingCellKey(null);
        setIsDirty(false);
        setServerConflicts(data.conflicts || []);
        setViewingVersionId('draft');
        setHistoricalPreviewSheet(null);
      } catch (err) {
        onError(err);
      } finally {
        setLoadingWorkspace(false);
      }
    },
    [apiFetch, onError]
  );

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const classSubjects = useMemo(
    () => (workspace?.subjectsByClass || []).filter((s) => s.classId === selectedClassId),
    [workspace?.subjectsByClass, selectedClassId]
  );

  const classSubjectMap = useMemo(
    () => new Map(classSubjects.map((s) => [s.subjectId, s])),
    [classSubjects]
  );

  const classTeacherAssignments = useMemo(
    () => (workspace?.teachersByClassSubject || []).filter((t) => t.classId === selectedClassId),
    [workspace?.teachersByClassSubject, selectedClassId]
  );

  const cellMap = useMemo(
    () => new Map(grid.cells.map((c) => [`${c.rowKey}::${c.colKey}`, c])),
    [grid.cells]
  );

  const mergeLookup = useMemo(
    () => buildMergeMap(grid.columns, grid.rows, grid.merges),
    [grid.columns, grid.rows, grid.merges]
  );

  // Instant local validation merged with server conflicts (Days as rows, Periods as columns)
  const localConflicts = useMemo<TimetableConflict[]>(() => {
    const issues: TimetableConflict[] = [];
    const colMap = new Map(grid.columns.map((c) => [c.key, c]));
    const rowMap = new Map(grid.rows.map((r) => [r.key, r]));

    for (const col of grid.columns) {
      if (!validateTimeRange(col.startTime, col.endTime)) {
        issues.push({
          id: `local-col-time-${col.key}`,
          severity: 'error',
          code: 'INVALID_TIME',
          rowKey: grid.rows[0]?.key || '',
          colKey: col.key,
          message: `Period "${col.label}": End time (${formatHHMMTo12h(col.endTime)}) must be after start time (${formatHHMMTo12h(col.startTime)}).`,
        });
      }
    }

    const lessonSlots: Array<{
      cell: TimetableCellData;
      dayKey: string;
      dayLabel: string;
      periodLabel: string;
      startTime: string;
      endTime: string;
      dayKeysCovered: string[];
    }> = [];

    for (const cell of grid.cells) {
      const mInfo = mergeLookup.get(`${cell.rowKey}::${cell.colKey}`);
      if (mInfo?.hidden) continue;
      if (cell.cellType !== 'lesson') continue;
      const col = colMap.get(cell.colKey);
      const row = rowMap.get(cell.rowKey);
      if (!col || !row) continue;

      const win = getEffectiveCellTimeWindow(
        cell.rowKey,
        cell.colKey,
        cell,
        grid.columns,
        mergeLookup
      );
      if (!win || !validateTimeRange(win.startTime, win.endTime)) {
        issues.push({
          id: `local-cell-time-${cell.rowKey}-${cell.colKey}`,
          severity: 'error',
          code: 'INVALID_TIME',
          rowKey: cell.rowKey,
          colKey: cell.colKey,
          message: `${row.label} · ${col.label}: Invalid cell time range.`,
        });
        continue;
      }

      if (!cell.subjectId || !classSubjectMap.has(cell.subjectId)) {
        issues.push({
          id: `local-subj-${cell.rowKey}-${cell.colKey}`,
          severity: 'error',
          code: 'INVALID_SUBJECT',
          rowKey: cell.rowKey,
          colKey: cell.colKey,
          message: `${row.label} · ${col.label}: Select an active subject configured for this class.`,
        });
      } else if (
        cell.teacherId &&
        !classTeacherAssignments.some(
          (ta) => ta.subjectId === cell.subjectId && ta.teacherId === cell.teacherId
        )
      ) {
        issues.push({
          id: `local-teach-${cell.rowKey}-${cell.colKey}`,
          severity: 'error',
          code: 'INVALID_TEACHER',
          rowKey: cell.rowKey,
          colKey: cell.colKey,
          message: `${row.label} · ${col.label}: Selected teacher is not assigned to this subject for this class.`,
        });
      }

      const startRowIdx = grid.rows.findIndex((r) => r.key === row.key);
      const spanRows = mInfo?.merge?.rowSpan ?? 1;
      const dayKeysCovered: string[] = [];
      for (let off = 0; off < spanRows; off++) {
        const target = grid.rows[startRowIdx + off];
        if (target) dayKeysCovered.push(normalizeDayMatchKey(target.label));
      }

      lessonSlots.push({
        cell,
        dayKey: normalizeDayMatchKey(row.label),
        dayLabel: row.label,
        periodLabel: col.label,
        startTime: win.startTime,
        endTime: win.endTime,
        dayKeysCovered,
      });
    }

    for (let i = 0; i < lessonSlots.length; i++) {
      const a = lessonSlots[i];
      for (let j = i + 1; j < lessonSlots.length; j++) {
        const b = lessonSlots[j];
        if (!a.dayKeysCovered.some((dk) => b.dayKeysCovered.includes(dk))) continue;
        if (hasTimeOverlap(a.dayKey, a.startTime, a.endTime, a.dayKey, b.startTime, b.endTime)) {
          const msg = `Overlapping lesson times on ${a.dayLabel}: ${a.periodLabel} (${formatHHMMTo12h(a.startTime)}–${formatHHMMTo12h(a.endTime)}) overlaps ${b.periodLabel} (${formatHHMMTo12h(b.startTime)}–${formatHHMMTo12h(b.endTime)}).`;
          issues.push({
            id: `local-ov-a-${a.cell.rowKey}-${a.cell.colKey}-${b.cell.rowKey}-${b.cell.colKey}`,
            severity: 'error',
            code: a.cell.rowKey === b.cell.rowKey ? 'TIME_OVERLAP' : 'CLASS_DOUBLE_BOOKING',
            rowKey: a.cell.rowKey,
            colKey: a.cell.colKey,
            message: msg,
          });
          issues.push({
            id: `local-ov-b-${b.cell.rowKey}-${b.cell.colKey}-${a.cell.rowKey}-${a.cell.colKey}`,
            severity: 'error',
            code: a.cell.rowKey === b.cell.rowKey ? 'TIME_OVERLAP' : 'CLASS_DOUBLE_BOOKING',
            rowKey: b.cell.rowKey,
            colKey: b.cell.colKey,
            message: msg,
          });
        }
      }
    }
    return issues;
  }, [grid, mergeLookup, classSubjectMap, classTeacherAssignments]);

  // Combine local & server conflicts (deduped by cell+code)
  const activeConflicts = useMemo(() => {
    const combined = new Map<string, TimetableConflict>();
    for (const c of serverConflicts) {
      combined.set(`${c.code}:${c.rowKey}:${c.colKey}`, c);
    }
    for (const c of localConflicts) {
      combined.set(`${c.code}:${c.rowKey}:${c.colKey}`, c);
    }
    return Array.from(combined.values());
  }, [serverConflicts, localConflicts]);

  const blockingConflicts = useMemo(
    () => activeConflicts.filter((c) => c.severity === 'error'),
    [activeConflicts]
  );

  const conflictsByCell = useMemo(() => {
    const map = new Map<string, TimetableConflict[]>();
    for (const c of activeConflicts) {
      const k = `${c.rowKey}::${c.colKey}`;
      const list = map.get(k) || [];
      list.push(c);
      map.set(k, list);
    }
    return map;
  }, [activeConflicts]);

  const applyGridChange = useCallback((mutator: (prev: GridSnapshot) => GridSnapshot) => {
    setGrid((prev) => {
      const next = mutator(cloneSnapshot(prev));
      setUndoStack((u) => [...u.slice(-39), cloneSnapshot(prev)]);
      setRedoStack([]);
      setIsDirty(true);
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r.slice(-39), cloneSnapshot(grid)]);
    setGrid(prev);
    setIsDirty(true);
  }, [undoStack, grid]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u.slice(-39), cloneSnapshot(grid)]);
    setGrid(next);
    setIsDirty(true);
  }, [redoStack, grid]);

  const resolvedActiveCellCoord = useMemo(() => {
    if (!activeCoord) return null;
    const mInfo = mergeLookup.get(`${activeCoord.rowKey}::${activeCoord.colKey}`);
    if (mInfo) {
      return { rowKey: mInfo.masterRowKey, colKey: mInfo.masterColKey };
    }
    return activeCoord;
  }, [activeCoord, mergeLookup]);

  const selectedBounds = useMemo(() => {
    if (!activeCoord) return null;
    const anchor = selectionAnchor ?? activeCoord;
    const r1 = grid.rows.findIndex((r) => r.key === anchor.rowKey);
    const r2 = grid.rows.findIndex((r) => r.key === activeCoord.rowKey);
    const c1 = grid.columns.findIndex((c) => c.key === anchor.colKey);
    const c2 = grid.columns.findIndex((c) => c.key === activeCoord.colKey);
    if (r1 === -1 || r2 === -1 || c1 === -1 || c2 === -1) return null;
    return {
      minR: Math.min(r1, r2),
      maxR: Math.max(r1, r2),
      minC: Math.min(c1, c2),
      maxC: Math.max(c1, c2),
    };
  }, [activeCoord, selectionAnchor, grid.rows, grid.columns]);

  const isCellInSelectionRange = useCallback(
    (rowIdx: number, colIdx: number) => {
      if (!selectedBounds) return false;
      return (
        rowIdx >= selectedBounds.minR &&
        rowIdx <= selectedBounds.maxR &&
        colIdx >= selectedBounds.minC &&
        colIdx <= selectedBounds.maxC
      );
    },
    [selectedBounds]
  );

  const upsertCell = useCallback(
    (rowKey: string, colKey: string, patch: Partial<TimetableCellData>) => {
      applyGridChange((prev) => {
        const colObj = prev.columns.find((c) => c.key === colKey);
        const idx = prev.cells.findIndex((c) => c.rowKey === rowKey && c.colKey === colKey);
        const existing: TimetableCellData =
          idx >= 0
            ? prev.cells[idx]
            : {
                rowKey,
                colKey,
                cellType: colObj && colObj.colType !== 'lesson' ? colObj.colType : 'lesson',
                subjectId: null,
                teacherId: null,
              };
        const updated: TimetableCellData = { ...existing, ...patch, rowKey, colKey };

        if (updated.subjectId) {
          const subj = classSubjectMap.get(updated.subjectId);
          updated.subjectName = subj?.subjectName ?? updated.subjectName ?? null;
          updated.subjectCode = subj?.subjectCode ?? updated.subjectCode ?? null;
        } else {
          updated.subjectName = null;
          updated.subjectCode = null;
        }
        if (updated.teacherId) {
          const teach = classTeacherAssignments.find((t) => t.teacherId === updated.teacherId);
          updated.teacherName = teach?.teacherName ?? updated.teacherName ?? null;
        } else {
          updated.teacherName = null;
        }

        if (idx >= 0) {
          prev.cells[idx] = updated;
        } else {
          prev.cells.push(updated);
        }
        return prev;
      });
    },
    [applyGridChange, classSubjectMap, classTeacherAssignments]
  );

  const handleClearCell = useCallback(
    (coord = resolvedActiveCellCoord) => {
      if (!coord) return;
      applyGridChange((prev) => {
        prev.cells = prev.cells.filter(
          (c) => !(c.rowKey === coord.rowKey && c.colKey === coord.colKey)
        );
        return prev;
      });
    },
    [applyGridChange, resolvedActiveCellCoord]
  );

  const handleCopyCell = useCallback(() => {
    if (!resolvedActiveCellCoord) return;
    const cell = cellMap.get(
      `${resolvedActiveCellCoord.rowKey}::${resolvedActiveCellCoord.colKey}`
    );
    if (cell) {
      setClipboardCell({ ...cell });
      onSuccess('Copied cell to clipboard.');
    } else {
      setClipboardCell({
        rowKey: resolvedActiveCellCoord.rowKey,
        colKey: resolvedActiveCellCoord.colKey,
        cellType: 'empty',
        subjectId: null,
        teacherId: null,
      });
      onSuccess('Copied empty cell.');
    }
  }, [resolvedActiveCellCoord, cellMap, onSuccess]);

  const handlePasteCell = useCallback(() => {
    if (!resolvedActiveCellCoord || !clipboardCell) return;
    if (clipboardCell.cellType === 'empty') {
      handleClearCell(resolvedActiveCellCoord);
      return;
    }
    upsertCell(resolvedActiveCellCoord.rowKey, resolvedActiveCellCoord.colKey, {
      ...clipboardCell,
      rowKey: resolvedActiveCellCoord.rowKey,
      colKey: resolvedActiveCellCoord.colKey,
    });
  }, [resolvedActiveCellCoord, clipboardCell, handleClearCell, upsertCell]);

  const handleMergeSelected = useCallback(() => {
    if (!selectedBounds) return;
    const rowSpan = selectedBounds.maxR - selectedBounds.minR + 1;
    const colSpan = selectedBounds.maxC - selectedBounds.minC + 1;
    if (rowSpan <= 1 && colSpan <= 1) return;

    const startRowKey = grid.rows[selectedBounds.minR].key;
    const startColKey = grid.columns[selectedBounds.minC].key;

    applyGridChange((prev) => {
      const coveredKeys = new Set<string>();
      for (let r = selectedBounds.minR; r <= selectedBounds.maxR; r++) {
        for (let c = selectedBounds.minC; c <= selectedBounds.maxC; c++) {
          coveredKeys.add(`${prev.rows[r].key}::${prev.columns[c].key}`);
        }
      }

      prev.merges = prev.merges.filter((m) => {
        const sr = prev.rows.findIndex((r) => r.key === m.startRowKey);
        const sc = prev.columns.findIndex((c) => c.key === m.startColKey);
        if (sr === -1 || sc === -1) return false;
        for (let r = sr; r < sr + m.rowSpan; r++) {
          for (let c = sc; c < sc + m.colSpan; c++) {
            if (
              prev.rows[r] &&
              prev.columns[c] &&
              coveredKeys.has(`${prev.rows[r].key}::${prev.columns[c].key}`)
            ) {
              return false;
            }
          }
        }
        return true;
      });

      prev.merges.push({
        id: `merge_${Date.now()}`,
        startRowKey,
        startColKey,
        rowSpan,
        colSpan,
      });

      const masterKey = `${startRowKey}::${startColKey}`;
      const existingMaster = prev.cells.find(
        (c) => c.rowKey === startRowKey && c.colKey === startColKey
      );
      const startCol = prev.columns[selectedBounds.minC];
      prev.cells = prev.cells.filter(
        (c) =>
          !coveredKeys.has(`${c.rowKey}::${c.colKey}`) ||
          `${c.rowKey}::${c.colKey}` === masterKey
      );
      if (!existingMaster && startCol && startCol.colType !== 'lesson') {
        prev.cells.push({
          rowKey: startRowKey,
          colKey: startColKey,
          cellType: startCol.colType,
          subjectId: null,
          teacherId: null,
          customLabel: startCol.label,
          bgColor: startCol.colType === 'lunch' ? 'emerald' : 'amber',
        });
      }
      return prev;
    });
    setActiveCoord({ rowKey: startRowKey, colKey: startColKey });
    setSelectionAnchor(null);
  }, [selectedBounds, grid.rows, grid.columns, applyGridChange]);

  // Vertically merge all Day rows in a single Period / Break / Assembly / Lunch column
  const handleMergeEntireColumn = useCallback(
    (colKey: string) => {
      if (grid.rows.length < 2) return;
      const firstRowKey = grid.rows[0].key;
      applyGridChange((prev) => {
        const coveredKeys = new Set(prev.rows.map((r) => `${r.key}::${colKey}`));
        prev.merges = prev.merges.filter((m) => m.startColKey !== colKey);
        prev.merges.push({
          id: `merge_col_${colKey}_${Date.now()}`,
          startRowKey: firstRowKey,
          startColKey: colKey,
          rowSpan: prev.rows.length,
          colSpan: 1,
        });
        const colObj = prev.columns.find((c) => c.key === colKey);
        const existingMaster = prev.cells.find(
          (c) => c.rowKey === firstRowKey && c.colKey === colKey
        );
        prev.cells = prev.cells.filter(
          (c) =>
            !coveredKeys.has(`${c.rowKey}::${c.colKey}`) ||
            (c.rowKey === firstRowKey && c.colKey === colKey)
        );
        if (!existingMaster) {
          const cType: TimetableCellType =
            colObj && colObj.colType !== 'lesson' ? colObj.colType : 'activity';
          prev.cells.push({
            rowKey: firstRowKey,
            colKey,
            cellType: cType,
            subjectId: null,
            teacherId: null,
            customLabel: colObj?.label || 'Break / Activity',
            bgColor: cType === 'lunch' ? 'emerald' : cType === 'activity' ? 'sky' : 'amber',
          });
        }
        return prev;
      });
      setActiveCoord({ rowKey: firstRowKey, colKey });
      setSelectionAnchor(null);
    },
    [grid.rows, applyGridChange]
  );

  const handleUnmergeActive = useCallback(() => {
    if (!resolvedActiveCellCoord) return;
    const mInfo = mergeLookup.get(
      `${resolvedActiveCellCoord.rowKey}::${resolvedActiveCellCoord.colKey}`
    );
    if (!mInfo?.merge) return;
    const targetId = mInfo.merge.id;
    applyGridChange((prev) => {
      prev.merges = prev.merges.filter((m) => m.id !== targetId);
      return prev;
    });
  }, [resolvedActiveCellCoord, mergeLookup, applyGridChange]);

  // Day Rows: Add / Remove / Move Up-Down
  const handleAddRow = useCallback(() => {
    if (grid.rows.length >= 10) {
      onError('Maximum of 10 day rows per timetable.');
      return;
    }
    const presets = [
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ];
    const existingLabels = new Set(grid.rows.map((r) => r.label.toLowerCase()));
    const nextLabel =
      presets.find((p) => !existingLabels.has(p.toLowerCase())) ||
      `Day ${grid.rows.length + 1}`;
    const key = `row_${Date.now()}`;
    applyGridChange((prev) => {
      prev.rows.push({ key, label: nextLabel, order: prev.rows.length });
      return prev;
    });
  }, [grid.rows, applyGridChange, onError]);

  const handleRemoveRow = useCallback(
    (rowKey: string) => {
      if (grid.rows.length <= 1) return;
      applyGridChange((prev) => {
        prev.rows = prev.rows
          .filter((r) => r.key !== rowKey)
          .map((r, idx) => ({ ...r, order: idx }));
        prev.cells = prev.cells.filter((c) => c.rowKey !== rowKey);
        prev.merges = prev.merges.filter((m) => m.startRowKey !== rowKey);
        return prev;
      });
    },
    [grid.rows.length, applyGridChange]
  );

  const handleMoveRow = useCallback(
    (rowIdx: number, dir: -1 | 1) => {
      const targetIdx = rowIdx + dir;
      if (targetIdx < 0 || targetIdx >= grid.rows.length) return;
      applyGridChange((prev) => {
        const copy = [...prev.rows];
        const [moved] = copy.splice(rowIdx, 1);
        copy.splice(targetIdx, 0, moved);
        prev.rows = copy.map((r, idx) => ({ ...r, order: idx }));
        return prev;
      });
    },
    [grid.rows.length, applyGridChange]
  );

  // Period Columns: Add / Remove / Move Left-Right
  const handleAddColumn = useCallback(
    (colType: TimetableColumnType) => {
      if (grid.columns.length >= 24) {
        onError('Maximum of 24 period columns per timetable.');
        return;
      }
      const lastCol = grid.columns[grid.columns.length - 1];
      const startTime = lastCol?.endTime || '08:00';
      const [h, m] = startTime.split(':').map(Number);
      const startMins = (Number.isFinite(h) ? h : 8) * 60 + (Number.isFinite(m) ? m : 0);
      const dur = colType === 'lesson' ? 40 : 20;
      const endMins = Math.min(23 * 60 + 55, startMins + dur);
      const endTime = `${String(Math.floor(endMins / 60)).padStart(2, '0')}:${String(endMins % 60).padStart(2, '0')}`;
      const colKey = `col_${Date.now()}`;
      const lessonCount = grid.columns.filter((c) => c.colType === 'lesson').length + 1;
      const label =
        colType === 'lesson'
          ? `Period ${lessonCount}`
          : colType === 'break'
            ? 'Short Break'
            : colType === 'assembly'
              ? 'Assembly'
              : colType === 'lunch'
                ? 'Lunch Break'
                : 'Co-Curricular Activity';

      applyGridChange((prev) => {
        prev.columns.push({
          key: colKey,
          label,
          colType,
          startTime,
          endTime,
          order: prev.columns.length,
        });
        if (colType !== 'lesson' && prev.rows.length > 0) {
          if (prev.rows.length > 1) {
            prev.merges.push({
              id: `merge_${colKey}`,
              startRowKey: prev.rows[0].key,
              startColKey: colKey,
              rowSpan: prev.rows.length,
              colSpan: 1,
            });
          }
          prev.cells.push({
            rowKey: prev.rows[0].key,
            colKey,
            cellType: colType,
            subjectId: null,
            teacherId: null,
            customLabel: label,
            bgColor: colType === 'lunch' ? 'emerald' : colType === 'activity' ? 'sky' : 'amber',
          });
        }
        return prev;
      });
    },
    [grid.columns, applyGridChange, onError]
  );

  const handleRemoveColumn = useCallback(
    (colKey: string) => {
      if (grid.columns.length <= 1) return;
      applyGridChange((prev) => {
        prev.columns = prev.columns
          .filter((c) => c.key !== colKey)
          .map((c, idx) => ({ ...c, order: idx }));
        prev.cells = prev.cells.filter((c) => c.colKey !== colKey);
        prev.merges = prev.merges.filter((m) => m.startColKey !== colKey);
        return prev;
      });
    },
    [grid.columns.length, applyGridChange]
  );

  const handleMoveColumn = useCallback(
    (colIdx: number, dir: -1 | 1) => {
      const targetIdx = colIdx + dir;
      if (targetIdx < 0 || targetIdx >= grid.columns.length) return;
      applyGridChange((prev) => {
        const copy = [...prev.columns];
        const [moved] = copy.splice(colIdx, 1);
        copy.splice(targetIdx, 0, moved);
        prev.columns = copy.map((c, idx) => ({ ...c, order: idx }));
        return prev;
      });
    },
    [grid.columns.length, applyGridChange]
  );

  // Save Draft & Publish Actions
  const handleSaveDraft = async () => {
    if (!selectedClassId) return;
    await runWithLock('save-tt-draft', async () => {
      try {
        const res = await apiFetch<{ sheet: TimetableSheetDTO; conflicts: TimetableConflict[] }>(
          '/api/principal/timetables/draft',
          {
            method: 'POST',
            body: JSON.stringify({
              classId: selectedClassId,
              sessionId,
              termId,
              ...grid,
            }),
          }
        );
        setServerConflicts(res.conflicts || []);
        setIsDirty(false);
        onSuccess('Saved timetable draft.');
        await loadWorkspace(selectedClassId);
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleValidateServer = async () => {
    if (!selectedClassId) return;
    await runWithLock('validate-tt', async () => {
      try {
        const res = await apiFetch<{ conflicts: TimetableConflict[] }>(
          '/api/principal/timetables/validate',
          {
            method: 'POST',
            body: JSON.stringify({
              classId: selectedClassId,
              sessionId,
              termId,
              ...grid,
            }),
          }
        );
        setServerConflicts(res.conflicts || []);
        const errs = (res.conflicts || []).filter((c) => c.severity === 'error');
        if (errs.length === 0) {
          onSuccess('No blocking conflicts detected across the school timetable.');
        } else {
          onError(
            new Error(
              `${errs.length} blocking conflict${errs.length === 1 ? '' : 's'} detected. Resolve highlighted cells before publishing.`
            )
          );
        }
      } catch (err) {
        onError(err);
      }
    });
  };

  const handlePublish = async () => {
    if (!selectedClassId) return;
    await runWithLock('publish-tt', async () => {
      try {
        const res = await apiFetch<{
          publishedSheet: TimetableSheetDTO;
          conflicts: TimetableConflict[];
        }>('/api/principal/timetables/publish', {
          method: 'POST',
          body: JSON.stringify({
            classId: selectedClassId,
            sessionId,
            termId,
            ...grid,
          }),
        });
        setPublishConfirmOpen(false);
        setServerConflicts(res.conflicts || []);
        setIsDirty(false);
        onSuccess(
          `Published Timetable Version ${res.publishedSheet.versionNumber} and notified affected teachers & students.`
        );
        await loadWorkspace(selectedClassId);
        if (onGlobalReload) await onGlobalReload();
      } catch (err: any) {
        setPublishConfirmOpen(false);
        if (err?.details?.conflicts) {
          setServerConflicts(err.details.conflicts);
        }
        onError(err);
      }
    });
  };

  const handleSelectVersion = async (val: string) => {
    if (val === 'draft') {
      setViewingVersionId('draft');
      setHistoricalPreviewSheet(null);
      return;
    }
    const id = Number(val);
    if (!Number.isInteger(id)) return;
    setViewingVersionId(id);
    await runWithLock('load-tt-version', async () => {
      try {
        const res = await apiFetch<{ sheet: TimetableSheetDTO }>(
          `/api/principal/timetables/versions/${id}`
        );
        setHistoricalPreviewSheet(res.sheet);
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleRestoreVersion = async (sheetId: number) => {
    await runWithLock('restore-tt-version', async () => {
      try {
        await apiFetch(`/api/principal/timetables/versions/${sheetId}/restore`, {
          method: 'POST',
        });
        onSuccess('Restored selected timetable version into active editable draft.');
        await loadWorkspace(selectedClassId);
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleExportXlsx = async () => {
    if (!selectedClassId) return;
    await runWithLock('export-tt-xlsx', async () => {
      try {
        const body =
          viewingVersionId !== 'draft' && historicalPreviewSheet
            ? { sheetId: historicalPreviewSheet.id }
            : {
                sheet: {
                  classId: selectedClassId,
                  sessionId,
                  termId,
                  status: 'draft',
                  versionNumber: workspace?.draftSheet?.versionNumber || 1,
                  ...grid,
                },
              };

        const response = await fetch('/api/principal/timetables/export-xlsx', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(body),
        });
        if (!response.ok) {
          const errJson = await response.json().catch(() => ({}));
          throw new Error(errJson.error || 'Failed to export Excel workbook.');
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        const cls = workspace?.classes.find((c) => c.id === selectedClassId);
        const slug = formatClassLabel(cls?.name, cls?.arm)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-');
        link.download = `dlight-${slug}-timetable.xlsx`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        onSuccess('Downloaded Excel (.xlsx) timetable.');
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleExportPdf = async () => {
    if (!selectedClassId) return;
    await runWithLock('export-tt-pdf', async () => {
      try {
        const cls = workspace?.classes.find((c) => c.id === selectedClassId);
        const targetSheet: TimetableSheetDTO =
          viewingVersionId !== 'draft' && historicalPreviewSheet
            ? historicalPreviewSheet
            : {
                id: workspace?.draftSheet?.id ?? null,
                classId: selectedClassId,
                className: cls?.name || '',
                arm: cls?.arm || '',
                sessionId,
                sessionName: workspace?.currentSession?.name ?? null,
                termId,
                termName: workspace?.currentTerm?.name ?? null,
                title: grid.title,
                status: 'draft',
                versionNumber: workspace?.draftSheet?.versionNumber || 1,
                isDraft: true,
                columns: grid.columns,
                rows: grid.rows,
                merges: grid.merges,
                cells: grid.cells.map((c) => ({
                  ...c,
                  subjectName: c.subjectId
                    ? classSubjectMap.get(c.subjectId)?.subjectName ?? c.subjectName ?? null
                    : null,
                  teacherName: c.teacherId
                    ? classTeacherAssignments.find((t) => t.teacherId === c.teacherId)
                        ?.teacherName ??
                      c.teacherName ??
                      null
                    : null,
                })),
              };
        await downloadClassTimetablePdf(targetSheet);
        onSuccess('Generated printable PDF timetable.');
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleExcelFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedClassId) return;
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      onError(new Error('Please select a valid .xlsx Excel file.'));
      return;
    }

    await runWithLock('import-tt-parse', async () => {
      try {
        const base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Unable to read selected Excel file.'));
          reader.readAsDataURL(file);
        });

        const res = await apiFetch<{
          preview: {
            sheetName: string;
            sheetNames: string[];
            columns: TimetableColumn[];
            rows: TimetableRow[];
            merges: TimetableMerge[];
            cells: TimetableCellData[];
            diagnostics: ImportDiagnostic[];
          };
          conflicts: TimetableConflict[];
        }>('/api/principal/timetables/import-parse', {
          method: 'POST',
          body: JSON.stringify({
            classId: selectedClassId,
            fileName: file.name,
            base64Data,
          }),
        });

        setImportModal({
          fileName: file.name,
          base64Data,
          sheetName: res.preview.sheetName,
          sheetNames: res.preview.sheetNames,
          selectedSheetIndex: 0,
          columns: res.preview.columns,
          rows: res.preview.rows,
          merges: res.preview.merges,
          cells: res.preview.cells,
          diagnostics: res.preview.diagnostics,
          conflicts: res.conflicts || [],
        });
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleSwitchImportWorksheet = async (sheetIndex: number) => {
    if (!importModal || !selectedClassId) return;
    await runWithLock('import-tt-sheet-switch', async () => {
      try {
        const res = await apiFetch<{
          preview: {
            sheetName: string;
            sheetNames: string[];
            columns: TimetableColumn[];
            rows: TimetableRow[];
            merges: TimetableMerge[];
            cells: TimetableCellData[];
            diagnostics: ImportDiagnostic[];
          };
          conflicts: TimetableConflict[];
        }>('/api/principal/timetables/import-parse', {
          method: 'POST',
          body: JSON.stringify({
            classId: selectedClassId,
            fileName: importModal.fileName,
            base64Data: importModal.base64Data,
            sheetIndex,
          }),
        });
        setImportModal({
          ...importModal,
          sheetName: res.preview.sheetName,
          selectedSheetIndex: sheetIndex,
          columns: res.preview.columns,
          rows: res.preview.rows,
          merges: res.preview.merges,
          cells: res.preview.cells,
          diagnostics: res.preview.diagnostics,
          conflicts: res.conflicts || [],
        });
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleApplyImportedToDraft = () => {
    if (!importModal) return;
    applyGridChange((prev) => ({
      ...prev,
      columns: importModal.columns,
      rows: importModal.rows,
      merges: importModal.merges,
      cells: importModal.cells,
    }));
    setServerConflicts(importModal.conflicts);
    setActiveCoord(
      importModal.rows[0] && importModal.columns[0]
        ? { rowKey: importModal.rows[0].key, colKey: importModal.columns[0].key }
        : null
    );
    setSelectionAnchor(null);
    setViewingVersionId('draft');
    setHistoricalPreviewSheet(null);
    setImportModal(null);
    onSuccess(
      'Imported Excel timetable into editable draft. Review any flagged items, then click Save Draft or Publish.'
    );
  };

  const handleGridKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      if (e.key === 'Escape') {
        setEditingCellKey(null);
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      handleRedo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      handleCopyCell();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      handlePasteCell();
      return;
    }

    if (!activeCoord) return;
    const rIdx = grid.rows.findIndex((r) => r.key === activeCoord.rowKey);
    const cIdx = grid.columns.findIndex((c) => c.key === activeCoord.colKey);
    if (rIdx === -1 || cIdx === -1) return;

    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      handleClearCell();
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const master = resolvedActiveCellCoord ?? activeCoord;
      setEditingCellKey(`${master.rowKey}::${master.colKey}`);
      return;
    }

    if (e.key === 'Escape') {
      setEditingCellKey(null);
      setSelectionAnchor(null);
      return;
    }

    let nextR = rIdx;
    let nextC = cIdx;
    if (e.key === 'ArrowUp') nextR = Math.max(0, rIdx - 1);
    else if (e.key === 'ArrowDown') nextR = Math.min(grid.rows.length - 1, rIdx + 1);
    else if (e.key === 'ArrowLeft') nextC = Math.max(0, cIdx - 1);
    else if (e.key === 'ArrowRight' || e.key === 'Tab') {
      nextC = Math.min(grid.columns.length - 1, cIdx + 1);
    } else {
      return;
    }

    e.preventDefault();
    const targetRow = grid.rows[nextR];
    const targetCol = grid.columns[nextC];
    if (!targetRow || !targetCol) return;
    const mInfo = mergeLookup.get(`${targetRow.key}::${targetCol.key}`);
    const resolved = mInfo
      ? { rowKey: mInfo.masterRowKey, colKey: mInfo.masterColKey }
      : { rowKey: targetRow.key, colKey: targetCol.key };

    if (!e.shiftKey) setSelectionAnchor(null);
    else if (!selectionAnchor) setSelectionAnchor(activeCoord);
    setActiveCoord(resolved);
    setEditingCellKey(null);
  };

  if (loadingWorkspace && !workspace) {
    return (
      <div className="bg-white border border-[#E4DFD5] rounded-lg p-8 text-center text-sm text-[#64748B]">
        Loading spreadsheet timetable workspace...
      </div>
    );
  }

  const classes = workspace?.classes || [];
  const selectedClass = classes.find((c) => c.id === selectedClassId);
  const selectedClassLabel = formatClassLabel(selectedClass?.name, selectedClass?.arm);

  const activeColObj = resolvedActiveCellCoord
    ? grid.columns.find((c) => c.key === resolvedActiveCellCoord.colKey) ?? null
    : null;
  const activeRowObj = resolvedActiveCellCoord
    ? grid.rows.find((r) => r.key === resolvedActiveCellCoord.rowKey) ?? null
    : null;

  const activeMasterCell: TimetableCellData | null = resolvedActiveCellCoord
    ? cellMap.get(`${resolvedActiveCellCoord.rowKey}::${resolvedActiveCellCoord.colKey}`) ?? {
        rowKey: resolvedActiveCellCoord.rowKey,
        colKey: resolvedActiveCellCoord.colKey,
        cellType:
          activeColObj && activeColObj.colType !== 'lesson' ? activeColObj.colType : 'lesson',
        subjectId: null,
        teacherId: null,
      }
    : null;

  const activeColIdx = activeColObj ? grid.columns.findIndex((c) => c.key === activeColObj.key) : -1;
  const activeRowIdx = activeRowObj ? grid.rows.findIndex((r) => r.key === activeRowObj.key) : -1;
  const activeCellRefCode =
    activeColIdx >= 0 && activeRowIdx >= 0
      ? `${getExcelColLetter(activeColIdx)}${activeRowIdx + 1}`
      : '—';

  const activeMergeInfo = resolvedActiveCellCoord
    ? mergeLookup.get(`${resolvedActiveCellCoord.rowKey}::${resolvedActiveCellCoord.colKey}`)
    : null;

  const canMergeSelection =
    selectedBounds !== null &&
    (selectedBounds.maxR > selectedBounds.minR || selectedBounds.maxC > selectedBounds.minC);

  const teachersForActiveSubject = activeMasterCell?.subjectId
    ? classTeacherAssignments.filter((t) => t.subjectId === activeMasterCell.subjectId)
    : [];

  const isViewingHistorical = viewingVersionId !== 'draft';
  const importMergeLookup = importModal
    ? buildMergeMap(importModal.columns, importModal.rows, importModal.merges)
    : new Map();

  return (
    <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 sm:p-6 space-y-5">
      <ConfirmModal
        isOpen={publishConfirmOpen}
        title={`Publish ${selectedClassLabel} Timetable`}
        message={`Publishing will make this schedule live for ${selectedClassLabel} students and automatically update all assigned teachers' personal timetables, archive any previously published version for historical records, and notify affected students and teachers.`}
        confirmLabel="Publish Timetable"
        loadingLabel="Publishing..."
        onConfirm={handlePublish}
        onCancel={() => setPublishConfirmOpen(false)}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={handleExcelFileSelected}
        className="hidden"
      />

      {/* Header & Primary Save/Publish/Export Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#EFEAE0] pb-4">
        <div className="space-y-1">
          <h2 className="font-serif text-xl font-semibold text-[#0F213E] flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-[#8A651D]" />
            <span>Flexible Spreadsheet Timetable</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
            <span>{selectedClassLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{workspace?.currentSession?.name || 'Current Session'}</span>
            {workspace?.currentTerm?.name && (
              <>
                <span aria-hidden="true">·</span>
                <span>{workspace.currentTerm.name}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {workspace?.publishedSheet
                ? `Live Published v${workspace.publishedSheet.versionNumber}`
                : 'Not published yet'}
            </span>
            {isDirty && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-[#B45309]">Unsaved changes</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            variant="secondary"
            size="sm"
            icon={<Upload className="w-3.5 h-3.5" />}
            loading={isBusy('import-tt-parse')}
            loadingLabel="Reading Excel..."
            onClick={() => fileInputRef.current?.click()}
          >
            Import Excel
          </ActionButton>
          <ActionButton
            variant="secondary"
            size="sm"
            icon={<Download className="w-3.5 h-3.5" />}
            loading={isBusy('export-tt-xlsx')}
            loadingLabel="Exporting..."
            onClick={() => void handleExportXlsx()}
          >
            Export XLSX
          </ActionButton>
          <ActionButton
            variant="secondary"
            size="sm"
            icon={<Printer className="w-3.5 h-3.5" />}
            loading={isBusy('export-tt-pdf')}
            loadingLabel="Generating PDF..."
            onClick={() => void handleExportPdf()}
          >
            Print / PDF
          </ActionButton>
          {!isViewingHistorical && (
            <>
              <ActionButton
                variant="secondary"
                size="sm"
                icon={<Save className="w-3.5 h-3.5" />}
                loading={isBusy('save-tt-draft')}
                loadingLabel="Saving Draft..."
                onClick={() => void handleSaveDraft()}
              >
                Save Draft
              </ActionButton>
              <ActionButton
                variant="gold"
                size="sm"
                icon={<Send className="w-3.5 h-3.5" />}
                loading={isBusy('publish-tt')}
                loadingLabel="Publishing..."
                disabled={blockingConflicts.length > 0}
                onClick={() => setPublishConfirmOpen(true)}
              >
                Publish Timetable
              </ActionButton>
            </>
          )}
        </div>
      </div>

      {/* 12 Official Classes Selector Strip */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#475569] uppercase tracking-wide">
            Select Class (12 Official Classes)
          </span>
          <div className="flex items-center gap-2">
            <History className="w-3.5 h-3.5 text-[#8A651D]" />
            <label htmlFor="tt-version-select" className="text-xs text-[#64748B]">
              View:
            </label>
            <select
              id="tt-version-select"
              value={String(viewingVersionId)}
              onChange={(e) => void handleSelectVersion(e.target.value)}
              className="px-2.5 py-1 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md font-medium text-[#0F213E]"
            >
              <option value="draft">Editable Draft</option>
              {(workspace?.versions || []).map((v) => (
                <option key={v.id} value={String(v.id)}>
                  Version {v.versionNumber} ({v.status === 'published' ? 'Live' : 'Archived'})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
          {(workspace?.classSummaries || []).map((cs) => {
            const active = cs.classId === selectedClassId;
            return (
              <button
                key={cs.classId}
                type="button"
                onClick={() => {
                  if (cs.classId !== selectedClassId) {
                    void loadWorkspace(cs.classId);
                  }
                }}
                className={`text-left px-3 py-2 rounded-md border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0F213E] text-[#FAF7F0] border-[#0F213E]'
                    : 'bg-[#FAF7F0] text-[#0F213E] border-[#E4DFD5] hover:border-[#C59B43]'
                }`}
              >
                <p className="text-xs font-semibold truncate">
                  {formatClassLabel(cs.className, cs.arm)}
                </p>
                <p
                  className={`text-[11px] mt-0.5 tabular-nums ${
                    active ? 'text-[#E2D4AF]' : 'text-[#64748B]'
                  }`}
                >
                  {cs.publishedVersion ? `v${cs.publishedVersion} · ` : ''}
                  {cs.lessonCount} lesson{cs.lessonCount === 1 ? '' : 's'}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Historical Version Banner & Restore */}
      {isViewingHistorical && historicalPreviewSheet && (
        <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#0F213E]">
                Viewing Version {historicalPreviewSheet.versionNumber} (
                {historicalPreviewSheet.status === 'published'
                  ? 'Currently Live'
                  : 'Archived Historical Snapshot'}
                )
              </p>
              <p className="text-xs text-[#64748B]">
                Published{' '}
                {historicalPreviewSheet.publishedAt
                  ? formatUtcToLagosDateTime(historicalPreviewSheet.publishedAt)
                  : '—'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={() => void handleSelectVersion('draft')}
              >
                Back to Editable Draft
              </ActionButton>
              <ActionButton
                variant="primary"
                size="sm"
                icon={<RotateCcw className="w-3.5 h-3.5" />}
                loading={isBusy('restore-tt-version')}
                loadingLabel="Restoring..."
                onClick={() =>
                  historicalPreviewSheet.id && void handleRestoreVersion(historicalPreviewSheet.id)
                }
              >
                Restore Version to Draft
              </ActionButton>
            </div>
          </div>
          <ClassTimetableReadOnly sheet={historicalPreviewSheet} />
        </div>
      )}

      {/* Editable Excel Spreadsheet Workspace (Days Vertically as Rows, Periods Horizontally as Columns) */}
      {!isViewingHistorical && (
        <div className="space-y-3">
          {/* Sheet Title & Spreadsheet Formatting Toolbar */}
          <div className="bg-[#FAF7F0] border border-[#D8D0C2] rounded-lg p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                <label
                  htmlFor="tt-sheet-title"
                  className="text-xs font-semibold text-[#475569] whitespace-nowrap"
                >
                  Sheet Title:
                </label>
                <input
                  id="tt-sheet-title"
                  value={grid.title}
                  onChange={(e) => {
                    const val = e.target.value;
                    setGrid((prev) => ({ ...prev, title: val }));
                    setIsDirty(true);
                  }}
                  className="px-2.5 py-1.5 text-sm font-semibold text-[#0F213E] bg-white border border-[#CBD5E1] rounded-md w-full max-w-sm"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Undo2 className="w-3.5 h-3.5" />}
                  disabled={undoStack.length === 0}
                  title="Undo (Ctrl+Z)"
                  onClick={handleUndo}
                >
                  Undo
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Redo2 className="w-3.5 h-3.5" />}
                  disabled={redoStack.length === 0}
                  title="Redo (Ctrl+Y)"
                  onClick={handleRedo}
                >
                  Redo
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Clipboard className="w-3.5 h-3.5" />}
                  disabled={!resolvedActiveCellCoord}
                  title="Copy Cell (Ctrl+C)"
                  onClick={handleCopyCell}
                >
                  Copy
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<ClipboardPaste className="w-3.5 h-3.5" />}
                  disabled={!resolvedActiveCellCoord || !clipboardCell}
                  title="Paste Cell (Ctrl+V)"
                  onClick={handlePasteCell}
                >
                  Paste
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Eraser className="w-3.5 h-3.5" />}
                  disabled={!resolvedActiveCellCoord}
                  title="Clear Cell (Del)"
                  onClick={() => handleClearCell()}
                >
                  Clear
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Combine className="w-3.5 h-3.5" />}
                  disabled={!canMergeSelection}
                  title="Hold Shift and click another cell to select range, then Merge"
                  onClick={handleMergeSelected}
                >
                  Merge Range
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Split className="w-3.5 h-3.5" />}
                  disabled={!activeMergeInfo?.merge}
                  onClick={handleUnmergeActive}
                >
                  Unmerge
                </ActionButton>
              </div>
            </div>

            {/* Row/Column Structure Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E4DFD5]">
              <div className="flex flex-wrap items-center gap-2">
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Rows3 className="w-3.5 h-3.5" />}
                  onClick={handleAddRow}
                >
                  + Add Day Row
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Columns3 className="w-3.5 h-3.5" />}
                  onClick={() => handleAddColumn('lesson')}
                >
                  + Add Lesson Period Column
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Plus className="w-3.5 h-3.5" />}
                  onClick={() => handleAddColumn('break')}
                >
                  + Add Break / Activity Column
                </ActionButton>
              </div>

              <ActionButton
                variant="secondary"
                size="sm"
                loading={isBusy('validate-tt')}
                loadingLabel="Validating..."
                onClick={() => void handleValidateServer()}
              >
                Check School Conflicts
              </ActionButton>
            </div>
          </div>

          {/* Excel Formula / Active Cell Inspector Bar */}
          {activeMasterCell && activeRowObj && activeColObj && (
            <div className="bg-white border border-[#CBD5E1] rounded-lg p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEAE0] pb-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold px-2 py-0.5 bg-[#0F213E] text-[#FAF7F0] rounded">
                    {activeCellRefCode}
                  </span>
                  <span className="font-semibold text-[#0F213E]">
                    {activeRowObj.label} · {activeColObj.label}
                  </span>
                  <span className="font-mono tabular-nums text-[#64748B]">
                    ({formatHHMMTo12h(activeColObj.startTime)} – {formatHHMMTo12h(activeColObj.endTime)})
                  </span>
                  {activeMergeInfo?.merge && (
                    <span className="text-[#8A651D] font-medium">
                      · Merged {activeMergeInfo.merge.rowSpan} row
                      {activeMergeInfo.merge.rowSpan > 1 ? 's' : ''} ×{' '}
                      {activeMergeInfo.merge.colSpan} col
                      {activeMergeInfo.merge.colSpan > 1 ? 's' : ''}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-[#64748B]">
                  Tap or double-click any cell to edit · Shift+Click cells to select range for merging
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                    Cell Type
                  </label>
                  <select
                    value={activeMasterCell.cellType}
                    onChange={(e) => {
                      const nextType = e.target.value as TimetableCellType;
                      upsertCell(activeMasterCell.rowKey, activeMasterCell.colKey, {
                        cellType: nextType,
                        subjectId: nextType === 'lesson' ? activeMasterCell.subjectId : null,
                        teacherId: nextType === 'lesson' ? activeMasterCell.teacherId : null,
                        customLabel:
                          nextType === 'lesson' || nextType === 'empty'
                            ? null
                            : activeMasterCell.customLabel || activeColObj.label,
                        bgColor:
                          nextType === 'lunch'
                            ? 'emerald'
                            : nextType === 'break' || nextType === 'assembly'
                              ? 'amber'
                              : nextType === 'activity'
                                ? 'sky'
                                : null,
                      });
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  >
                    <option value="lesson">Lesson</option>
                    <option value="break">Break</option>
                    <option value="assembly">Assembly</option>
                    <option value="lunch">Lunch</option>
                    <option value="activity">Special Activity</option>
                    <option value="empty">Empty / Free</option>
                  </select>
                </div>

                {activeMasterCell.cellType === 'lesson' ? (
                  <>
                    <div className="lg:col-span-2">
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        Subject ({selectedClassLabel})
                      </label>
                      <select
                        value={activeMasterCell.subjectId ? String(activeMasterCell.subjectId) : ''}
                        onChange={(e) => {
                          const subjId = e.target.value ? Number(e.target.value) : null;
                          const matchingTeachers = subjId
                            ? classTeacherAssignments.filter((t) => t.subjectId === subjId)
                            : [];
                          upsertCell(activeMasterCell.rowKey, activeMasterCell.colKey, {
                            subjectId: subjId,
                            teacherId:
                              matchingTeachers.length === 1
                                ? matchingTeachers[0].teacherId
                                : matchingTeachers.some(
                                      (t) => t.teacherId === activeMasterCell.teacherId
                                    )
                                  ? activeMasterCell.teacherId
                                  : null,
                          });
                        }}
                        className="w-full px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      >
                        <option value="">Select subject...</option>
                        {classSubjects.map((s) => (
                          <option key={s.subjectId} value={s.subjectId}>
                            {s.subjectName}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="lg:col-span-2">
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        Assigned Teacher
                      </label>
                      <select
                        value={activeMasterCell.teacherId ? String(activeMasterCell.teacherId) : ''}
                        disabled={!activeMasterCell.subjectId}
                        onChange={(e) =>
                          upsertCell(activeMasterCell.rowKey, activeMasterCell.colKey, {
                            teacherId: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md disabled:opacity-60"
                      >
                        <option value="">
                          {!activeMasterCell.subjectId
                            ? 'Pick subject first...'
                            : teachersForActiveSubject.length === 0
                              ? 'No teacher assigned yet'
                              : 'Select teacher...'}
                        </option>
                        {teachersForActiveSubject.map((t) => (
                          <option key={t.teacherId} value={t.teacherId}>
                            {t.teacherName} ({t.teacherCode})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="lg:col-span-2">
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        Room / Location (Optional)
                      </label>
                      <input
                        placeholder="e.g. Science Lab 1"
                        value={activeMasterCell.room || ''}
                        onChange={(e) =>
                          upsertCell(activeMasterCell.rowKey, activeMasterCell.colKey, {
                            room: e.target.value || null,
                          })
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                      />
                    </div>

                    <div className="sm:col-span-2 lg:col-span-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-[#475569]">
                          Cell Custom Time (Optional Override)
                        </span>
                        {(activeMasterCell.startTimeOverride || activeMasterCell.endTimeOverride) && (
                          <button
                            type="button"
                            onClick={() =>
                              upsertCell(activeMasterCell.rowKey, activeMasterCell.colKey, {
                                startTimeOverride: null,
                                endTimeOverride: null,
                              })
                            }
                            className="text-[11px] font-semibold text-[#8A651D] hover:underline cursor-pointer"
                          >
                            Reset to slot
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <TimePicker12h
                          compact
                          ariaLabel="Cell custom start time"
                          value={activeMasterCell.startTimeOverride || activeColObj.startTime}
                          onChange={(next) =>
                            upsertCell(activeMasterCell.rowKey, activeMasterCell.colKey, {
                              startTimeOverride: next,
                              endTimeOverride:
                                activeMasterCell.endTimeOverride || activeColObj.endTime,
                            })
                          }
                        />
                        <span className="text-xs text-[#64748B]">to</span>
                        <TimePicker12h
                          compact
                          ariaLabel="Cell custom end time"
                          value={activeMasterCell.endTimeOverride || activeColObj.endTime}
                          onChange={(next) =>
                            upsertCell(activeMasterCell.rowKey, activeMasterCell.colKey, {
                              startTimeOverride:
                                activeMasterCell.startTimeOverride || activeColObj.startTime,
                              endTimeOverride: next,
                            })
                          }
                        />
                      </div>
                    </div>
                  </>
                ) : activeMasterCell.cellType !== 'empty' ? (
                  <div className="sm:col-span-2 lg:col-span-9">
                    <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                      Break / Activity Title
                    </label>
                    <input
                      placeholder="e.g. Short Break, Morning Assembly, Lunch"
                      value={activeMasterCell.customLabel || ''}
                      onChange={(e) =>
                        upsertCell(activeMasterCell.rowKey, activeMasterCell.colKey, {
                          customLabel: e.target.value,
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                ) : (
                  <div className="sm:col-span-2 lg:col-span-9 text-xs text-[#64748B] py-1.5">
                    Empty cell. Switch Cell Type to Lesson or Break to schedule content.
                  </div>
                )}

                <div className="lg:col-span-1">
                  <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                    Highlight
                  </label>
                  <select
                    value={activeMasterCell.bgColor || ''}
                    onChange={(e) =>
                      upsertCell(activeMasterCell.rowKey, activeMasterCell.colKey, {
                        bgColor: e.target.value || null,
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  >
                    <option value="">Default</option>
                    <option value="amber">Amber</option>
                    <option value="emerald">Emerald</option>
                    <option value="sky">Sky</option>
                    <option value="rose">Rose</option>
                    <option value="slate">Slate</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Validation Conflicts Summary */}
          {activeConflicts.length > 0 && (
            <div
              className={`rounded-lg border p-3.5 space-y-2 ${
                blockingConflicts.length > 0
                  ? 'bg-[#FEF2F2] border-[#FECACA]'
                  : 'bg-[#FFFBEB] border-[#FDE68A]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p
                  className={`text-xs font-semibold flex items-center gap-1.5 ${
                    blockingConflicts.length > 0 ? 'text-[#991B1B]' : 'text-[#92400E]'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {blockingConflicts.length > 0
                      ? `${blockingConflicts.length} Blocking Conflict${blockingConflicts.length === 1 ? '' : 's'} (Resolve before Publishing)`
                      : `${activeConflicts.length} Advisory Notice${activeConflicts.length === 1 ? '' : 's'}`}
                  </span>
                </p>
              </div>
              <ul className="space-y-1 max-h-36 overflow-y-auto">
                {activeConflicts.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => {
                        if (c.rowKey && c.colKey) {
                          setActiveCoord({ rowKey: c.rowKey, colKey: c.colKey });
                          setSelectionAnchor(null);
                        }
                      }}
                      className={`text-left text-xs hover:underline cursor-pointer ${
                        c.severity === 'error' ? 'text-[#991B1B]' : 'text-[#92400E]'
                      }`}
                    >
                      · {c.message}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-[11px] text-[#64748B] sm:hidden">
            Swipe horizontally across periods to edit any day slot, or tap a cell to edit it in the inspector above.
          </p>

          {/* Interactive Excel Spreadsheet Grid (Responsive Horizontal Scroll + Sticky Day Column) */}
          <div
            role="grid"
            tabIndex={0}
            onKeyDown={handleGridKeyDown}
            className="overflow-x-auto border border-[#CBD5E1] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#C59B43]/50"
          >
            <table className="w-full border-collapse text-xs select-none">
              <thead>
                {/* Subtle Excel Column Letters Strip */}
                <tr className="bg-[#E2E8F0]/70 text-[#475569] border-b border-[#CBD5E1]">
                  <th className="sticky left-0 z-30 bg-[#E2E8F0] w-8 min-w-[32px] py-1 text-center font-mono text-[10px] border-r border-[#CBD5E1]">
                    #
                  </th>
                  <th className="sticky left-8 z-30 bg-[#E2E8F0] w-44 min-w-[168px] py-1 text-center font-mono text-[10px] border-r border-[#CBD5E1] shadow-[1px_0_0_#CBD5E1]">
                    Day Row
                  </th>
                  {grid.columns.map((col, cIdx) => (
                    <th
                      key={`letter-${col.key}`}
                      className="py-1 text-center font-mono text-[10px] font-semibold border-r last:border-r-0 border-[#CBD5E1]"
                    >
                      {getExcelColLetter(cIdx)}
                    </th>
                  ))}
                </tr>

                {/* Editable Period Columns (Label, Type, AM/PM Start & End, Duration, Reorder, Merge All Days) */}
                <tr className="bg-[#EFE9DC] text-[#0F213E] border-b-2 border-[#0F213E]">
                  <th className="sticky left-0 z-30 bg-[#EFE9DC] py-2 px-1 text-center font-mono text-[11px] border-r border-[#D8D0C2]" />
                  <th className="sticky left-8 z-30 bg-[#EFE9DC] py-2 px-2.5 text-left font-semibold border-r border-[#D8D0C2] shadow-[1px_0_0_#D8D0C2]">
                    Day
                  </th>
                  {grid.columns.map((col, cIdx) => {
                    const dur = computeDurationMinutes(col.startTime, col.endTime);
                    const isColMergedAll = grid.merges.some(
                      (m) =>
                        m.startColKey === col.key &&
                        m.startRowKey === grid.rows[0]?.key &&
                        m.rowSpan === grid.rows.length
                    );
                    const headerTint =
                      col.colType === 'lunch'
                        ? 'bg-[#E6F7F0]'
                        : col.colType === 'break' || col.colType === 'assembly'
                          ? 'bg-[#FDF3D7]'
                          : col.colType === 'activity'
                            ? 'bg-[#EBF2FE]'
                            : '';

                    return (
                      <th
                        key={col.key}
                        className={`p-2 border-r last:border-r-0 border-[#D8D0C2] min-w-[208px] align-top font-normal ${headerTint}`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1">
                            <input
                              value={col.label}
                              aria-label={`Period column ${cIdx + 1} label`}
                              onChange={(e) => {
                                const val = e.target.value;
                                applyGridChange((prev) => {
                                  prev.columns[cIdx].label = val;
                                  return prev;
                                });
                              }}
                              className="w-full px-2 py-1 text-xs font-semibold text-center text-[#0F213E] bg-white/90 hover:bg-white focus:bg-white border border-[#D8D0C2] focus:border-[#C59B43] rounded"
                            />
                            <div className="flex items-center shrink-0">
                              <button
                                type="button"
                                disabled={cIdx === 0}
                                title="Move period left"
                                onClick={() => handleMoveColumn(cIdx, -1)}
                                className="p-1 text-[#64748B] hover:text-[#0F213E] disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowLeft className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={cIdx === grid.columns.length - 1}
                                title="Move period right"
                                onClick={() => handleMoveColumn(cIdx, 1)}
                                className="p-1 text-[#64748B] hover:text-[#0F213E] disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowRight className="w-3 h-3" />
                              </button>
                              {grid.columns.length > 1 && (
                                <button
                                  type="button"
                                  title="Remove period column"
                                  onClick={() => handleRemoveColumn(col.key)}
                                  className="p-1 text-[#991B1B]/70 hover:text-[#991B1B] cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-1">
                            <select
                              value={col.colType}
                              aria-label={`${col.label} column type`}
                              onChange={(e) => {
                                const nextCt = e.target.value as TimetableColumnType;
                                applyGridChange((prev) => {
                                  prev.columns[cIdx].colType = nextCt;
                                  return prev;
                                });
                              }}
                              className="px-1.5 py-0.5 text-[10px] bg-white border border-[#D8D0C2] rounded text-[#475569]"
                            >
                              <option value="lesson">Lesson Period</option>
                              <option value="break">Break Column</option>
                              <option value="assembly">Assembly Column</option>
                              <option value="lunch">Lunch Column</option>
                              <option value="activity">Activity Column</option>
                            </select>

                            {grid.rows.length > 1 && !isColMergedAll && col.colType !== 'lesson' && (
                              <button
                                type="button"
                                title="Merge this column vertically across all days"
                                onClick={() => handleMergeEntireColumn(col.key)}
                                className="text-[10px] font-semibold text-[#8A651D] hover:underline whitespace-nowrap cursor-pointer"
                              >
                                Merge All Days
                              </button>
                            )}
                          </div>

                          <div className="space-y-1 text-left">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10px] font-medium text-[#64748B]">Start</span>
                              <TimePicker12h
                                compact
                                ariaLabel={`${col.label} start time`}
                                value={col.startTime}
                                onChange={(val) =>
                                  applyGridChange((prev) => {
                                    prev.columns[cIdx].startTime = val;
                                    return prev;
                                  })
                                }
                              />
                            </div>
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10px] font-medium text-[#64748B]">End</span>
                              <TimePicker12h
                                compact
                                ariaLabel={`${col.label} end time`}
                                value={col.endTime}
                                onChange={(val) =>
                                  applyGridChange((prev) => {
                                    prev.columns[cIdx].endTime = val;
                                    return prev;
                                  })
                                }
                              />
                            </div>
                            <p
                              className={`text-[10px] font-mono tabular-nums text-center ${
                                dur > 0 ? 'text-[#64748B]' : 'text-[#991B1B] font-semibold'
                              }`}
                            >
                              {dur > 0
                                ? `${formatHHMMTo12h(col.startTime)} – ${formatHHMMTo12h(col.endTime)} (${dur}m)`
                                : 'Invalid time range'}
                            </p>
                          </div>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody>
                {grid.rows.map((row, rIdx) => (
                  <tr key={row.key} className="border-b last:border-b-0 border-[#D8D0C2]">
                    {/* Sticky Row Number */}
                    <td className="sticky left-0 z-20 bg-[#E2E8F0] text-center font-mono text-[11px] text-[#64748B] border-r border-[#CBD5E1] px-1">
                      {rIdx + 1}
                    </td>

                    {/* Sticky Editable Day Label & Up/Down/Delete */}
                    <td className="sticky left-8 z-20 p-2 bg-[#FAF7F0] border-r border-[#D8D0C2] align-middle shadow-[1px_0_0_#D8D0C2]">
                      <div className="flex items-center gap-1">
                        <input
                          value={row.label}
                          aria-label={`Day row ${rIdx + 1} label`}
                          onChange={(e) => {
                            const val = e.target.value;
                            applyGridChange((prev) => {
                              prev.rows[rIdx].label = val;
                              return prev;
                            });
                          }}
                          className="w-full px-1.5 py-1 text-xs font-semibold text-[#0F213E] bg-white border border-[#E4DFD5] focus:border-[#C59B43] rounded"
                        />
                        <button
                          type="button"
                          disabled={rIdx === 0}
                          title="Move day up"
                          onClick={() => handleMoveRow(rIdx, -1)}
                          className="p-0.5 text-[#64748B] hover:text-[#0F213E] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={rIdx === grid.rows.length - 1}
                          title="Move day down"
                          onClick={() => handleMoveRow(rIdx, 1)}
                          className="p-0.5 text-[#64748B] hover:text-[#0F213E] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        {grid.rows.length > 1 && (
                          <button
                            type="button"
                            title="Delete day row"
                            onClick={() => handleRemoveRow(row.key)}
                            className="p-0.5 text-[#991B1B]/70 hover:text-[#991B1B] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>

                    {/* Spreadsheet Cells */}
                    {grid.columns.map((col, cIdx) => {
                      const mergeInfo = mergeLookup.get(`${row.key}::${col.key}`);
                      if (mergeInfo?.hidden) return null;

                      const cellKey = `${row.key}::${col.key}`;
                      const cell = cellMap.get(cellKey);
                      const effType: TimetableCellType =
                        cell?.cellType ?? (col.colType !== 'lesson' ? col.colType : 'empty');

                      const isActive =
                        resolvedActiveCellCoord?.rowKey === row.key &&
                        resolvedActiveCellCoord?.colKey === col.key;
                      const inRange = isCellInSelectionRange(rIdx, cIdx);
                      const isInlineEditing = editingCellKey === cellKey;
                      const cellConflicts = conflictsByCell.get(cellKey) || [];
                      const hasErrorConflict = cellConflicts.some((c) => c.severity === 'error');
                      const hasWarnConflict =
                        !hasErrorConflict && cellConflicts.some((c) => c.severity === 'warning');

                      const defaultBg =
                        effType === 'lunch'
                          ? 'bg-[#ECFDF5] text-[#065F46]'
                          : effType === 'break' || effType === 'assembly'
                            ? 'bg-[#FEF3C7] text-[#78350F]'
                            : effType === 'activity'
                              ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                              : effType === 'lesson'
                                ? 'bg-white text-[#0F213E]'
                                : 'bg-[#FAFAFA] text-[#94A3B8]';

                      const bgClass =
                        cell?.bgColor && CELL_TINT_CLASSES[cell.bgColor]
                          ? CELL_TINT_CLASSES[cell.bgColor]
                          : defaultBg;

                      const subjName = cell?.subjectId
                        ? classSubjectMap.get(cell.subjectId)?.subjectName ??
                          cell.subjectName ??
                          'Invalid Subject'
                        : cell?.subjectName ?? null;
                      const teacherName = cell?.teacherId
                        ? classTeacherAssignments.find((t) => t.teacherId === cell.teacherId)
                            ?.teacherName ??
                          cell.teacherName ??
                          'Unassigned Teacher'
                        : cell?.teacherName ?? null;

                      const spanProps = mergeInfo?.merge
                        ? {
                            rowSpan: mergeInfo.merge.rowSpan,
                            colSpan: mergeInfo.merge.colSpan,
                          }
                        : {};

                      return (
                        <td
                          key={col.key}
                          {...spanProps}
                          onClick={(e) => {
                            if (e.shiftKey && activeCoord) {
                              if (!selectionAnchor) setSelectionAnchor(activeCoord);
                            } else {
                              setSelectionAnchor(null);
                            }
                            setActiveCoord({ rowKey: row.key, colKey: col.key });
                            if (editingCellKey && editingCellKey !== cellKey) {
                              setEditingCellKey(null);
                            }
                          }}
                          onDoubleClick={() => {
                            setActiveCoord({ rowKey: row.key, colKey: col.key });
                            setSelectionAnchor(null);
                            setEditingCellKey(cellKey);
                          }}
                          className={`relative p-2 border-r last:border-r-0 border-[#CBD5E1] align-top cursor-pointer transition-shadow ${bgClass} ${
                            hasErrorConflict
                              ? 'ring-2 ring-inset ring-[#DC2626]'
                              : isActive
                                ? 'ring-2 ring-inset ring-[#0F213E]'
                                : inRange
                                  ? 'ring-2 ring-inset ring-[#C59B43]'
                                  : hasWarnConflict
                                    ? 'ring-1 ring-inset ring-[#D97706]'
                                    : 'hover:bg-[#FAF7F0]/70'
                          }`}
                        >
                          {isInlineEditing ? (
                            <div
                              className="space-y-1.5 bg-white p-1.5 rounded border border-[#0F213E] shadow-sm text-left"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <select
                                  value={
                                    cell?.cellType ??
                                    (col.colType !== 'lesson' ? col.colType : 'lesson')
                                  }
                                  onChange={(e) => {
                                    const nt = e.target.value as TimetableCellType;
                                    upsertCell(row.key, col.key, {
                                      cellType: nt,
                                      subjectId: nt === 'lesson' ? cell?.subjectId ?? null : null,
                                      teacherId: nt === 'lesson' ? cell?.teacherId ?? null : null,
                                      customLabel:
                                        nt === 'lesson' || nt === 'empty'
                                          ? null
                                          : cell?.customLabel || col.label,
                                    });
                                  }}
                                  className="px-1.5 py-1 text-[11px] bg-[#FAF7F0] border border-[#CBD5E1] rounded"
                                >
                                  <option value="lesson">Lesson</option>
                                  <option value="break">Break</option>
                                  <option value="assembly">Assembly</option>
                                  <option value="lunch">Lunch</option>
                                  <option value="activity">Activity</option>
                                  <option value="empty">Empty</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() => setEditingCellKey(null)}
                                  className="px-1.5 py-0.5 text-[10px] font-semibold bg-[#0F213E] text-white rounded cursor-pointer"
                                >
                                  Done
                                </button>
                              </div>

                              {(cell?.cellType ??
                                (col.colType !== 'lesson' ? col.colType : 'lesson')) ===
                              'lesson' ? (
                                <>
                                  <select
                                    autoFocus
                                    value={cell?.subjectId ? String(cell.subjectId) : ''}
                                    onChange={(e) => {
                                      const sid = e.target.value ? Number(e.target.value) : null;
                                      const matchTeachers = sid
                                        ? classTeacherAssignments.filter(
                                            (t) => t.subjectId === sid
                                          )
                                        : [];
                                      upsertCell(row.key, col.key, {
                                        cellType: 'lesson',
                                        subjectId: sid,
                                        teacherId:
                                          matchTeachers.length === 1
                                            ? matchTeachers[0].teacherId
                                            : null,
                                      });
                                    }}
                                    className="w-full px-1.5 py-1 text-[11px] bg-[#FAF7F0] border border-[#CBD5E1] rounded"
                                  >
                                    <option value="">Subject...</option>
                                    {classSubjects.map((s) => (
                                      <option key={s.subjectId} value={s.subjectId}>
                                        {s.subjectName}
                                      </option>
                                    ))}
                                  </select>
                                  <select
                                    value={cell?.teacherId ? String(cell.teacherId) : ''}
                                    disabled={!cell?.subjectId}
                                    onChange={(e) =>
                                      upsertCell(row.key, col.key, {
                                        cellType: 'lesson',
                                        teacherId: e.target.value ? Number(e.target.value) : null,
                                      })
                                    }
                                    className="w-full px-1.5 py-1 text-[11px] bg-[#FAF7F0] border border-[#CBD5E1] rounded disabled:opacity-60"
                                  >
                                    <option value="">Teacher...</option>
                                    {classTeacherAssignments
                                      .filter((t) => t.subjectId === cell?.subjectId)
                                      .map((t) => (
                                        <option key={t.teacherId} value={t.teacherId}>
                                          {t.teacherName}
                                        </option>
                                      ))}
                                  </select>
                                  <input
                                    placeholder="Room (optional)"
                                    value={cell?.room || ''}
                                    onChange={(e) =>
                                      upsertCell(row.key, col.key, {
                                        cellType: 'lesson',
                                        room: e.target.value || null,
                                      })
                                    }
                                    className="w-full px-1.5 py-1 text-[11px] bg-[#FAF7F0] border border-[#CBD5E1] rounded"
                                  />
                                </>
                              ) : (
                                <input
                                  autoFocus
                                  placeholder="Activity label"
                                  value={cell?.customLabel || ''}
                                  onChange={(e) =>
                                    upsertCell(row.key, col.key, {
                                      cellType:
                                        cell?.cellType ??
                                        (col.colType !== 'lesson' ? col.colType : 'activity'),
                                      customLabel: e.target.value,
                                    })
                                  }
                                  className="w-full px-1.5 py-1 text-[11px] bg-[#FAF7F0] border border-[#CBD5E1] rounded"
                                />
                              )}
                            </div>
                          ) : effType === 'break' ||
                            effType === 'assembly' ||
                            effType === 'lunch' ||
                            effType === 'activity' ? (
                            <div className="min-h-[42px] flex flex-col items-center justify-center text-center gap-0.5">
                              <p className="font-semibold text-xs">
                                {cell?.customLabel || col.label}
                              </p>
                              {mergeInfo?.merge && (
                                <span className="text-[10px] opacity-75">
                                  {mergeInfo.merge.rowSpan > 1
                                    ? `${mergeInfo.merge.rowSpan} days`
                                    : `${mergeInfo.merge.colSpan} col${mergeInfo.merge.colSpan > 1 ? 's' : ''}`}
                                </span>
                              )}
                            </div>
                          ) : effType === 'lesson' && (subjName || cell?.subjectId) ? (
                            <div className="min-h-[46px] space-y-0.5">
                              <p className="font-semibold text-xs leading-snug text-[#0F213E]">
                                {subjName}
                              </p>
                              <p className="text-[11px] text-[#475569] leading-tight">
                                {teacherName || 'No teacher selected'}
                              </p>
                              {cell?.room && (
                                <p className="text-[10px] text-[#8A651D] font-medium">
                                  {cell.room}
                                </p>
                              )}
                              {cell?.startTimeOverride && cell?.endTimeOverride && (
                                <p className="text-[10px] font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                                  {formatHHMMTo12h(cell.startTimeOverride)} –{' '}
                                  {formatHHMMTo12h(cell.endTimeOverride)}
                                </p>
                              )}
                              {hasErrorConflict && (
                                <p className="text-[10px] font-semibold text-[#DC2626] flex items-center gap-1 pt-0.5">
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  Conflict
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="min-h-[46px] flex items-center justify-center text-[11px] text-[#CBD5E1]">
                              Double-click
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Guided Excel Import Modal */}
      {importModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B182E]/70 backdrop-blur-xs"
        >
          <div className="bg-white border border-[#E4DFD5] rounded-lg max-w-4xl w-full max-h-[90vh] flex flex-col shadow-xl">
            <div className="p-5 border-b border-[#E4DFD5] flex items-center justify-between gap-3">
              <div>
                <h3 className="font-serif text-lg font-semibold text-[#0F213E]">
                  Guided Excel Timetable Import
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  {importModal.fileName} · Target Class: {selectedClassLabel} ·{' '}
                  {importModal.rows.length} day rows, {importModal.columns.length} period columns detected
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModal(null)}
                aria-label="Close import preview"
                className="p-1.5 text-[#64748B] hover:text-[#0F213E] rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {importModal.sheetNames.length > 1 && (
                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-[#475569]">Worksheet:</label>
                  <select
                    value={importModal.selectedSheetIndex}
                    onChange={(e) => void handleSwitchImportWorksheet(Number(e.target.value))}
                    className="px-2.5 py-1 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md"
                  >
                    {importModal.sheetNames.map((name, idx) => (
                      <option key={name} value={idx}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Import Diagnostics & Conflicts */}
              {importModal.diagnostics.length === 0 && importModal.conflicts.length === 0 ? (
                <div className="p-3 rounded-md bg-[#F0FDF4] border border-[#BBF7D0] text-xs text-[#166534] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    All subjects, assigned teachers, times, and merged cells validated cleanly with zero conflicts.
                  </span>
                </div>
              ) : (
                <div className="p-3 rounded-md bg-[#FFFBEB] border border-[#FDE68A] space-y-1.5">
                  <p className="text-xs font-semibold text-[#92400E]">
                    Validation Findings ({importModal.diagnostics.length + importModal.conflicts.length}):
                  </p>
                  <p className="text-[11px] text-[#78350F]">
                    You can still load this schedule into the editable draft to correct highlighted cells before saving or publishing.
                  </p>
                  <ul className="space-y-1 max-h-36 overflow-y-auto text-xs text-[#92400E]">
                    {importModal.diagnostics.map((d, idx) => (
                      <li key={`diag-${idx}`}>
                        · [{d.severity.toUpperCase()}] {d.message}
                      </li>
                    ))}
                    {importModal.conflicts.map((c) => (
                      <li key={`conf-${c.id}`}>
                        · [{c.severity.toUpperCase()}] {c.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Preview Table (Days as Rows, Periods as Columns) */}
              <div className="overflow-x-auto border border-[#D8D0C2] rounded-lg">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#EFE9DC] text-[#0F213E] border-b border-[#D8D0C2]">
                      <th className="sticky left-0 z-10 bg-[#EFE9DC] py-2 px-2.5 text-left border-r border-[#D8D0C2]">
                        Day
                      </th>
                      {importModal.columns.map((col) => (
                        <th
                          key={col.key}
                          className="py-2 px-2.5 text-center border-r last:border-r-0 border-[#D8D0C2] min-w-[130px]"
                        >
                          <p>{col.label}</p>
                          <p className="font-mono tabular-nums text-[10px] font-normal text-[#475569] whitespace-nowrap">
                            {formatHHMMTo12h(col.startTime)} – {formatHHMMTo12h(col.endTime)}
                          </p>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {importModal.rows.map((row) => (
                      <tr key={row.key} className="border-b last:border-b-0 border-[#E4DFD5]">
                        <td className="sticky left-0 z-10 py-1.5 px-2.5 font-semibold bg-[#FAF7F0] border-r border-[#D8D0C2] whitespace-nowrap">
                          {row.label}
                        </td>
                        {importModal.columns.map((col) => {
                          const mInfo = importMergeLookup.get(`${row.key}::${col.key}`);
                          if (mInfo?.hidden) return null;
                          const cell = importModal.cells.find(
                            (c) => c.rowKey === row.key && c.colKey === col.key
                          );
                          const spanProps = mInfo?.merge
                            ? {
                                rowSpan: mInfo.merge.rowSpan,
                                colSpan: mInfo.merge.colSpan,
                              }
                            : {};
                          return (
                            <td
                              key={col.key}
                              {...spanProps}
                              className="py-1.5 px-2 border-r last:border-r-0 border-[#E4DFD5] align-top"
                            >
                              {cell?.cellType === 'lesson' ? (
                                <div>
                                  <p
                                    className={`font-semibold ${
                                      cell.subjectId ? 'text-[#0F213E]' : 'text-[#DC2626]'
                                    }`}
                                  >
                                    {cell.subjectName || 'Unmatched Subject'}
                                  </p>
                                  {cell.teacherName && (
                                    <p
                                      className={`text-[11px] ${
                                        cell.teacherId ? 'text-[#64748B]' : 'text-[#DC2626]'
                                      }`}
                                    >
                                      {cell.teacherName}
                                    </p>
                                  )}
                                </div>
                              ) : cell?.customLabel ? (
                                <span className="font-semibold text-[#78350F] block text-center">
                                  {cell.customLabel}
                                </span>
                              ) : (
                                <span className="text-[#CBD5E1] block text-center">—</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="p-4 border-t border-[#E4DFD5] flex flex-wrap items-center justify-end gap-3 bg-[#FAF7F0]">
              <ActionButton variant="secondary" size="md" onClick={() => setImportModal(null)}>
                Cancel
              </ActionButton>
              <ActionButton
                variant="primary"
                size="md"
                onClick={handleApplyImportedToDraft}
              >
                Load into Spreadsheet Draft
              </ActionButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
