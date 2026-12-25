export interface ScreenshotTarget {
  name: string;
  width: number;
  height: number;
  mobile: boolean;
  action?: string;
}

export interface TargetEvalStep {
  expression: string;
  awaitPromise: boolean;
  delayAfterMs?: number;
}

const desk = (name: string, action?: string): ScreenshotTarget => ({
  name,
  width: 1280,
  height: 800,
  mobile: false,
  action,
});

const mob = (name: string, action?: string): ScreenshotTarget => ({
  name,
  width: 390,
  height: 844,
  mobile: true,
  action,
});

export const BASELINE_TARGET_NAMES = new Set([
  'desktop',
  'desktop-light',
  'mobile',
  'mobile-light',
]);

export const SCREENSHOT_TARGETS: readonly ScreenshotTarget[] = [
  desk('desktop'),
  desk('desktop-light', 'theme-light'),
  desk('desktop-long-word', 'type-long-word'),
  desk('desktop-matrix', 'unlock-matrix'),
  desk('desktop-clues-open', 'view-clues-open'),
  desk('desktop-archive', 'view-archive'),
  desk('desktop-stats-achievements', 'view-stats-achievements'),
  desk('desktop-stats-summary', 'view-stats-summary'),
  desk('desktop-settings', 'view-settings'),
  desk('desktop-version-history', 'view-version-history'),
  desk('desktop-sync', 'view-sync'),
  desk('desktop-rules', 'view-rules'),
  desk('desktop-rules-bottom', 'view-rules-bottom'),
  desk('desktop-announcement-achievement', 'view-announcement-achievement'),
  desk('desktop-hint-nudge', 'view-hint-nudge'),
  desk('desktop-celebration', 'view-celebration-meri'),
  desk('desktop-puzzle-words', 'view-puzzle-words'),
  mob('mobile'),
  mob('mobile-light', 'theme-light'),
  mob('mobile-long-word', 'type-long-word'),
  mob('mobile-long-word-light', 'type-long-word-light'),
  mob('mobile-hints-locked', 'view-hints-locked'),
  mob('mobile-matrix-level1', 'view-matrix-level1'),
  mob('mobile-matrix', 'unlock-matrix'),
  mob('mobile-archive', 'view-archive'),
  mob('mobile-archive-light', 'view-archive-light'),
  mob('mobile-archive-past', 'view-archive-past'),
  mob('mobile-archive-past-light', 'view-archive-past-light'),
  mob('mobile-stats-achievements', 'view-stats-achievements'),
  mob('mobile-stats-achievements-light', 'view-stats-achievements-light'),
  mob('mobile-stats-achievements-bottom', 'view-stats-achievements-bottom'),
  mob('mobile-stats-achievements-light-bottom', 'view-stats-achievements-light-bottom'),
  mob('mobile-stats-summary', 'view-stats-summary'),
  mob('mobile-settings', 'view-settings'),
  mob('mobile-settings-light', 'view-settings-light'),
  mob('mobile-version-history', 'view-version-history'),
  mob('mobile-version-history-light', 'view-version-history-light'),
  mob('mobile-sync', 'view-sync'),
  mob('mobile-sync-light', 'view-sync-light'),
  mob('mobile-rules', 'view-rules'),
  mob('mobile-rules-light', 'view-rules-light'),
  mob('mobile-rules-bottom', 'view-rules-bottom'),
  mob('mobile-rules-light-bottom', 'view-rules-light-bottom'),
  mob('mobile-clues-closed', 'view-clues-closed'),
  mob('mobile-clues-open', 'view-clues-open'),
  mob('mobile-clues-typed', 'view-clues-open-typed'),
  mob('mobile-announcement-letter', 'view-announcement-letter'),
  mob('mobile-announcement-milestone', 'view-announcement-milestone'),
  mob('mobile-announcement-achievement-light', 'view-announcement-achievement-light'),
  mob('mobile-hint-nudge', 'view-hint-nudge'),
  mob('mobile-hint-nudge-light', 'view-hint-nudge-light'),
  mob('mobile-celebration', 'view-celebration-meri'),
  mob('mobile-celebration-light', 'view-celebration-taysikenno-light'),
  mob('mobile-puzzle-words', 'view-puzzle-words'),
  mob('mobile-puzzle-words-light', 'view-puzzle-words-light'),
];

