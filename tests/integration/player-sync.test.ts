import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  resetEmailRateLimit,
  resetTransferCreateRateLimit,
} from '../../packages/server/src/features/player-auth/player-auth.routes.js';
import {
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

describe('Player Auth & Cross-Device Sync (Kysely + Hono integration)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeEach(async () => {
    resetTransferCreateRateLimit();
    resetEmailRateLimit();
    setWordlist([...DEFAULT_SEED_WORDS, 'aasi', 'kissa']);
    harness = await createTestHarness();

    await harness.db
      .insertInto('puzzles')
      .values([
        { slot: 1, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1 },
        { slot: 2, letters: 'e,h,i,k,n,o,s', center: 'n', is_active: 1 },
      ])
      .execute();
  });

  afterEach(async () => {
    resetTransferCreateRateLimit();
    resetEmailRateLimit();
    setWordlist(DEFAULT_SEED_WORDS);
    await harness.destroy();
  });

  async function createPlayer() {
    const res = await harness.client.api.player.auth.init.$post();
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      player_key: string;
      token: string;
      player_id: number;
    };
    return data;
  }

  describe('Silent player init & session management', () => {
    it('creates a unique player with SHA-256 hashed player key and valid Bearer session', async () => {
      const player = await createPlayer();
      expect(player.player_id).toBeGreaterThan(0);
      expect(player.player_key).toMatch(/^[0-9a-f]{64}$/);
      expect(player.token).toMatch(/^[0-9a-f]{64}$/);

      const dbPlayer = await harness.db
        .selectFrom('players')
        .selectAll()
        .where('id', '=', player.player_id)
        .executeTakeFirst();
      expect(dbPlayer?.player_key_hash).toBe(sha256(player.player_key));

      // Check /api/player/me with Bearer token
      const meRes = await harness.client.api.player.me.$get(
        {},
        { headers: { Authorization: `Bearer ${player.token}` } },
      );
      expect(meRes.status).toBe(200);
      const meData = (await meRes.json()) as { player_id: number; session_count: number };
      expect(meData.player_id).toBe(player.player_id);
      expect(meData.session_count).toBe(1);
    });

    it('rejects unauthorized requests with 401', async () => {
      const res = await harness.client.api.player.me.$get({}, { headers: {} });
      expect(res.status).toBe(401);
    });

    it('rejects expired Bearer sessions with 401', async () => {
      const player = await createPlayer();
      const expiredToken = 'c'.repeat(64);
      await harness.db
        .insertInto('player_sessions')
        .values({
          id: expiredToken,
          player_id: player.player_id,
          expires_at: new Date(Date.now() - 5000).toISOString(),
        })
        .execute();

      const res = await harness.client.api.player.me.$get(
        {},
        { headers: { Authorization: `Bearer ${expiredToken}` } },
      );
      expect(res.status).toBe(401);
    });

    it('rotates player key and preserves current session while invalidating other sessions', async () => {
      const player = await createPlayer();

      // Create an auxiliary session for the same player
      const auxToken = 'b'.repeat(64);
      await harness.db
        .insertInto('player_sessions')
        .values({
          id: auxToken,
          player_id: player.player_id,
          expires_at: new Date(Date.now() + 86400000).toISOString(),
        })
        .execute();

      // Before rotate, 2 active sessions exist
      const preMeRes = await harness.client.api.player.me.$get(
        {},
        { headers: { Authorization: `Bearer ${player.token}` } },
      );
      expect(preMeRes.status).toBe(200);
      const preMeData = (await preMeRes.json()) as { session_count: number };
      expect(preMeData.session_count).toBe(2);

      const rotateRes = await harness.client.api.player.auth.rotate.$post(
        {},
        { headers: { Authorization: `Bearer ${player.token}` } },
      );
      expect(rotateRes.status).toBe(200);
      const rotateData = (await rotateRes.json()) as { player_key: string };
      expect(rotateData.player_key).not.toBe(player.player_key);

      // Current session still works and now reports session_count = 1
      const meRes = await harness.client.api.player.me.$get(
        {},
        { headers: { Authorization: `Bearer ${player.token}` } },
      );
      expect(meRes.status).toBe(200);
      const meData = (await meRes.json()) as { session_count: number };
      expect(meData.session_count).toBe(1);

      // Auxiliary session was invalidated
      const auxMeRes = await harness.client.api.player.me.$get(
        {},
        { headers: { Authorization: `Bearer ${auxToken}` } },
      );
      expect(auxMeRes.status).toBe(401);
    });

    it('logs out and deletes active session', async () => {
      const player = await createPlayer();
      const logoutRes = await harness.client.api.player.auth.logout.$post(
        {},
        { headers: { Authorization: `Bearer ${player.token}` } },
      );
      expect(logoutRes.status).toBe(200);

      const meRes = await harness.client.api.player.me.$get(
        {},
        { headers: { Authorization: `Bearer ${player.token}` } },
      );
      expect(meRes.status).toBe(401);
    });
  });

  describe('Device pairing transfer links', () => {
    it('uses a transfer player_key on a second device and bulk-merges local state', async () => {
      const originalPlayer = await createPlayer();

      // Second client connects with originalPlayer's player_key and merges initial local data
      const res = await harness.client.api.player.auth.transfer.use.$post({
        json: {
          token: originalPlayer.player_key,
          stats: {
            records: [
              {
                puzzle_number: 1,
                date: '2026-04-10',
                best_rank: 'Onnistuja',
                best_score: 40,
                max_score: 100,
                words_found: 8,
                hints_used: 1,
                elapsed_ms: 30000,
                pangrams_found: 1,
              },
            ],
          },
          puzzle_states: [
            {
              puzzle_number: 1,
              found_words: ['aasi', 'kana'],
              score: 2,
              hints_unlocked: ['grid'],
              started_at: 1000,
              total_paused_ms: 0,
              score_before_hints: 2,
            },
          ],
        },
      });

      expect(res.status).toBe(200);
      const pairedData = (await res.json()) as {
        token: string;
        player_id: number;
        stats: { records: Array<{ puzzle_number: number; best_score: number }> };
        puzzle_states: Array<{ puzzle_number: number; found_words: string[] }>;
      };

      expect(pairedData.player_id).toBe(originalPlayer.player_id);
      expect(pairedData.token).toBeTruthy();
      expect(pairedData.stats.records[0]?.best_score).toBe(40);
      expect(pairedData.puzzle_states[0]?.found_words).toContain('aasi');
    });

    it('deduplicates sessions when transferring with an existing Bearer token', async () => {
      const originalPlayer = await createPlayer();
      const secondDevice = await createPlayer();

      const res1 = await harness.client.api.player.auth.transfer.use.$post(
        { json: { token: originalPlayer.player_key } },
        { headers: { Authorization: `Bearer ${secondDevice.token}` } },
      );
      expect(res1.status).toBe(200);
      const data1 = (await res1.json()) as { session_count: number; token: string };
      expect(data1.session_count).toBe(2);

      const res2 = await harness.client.api.player.auth.transfer.use.$post(
        { json: { token: originalPlayer.player_key } },
        { headers: { Authorization: `Bearer ${data1.token}` } },
      );
      expect(res2.status).toBe(200);
      const data2 = (await res2.json()) as { session_count: number; token: string };
      expect(data2.session_count).toBe(2);

      // Verify superseded data1.token was deleted from player_sessions
      const staleRes = await harness.client.api.player.me.$get(
        {},
        { headers: { Authorization: `Bearer ${data1.token}` } },
      );
      expect(staleRes.status).toBe(401);

      // Verify new data2.token is active and returns session_count: 2
      const activeRes = await harness.client.api.player.me.$get(
        {},
        { headers: { Authorization: `Bearer ${data2.token}` } },
      );
      expect(activeRes.status).toBe(200);
      const activeData = (await activeRes.json()) as { session_count: number };
      expect(activeData.session_count).toBe(2);
    });

    it('rejects an invalid transfer token with 400', async () => {
      const res = await harness.client.api.player.auth.transfer.use.$post({
        json: { token: 'invalid-nonexistent-key' },
      });
      expect(res.status).toBe(400);
    });

    it('sends transfer link email for authenticated player with valid player_key', async () => {
      const player = await createPlayer();
      const headers = { Authorization: `Bearer ${player.token}` };

      const res = await harness.client.api.player.auth.transfer.create.$post(
        { json: { email: 'test@example.com', player_key: player.player_key } },
        { headers },
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as { status: string };
      expect(data.status).toBe('ok');
    });

    it('rejects transfer email with missing fields, invalid player_key, or unauthenticated', async () => {
      const player = await createPlayer();
      const headers = { Authorization: `Bearer ${player.token}` };

      const missingKey = await harness.client.api.player.auth.transfer.create.$post(
        { json: { email: 'test@example.com', player_key: '' } },
        { headers },
      );
      expect(missingKey.status).toBe(400);

      const wrongKey = await harness.client.api.player.auth.transfer.create.$post(
        { json: { email: 'test@example.com', player_key: '0'.repeat(64) } },
        { headers },
      );
      expect(wrongKey.status).toBe(400);

      const missingEmail = await harness.client.api.player.auth.transfer.create.$post(
        { json: { email: '', player_key: player.player_key } },
        { headers },
      );
      expect(missingEmail.status).toBe(400);

      const unauth = await harness.client.api.player.auth.transfer.create.$post(
        { json: { email: 'test@example.com', player_key: player.player_key } },
        { headers: {} },
      );
      expect(unauth.status).toBe(401);
    });

    it('enforces email cooldown and IP rate limits on transfer requests', async () => {
      resetTransferCreateRateLimit();
      resetEmailRateLimit();

      const player = await createPlayer();
      const headers = { Authorization: `Bearer ${player.token}` };

      // 1. First call with email succeeds
      const res1 = await harness.client.api.player.auth.transfer.create.$post(
        { json: { email: 'cooldown@example.com', player_key: player.player_key } },
        { headers },
      );
      expect(res1.status).toBe(200);

      // 2. Immediate second call with same email is blocked by 10-minute cooldown
      const resCooldown = await harness.client.api.player.auth.transfer.create.$post(
        { json: { email: 'cooldown@example.com', player_key: player.player_key } },
        { headers },
      );
      expect(resCooldown.status).toBe(429);
      const cooldownData = (await resCooldown.json()) as { error: string };
      expect(cooldownData.error).toContain('Odota');

      // 3. Different email succeeds (IP request 3)
      const res2 = await harness.client.api.player.auth.transfer.create.$post(
        { json: { email: 'user2@example.com', player_key: player.player_key } },
        { headers },
      );
      expect(res2.status).toBe(200);

      // 4. 4th request from same IP hits IP rate limit (limit = 3)
      const resIpBlocked = await harness.client.api.player.auth.transfer.create.$post(
        { json: { email: 'user3@example.com', player_key: player.player_key } },
        { headers },
      );
      expect(resIpBlocked.status).toBe(429);
      const ipData = (await resIpBlocked.json()) as { error: string };
      expect(ipData.error).toContain('Liian monta');
    });
  });

  describe('Cross-device monotonic sync endpoints', () => {
    it('extends player_sessions.expires_at when <45d remain and leaves >=45d untouched on GET /api/player/me', async () => {
      const player = await createPlayer();
      const headers = { Authorization: `Bearer ${player.token}` };

      // Newly minted 90d session should remain untouched
      const initialRow = await harness.db
        .selectFrom('player_sessions')
        .select('expires_at')
        .where('id', '=', player.token)
        .executeTakeFirstOrThrow();
      const untouchedRes = await harness.client.api.player.me.$get({}, { headers });
      expect(untouchedRes.status).toBe(200);
      const afterUntouched = await harness.db
        .selectFrom('player_sessions')
        .select('expires_at')
        .where('id', '=', player.token)
        .executeTakeFirstOrThrow();
      expect(afterUntouched.expires_at).toBe(initialRow.expires_at);

      // Push expiry down to +10d (<45d threshold) -> GET /me should renew to ~90d
      const tenDaysLater = new Date(Date.now() + 10 * 86_400_000).toISOString();
      await harness.db
        .updateTable('player_sessions')
        .set({ expires_at: tenDaysLater })
        .where('id', '=', player.token)
        .execute();

      const renewRes = await harness.client.api.player.me.$get({}, { headers });
      expect(renewRes.status).toBe(200);
      const renewedRow = await harness.db
        .selectFrom('player_sessions')
        .select('expires_at')
        .where('id', '=', player.token)
        .executeTakeFirstOrThrow();
      const renewedRemainingDays = (Date.parse(renewedRow.expires_at) - Date.now()) / 86_400_000;
      expect(renewedRemainingDays).toBeGreaterThan(88);
    });

    it('merges puzzle state union and derived stats monotonically via POST /api/player/sync/progress', async () => {
      const player = await createPlayer();
      const headers = { Authorization: `Bearer ${player.token}` };

      await harness.client.api.player.sync.progress.$post(
        {
          json: {
            puzzle_number: 1,
            date: '2026-04-10',
            found_words: ['aasi', 'kana', 'kansallinen'],
            score: 20,
            max_score: 100,
            hints_unlocked: ['grid'],
            started_at: 1000,
            total_paused_ms: 0,
            score_before_hints: 20,
            best_no_hint_score: 20,
            is_daily: true,
            played_at_date: '2026-04-10',
          },
        },
        { headers },
      );

      // Second device pushes fewer words + one new word ('kissa')
      await harness.client.api.player.sync.progress.$post(
        {
          json: {
            puzzle_number: 1,
            date: '2026-04-10',
            found_words: ['kissa', 'kana'],
            score: 6,
            max_score: 100,
            hints_unlocked: ['two_letter'],
            started_at: 500,
            total_paused_ms: 100,
            score_before_hints: 2,
            best_no_hint_score: 2,
          },
        },
        { headers },
      );

      const pullRes = await harness.client.api.player.sync.$get({}, { headers });
      expect(pullRes.status).toBe(200);
      const data = (await pullRes.json()) as {
        stats: {
          records: Array<{
            best_score: number;
            best_rank: string;
            longest_word: string;
            pangrams_found: number;
            words_found: number;
            is_daily: boolean;
            played_at_date?: string;
          }>;
        };
        puzzle_states: Array<{
          found_words: string[];
          hints_unlocked: string[];
          score: number;
        }>;
      };

      const state = data.puzzle_states[0];
      expect(state?.found_words.sort()).toEqual(['aasi', 'kana', 'kansallinen', 'kissa']);
      expect(state?.hints_unlocked).toContain('grid');
      expect(state?.hints_unlocked).toContain('two_letter');
      // 'aasi' (1) + 'kana' (1) + 'kansallinen' (11 + 7 = 18) + 'kissa' (5) = 25
      expect(state?.score).toBe(25);

      const record = data.stats.records[0];
      expect(record?.best_score).toBe(25);
      expect(record?.words_found).toBe(4);
      expect(record?.longest_word).toBe('kansallinen');
      expect(record?.pangrams_found).toBe(1);
      expect(record?.is_daily).toBe(true);
      expect(record?.played_at_date).toBe('2026-04-10');
    });

    it('stores and syncs player preferences with last-write-wins updated_at timestamp', async () => {
      const player = await createPlayer();
      const headers = { Authorization: `Bearer ${player.token}` };

      const prefRes = await harness.client.api.player.sync.preferences.$post(
        {
          json: {
            themeId: 'metsa',
            themePreference: 'dark',
            updated_at: '2026-04-10T12:00:00.000Z',
          },
        },
        { headers },
      );
      expect(prefRes.status).toBe(200);

      const pullRes = await harness.client.api.player.sync.$get({}, { headers });
      const data = (await pullRes.json()) as {
        preferences: { themeId: string; themePreference: string };
      };
      expect(data.preferences.themeId).toBe('metsa');
      expect(data.preferences.themePreference).toBe('dark');
    });
  });
});
