import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  DEFAULT_THEME_ID,
  getHoneycombCenterOverlayStops,
  getHoneycombCenterOverlayVariant,
  type ThemeId,
} from '@sanakenno/shared';
import { useUiStore } from './useUiStore.js';

export interface HoneycombProps {
  center: string;
  outerLetters: string[];
  pressedHexIndex: number | null;
  disabled?: boolean;
  themeId?: ThemeId;
  scheme?: 'light' | 'dark';
  onLetterPress: (letter: string) => void;
  onHexDown: (index: number) => void;
  onHexUp: () => void;
}

interface HexCell {
  x: number;
  y: number;
  letter: string;
  isCenter: boolean;
}

function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(' ');
}

function hexPath(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(2)} ${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return `M ${pts.join(' L ')} Z`;
}

function computeHexes(center: string, outerLetters: string[]): HexCell[] {
  const R = 50;
  const dx = R * Math.sqrt(3);
  const dy = R * 1.5;
  const cx = 150;
  const cy = 150;
  const ol = outerLetters;

  return [
    { x: cx - dx / 2, y: cy - dy, letter: ol[0] ?? '', isCenter: false },
    { x: cx + dx / 2, y: cy - dy, letter: ol[1] ?? '', isCenter: false },
    { x: cx - dx, y: cy, letter: ol[2] ?? '', isCenter: false },
    { x: cx, y: cy, letter: center, isCenter: true },
    { x: cx + dx, y: cy, letter: ol[3] ?? '', isCenter: false },
    { x: cx - dx / 2, y: cy + dy, letter: ol[4] ?? '', isCenter: false },
    { x: cx + dx / 2, y: cy + dy, letter: ol[5] ?? '', isCenter: false },
  ];
}

