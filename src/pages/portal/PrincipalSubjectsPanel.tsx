import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  Edit3,
  Plus,
  Power,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  ActionButton,
  ConfirmModal,
  EmptyState,
  useAsyncLock,
} from '../../components/PortalUi';
import { formatClassLabel } from '../../lib/academic-helpers';

interface SubjectItem {
  id: number;
  name: string;
  code: string;
  section: string;
  isActive: boolean;
  assignedClassCount?: number;
  recordCount?: number;
  canDelete?: boolean;
}

interface ClassSubjectItem {
  id: number;
  classId: number;
  className: string;
  arm: string;
  subjectId: number;
  subjectName: string;
  subjectCode: string;
  subjectSection?: string;
  subjectIsActive?: boolean;
  isActive: boolean;
  availableFromSessionId: number | null;
  availableFromSessionName: string | null;
  recordCount?: number;
  canDelete?: boolean;
}

interface ClassItem {
  id: number;
  name: string;
  arm: string;
  section: string;
  capacity: number;
  enrolledCount?: number;
  classTeacherId: number | null;
}

interface SessionItem {
  id: number;
  name: string;
  isCurrent: boolean;
  isClosed?: boolean;
}

interface TeacherItem {
  id: number;
  teacherCode: string;
  firstName: string;
  lastName: string;
  employmentStatus?: string;
}

interface AssignmentItem {
  id: number;
  teacherId: number;
  teacherName: string;
  teacherCode: string;
  classId: number;
  className: string;
  arm: string;
  subjectId: number;
  subjectName: string;
  subjectCode: string;
  isClassTeacher: boolean;
  isActive: boolean;
}

interface PrincipalSubjectsPanelProps {
  academicsData: {
    classes: ClassItem[];
    sessions?: SessionItem[];
    subjects: SubjectItem[];
    classSubjects: ClassSubjectItem[];
    assignments: AssignmentItem[];
    teachers: TeacherItem[];
  };
  apiFetch: <T = any>(path: string, init?: RequestInit) => Promise<T>;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
  onReload: () => Promise<void>;
  onQuickAssignTeacher?: (classId: number, subjectId: number) => void;
}

