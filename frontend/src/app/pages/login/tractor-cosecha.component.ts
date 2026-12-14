import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Tractor cosechando sobre el campo de la derecha de la imagen del login.
 * Va y viene por dos surcos, deja la franja cortada detrás y suelta paja.
 * Colores de la imagen (verde azulado y cian). Solo decorativo: no recibe
 * clics ni lo lee el lector de pantalla. Con "reducir movimiento" queda quieto.
 */
@Component({
  selector: 'app-tractor-cosecha',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `
    <div class="franja fa"></div>
    <div class="franja fb"></div>
    <div class="tractor">
      <div class="giro">
        <span class="paja k1"></span><span class="paja k2"></span><span class="paja k3"></span>
        <svg viewBox="0 0 46 28">
          <ellipse class="sombra" cx="22" cy="25.6" rx="18" ry="2" />
          <!-- tubo de descarga -->
          <path class="tubo" d="M14 9 L4 4.5" />
          <!-- cuerpo -->
          <path class="cuerpo" d="M6 10h22l3 4v7H6z" />
          <rect class="franja-cuerpo" x="6" y="15" width="25" height="1.6" />
          <!-- cabina -->
          <path class="cabina" d="M17 3.5h8.5l2 6.5H17z" />
          <path class="vidrio" d="M18.6 4.8h6l1.3 4.2h-7.3z" />
          <circle class="baliza" cx="21" cy="2.6" r="1.1" />
          <!-- cabezal (corte) con molinete que gira -->
          <rect class="cabezal" x="33" y="17" width="10" height="5" rx="1" />
          <path class="brazo" d="M30 15 L36 18" />
          <g class="molinete">
            <circle class="eje" cx="38" cy="16" r="4.2" />
            <path class="aspa" d="M38 11.8v8.4M33.8 16h8.4M35 13l6 6M41 13l-6 6" />
          </g>
          <!-- ruedas -->
          <g class="rueda r-grande"><circle cx="12" cy="20.5" r="5" /><path d="M12 15.5v10M7 20.5h10" /></g>
          <g class="rueda r-chica"><circle cx="27" cy="22" r="3.4" /><path d="M27 18.6v6.8M23.6 22h6.8" /></g>
          <!-- luz delantera -->
          <path class="haz" d="M31 12 L46 8 L46 16 Z" />
        </svg>
      </div>
    </div>
  `,
  styles: [`
    /* Campo de surcos verde azulado bajo el río (coordenadas de la imagen); inclinado como sus surcos. */
    :host { position: absolute; left: 55.3%; top: 74.5%; width: 14%; height: 7%;
            transform: rotate(9deg); pointer-events: none; z-index: 1; }

    .franja { position: absolute; left: 4%; width: 82%; height: 16%; border-radius: 3px;
              background: repeating-linear-gradient(90deg, rgba(4, 47, 46, .78) 0 3px, rgba(19, 78, 74, .7) 3px 5px);
              box-shadow: 0 0 4px rgba(94, 234, 212, .35); transform: scaleX(0); }
    .fa { top: 30%; transform-origin: left center;  animation: cortarA 20s linear infinite; }
    .fb { top: 66%; transform-origin: right center; animation: cortarB 20s linear infinite; }

    .tractor { position: absolute; width: 34%; min-width: 22px; animation: recorrer 20s linear infinite; }
    .giro { position: relative; animation: voltear 20s step-end infinite; }
    svg { display: block; width: 100%; height: auto; overflow: visible;
          filter: drop-shadow(0 0 2.5px rgba(94, 234, 212, .55)); }

    .sombra { fill: rgba(2, 44, 34, .5); }
    .cuerpo { fill: #0f766e; stroke: #5eead4; stroke-width: .7; }
    .franja-cuerpo { fill: #22d3ee; opacity: .85; }
    .cabina { fill: #115e59; stroke: #5eead4; stroke-width: .6; }
    .vidrio { fill: #a5f3fc; opacity: .85; }
    .baliza { fill: #fbbf24; animation: titilar 1s steps(2) infinite; }
    .tubo { stroke: #5eead4; stroke-width: 1.6; stroke-linecap: round; fill: none; }
    .cabezal { fill: #14b8a6; stroke: #99f6e4; stroke-width: .5; }
    .brazo { stroke: #5eead4; stroke-width: 1.2; stroke-linecap: round; }
    .eje { fill: rgba(20, 184, 166, .25); stroke: #99f6e4; stroke-width: .6; }
    .aspa { stroke: #99f6e4; stroke-width: .7; stroke-linecap: round; fill: none; }
    .rueda circle { fill: #0f172a; stroke: #5eead4; stroke-width: 1; }
    .rueda path { stroke: #5eead4; stroke-width: .6; }
    .haz { fill: rgba(165, 243, 252, .22); }

    .molinete { transform-box: fill-box; transform-origin: center; animation: girar 1.1s linear infinite; }
    .rueda { transform-box: fill-box; transform-origin: center; animation: girar 1.6s linear infinite; }

    /* Paja que sale por detrás y se desvanece */
    .paja { position: absolute; left: 4%; top: 22%; width: 3px; height: 3px; border-radius: 50%;
            background: #99f6e4; box-shadow: 0 0 3px #5eead4; opacity: 0; animation: soltar 1.4s ease-out infinite; }
    .k2 { animation-delay: .45s; top: 30%; }
    .k3 { animation-delay: .9s;  top: 16%; }

    /* Ida por el surco de arriba, vuelta, regreso por el de abajo y vuelta. */
    @keyframes recorrer {
      0%   { left: 0%;  top: 12%; }
      42%  { left: 66%; top: 12%; }
      50%  { left: 66%; top: 48%; }
      92%  { left: 0%;  top: 48%; }
      100% { left: 0%;  top: 12%; }
    }
    @keyframes voltear {
      0%  { transform: scaleX(1); }
      46% { transform: scaleX(-1); }
      96% { transform: scaleX(1); }
    }
    @keyframes cortarA {
      0%   { transform: scaleX(0); opacity: 1; }
      42%  { transform: scaleX(1); opacity: 1; }
      88%  { transform: scaleX(1); opacity: 1; }
      98%  { transform: scaleX(1); opacity: 0; }
      100% { transform: scaleX(0); opacity: 0; }
    }
    @keyframes cortarB {
      0%, 50% { transform: scaleX(0); opacity: 1; }
      92%  { transform: scaleX(1); opacity: 1; }
      98%  { transform: scaleX(1); opacity: 0; }
      100% { transform: scaleX(0); opacity: 0; }
    }
    @keyframes girar { to { transform: rotate(360deg); } }
    @keyframes titilar { 50% { opacity: .2; } }
    @keyframes soltar {
      0%   { opacity: .9; transform: translate(0, 0) scale(1); }
      100% { opacity: 0;  transform: translate(-10px, -9px) scale(.4); }
    }

    @media (prefers-reduced-motion: reduce) {
      .tractor, .giro, .franja, .molinete, .rueda, .baliza, .paja { animation: none; }
      .tractor { left: 40%; top: 12%; }
      .fa { transform: scaleX(.5); }
      .paja { display: none; }
    }
  `]
})
export class TractorCosechaComponent {}
