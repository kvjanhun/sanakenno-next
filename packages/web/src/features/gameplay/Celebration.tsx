import { useEffect, useRef } from 'react';
import { ShareIcon } from './icons.js';

export type CelebrationOverlayType = 'allistyttava' | 'nohint-allistyttava' | 'taysikenno';

export interface CelebrationProps {
  show: boolean;
  type: CelebrationOverlayType | null;
  score: number;
  maxScore: number;
  onClose: () => void;
  onShare: () => void;
}

interface CelebrationConfig {
  title: string;
  description: string;
  target: number;
  closeLabel: string;
  cardClass: string;
}

export function Celebration({
  show,
  type,
  score,
  maxScore,
  onClose,
  onShare,
}: CelebrationProps): React.JSX.Element | null {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pointerDownTargetRef = useRef<EventTarget | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const autoCloseMs = type === 'taysikenno' ? 8000 : 5000;

  useEffect(() => {
    if (!show || !type) return;
    const timer = setTimeout(() => {
      onCloseRef.current();
    }, autoCloseMs);
    return () => clearTimeout(timer);
  }, [show, type, autoCloseMs]);

  useEffect(() => {
    if (!show || !type) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) {
      dialog.showModal();
    }
    dialog.focus({ preventScroll: true });

    return () => {
      if (dialog.open) {
        dialog.close();
      }
      if (opener && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [show, type]);

  if (!show || !type) return null;

  const config: CelebrationConfig =
    type === 'taysikenno'
      ? {
          title: 'Täysi kenno!',
          description: 'Täydellinen tulos! Löysit kaikki sanat.',
          target: maxScore,
          closeLabel: 'OK',
          cardClass: 'celebration-card-intense',
        }
      : type === 'nohint-allistyttava'
        ? {
            title: 'Ällistyttävä ilman apuja!',
            description: 'Saavutit 70 % kennon pisteistä avaamatta apuja.',
            target: maxScore,
            closeLabel: 'Jatka pelaamista',
            cardClass: 'celebration-card',
          }
        : {
            title: 'Ällistyttävä!',
            description: 'Huikea suoritus! Olet saavuttanut huipputason.',
            target: maxScore,
            closeLabel: 'Jatka pelaamista',
            cardClass: 'celebration-card',
          };

  const handleShare = (): void => {
    onShare();
    onCloseRef.current();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="celebration-dialog-title"
      aria-describedby="celebration-dialog-desc"
      tabIndex={-1}
      className={`m-auto w-[calc(100%-1.5rem)] sm:w-[calc(100%-2rem)] max-w-sm rounded-2xl p-0 overflow-visible open:block shadow-xl outline-none backdrop:bg-black/60 ${config.cardClass}`}
      style={{
        backgroundColor: 'var(--color-bg-primary)',
        color: 'var(--color-text-primary)',
      }}
      onCancel={(e) => {
        e.preventDefault();
        onCloseRef.current();
      }}
      onPointerDown={(e) => {
        pointerDownTargetRef.current = e.target;
      }}
      onMouseDown={(e) => {
        pointerDownTargetRef.current = e.target;
      }}
      onClick={(e) => {
        const startedInside =
          pointerDownTargetRef.current !== null && pointerDownTargetRef.current !== e.currentTarget;
        pointerDownTargetRef.current = null;
        if (e.target === e.currentTarget && !startedInside) {
          onCloseRef.current();
        }
      }}
    >
      <div className="p-6 text-center">
        <h2
          id="celebration-dialog-title"
          className="text-xl sm:text-2xl font-bold leading-snug break-words m-0 mb-2"
        >
          {config.title}
        </h2>
        <p
          id="celebration-dialog-desc"
          className="text-sm m-0 mb-4"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          {config.description}
        </p>
        <p className="text-lg font-semibold tabular-nums m-0 mb-5">
          {score}/{config.target} pistettä
        </p>

        <div className="flex flex-wrap gap-2.5 justify-center">
          <button
            type="button"
            onClick={handleShare}
            className="min-h-10 px-4 py-2 rounded-lg text-sm font-semibold cursor-pointer border-none inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-90 active:scale-95 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
            style={{
              backgroundColor: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            <ShareIcon size={15} strokeWidth={2.5} />
            <span>Jaa tulos</span>
          </button>
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            className="min-h-10 px-4 py-2 rounded-lg text-sm font-semibold cursor-pointer inline-flex items-center justify-center transition-opacity hover:opacity-90 active:scale-95 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
            style={{
              backgroundColor: 'var(--color-bg-secondary)',
              color: 'var(--color-text-primary)',
              border: 'var(--border-width) solid var(--color-border)',
            }}
          >
            {config.closeLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
