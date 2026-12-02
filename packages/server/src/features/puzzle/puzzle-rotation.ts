import { getHelsinkiDateString } from '@sanakenno/shared';

export type SlotScheduleRelation = 'past' | 'today' | 'future' | 'inactive';

export interface SlotScheduleInfo {
  relation: SlotScheduleRelation;
  activeSlots: number[];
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

/** Purely count fresh puzzle days remaining in the current active cycle (today included). */
export function computeDaysRemainingInCycle(
  activeSlots: number[],
  epochDateStr: string,
  helsinkiDate: string | Date = new Date(),
): number {
  if (activeSlots.length === 0) return 0;
  const currentSlot = computePuzzleSlotForDate(activeSlots, epochDateStr, helsinkiDate);
  if (currentSlot === null) return 0;
  const index = activeSlots.indexOf(currentSlot);
  if (index === -1) return 0;
  const startIndex = getCycleStartIndex(activeSlots);
  const totalActive = activeSlots.length;
  const cycleOffset = (((index - startIndex) % totalActive) + totalActive) % totalActive;
  return totalActive - cycleOffset;
}