export function selectScreenshotTargets(rawArgs: readonly string[] = []): ScreenshotTarget[] {
  const tokens = rawArgs
    .flatMap((arg) => arg.replace(/^--(?:only|targets)=/i, '').split(','))
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0 && s !== '--');

  if (tokens.length === 0) {
    return SCREENSHOT_TARGETS.filter((t) => BASELINE_TARGET_NAMES.has(t.name));
  }
  if (tokens.includes('all')) {
    return [...SCREENSHOT_TARGETS];
  }
  return SCREENSHOT_TARGETS.filter(
    (t) =>
      t.name === 'desktop' ||
      t.name === 'mobile' ||
      tokens.some(
        (tok) => t.name.toLowerCase().includes(tok) || t.action?.toLowerCase().includes(tok),
      ),
  );
}

function buildSampleStatsScript(): string {
  return `
    const sampleRecords = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().slice(0, 10);
      sampleRecords.push({
        puzzle_number: i + 1, date: dateStr, best_rank: 'Onnistuja', best_score: 80, max_score: 100,
        words_found: i === 0 ? 600 : 1, pangrams_found: i === 0 ? 80 : 0, long_words_count: i === 0 ? 110 : 0,
        hints_used: 1, elapsed_ms: 60000, is_daily: true, played_at_date: dateStr,
      });
    }
    for (let i = 0; i < 50; i++) {
      sampleRecords.push({
        puzzle_number: 100 + i, date: '2026-10-01', best_rank: 'Täysi kenno', best_score: 100, max_score: 100,
        words_found: 0, hints_used: 1, elapsed_ms: 60000, is_daily: false, played_at_date: '2026-10-01',
      });
    }
    window.localStorage.setItem('sanakenno_player_stats', JSON.stringify({ version: 1, records: sampleRecords }));
  `;
}

export function isLightVariantAction(action?: string): boolean {
  return action === 'theme-light' || Boolean(action?.includes('light'));
}

function openDialogScript(ariaLabel: string, extraAfterOpen = ''): string {
  return `(async () => {
    document.querySelector('button[aria-label="${ariaLabel}"]')?.click();
    for (let i = 0; i < 20; i++) {
      if (document.querySelector('dialog[open], [role="dialog"]')) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    ${extraAfterOpen}
  })()`;
}

