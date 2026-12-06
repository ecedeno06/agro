import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NavigationService } from '../services/navigation.service';
import { GuiaService } from './guia.service';
import { TODOS_LOS_PASOS } from './guia-pasos';

const CLAVE_OCULTA = 'agro_guia_tarjeta_oculta';

/**
 * Tarjeta de bienvenida en Monitoreo: invita a seguir la Guía del asociado mientras
 * falten pasos principales. Se puede ocultar (queda oculta en este navegador).
 */
@Component({
  selector: 'app-tarjeta-guia',
  standalone: true,
  imports: [RouterLink],
  template: `
    @if (visible()) {
      <section class="tg" aria-label="Guía del asociado">
        <span class="tg-icono" aria-hidden="true">🧭</span>
        <div class="tg-txt">
          <strong>{{ svc.avance().hechos === 0 ? '¡Bienvenido a AgroAzuero!' : 'Siga configurando su cuenta' }}</strong>
          <span>Lleva {{ svc.avance().hechos }} de {{ svc.avance().total }} pasos principales.
            @if (siguiente(); as s) { Siguiente: <b>{{ s }}</b>. }</span>
          <div class="tg-barra"><div [style.width.%]="svc.avance().pct"></div></div>
        </div>
        <a class="tg-btn" routerLink="/dashboard/guia">Ver la guía paso a paso</a>
        <button type="button" class="tg-x" (click)="ocultar()" title="Ocultar esta tarjeta" aria-label="Ocultar esta tarjeta">✕</button>
      </section>
    }
  `,
  styles: [`
    .tg { display: flex; align-items: center; gap: 14px; margin: 0 0 18px; padding: 14px 16px; border-radius: 14px;
      border: 1px solid var(--brand-600); background: linear-gradient(90deg, rgba(13, 148, 136, 0.12), var(--surface-color)); color: var(--text-main); }
    .tg-icono { font-size: 30px; }
    .tg-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; font-size: 0.88rem; span { color: var(--text-muted); } }
    .tg-barra { height: 6px; max-width: 360px; border-radius: 4px; background: rgba(148, 163, 184, 0.25); overflow: hidden; margin-top: 4px;
      div { height: 100%; background: var(--brand-600); } }
    .tg-btn { flex: none; padding: 0.55rem 1rem; border-radius: 0.6rem; background: var(--brand-600); color: #fff; font-weight: 700; font-size: 0.86rem; text-decoration: none; }
    .tg-x { flex: none; border: none; background: none; color: var(--text-muted); font-size: 16px; cursor: pointer; padding: 4px; }
    @media (max-width: 700px) { .tg { flex-wrap: wrap; } .tg-btn { width: 100%; text-align: center; } }
  `]
})
export class TarjetaGuiaComponent implements OnInit {
  readonly svc = inject(GuiaService);
  private readonly nav = inject(NavigationService);
  private readonly oculta = signal(localStorage.getItem(CLAVE_OCULTA) === '1');
  readonly visible = computed(() =>
    !this.oculta() && this.svc.cargado() && this.nav.hasPermission('/guia', 'ver') && this.svc.avance().pct < 100);
  readonly siguiente = computed(() => {
    const p = this.svc.progreso();
    return TODOS_LOS_PASOS.find(x => x.hecho && !x.opcional && !p[x.hecho])?.titulo ?? null;
  });

  ngOnInit(): void { if (!this.oculta()) this.svc.cargar(); }
  ocultar(): void { localStorage.setItem(CLAVE_OCULTA, '1'); this.oculta.set(true); }
}
