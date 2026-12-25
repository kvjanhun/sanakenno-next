import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GameplayModals } from '../../packages/web/src/features/gameplay/GameplayModals.js';
import { useUiStore } from '../../packages/web/src/features/gameplay/useUiStore.js';
import { ConnectBanner } from '../../packages/web/src/features/player-sync/ConnectBanner.js';
import { SettingsModal } from '../../packages/web/src/features/modals/SettingsModal.js';
import { StatsModal } from '../../packages/web/src/features/modals/StatsModal.js';
import { SyncModal } from '../../packages/web/src/features/player-sync/SyncModal.js';
import { useAuthStore } from '../../packages/web/src/features/player-sync/useAuthStore.js';

describe('Player Sync UI Components', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUiStore.getState().resetUi();
    useAuthStore.setState({
      isLoggedIn: true,
      playerId: 42,
      playerKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      isLinked: false,
      isLoading: false,
      error: null,
      requestTransferTicket: vi.fn().mockResolvedValue({
        ticket: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        code: '123-456',
        expires_at: new Date(Date.now() + 900_000).toISOString(),
      }),
    });
  });

  describe('ConnectBanner', () => {
    it('returns null when token is null', () => {
      const { container } = render(<ConnectBanner token={null} onClose={vi.fn()} />);
      expect(container.firstChild).toBeNull();
    });

    it('renders connect dialog and triggers useTransfer on confirm', async () => {
      const mockUseTransfer = vi.fn().mockResolvedValue(undefined);
      useAuthStore.setState({
        useTransfer: mockUseTransfer,
      } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);
      const onClose = vi.fn();

      render(<ConnectBanner token="sample-token-123" onClose={onClose} />);

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText('Yhdistä laite tiliisi')).toBeInTheDocument();

      const connectBtn = screen.getByRole('button', { name: 'Yhdistä laite' });
      fireEvent.click(connectBtn);

      await waitFor(() => {
        expect(mockUseTransfer).toHaveBeenCalledWith('sample-token-123');
        expect(onClose).toHaveBeenCalled();
      });
    });

    it('stays open and renders inline error when useTransfer sets store error without throwing, and closes on Escape via ModalShell', async () => {
      const mockUseTransfer = vi.fn().mockImplementation(async () => {
        useAuthStore.setState({ error: 'Virheellinen koodi' });
      });
      useAuthStore.setState({
        useTransfer: mockUseTransfer,
      } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);
      const onClose = vi.fn();

      render(<ConnectBanner token="bad-token" onClose={onClose} />);

      const dialog = screen.getByRole('dialog');
      expect(dialog.tagName).toBe('DIALOG');

      const connectBtn = screen.getByRole('button', { name: 'Yhdistä laite' });
      fireEvent.click(connectBtn);

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Virheellinen koodi');
      });
      expect(onClose).not.toHaveBeenCalled();

      // Escape closes via ModalShell
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('SyncModal', () => {
    it('does not render when show is false', () => {
      render(<SyncModal show={false} onClose={vi.fn()} />);
      expect(screen.queryByText('Tämän laitteen yhdistämiskoodi')).not.toBeInTheDocument();
    });

    it('does not auto-request a pairing ticket on open for a fresh guest until "Luo yhdistämiskoodi" is clicked', async () => {
      const mockRequestTicket = vi.fn().mockResolvedValue({
        ticket: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
        code: '654-321',
        expires_at: new Date(Date.now() + 900_000).toISOString(),
      });
      const mockEnsureInit = vi.fn();
      const mockRefresh = vi.fn().mockResolvedValue(undefined);
      useAuthStore.setState({
        isLoggedIn: false,
        playerId: null,
        playerKey: null,
        requestTransferTicket: mockRequestTicket,
        ensurePlayerInitialized: mockEnsureInit,
        refreshSessionCount: mockRefresh,
      } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);

      render(<SyncModal show={true} onClose={vi.fn()} />);

      expect(mockRequestTicket).not.toHaveBeenCalled();
      expect(mockEnsureInit).not.toHaveBeenCalled();
      expect(mockRefresh).not.toHaveBeenCalled();

      const createCodeBtn = screen.getByRole('button', { name: 'Luo yhdistämiskoodi' });
      expect(createCodeBtn).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Esim. 123-456')).toBeInTheDocument();

      fireEvent.click(createCodeBtn);
      await waitFor(() => {
        expect(mockRequestTicket).toHaveBeenCalledTimes(1);
        expect(screen.getByText('654-321')).toBeInTheDocument();
      });
    });

    it('renders modal options and displays player key code', async () => {
      render(<SyncModal show={true} onClose={vi.fn()} />);

      expect(screen.getByText('Tämän laitteen yhdistämiskoodi')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByText('123-456')).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: 'Kopioi koodi' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Kopioi linkki' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Lähetä sähköpostitse' })).toBeInTheDocument();
    });

    it('submits pairing code when entered in code input', async () => {
      const mockUseTransfer = vi.fn().mockResolvedValue(undefined);
      useAuthStore.setState({
        useTransfer: mockUseTransfer,
      } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);
      const onClose = vi.fn();

      render(<SyncModal show={true} onClose={onClose} />);

      const input = screen.getByPlaceholderText('Esim. 123-456');
      fireEvent.change(input, { target: { value: 'target-code-999' } });

      const submitBtn = screen.getByRole('button', { name: 'Yhdistä' });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(mockUseTransfer).toHaveBeenCalledWith('target-code-999');
        expect(onClose).toHaveBeenCalled();
      });
    });

    it('handles distinct copy feedback for pairing code vs link', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, {
        clipboard: { writeText },
      });

      render(<SyncModal show={true} onClose={vi.fn()} />);

      await waitFor(() => {
        expect(screen.getByText('123-456')).toBeInTheDocument();
      });

      const copyCodeBtn = screen.getByRole('button', { name: 'Kopioi koodi' });
      const copyLinkBtn = screen.getByRole('button', { name: 'Kopioi linkki' });

      // Click copy link -> link button displays "Linkki kopioitu!", code button stays untouched
      fireEvent.click(copyLinkBtn);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Linkki kopioitu!' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Kopioi koodi' })).toBeInTheDocument();
      });

      // Click copy code -> code button displays "Kopioitu!"
      fireEvent.click(copyCodeBtn);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Kopioitu!' })).toBeInTheDocument();
      });
    });

    it('shows "Lopeta synkronointi" only when linked and handles unlinking while preserving progress', async () => {
      const mockLogout = vi.fn().mockResolvedValue(undefined);
      useAuthStore.setState({
        logout: mockLogout,
        isLinked: false,
        sessionCount: 1,
      } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);
      const onClose = vi.fn();

      const { rerender } = render(<SyncModal show={true} onClose={onClose} />);
      await waitFor(() => {
        expect(screen.getByText('123-456')).toBeInTheDocument();
      });
      expect(screen.queryByRole('button', { name: 'Lopeta synkronointi' })).not.toBeInTheDocument();

      // Now set linked
      act(() => {
        useAuthStore.setState({
          isLinked: true,
          sessionCount: 2,
        } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);
      });
      rerender(<SyncModal show={true} onClose={onClose} />);
      await waitFor(() => {
        expect(screen.getByText('123-456')).toBeInTheDocument();
      });

      const stopSyncBtn = screen.getByRole('button', { name: 'Lopeta synkronointi' });
      expect(stopSyncBtn).toBeInTheDocument();
      fireEvent.click(stopSyncBtn);

      expect(screen.getByText('Haluatko lopettaa synkronoinnin?')).toBeInTheDocument();
      const confirmBtn = screen.getByRole('button', { name: 'Lopeta synkronointi' });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(mockLogout).toHaveBeenCalledWith({ clearLocalProgress: false });
        expect(onClose).toHaveBeenCalled();
      });
    });

    it('handles resetting device game progress with explicit destructive confirmation', async () => {
      const mockLogout = vi.fn().mockResolvedValue(undefined);
      useAuthStore.setState({
        logout: mockLogout,
      } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);
      const onClose = vi.fn();

      render(<SyncModal show={true} onClose={onClose} />);
      await waitFor(() => {
        expect(screen.getByText('123-456')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Nollaa tämän laitteen pelitiedot' }));
      expect(
        screen.getByText('Haluatko varmasti nollata tämän laitteen pelitiedot?'),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Nollaa pelitiedot' }));
      await waitFor(() => {
        expect(mockLogout).toHaveBeenCalledWith({ clearLocalProgress: true });
        expect(onClose).toHaveBeenCalled();
      });
    });

    it('flushes pending sync and refreshes session count when SettingsModal or SyncModal opens', async () => {
      const mockRefresh = vi.fn().mockResolvedValue(undefined);
      const mockFlush = vi.fn().mockResolvedValue(undefined);
      useAuthStore.setState({
        refreshSessionCount: mockRefresh,
        flushPendingSync: mockFlush,
      } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);

      const { unmount } = render(<SyncModal show={true} onClose={() => {}} />);
      expect(mockRefresh).toHaveBeenCalledTimes(1);
      expect(mockFlush).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(screen.getByText('123-456')).toBeInTheDocument();
      });

      unmount();
      mockRefresh.mockClear();
      mockFlush.mockClear();

      render(<SettingsModal show={true} onClose={() => {}} />);
      expect(mockRefresh).toHaveBeenCalledTimes(1);

      render(<StatsModal show={true} onClose={() => {}} />);
      expect(mockFlush).toHaveBeenCalledTimes(1);
    });

    it('renders privacy disclosure section in SettingsModal and expands GDPR details on click', () => {
      render(<SettingsModal show={true} onClose={() => {}} />);

      const detailsEl = screen.getByText('Tietosuoja ja evästeet').closest('details');
      expect(detailsEl).toBeInTheDocument();
      expect(detailsEl).not.toHaveAttribute('open');

      fireEvent.click(screen.getByText('Tietosuoja ja evästeet'));

      expect(detailsEl).toHaveAttribute('open');
      expect(screen.getByText('Rekisterinpitäjä ja tarkoitus')).toBeInTheDocument();
      expect(
        screen.getByText(/Tietoja käsitellään ainoastaan pelitilanteen tallentamiseen/),
      ).toBeInTheDocument();
      expect(screen.getByText(/Resend-palvelu/)).toBeInTheDocument();
      expect(screen.getByText(/30 päivää/)).toBeInTheDocument();
      const resendLink = screen.getByRole('link', { name: /Resendin tietosuojaseloste/i });
      expect(resendLink).toHaveAttribute('href', 'https://resend.com/legal/privacy-policy');
      expect(resendLink).toHaveAttribute('target', '_blank');
      expect(resendLink).toHaveAttribute('rel', 'noopener noreferrer');
      expect(screen.getByText(/Selaimen paikallinen muisti/)).toBeInTheDocument();
      expect(screen.getAllByText(/localStorage/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/Tietojen poisto ja omat oikeutesi/)).toBeInTheDocument();
    });

    it('supports drill-down Takaisin asetuksiin & Escape back to SettingsModal via GameplayModals, while Sulje closes completely', async () => {
      act(() => {
        useUiStore.getState().setShowSettings(true);
      });

      render(
        <GameplayModals
          currentPuzzleNumber={1}
          connectToken={null}
          onClearConnectToken={vi.fn()}
          revealPuzzle={null}
          onSetRevealPuzzle={vi.fn()}
          onShare={vi.fn()}
        />,
      );

      expect(screen.getByRole('heading', { level: 2, name: 'Asetukset' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Hallitse synkronointia' }));

      await waitFor(() => {
        expect(
          screen.getByRole('heading', { level: 2, name: 'Tallennus ja synkronointi' }),
        ).toBeInTheDocument();
      });

      // Header Back button returns from SyncModal ('options') to SettingsModal
      fireEvent.click(screen.getByRole('button', { name: 'Takaisin asetuksiin' }));
      expect(screen.getByRole('heading', { level: 2, name: 'Asetukset' })).toBeInTheDocument();

      // Re-open SyncModal -> Escape in 'options' also returns to SettingsModal
      fireEvent.click(screen.getByRole('button', { name: 'Hallitse synkronointia' }));
      await waitFor(() => {
        expect(
          screen.getByRole('heading', { level: 2, name: 'Tallennus ja synkronointi' }),
        ).toBeInTheDocument();
      });
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.getByRole('heading', { level: 2, name: 'Asetukset' })).toBeInTheDocument();

      // Re-open SyncModal -> Sulje closes completely without reopening SettingsModal
      fireEvent.click(screen.getByRole('button', { name: 'Hallitse synkronointia' }));
      await waitFor(() => {
        expect(
          screen.getByRole('heading', { level: 2, name: 'Tallennus ja synkronointi' }),
        ).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: 'Sulje' }));
      expect(useUiStore.getState().showAuth).toBe(false);
      expect(useUiStore.getState().showSettings).toBe(false);
    });

    it('submits pairing-code and email forms on Enter/submit, announces errors via role="alert", and clears errors on sub-view Takaisin synkronointiin / Escape / Takaisin', async () => {
      const mockUseTransfer = vi.fn().mockImplementation(async (token: string) => {
        if (token === 'bad-code') {
          useAuthStore.setState({ error: 'Virheellinen yhdistämiskoodi' });
        }
      });
      const mockSendEmail = vi.fn().mockResolvedValue(undefined);
      useAuthStore.setState({
        useTransfer: mockUseTransfer,
        sendTransferEmail: mockSendEmail,
      } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);
      const onClose = vi.fn();
      const onBack = vi.fn();

      render(<SyncModal show={true} onClose={onClose} onBack={onBack} />);
      await waitFor(() => {
        expect(screen.getByText('123-456')).toBeInTheDocument();
      });

      // Accessible label query + form submit (Enter/Go on virtual keyboard) + role="alert" on error
      const codeInput = screen.getByLabelText(/6-numeroinen koodi/i);
      fireEvent.change(codeInput, { target: { value: 'bad-code' } });
      fireEvent.submit(codeInput.closest('form')!);

      await waitFor(() => {
        expect(mockUseTransfer).toHaveBeenCalledWith('bad-code');
        expect(screen.getByRole('alert')).toHaveTextContent('Virheellinen yhdistämiskoodi');
      });
      expect(onClose).not.toHaveBeenCalled();

      // Entering email sub-view clears stale pairing error and swaps header Back to "Takaisin synkronointiin"
      fireEvent.click(screen.getByRole('button', { name: 'Lähetä sähköpostitse' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Takaisin synkronointiin' })).toBeInTheDocument();

      // Submitting invalid email via <form> announces Finnish validation error via role="alert"
      const emailInput = screen.getByLabelText('Sähköpostiosoite');
      fireEvent.change(emailInput, { target: { value: 'virheellinen' } });
      fireEvent.submit(emailInput.closest('form')!);
      expect(screen.getByRole('alert')).toHaveTextContent('Tarkista sähköpostiosoite');

      // Footer "Takaisin" returns to 'options' and clears the email error
      fireEvent.click(screen.getByRole('button', { name: 'Takaisin' }));
      expect(screen.getByText('Tämän laitteen yhdistämiskoodi')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(useAuthStore.getState().error).toBeNull();

      // Re-enter email sub-view, trigger error, and press Escape -> returns to 'options' (does NOT call outer onBack/onClose) and clears error
      fireEvent.click(screen.getByRole('button', { name: 'Lähetä sähköpostitse' }));
      fireEvent.change(screen.getByLabelText('Sähköpostiosoite'), { target: { value: 'x' } });
      fireEvent.submit(screen.getByLabelText('Sähköpostiosoite').closest('form')!);
      expect(screen.getByRole('alert')).toHaveTextContent('Tarkista sähköpostiosoite');

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.getByText('Tämän laitteen yhdistämiskoodi')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(onBack).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      // Valid email submission transitions to 'sent', and header "Takaisin synkronointiin" returns to 'options'
      fireEvent.click(screen.getByRole('button', { name: 'Lähetä sähköpostitse' }));
      const validEmailInput = screen.getByLabelText('Sähköpostiosoite');
      fireEvent.change(validEmailInput, { target: { value: 'pelaaja@esimerkki.fi' } });
      fireEvent.submit(validEmailInput.closest('form')!);

      await waitFor(() => {
        expect(mockSendEmail).toHaveBeenCalledWith('pelaaja@esimerkki.fi');
        expect(
          screen.getByText('Linkki lähetetty osoitteeseen pelaaja@esimerkki.fi!'),
        ).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Takaisin synkronointiin' }));
      expect(screen.getByText('Tämän laitteen yhdistämiskoodi')).toBeInTheDocument();
    });
  });
});
