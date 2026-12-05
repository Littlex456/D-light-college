export interface GradingBandInput {
  grade: string;
  minScore: number;
  maxScore: number;
  remark: string;
  displayOrder?: number;
}

export interface AssessmentComponentInput {
  name: string;
  maxScore: number;
  displayOrder?: number;
  isActive?: boolean;
}

export const DEFAULT_GRADING_SCALE: GradingBandInput[] = [
  { grade: 'A', minScore: 70, maxScore: 100, remark: 'Excellent', displayOrder: 1 },
  { grade: 'B', minScore: 60, maxScore: 69, remark: 'Very Good', displayOrder: 2 },
  { grade: 'C', minScore: 50, maxScore: 59, remark: 'Good', displayOrder: 3 },
  { grade: 'D', minScore: 45, maxScore: 49, remark: 'Fair', displayOrder: 4 },
  { grade: 'E', minScore: 40, maxScore: 44, remark: 'Pass', displayOrder: 5 },
  { grade: 'F', minScore: 0, maxScore: 39, remark: 'Fail', displayOrder: 6 },
];

export const DEFAULT_ASSESSMENT_COMPONENTS: AssessmentComponentInput[] = [
  { name: 'Class Test', maxScore: 10, displayOrder: 1, isActive: true },
  { name: 'CA', maxScore: 20, displayOrder: 2, isActive: true },
  { name: 'Examination', maxScore: 70, displayOrder: 3, isActive: true },
];

export function validateGradingBands(bands: GradingBandInput[]): string | null {
  if (!Array.isArray(bands) || bands.length < 2) {
    return 'At least two grading bands are required to cover 0 to 100.';
  }

  const seenGrades = new Set<string>();
  const normalized: Array<{ grade: string; minScore: number; maxScore: number; remark: string }> = [];

  for (const band of bands) {
    const grade = String(band.grade || '').trim().toUpperCase();
    const remark = String(band.remark || '').trim();
    const minScore = Number(band.minScore);
    const maxScore = Number(band.maxScore);

    if (!grade || grade.length > 6) {
      return 'Each grading band must have a valid grade label (e.g., A, B, C).';
    }
    if (seenGrades.has(grade)) {
      return `Duplicate grade label "${grade}" is not allowed.`;
    }
    seenGrades.add(grade);

    if (!remark) {
      return `Remark is required for grade ${grade}.`;
    }
    if (!Number.isInteger(minScore) || !Number.isInteger(maxScore)) {
      return `Boundaries for grade ${grade} must be whole numbers.`;
    }
    if (minScore < 0 || maxScore > 100 || minScore > maxScore) {
      return `Invalid range (${minScore}–${maxScore}) for grade ${grade}.`;
    }
    normalized.push({ grade, minScore, maxScore, remark });
  }

  // Sort ascending by minScore and verify full contiguous 0..100 coverage without overlaps or gaps
  normalized.sort((a, b) => a.minScore - b.minScore);

  if (normalized[0].minScore !== 0) {
    return `Grading scale must start at 0 (lowest minimum is currently ${normalized[0].minScore}).`;
  }

  for (let i = 1; i < normalized.length; i += 1) {
    const prev = normalized[i - 1];
    const curr = normalized[i];
    if (curr.minScore <= prev.maxScore) {
      return `Grading overlap detected between ${prev.grade} (${prev.minScore}–${prev.maxScore}) and ${curr.grade} (${curr.minScore}–${curr.maxScore}).`;
    }
    if (curr.minScore !== prev.maxScore + 1) {
      return `Grading gap detected between ${prev.grade} (ends at ${prev.maxScore}) and ${curr.grade} (starts at ${curr.minScore}).`;
    }
  }

  const last = normalized[normalized.length - 1];
  if (last.maxScore !== 100) {
    return `Grading scale must end at 100 (highest maximum is currently ${last.maxScore}).`;
  }

  return null;
}

