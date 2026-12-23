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
  it('validates the bundled VERSION_HISTORY with unique decreasing dates and derives APP_VERSION from the newest entry', () => {
    const validated = validateVersionHistory(VERSION_HISTORY);
    expect(validated.length).toBeGreaterThanOrEqual(12);
    expect(APP_VERSION).toBe(VERSION_HISTORY[0]!.version);
    expect(CALVER_REGEX.test(APP_VERSION)).toBe(true);
    expect(VERSION_HISTORY[VERSION_HISTORY.length - 1]!.version).toBe('2026.11.1');

    for (let i = 1; i < validated.length; i++) {
      expect(validated[i - 1]!.date > validated[i]!.date).toBe(true);
    }
  });

  it('formats ISO calendar dates in Finnish D.M.YYYY format and rejects invalid dates', () => {
    expect(formatFinnishDate('2026-12-21')).toBe('21.12.2026');
    expect(formatFinnishDate('2026-11-01')).toBe('1.11.2026');
    expect(formatFinnishDate('2026-01-05')).toBe('5.1.2026');
    expect(() => formatFinnishDate('2026-02-31')).toThrow();
    expect(() => formatFinnishDate('21.12.2026')).toThrow();
  });

  it('groups newest-first entries under capitalized Finnish month + year labels', () => {
    const fixture = validateVersionHistory([
      { version: '2027.1.2', date: '2027-01-12', changes: ['Uusi ominaisuus'] },
      { version: '2027.1.1', date: '2027-01-03', changes: ['Pieni korjaus'] },
      { version: '2026.12.1', date: '2026-12-21', changes: ['Arkiston parannuksia'] },
    ]);

    const fixtureGroups = groupVersionHistoryByMonth(fixture);
    expect(fixtureGroups.map((g) => g.label)).toEqual(['Tammikuu 2027', 'Joulukuu 2026']);
    expect(fixtureGroups.map((g) => g.entries.length)).toEqual([2, 1]);
    expect(fixtureGroups[0]!.entries[0]!.version).toBe('2027.1.2');
    expect(fixtureGroups[1]!.entries[0]!.version).toBe('2026.12.1');

    const bundledGroups = groupVersionHistoryByMonth(VERSION_HISTORY);
    expect(bundledGroups.length).toBeGreaterThanOrEqual(2);
    expect(bundledGroups[0]!.entries[0]!.version).toBe(APP_VERSION);
    const lastGroup = bundledGroups[bundledGroups.length - 1]!;
    expect(lastGroup.entries[lastGroup.entries.length - 1]!.version).toBe('2026.11.1');
  });

  it('rejects malformed CalVer strings, date mismatches, duplicates, gaps, and out-of-order entries', () => {
    const makeEntry = (version: string, date: string, changes = ['Parannus']) => ({
      version,
      date,
      changes,
    });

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

    // Multiple versions on the same calendar day (max one version per calendar day)
    expect(() =>
      validateVersionHistory([
        makeEntry('2026.12.2', '2026-12-10'),
        makeEntry('2026.12.1', '2026-12-10'),
      ]),
    ).toThrow(/max one version per calendar day/i);

    // Increasing date despite decreasing version
    expect(() =>
      validateVersionHistory([
        makeEntry('2026.12.2', '2026-12-09'),
        makeEntry('2026.12.1', '2026-12-10'),
      ]),
    ).toThrow();

    // Combined same-day changes count allows 4..10 bullets, rejects 0 or >10
    const tenChanges = Array.from({ length: 10 }, (_, idx) => `Parannus ${idx + 1}`);
    expect(validateVersionHistory([makeEntry('2026.12.1', '2026-12-10', tenChanges)])).toHaveLength(
      1,
    );
    expect(() => validateVersionHistory([makeEntry('2026.12.1', '2026-12-10', [])])).toThrow();
    expect(() =>
      validateVersionHistory([
        makeEntry('2026.12.1', '2026-12-10', [...tenChanges, 'Parannus 11']),
      ]),
    ).toThrow();
  });
});
