import { z } from 'zod';
import rawVersionHistory from './version-history.json' with { type: 'json' };

/** Unpadded CalVer format: YYYY.M.N (no leading zeros on month or N, no v prefix). */
export const CALVER_REGEX = /^\d{4}\.(?:[1-9]|1[0-2])\.[1-9]\d*$/;

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

const FINNISH_MONTH_NAMES = [
  'Tammikuu',
  'Helmikuu',
  'Maaliskuu',
  'Huhtikuu',
  'Toukokuu',
  'Kesäkuu',
  'Heinäkuu',
  'Elokuu',
  'Syyskuu',
  'Lokakuu',
  'Marraskuu',
  'Joulukuu',
] as const;

function parseIsoDateParts(isoDate: string): { year: number; month: number; day: number } | null {
  const match = ISO_DATE_REGEX.exec(isoDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function parseCalVerParts(version: string): { year: number; month: number; seq: number } {
  const [y, m, s] = version.split('.');
  return { year: Number(y), month: Number(m), seq: Number(s) };
}

export const VersionHistoryEntrySchema = z.object({
  version: z.string().regex(CALVER_REGEX, 'Version must match unpadded CalVer YYYY.M.N'),
  date: z
    .string()
    .regex(ISO_DATE_REGEX, 'Date must match YYYY-MM-DD')
    .refine((value) => parseIsoDateParts(value) !== null, 'Date must be a valid calendar date'),
  changes: z.array(z.string().trim().min(1)).min(1).max(10),
});

export const VersionHistorySchema = z.array(VersionHistoryEntrySchema).min(1);

export type VersionHistoryEntry = z.infer<typeof VersionHistoryEntrySchema>;

export interface VersionHistoryMonthGroup {
  label: string;
  year: number;
  month: number;
  entries: VersionHistoryEntry[];
}

/**
 * Validate a release history list for schema validity, date/month alignment,
 * uniqueness, strictly decreasing dates (max one version per calendar day),
 * strict newest-first order, and contiguous 1..K numbering per month.
 */
export function validateVersionHistory(entries: unknown): VersionHistoryEntry[] {
  const parsed = VersionHistorySchema.parse(entries);
  const seenVersions = new Set<string>();
  const monthSequences = new Map<string, number[]>();

  let prev: { year: number; month: number; seq: number; date: string; version: string } | null =
    null;

  for (const entry of parsed) {
    const dateParts = parseIsoDateParts(entry.date);
    if (!dateParts) {
      throw new Error(`Invalid calendar date "${entry.date}" for version ${entry.version}`);
    }

    const verParts = parseCalVerParts(entry.version);
    if (verParts.year !== dateParts.year || verParts.month !== dateParts.month) {
      throw new Error(
        `Version ${entry.version} does not match release date month ${dateParts.year}.${dateParts.month}`,
      );
    }

    if (seenVersions.has(entry.version)) {
      throw new Error(`Duplicate version ${entry.version}`);
    }
    seenVersions.add(entry.version);

    if (prev !== null) {
      const versionCompare =
        verParts.year !== prev.year
          ? prev.year - verParts.year
          : verParts.month !== prev.month
            ? prev.month - verParts.month
            : prev.seq - verParts.seq;

      if (versionCompare <= 0) {
        throw new Error(
          `Version history must be strictly newest-first: ${prev.version} must be greater than ${entry.version}`,
        );
      }

      if (entry.date >= prev.date) {
        throw new Error(
          `Version history dates must be strictly decreasing (max one version per calendar day): ${prev.version} (${prev.date}) precedes ${entry.version} (${entry.date})`,
        );
      }
    }

    const monthKey = `${verParts.year}.${verParts.month}`;
    const seqs = monthSequences.get(monthKey);
    if (seqs) {
      seqs.push(verParts.seq);
    } else {
      monthSequences.set(monthKey, [verParts.seq]);
    }

    prev = {
      year: verParts.year,
      month: verParts.month,
      seq: verParts.seq,
      date: entry.date,
      version: entry.version,
    };
  }

  for (const [monthKey, seqs] of monthSequences.entries()) {
    const count = seqs.length;
    for (let i = 0; i < count; i++) {
      const expected = count - i;
      if (seqs[i] !== expected) {
        throw new Error(
          `Non-contiguous version numbering for month ${monthKey}: expected ${expected}, found ${seqs[i]}`,
        );
      }
    }
  }

  return parsed;
}

/**
 * Format an ISO calendar date (YYYY-MM-DD) as a Finnish numeric date (D.M.YYYY).
 */
export function formatFinnishDate(isoDate: string): string {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) {
    throw new Error(`Invalid ISO date "${isoDate}"`);
  }
  return `${parts.day}.${parts.month}.${parts.year}`;
}

/**
 * Group newest-first release entries under capitalized Finnish month + year headings.
 */
export function groupVersionHistoryByMonth(
  entries: readonly VersionHistoryEntry[],
): VersionHistoryMonthGroup[] {
  const groups: VersionHistoryMonthGroup[] = [];

  for (const entry of entries) {
    const parts = parseIsoDateParts(entry.date);
    if (!parts) {
      throw new Error(`Invalid ISO date "${entry.date}" for version ${entry.version}`);
    }
    const monthName = FINNISH_MONTH_NAMES[parts.month - 1]!;
    const currentGroup = groups[groups.length - 1];
    if (currentGroup && currentGroup.year === parts.year && currentGroup.month === parts.month) {
      currentGroup.entries.push(entry);
    } else {
      groups.push({
        label: `${monthName} ${parts.year}`,
        year: parts.year,
        month: parts.month,
        entries: [entry],
      });
    }
  }

  return groups;
}

export const VERSION_HISTORY: readonly VersionHistoryEntry[] = Object.freeze(
  validateVersionHistory(rawVersionHistory),
);

export const APP_VERSION: string = VERSION_HISTORY[0]!.version;