export function validateAssessmentComponents(components: AssessmentComponentInput[]): string | null {
  if (!Array.isArray(components) || components.length === 0) {
    return 'At least one assessment component is required.';
  }

  const seenNames = new Set<string>();
  let totalMax = 0;

  for (const comp of components) {
    const name = String(comp.name || '').trim();
    const maxScore = Number(comp.maxScore);
    if (!name || name.length > 50) {
      return 'Every assessment component must have a valid name.';
    }
    const lower = name.toLowerCase();
    if (seenNames.has(lower)) {
      return `Duplicate component name "${name}" is not allowed.`;
    }
    seenNames.add(lower);

    if (!Number.isInteger(maxScore) || maxScore <= 0 || maxScore > 100) {
      return `Maximum score for "${name}" must be a positive whole number between 1 and 100.`;
    }
    totalMax += maxScore;
  }

  if (totalMax !== 100) {
    return `Assessment component weights must sum to exactly 100 (currently sums to ${totalMax}).`;
  }

  return null;
}

export function computeGradeFromScales(
  totalScore: number,
  scales: GradingBandInput[]
): { grade: string; remark: string } {
  const ordered = [...scales].sort((a, b) => b.minScore - a.minScore);
  for (const band of ordered) {
    if (totalScore >= band.minScore && totalScore <= band.maxScore) {
      return { grade: band.grade, remark: band.remark };
    }
  }
  const fallback = ordered[ordered.length - 1];
  return fallback
    ? { grade: fallback.grade, remark: fallback.remark }
    : { grade: 'F', remark: 'Fail' };
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusMeters = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(earthRadiusMeters * c);
}

export function parseTimeToMinutes(hhmm: string): number | null {
  const trimmed = hhmm.trim();
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export const ATTENDANCE_GRACE_PERIOD_MINUTES = 15;

export function getMaxAcceptableGpsAccuracyMeters(permittedRadiusMeters: number): number {
  const safeRadius = Number.isFinite(permittedRadiusMeters) ? Math.round(permittedRadiusMeters) : 250;
  return Math.max(200, safeRadius);
}

export function evaluateAttendanceLateness(
  currentHHMM: string,
  resumptionHHMM: string,
  gracePeriodMinutes = ATTENDANCE_GRACE_PERIOD_MINUTES
): {
  minutesAfterResumption: number;
  minutesPastGrace: number;
  isLate: boolean;
  lateMinutes: number;
  graceCutoffHHMM: string;
} {
  const currentMins = parseTimeToMinutes(currentHHMM);
  const resumptionMins = parseTimeToMinutes(resumptionHHMM);
  if (currentMins === null || resumptionMins === null) {
    return {
      minutesAfterResumption: 0,
      minutesPastGrace: 0,
      isLate: false,
      lateMinutes: 0,
      graceCutoffHHMM: resumptionHHMM,
    };
  }
  const cutoffMins = Math.min(23 * 60 + 59, resumptionMins + gracePeriodMinutes);
  const cutoffH = String(Math.floor(cutoffMins / 60)).padStart(2, '0');
  const cutoffM = String(cutoffMins % 60).padStart(2, '0');
  const minutesAfterResumption = Math.max(0, currentMins - resumptionMins);
  const isLate = currentMins > resumptionMins + gracePeriodMinutes;
  const minutesPastGrace = isLate ? currentMins - (resumptionMins + gracePeriodMinutes) : 0;
  return {
    minutesAfterResumption,
    minutesPastGrace,
    isLate,
    lateMinutes: isLate ? minutesAfterResumption : 0,
    graceCutoffHHMM: `${cutoffH}:${cutoffM}`,
  };
}

export function calculateLateMinutes(currentHHMM: string, resumptionHHMM: string): number {
  return evaluateAttendanceLateness(currentHHMM, resumptionHHMM, ATTENDANCE_GRACE_PERIOD_MINUTES)
    .lateMinutes;
}

export function validateTimeRange(startTime: string, endTime: string): boolean {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  return start !== null && end !== null && end > start;
}

export function hasTimeOverlap(
  dayA: string,
  startA: string,
  endA: string,
  dayB: string,
  startB: string,
  endB: string
): boolean {
  if (dayA.trim().toLowerCase() !== dayB.trim().toLowerCase()) return false;
  const a1 = parseTimeToMinutes(startA);
  const a2 = parseTimeToMinutes(endA);
  const b1 = parseTimeToMinutes(startB);
  const b2 = parseTimeToMinutes(endB);
  if (a1 === null || a2 === null || b1 === null || b2 === null) return false;
  return a1 < b2 && b1 < a2;
}

const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function validateUploadedFile(
  file: { name?: unknown; mimeType?: unknown; data?: unknown } | null | undefined,
  options: { imagesOnly?: boolean; maxBytes?: number } = {}
): { name: string; mimeType: string; data: string } | null {
  if (!file || typeof file.data !== 'string' || !file.data.trim()) {
    return null;
  }

  const maxBytes = options.maxBytes ?? 3 * 1024 * 1024;
  const rawName = typeof file.name === 'string' ? file.name.trim() : 'attachment';
  const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'attachment';
  const mimeType = typeof file.mimeType === 'string' ? file.mimeType.trim().toLowerCase() : '';

  const allowedSet = options.imagesOnly ? ALLOWED_IMAGE_MIME_TYPES : ALLOWED_ATTACHMENT_MIME_TYPES;
  if (!allowedSet.has(mimeType)) {
    throw new Error(
      options.imagesOnly
        ? 'Only JPEG, PNG, or WebP images are supported.'
        : 'Only PDF, Word (.doc, .docx), and JPEG/PNG/WebP files are supported.'
    );
  }

  // Strip optional data URI prefix if passed
  const base64Clean = file.data.includes(';base64,')
    ? file.data.split(';base64,')[1].trim()
    : file.data.trim();

  if (!/^[A-Za-z0-9+/=]+$/.test(base64Clean)) {
    throw new Error('Uploaded file content must be valid base64 data.');
  }

  const buf = Buffer.from(base64Clean, 'base64');
  if (buf.length === 0 || buf.length > maxBytes) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(1);
    throw new Error(`Uploaded file size must be between 1 byte and ${mb} MB.`);
  }

  return {
    name: safeName,
    mimeType,
    data: base64Clean,
  };
}

