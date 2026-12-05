import { convert12hTo24h, formatHHMMTo12h, parse24hTo12hParts } from '../lib/time-utils';

interface TimePicker12hProps {
  value: string;
  onChange: (next24h: string) => void;
  disabled?: boolean;
  compact?: boolean;
  ariaLabel?: string;
}

const HOURS_12 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => i);

export function TimePicker12h({
  value,
  onChange,
  disabled = false,
  compact = false,
  ariaLabel = 'Time picker',
}: TimePicker12hProps) {
  const parts = parse24hTo12hParts(value);

  const update = (nextHour: number, nextMinute: number, nextMeridiem: 'AM' | 'PM') => {
    onChange(convert12hTo24h(nextHour, nextMinute, nextMeridiem));
  };

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-1 bg-[#FAF7F0] border border-[#CBD5E1] rounded-md ${
        compact ? 'px-1.5 py-1 text-xs' : 'px-2 py-1.5 text-sm'
      } ${disabled ? 'opacity-60 pointer-events-none' : ''}`}
      title={formatHHMMTo12h(value)}
    >
      <select
        aria-label={`${ariaLabel} hour`}
        disabled={disabled}
        value={parts.hour12}
        onChange={(e) => update(Number(e.target.value), parts.minute, parts.meridiem)}
        className="bg-transparent font-mono font-semibold text-[#0F213E] focus:outline-none cursor-pointer"
      >
        {HOURS_12.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span className="font-mono text-[#64748B]">:</span>
      <select
        aria-label={`${ariaLabel} minute`}
        disabled={disabled}
        value={parts.minute}
        onChange={(e) => update(parts.hour12, Number(e.target.value), parts.meridiem)}
        className="bg-transparent font-mono font-semibold text-[#0F213E] focus:outline-none cursor-pointer"
      >
        {MINUTES_60.map((m) => (
          <option key={m} value={m}>
            {String(m).padStart(2, '0')}
          </option>
        ))}
      </select>
      <div className="inline-flex rounded overflow-hidden border border-[#CBD5E1] ml-1">
        {(['AM', 'PM'] as const).map((period) => {
          const active = parts.meridiem === period;
          return (
            <button
              key={period}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => update(parts.hour12, parts.minute, period)}
              className={`px-1.5 py-0.5 text-[11px] font-bold tracking-wide cursor-pointer transition-colors ${
                active
                  ? 'bg-[#0F213E] text-[#FAF7F0]'
                  : 'bg-white text-[#475569] hover:bg-[#EFEAE0]'
              }`}
            >
              {period}
            </button>
          );
        })}
      </div>
    </div>
  );
}
