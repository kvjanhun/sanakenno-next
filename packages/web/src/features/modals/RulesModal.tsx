import { CheckIcon, CircleHelpIcon, SparklesIcon } from '../gameplay/icons.js';
import { ModalShell } from './ModalShell.js';
import { NextPuzzleCountdown } from './NextPuzzleCountdown.js';

const KEYCAP_CLASS =
  'inline-flex items-center justify-center min-w-[1.375rem] px-1 py-0.5 rounded border font-mono leading-none bg-[var(--color-bg-primary)]';

export interface RulesModalProps {
  show: boolean;
  onClose: () => void;
}

/**
 * Render a modal overlay presenting the Finnish game rules.
 */
export function RulesModal({ show, onClose }: RulesModalProps): React.JSX.Element {
  return (
    <ModalShell
      show={show}
      title="Pelin säännöt"
      titleId="rules-modal-title"
      onClose={onClose}
      headerMeta={<NextPuzzleCountdown active={show} />}
    >
      <div className="text-sm space-y-3.5" style={{ color: 'var(--color-text-secondary)' }}>
        <p style={{ color: 'var(--color-text-primary)' }}>
          Tavoitteenasi on löytää mahdollisimman monta sanaa seitsemästä annetusta kirjaimesta.
        </p>

        <div
          className="rounded-xl p-3 space-y-2"
          style={{ backgroundColor: 'var(--color-bg-secondary)' }}
        >
          <div
            className="font-semibold text-xs uppercase tracking-wider mb-1"
            style={{ color: 'var(--color-text-primary)' }}
          >
            Säännöt
          </div>
          <ul className="space-y-1.5 pl-0 m-0 list-none">
            <li className="flex items-start gap-2 text-xs">
              <span className="h-4 flex items-center shrink-0">
                <CheckIcon size={14} style={{ color: 'var(--color-accent)' }} />
              </span>
              <span>
                Sanan täytyy sisältää{' '}
                <span className="font-semibold" style={{ color: 'var(--color-accent)' }}>
                  keskimmäinen kirjain.
                </span>
              </span>
            </li>
            <li className="flex items-start gap-2 text-xs">
              <span className="h-4 flex items-center shrink-0">
                <CheckIcon size={14} style={{ color: 'var(--color-accent)' }} />
              </span>
              <span>Sanan pituus on vähintään 4 kirjainta.</span>
            </li>
            <li className="flex items-start gap-2 text-xs">
              <span className="h-4 flex items-center shrink-0">
                <CheckIcon size={14} style={{ color: 'var(--color-accent)' }} />
              </span>
              <span>Samaa kirjainta voi käyttää useasti.</span>
            </li>
            <li className="flex items-start gap-2 text-xs">
              <span className="h-4 flex items-center shrink-0">
                <CheckIcon size={14} style={{ color: 'var(--color-accent)' }} />
              </span>
              <span>
                Sanan täytyy löytyä Kotuksen sanalistasta perusmuodossa (
                <a
                  href="https://kotus.fi/sanakirjat/kielitoimiston-sanakirja/nykysuomen-sana-aineistot/nykysuomen-sanalista"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    color: 'var(--color-accent)',
                    textDecoration: 'underline',
                  }}
                >
                  Kotus
                </a>
                ).
              </span>
            </li>
          </ul>
        </div>

        <div
          className="rounded-xl p-3 space-y-2"
          style={{ backgroundColor: 'var(--color-bg-secondary)' }}
        >
          <div
            className="font-semibold text-xs uppercase tracking-wider mb-1"
            style={{ color: 'var(--color-text-primary)' }}
          >
            Pisteytys
          </div>
          <ul className="space-y-1.5 pl-0 m-0 list-none">
            <li className="flex items-start gap-2 text-xs">
              <span className="h-4 flex items-center shrink-0">
                <SparklesIcon size={14} style={{ color: 'var(--color-accent)' }} />
              </span>
              <span>4-kirjaiminen sana: 1 piste</span>
            </li>
            <li className="flex items-start gap-2 text-xs">
              <span className="h-4 flex items-center shrink-0">
                <SparklesIcon size={14} style={{ color: 'var(--color-accent)' }} />
              </span>
              <span>Pidempi sana: 1 piste jokaisesta kirjaimesta</span>
            </li>
            <li className="flex items-start gap-2 text-xs">
              <span className="h-4 flex items-center shrink-0">
                <SparklesIcon size={14} style={{ color: 'var(--color-accent)' }} />
              </span>
              <span>Pangrammi (sisältää kaikki 7 kirjainta): +7 lisäpistettä</span>
            </li>
          </ul>
        </div>

        <div
          className="rounded-xl p-3 space-y-2"
          style={{ backgroundColor: 'var(--color-bg-secondary)' }}
        >
          <div
            className="font-semibold text-xs uppercase tracking-wider mb-1"
            style={{ color: 'var(--color-text-primary)' }}
          >
            Avut
          </div>
          <ul className="space-y-1.5 pl-0 m-0 list-none">
            <li className="flex items-start gap-2 text-xs">
              <span className="h-4 flex items-center shrink-0">
                <CircleHelpIcon size={14} style={{ color: 'var(--color-accent)' }} />
              </span>
              <span>
                <span className="font-semibold" style={{ color: 'var(--color-text-primary)' }}>
                  Matriisi:
                </span>{' '}
                sanojen määrä alkukirjaimittain ja pituudet alkukirjaimittain.
              </span>
            </li>
            <li className="flex items-start gap-2 text-xs">
              <span className="h-4 flex items-center shrink-0">
                <CircleHelpIcon size={14} style={{ color: 'var(--color-accent)' }} />
              </span>
              <span>
                <span className="font-semibold" style={{ color: 'var(--color-text-primary)' }}>
                  Vihjeet:
                </span>{' '}
                erikseen avattavat osiot pangrammeille (alkukirjaimet ja pituudet), alkupareille (7
                yleisintä jäljellä olevaa alkuparia) sekä sananpäätteille (7 yleisintä jäljellä
                olevaa päätettä).
              </span>
            </li>
          </ul>
        </div>

        <div
          className="rounded-xl p-3 space-y-2"
          style={{ backgroundColor: 'var(--color-bg-secondary)' }}
        >
          <div
            className="font-semibold text-xs uppercase tracking-wider mb-1"
            style={{ color: 'var(--color-text-primary)' }}
          >
            Yhdyssanat
          </div>
          <p className="text-xs m-0 leading-relaxed">
            Sanalista sisältää myös yhdyssanoja. Yhdysviivallisen sanan voi kirjoittaa joko viivalla
            tai ilman. Esimerkiksi{' '}
            <span
              className="font-mono bg-[var(--color-bg-primary)] px-1 py-0.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
            >
              palo-ovi
            </span>{' '}
            tai{' '}
            <span
              className="font-mono bg-[var(--color-bg-primary)] px-1 py-0.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
            >
              paloovi
            </span>{' '}
            ovat molemmat hyväksyttäviä.
          </p>
        </div>

        <div
          className="rounded-xl p-3 space-y-2"
          style={{ backgroundColor: 'var(--color-bg-secondary)' }}
        >
          <div
            className="font-semibold text-xs uppercase tracking-wider mb-1"
            style={{ color: 'var(--color-text-primary)' }}
          >
            Pelaa näppäimistöllä
          </div>
          <ul className="space-y-1.5 pl-0 m-0 list-none text-xs leading-relaxed">
            <li>Kirjoita kirjaimia suoraan näppäimistöllä.</li>
            <li>
              <kbd
                aria-label="Enter"
                className={KEYCAP_CLASS}
                style={{ borderColor: 'var(--color-border)' }}
              >
                ↵
              </kbd>{' '}
              lähettää sanan ja{' '}
              <kbd
                aria-label="Välilyönti"
                className={KEYCAP_CLASS}
                style={{ borderColor: 'var(--color-border)' }}
              >
                ␣
              </kbd>{' '}
              sekoittaa kirjaimet.
            </li>
            <li>
              <kbd
                aria-label="Askelpalautin"
                className={KEYCAP_CLASS}
                style={{ borderColor: 'var(--color-border)' }}
              >
                ⌫
              </kbd>{' '}
              poistaa kirjaimen;{' '}
              <kbd className={KEYCAP_CLASS} style={{ borderColor: 'var(--color-border)' }}>
                Ctrl
              </kbd>
              /
              <kbd
                aria-label="Command"
                className={KEYCAP_CLASS}
                style={{ borderColor: 'var(--color-border)' }}
              >
                ⌘
              </kbd>{' '}
              +{' '}
              <kbd
                aria-label="Askelpalautin"
                className={KEYCAP_CLASS}
                style={{ borderColor: 'var(--color-border)' }}
              >
                ⌫
              </kbd>{' '}
              tai pitkä Poista-painallus tyhjentää koko sanan.
            </li>
          </ul>
        </div>
      </div>
    </ModalShell>
  );
}