import type { AcademicSection } from '../types/school.ts';

export interface OfficialClassDefinition {
  name: string;
  arm: string;
  section: AcademicSection;
  defaultCapacity: number;
}

export const OFFICIAL_CLASSES: OfficialClassDefinition[] = [
  { name: 'JSS 1', arm: '', section: 'Junior Secondary', defaultCapacity: 35 },
  { name: 'JSS 2', arm: '', section: 'Junior Secondary', defaultCapacity: 35 },
  { name: 'JSS 3', arm: '', section: 'Junior Secondary', defaultCapacity: 35 },
  { name: 'SS1 Science', arm: '', section: 'Senior Secondary', defaultCapacity: 35 },
  { name: 'SS1 Art', arm: '', section: 'Senior Secondary', defaultCapacity: 35 },
  { name: 'SS1 Commercial', arm: '', section: 'Senior Secondary', defaultCapacity: 35 },
  { name: 'SS2 Science', arm: '', section: 'Senior Secondary', defaultCapacity: 35 },
  { name: 'SS2 Art', arm: '', section: 'Senior Secondary', defaultCapacity: 35 },
  { name: 'SS2 Commercial', arm: '', section: 'Senior Secondary', defaultCapacity: 35 },
  { name: 'SS3 Science', arm: '', section: 'Senior Secondary', defaultCapacity: 35 },
  { name: 'SS3 Art', arm: '', section: 'Senior Secondary', defaultCapacity: 35 },
  { name: 'SS3 Commercial', arm: '', section: 'Senior Secondary', defaultCapacity: 35 },
];

export const OFFICIAL_CLASS_NAMES = OFFICIAL_CLASSES.map((c) => c.name);

