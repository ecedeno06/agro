import { Component, EventEmitter, Input, OnInit, Output, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar } from '../avisos/avisos';
import { cargarPdfMake, descargarPdf, encabezadoPdf, ESTILOS_PDF, lineasPdf, piePdf, MARGEN_PIE_PDF, tituloPdf } from '../pdf/pdfmake.util';

type Estado = 'vigente' | 'pendiente' | 'anterior' | 'solo_aviso';
interface Registro {
  tipo: 'privacidad' | 'terminos'; version: string; ip: string | null; user_agent: string | null; firma: string | null;
  aceptado_en: string; revocado_en: string | null; motivo_anulacion: string | null; anulado_por: string | null;
}
interface Fila {
  id_usuario: number; nombre: string; email: string; activo: boolean; capitulos: string | null;
  estado: Estado; aceptacion: Registro | null; historial: Registro[];
}
interface Respuesta {
  version: string; terminos: string; global: boolean; id_capitulo: number | null;
  capitulos: { id_capitulo: number; nombre_capitulo: string }[];
  totales: { usuarios: number; vigente: number; pendiente: number; anterior: number; solo_aviso: number };
  filas: Fila[];
}

const ESTADOS: Record<Estado, { t: string; c: string }> = {
  vigente: { t: '✅ Vigente', c: 'ok' }, pendiente: { t: '⏳ Pendiente', c: 'pend' },
  anterior: { t: '🔄 Versión anterior', c: 'ant' }, solo_aviso: { t: '🛡️ Solo privacidad', c: 'ant' },
};

/** Equipo legible a partir del navegador: «App Android», «Chrome · Windows»… */
export function equipoDe(ua: string | null): string {
  if (!ua) return '—';
  const so = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : '';
  if (/; wv\)|Capacitor/i.test(ua)) return `App ${so || 'del teléfono'}`;
  const nav = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  return so ? `${nav} · ${so}` : nav;
}

/**
 * «Aceptaciones»: quién aceptó el aviso de privacidad y los términos de uso
 * vigentes, quién está pendiente y el historial de cada usuario. El superadmin
 * ve todos los capítulos y puede «Pedir de nuevo» (con su contraseña); la
 * administración solo consulta su capítulo.
 */
