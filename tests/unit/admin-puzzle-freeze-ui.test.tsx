import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VariationData } from '@sanakenno/shared';
import { PuzzleEditor, useAdminStore } from '@sanakenno/admin';

const mockAdminGetSlots = vi.fn();
const mockAdminGetPuzzleVariations = vi.fn();
const mockAdminPreview = vi.fn();
const mockAdminSavePuzzle = vi.fn();

vi.mock('../../packages/admin/src/api/admin-client.js', () => ({
  adminGetSlots: (...args: unknown[]) => mockAdminGetSlots(...args),
  adminGetPuzzleVariations: (...args: unknown[]) => mockAdminGetPuzzleVariations(...args),
  adminPreview: (...args: unknown[]) => mockAdminPreview(...args),
  adminSavePuzzle: (...args: unknown[]) => mockAdminSavePuzzle(...args),
  adminGetSuggestion: vi.fn(),
  adminRejectSuggestion: vi.fn(),
  adminDeletePuzzle: vi.fn(),
  adminSwapPuzzles: vi.fn(),
  adminBlockWord: vi.fn(),
}));

function renderWithQuery(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('PuzzleEditor Frozen Controls, Saved Words & Clone Flow (Specs 62 & 70)', () => {
  const sampleVariations: VariationData[] = [
    { center: 'a', word_count: 2, max_score: 12, pangram_count: 0, is_active: true },
    { center: 'k', word_count: 3, max_score: 20, pangram_count: 1, is_active: false },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    useAdminStore.setState({
      isAuthenticated: true,
      username: 'admin',
      csrfToken: 'test-csrf',
      isLoading: false,
      error: null,
    });
  });

  it('disables destructive controls on frozen puzzles, skips adminPreview on load, previews alternate centers, and clones as a new future puzzle', async () => {
    mockAdminGetSlots.mockResolvedValue({
      slots: [{ slot: 5, display_number: 1 }],
      active_slots: [5],
      total_puzzles: 1,
      today_slot: 5,
    });

    mockAdminGetPuzzleVariations.mockResolvedValue({
      slot: 5,
      display_number: 1,
      total_puzzles: 1,
      prev_slot: null,
      next_slot: null,
      letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
      center: 'a',
      variations: sampleVariations,
      is_active: true,
      is_frozen: true,
      frozen_at: '2026-12-20',
      saved_words: ['kana', 'lakana'],
      saved_max_score: 7,
      frozen_words: ['kana', 'lakana'],
      frozen_max_score: 7,
    });

    mockAdminPreview.mockResolvedValue({
      words: ['kansa', 'kansallinen'],
      max_score: 23,
      word_count: 2,
      pangram_count: 1,
      hint_data: { word_count: 2, pangram_count: 1 },
      variations: [],
    });

    mockAdminSavePuzzle.mockResolvedValue({
      status: 'saved',
      slot: 6,
      display_number: 2,
      total_puzzles: 2,
    });

    renderWithQuery(<PuzzleEditor />);

    await waitFor(() => {
      expect(screen.getByText('Jäädytetty 2026-12-20')).toBeInTheDocument();
      expect(screen.getByText('kana')).toBeInTheDocument();
      expect(screen.getByText('lakana')).toBeInTheDocument();
    });

    // Zero POST /api/admin/preview calls on unmodified frozen slot load
    expect(mockAdminPreview).not.toHaveBeenCalled();

    // Destructive in-place controls are disabled with clear tooltips
    expect(screen.getByRole('button', { name: 'Poista kierrosta' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Vaihda' })).toBeDisabled();
    expect(screen.getByLabelText(/Vaihda pelin/i)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Tallenna muutokset' })).toBeDisabled();

    // Selecting an alternate center still calls adminPreview for read-only inspection
    fireEvent.click(screen.getByTitle('Valitse K keskuskirjaimeksi'));
    await waitFor(() => {
      expect(mockAdminPreview).toHaveBeenCalledTimes(1);
      expect(screen.getByText('kansallinen')).toBeInTheDocument();
    });

    // In-place save stays disabled, while "Luo uutena pelinä" clones into a new future slot
    expect(screen.getByRole('button', { name: 'Tallenna muutokset' })).toBeDisabled();
    const cloneBtn = screen.getByRole('button', { name: 'Luo uutena pelinä' });
    expect(cloneBtn).toBeEnabled();

    fireEvent.click(cloneBtn);
    await waitFor(() => {
      expect(mockAdminSavePuzzle).toHaveBeenCalledWith('test-csrf', {
        letters: 'a,e,i,k,l,n,s',
        center: 'k',
        force: true,
      });
      expect(screen.getByText('Kopioitu uudeksi peliksi (peli #2, slotti 6)!')).toBeInTheDocument();
    });
  });

  it('uses precomputed saved_words on unmodified unfrozen slot load without calling adminPreview', async () => {
    mockAdminGetSlots.mockResolvedValue({
      slots: [{ slot: 9, display_number: 1 }],
      active_slots: [9],
      total_puzzles: 1,
      today_slot: 9,
    });

    mockAdminGetPuzzleVariations.mockResolvedValue({
      slot: 9,
      display_number: 1,
      total_puzzles: 1,
      prev_slot: null,
      next_slot: null,
      letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
      center: 'k',
      variations: sampleVariations,
      is_active: true,
      is_frozen: false,
      frozen_at: null,
      saved_words: ['kala', 'kana', 'sanka'],
      saved_max_score: 14,
    });

    renderWithQuery(<PuzzleEditor />);

    await waitFor(() => {
      expect(screen.getByText('kala')).toBeInTheDocument();
      expect(screen.getByText('sanka')).toBeInTheDocument();
    });

    // Unmodified unfrozen slot load also skips POST /api/admin/preview
    expect(mockAdminPreview).not.toHaveBeenCalled();
    // Unfrozen controls remain enabled
    expect(screen.getByRole('button', { name: 'Poista kierrosta' })).toBeEnabled();
    expect(screen.getByLabelText(/Vaihda pelin/i)).toBeEnabled();
  });
});