export function buildTargetActionSteps(action?: string): TargetEvalStep[] {
  if (!action) return [];
  const steps: TargetEvalStep[] = [];

  if (isLightVariantAction(action)) {
    steps.push({
      expression: `document.documentElement.setAttribute('data-theme', 'light')`,
      awaitPromise: false,
      delayAfterMs: 150,
    });
  }

  if (action.startsWith('type-long-word')) {
    steps.push({
      expression: `(() => {
        for (const char of 'eläinlääketieteellinen') {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: char }));
        }
      })()`,
      awaitPromise: false,
      delayAfterMs: 300,
    });
  } else if (action === 'view-hints-locked') {
    steps.push({
      expression: `(async () => {
        document.querySelector('[data-testid="show-hints-button"]')?.click();
      })()`,
      awaitPromise: true,
      delayAfterMs: 300,
    });
  } else if (action === 'view-matrix-level1') {
    steps.push({
      expression: `(async () => {
        document.querySelector('[data-testid="show-hints-button"]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        document.querySelector('[data-testid="activate-hints-button"]')?.click();
      })()`,
      awaitPromise: true,
      delayAfterMs: 350,
    });
  } else if (action === 'unlock-matrix') {
    steps.push({
      expression: `(async () => {
        document.querySelector('[data-testid="show-hints-button"]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        document.querySelector('[data-testid="activate-hints-button"]')?.click();
        await new Promise((r) => setTimeout(r, 200));
        document.querySelector('[data-testid="upgrade-tier-button"]')?.click();
      })()`,
      awaitPromise: true,
      delayAfterMs: 400,
    });
  } else if (action === 'view-clues-closed') {
    steps.push({
      expression: `(async () => {
        document.querySelector('[data-testid="show-hints-button"]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        document.querySelector('[data-testid="tier-tab-2"]')?.click();
      })()`,
      awaitPromise: true,
      delayAfterMs: 400,
    });
  } else if (action === 'view-clues-open' || action === 'view-clues-open-typed') {
    steps.push({
      expression: `(async () => {
        document.querySelector('[data-testid="show-hints-button"]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        document.querySelector('[data-testid="tier-tab-2"]')?.click();
        await new Promise((r) => setTimeout(r, 150));
        document.querySelector('[data-testid="unlock-pangrams-button"]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        document.querySelector('[data-testid="unlock-pairs-button"]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        document.querySelector('[data-testid="unlock-suffixes-button"]')?.click();
      })()`,
      awaitPromise: true,
      delayAfterMs: 400,
    });
    if (action === 'view-clues-open-typed') {
      steps.push({
        expression: `(() => {
          for (const char of 'huppu') {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: char, code: 'Key' + char.toUpperCase() }));
          }
        })()`,
        awaitPromise: false,
        delayAfterMs: 300,
      });
    }
  } else if (action.startsWith('view-archive')) {
    const seedPlayedArchiveDay = `
      const sampleState = JSON.stringify({
        foundWords: ['kana', 'aika'],
        score: 25,
        hintsUnlocked: [],
        startedAt: 1000,
        totalPausedMs: 0,
        scoreBeforeHints: null,
      });
      window.localStorage.setItem('sanakenno_state_1', sampleState);
      window.localStorage.setItem('sanakenno_state_2', sampleState);
    `;
    const stepToPastDay = action.includes('past')
      ? `document.querySelector('button[aria-label="Edellinen kenno"]')?.click();`
      : '';
    const waitArchiveEntries = `
      for (let i = 0; i < 20; i++) {
        if (document.querySelector('[data-testid^="archive-entry-"]')) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      ${stepToPastDay}
    `;
    steps.push({
      expression: `(async () => {
        ${seedPlayedArchiveDay}
        await (${openDialogScript('Arkisto', waitArchiveEntries)});
      })()`,
      awaitPromise: true,
      delayAfterMs: 400,
    });
  } else if (action.startsWith('view-settings')) {
    steps.push({
      expression: openDialogScript('Asetukset'),
      awaitPromise: true,
      delayAfterMs: 400,
    });
  } else if (action.startsWith('view-version-history')) {
    const openVersionHistory = `
      document.querySelector('[data-testid="open-version-history-button"]')?.click();
      for (let i = 0; i < 20; i++) {
        if (document.getElementById('version-history-modal-title')) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    `;
    steps.push({
      expression: openDialogScript('Asetukset', openVersionHistory),
      awaitPromise: true,
      delayAfterMs: 400,
    });
  } else if (action.startsWith('view-rules')) {
    const scrollBottom = action.includes('bottom')
      ? `await new Promise((r) => setTimeout(r, 100));
         const sc = document.querySelector('dialog[open] .overflow-y-auto, .overflow-y-auto');
         if (sc) sc.scrollTop = sc.scrollHeight;`
      : '';
    steps.push({
      expression: openDialogScript('Säännöt', scrollBottom),
      awaitPromise: true,
      delayAfterMs: 400,
    });
  } else if (action.startsWith('view-sync')) {
    const openSyncFromSettings = `
      const syncBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Hallitse synkronointia'));
      syncBtn?.click();
      for (let i = 0; i < 20; i++) {
        if (document.getElementById('sync-modal-title')) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    `;
    steps.push({
      expression: openDialogScript('Asetukset', openSyncFromSettings),
      awaitPromise: true,
      delayAfterMs: 400,
    });
  } else if (action.startsWith('view-stats')) {
    const clickAch = action.includes('achievements')
      ? `Array.from(document.querySelectorAll('button[role="tab"]')).find((b) => b.textContent?.includes('Saavutukset'))?.click();`
      : '';
    const scrollBottom = action.includes('bottom')
      ? `await new Promise((r) => setTimeout(r, 100));
         const sc = document.querySelector('.overflow-y-auto');
         if (sc) sc.scrollTop = sc.scrollHeight;`
      : '';
    steps.push({
      expression: `(async () => {
        ${buildSampleStatsScript()}
        await (${openDialogScript('Tilastot', `${clickAch}\n${scrollBottom}`)});
      })()`,
      awaitPromise: true,
      delayAfterMs: 400,
    });
  } else if (action.startsWith('view-hint-nudge')) {
    steps.push({
      expression: `window.sanakennoShowHintNudge?.()`,
      awaitPromise: false,
      delayAfterMs: 350,
    });
  } else if (action.startsWith('view-announcement')) {
    const cmds: Record<string, string> = {
      achievement: `window.sanakennoAnnounce?.('achievement', 'total_words', 'gold')`,
      milestone: `window.sanakennoAnnounce?.('milestone', 50)`,
      letter: `window.sanakennoAnnounce?.('letter', 'K', 7)`,
    };
    const key = Object.keys(cmds).find((k) => action.includes(k)) ?? 'letter';
    steps.push({ expression: cmds[key] ?? cmds.letter!, awaitPromise: false, delayAfterMs: 350 });
  } else if (action.startsWith('view-celebration')) {
    const type = action.includes('taysikenno') ? 'taysikenno' : 'nohint-allistyttava';
    const paletteArg = action.includes('meri') ? `, 'meri'` : '';
    steps.push({
      expression: `(async () => {
        window.sanakennoCelebrate?.('${type}'${paletteArg});
        for (let i = 0; i < 20; i++) {
          if (document.getElementById('celebration-dialog-title')) break;
          await new Promise((r) => setTimeout(r, 100));
        }
      })()`,
      awaitPromise: true,
      delayAfterMs: 350,
    });
  } else if (action.startsWith('view-puzzle-words')) {
    const seedFoundState = `
      const sampleFound = JSON.stringify({
        foundWords: ['aasi', 'aika', 'aksiaalinen', 'asiaaine', 'islanninkielinen', 'kana', 'kansalainen', 'sana'],
        score: 84, hintsUnlocked: [], startedAt: 1000, totalPausedMs: 0, scoreBeforeHints: null,
      });
      window.localStorage.setItem('sanakenno_state_1', sampleFound);
      window.localStorage.setItem('sanakenno_state_2', sampleFound);
      const origFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.includes('/api/player/')) {
          return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        const m = url.match(/\\/api\\/puzzle\\/(\\d+)\\/words/);
        if (m) {
          const res = await origFetch(input, init);
          if (res.ok) return res;
          const slot = Number(m[1]);
          return new Response(JSON.stringify({
            puzzle_number: slot,
            display_number: 2,
            center: 'a',
            letters: ['e', 'i', 'k', 'l', 'n', 's'],
            words: [
              'aasi', 'aasialainen', 'aika', 'aikalainen', 'aksiaalinen', 'anniskella',
              'asia-aine', 'ikinaisellinen', 'islanninkielinen', 'kaikki', 'kaksikielinen',
              'kala', 'kana', 'kannakselainen', 'kansalainen', 'laina-aika', 'lasi', 'sana',
            ],
            max_score: 164,
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return origFetch(input, init);
      };
    `;
    const revealPastWords = `
      for (let i = 0; i < 20; i++) {
        if (document.querySelector('[data-testid^="archive-entry-"]')) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      document.querySelector('button[aria-label="Edellinen kenno"]')?.click();
      await new Promise((r) => setTimeout(r, 100));
      const revealBtn = Array.from(document.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Näytä vastaukset') || b.textContent?.includes('Katso vastaukset'),
      );
      revealBtn?.click();
      await new Promise((r) => setTimeout(r, 100));
      const confirmBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Paljasta vastaukset'),
      );
      confirmBtn?.click();
      for (let i = 0; i < 30; i++) {
        if (document.querySelector('#puzzle-words-tabpanel li')) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    `;
    steps.push({
      expression: `(async () => {
        ${seedFoundState}
        await (${openDialogScript('Arkisto', revealPastWords)});
      })()`,
      awaitPromise: true,
      delayAfterMs: 400,
    });
  }

  return steps;
}