@Component({
  selector: 'app-aceptaciones',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="ac-fondo" [class.en-pagina]="enPagina" (click)="!enPagina && cerrar.emit()">
      <section class="ac-modal" [class.en-pagina]="enPagina" [attr.role]="enPagina ? null : 'dialog'" [attr.aria-modal]="enPagina ? null : true" aria-label="Aceptaciones" (click)="$event.stopPropagation()">
        <header class="ac-cab">
          <div>
            <h2>✅ Aceptaciones de privacidad y términos</h2>
            @if (datos(); as d) { <small>Versión vigente: {{ d.version }} (aviso de privacidad + términos {{ d.terminos }})</small> }
          </div>
          @if (!enPagina) { <button type="button" class="ac-x" (click)="cerrar.emit()" aria-label="Cerrar">&times;</button> }
        </header>

        @if (datos(); as d) {
          <div class="ac-metricas">
            <button type="button" [class.activa]="!fEstado()" (click)="fEstado.set('')"><b>{{ d.totales.usuarios }}</b> 👥 Usuarios</button>
            <button type="button" class="verde" [class.activa]="fEstado() === 'vigente'" (click)="alternar('vigente')"><b>{{ d.totales.vigente }}</b> ✅ Aceptaron</button>
            <button type="button" class="amarilla" [class.activa]="fEstado() === 'pendiente'" (click)="alternar('pendiente')"><b>{{ d.totales.pendiente }}</b> ⏳ Pendientes</button>
            <button type="button" [class.activa]="fEstado() === 'anterior'" (click)="alternar('anterior')"><b>{{ d.totales.anterior }}</b> 🔄 Versión anterior</button>
            @if (d.totales.solo_aviso) {
              <button type="button" [class.activa]="fEstado() === 'solo_aviso'" (click)="alternar('solo_aviso')"><b>{{ d.totales.solo_aviso }}</b> 🛡️ Solo privacidad</button>
            }
          </div>

          <div class="ac-barra">
            @if (d.global) {
              <select [ngModel]="capitulo()" (ngModelChange)="cambiarCapitulo($event)" aria-label="Capítulo">
                <option [ngValue]="null">Todos los capítulos</option>
                @for (c of d.capitulos; track c.id_capitulo) { <option [ngValue]="c.id_capitulo">{{ c.nombre_capitulo }}</option> }
              </select>
            }
            <input type="search" placeholder="Buscar por nombre, correo o firma" [ngModel]="buscar()" (ngModelChange)="buscar.set($event)" />
            <span class="ac-esp"></span>
            <button type="button" class="ac-btn" (click)="csv()">⬇️ Excel (CSV)</button>
            <button type="button" class="ac-btn" (click)="pdf()" [disabled]="generando()">📄 PDF</button>
            @if (d.global) {
              <button type="button" class="ac-btn ac-peligro" (click)="abrirPendiente(false)" [disabled]="!marcados().size">🔁 Pedir de nuevo ({{ marcados().size }})</button>
              <button type="button" class="ac-btn ac-peligro" (click)="abrirPendiente(true)">🔁 Pedir de nuevo a todos{{ capitulo() ? ' del capítulo' : '' }}</button>
            }
          </div>

          <div class="ac-tabla-caja">
            <table class="ac-tabla">
              <thead><tr>
                @if (d.global) { <th><input type="checkbox" [checked]="todosMarcados()" (change)="marcarTodos($any($event.target).checked)" aria-label="Marcar todos" /></th> }
                <th>Usuario</th><th>Capítulo · rol</th><th>Estado</th><th>Versión</th><th>Fecha</th><th>Firma</th><th>Equipo</th><th>IP</th>
              </tr></thead>
              <tbody>
                @for (f of visibles(); track f.id_usuario) {
                  <tr class="ac-fila" (click)="alternarHistorial(f.id_usuario)" [class.abierta]="abierto() === f.id_usuario">
                    @if (d.global) { <td (click)="$event.stopPropagation()"><input type="checkbox" [checked]="marcados().has(f.id_usuario)" (change)="marcar(f.id_usuario, $any($event.target).checked)" /></td> }
                    <td><strong>{{ f.nombre }}</strong><small>{{ f.email }}{{ f.activo ? '' : ' · inactivo' }}</small></td>
                    <td class="ac-cap">{{ f.capitulos || '—' }}</td>
                    <td><span class="ac-estado" [class]="'ac-estado ' + estados[f.estado].c">{{ estados[f.estado].t }}</span></td>
                    <td>{{ f.aceptacion?.version || '—' }}</td>
                    <td>{{ fecha(f.aceptacion?.aceptado_en) }}</td>
                    <td>{{ f.aceptacion?.firma || (f.aceptacion ? 'sin firma' : '—') }}</td>
                    <td>{{ f.aceptacion ? equipo(f.aceptacion.user_agent) : '—' }}</td>
                    <td>{{ f.aceptacion?.ip || '—' }}</td>
                  </tr>
                  @if (abierto() === f.id_usuario) {
                    <tr class="ac-hist"><td [attr.colspan]="d.global ? 9 : 8">
                      <strong>Historial de {{ f.nombre }}</strong>
                      @if (!f.historial.length) { <p>Nunca ha aceptado.</p> }
                      @for (h of f.historial; track $index) {
                        <div class="ac-h" [class.anulada]="h.revocado_en">
                          <span>{{ h.tipo === 'terminos' ? '📜 Términos' : '🛡️ Privacidad' }} {{ h.version }}</span>
                          <span>{{ fecha(h.aceptado_en) }}</span>
                          <span>{{ h.firma ? 'Firma: ' + h.firma : 'sin firma' }}</span>
                          <span>{{ equipo(h.user_agent) }} · {{ h.ip || '—' }}</span>
                          @if (h.revocado_en) {
                            <span class="ac-anul">Anulada el {{ fecha(h.revocado_en) }} · {{ h.anulado_por ? 'por ' + h.anulado_por + (h.motivo_anulacion ? ' (' + h.motivo_anulacion + ')' : '') : 'la revocó el usuario' }}</span>
                          }
                        </div>
                      }
                    </td></tr>
                  }
                } @empty {
                  <tr><td [attr.colspan]="d.global ? 9 : 8" class="ac-vacio">No hay usuarios con ese filtro.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <p class="ac-nota">Toque un usuario para ver su historial. «Pedir de nuevo» anula su aceptación vigente sin borrarla: al entrar deberá aceptar y firmar otra vez.</p>
        } @else {
          <p class="ac-vacio">{{ error() || 'Cargando…' }}</p>
        }

        @if (pidiendo(); as p) {
          <div class="ac-fondo ac-sobre" (click)="pidiendo.set(null)">
            <section class="ac-modal ac-chico" (click)="$event.stopPropagation()">
              <h2>🔁 Pedir de nuevo la aceptación</h2>
              <p>{{ p.todos ? 'Todos los usuarios' + (capitulo() ? ' del capítulo elegido' : ' de todos los capítulos') : p.cantidad + ' usuario(s) marcado(s)' }} deberán aceptar y firmar otra vez al entrar. Sus aceptaciones actuales quedan anuladas (no se borran).</p>
              <label class="ac-campo"><span>Motivo (opcional)</span><input type="text" maxlength="200" [ngModel]="motivo()" (ngModelChange)="motivo.set($event)" placeholder="Ej.: se corrigió el texto de los términos" /></label>
              <label class="ac-campo"><span>Su contraseña</span><input type="password" autocomplete="current-password" [ngModel]="password()" (ngModelChange)="password.set($event)" /></label>
              <div class="ac-pie">
                <button type="button" class="ac-btn" (click)="pidiendo.set(null)">Cancelar</button>
                <button type="button" class="ac-btn ac-rojo" (click)="confirmarPendiente()" [disabled]="!password() || enviando()">{{ enviando() ? 'Aplicando…' : 'Pedir de nuevo' }}</button>
              </div>
            </section>
          </div>
        }
      </section>
    </div>
  `,
  styles: [`
    .ac-fondo { position: fixed; inset: 0; z-index: 1650; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, 0.6); backdrop-filter: blur(3px); }
    .ac-sobre { z-index: 1750; }
    .ac-modal { width: min(1200px, 100%); max-height: calc(100dvh - 32px); overflow: auto; padding: 18px 20px; border-radius: 18px;
      background: var(--surface-color); color: var(--text-main); border: 1px solid var(--border-color); box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45); }
    .ac-chico { width: min(480px, 100%); display: flex; flex-direction: column; gap: 10px; h2 { margin: 0; font-size: 1.05rem; } p { margin: 0; font-size: 0.88rem; color: var(--text-muted); } }
    .ac-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 12px; h2 { margin: 0; font-size: 1.1rem; } small { color: var(--text-muted); } }
    .ac-x { border: none; background: none; color: var(--text-muted); font-size: 1.6rem; line-height: 1; cursor: pointer; }
    .ac-metricas { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px;
      button { display: flex; flex-direction: column; align-items: flex-start; min-width: 130px; padding: 8px 14px; border-radius: 12px; border: 1px solid var(--border-color);
        background: var(--surface-color); color: var(--text-main); font: inherit; font-size: 0.8rem; cursor: pointer;
        b { font-size: 1.35rem; } &.activa { border-color: var(--brand-600); box-shadow: 0 0 0 1px var(--brand-600) inset; background: rgba(13, 148, 136, 0.1); }
        &.verde b { color: #0aac23; } &.amarilla b { color: #e09a00; } } }
    .ac-barra { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 10px;
      select, input { height: 36px; padding: 0 0.6rem; border-radius: 8px; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color)); color: var(--text-main); font: inherit; font-size: 0.85rem; }
      input { min-width: 240px; } }
    .ac-esp { flex: 1; }
    .ac-btn { padding: 0.45rem 0.8rem; border-radius: 0.6rem; border: 1px solid var(--border-color); background: none; color: var(--text-main); font: inherit; font-size: 0.82rem; font-weight: 600; cursor: pointer;
      &.ac-peligro { color: #dc3c3d; border-color: rgba(220, 60, 61, 0.45); } &.ac-rojo { background: #dc3c3d; border-color: #dc3c3d; color: #fff; }
      &:disabled { opacity: 0.5; cursor: not-allowed; } }
    .ac-tabla-caja { overflow: auto; max-height: 56vh; border: 1px solid var(--border-color); border-radius: 12px; }
    .ac-tabla { width: 100%; border-collapse: collapse; font-size: 0.82rem;
      th { position: sticky; top: 0; z-index: 1; background: var(--surface-color); text-align: left; font-size: 0.7rem; text-transform: uppercase; color: var(--text-muted); padding: 8px; border-bottom: 1px solid var(--border-color); white-space: nowrap; }
      td { padding: 7px 8px; border-bottom: 1px solid var(--border-color); vertical-align: top; small { display: block; color: var(--text-muted); font-size: 0.74rem; } } }
    .ac-fila { cursor: pointer; &:hover td, &.abierta td { background: rgba(148, 163, 184, 0.07); } }
    .ac-cap { max-width: 220px; font-size: 0.76rem; color: var(--text-muted); }
    .ac-estado { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 0.74rem; font-weight: 700; white-space: nowrap;
      &.ok { background: rgba(10, 172, 35, 0.14); color: #0aac23; } &.pend { background: rgba(251, 179, 21, 0.16); color: #c98a00; } &.ant { background: rgba(148, 163, 184, 0.18); color: var(--text-muted); } }
    .ac-hist td { background: rgba(148, 163, 184, 0.05); }
    .ac-h { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 6px 0; border-top: 1px dashed var(--border-color); font-size: 0.78rem;
      &.anulada { opacity: 0.75; } }
    .ac-anul { color: #dc3c3d; font-weight: 600; }
    .ac-vacio { text-align: center; color: var(--text-muted); padding: 1.2rem !important; }
    .ac-nota { font-size: 0.76rem; color: var(--text-muted); margin: 8px 0 0; }
    .ac-campo { display: flex; flex-direction: column; gap: 4px; font-size: 0.78rem; color: var(--text-muted); font-weight: 600;
      input { padding: 0.5rem 0.6rem; border-radius: 8px; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color)); color: var(--text-main); font: inherit; } }
    .ac-pie { display: flex; justify-content: flex-end; gap: 8px; }
    .ac-fondo.en-pagina { position: static; display: block; padding: 0; background: none; backdrop-filter: none; z-index: auto; }
    .ac-modal.en-pagina { width: 100%; max-height: none; overflow: visible; }
  `]
})
export class AceptacionesComponent implements OnInit {
  /** true = dentro de la pantalla «Términos y aceptaciones» (sin ventana ni botón de cerrar). */
  @Input() enPagina = false;
  /** Filtro con que abre (p. ej. «pendiente» en la pestaña Pendientes). */
  @Input() estadoInicial: '' | Estado = '';
  @Output() cerrar = new EventEmitter<void>();
  private readonly api = `${environment.apiUrl}/aceptaciones`;
  readonly estados = ESTADOS;
  readonly equipo = equipoDe;

  datos = signal<Respuesta | null>(null);
  error = signal('');
  capitulo = signal<number | null>(null);
  fEstado = signal<'' | Estado>('');
  buscar = signal('');
  abierto = signal<number | null>(null);
  marcados = signal<Set<number>>(new Set());
  generando = signal(false);

  visibles = computed(() => {
    const d = this.datos();
    if (!d) return [];
    const q = this.buscar().trim().toLowerCase();
    return d.filas.filter(f => (!this.fEstado() || f.estado === this.fEstado()) &&
      (!q || `${f.nombre} ${f.email} ${f.aceptacion?.firma || ''}`.toLowerCase().includes(q)));
  });
  todosMarcados = computed(() => this.visibles().length > 0 && this.visibles().every(f => this.marcados().has(f.id_usuario)));

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  ngOnInit(): void { this.fEstado.set(this.estadoInicial); void this.cargar(); }

  async cargar(): Promise<void> {
    this.error.set('');
    try {
      const c = this.capitulo();
      const res = await fetch(`${this.api}${c ? '?capitulo=' + c : ''}`, { headers: this.headers(), cache: 'no-store' });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.message || 'No se pudieron cargar las aceptaciones.');
      this.datos.set(d);
      this.marcados.set(new Set());
    } catch (e: any) {
      this.error.set(e.message);
    }
  }
  cambiarCapitulo(c: number | null): void { this.capitulo.set(c); this.datos.set(null); void this.cargar(); }
  alternar(e: Estado): void { this.fEstado.set(this.fEstado() === e ? '' : e); }
  alternarHistorial(id: number): void { this.abierto.set(this.abierto() === id ? null : id); }
  marcar(id: number, si: boolean): void { const s = new Set(this.marcados()); si ? s.add(id) : s.delete(id); this.marcados.set(s); }
  marcarTodos(si: boolean): void { this.marcados.set(si ? new Set(this.visibles().map(f => f.id_usuario)) : new Set()); }
  fecha(v?: string | null): string { return v ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)} ${v.slice(11, 16)}` : '—'; }

  // ---------- Pedir de nuevo (superadmin, con contraseña) ----------
  pidiendo = signal<{ todos: boolean; cantidad: number } | null>(null);
  password = signal('');
  motivo = signal('');
  enviando = signal(false);
  abrirPendiente(todos: boolean): void {
    this.password.set(''); this.motivo.set('');
    this.pidiendo.set({ todos, cantidad: this.marcados().size });
  }
  async confirmarPendiente(): Promise<void> {
    const p = this.pidiendo();
    if (!p) return;
    this.enviando.set(true);
    try {
      const body = p.todos ? { todos: true, capitulo: this.capitulo(), password: this.password(), motivo: this.motivo() }
                           : { usuarioIds: [...this.marcados()], password: this.password(), motivo: this.motivo() };
      const res = await fetch(`${this.api}/pendiente`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.message || 'No se pudo aplicar.');
      avisar(d.message, 'exito');
      this.pidiendo.set(null);
      await this.cargar();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.enviando.set(false);
      this.password.set('');
    }
  }

  // ---------- Exportar ----------
  private filasExportar(): string[][] {
    return this.visibles().map(f => [
      f.nombre, f.email, f.capitulos || '', ESTADOS[f.estado].t.replace(/^\S+\s/, ''), f.aceptacion?.version || '',
      f.aceptacion ? this.fecha(f.aceptacion.aceptado_en) : '', f.aceptacion?.firma || '', f.aceptacion ? equipoDe(f.aceptacion.user_agent) : '', f.aceptacion?.ip || ''
    ]);
  }
  private readonly encabezados = ['Usuario', 'Correo', 'Capítulo · rol', 'Estado', 'Versión', 'Fecha', 'Firma', 'Equipo', 'IP'];

  csv(): void {
    const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
    const texto = [this.encabezados, ...this.filasExportar()].map(f => f.map(esc).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `Aceptaciones-${this.datos()?.version || ''}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async pdf(): Promise<void> {
    const d = this.datos();
    if (!d) return;
    this.generando.set(true);
    try {
      const pdfMake = await cargarPdfMake();
      const pie = piePdf({ margenX: 30 });
      const cap = d.global ? (d.capitulos.find(c => c.id_capitulo === this.capitulo())?.nombre_capitulo || 'Todos los capítulos') : (this.datos()?.filas[0]?.capitulos?.split(' · ')[0] || 'Su capítulo');
      const body: any[][] = [this.encabezados.map(t => ({ text: t, style: 'th' })), ...this.filasExportar().map(f => f.map(v => ({ text: v, style: 'td', fontSize: 7.5 })))];
      descargarPdf(pdfMake.createPdf({
        pageSize: 'LETTER', pageOrientation: 'landscape', pageMargins: [30, 30, 30, MARGEN_PIE_PDF],
        content: [
          encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: cap }),
          tituloPdf('Aceptaciones de privacidad y términos'),
          pie.linea,
          { text: `Versión vigente ${d.version} · ${d.totales.usuarios} usuarios · ${d.totales.vigente} aceptaron · ${d.totales.pendiente} pendientes · ${d.totales.anterior} con versión anterior`, style: 'nota', margin: [0, 6, 0, 8] },
          { table: { headerRows: 1, widths: ['14%', '16%', '15%', '8%', '9%', '9%', '12%', '9%', '8%'], body }, layout: lineasPdf },
        ],
        footer: pie.footer, styles: ESTILOS_PDF,
      }), `Aceptaciones-${d.version}.pdf`);
    } catch (e: any) {
      avisar(e?.message || 'No se pudo generar el PDF.', 'error');
    } finally {
      this.generando.set(false);
    }
  }
}
