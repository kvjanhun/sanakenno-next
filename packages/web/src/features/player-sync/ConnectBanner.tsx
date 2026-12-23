import { useCallback, useEffect, useState } from 'react';
import { ModalShell } from '../modals/ModalShell.js';
import { useAuthStore } from './useAuthStore.js';

export interface ConnectBannerProps {
  token: string | null;
  onClose: () => void;
}

export function ConnectBanner({ token, onClose }: ConnectBannerProps): React.JSX.Element | null {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setLoading(false);
  }, [token]);

  const handleClose = useCallback(() => {
    if (!loading) {
      onClose();
    }
  }, [loading, onClose]);

  const handleConnect = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    useAuthStore.getState().clearError();
    try {
      await useAuthStore.getState().useTransfer(token);
      const storeError = useAuthStore.getState().error;
      if (storeError) {
        setError(storeError);
        setLoading(false);
        return;
      }
      setLoading(false);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Yhdistäminen epäonnistui');
      setLoading(false);
    }
  }, [token, onClose]);

  if (!token) return null;

  return (
    <ModalShell
      show={Boolean(token)}
      title="Yhdistä laite tiliisi"
      titleId="connect-banner-title"
      onClose={handleClose}
    >
      <div className="space-y-4 text-sm" style={{ color: 'var(--color-text-primary)' }}>
        <p className="m-0" style={{ color: 'var(--color-text-secondary)' }}>
          Haluatko yhdistää tämän laitteen toiseen Sanakenno-tiliin? Kaikki löydetyt sanat ja
          tilastot yhdistetään.
        </p>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-lg text-xs font-medium"
            style={{
              backgroundColor: 'var(--color-bg-secondary)',
              color: 'var(--color-error)',
            }}
          >
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={handleClose}
            disabled={loading}
            className="px-4 py-2 rounded-lg border text-xs cursor-pointer font-medium disabled:opacity-50"
            style={{
              backgroundColor: 'var(--color-bg-secondary)',
              borderColor: 'var(--color-border)',
              color: 'var(--color-text-primary)',
            }}
          >
            Peruuta
          </button>
          <button
            type="button"
            onClick={handleConnect}
            disabled={loading}
            className="px-4 py-2 rounded-lg border-none text-xs font-semibold cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            {loading ? 'Yhdistetään...' : 'Yhdistä laite'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
