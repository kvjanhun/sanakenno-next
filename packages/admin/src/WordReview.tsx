import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminWordReviewListResponse,
  AdminWordReviewNextResponse,
  WordDecision,
} from '@sanakenno/shared';
import {
  adminDeleteWordDecision,
  adminGetNextWordReview,
  adminGetWordDecisions,
  adminSubmitWordDecision,
} from './api/admin-client.js';
import {
  ADMIN_CARD_CLASS,
  ADMIN_CARD_STYLE,
  ADMIN_SUBCARD_CLASS,
  ADMIN_SUBCARD_STYLE,
  AdminAlert,
  SegmentedControl,
  adminButtonClass,
  adminButtonStyle,
} from './AdminPrimitives.js';

interface WordReviewProps {
  csrfToken: string | null;
}

export function WordReview({ csrfToken }: WordReviewProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const [sort, setSort] = useState<'count' | 'days'>('count');
  const [skipList, setSkipList] = useState<string[]>([]);
  const [listFilter, setListFilter] = useState<WordDecision>('accepted');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const nextQuery = useQuery({
    queryKey: ['admin', 'word-review-next', csrfToken, sort, skipList],
    enabled: Boolean(csrfToken),
    queryFn: async () => {
      return (await adminGetNextWordReview(csrfToken!, {
        sort,
        skip: skipList,
      })) as AdminWordReviewNextResponse;
    },
  });

  const decisionsQuery = useQuery({
    queryKey: ['admin', 'word-review-decisions', csrfToken, listFilter],
    enabled: Boolean(csrfToken),
    queryFn: async () => {
      return (await adminGetWordDecisions(csrfToken!, listFilter)) as AdminWordReviewListResponse;
    },
  });

  const invalidateReviewQueries = async () => {
    await queryClient.invalidateQueries({ queryKey: ['admin', 'word-review-next'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'word-review-decisions'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'puzzle-variations'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'preview'] });
  };

  const decisionMutation = useMutation({
    mutationFn: async ({ word, decision }: { word: string; decision: WordDecision }) => {
      setStatusMessage(null);
      setMutationError(null);
      return adminSubmitWordDecision(csrfToken!, word, decision);
    },
    onSuccess: async (res) => {
      const label =
        res.decision === 'accepted'
          ? `Sana "${res.word}" hyväksytty sanastoon (${res.affected_puzzles} tulevaa peliä päivitetty).`
          : `Sana "${res.word}" hylätty.`;
      setStatusMessage(label);
      await invalidateReviewQueries();
    },
    onError: (err: unknown) => {
      setMutationError(err instanceof Error ? err.message : 'Päätöksen tallennus epäonnistui');
    },
  });

  const undoMutation = useMutation({
    mutationFn: async (word: string) => {
      setStatusMessage(null);
      setMutationError(null);
      return adminDeleteWordDecision(csrfToken!, word);
    },
    onSuccess: async (res) => {
      setStatusMessage(`Päätös sanalle "${res.word}" kumottu.`);
      await invalidateReviewQueries();
    },
    onError: (err: unknown) => {
      setMutationError(err instanceof Error ? err.message : 'Päätöksen kumoaminen epäonnistui');
    },
  });

  const busy = decisionMutation.isPending || undoMutation.isPending || nextQuery.isFetching;
  const candidate = nextQuery.data?.candidate ?? null;
  const remainingCount = nextQuery.data?.remaining_count ?? 0;
  const decisions = decisionsQuery.data?.decisions ?? [];

  const error =
    mutationError ??
    (nextQuery.error instanceof Error
      ? nextQuery.error.message
      : nextQuery.error
        ? 'Sanatarkistuksen haku epäonnistui'
        : decisionsQuery.error instanceof Error
          ? decisionsQuery.error.message
          : decisionsQuery.error
            ? 'Päätösten haku epäonnistui'
            : null);

  const handleSkip = () => {
    if (!candidate) return;
    setSkipList((prev) => (prev.includes(candidate.word) ? prev : [...prev, candidate.word]));
  };

  return (
    <div className="space-y-6 text-sm" style={{ color: 'var(--color-text-primary)' }}>
      <div className={`${ADMIN_CARD_CLASS} space-y-4`} style={ADMIN_CARD_STYLE}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-base tracking-tight">Sanatarkistus</h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              Käy läpi pelaajien yleisimmät hylätyt arvaukset sana kerrallaan · Jäljellä{' '}
              <strong className="tabular-nums">{remainingCount}</strong> sanaa
            </p>
          </div>
          <SegmentedControl
            ariaLabel="Tarkistusjonon järjestys"
            value={sort}
            onChange={(nextSort) => {
              setSort(nextSort);
              setSkipList([]);
            }}
            options={[
              { value: 'count', label: 'Eniten arvauksia' },
              { value: 'days', label: 'Eniten päiviä' },
            ]}
          />
        </div>

        {statusMessage && <AdminAlert variant="success">{statusMessage}</AdminAlert>}
        {error && <AdminAlert variant="error">{error}</AdminAlert>}

        {!candidate ? (
          <div
            className={`${ADMIN_SUBCARD_CLASS} text-center text-xs py-8`}
            style={{ ...ADMIN_SUBCARD_STYLE, color: 'var(--color-text-secondary)' }}
          >
            {nextQuery.isFetching
              ? 'Haetaan seuraavaa sanaa...'
              : 'Ei enää tarkistettavia sanoja jonossa.'}
          </div>
        ) : (
          <div className={`${ADMIN_SUBCARD_CLASS} space-y-4`} style={ADMIN_SUBCARD_STYLE}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-2xl font-bold tracking-tight">{candidate.word}</span>
                {candidate.is_likely_inflection && (
                  <span
                    className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'color-mix(in srgb, var(--color-accent) 14%, transparent)',
                      color: 'var(--color-accent)',
                    }}
                  >
                    Mahdollinen taivutusmuoto
                  </span>
                )}
              </div>
              <span
                className="text-xs tabular-nums"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {candidate.first_seen} – {candidate.last_seen}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs tabular-nums">
              <div
                className="p-2.5 rounded-lg border"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  borderColor: 'var(--color-border)',
                }}
              >
                <div style={{ color: 'var(--color-text-secondary)' }}>Arvauksia</div>
                <div className="font-bold text-sm">{candidate.total_count} kertaa</div>
              </div>
              <div
                className="p-2.5 rounded-lg border"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  borderColor: 'var(--color-border)',
                }}
              >
                <div style={{ color: 'var(--color-text-secondary)' }}>Eri päivinä</div>
                <div className="font-bold text-sm">{candidate.days_count} eri päivänä</div>
              </div>
              <div
                className="p-2.5 rounded-lg border"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  borderColor: 'var(--color-border)',
                }}
              >
                <div style={{ color: 'var(--color-text-secondary)' }}>Vaikutus</div>
                <div className="font-bold text-sm">
                  {candidate.affected_puzzles} tulevaan peliin
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  decisionMutation.mutate({ word: candidate.word, decision: 'accepted' })
                }
                className={adminButtonClass('md')}
                style={adminButtonStyle('primary')}
              >
                Hyväksy sanastoon
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  decisionMutation.mutate({ word: candidate.word, decision: 'rejected' })
                }
                className={adminButtonClass('md')}
                style={adminButtonStyle('danger')}
              >
                Hylkää
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSkip}
                className={adminButtonClass('md')}
                style={adminButtonStyle('secondary', 'secondary')}
              >
                Ohita
              </button>
            </div>
          </div>
        )}
      </div>

      <div className={`${ADMIN_CARD_CLASS} space-y-4`} style={ADMIN_CARD_STYLE}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-bold text-sm">Tallennetut päätökset</h4>
          <SegmentedControl
            ariaLabel="Päätösten suodatin"
            value={listFilter}
            onChange={setListFilter}
            options={[
              { value: 'accepted', label: 'Hyväksytyt lisäsanat' },
              { value: 'rejected', label: 'Hylätyt ehdotukset' },
            ]}
          />
        </div>

        {decisions.length === 0 ? (
          <div
            className="text-xs py-4 text-center"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {decisionsQuery.isFetching ? 'Ladataan...' : 'Ei tallennettuja päätöksiä.'}
          </div>
        ) : (
          <div className="space-y-2 tabular-nums">
            {decisions.map((item) => (
              <div
                key={item.word}
                className="p-2.5 rounded-lg border flex items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  borderColor: 'var(--color-border)',
                }}
              >
                <div className="min-w-0">
                  <span className="font-semibold text-sm">{item.word}</span>
                  <span
                    className="ml-2 text-[11px]"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {item.decided_at.slice(0, 10)}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={undoMutation.isPending}
                  onClick={() => undoMutation.mutate(item.word)}
                  className={`${adminButtonClass('sm')} shrink-0`}
                  style={adminButtonStyle('secondary', 'primary')}
                >
                  Kumoa
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
