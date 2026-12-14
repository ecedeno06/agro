import { Component, computed, signal, OnInit, OnDestroy } from '@angular/core';

/**
 * Pastilla de la barra superior, solo para superadmin: próximo cobro de la
 * suscripción de Claude (Plan Pro mensual), días que faltan y monto.
 * Si cambia el plan o la tarjeta, ajuste estas dos constantes.
 */
const DIA_COBRO = 19;
const MONTO_USD = 20;

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

@Component({
  selector: 'app-cobro-claude',
  standalone: true,
  template: `
    <a class="cobro-claude" [class.pronto]="dias() <= 3" [class.hoy]="dias() === 0"
       href="https://claude.ai/settings/billing" target="_blank" rel="noopener"
       [title]="'Cobro de Claude (Plan Pro): ' + fechaTexto() + ' · $' + monto + ' · Abrir facturación'">
      <span class="cc-ico" aria-hidden="true">✳</span>
      <span class="cc-txt">Claude {{ fechaTexto() }}</span>
      <span class="cc-dias">{{ diasTexto() }}</span>
      <span class="cc-monto">\${{ monto }}</span>
    </a>
  `,
  styles: [`
    .cobro-claude {
      display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 10px;
      border-radius: 999px; border: 1px solid rgba(217, 119, 87, 0.55); background: rgba(217, 119, 87, 0.12);
      color: #d97757; font-size: 12.5px; font-weight: 700; white-space: nowrap; text-decoration: none;
    }
    .cobro-claude:hover { background: rgba(217, 119, 87, 0.22); }
    .cobro-claude.pronto { border-color: #f59e0b; background: rgba(245, 158, 11, 0.16); color: #f59e0b; }
    .cobro-claude.hoy { border-color: #ef4444; background: rgba(239, 68, 68, 0.16); color: #ef4444; }
    .cc-dias { padding: 2px 7px; border-radius: 999px; background: rgba(0, 0, 0, 0.18); }
    .cc-monto { font-weight: 800; }
    @media (max-width: 900px) { .cc-txt { display: none; } }
  `],
})
export class CobroClaudeComponent implements OnInit, OnDestroy {
  readonly monto = MONTO_USD.toFixed(2);
  private readonly hoy = signal(this.inicioDelDia(new Date()));
  private timer?: ReturnType<typeof setInterval>;

  readonly proximoCobro = computed(() => {
    const h = this.hoy();
    const enMes = (anio: number, mes: number) => {
      const ultimo = new Date(anio, mes + 1, 0).getDate();
      return new Date(anio, mes, Math.min(DIA_COBRO, ultimo));
    };
    const este = enMes(h.getFullYear(), h.getMonth());
    return este >= h ? este : enMes(h.getFullYear(), h.getMonth() + 1);
  });

  readonly dias = computed(() => Math.round((this.proximoCobro().getTime() - this.hoy().getTime()) / 86400000));

  readonly fechaTexto = computed(() => {
    const f = this.proximoCobro();
    return `${f.getDate()} ${MESES[f.getMonth()]}`;
  });

  readonly diasTexto = computed(() => {
    const d = this.dias();
    return d === 0 ? 'hoy' : d === 1 ? 'mañana' : `faltan ${d} días`;
  });

  ngOnInit(): void {
    // Recalcula cada hora por si la pestaña queda abierta de un día para otro.
    this.timer = setInterval(() => this.hoy.set(this.inicioDelDia(new Date())), 3600000);
  }

  ngOnDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private inicioDelDia(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
}
