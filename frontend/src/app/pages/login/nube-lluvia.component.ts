import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Nube con lluvia animada sobre la imagen del login, en los tonos de la ilustración
 * (verde azulado y cian con brillo). Solo decorativa: no recibe clics ni la lee el
 * lector de pantalla. Con "reducir movimiento" queda quieta.
 */
@Component({
  selector: 'app-nube-lluvia',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `
    <svg viewBox="0 0 200 190" fill="none">
      <defs>
        <linearGradient id="nl-cuerpo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#5eead4" stop-opacity=".34" />
          <stop offset="1" stop-color="#0f766e" stop-opacity=".12" />
        </linearGradient>
        <linearGradient id="nl-gota" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#67e8f9" stop-opacity="0" />
          <stop offset="1" stop-color="#cffafe" />
        </linearGradient>
        <filter id="nl-brillo" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.4" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      <!-- Charcos que se abren donde cae la lluvia -->
      <g class="charcos" stroke="#99f6e4" stroke-width="1.4">
        <ellipse cx="78" cy="176" rx="14" ry="3.5" />
        <ellipse cx="118" cy="180" rx="14" ry="3.5" />
        <ellipse cx="98" cy="172" rx="14" ry="3.5" />
      </g>

      <!-- Lluvia -->
      <g class="lluvia" stroke="url(#nl-gota)" stroke-width="2.2" filter="url(#nl-brillo)" stroke-linecap="round">
        <line x1="62" y1="74" x2="58" y2="96" style="--d:0s" />
        <line x1="76" y1="74" x2="72" y2="96" style="--d:-.55s" />
        <line x1="90" y1="74" x2="86" y2="96" style="--d:-.2s" />
        <line x1="104" y1="74" x2="100" y2="96" style="--d:-.8s" />
        <line x1="118" y1="74" x2="114" y2="96" style="--d:-.35s" />
        <line x1="132" y1="74" x2="128" y2="96" style="--d:-.95s" />
        <line x1="69" y1="74" x2="65" y2="96" style="--d:-1.1s" />
        <line x1="97" y1="74" x2="93" y2="96" style="--d:-.65s" />
        <line x1="125" y1="74" x2="121" y2="96" style="--d:-1.25s" />
        <line x1="111" y1="74" x2="107" y2="96" style="--d:-.1s" />
      </g>

      <!-- Nube: cuerpo translúcido con borde que brilla, como los paneles de la ilustración -->
      <g class="nube" filter="url(#nl-brillo)">
        <path d="M52 72h96a22 22 0 0 0 0-44 30 30 0 0 0-56-12 24 24 0 0 0-40 14 21 21 0 0 0 0 42z"
              fill="url(#nl-cuerpo)" stroke="#5eead4" stroke-width="1.6" stroke-linejoin="round" />
        <path class="destello" d="M64 40a14 14 0 0 1 18-8" stroke="#ccfbf1" stroke-width="1.4" stroke-linecap="round" />
      </g>
    </svg>
  `,
  styles: [`
    :host { position: absolute; left: 23%; top: 40%; width: 18%; min-width: 7.5rem; pointer-events: none; z-index: 1; }
    svg { display: block; width: 100%; height: auto; overflow: visible; }
    .nube { animation: flotar 6s ease-in-out infinite; }
    .destello { animation: brillar 3.2s ease-in-out infinite; }
    .lluvia line { opacity: 0; animation: caer 1.4s linear infinite; animation-delay: var(--d); }
    .charcos ellipse { opacity: 0; transform-box: fill-box; transform-origin: center; animation: charco 1.4s ease-out infinite; }
    .charcos ellipse:nth-child(2) { animation-delay: -.5s; }
    .charcos ellipse:nth-child(3) { animation-delay: -.95s; }

    @keyframes flotar { 0%, 100% { transform: translate(0, 0); } 50% { transform: translate(5px, -4px); } }
    @keyframes brillar { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
    @keyframes caer {
      0% { transform: translate(0, 0); opacity: 0; }
      15% { opacity: .95; }
      85% { opacity: .8; }
      100% { transform: translate(-14px, 82px); opacity: 0; }
    }
    @keyframes charco { 0% { transform: scale(.2); opacity: .8; } 100% { transform: scale(1.3); opacity: 0; } }

    @media (prefers-reduced-motion: reduce) {
      .nube, .destello, .charcos ellipse { animation: none; }
      .lluvia line { animation: none; opacity: .7; }
      .lluvia line:nth-child(odd) { transform: translate(-6px, 34px); }
    }
  `]
})
export class NubeLluviaComponent {}
