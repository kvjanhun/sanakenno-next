import { useCallback, useEffect, useMemo, useState } from 'react';
import { ModalShell } from '../modals/ModalShell.js';
import { SyncModalSubViews, type SyncSubViewMode } from './SyncModalSubViews.js';
import { useAuthStore } from './useAuthStore.js';

export interface SyncModalProps {
  show: boolean;
  onClose: () => void;
  onBack?: () => void;
}

type ViewMode = 'options' | SyncSubViewMode;

export function SyncModal({ show, onClose, onBack }: SyncModalProps): React.JSX.Element {
  const isLoggedIn = useAuthStore((s) => s.isLoggedIn);
  const playerKey = useAuthStore((s) => s.playerKey);
  const isLoading = useAuthStore((s) => s.isLoading);
  const error = useAuthStore((s) => s.error);
  const sessionCount = useAuthStore((s) => s.sessionCount);
  const [mode, setMode] = useState<ViewMode>('options');
  const [codeInput, setCodeInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [copiedTarget, setCopiedTarget] = useState<'code' | 'link' | null>(null);
  const [ticketData, setTicketData] = useState<{ ticket: string; code: string } | null>(null);
  const [isTicketLoading, setIsTicketLoading] = useState(false);

  const connectUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const codeOrTicket = ticketData?.ticket || playerKey;
    if (!codeOrTicket) return '';
    return `${window.location.origin}/?connect=${encodeURIComponent(codeOrTicket)}`;
  }, [ticketData, playerKey]);

  const fetchTransferTicket = useCallback(() => {
    setIsTicketLoading(true);
    void useAuthStore
      .getState()
      .requestTransferTicket()
      .then((res) => {
        setTicketData({ ticket: res.ticket, code: res.code });
      })
      .catch(() => {
        setTicketData(null);
      })
      .finally(() => {
        setIsTicketLoading(false);
      });
  }, []);

  useEffect(() => {
    if (show) {
      useAuthStore.getState().clearError();
      if (useAuthStore.getState().isLoggedIn) {
        void useAuthStore.getState().flushPendingSync();
        void useAuthStore.getState().refreshSessionCount();
        fetchTransferTicket();
      }
    } else {
      setMode('options');
      setCodeInput('');
      setEmailInput('');
      setCopiedTarget(null);
      setTicketData(null);
      setIsTicketLoading(false);
      useAuthStore.getState().clearError();
    }
  }, [show, fetchTransferTicket]);

  const openSubView = useCallback((nextMode: SyncSubViewMode) => {
    useAuthStore.getState().clearError();
    setMode(nextMode);
  }, []);

  const returnToOptions = useCallback(() => {
    useAuthStore.getState().clearError();
    setMode('options');
  }, []);

  const copyText = useCallback(async (text: string, target: 'code' | 'link') => {
    if (!text || typeof navigator === 'undefined') return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      setTimeout(() => setCopiedTarget(null), 2000);
    } catch {
      useAuthStore.setState({ error: 'Kopiointi leikepöydälle epäonnistui' });
    }
  }, []);

  const handleUseCode = useCallback(async () => {
    const token = codeInput.trim();
    if (!token) return;
    await useAuthStore.getState().useTransfer(token);
    if (!useAuthStore.getState().error) {
      onClose();
    }
  }, [codeInput, onClose]);

  const handleUnlink = useCallback(
    async (clearLocalProgress: boolean) => {
      await useAuthStore.getState().logout({ clearLocalProgress });
      onClose();
    },
    [onClose],
  );

  const handleSendEmail = useCallback(async () => {
    const email = emailInput.trim();
    if (!email || !email.includes('@')) {
      useAuthStore.setState({ error: 'Tarkista sähköpostiosoite' });
      return;
    }
    await useAuthStore.getState().sendTransferEmail(email);
    if (!useAuthStore.getState().error) {
      setMode('sent');
    }
  }, [emailInput]);

  const isOptionsMode = mode === 'options';

  return (
    <ModalShell
      show={show}
      title="Tallennus ja synkronointi"
      titleId="sync-modal-title"
      onClose={onClose}
      onBack={isOptionsMode ? onBack : returnToOptions}
      backLabel={isOptionsMode ? 'Takaisin asetuksiin' : 'Takaisin synkronointiin'}
      onEscape={isOptionsMode ? (onBack ?? onClose) : returnToOptions}
    >
      {isOptionsMode ? (
        <div className="space-y-4 text-sm" style={{ color: 'var(--color-text-primary)' }}>
          <p className="m-0" style={{ color: 'var(--color-text-secondary)' }}>
            Pelitilanteesi tallentuu pilveen. Voit yhdistää toisen laitteen jakamalla koodin tai
            linkin.
          </p>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg text-sm font-medium"
              style={{
                backgroundColor: 'var(--color-bg-secondary)',
                color: 'var(--color-error)',
              }}
            >
              {error}
            </div>
          )}

          <div
            className="p-3 rounded-xl space-y-2.5"
            style={{ backgroundColor: 'var(--color-bg-secondary)' }}
          >
            <span
              className="text-xs font-semibold uppercase tracking-wider block"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              Tämän laitteen yhdistämiskoodi
            </span>
            {!isLoggedIn && !ticketData && !isTicketLoading ? (
              <>
                <p className="text-xs m-0" style={{ color: 'var(--color-text-secondary)' }}>
                  Luo yhdistämiskoodi tai -linkki, jos haluat siirtää tämän laitteen pelitiedot
                  toiselle laitteelle.
                </p>
                <div className="flex flex-wrap gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={fetchTransferTicket}
                    className="flex-1 min-h-9 px-3 py-2 rounded-lg border-none text-xs font-semibold whitespace-nowrap cursor-pointer transition-opacity hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--color-accent)',
                      color: 'var(--color-on-accent)',
                    }}
                  >
                    Luo yhdistämiskoodi
                  </button>
                  <button
                    type="button"
                    onClick={() => openSubView('email')}
                    className="flex-1 min-h-9 px-3 py-2 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer transition-opacity hover:opacity-85"
                    style={{
                      backgroundColor: 'var(--color-bg-primary)',
                      borderColor: 'var(--color-border)',
                      color: 'var(--color-text-primary)',
                    }}
                  >
                    Lähetä sähköpostitse
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="flex gap-2 items-center">
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="Tämän laitteen yhdistämiskoodi"
                    className="flex-1 min-w-0 h-10 px-3 rounded-lg text-sm font-mono font-bold tracking-widest border overflow-x-auto whitespace-nowrap flex items-center justify-center select-all cursor-text focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                    style={{
                      backgroundColor: 'var(--color-bg-primary)',
                      borderColor: 'var(--color-border)',
                      color: 'var(--color-accent)',
                      scrollbarWidth: 'thin',
                      scrollbarColor: 'var(--color-border) transparent',
                      WebkitOverflowScrolling: 'touch',
                    }}
                  >
                    {isTicketLoading ? (
                      <span className="text-xs font-normal opacity-60">Luodaan koodia...</span>
                    ) : (
                      ticketData?.code || playerKey || '—'
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(ticketData?.code || playerKey || '', 'code')}
                    disabled={isTicketLoading || (!ticketData && !playerKey)}
                    aria-label={copiedTarget === 'code' ? 'Kopioitu!' : 'Kopioi koodi'}
                    className="h-10 px-3 rounded-lg border-none text-xs font-semibold cursor-pointer shrink-0 transition-opacity hover:opacity-90 disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--color-accent)',
                      color: 'var(--color-on-accent)',
                    }}
                  >
                    <span className="inline-grid [grid-template-areas:'stack'] items-center justify-center">
                      <span
                        aria-hidden="true"
                        className="invisible [grid-area:stack] select-none pointer-events-none"
                      >
                        Kopioitu!
                      </span>
                      <span className="[grid-area:stack]">
                        {copiedTarget === 'code' ? 'Kopioitu!' : 'Kopioi'}
                      </span>
                    </span>
                  </button>
                </div>
                <p className="text-[11px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
                  Kertakäyttöinen koodi ja linkki ovat voimassa 15 minuuttia.
                </p>
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {connectUrl && (
                    <button
                      type="button"
                      onClick={() => copyText(connectUrl, 'link')}
                      disabled={isTicketLoading}
                      className="flex-1 min-h-9 px-3 py-2 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer transition-opacity hover:opacity-85 disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--color-bg-primary)',
                        borderColor: 'var(--color-border)',
                        color: 'var(--color-text-primary)',
                      }}
                    >
                      <span className="inline-grid [grid-template-areas:'stack'] items-center justify-center">
                        <span
                          aria-hidden="true"
                          className="invisible [grid-area:stack] select-none pointer-events-none"
                        >
                          Linkki kopioitu!
                        </span>
                        <span className="[grid-area:stack]">
                          {copiedTarget === 'link' ? 'Linkki kopioitu!' : 'Kopioi linkki'}
                        </span>
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openSubView('email')}
                    className="flex-1 min-h-9 px-3 py-2 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer transition-opacity hover:opacity-85"
                    style={{
                      backgroundColor: 'var(--color-bg-primary)',
                      borderColor: 'var(--color-border)',
                      color: 'var(--color-text-primary)',
                    }}
                  >
                    Lähetä sähköpostitse
                  </button>
                </div>
              </>
            )}
          </div>

          <div
            className="p-3 rounded-xl space-y-2"
            style={{ backgroundColor: 'var(--color-bg-secondary)' }}
          >
            <span
              className="text-xs font-semibold uppercase tracking-wider block"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              Yhdistä toinen laite
            </span>
            <label
              htmlFor="sync-pairing-code-input"
              className="text-xs block"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              Syötä toisen laitteen 6-numeroinen koodi tai liitä yhdistämistunniste tähän:
            </label>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleUseCode();
              }}
              className="flex gap-2"
            >
              <input
                id="sync-pairing-code-input"
                name="pairingCode"
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                placeholder="Esim. 123-456"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                className="flex-1 min-w-0 min-h-9 px-3 py-1.5 rounded-lg text-base sm:text-xs font-mono border focus:border-[var(--color-accent)]"
                style={{
                  backgroundColor: 'var(--color-bg-primary)',
                  borderColor: 'var(--color-border)',
                  color: 'var(--color-text-primary)',
                }}
              />
              <button
                type="submit"
                disabled={isLoading || !codeInput.trim()}
                className="min-h-9 px-3 py-1.5 rounded-lg border-none text-xs font-semibold cursor-pointer shrink-0 transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
              >
                {isLoading ? 'Yhdistetään...' : 'Yhdistä'}
              </button>
            </form>
          </div>

          <div className="pt-1 flex flex-wrap justify-between items-center gap-x-3 gap-y-1 text-xs">
            {sessionCount > 1 && (
              <button
                type="button"
                onClick={() => openSubView('confirmUnlink')}
                className="min-h-9 px-1 -ml-1 rounded-lg bg-transparent border-none underline cursor-pointer inline-flex items-center"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                Lopeta synkronointi
              </button>
            )}
            <button
              type="button"
              onClick={() => openSubView('confirmReset')}
              className="min-h-9 px-1 -mr-1 rounded-lg bg-transparent border-none cursor-pointer font-medium inline-flex items-center ml-auto"
              style={{ color: 'var(--color-error)' }}
            >
              Nollaa tämän laitteen pelitiedot
            </button>
          </div>
        </div>
      ) : (
        <SyncModalSubViews
          mode={mode}
          emailInput={emailInput}
          onEmailInputChange={setEmailInput}
          error={error}
          isLoading={isLoading}
          onReturnToOptions={returnToOptions}
          onSendEmail={handleSendEmail}
          onUnlink={handleUnlink}
        />
      )}
    </ModalShell>
  );
}
