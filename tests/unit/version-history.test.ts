import { describe, expect, it } from 'vitest';
import {
  APP_VERSION,
  CALVER_REGEX,
  formatFinnishDate,
  groupVersionHistoryByMonth,
  validateVersionHistory,
  VERSION_HISTORY,
} from '@sanakenno/shared';

describe('Version History & Unpadded CalVer Helpers', () => {
  it('validates the bundled VERSION_HISTORY and derives APP_VERSION from the newest entry', () => {
    const validated = validateVersionHistory(VERSION_HISTORY);
    expect(validated).toHaveLength(22);
    expect(APP_VERSION).toBe(VERSION_HISTORY[0]!.version);
    expect(APP_VERSION).toBe('2026.12.7');
    expect(CALVER_REGEX.test(APP_VERSION)).toBe(true);
    expect(VERSION_HISTORY[VERSION_HISTORY.length - 1]!.version).toBe('2026.10.1');
  });

  it('formats ISO calendar dates in Finnish D.M.YYYY format and rejects invalid dates', () => {
    expect(formatFinnishDate('2026-12-21')).toBe('21.12.2026');
    expect(formatFinnishDate('2026-11-01')).toBe('1.11.2026');
    expect(formatFinnishDate('2026-01-05')).toBe('5.1.2026');
    expect(() => formatFinnishDate('2026-02-31')).toThrow();
    expect(() => formatFinnishDate('21.12.2026')).toThrow();
  });

  it('groups newest-first entries under capitalized Finnish month + year labels', () => {
    const groups = groupVersionHistoryByMonth(VERSION_HISTORY);
    expect(groups.map((g) => g.label)).toEqual(['Joulukuu 2026', 'Marraskuu 2026', 'Lokakuu 2026']);
    expect(groups.map((g) => g.entries.length)).toEqual([7, 12, 3]);
    expect(groups[0]!.entries[0]!.version).toBe('2026.12.7');
    expect(groups[2]!.entries[2]!.version).toBe('2026.10.1');
  });

  it('rejects malformed CalVer strings, date mismatches, duplicates, gaps, and out-of-order entries', () => {
    const makeEntry = (
      version: string,
      date: string,
      title = 'Julkaisu',
      changes = ['Parannus.'],
    ) => ({ version, date, title, changes });

    // Empty list
    expect(() => validateVersionHistory([])).toThrow();

    // Zero-padded month
    expect(() => validateVersionHistory([makeEntry('2026.01.1', '2026-01-10')])).toThrow();

    // v-prefix
    expect(() => validateVersionHistory([makeEntry('v2026.12.1', '2026-12-10')])).toThrow();

    // Zero sequence number or out-of-range month
    expect(() => validateVersionHistory([makeEntry('2026.12.0', '2026-12-10')])).toThrow();
    expect(() => validateVersionHistory([makeEntry('2026.13.1', '2026-12-10')])).toThrow();

    // Invalid calendar date
    expect(() => validateVersionHistory([makeEntry('2026.2.1', '2026-02-31')])).toThrow();

    // Date / YYYY.M mismatch
    expect(() => validateVersionHistory([makeEntry('2026.12.1', '2026-11-30')])).toThrow();

    // Duplicate versions
    expect(() =>
      validateVersionHistory([
        makeEntry('2026.12.1', '2026-12-10'),
        makeEntry('2026.12.1', '2026-12-09'),
      ]),
    ).toThrow();

    // Gap in per-month numbering (missing .2)
    expect(() =>
      validateVersionHistory([
        makeEntry('2026.12.3', '2026-12-10'),
        makeEntry('2026.12.1', '2026-12-09'),
      ]),
    ).toThrow();

    // Does not start at .1 for month
    expect(() => validateVersionHistory([makeEntry('2026.12.2', '2026-12-10')])).toThrow();

    // Out-of-order versions (oldest first)
    expect(() =>
      validateVersionHistory([
        makeEntry('2026.12.1', '2026-12-09'),
        makeEntry('2026.12.2', '2026-12-10'),
      ]),
    ).toThrow();

    // Increasing date despite decreasing version
    expect(() =>
      validateVersionHistory([
        makeEntry('2026.12.2', '2026-12-09'),
        makeEntry('2026.12.1', '2026-12-10'),
      ]),
    ).toThrow();

    // Changes count outside 1..3
    expect(() => validateVersionHistory([makeEntry('2026.12.1', '2026-12-10', 'T', [])])).toThrow();
    expect(() =>
      validateVersionHistory([makeEntry('2026.12.1', '2026-12-10', 'T', ['1', '2', '3', '4'])]),
    ).toThrow();
  });
});
