import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('Spec 60 hint nudge opt-out preference sync (Kysely + Hono integration)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeEach(async () => {
    harness = await createTestHarness();
  });

  afterEach(async () => {
    await harness.destroy();
  });

  async function createPlayer() {
    const res = await harness.client.api.player.auth.init.$post();
    expect(res.status).toBe(200);
    return (await res.json()) as {
      player_key: string;
      token: string;
      player_id: number;
    };
  }

  it('persists hintNudgeDismissed per player_id across /sync and /auth/transfer/use', async () => {
    const playerA = await createPlayer();
    const playerB = await createPlayer();

    const saveRes = await harness.client.api.player.sync.preferences.$post(
      {
        json: {
          themeId: 'meri',
          themePreference: 'dark',
          hintNudgeDismissed: true,
          updated_at: '2026-12-21T08:00:00.000Z',
        },
      },
      { headers: { Authorization: `Bearer ${playerA.token}` } },
    );
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as {
      status: string;
      preferences: { themeId?: string; hintNudgeDismissed?: boolean };
    };
    expect(saved.status).toBe('synced');
    expect(saved.preferences.hintNudgeDismissed).toBe(true);

    // Same player receives hintNudgeDismissed on GET /api/player/sync
    const syncRes = await harness.client.api.player.sync.$get(
      {},
      { headers: { Authorization: `Bearer ${playerA.token}` } },
    );
    expect(syncRes.status).toBe(200);
    const syncData = (await syncRes.json()) as {
      preferences: { themeId?: string; hintNudgeDismissed?: boolean } | null;
    };
    expect(syncData.preferences?.hintNudgeDismissed).toBe(true);

    // Another device linking to playerA via transfer/use also receives hintNudgeDismissed
    const transferRes = await harness.client.api.player.auth.transfer.use.$post({
      json: { token: playerA.player_key },
    });
    expect(transferRes.status).toBe(200);
    const transferData = (await transferRes.json()) as {
      preferences: { hintNudgeDismissed?: boolean } | null;
    };
    expect(transferData.preferences?.hintNudgeDismissed).toBe(true);

    // Separate player_id does not inherit playerA's opt-out
    const otherRes = await harness.client.api.player.sync.$get(
      {},
      { headers: { Authorization: `Bearer ${playerB.token}` } },
    );
    expect(otherRes.status).toBe(200);
    const otherData = (await otherRes.json()) as { preferences: unknown };
    expect(otherData.preferences).toBeNull();
  });

  it('merges hintNudgeDismissed monotonically across newer stale clients and older offline pushes', async () => {
    const player = await createPlayer();
    const headers = { Authorization: `Bearer ${player.token}` };

    // 1) Opt out at 08:00
    await harness.client.api.player.sync.preferences.$post(
      {
        json: {
          themeId: 'hehku',
          themePreference: 'light',
          hintNudgeDismissed: true,
          updated_at: '2026-12-21T08:00:00.000Z',
        },
      },
      { headers },
    );

    // 2) Newer theme change at 08:10 from an older/stale client omitting hintNudgeDismissed
    const newerThemeRes = await harness.client.api.player.sync.preferences.$post(
      {
        json: {
          themeId: 'metsa',
          themePreference: 'dark',
          updated_at: '2026-12-21T08:10:00.000Z',
        },
      },
      { headers },
    );
    expect(newerThemeRes.status).toBe(200);
    const afterTheme = (await newerThemeRes.json()) as {
      status: string;
      preferences: { themeId: string; themePreference: string; hintNudgeDismissed?: boolean };
    };
    expect(afterTheme.status).toBe('synced');
    expect(afterTheme.preferences.themeId).toBe('metsa');
    expect(afterTheme.preferences.themePreference).toBe('dark');
    expect(afterTheme.preferences.hintNudgeDismissed).toBe(true);

    // 3) Separate player has newer theme at 09:00 without opt-out; older offline push at 08:30 sets opt-out
    const player2 = await createPlayer();
    const headers2 = { Authorization: `Bearer ${player2.token}` };
    await harness.client.api.player.sync.preferences.$post(
      {
        json: {
          themeId: 'yo',
          themePreference: 'dark',
          updated_at: '2026-12-21T09:00:00.000Z',
        },
      },
      { headers: headers2 },
    );

    const olderOptOutRes = await harness.client.api.player.sync.preferences.$post(
      {
        json: {
          themeId: 'aamu',
          themePreference: 'light',
          hintNudgeDismissed: true,
          updated_at: '2026-12-21T08:30:00.000Z',
        },
      },
      { headers: headers2 },
    );
    expect(olderOptOutRes.status).toBe(200);
    const mergedOlder = (await olderOptOutRes.json()) as {
      status: string;
      preferences: {
        themeId: string;
        themePreference: string;
        hintNudgeDismissed?: boolean;
        updated_at: string;
      };
    };
    expect(mergedOlder.status).toBe('synced');
    expect(mergedOlder.preferences.themeId).toBe('yo');
    expect(mergedOlder.preferences.themePreference).toBe('dark');
    expect(mergedOlder.preferences.updated_at).toBe('2026-12-21T09:00:00.000Z');
    expect(mergedOlder.preferences.hintNudgeDismissed).toBe(true);

    // 4) Subsequent older push when already dismissed returns 'kept'
    const repeatOlderRes = await harness.client.api.player.sync.preferences.$post(
      {
        json: {
          themeId: 'aamu',
          themePreference: 'light',
          hintNudgeDismissed: true,
          updated_at: '2026-12-21T08:30:00.000Z',
        },
      },
      { headers: headers2 },
    );
    expect(repeatOlderRes.status).toBe(200);
    const kept = (await repeatOlderRes.json()) as { status: string };
    expect(kept.status).toBe('kept');
  });
});
