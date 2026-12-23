import { getHelsinkiDateString } from '@sanakenno/shared';

export type SlotScheduleRelation = 'past' | 'today' | 'future' | 'inactive';

export interface SlotScheduleInfo {
  relation: SlotScheduleRelation;
  activeSlots: number[];
  airDateIfReached?: string | null;
}

export function parseOuterLetters(letters: string, centerNormalized: string): string[] {
  return letters
    .split(',')
    .map((l) => l.trim().toLowerCase())
    .filter((l) => l.length > 0 && l !== centerNormalized);
}

export function getCycleStartIndex(activeSlots: number[]): number {
  const startSlot = activeSlots.find((s) => s >= 1) ?? activeSlots[0]!;
  return activeSlots.indexOf(startSlot);
}

/**
 * Parse a YYYY-MM-DD date string or Date into a normalized Helsinki YYYY-MM-DD string.
 */
export function normalizeHelsinkiDate(dateInput: string | Date = new Date()): string {
  if (typeof dateInput === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
      return dateInput;
    }
    return getHelsinkiDateString(new Date(dateInput));
  }
  return getHelsinkiDateString(dateInput);
}

export function parseIsoDateUtcMs(dateStr: string): number {
  const [year, month, day] = dateStr.split('-').map(Number);
  return Date.UTC(year ?? 2026, (month ?? 1) - 1, day ?? 1);
}

/**
 * Add or subtract days from a YYYY-MM-DD ISO date string in UTC.
 */
export function addDaysToIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + deltaDays));
  const year = utc.getUTCFullYear();
  const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Purely resolve the active puzzle slot for a calendar date given active slots & epoch. */
export function computePuzzleSlotForDate(
  activeSlots: number[],
  epochDateStr: string,
  dateInput: string | Date = new Date(),
): number | null {
  if (activeSlots.length === 0) return null;
  const targetDateStr = normalizeHelsinkiDate(dateInput);
  const daysDiff = Math.round(
    (parseIsoDateUtcMs(targetDateStr) - parseIsoDateUtcMs(epochDateStr)) / 86_400_000,
  );
  const startIndex = getCycleStartIndex(activeSlots);
  const totalActive = activeSlots.length;
  const activeIndex = (((startIndex + daysDiff) % totalActive) + totalActive) % totalActive;
  return activeSlots[activeIndex] ?? null;
}

export interface PuzzleScheduleRowMeta {
  createdAt?: string | null;
  frozenAt?: string | null;
}

/** Purely count fresh puzzle days remaining in the current active cycle (today included). */
export function computeDaysRemainingInCycle(
  activeSlots: number[],
  epochDateStr: string,
  helsinkiDate: string | Date = new Date(),
): number {
  const totalActive = activeSlots.length;
  if (totalActive === 0) return 0;
  const todayDateStr = normalizeHelsinkiDate(helsinkiDate);
  const daysSinceEpoch = Math.round(
    (parseIsoDateUtcMs(todayDateStr) - parseIsoDateUtcMs(epochDateStr)) / 86_400_000,
  );
  if (daysSinceEpoch < 0) return totalActive;
  if (daysSinceEpoch >= totalActive) return 0;
  return totalActive - daysSinceEpoch;
}

/**
 * Return the puzzle slot's first scheduled `Europe/Helsinki` air date (`YYYY-MM-DD`) iff its
 * scheduled day has already arrived (`today` or `past`), or `null` if strictly future or inactive.
 */
export function getScheduledAirDateIfReached(
  activeSlots: number[],
  epochDateStr: string,
  slot: number,
  todayHelsinki: string | Date = new Date(),
  meta?: PuzzleScheduleRowMeta,
): string | null {
  if (activeSlots.length === 0) return null;
  const slotIndex = activeSlots.indexOf(slot);
  if (slotIndex === -1) return null;

  const todayDateStr = normalizeHelsinkiDate(todayHelsinki);
  const daysSinceEpoch = Math.round(
    (parseIsoDateUtcMs(todayDateStr) - parseIsoDateUtcMs(epochDateStr)) / 86_400_000,
  );
  if (daysSinceEpoch < 0) return null;

  const startIndex = getCycleStartIndex(activeSlots);
  const totalActive = activeSlots.length;
  const cycleOffset = (((slotIndex - startIndex) % totalActive) + totalActive) % totalActive;
  if (cycleOffset > daysSinceEpoch) return null;

  const firstCycleAirDate = addDaysToIsoDate(epochDateStr, cycleOffset);

  // Post-wrap append safety: once the rotation has wrapped (daysSinceEpoch >= totalActive),
  // a newly appended unfrozen puzzle created after its Cycle 1 offset date has not aired yet.
  if (daysSinceEpoch >= totalActive && !meta?.frozenAt && meta?.createdAt) {
    const createdDate = parseSqliteUtcTimestampToHelsinkiDate(meta.createdAt);
    if (createdDate !== null && createdDate > firstCycleAirDate && createdDate <= todayDateStr) {
      const todaySlot = computePuzzleSlotForDate(activeSlots, epochDateStr, todayDateStr);
      return todaySlot === slot ? todayDateStr : null;
    }
  }

  return firstCycleAirDate;
}

export function resolveSlotScheduleInfo(
  activeSlots: number[],
  epochDateStr: string,
  slot: number,
  todayHelsinki: string | Date = new Date(),
  meta?: PuzzleScheduleRowMeta,
): SlotScheduleInfo {
  if (!activeSlots.includes(slot)) {
    return { relation: 'inactive', activeSlots, airDateIfReached: null };
  }
  const todayDateStr = normalizeHelsinkiDate(todayHelsinki);
  const todaySlot = computePuzzleSlotForDate(activeSlots, epochDateStr, todayDateStr);
  const airDateIfReached = getScheduledAirDateIfReached(
    activeSlots,
    epochDateStr,
    slot,
    todayDateStr,
    meta,
  );
  if (todaySlot === slot) return { relation: 'today', activeSlots, airDateIfReached };
  if (airDateIfReached !== null) return { relation: 'past', activeSlots, airDateIfReached };
  return { relation: 'future', activeSlots, airDateIfReached: null };
}

/** Return true when a puzzle is frozen either by explicit DB stamp or by reached schedule date. */
export function isPuzzleFrozen(
  frozenAt: string | null | undefined,
  airDateIfReached: string | null,
): boolean {
  return Boolean(frozenAt) || airDateIfReached !== null;
}

/** Return the durable freeze date (`YYYY-MM-DD`) for a frozen puzzle, or `null` if unfrozen. */
export function resolveEffectiveFrozenAt(
  frozenAt: string | null | undefined,
  airDateIfReached: string | null,
): string | null {
  return frozenAt ?? airDateIfReached ?? null;
}

/** Convert a SQLite UTC timestamp (`YYYY-MM-DD HH:MM:SS` or ISO) into a Helsinki `YYYY-MM-DD` date. */
export function parseSqliteUtcTimestampToHelsinkiDate(utcTimestamp: string): string | null {
  const trimmed = utcTimestamp.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const iso = trimmed.includes('T')
    ? trimmed.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(trimmed)
      ? trimmed
      : `${trimmed}Z`
    : `${trimmed.replace(' ', 'T')}Z`;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return getHelsinkiDateString(dt);
}