export const OFFICIAL_SECTION_CLASSES: Record<AcademicSection, string[]> = {
  'Junior Secondary': ['JSS 1', 'JSS 2', 'JSS 3'],
  'Senior Secondary': [
    'SS1 Science',
    'SS1 Art',
    'SS1 Commercial',
    'SS2 Science',
    'SS2 Art',
    'SS2 Commercial',
    'SS3 Science',
    'SS3 Art',
    'SS3 Commercial',
  ],
};

export function isOfficialClassName(name: string): boolean {
  const cleaned = name.trim().toLowerCase();
  return OFFICIAL_CLASSES.some((c) => c.name.toLowerCase() === cleaned);
}

export function getOfficialClassOrder(name: string): number {
  const cleaned = name.trim().toLowerCase();
  const idx = OFFICIAL_CLASSES.findIndex((c) => c.name.toLowerCase() === cleaned);
  return idx === -1 ? 999 : idx;
}

export function formatClassLabel(name?: string | null, arm?: string | null): string {
  const cleanName = String(name ?? '').trim();
  const cleanArm = String(arm ?? '').trim();
  if (!cleanName) return 'Unassigned';
  return cleanArm ? `${cleanName} (${cleanArm})` : cleanName;
}

const NEXT_CLASS_MAP: Record<string, string | null> = {
  'JSS 1': 'JSS 2',
  'JSS 2': 'JSS 3',
  'JSS 3': 'SS1 Science',
  'SS1 Science': 'SS2 Science',
  'SS1 Art': 'SS2 Art',
  'SS1 Commercial': 'SS2 Commercial',
  'SS2 Science': 'SS3 Science',
  'SS2 Art': 'SS3 Art',
  'SS2 Commercial': 'SS3 Commercial',
  'SS3 Science': null,
  'SS3 Art': null,
  'SS3 Commercial': null,
};

export function normalizeClassLevelName(name: string, arm?: string): string {
  const cleaned = name.trim().replace(/\s+/g, ' ');
  const cleanArm = (arm ?? '').trim().replace(/\s+/g, ' ');
  if (/^JSS\s*1$/i.test(cleaned)) return 'JSS 1';
  if (/^JSS\s*2$/i.test(cleaned)) return 'JSS 2';
  if (/^JSS\s*3$/i.test(cleaned)) return 'JSS 3';

  const sssMatch = /^SSS?\s*([123])(?:\s+(Science|Art|Commercial))?$/i.exec(cleaned);
  if (sssMatch) {
    const level = sssMatch[1];
    const inlineStream = sssMatch[2];
    const streamRaw = inlineStream || cleanArm;
    const stream =
      /^art$/i.test(streamRaw)
        ? 'Art'
        : /^commercial$/i.test(streamRaw)
          ? 'Commercial'
          : 'Science';
    return `SS${level} ${stream}`;
  }
  return cleaned;
}

export function getRecommendedNextClass(
  currentClassName: string,
  currentArm: string,
  availableClasses: Array<{ id: number; name: string; arm: string; section: string }>
): {
  nextClassId: number | null;
  action: 'promoted' | 'graduated';
  label: string;
} {
  const normalizedName = normalizeClassLevelName(currentClassName, currentArm);

  if (!(normalizedName in NEXT_CLASS_MAP)) {
    return {
      nextClassId: null,
      action: 'graduated',
      label: 'Custom Level — Review Manually',
    };
  }

  const nextLevelName = NEXT_CLASS_MAP[normalizedName];
  if (!nextLevelName) {
    return {
      nextClassId: null,
      action: 'graduated',
      label: `Graduated (Completed ${normalizedName})`,
    };
  }

  const chosen = availableClasses.find(
    (c) => normalizeClassLevelName(c.name, c.arm).toLowerCase() === nextLevelName.toLowerCase()
  );

  if (!chosen) {
    return {
      nextClassId: null,
      action: 'graduated',
      label: `No target class found for ${nextLevelName}`,
    };
  }

  return {
    nextClassId: chosen.id,
    action: 'promoted',
    label: formatClassLabel(chosen.name, chosen.arm),
  };
}