export function Honeycomb({
  center,
  outerLetters,
  pressedHexIndex,
  disabled = false,
  themeId = DEFAULT_THEME_ID,
  scheme = 'light',
  onLetterPress,
  onHexDown,
  onHexUp,
}: HoneycombProps): React.JSX.Element {
  const hexes = useMemo(() => computeHexes(center, outerLetters), [center, outerLetters]);
  const centerOverlayStops = useMemo(
    () => getHoneycombCenterOverlayStops(getHoneycombCenterOverlayVariant(themeId, scheme)),
    [themeId, scheme],
  );

  const pangramRipple = useUiStore((s) => s.pangramRipple);
  const shuffleCount = useUiStore((s) => s.shuffleCount);

  const ariaLabel = `Kirjainkenno: kirjaimet ${hexes.map((h) => h.letter.toUpperCase()).join(', ')}, keskuskirjain ${center.toUpperCase()}`;

  const svgRef = useRef<SVGSVGElement>(null);
  const handledByPointerRef = useRef(false);
  const keyFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const preventTouch = useCallback((e: TouchEvent) => e.preventDefault(), []);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    el.addEventListener('touchstart', preventTouch, { passive: false });
    el.addEventListener('touchmove', preventTouch, { passive: false });
    return () => {
      el.removeEventListener('touchstart', preventTouch);
      el.removeEventListener('touchmove', preventTouch);
      if (keyFlashTimerRef.current !== null) {
        clearTimeout(keyFlashTimerRef.current);
      }
    };
  }, [preventTouch]);

  const handleHexKeyDown = useCallback(
    (index: number, letter: string) => (e: React.KeyboardEvent<SVGGElement>) => {
      if (disabled) return;
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        e.stopPropagation();
        onHexDown(index);
        onLetterPress(letter);
        if (keyFlashTimerRef.current !== null) {
          clearTimeout(keyFlashTimerRef.current);
        }
        keyFlashTimerRef.current = setTimeout(() => {
          onHexUp();
          keyFlashTimerRef.current = null;
        }, 90);
      }
    },
    [disabled, onHexDown, onHexUp, onLetterPress],
  );

  return (
    <svg
      ref={svgRef}
      viewBox="18 18 264 264"
      width="264"
      height="264"
      role="group"
      aria-label={ariaLabel}
      style={{ touchAction: 'none' }}
    >
      <defs>
        <linearGradient id="hex-outer-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: 'var(--color-hex-hi)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--color-hex-lo)' }} />
        </linearGradient>
        <linearGradient id="hex-center-overlay" x1="0" y1="0" x2="0" y2="1">
          {centerOverlayStops.map((stop) => (
            <stop
              key={stop.offset}
              offset={stop.offset}
              stopColor={stop.color}
              stopOpacity={stop.opacity}
            />
          ))}
        </linearGradient>
      </defs>
      {/* Outer hexagon cells: rotate around center during shuffle */}
      <g
        key={shuffleCount}
        data-testid="outer-hex-group"
        style={{
          transformOrigin: '150px 150px',
          animation:
            shuffleCount > 0 ? 'hex-shuffle-spin 0.22s cubic-bezier(0.34, 1.56, 0.64, 1)' : 'none',
        }}
      >
        {hexes.map((hex, i) => {
          if (hex.isCenter) return null;
          return (
            <g
              key={i}
              data-testid={`hex-cell-${hex.letter}`}
              data-hex-center="false"
              role="button"
              tabIndex={disabled ? -1 : 0}
              aria-label={`Kirjain ${hex.letter.toUpperCase()}`}
              aria-disabled={disabled || undefined}
              className="hex-cell"
              style={{
                cursor: disabled ? 'default' : 'pointer',
              }}
              onKeyDown={handleHexKeyDown(i, hex.letter)}
              onPointerDown={
                disabled
                  ? undefined
                  : (e) => {
                      handledByPointerRef.current = true;
                      (e.target as Element).releasePointerCapture?.(e.pointerId);
                      onHexDown(i);
                      onLetterPress(hex.letter);
                    }
              }
              onClick={
                disabled
                  ? undefined
                  : () => {
                      if (handledByPointerRef.current) {
                        handledByPointerRef.current = false;
                        return;
                      }
                      onHexDown(i);
                      onLetterPress(hex.letter);
                      onHexUp();
                    }
              }
              onPointerUp={disabled ? undefined : onHexUp}
              onPointerLeave={disabled ? undefined : onHexUp}
            >
              <polygon
                aria-hidden="true"
                points={hexPoints(hex.x, hex.y, 46)}
                style={{
                  fill: 'url(#hex-outer-grad)',
                  stroke: 'var(--color-hex-stroke)',
                  strokeWidth: 'var(--border-width)',
                  transform: pressedHexIndex === i ? 'scale(0.92)' : 'scale(1)',
                  transformOrigin: `${hex.x}px ${hex.y}px`,
                  opacity: pressedHexIndex === i ? 0.78 : 1,
                  animation: pangramRipple ? 'pangram-pulse-outer 0.5s ease-out 0.08s' : 'none',
                  transition: 'transform 0.08s ease, opacity 0.08s ease',
                }}
              />
              <text
                aria-hidden="true"
                x={hex.x}
                y={hex.y}
                textAnchor="middle"
                dominantBaseline="central"
                style={{
                  fill: 'var(--color-text-primary)',
                  fontSize: '24px',
                  fontWeight: 600,
                  fontFamily: 'var(--font-sans)',
                  pointerEvents: 'none',
                  transformOrigin: `${hex.x}px ${hex.y}px`,
                  animation:
                    shuffleCount > 0
                      ? 'letter-counter-spin 0.22s cubic-bezier(0.34, 1.56, 0.64, 1)'
                      : 'none',
                }}
              >
                {hex.letter.toUpperCase()}
              </text>
            </g>
          );
        })}
      </g>

      {/* Center hexagon cell: stationary, never rotates */}
      {hexes.map((hex, i) => {
        if (!hex.isCenter) return null;
        return (
          <g
            key={i}
            data-testid={`hex-cell-${hex.letter}`}
            data-hex-center="true"
            role="button"
            tabIndex={disabled ? -1 : 0}
            aria-label={`Keskuskirjain ${hex.letter.toUpperCase()}`}
            aria-disabled={disabled || undefined}
            className="hex-cell"
            style={{
              cursor: disabled ? 'default' : 'pointer',
            }}
            onKeyDown={handleHexKeyDown(i, hex.letter)}
            onPointerDown={
              disabled
                ? undefined
                : (e) => {
                    handledByPointerRef.current = true;
                    (e.target as Element).releasePointerCapture?.(e.pointerId);
                    onHexDown(i);
                    onLetterPress(hex.letter);
                  }
            }
            onClick={
              disabled
                ? undefined
                : () => {
                    if (handledByPointerRef.current) {
                      handledByPointerRef.current = false;
                      return;
                    }
                    onHexDown(i);
                    onLetterPress(hex.letter);
                    onHexUp();
                  }
            }
            onPointerUp={disabled ? undefined : onHexUp}
            onPointerLeave={disabled ? undefined : onHexUp}
          >
            <polygon
              aria-hidden="true"
              points={hexPoints(hex.x, hex.y, 46)}
              style={{
                fill: 'var(--color-accent)',
                stroke: 'var(--color-accent)',
                strokeWidth: 'var(--border-width)',
                transform: pressedHexIndex === i ? 'scale(0.92)' : 'scale(1)',
                transformOrigin: `${hex.x}px ${hex.y}px`,
                opacity: pressedHexIndex === i ? 0.78 : 1,
                animation: pangramRipple ? 'pangram-pulse-center 0.5s ease-out' : 'none',
                transition: 'transform 0.08s ease, opacity 0.08s ease',
              }}
            />
            <path
              aria-hidden="true"
              d={hexPath(hex.x, hex.y, 46)}
              style={{
                fill: 'url(#hex-center-overlay)',
                pointerEvents: 'none',
              }}
            />
            <text
              aria-hidden="true"
              x={hex.x}
              y={hex.y}
              textAnchor="middle"
              dominantBaseline="central"
              style={{
                fill: 'var(--color-on-accent)',
                fontSize: '24px',
                fontWeight: 600,
                fontFamily: 'var(--font-sans)',
                pointerEvents: 'none',
              }}
            >
              {hex.letter.toUpperCase()}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
