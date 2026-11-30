import { ChevronDownIcon, ShieldIcon } from '../gameplay/icons.js';

/**
 * Collapsible privacy and data management disclosure tile for SettingsModal using native `<details>`.
 * Informs users about GDPR data controller info, transit logging in Resend,
 * localStorage usage, and erasure rights.
 */
export function PrivacySection(): React.JSX.Element {
  return (
    <details
      className="group rounded-lg border"
      style={{
        backgroundColor: 'var(--color-bg-primary)',
        borderColor: 'var(--color-border)',
      }}
    >
      <summary
        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg cursor-pointer text-left list-none [&::-webkit-details-marker]:hidden focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
        style={{
          color: 'var(--color-text-primary)',
        }}
      >
        <span className="flex items-center gap-2 min-w-0">
          <ShieldIcon size={14} className="shrink-0" style={{ color: 'var(--color-accent)' }} />
          <span className="text-xs font-medium truncate">Tietosuoja ja evästeet</span>
        </span>
        <ChevronDownIcon
          size={14}
          strokeWidth={2.5}
          className="shrink-0 transition-transform duration-150 group-open:rotate-180"
          style={{
            color: 'var(--color-text-tertiary)',
          }}
        />
      </summary>

      <div
        className="px-3 pb-3 pt-2.5 space-y-2.5 text-[11px] leading-relaxed border-t"
        style={{
          borderColor: 'var(--color-border)',
          color: 'var(--color-text-secondary)',
        }}
      >
        <div>
          <h3
            className="font-semibold m-0 text-[11.5px]"
            style={{ color: 'var(--color-text-primary)' }}
          >
            Rekisterinpitäjä ja tarkoitus
          </h3>
          <p className="m-0 mt-0.5">
            Sanakenno on voittoa tavoittelematon avoimen lähdekoodin sanapeli. Tietoja käsitellään
            ainoastaan pelitilanteen tallentamiseen ja synkronoimiseen laitteidesi välillä.
          </p>
        </div>

        <div>
          <h3
            className="font-semibold m-0 text-[11.5px]"
            style={{ color: 'var(--color-text-primary)' }}
          >
            Sähköpostit ja Resend-palvelu
          </h3>
          <p className="m-0 mt-0.5">
            Jos pyydät yhdistämislinkin sähköpostiisi, osoite välitetään Resend-sähköpostipalvelun
            kautta. Sähköpostiosoitteita ei tallenneta Sanakennon tietokantaan. Resend säilyttää
            viestin sisällön ja tekniset lähetyslokit enintään 30 päivää toimituksen varmistusta ja
            vikatilanteiden selvitystä varten, minkä jälkeen tiedot poistetaan automaattisesti.{' '}
            <a
              href="https://resend.com/legal/privacy-policy"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:opacity-80"
              style={{ color: 'var(--color-accent)' }}
            >
              Resendin tietosuojaseloste
            </a>
            .
          </p>
        </div>

        <div>
          <h3
            className="font-semibold m-0 text-[11.5px]"
            style={{ color: 'var(--color-text-primary)' }}
          >
            Selaimen paikallinen muisti (localStorage)
          </h3>
          <p className="m-0 mt-0.5">
            Pelin edistyminen, sanalöydöt, tilastot ja ulkoasuasetukset tallennetaan selaimesi
            paikalliseen muistiin (localStorage). Sivusto ei käytä markkinointi- tai
            seurantaevästeitä.
          </p>
        </div>

        <div>
          <h3
            className="font-semibold m-0 text-[11.5px]"
            style={{ color: 'var(--color-text-primary)' }}
          >
            Tietojen poisto ja omat oikeutesi
          </h3>
          <p className="m-0 mt-0.5">
            Voit milloin tahansa poistaa kaikki paikalliset tietosi käyttämällä synkronointivalikon
            toimintoa &quot;Nollaa tämän laitteen pelitiedot&quot; tai tyhjentämällä selaimesi
            sivustokohtaiset tiedot.
          </p>
        </div>
      </div>
    </details>
  );
}