export function PrincipalSubjectsPanel({
  academicsData,
  apiFetch,
  onSuccess,
  onError,
  onReload,
  onQuickAssignTeacher,
}: PrincipalSubjectsPanelProps) {
  const { isBusy, runWithLock } = useAsyncLock();
  const [subView, setSubView] = useState<'by_class' | 'catalog'>('by_class');

  const classes = academicsData.classes || [];
  const sessions = academicsData.sessions || [];
  const subjects = academicsData.subjects || [];
  const classSubjects = academicsData.classSubjects || [];
  const activeAssignments = useMemo(
    () => (academicsData.assignments || []).filter((a) => a.isActive),
    [academicsData.assignments]
  );

  const [selectedClassId, setSelectedClassId] = useState<number>(classes[0]?.id ?? 0);
  useEffect(() => {
    if (classes.length > 0 && !classes.some((c) => c.id === selectedClassId)) {
      setSelectedClassId(classes[0].id);
    }
  }, [classes, selectedClassId]);

  const [classSearch, setClassSearch] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogStatusFilter, setCatalogStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Add existing subject to selected class
  const [addToClassSubjectId, setAddToClassSubjectId] = useState('');
  const [addToClassSessionId, setAddToClassSessionId] = useState('');

  // Create brand new subject (and optionally link to multiple classes)
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newSubject, setNewSubject] = useState({
    name: '',
    code: '',
    section: 'All',
    availableFromSessionId: '',
    classIds: [] as number[],
  });

  // Edit / rename subject modal/inline
  const [editingSubjectId, setEditingSubjectId] = useState<number | null>(null);
  const [editSubjectForm, setEditSubjectForm] = useState({
    name: '',
    code: '',
    section: 'All',
  });

  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    loadingLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const selectedClass = classes.find((c) => c.id === selectedClassId) ?? classes[0] ?? null;

  const classMappingsForSelected = useMemo(() => {
    if (!selectedClass) return [];
    const q = classSearch.trim().toLowerCase();
    return classSubjects
      .filter((cs) => cs.classId === selectedClass.id)
      .filter((cs) => {
        if (!q) return true;
        return (
          cs.subjectName.toLowerCase().includes(q) ||
          cs.subjectCode.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        return a.subjectName.localeCompare(b.subjectName);
      });
  }, [classSubjects, selectedClass, classSearch]);

  const classSubjectCountMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const cs of classSubjects) {
      if (cs.isActive && cs.subjectIsActive !== false) {
        map.set(cs.classId, (map.get(cs.classId) ?? 0) + 1);
      }
    }
    return map;
  }, [classSubjects]);

  const availableSubjectsForSelectedClass = useMemo(() => {
    if (!selectedClass) return [];
    const linkedIds = new Set(
      classSubjects.filter((cs) => cs.classId === selectedClass.id).map((cs) => cs.subjectId)
    );
    return subjects.filter((s) => s.isActive && !linkedIds.has(s.id));
  }, [subjects, classSubjects, selectedClass]);

  const filteredCatalogSubjects = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return subjects
      .filter((s) => {
        if (catalogStatusFilter === 'active' && !s.isActive) return false;
        if (catalogStatusFilter === 'inactive' && s.isActive) return false;
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          s.code.toLowerCase().includes(q) ||
          s.section.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [subjects, catalogSearch, catalogStatusFilter]);

  const handleAddSubjectToClass = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedClass || !addToClassSubjectId) return;
    await runWithLock('add-class-subject', async () => {
      try {
        await apiFetch('/api/principal/class-subjects', {
          method: 'POST',
          body: JSON.stringify({
            classId: selectedClass.id,
            subjectId: Number(addToClassSubjectId),
            availableFromSessionId: addToClassSessionId ? Number(addToClassSessionId) : null,
          }),
        });
        setAddToClassSubjectId('');
        setAddToClassSessionId('');
        onSuccess(`Added subject to ${formatClassLabel(selectedClass.name, selectedClass.arm)}.`);
        await onReload();
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleUpdateClassSubjectSession = async (
    cs: ClassSubjectItem,
    availableFromSessionId: number | null
  ) => {
    await runWithLock(`cs-sess-${cs.id}`, async () => {
      try {
        await apiFetch(`/api/principal/class-subjects/${cs.id}`, {
          method: 'PUT',
          body: JSON.stringify({ availableFromSessionId }),
        });
        onSuccess(`Updated session availability for ${cs.subjectName}.`);
        await onReload();
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleToggleClassSubjectActive = async (cs: ClassSubjectItem) => {
    const nextActive = !cs.isActive;
    await runWithLock(`cs-toggle-${cs.id}`, async () => {
      try {
        await apiFetch(`/api/principal/class-subjects/${cs.id}`, {
          method: 'PUT',
          body: JSON.stringify({ isActive: nextActive }),
        });
        onSuccess(
          nextActive
            ? `Reactivated ${cs.subjectName} for ${formatClassLabel(cs.className, cs.arm)}.`
            : `Deactivated ${cs.subjectName} for ${formatClassLabel(cs.className, cs.arm)} (all historical records preserved).`
        );
        await onReload();
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleCreateNewSubject = async (e: FormEvent) => {
    e.preventDefault();
    await runWithLock('create-subject-full', async () => {
      try {
        await apiFetch('/api/principal/subjects', {
          method: 'POST',
          body: JSON.stringify({
            name: newSubject.name,
            code: newSubject.code,
            section: newSubject.section,
            availableFromSessionId: newSubject.availableFromSessionId
              ? Number(newSubject.availableFromSessionId)
              : null,
            classIds: newSubject.classIds,
          }),
        });
        setNewSubject({
          name: '',
          code: '',
          section: 'All',
          availableFromSessionId: '',
          classIds: [],
        });
        setShowCreateForm(false);
        onSuccess('Created subject and updated class curriculum.');
        await onReload();
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleSaveSubjectRename = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingSubjectId) return;
    await runWithLock('save-subject-rename', async () => {
      try {
        await apiFetch(`/api/principal/subjects/${editingSubjectId}`, {
          method: 'PUT',
          body: JSON.stringify(editSubjectForm),
        });
        setEditingSubjectId(null);
        onSuccess('Updated subject. Previously published results keep their original subject name.');
        await onReload();
      } catch (err) {
        onError(err);
      }
    });
  };

  const handleToggleGlobalSubject = async (sub: SubjectItem) => {
    const nextActive = !sub.isActive;
    await runWithLock(`sub-toggle-${sub.id}`, async () => {
      try {
        await apiFetch(`/api/principal/subjects/${sub.id}`, {
          method: 'PUT',
          body: JSON.stringify({ isActive: nextActive }),
        });
        onSuccess(
          nextActive
            ? `Reactivated ${sub.name}.`
            : `Deactivated ${sub.name}. Historical academic records remain preserved.`
        );
        await onReload();
      } catch (err) {
        onError(err);
      }
    });
  };

  return (
    <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-5">
      {confirmDialog && (
        <ConfirmModal
          isOpen={Boolean(confirmDialog)}
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          loadingLabel={confirmDialog.loadingLabel}
          danger={confirmDialog.danger}
          onConfirm={() => confirmDialog.onConfirm()}
          onCancel={() => setConfirmDialog(null)}
        />
      )}

      {/* Header & View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFEAE0] pb-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-[#0F213E] flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#8A651D]" />
            <span>School Subjects &amp; Class Curricula</span>
          </h2>
          <p className="text-xs text-[#64748B] mt-1">
            Manage subjects for each of the 12 official classes, configure starting academic sessions, rename or deactivate subjects safely, and link teachers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView('by_class')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md border ${
              subView === 'by_class'
                ? 'bg-[#0F213E] text-[#FAF7F0] border-[#0F213E]'
                : 'bg-[#FAF7F0] text-[#475569] border-[#E4DFD5]'
            }`}
          >
            Subjects by Class
          </button>
          <button
            type="button"
            onClick={() => setSubView('catalog')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md border ${
              subView === 'catalog'
                ? 'bg-[#0F213E] text-[#FAF7F0] border-[#0F213E]'
                : 'bg-[#FAF7F0] text-[#475569] border-[#E4DFD5]'
            }`}
          >
            All School Subjects ({subjects.length})
          </button>
          <ActionButton
            variant="gold"
            size="sm"
            icon={<Plus className="w-3.5 h-3.5" />}
            onClick={() => setShowCreateForm((prev) => !prev)}
          >
            {showCreateForm ? 'Close Form' : 'Add New Subject'}
          </ActionButton>
        </div>
      </div>

      {/* Add New Subject Drawer/Panel */}
      {showCreateForm && (
        <form
          onSubmit={handleCreateNewSubject}
          className="p-4 bg-[#FAF7F0] border border-[#B58D3D] rounded-lg space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-serif text-base font-semibold text-[#0F213E]">
                Add New Curriculum Subject
              </h3>
              <p className="text-xs text-[#64748B]">
                Create a subject and optionally assign it to one or more classes right away.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                Subject Name
              </label>
              <input
                required
                placeholder="e.g. Data Processing"
                value={newSubject.name}
                onChange={(e) => setNewSubject({ ...newSubject, name: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                Subject Code
              </label>
              <input
                required
                placeholder="e.g. DPR201"
                value={newSubject.code}
                onChange={(e) => setNewSubject({ ...newSubject, code: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                School Section
              </label>
              <select
                value={newSubject.section}
                onChange={(e) => setNewSubject({ ...newSubject, section: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md"
              >
                <option value="All">All Sections</option>
                <option value="Junior Secondary">Junior Secondary</option>
                <option value="Senior Secondary">Senior Secondary</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                Available Starting Session
              </label>
              <select
                value={newSubject.availableFromSessionId}
                onChange={(e) =>
                  setNewSubject({ ...newSubject, availableFromSessionId: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md"
              >
                <option value="">Immediate (Current &amp; Future)</option>
                {sessions.map((sess) => (
                  <option key={sess.id} value={sess.id}>
                    From {sess.name} {sess.isCurrent ? '(Current)' : '(Future)'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#0F213E]">
                Assign to Classes (Optional — select any classes that should offer this subject)
              </span>
              <div className="flex flex-wrap gap-2 text-[11px]">
                <button
                  type="button"
                  className="text-[#0F213E] underline"
                  onClick={() =>
                    setNewSubject((prev) => ({
                      ...prev,
                      classIds: classes
                        .filter((c) => c.section === 'Junior Secondary')
                        .map((c) => c.id),
                    }))
                  }
                >
                  Select All JSS
                </button>
                <button
                  type="button"
                  className="text-[#0F213E] underline"
                  onClick={() =>
                    setNewSubject((prev) => ({
                      ...prev,
                      classIds: classes
                        .filter((c) => c.section === 'Senior Secondary')
                        .map((c) => c.id),
                    }))
                  }
                >
                  Select All SS
                </button>
                <button
                  type="button"
                  className="text-[#64748B] underline"
                  onClick={() => setNewSubject((prev) => ({ ...prev, classIds: [] }))}
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
              {classes.map((cls) => {
                const checked = newSubject.classIds.includes(cls.id);
                return (
                  <label
                    key={cls.id}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-xs cursor-pointer ${
                      checked
                        ? 'bg-[#0F213E] text-[#FAF7F0] border-[#0F213E]'
                        : 'bg-white text-[#0F213E] border-[#CBD5E1]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setNewSubject((prev) => ({
                          ...prev,
                          classIds: e.target.checked
                            ? [...prev.classIds, cls.id]
                            : prev.classIds.filter((id) => id !== cls.id),
                        }));
                      }}
                    />
                    <span className="truncate">{formatClassLabel(cls.name, cls.arm)}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <ActionButton
              type="submit"
              variant="primary"
              loading={isBusy('create-subject-full')}
              loadingLabel="Creating Subject..."
            >
              Save New Subject
            </ActionButton>
            <ActionButton
              type="button"
              variant="secondary"
              disabled={isBusy('create-subject-full')}
              onClick={() => setShowCreateForm(false)}
            >
              Cancel
            </ActionButton>
          </div>
        </form>
      )}

      {/* VIEW 1: SUBJECTS BY CLASS */}
      {subView === 'by_class' && selectedClass && (
        <div className="space-y-5">
          {/* 12 Class Pills Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
            {classes.map((cls) => {
              const active = cls.id === selectedClass.id;
              const cnt = classSubjectCountMap.get(cls.id) ?? 0;
              return (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => setSelectedClassId(cls.id)}
                  className={`px-3 py-2 rounded-md border text-left transition-colors ${
                    active
                      ? 'bg-[#0F213E] text-[#FAF7F0] border-[#0F213E]'
                      : 'bg-[#FAF7F0] text-[#0F213E] border-[#E4DFD5] hover:border-[#B58D3D]'
                  }`}
                >
                  <p className="text-xs font-semibold truncate">
                    {formatClassLabel(cls.name, cls.arm)}
                  </p>
                  <p
                    className={`text-[11px] ${
                      active ? 'text-[#E5C985]' : 'text-[#64748B]'
                    }`}
                  >
                    {cnt} active subject{cnt === 1 ? '' : 's'}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Add Existing Subject to Selected Class */}
          <div className="p-4 bg-[#FAF7F0] border border-[#E4DFD5] rounded-lg space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-serif text-base font-semibold text-[#0F213E]">
                  {formatClassLabel(selectedClass.name, selectedClass.arm)} Subjects
                </h3>
                <p className="text-xs text-[#64748B]">
                  Add an existing subject to this class, schedule it for a future session, assign teachers, or deactivate/remove safely.
                </p>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-2.5" />
                <input
                  value={classSearch}
                  onChange={(e) => setClassSearch(e.target.value)}
                  placeholder="Filter class subjects..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md w-48"
                />
              </div>
            </div>

            <form
              onSubmit={handleAddSubjectToClass}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center pt-1"
            >
              <select
                required
                value={addToClassSubjectId}
                onChange={(e) => setAddToClassSubjectId(e.target.value)}
                className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
              >
                <option value="">Select subject to add to {selectedClass.name}...</option>
                {availableSubjectsForSelectedClass.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
              <select
                value={addToClassSessionId}
                onChange={(e) => setAddToClassSessionId(e.target.value)}
                className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
              >
                <option value="">Available Immediately (Current &amp; Future)</option>
                {sessions.map((sess) => (
                  <option key={sess.id} value={sess.id}>
                    Available From {sess.name} {sess.isCurrent ? '(Current)' : '(Future)'}
                  </option>
                ))}
              </select>
              <ActionButton
                type="submit"
                variant="primary"
                size="sm"
                icon={<Plus className="w-3.5 h-3.5" />}
                loading={isBusy('add-class-subject')}
                loadingLabel="Adding..."
                disabled={!addToClassSubjectId}
              >
                Add to {selectedClass.name}
              </ActionButton>
            </form>
          </div>

          {/* Selected Class Subjects Table */}
          {classMappingsForSelected.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="w-5 h-5" />}
              title={`No Subjects Found for ${selectedClass.name}`}
              description="Use the selector above to add subjects from the school catalog or create a new subject."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                    <th className="py-2 pr-3">Subject</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Session Availability</th>
                    <th className="py-2 pr-3">Assigned Teacher(s)</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {classMappingsForSelected.map((cs) => {
                    const effectivelyActive = cs.isActive && cs.subjectIsActive !== false;
                    const rowTeachers = activeAssignments.filter(
                      (a) => a.classId === cs.classId && a.subjectId === cs.subjectId
                    );
                    return (
                      <tr
                        key={cs.id}
                        className={!effectivelyActive ? 'bg-[#F8FAFC] text-[#64748B]' : ''}
                      >
                        <td className="py-2.5 pr-3">
                          <p className="font-semibold text-[#0F213E]">{cs.subjectName}</p>
                          <p className="font-mono text-[11px] text-[#64748B]">{cs.subjectCode}</p>
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded-sm border ${
                              effectivelyActive
                                ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                                : 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]'
                            }`}
                          >
                            {cs.subjectIsActive === false
                              ? 'Subject Deactivated'
                              : cs.isActive
                                ? 'Active'
                                : 'Inactive in Class'}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-1.5">
                            <CalendarClock className="w-3.5 h-3.5 text-[#8A651D] shrink-0" />
                            <select
                              aria-label={`Session availability for ${cs.subjectName}`}
                              disabled={isBusy(`cs-sess-${cs.id}`)}
                              value={cs.availableFromSessionId ? String(cs.availableFromSessionId) : ''}
                              onChange={(e) =>
                                void handleUpdateClassSubjectSession(
                                  cs,
                                  e.target.value ? Number(e.target.value) : null
                                )
                              }
                              className="px-2 py-1 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-sm"
                            >
                              <option value="">Current &amp; Future Sessions</option>
                              {sessions.map((sess) => (
                                <option key={sess.id} value={sess.id}>
                                  From {sess.name} {sess.isCurrent ? '(Current)' : '(Future)'}
                                </option>
                              ))}
                            </select>
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          {rowTeachers.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {rowTeachers.map((rt) => (
                                <span
                                  key={rt.id}
                                  className="px-2 py-0.5 bg-[#FAF7F0] border border-[#E4DFD5] rounded-sm text-[#0F213E]"
                                >
                                  {rt.teacherName}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[#94A3B8]">Unassigned</span>
                          )}
                        </td>
                        <td className="py-2.5 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {effectivelyActive && onQuickAssignTeacher && (
                              <ActionButton
                                variant="secondary"
                                size="sm"
                                icon={<UserPlus className="w-3 h-3" />}
                                onClick={() => onQuickAssignTeacher(cs.classId, cs.subjectId)}
                              >
                                Assign Teacher
                              </ActionButton>
                            )}
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              icon={<Power className="w-3 h-3" />}
                              loading={isBusy(`cs-toggle-${cs.id}`)}
                              loadingLabel={cs.isActive ? 'Deactivating...' : 'Reactivating...'}
                              onClick={() => {
                                if (cs.isActive) {
                                  setConfirmDialog({
                                    title: 'Deactivate Subject in Class',
                                    message: `Deactivate ${cs.subjectName} in ${formatClassLabel(cs.className, cs.arm)}? All historical results, assignments, and timetables remain preserved, and you can reactivate it anytime.`,
                                    confirmLabel: 'Deactivate',
                                    loadingLabel: 'Deactivating...',
                                    onConfirm: async () => {
                                      await handleToggleClassSubjectActive(cs);
                                      setConfirmDialog(null);
                                    },
                                  });
                                } else {
                                  void handleToggleClassSubjectActive(cs);
                                }
                              }}
                            >
                              {cs.isActive ? 'Deactivate' : 'Reactivate'}
                            </ActionButton>
                            {cs.canDelete ? (
                              <ActionButton
                                variant="ghost"
                                size="sm"
                                icon={<Trash2 className="w-3 h-3" />}
                                loading={isBusy(`remove-cs-${cs.id}`)}
                                loadingLabel="Removing..."
                                className="text-[#991B1B]"
                                onClick={() =>
                                  setConfirmDialog({
                                    title: 'Remove Subject from Class',
                                    message: `Remove ${cs.subjectName} from ${formatClassLabel(cs.className, cs.arm)}? No academic results or assignments exist for this pairing.`,
                                    confirmLabel: 'Remove Subject',
                                    loadingLabel: 'Removing...',
                                    danger: true,
                                    onConfirm: async () => {
                                      await runWithLock(`remove-cs-${cs.id}`, async () => {
                                        try {
                                          await apiFetch(`/api/principal/class-subjects/${cs.id}`, {
                                            method: 'DELETE',
                                          });
                                          onSuccess(`Removed ${cs.subjectName} from ${cs.className}.`);
                                          await onReload();
                                        } catch (err) {
                                          onError(err);
                                        } finally {
                                          setConfirmDialog(null);
                                        }
                                      });
                                    },
                                  })
                                }
                              >
                                Remove
                              </ActionButton>
                            ) : (
                              <span
                                title="Historical academic records or teacher assignments exist — use Deactivate instead."
                                className="px-2 py-1 text-[11px] text-[#64748B]"
                              >
                                History Linked
                              </span>
                            )}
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
      )}

      {/* VIEW 2: ALL SCHOOL SUBJECTS CATALOG */}
      {subView === 'catalog' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-2.5" />
              <input
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Search subject name or code..."
                className="pl-8 pr-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#CBD5E1] rounded-md w-60"
              />
            </div>
            <div className="flex items-center gap-2">
              {(['all', 'active', 'inactive'] as const).map((statusKey) => (
                <button
                  key={statusKey}
                  type="button"
                  onClick={() => setCatalogStatusFilter(statusKey)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-sm border ${
                    catalogStatusFilter === statusKey
                      ? 'bg-[#0F213E] text-[#FAF7F0] border-[#0F213E]'
                      : 'bg-[#FAF7F0] text-[#475569] border-[#E4DFD5]'
                  }`}
                >
                  {statusKey === 'all' ? 'All' : statusKey === 'active' ? 'Active' : 'Inactive'}
                </button>
              ))}
            </div>
          </div>

          {editingSubjectId && (
            <form
              onSubmit={handleSaveSubjectRename}
              className="p-4 bg-[#FAF7F0] border border-[#B58D3D] rounded-lg space-y-3"
            >
              <div>
                <h4 className="font-serif text-sm font-semibold text-[#0F213E]">
                  Rename or Update Subject
                </h4>
                <p className="text-[11px] text-[#64748B]">
                  Renaming updates future records cleanly while preserving the original subject name on all previously published student results.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  required
                  value={editSubjectForm.name}
                  onChange={(e) =>
                    setEditSubjectForm({ ...editSubjectForm, name: e.target.value })
                  }
                  placeholder="Subject Name"
                  className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                />
                <input
                  required
                  value={editSubjectForm.code}
                  onChange={(e) =>
                    setEditSubjectForm({ ...editSubjectForm, code: e.target.value })
                  }
                  placeholder="Subject Code"
                  className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                />
                <select
                  value={editSubjectForm.section}
                  onChange={(e) =>
                    setEditSubjectForm({ ...editSubjectForm, section: e.target.value })
                  }
                  className="px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-sm"
                >
                  <option value="All">All Sections</option>
                  <option value="Junior Secondary">Junior Secondary</option>
                  <option value="Senior Secondary">Senior Secondary</option>
                </select>
              </div>
              <div className="flex gap-2">
                <ActionButton
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={isBusy('save-subject-rename')}
                  loadingLabel="Saving..."
                >
                  Save Subject
                </ActionButton>
                <ActionButton
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isBusy('save-subject-rename')}
                  onClick={() => setEditingSubjectId(null)}
                >
                  Cancel
                </ActionButton>
              </div>
            </form>
          )}

          {filteredCatalogSubjects.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="w-5 h-5" />}
              title="No Subjects Match This Filter"
              description="Try another search term or add a new subject."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DFD5] uppercase text-[#64748B]">
                    <th className="py-2 pr-3">Subject Name</th>
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Section</th>
                    <th className="py-2 pr-3">Classes</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {filteredCatalogSubjects.map((sub) => (
                    <tr key={sub.id} className={!sub.isActive ? 'bg-[#F8FAFC] text-[#64748B]' : ''}>
                      <td className="py-2.5 pr-3 font-semibold text-[#0F213E]">{sub.name}</td>
                      <td className="py-2.5 pr-3 font-mono">{sub.code}</td>
                      <td className="py-2.5 pr-3">{sub.section}</td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {sub.assignedClassCount ?? 0} class(es)
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded-sm border ${
                            sub.isActive
                              ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                              : 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]'
                          }`}
                        >
                          {sub.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <ActionButton
                            variant="ghost"
                            size="sm"
                            icon={<Edit3 className="w-3 h-3" />}
                            onClick={() => {
                              setEditingSubjectId(sub.id);
                              setEditSubjectForm({
                                name: sub.name,
                                code: sub.code,
                                section: sub.section,
                              });
                            }}
                          >
                            Rename
                          </ActionButton>
                          <ActionButton
                            variant="ghost"
                            size="sm"
                            icon={<Power className="w-3 h-3" />}
                            loading={isBusy(`sub-toggle-${sub.id}`)}
                            loadingLabel={sub.isActive ? 'Deactivating...' : 'Reactivating...'}
                            onClick={() => {
                              if (sub.isActive) {
                                setConfirmDialog({
                                  title: 'Deactivate Subject',
                                  message: `Deactivate "${sub.name}" across the school? Existing published results, assignments, and history remain preserved, and you can reactivate it anytime.`,
                                  confirmLabel: 'Deactivate Subject',
                                  loadingLabel: 'Deactivating...',
                                  onConfirm: async () => {
                                    await handleToggleGlobalSubject(sub);
                                    setConfirmDialog(null);
                                  },
                                });
                              } else {
                                void handleToggleGlobalSubject(sub);
                              }
                            }}
                          >
                            {sub.isActive ? 'Deactivate' : 'Reactivate'}
                          </ActionButton>
                          {sub.canDelete ? (
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              icon={<Trash2 className="w-3 h-3" />}
                              loading={isBusy(`del-sub-${sub.id}`)}
                              loadingLabel="Deleting..."
                              className="text-[#991B1B]"
                              onClick={() =>
                                setConfirmDialog({
                                  title: 'Remove Unused Subject',
                                  message: `Permanently remove "${sub.name}" (${sub.code})? No results, assignments, or teacher records use this subject.`,
                                  confirmLabel: 'Delete Subject',
                                  loadingLabel: 'Deleting...',
                                  danger: true,
                                  onConfirm: async () => {
                                    await runWithLock(`del-sub-${sub.id}`, async () => {
                                      try {
                                        await apiFetch(`/api/principal/subjects/${sub.id}`, {
                                          method: 'DELETE',
                                        });
                                        onSuccess(`Removed unused subject ${sub.name}.`);
                                        await onReload();
                                      } catch (err) {
                                        onError(err);
                                      } finally {
                                        setConfirmDialog(null);
                                      }
                                    });
                                  },
                                })
                              }
                            >
                              Delete
                            </ActionButton>
                          ) : (
                            <span
                              title="Historical academic records or teacher assignments exist — use Deactivate instead."
                              className="px-2 py-1 text-[11px] text-[#64748B]"
                            >
                              In Use
                            </span>
                          )}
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
    </div>
  );
}
