import { useEffect, useRef, useState } from 'react';
import { THEME_IDS, type ThemeId, type ThemePreference } from '@sanakenno/shared';
import { CheckIcon, PaletteIcon } from '../gameplay/icons.js';
import { PALETTE_LABELS, paletteAccent, usePaletteStore } from './usePaletteStore.js';
import { resolveScheme, useThemePreferenceStore } from './useThemePreferenceStore.js';

export interface PaletteSwatchesProps {
  themeId: ThemeId;
  scheme: 'light' | 'dark';
  onSelect: (id: ThemeId) => void;
  itemRole?: 'radio' | 'menuitemradio';
  compact?: boolean;
}

/** Shared 6-palette rounded-rectangle swatch selector used in ThemeSelector and SettingsModal. */
export function PaletteSwatches({
  themeId,
  scheme,
  onSelect,
  itemRole = 'radio',
  compact = false,
}: PaletteSwatchesProps): React.JSX.Element {
  return (
    <>
      {THEME_IDS.map((id: ThemeId) => {
        const selected = id === themeId;
        const isMonoDark = id === 'mono' && scheme === 'dark';
        return (
          <button
            key={id}
            type="button"
            role={itemRole}
            aria-checked={selected}
            aria-label={PALETTE_LABELS[id]}
            onClick={() => onSelect(id)}
            className={`flex items-center justify-center rounded-lg cursor-pointer p-0 transition-transform active:scale-95 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] ${
              compact ? 'w-full h-9' : 'w-11 h-8'
            }`}
            style={{
              backgroundColor: paletteAccent(id, scheme),
              border: selected
                ? 'var(--border-width-strong) solid var(--color-text-primary)'
                : 'var(--border-width) solid var(--color-border)',
              boxShadow: selected ? 'inset 0 0 0 1.5px var(--color-bg-primary)' : undefined,
              boxSizing: 'border-box',
            }}
          >
            {selected && (
              <CheckIcon
                size={16}
                strokeWidth={3}
                style={{ color: isMonoDark ? 'black' : 'white' }}
              />
            )}
          </button>
        );
      })}
    </>
  );
}

export interface ThemeSelectorProps {
  themeId?: ThemeId;
  setThemeId?: (id: ThemeId) => void;
  preference?: ThemePreference;
}

/**
 * Render the color-palette selector button and popover.
 */
export function ThemeSelector({
  themeId: propThemeId,
  setThemeId: propSetThemeId,
  preference: propPreference,
}: ThemeSelectorProps = {}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const storeThemeId = usePaletteStore((s) => s.themeId);
  const storeSetThemeId = usePaletteStore((s) => s.setThemeId);
  const storeResolvedScheme = useThemePreferenceStore((s) => s.resolvedScheme);

  const themeId = propThemeId !== undefined ? propThemeId : storeThemeId;
  const setThemeId = propSetThemeId !== undefined ? propSetThemeId : storeSetThemeId;
  const scheme = propPreference !== undefined ? resolveScheme(propPreference) : storeResolvedScheme;

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="py-2 px-1 rounded-lg bg-transparent border-none cursor-pointer flex items-center"
        style={{ color: 'var(--color-text-primary)' }}
        aria-label="Valitse väriteema"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <PaletteIcon size={20} strokeWidth={2.5} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Väriteema"
          className="absolute right-0 top-full mt-2 rounded-lg border p-2.5 shadow-lg"
          style={{
            zIndex: 80,
            backgroundColor: 'var(--color-bg-primary)',
            borderColor: 'var(--color-border)',
            boxShadow: '0 12px 30px var(--color-button-shadow)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <PaletteSwatches
              themeId={themeId}
              scheme={scheme}
              itemRole="menuitemradio"
              onSelect={(id) => {
                setThemeId(id);
                setOpen(false);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
