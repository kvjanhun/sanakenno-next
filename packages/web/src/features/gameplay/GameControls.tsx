import {
  DEFAULT_THEME_ID,
  getHoneycombCenterOverlayStops,
  getHoneycombCenterOverlayVariant,
  type ThemeId,
} from '@sanakenno/shared';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ComponentType,
  type PointerEvent,
} from 'react';
import { CheckIcon, DeleteIcon, ShareIcon, ShuffleIcon, type IconProps } from './icons.js';

function buildOverlayGradient(themeId: ThemeId, scheme: 'light' | 'dark'): string {
  const stops = getHoneycombCenterOverlayStops(getHoneycombCenterOverlayVariant(themeId, scheme));
  return `linear-gradient(180deg, ${stops
    .map(
      (stop) =>
        `color-mix(in srgb, ${stop.color} ${Math.round(stop.opacity * 100)}%, transparent) ${stop.offset}`,
    )
    .join(', ')})`;
}

type ControlVariant = 'neutral' | 'accent';

const LONG_PRESS_MS = 400;

function ControlButton({
  label,
  variant,
  onAction,
  onLongPress,
  accentGloss,
  Icon,
  className = '',
  disabled = false,
}: {
  label: string;
  variant: ControlVariant;
  onAction: () => void;
  onLongPress?: () => void;
  accentGloss: string;
  Icon: ComponentType<IconProps>;
  className?: string;
  disabled?: boolean;
}): React.JSX.Element {
  const isAccent = variant === 'accent';
  const handledByPointerRef = useRef(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (disabled) clearLongPressTimer();
    return clearLongPressTimer;
  }, [disabled, clearLongPressTimer]);

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>): void => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    handledByPointerRef.current = true;
    onAction();
    if (onLongPress) {
      clearLongPressTimer();
      longPressTimerRef.current = setTimeout(() => {
        longPressTimerRef.current = null;
        onLongPress();
      }, LONG_PRESS_MS);
    }
  };

  const handlePointerAbort = (): void => {
    clearLongPressTimer();
    handledByPointerRef.current = false;
  };

  const handleClick = (): void => {
    if (disabled) return;
    if (handledByPointerRef.current) {
      handledByPointerRef.current = false;
      return;
    }
    onAction();
  };

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={handlePointerDown}
      onPointerUp={clearLongPressTimer}
      onPointerCancel={handlePointerAbort}
      onPointerLeave={handlePointerAbort}
      onClick={handleClick}
      aria-label={label}
      className={`relative min-w-0 overflow-hidden rounded-xl text-sm font-medium transition-transform duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 flex items-center justify-center ${
        disabled
          ? 'cursor-default opacity-45'
          : 'cursor-pointer active:translate-y-px active:scale-[0.985]'
      } ${className}`}
      style={{
        backgroundColor: 'transparent',
        color: isAccent ? 'var(--color-on-accent)' : 'var(--color-text-primary)',
        border: `var(--border-width) solid ${isAccent ? 'var(--color-accent-faded)' : 'var(--color-hex-stroke)'}`,
        boxShadow:
          '0 2px 5px -4px var(--color-button-shadow), 0 10px 20px -16px var(--color-button-shadow)',
        outlineColor: 'var(--color-accent)',
      }}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: isAccent
            ? 'var(--color-accent)'
            : 'linear-gradient(180deg, var(--color-hex-hi) 0%, var(--color-hex-lo) 100%)',
        }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: isAccent
            ? accentGloss
            : 'linear-gradient(180deg, rgb(255 255 255 / 0.12) 0%, rgb(255 255 255 / 0.03) 40%, transparent 70%)',
          opacity: isAccent ? 0.7 : 1,
        }}
      />
      <span className="pointer-events-none relative z-10 flex items-center justify-center">
        <Icon size={18} strokeWidth={2.4} />
      </span>
    </button>
  );
}

export interface GameControlsProps {
  onDelete: () => void;
  onClear: () => void;
  onShuffle: () => void;
  onShare: () => void;
  shareCopied: boolean;
  onSubmit: () => void;
  disabled?: boolean;
  themeId?: ThemeId;
  scheme?: 'light' | 'dark';
}

export function GameControls({
  onDelete,
  onClear,
  onShuffle,
  onShare,
  shareCopied,
  onSubmit,
  disabled = false,
  themeId = DEFAULT_THEME_ID,
  scheme = 'light',
}: GameControlsProps): React.JSX.Element {
  const accentGloss = useMemo(() => buildOverlayGradient(themeId, scheme), [themeId, scheme]);
  const ref = useRef<HTMLDivElement>(null);
  const preventTouch = useCallback((e: TouchEvent) => e.preventDefault(), []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.addEventListener('touchstart', preventTouch, { passive: false });
    return () => el.removeEventListener('touchstart', preventTouch);
  }, [preventTouch]);

  return (
    <div
      ref={ref}
      className="flex items-center justify-center gap-2.5 sm:gap-3"
      style={{ touchAction: 'none' }}
    >
      <ControlButton
        label="Poista"
        variant="neutral"
        Icon={DeleteIcon}
        className="w-20 h-11"
        accentGloss={accentGloss}
        onAction={onDelete}
        onLongPress={onClear}
        disabled={disabled}
      />
      <ControlButton
        label="Sekoita"
        variant="neutral"
        Icon={ShuffleIcon}
        className="w-12 h-11"
        accentGloss={accentGloss}
        onAction={onShuffle}
        disabled={disabled}
      />
      <div style={{ position: 'relative' }}>
        <ControlButton
          label="Jaa"
          variant="neutral"
          Icon={ShareIcon}
          className="w-12 h-11"
          accentGloss={accentGloss}
          onAction={onShare}
        />
        {shareCopied && (
          <div
            className="text-xs"
            style={{
              position: 'absolute',
              top: '100%',
              left: '50%',
              transform: 'translateX(-50%)',
              marginTop: '0.5rem',
              zIndex: 20,
              background: 'var(--color-bg-primary)',
              border: 'var(--border-width) solid var(--color-border)',
              borderRadius: '6px',
              padding: '0.2rem 0.6rem',
              color: 'var(--color-text-secondary)',
              boxShadow: '0 2px 8px rgb(0 0 0 / 0.15)',
              whiteSpace: 'nowrap',
            }}
          >
            Kopioitu!
          </div>
        )}
      </div>
      <ControlButton
        label="OK"
        variant="accent"
        Icon={CheckIcon}
        className="w-20 h-11"
        accentGloss={accentGloss}
        onAction={onSubmit}
        disabled={disabled}
      />
    </div>
  );
}
