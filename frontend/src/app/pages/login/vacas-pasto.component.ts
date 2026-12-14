import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

/**
 * Vaquitas que caminan y pastan sobre el potrero de la imagen del login.
 * Solo decorativas: no reciben clics ni las lee el lector de pantalla.
 * Con "reducir movimiento" quedan quietas.
 */
@Component({
  selector: 'app-vacas-pasto',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[class.rio]': "lugar === 'rio'" },
  template: `
    @for (v of vacas; track v) {
      <div class="vaca {{ v }}">
        <div class="giro">
          <svg viewBox="0 0 40 28">
            <ellipse class="sombra" cx="20" cy="25.5" rx="13" ry="1.8" />
            <path class="cola" d="M8.5 11c-2.2 1.2-2.6 4.6-2.2 8" />
            <rect class="pata p1" x="10" y="16" width="2.4" height="9" rx="1" />
            <rect class="pata p2" x="13.4" y="16" width="2.4" height="9" rx="1" />
            <rect class="pata p2" x="24" y="16" width="2.4" height="9" rx="1" />
            <rect class="pata p1" x="27.4" y="16" width="2.4" height="9" rx="1" />
            <rect class="cuerpo" x="7.5" y="7" width="24" height="12" rx="5.5" />
            <path class="mancha" d="M12 7.4h6.5c.6 2.6-.6 5.4-3.6 5.8-2.2.3-3.9-1-4.6-2.8.3-1.3 1-2.4 1.7-3z" />
            <ellipse class="mancha" cx="25" cy="14" rx="3.2" ry="2.4" />
            <g class="cabeza">
              <ellipse class="cuerpo" cx="34" cy="9.5" rx="4.2" ry="3.6" />
              <ellipse class="oreja" cx="31.2" cy="6.6" rx="1.9" ry="1" />
              <ellipse class="hocico" cx="37" cy="11.6" rx="2.2" ry="1.7" />
              <circle class="ojo" cx="34.6" cy="8.4" r=".6" />
            </g>
          </svg>
        </div>
      </div>
    }
  `,
  styles: [`
    :host { position: absolute; left: 17%; top: 69%; width: 16%; height: 13%; pointer-events: none; z-index: 1; }
    /* Potrero junto al río, a la derecha: más lejos, así que las vacas se ven más pequeñas. */
    :host(.rio) { left: 69.5%; top: 57.5%; width: 8%; height: 5.5%; }

    .vaca { position: absolute; width: 15%; min-width: 14px; }
    .vaca svg { display: block; width: 100%; height: auto; overflow: visible;
                filter: drop-shadow(0 0 2px rgba(94, 234, 212, .45)); }

    .v1 { top: 8%;  --w: 15s; --d: 0s;    }
    .v2 { top: 34%; --w: 19s; --d: -7s;   width: 17%; }
    .v3 { top: 60%; --w: 17s; --d: -12s;  width: 19%; }
    .v4 { top: 8%;  --w: 16s; --d: -3s;   width: 26%; min-width: 11px; }
    .v5 { top: 35%; --w: 21s; --d: -10s;  width: 28%; min-width: 11px; }
    .v6 { top: 64%; --w: 18s; --d: -15s;  width: 30%; min-width: 12px; }

    .cuerpo { fill: #f1f5f9; }
    .mancha { fill: #1e293b; }
    .cafe .cuerpo { fill: #b45309; }
    .cafe .mancha { fill: #fef3c7; }
    .oreja { fill: #cbd5e1; }
    .cafe .oreja { fill: #92400e; }
    .hocico { fill: #fda4af; }
    .ojo { fill: #0f172a; }
    .pata { fill: #475569; }
    .cola { stroke: #475569; stroke-width: 1.3; fill: none; stroke-linecap: round; }
    .sombra { fill: rgba(2, 44, 34, .45); }

    /* Camina a un lado, pasta, regresa y vuelve a pastar. */
    .vaca { animation: andar var(--w) ease-in-out infinite; animation-delay: var(--d); }
    .giro { animation: voltear var(--w) step-end infinite; animation-delay: var(--d); }
    .cabeza { transform-box: view-box; transform-origin: 31px 10px; animation: pastar var(--w) ease-in-out infinite; animation-delay: var(--d); }
    .pata { transform-box: fill-box; transform-origin: top center; animation: paso .6s ease-in-out infinite alternate; }
    .p2 { animation-direction: alternate-reverse; }
    .cola { transform-box: fill-box; transform-origin: top center; animation: colear 2.4s ease-in-out infinite; }

    @keyframes andar {
      0%   { left: 0%; }
      35%  { left: 70%; }
      50%  { left: 70%; }
      85%  { left: 0%; }
      100% { left: 0%; }
    }
    @keyframes voltear {
      0%  { transform: scaleX(1); }
      42% { transform: scaleX(-1); }
      92% { transform: scaleX(1); }
    }
    @keyframes pastar {
      0%, 33%, 52%, 83%, 100% { transform: rotate(0deg); }
      37%, 48%, 87%, 98% { transform: rotate(32deg); }
      42%, 92% { transform: rotate(24deg); }
    }
    @keyframes paso { from { transform: rotate(-14deg); } to { transform: rotate(14deg); } }
    @keyframes colear { 0%, 100% { transform: rotate(0deg); } 50% { transform: rotate(18deg); } }

    @media (prefers-reduced-motion: reduce) {
      .vaca, .giro, .cabeza, .pata, .cola { animation: none; }
      .v1, .v4 { left: 10%; } .v2, .v5 { left: 45%; } .v3, .v6 { left: 70%; }
    }
  `]
})
export class VacasPastoComponent {
  /** Qué potrero de la imagen: el de abajo a la izquierda o el que está junto al río. */
  @Input() lugar: 'potrero' | 'rio' = 'potrero';

  get vacas(): string[] {
    return this.lugar === 'rio' ? ['v4 cafe', 'v5', 'v6'] : ['v1', 'v2 cafe', 'v3'];
  }
}
