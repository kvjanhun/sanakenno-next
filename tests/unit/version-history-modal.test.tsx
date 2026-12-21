import { APP_VERSION } from '@sanakenno/shared';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../../packages/web/src/features/gameplay/useUiStore.js';
import { SettingsModal } from '../../packages/web/src/features/modals/SettingsModal.js';
import { VersionHistoryModal } from '../../packages/web/src/features/modals/VersionHistoryModal.js';

function SettingsAndHistoryHarness(): React.JSX.Element {
  const showSettings = useUiStore((s) => s.showSettings);
  const showVersionHistory = useUiStore((s) => s.showVersionHistory);

  return (
    <>
      {showSettings && (
        <SettingsModal
          show={showSettings}
          onClose={() => useUiStore.getState().setShowSettings(false)}
          onOpenVersionHistory={() => {
            useUiStore.getState().setShowSettings(false);
            useUiStore.getState().setShowVersionHistory(true);
          }}
        />
      )}
      {showVersionHistory && (
        <VersionHistoryModal
          show={showVersionHistory}
          onClose={() => useUiStore.getState().setShowVersionHistory(false)}
          onBack={() => {
            useUiStore.getState().setShowVersionHistory(false);
            useUiStore.getState().setShowSettings(true);
          }}
        />
      )}
    </>
  );
}

describe('VersionHistoryModal & SettingsModal navigation', () => {
  beforeEach(() => {
    act(() => {
      useUiStore.getState().resetUi();
      useUiStore.getState().setShowSettings(true);
    });
  });

  it('opens Versiohistoria from SettingsModal, renders newest-first month groups, navigates back, and closes cleanly', () => {
    render(<SettingsAndHistoryHarness />);

    const footerCard = screen.getByTestId('settings-footer-card');
    const openBtn = screen.getByTestId('open-version-history-button');
    expect(footerCard).toContainElement(openBtn);
    expect(openBtn).toHaveTextContent('Versiohistoria');
    expect(openBtn).toHaveTextContent(APP_VERSION);

    fireEvent.click(openBtn);

    expect(screen.queryByRole('heading', { level: 2, name: 'Asetukset' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Versiohistoria' })).toBeInTheDocument();

    const decHeading = screen.getByRole('heading', { level: 3, name: 'Joulukuu 2026' });
    const novHeading = screen.getByRole('heading', { level: 3, name: 'Marraskuu 2026' });
    const octHeading = screen.getByRole('heading', { level: 3, name: 'Lokakuu 2026' });

    expect(decHeading.compareDocumentPosition(novHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(novHeading.compareDocumentPosition(octHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    const newestEntry = screen.getByTestId('version-entry-2026.12.7');
    const oldestEntry = screen.getByTestId('version-entry-2026.10.1');
    expect(
      newestEntry.compareDocumentPosition(oldestEntry) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(newestEntry).getByText('21.12.2026')).toBeInTheDocument();
    expect(within(oldestEntry).getByText('28.10.2026')).toBeInTheDocument();

    // Back button returns to SettingsModal
    fireEvent.click(screen.getByRole('button', { name: 'Takaisin asetuksiin' }));
    expect(
      screen.queryByRole('heading', { level: 2, name: 'Versiohistoria' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Asetukset' })).toBeInTheDocument();

    // Re-open and close cleanly
    fireEvent.click(screen.getByTestId('open-version-history-button'));
    expect(screen.getByRole('heading', { level: 2, name: 'Versiohistoria' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sulje' }));
    expect(useUiStore.getState().showVersionHistory).toBe(false);
    expect(useUiStore.getState().showSettings).toBe(false);

    // resetUi clears showVersionHistory
    act(() => {
      useUiStore.getState().setShowVersionHistory(true);
    });
    expect(useUiStore.getState().showVersionHistory).toBe(true);
    act(() => {
      useUiStore.getState().resetUi();
    });
    expect(useUiStore.getState().showVersionHistory).toBe(false);
  });
});
