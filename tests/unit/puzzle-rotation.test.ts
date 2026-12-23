import { describe, expect, it } from 'vitest';
import {
  computeDaysRemainingInCycle,
  getScheduledAirDateIfReached,
  isPuzzleFrozen,
  parseSqliteUtcTimestampToHelsinkiDate,
  resolveEffectiveFrozenAt,
  resolveSlotScheduleInfo,
} from '../../packages/server/src/features/puzzle/puzzle-rotation.js';
import {
  buildPuzzleDataFromWords,
  computePuzzle,
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';

describe('Puzzle Freeze Rotation & Wordlist Helpers (Spec 62)', () => {
  it('computes scheduled air dates across pre-epoch, epoch day, past, future, slot 0 wrap, and full cycle wrap-around', () => {
    const activeSlots = [0, 1, 2, 3];
    const epoch = '2026-03-01';

    // Pre-epoch: no slot has reached its scheduled day
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 1, '2026-02-28')).toBeNull();
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 0, '2026-02-28')).toBeNull();

    // Epoch day (day 0): slot 1 is today (frozen), slots 2, 3, 0 are future
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 1, '2026-03-01')).toBe('2026-03-01');
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 2, '2026-03-01')).toBeNull();
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 3, '2026-03-01')).toBeNull();
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 0, '2026-03-01')).toBeNull();

    // Day 1 (2026-03-02): slot 1 is past, slot 2 is today, slots 3 and 0 are future
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 1, '2026-03-02')).toBe('2026-03-01');
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 2, '2026-03-02')).toBe('2026-03-02');
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 3, '2026-03-02')).toBeNull();
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 0, '2026-03-02')).toBeNull();

    // Day 3 (2026-03-04): slot 0 wraps into cycleOffset 3 -> today and frozen
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 0, '2026-03-04')).toBe('2026-03-04');
    expect(resolveSlotScheduleInfo(activeSlots, epoch, 0, '2026-03-04').relation).toBe('today');

    // Full wrap-around (day 6 = 2026-03-07): every slot has aired once, retaining first air date
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 1, '2026-03-07')).toBe('2026-03-01');
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 2, '2026-03-07')).toBe('2026-03-02');
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 3, '2026-03-07')).toBe('2026-03-03');
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 0, '2026-03-07')).toBe('2026-03-04');
    expect(resolveSlotScheduleInfo(activeSlots, epoch, 1, '2026-03-07').relation).toBe('past');
    expect(resolveSlotScheduleInfo(activeSlots, epoch, 3, '2026-03-07').relation).toBe('today');

    // Inactive slot
    expect(getScheduledAirDateIfReached(activeSlots, epoch, 99, '2026-03-07')).toBeNull();
    expect(resolveSlotScheduleInfo(activeSlots, epoch, 99, '2026-03-07').relation).toBe('inactive');
  });

  it('combines explicit frozen_at with schedule air date and parses SQLite UTC timestamps in Europe/Helsinki', () => {
    expect(isPuzzleFrozen(null, null)).toBe(false);
    expect(isPuzzleFrozen('2026-03-01', null)).toBe(true);
    expect(isPuzzleFrozen(null, '2026-03-02')).toBe(true);
    expect(resolveEffectiveFrozenAt('2026-03-01', '2026-03-02')).toBe('2026-03-01');
    expect(resolveEffectiveFrozenAt(null, '2026-03-02')).toBe('2026-03-02');
    expect(resolveEffectiveFrozenAt(null, null)).toBeNull();

    // 2026-12-20 22:30:00 UTC is 2026-12-21 00:30:00 in Europe/Helsinki (UTC+2 in winter)
    expect(parseSqliteUtcTimestampToHelsinkiDate('2026-12-20 22:30:00')).toBe('2026-12-21');
    expect(parseSqliteUtcTimestampToHelsinkiDate('2026-12-20 21:30:00')).toBe('2026-12-20');
    expect(parseSqliteUtcTimestampToHelsinkiDate('2026-12-20')).toBe('2026-12-20');
    expect(parseSqliteUtcTimestampToHelsinkiDate('')).toBeNull();
  });

  it('buildPuzzleDataFromWords matches computePuzzle output identically', () => {
    setWordlist(DEFAULT_SEED_WORDS);
    const computed = computePuzzle('a,e,i,k,l,n,s', 'a', [], ['alasi']);
    const rebuilt = buildPuzzleDataFromWords('a,e,i,k,l,n,s', [...computed.words].reverse());
    expect(rebuilt).toEqual(computed);
  });

  it('computes days remaining across pre-epoch, active cycle, exact wrap, and post-wrap without resetting', () => {
    const activeSlots = [1, 2, 3, 4];
    const epoch = '2026-03-01';

    expect(computeDaysRemainingInCycle([], epoch, '2026-03-01')).toBe(0);
    expect(computeDaysRemainingInCycle(activeSlots, epoch, '2026-02-28')).toBe(4);
    expect(computeDaysRemainingInCycle(activeSlots, epoch, '2026-03-01')).toBe(4);
    expect(computeDaysRemainingInCycle(activeSlots, epoch, '2026-03-03')).toBe(2);
    expect(computeDaysRemainingInCycle(activeSlots, epoch, '2026-03-04')).toBe(1);
    expect(computeDaysRemainingInCycle(activeSlots, epoch, '2026-03-05')).toBe(0);
    expect(computeDaysRemainingInCycle(activeSlots, epoch, '2026-03-20')).toBe(0);
  });

  it('keeps post-wrap newly appended unfrozen puzzles unfrozen until they air as today', () => {
    const activeSlots = [1, 2, 3, 4];
    const epoch = '2026-03-01';
    // Day 6 = 2026-03-07 -> daysSinceEpoch (6) >= totalActive (4); todaySlot = slot 3
    const today = '2026-03-07';

    // Pre-wrap slot 2 (created before its 2026-03-02 firstCycleAirDate) remains frozen as past
    expect(
      getScheduledAirDateIfReached(activeSlots, epoch, 2, today, {
        frozenAt: null,
        createdAt: '2026-02-28 10:00:00',
      }),
    ).toBe('2026-03-02');
    expect(
      resolveSlotScheduleInfo(activeSlots, epoch, 2, today, {
        frozenAt: null,
        createdAt: '2026-02-28 10:00:00',
      }).relation,
    ).toBe('past');

    // Newly appended slot 4 (created after 2026-03-04, frozenAt null, not today's slot 3) stays unfrozen
    expect(
      getScheduledAirDateIfReached(activeSlots, epoch, 4, today, {
        frozenAt: null,
        createdAt: '2026-03-06 10:00:00',
      }),
    ).toBeNull();
    expect(
      resolveSlotScheduleInfo(activeSlots, epoch, 4, today, {
        frozenAt: null,
        createdAt: '2026-03-06 10:00:00',
      }).relation,
    ).toBe('future');

    // Explicitly frozen slot 4 stays frozen even with a post-wrap createdAt
    expect(
      getScheduledAirDateIfReached(activeSlots, epoch, 4, today, {
        frozenAt: '2026-03-04',
        createdAt: '2026-03-06 10:00:00',
      }),
    ).toBe('2026-03-04');

    // Newly appended slot 3 that IS today's slot freezes as today
    expect(
      getScheduledAirDateIfReached(activeSlots, epoch, 3, today, {
        frozenAt: null,
        createdAt: '2026-03-06 10:00:00',
      }),
    ).toBe('2026-03-07');
    expect(
      resolveSlotScheduleInfo(activeSlots, epoch, 3, today, {
        frozenAt: null,
        createdAt: '2026-03-06 10:00:00',
      }).relation,
    ).toBe('today');
  });
});
