import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { environment } from '../../../environments/environment';

interface Aviso {
  id: number;
  tipo: string;
  titulo: string;
  mensaje: string | null;
  enlace: string | null;
  leida_en: string | null;
  creado_en: string;
}

const ICONO_TIPO: Record<string, string> = { anuncio: '📢', cuota: '💳', venta: '🤝', ganado: '🐄', sistema: '🔔' };
const EMOJI_INICIAL = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)\s*/u;
const CADA_MS = 60_000;

/**
 * Campana de avisos del usuario de la sesión (solo los suyos).
 * Badge de no leídas (se actualiza cada 60 s con la pestaña visible), lista desplegable,
 * "Marcar todas como leídas" y, al tocar un aviso, lo marca leído y abre su pantalla.
 */
@Component({
  selector: 'app-campana',
  standalone: true,
  template: `
    <div class="campana">
      <button class="topbar-btn campana-btn" type="button" (click)="alternar($event)"
              [attr.aria-expanded]="abierta()" [title]="noLeidas() ? noLeidas() + ' aviso(s) sin leer' : 'Notificaciones'"
              aria-label="Notificaciones">
        <svg fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
          <path d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" stroke-linecap="round" stroke-linejoin="round"></path>
        </svg>
        @if (noLeidas() > 0) {
          <span class="campana-badge">{{ noLeidas() > 99 ? '99+' : noLeidas() }}</span>
        }
      </button>

      @if (abierta()) {
        <div class="campana-panel" role="dialog" aria-label="Avisos" (click)="$event.stopPropagation()">
          <header class="campana-cab">
            <strong>Avisos</strong>
            @if (noLeidas() > 0) {
              <button type="button" class="campana-link" (click)="marcarTodas()">Marcar todas como leídas</button>
            }
          </header>

          <div class="campana-lista">
            @if (cargando() && !avisos().length) {
              <p class="campana-vacia">Cargando…</p>
            } @else if (!avisos().length) {
              <div class="campana-vacia">
                <span class="campana-vacia-ico">🔔</span>
                <p>No tiene avisos todavía.</p>
                <small>Aquí verá los anuncios de su capítulo y los movimientos de sus cuotas.</small>
              </div>
            } @else {
              @for (a of vista(); track a.id) {
                <button type="button" class="campana-item" [class.no-leida]="!a.leida_en" (click)="abrir(a)">
                  <span class="campana-ico" aria-hidden="true">{{ a.icono }}</span>
                  <span class="campana-txt">
                    <span class="campana-titulo">{{ a.texto }}</span>
                    @if (a.mensaje) { <span class="campana-msg">{{ a.mensaje }}</span> }
                    <span class="campana-hace">{{ a.hace }}</span>
                  </span>
                  @if (!a.leida_en) { <span class="campana-punto" aria-label="Sin leer"></span> }
                </button>
              }
            }
          </div>
          <footer class="campana-pie">
            <button type="button" class="campana-link" (click)="probar()" [disabled]="probando()">📱 Enviar aviso de prueba a mis teléfonos</button>
            @if (mensajePrueba()) { <small class="campana-prueba">{{ mensajePrueba() }}</small> }
          </footer>
        </div>
      }
    </div>
  `,
  styles: [`
    :host { display: inline-flex; }
    .campana { position: relative; display: inline-flex; }
    .campana-btn {
      position: relative; display: inline-flex; align-items: center; justify-content: center;
      padding: .5rem; border: none; border-radius: .75rem; background: transparent;
      color: var(--text-muted); cursor: pointer; transition: color .15s ease, background .15s ease;
    }
    .campana-btn svg { width: 1.25rem; height: 1.25rem; }
    .campana-btn:hover, .campana-btn[aria-expanded="true"] { color: var(--text-main); background: var(--surface-raised); }
    .campana-btn:focus { outline: none; }
    .campana-btn:focus-visible { outline: 2px solid var(--brand-600); outline-offset: 2px; }
    .campana-badge {
      position: absolute; top: .15rem; right: .1rem; min-width: 1.1rem; height: 1.1rem; padding: 0 .3rem;
      border-radius: 999px; background: #dc2626; color: #fff; font-size: .68rem; font-weight: 700; line-height: 1.1rem;
      text-align: center; box-shadow: 0 0 0 2px var(--surface-color);
    }
    .campana-panel {
      position: absolute; top: calc(100% + .5rem); right: 0; z-index: 1200; width: min(380px, calc(100vw - 1.5rem));
      background: var(--surface-color); color: var(--text-main); border: 1px solid var(--border-color);
      border-radius: 14px; box-shadow: 0 18px 40px rgba(0,0,0,.22); overflow: hidden;
    }
    .campana-cab {
      display: flex; align-items: center; justify-content: space-between; gap: .75rem;
      padding: .8rem 1rem; border-bottom: 1px solid var(--border-color);
    }
    .campana-cab strong { font-size: .95rem; }
    .campana-link { border: none; background: none; color: var(--brand-600); font-size: .8rem; font-weight: 600; cursor: pointer; padding: 0; }
    .campana-link:hover { text-decoration: underline; }
    .campana-lista { max-height: min(70vh, 460px); overflow-y: auto; }
    .campana-item {
      display: flex; align-items: flex-start; gap: .7rem; width: 100%; padding: .75rem 1rem; text-align: left;
      border: none; border-bottom: 1px solid var(--border-color); background: transparent; color: inherit; cursor: pointer;
      font: inherit;
    }
    .campana-item:last-child { border-bottom: none; }
    .campana-item:hover { background: var(--surface-raised); }
    .campana-item.no-leida { background: color-mix(in srgb, var(--brand-600) 7%, transparent); }
    .campana-item.no-leida:hover { background: color-mix(in srgb, var(--brand-600) 12%, transparent); }
    .campana-ico {
      flex: 0 0 2rem; height: 2rem; display: grid; place-items: center; border-radius: 10px;
      background: var(--surface-raised); font-size: 1.05rem;
    }
    .campana-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: .15rem; }
    .campana-titulo { font-size: .86rem; font-weight: 600; line-height: 1.3; }
    .campana-item:not(.no-leida) .campana-titulo { font-weight: 500; }
    .campana-msg {
      font-size: .8rem; color: var(--text-muted); line-height: 1.35;
      display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
    }
    .campana-hace { font-size: .72rem; color: var(--text-muted); }
    .campana-punto { flex: 0 0 .5rem; height: .5rem; margin-top: .4rem; border-radius: 999px; background: var(--brand-600); }
    .campana-pie { padding: .65rem 1rem; border-top: 1px solid var(--border-color); display: flex; flex-direction: column; gap: .3rem; }
    .campana-pie .campana-link { text-align: left; }
    .campana-pie .campana-link:disabled { opacity: .6; cursor: default; text-decoration: none; }
    .campana-prueba { font-size: .76rem; color: var(--text-muted); line-height: 1.35; }
    .campana-vacia { padding: 1.6rem 1.2rem; text-align: center; color: var(--text-muted); margin: 0; }
    .campana-vacia p { margin: .4rem 0 .2rem; color: var(--text-main); font-weight: 600; }
    .campana-vacia small { font-size: .78rem; }
    .campana-vacia-ico { font-size: 1.8rem; }
    @media (max-width: 640px) {
      .campana-panel { position: fixed; top: 4rem; right: .75rem; left: .75rem; width: auto; }
    }
  `],
})
export class CampanaComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);

  readonly abierta = signal(false);
  readonly cargando = signal(false);
  readonly avisos = signal<Aviso[]>([]);
  readonly noLeidas = signal(0);
  readonly probando = signal(false);
  readonly mensajePrueba = signal('');
  private readonly ahora = signal(Date.now());
  private temporizador: ReturnType<typeof setInterval> | null = null;

  readonly vista = computed(() => {
    const ahora = this.ahora();
    return this.avisos().map(a => {
      const m = a.titulo.match(EMOJI_INICIAL);
      return {
        ...a,
        icono: m ? m[1] : ICONO_TIPO[a.tipo] || '🔔',
        texto: m ? a.titulo.slice(m[0].length) : a.titulo,
        hace: hace(a.creado_en, ahora),
      };
    });
  });

  private readonly alVolver = () => { if (document.visibilityState === 'visible') this.contar(); };

  ngOnInit(): void {
    this.contar();
    this.temporizador = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      this.ahora.set(Date.now());
      this.abierta() ? this.cargar() : this.contar();
    }, CADA_MS);
    document.addEventListener('visibilitychange', this.alVolver);
  }

  ngOnDestroy(): void {
    if (this.temporizador) clearInterval(this.temporizador);
    document.removeEventListener('visibilitychange', this.alVolver);
  }

  @HostListener('document:click')
  cerrarAfuera(): void { this.abierta.set(false); }

  @HostListener('document:keydown.escape')
  cerrarEsc(): void { this.abierta.set(false); }

  alternar(ev: Event): void {
    ev.stopPropagation();
    const abrir = !this.abierta();
    this.abierta.set(abrir);
    if (abrir) { this.ahora.set(Date.now()); this.cargar(); }
  }

  async abrir(a: Aviso): Promise<void> {
    this.abierta.set(false);
    if (!a.leida_en) {
      this.avisos.update(l => l.map(x => x.id === a.id ? { ...x, leida_en: new Date().toISOString() } : x));
      this.noLeidas.update(n => Math.max(0, n - 1));
      this.api(`/notificaciones/${a.id}/leida`, 'PUT');
    }
    if (a.enlace && a.enlace.startsWith('/')) this.router.navigateByUrl(a.enlace);
  }

  async marcarTodas(): Promise<void> {
    const marca = new Date().toISOString();
    this.avisos.update(l => l.map(x => x.leida_en ? x : { ...x, leida_en: marca }));
    this.noLeidas.set(0);
    await this.api('/notificaciones/leidas', 'PUT');
  }

  async probar(): Promise<void> {
    this.probando.set(true);
    this.mensajePrueba.set('');
    try {
      const token = localStorage.getItem('agro_session_token');
      const r = await fetch(`${environment.apiUrl}/notificaciones/prueba`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      const d = await r.json().catch(() => ({}));
      this.mensajePrueba.set(r.ok
        ? `Enviado. Llegará en ${d.segundos} s a ${d.dispositivos === 1 ? 'su teléfono' : 'sus ' + d.dispositivos + ' teléfonos'}: deje la app abierta, minimícela o ciérrela para probar.`
        : (d.message || 'No se pudo enviar el aviso de prueba.'));
      if (r.ok) setTimeout(() => this.cargar(), (d.segundos + 3) * 1000);
    } catch {
      this.mensajePrueba.set('Sin conexión con el servidor.');
    }
    this.probando.set(false);
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    const r = await this.api('/notificaciones?limite=30');
    if (r) { this.avisos.set(r.avisos || []); this.noLeidas.set(r.noLeidas || 0); }
    this.cargando.set(false);
  }

  private async contar(): Promise<void> {
    const r = await this.api('/notificaciones/no-leidas');
    if (r) this.noLeidas.set(r.noLeidas || 0);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async api(ruta: string, method = 'GET'): Promise<any> {
    try {
      const token = localStorage.getItem('agro_session_token');
      if (!token) return null;
      const r = await fetch(`${environment.apiUrl}${ruta}`, { method, headers: { Authorization: `Bearer ${token}` } });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }
}

/** "hace 5 min", "hace 2 h", "ayer", "hace 3 días", o la fecha. */
function hace(iso: string, ahora: number): string {
  const t = new Date(iso).getTime();
  const s = Math.max(0, Math.round((ahora - t) / 1000));
  if (s < 60) return 'hace un momento';
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  if (d === 1) return 'ayer';
  if (d < 7) return `hace ${d} días`;
  return new Date(iso).toLocaleDateString('es-PA', { day: 'numeric', month: 'short', year: d > 300 ? 'numeric' : undefined });
}
