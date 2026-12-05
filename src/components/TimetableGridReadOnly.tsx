import { useMemo } from 'react';
import { Calendar } from 'lucide-react';
import { formatClassLabel } from '../lib/academic-helpers';
import { formatHHMMTo12h } from '../lib/time-utils';
import {
  AutomaticTimetableSlot,
  TimetableSheetDTO,
  buildMergeMap,
  computeDurationMinutes,
  normalizeDayMatchKey,
  parseHhmmMinutes,
} from '../lib/timetable-types';

const SPECIAL_TINT_CLASSES: Record<string, string> = {
  amber: 'bg-[#FEF3C7] text-[#78350F]',
  emerald: 'bg-[#ECFDF5] text-[#065F46]',
  sky: 'bg-[#EFF6FF] text-[#1E3A8A]',
  rose: 'bg-[#FFF1F2] text-[#881337]',
  slate: 'bg-[#F1F5F9] text-[#334155]',
};

interface ClassTimetableReadOnlyProps {
  sheet: TimetableSheetDTO | null;
  fallbackSlots?: AutomaticTimetableSlot[];
}

export function ClassTimetableReadOnly({
  sheet,
  fallbackSlots = [],
}: ClassTimetableReadOnlyProps) {
  const columns = sheet?.columns ?? [];
  const rows = sheet?.rows ?? [];
  const merges = sheet?.merges ?? [];
  const cells = sheet?.cells ?? [];

  const cellMap = useMemo(
    () => new Map(cells.map((c) => [`${c.rowKey}::${c.colKey}`, c])),
    [cells]
  );

  const mergeLookup = useMemo(
    () => buildMergeMap(columns, rows, merges),
    [columns, rows, merges]
  );

  if (!sheet && fallbackSlots.length === 0) {
    return (
      <div className="bg-[#FAF7F0] border border-dashed border-[#CBD5E1] rounded-lg p-8 text-center space-y-2">
        <Calendar className="w-6 h-6 text-[#8A651D] mx-auto" />
        <p className="font-serif text-lg font-semibold text-[#0F213E]">
          No Timetable Published Yet
        </p>
        <p className="text-sm text-[#64748B] max-w-md mx-auto">
          Your class timetable will appear here automatically once published by the principal.
        </p>
      </div>
    );
  }

  if (!sheet && fallbackSlots.length > 0) {
    return (
      <div className="overflow-x-auto border border-[#D8D0C2] rounded-lg bg-white">
        <table className="w-full text-left text-sm border-collapse">
          <thead>
            <tr className="bg-[#EFE9DC] border-b border-[#D8D0C2] text-xs uppercase text-[#0F213E]">
              <th className="py-2.5 px-3">Day</th>
              <th className="py-2.5 px-3">Time</th>
              <th className="py-2.5 px-3">Subject</th>
              <th className="py-2.5 px-3">Teacher</th>
              <th className="py-2.5 px-3">Room</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFEAE0]">
            {fallbackSlots.map((slot) => (
              <tr key={slot.id}>
                <td className="py-2.5 px-3 font-medium text-[#0F213E]">{slot.dayOfWeek}</td>
                <td className="py-2.5 px-3 font-mono tabular-nums text-xs whitespace-nowrap">
                  {formatHHMMTo12h(slot.startTime)} – {formatHHMMTo12h(slot.endTime)}
                </td>
                <td className="py-2.5 px-3 font-medium">{slot.subjectName}</td>
                <td className="py-2.5 px-3 text-xs text-[#475569]">{slot.teacherName || '—'}</td>
                <td className="py-2.5 px-3 text-xs text-[#64748B]">{slot.room || 'Classroom'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-[#64748B] sm:hidden">
        Swipe horizontally to view all lesson periods across the week.
      </p>

      <div className="overflow-x-auto border border-[#D8D0C2] rounded-lg bg-white">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-[#EFE9DC] text-[#0F213E] border-b-2 border-[#0F213E]">
              <th className="sticky left-0 z-20 bg-[#EFE9DC] py-2.5 px-3 text-left font-semibold text-xs border-r border-[#D8D0C2] min-w-[118px] w-32 shadow-[1px_0_0_#D8D0C2]">
                Day
              </th>
              {columns.map((col) => {
                const dur = computeDurationMinutes(col.startTime, col.endTime);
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
                    className={`py-2.5 px-2.5 text-center font-semibold text-xs border-r last:border-r-0 border-[#D8D0C2] min-w-[148px] align-top ${headerTint}`}
                  >
                    <p className="text-[#0F213E] leading-snug">{col.label}</p>
                    <p className="font-mono tabular-nums text-[11px] font-normal text-[#475569] mt-0.5 whitespace-nowrap">
                      {formatHHMMTo12h(col.startTime)} – {formatHHMMTo12h(col.endTime)}
                    </p>
                    {dur > 0 && (
                      <p className="font-mono tabular-nums text-[10px] font-medium text-[#8A651D] mt-0.5">
                        ({dur}m)
                      </p>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-b last:border-b-0 border-[#E4DFD5]">
                <td className="sticky left-0 z-10 py-3 px-3 bg-[#FAF7F0] border-r border-[#D8D0C2] font-semibold text-xs text-[#0F213E] align-middle whitespace-nowrap shadow-[1px_0_0_#D8D0C2]">
                  {row.label}
                </td>
                {columns.map((col) => {
                  const mergeInfo = mergeLookup.get(`${row.key}::${col.key}`);
                  if (mergeInfo?.hidden) return null;

                  const cell = cellMap.get(`${row.key}::${col.key}`);
                  const effType =
                    cell?.cellType ?? (col.colType !== 'lesson' ? col.colType : 'empty');

                  const spanProps = mergeInfo?.merge
                    ? {
                        rowSpan: mergeInfo.merge.rowSpan,
                        colSpan: mergeInfo.merge.colSpan,
                      }
                    : {};

                  if (
                    effType === 'break' ||
                    effType === 'assembly' ||
                    effType === 'lunch' ||
                    effType === 'activity'
                  ) {
                    const fallbackBg =
                      effType === 'lunch'
                        ? 'bg-[#ECFDF5] text-[#065F46]'
                        : effType === 'activity'
                          ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                          : 'bg-[#FEF3C7] text-[#78350F]';
                    const bgClass =
                      cell?.bgColor && SPECIAL_TINT_CLASSES[cell.bgColor]
                        ? SPECIAL_TINT_CLASSES[cell.bgColor]
                        : fallbackBg;
                    return (
                      <td
                        key={col.key}
                        {...spanProps}
                        className={`py-2.5 px-3 text-center font-semibold text-xs border-r last:border-r-0 border-[#D8D0C2] align-middle ${bgClass}`}
                      >
                        <div className="space-y-0.5">
                          <p>{cell?.customLabel || col.label}</p>
                          {cell?.startTimeOverride && cell?.endTimeOverride && (
                            <p className="font-mono tabular-nums text-[10px] font-normal opacity-80 whitespace-nowrap">
                              {formatHHMMTo12h(cell.startTimeOverride)} –{' '}
                              {formatHHMMTo12h(cell.endTimeOverride)}
                            </p>
                          )}
                        </div>
                      </td>
                    );
                  }

                  if (effType === 'lesson' && cell) {
                    return (
                      <td
                        key={col.key}
                        {...spanProps}
                        className="py-2.5 px-2.5 border-r last:border-r-0 border-[#D8D0C2] align-top bg-white"
                      >
                        <div className="space-y-0.5">
                          <p className="font-semibold text-xs text-[#0F213E] leading-snug">
                            {cell.subjectName || 'Lesson'}
                          </p>
                          {cell.teacherName && (
                            <p className="text-[11px] text-[#475569] leading-tight">
                              {cell.teacherName}
                            </p>
                          )}
                          {cell.room && (
                            <p className="text-[11px] text-[#8A651D] font-medium">
                              {cell.room}
                            </p>
                          )}
                          {cell.startTimeOverride && cell.endTimeOverride && (
                            <p className="font-mono tabular-nums text-[10px] text-[#64748B] whitespace-nowrap">
                              {formatHHMMTo12h(cell.startTimeOverride)} –{' '}
                              {formatHHMMTo12h(cell.endTimeOverride)}
                            </p>
                          )}
                        </div>
                      </td>
                    );
                  }

                  return (
                    <td
                      key={col.key}
                      {...spanProps}
                      className="py-2.5 px-2 border-r last:border-r-0 border-[#E4DFD5] bg-[#FAFAFA] text-center text-[11px] text-[#CBD5E1] align-middle"
                    >
                      —
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface TeacherTimetableReadOnlyProps {
  days: string[];
  slots: AutomaticTimetableSlot[];
}

export function TeacherTimetableReadOnly({
  days,
  slots,
}: TeacherTimetableReadOnlyProps) {
  const orderedDays = useMemo(() => {
    if (days.length > 0) return days;
    return Array.from(new Set(slots.map((s) => s.dayOfWeek)));
  }, [days, slots]);

  const periodColumns = useMemo(() => {
    const map = new Map<
      string,
      { key: string; startTime: string; endTime: string; labels: Set<string> }
    >();
    for (const s of slots) {
      const key = `${s.startTime}-${s.endTime}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          key,
          startTime: s.startTime,
          endTime: s.endTime,
          labels: new Set([s.periodLabel]),
        });
      } else {
        existing.labels.add(s.periodLabel);
      }
    }
    return Array.from(map.values())
      .map((entry) => ({
        key: entry.key,
        startTime: entry.startTime,
        endTime: entry.endTime,
        headerLabel:
          entry.labels.size === 1
            ? Array.from(entry.labels)[0]
            : 'Teaching Slot',
      }))
      .sort(
        (a, b) =>
          (parseHhmmMinutes(a.startTime) ?? 0) - (parseHhmmMinutes(b.startTime) ?? 0)
      );
  }, [slots]);

  if (slots.length === 0) {
    return (
      <div className="bg-[#FAF7F0] border border-dashed border-[#CBD5E1] rounded-lg p-8 text-center space-y-2">
        <Calendar className="w-6 h-6 text-[#8A651D] mx-auto" />
        <p className="font-serif text-lg font-semibold text-[#0F213E]">
          No Teaching Timetable Periods Yet
        </p>
        <p className="text-sm text-[#64748B] max-w-md mx-auto">
          Your personal teaching schedule is automatically generated once the principal publishes class timetables containing your lessons.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-[#64748B] sm:hidden">
        Swipe horizontally to view all time slots across your teaching days.
      </p>

      <div className="overflow-x-auto border border-[#D8D0C2] rounded-lg bg-white">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-[#EFE9DC] text-[#0F213E] border-b-2 border-[#0F213E]">
              <th className="sticky left-0 z-20 bg-[#EFE9DC] py-2.5 px-3 text-left font-semibold text-xs border-r border-[#D8D0C2] min-w-[118px] w-32 shadow-[1px_0_0_#D8D0C2]">
                Day
              </th>
              {periodColumns.map((col) => {
                const dur = computeDurationMinutes(col.startTime, col.endTime);
                return (
                  <th
                    key={col.key}
                    className="py-2.5 px-2.5 text-center font-semibold text-xs border-r last:border-r-0 border-[#D8D0C2] min-w-[162px] align-top"
                  >
                    <p className="text-[#0F213E] leading-snug">{col.headerLabel}</p>
                    <p className="font-mono tabular-nums text-[11px] font-normal text-[#475569] mt-0.5 whitespace-nowrap">
                      {formatHHMMTo12h(col.startTime)} – {formatHHMMTo12h(col.endTime)}
                    </p>
                    {dur > 0 && (
                      <p className="font-mono tabular-nums text-[10px] font-medium text-[#8A651D] mt-0.5">
                        ({dur}m)
                      </p>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {orderedDays.map((day) => {
              const dayNorm = normalizeDayMatchKey(day);
              return (
                <tr key={day} className="border-b last:border-b-0 border-[#E4DFD5]">
                  <td className="sticky left-0 z-10 py-3 px-3 bg-[#FAF7F0] border-r border-[#D8D0C2] font-semibold text-xs text-[#0F213E] align-middle whitespace-nowrap shadow-[1px_0_0_#D8D0C2]">
                    {day}
                  </td>
                  {periodColumns.map((col) => {
                    const matching = slots.filter(
                      (s) =>
                        normalizeDayMatchKey(s.dayOfWeek) === dayNorm &&
                        `${s.startTime}-${s.endTime}` === col.key
                    );
                    return (
                      <td
                        key={`${day}-${col.key}`}
                        className="py-2 px-2.5 border-r last:border-r-0 border-[#D8D0C2] align-top bg-white"
                      >
                        {matching.length === 0 ? (
                          <span className="text-xs text-[#CBD5E1] block text-center py-2">—</span>
                        ) : (
                          <div className="space-y-1.5">
                            {matching.map((m) => (
                              <div
                                key={m.id}
                                className="p-2 rounded bg-[#FAF7F0] border border-[#E4DFD5] space-y-0.5"
                              >
                                <p className="font-semibold text-xs text-[#0F213E]">
                                  {m.subjectName}
                                </p>
                                <p className="text-[11px] font-medium text-[#8A651D]">
                                  {formatClassLabel(m.className, m.arm)}
                                </p>
                                {col.headerLabel === 'Teaching Slot' && m.periodLabel && (
                                  <p className="text-[10px] text-[#475569]">{m.periodLabel}</p>
                                )}
                                {m.room && (
                                  <p className="text-[11px] text-[#64748B]">{m.room}</p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
