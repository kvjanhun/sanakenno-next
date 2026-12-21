import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdminHardestWordsResponse } from '@sanakenno/shared';
import { adminBlockWord, adminGetHardestWords } from './api/admin-client.js';
import {
  ADMIN_CARD_STYLE,
  ADMIN_TABLE_HEAD_ROW_CLASS,
  ADMIN_TABLE_HEAD_ROW_STYLE,
  ADMIN_TABLE_ROW_CLASS,
  ADMIN_TABLE_WRAPPER_CLASS,
  AdminAlert,
  SegmentedControl,
  adminButtonClass,
  adminButtonStyle,
  useIsDesktop,
} from './AdminPrimitives.js';

interface HardestWordsProps {
  csrfToken: string | null;
}

export function HardestWords({ csrfToken }: HardestWordsProps): React.JSX.Element {
  const isDesktop = useIsDesktop();
  const queryClient = useQueryClient();
  const [minPuzzles, setMinPuzzles] = useState(2);
  const [maxFindRate, setMaxFindRate] = useState(0.15);
  const [blockingWord, setBlockingWord] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const {
    data,
    isFetching: loading,
    error: queryError,
    refetch,
  } = useQuery({
    queryKey: ['admin', 'hardest-words', csrfToken, minPuzzles, maxFindRate],
    enabled: Boolean(csrfToken),
    queryFn: async () => {
      return (await adminGetHardestWords(csrfToken!, {
        min_puzzles: minPuzzles,
        max_find_rate: maxFindRate,
        limit: 50,
      })) as AdminHardestWordsResponse;
    },
  });

  const blockMutation = useMutation({
    mutationFn: async (word: string) => {
      setBlockingWord(word);
      setStatusMessage(null);
      setMutationError(null);
      const res = await adminBlockWord(csrfToken!, word);
      return { word, res };
    },
    onSuccess: async ({ word, res }) => {
      const count =
        res && typeof res === 'object' && 'affected_puzzles' in res
          ? Number((res as { affected_puzzles?: number }).affected_puzzles ?? 0)
          : null;
      setStatusMessage(
        count !== null
          ? `Sana "${word}" estetty (${count} tulevaa peliä päivitetty; jäädytetyt pelit säilyvät ennallaan).`
          : `Sana "${word}" estetty tulevista peleistä.`,
      );
      await queryClient.invalidateQueries({ queryKey: ['admin', 'hardest-words'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'blocked'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'word-finds'] });
    },
    onError: (err: unknown) => {
      setMutationError(err instanceof Error ? err.message : 'Sanan esto epäonnistui');
    },
    onSettled: () => {
      setBlockingWord(null);
    },
  });

  const error =
    mutationError ??
    (queryError instanceof Error
      ? queryError.message
      : queryError
        ? 'Vaikeimpien sanojen haku epäonnistui'
        : null);

  const words = data?.words ?? [];

  return (
    <div className="space-y-4 text-sm" style={{ color: 'var(--color-text-primary)' }}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-base tracking-tight">Vaikeimmat sanat</h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
            Matalimman löytöasteen sanat eri pulmista (analysoitu {data?.puzzles_analyzed ?? 0}{' '}
            peliä)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            ariaLabel="Vähintään pelejä"
            value={minPuzzles}
            onChange={setMinPuzzles}
            options={[
              { value: 1, label: '≥1 peli' },
              { value: 2, label: '≥2 peliä' },
              { value: 3, label: '≥3 peliä' },
            ]}
          />
          <SegmentedControl
            ariaLabel="Suurin löytöaste"
            value={maxFindRate}
            onChange={setMaxFindRate}
            options={[
              { value: 0.05, label: '≤5 %' },
              { value: 0.1, label: '≤10 %' },
              { value: 0.15, label: '≤15 %' },
            ]}
          />
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={loading}
            className={adminButtonClass('sm')}
            style={adminButtonStyle('secondary', 'secondary')}
          >
            {loading ? 'Päivitetään...' : 'Päivitä'}
          </button>
        </div>
      </div>

      {statusMessage && <AdminAlert variant="success">{statusMessage}</AdminAlert>}
      {error && <AdminAlert variant="error">{error}</AdminAlert>}

      {words.length === 0 ? (
        <div
          className="p-4 rounded-xl border text-center text-xs"
          style={{ ...ADMIN_CARD_STYLE, color: 'var(--color-text-secondary)' }}
        >
          {loading ? 'Ladataan sanoja...' : 'Ei valittuihin suodattimiin sopivia sanoja.'}
        </div>
      ) : !isDesktop ? (
        <div className="space-y-2 tabular-nums">
          {words.map((item) => {
            const pct = Math.round(item.find_rate * 1000) / 10;
            return (
              <div
                key={item.word}
                className="p-3 rounded-xl border flex items-center justify-between gap-3"
                style={ADMIN_CARD_STYLE}
              >
                <div className="min-w-0">
                  <div className="font-semibold text-sm truncate">{item.word}</div>
                  <div
                    className="text-xs mt-0.5 flex flex-wrap items-center gap-2"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    <span>{item.puzzles_appeared} peliä</span>
                    <span>·</span>
                    <span>
                      {item.total_finds} / {item.estimated_players}
                    </span>
                    <span>·</span>
                    <span
                      className="font-bold"
                      style={{
                        color:
                          item.find_rate === 0 ? 'var(--color-error)' : 'var(--color-text-primary)',
                      }}
                    >
                      {pct} %
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => blockMutation.mutate(item.word)}
                  disabled={blockingWord === item.word}
                  className={`${adminButtonClass('sm')} shrink-0`}
                  style={adminButtonStyle('danger')}
                >
                  Estä sana
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className={ADMIN_TABLE_WRAPPER_CLASS} style={ADMIN_CARD_STYLE}>
          <table className="w-full text-left text-xs border-collapse tabular-nums">
            <thead>
              <tr className={ADMIN_TABLE_HEAD_ROW_CLASS} style={ADMIN_TABLE_HEAD_ROW_STYLE}>
                <th className="p-3">Sana</th>
                <th className="p-3 text-right">Pelejä</th>
                <th className="p-3 text-right">Löydöt / arvio</th>
                <th className="p-3 text-right">Löytöaste</th>
                <th className="p-3 text-right">Toiminto</th>
              </tr>
            </thead>
            <tbody>
              {words.map((item) => {
                const pct = Math.round(item.find_rate * 1000) / 10;
                return (
                  <tr
                    key={item.word}
                    className={ADMIN_TABLE_ROW_CLASS}
                    style={{ borderColor: 'var(--color-border)' }}
                  >
                    <td className="p-3 font-semibold">{item.word}</td>
                    <td className="p-3 text-right" style={{ color: 'var(--color-text-secondary)' }}>
                      {item.puzzles_appeared}
                    </td>
                    <td className="p-3 text-right" style={{ color: 'var(--color-text-secondary)' }}>
                      {item.total_finds} / {item.estimated_players}
                    </td>
                    <td
                      className="p-3 text-right font-bold"
                      style={{
                        color:
                          item.find_rate === 0 ? 'var(--color-error)' : 'var(--color-text-primary)',
                      }}
                    >
                      {pct} %
                    </td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => blockMutation.mutate(item.word)}
                        disabled={blockingWord === item.word}
                        className={adminButtonClass('sm')}
                        style={adminButtonStyle('danger')}
                      >
                        Estä sana
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
