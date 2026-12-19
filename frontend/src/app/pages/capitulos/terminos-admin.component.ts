import { Component, EventEmitter, Input, OnInit, Output, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { descargarTerminosPdf } from '../../core/pdf/terminos-pdf';
import { AceptacionesComponent } from '../../core/privacidad/aceptaciones.component';

interface Seccion { titulo: string; parrafos?: string[]; lista?: string[] }
interface Version {
  id: number; version: string; titulo: string; introduccion: string; secciones: Seccion[];
  estado: 'borrador' | 'publicada' | 'archivada'; creado_en: string; editado_en: string | null; publicado_en: string | null;
  creado_por: string; publicado_por: string; aceptaciones: number;
}
/** Sección en edición: párrafos separados por una línea en blanco; puntos de lista, uno por línea. */
interface SeccionEd { titulo: string; parrafos: string; lista: string }

/**
 * Términos y condiciones de uso (solo superadmin): versiones, borrador editable,
 * vista previa y publicación. Lo publicado no se edita ni se borra (constancia).
 */
@Component({
  selector: 'app-terminos-admin',
  standalone: true,
  imports: [FormsModule, AceptacionesComponent],
  template: `
    <div class="ta-fondo" [class.en-pagina]="enPagina" (click)="!enPagina && cerrar.emit()">
      <section class="ta-modal" [class.en-pagina]="enPagina" [attr.role]="enPagina ? null : 'dialog'" [attr.aria-modal]="enPagina ? null : true" aria-label="Términos y condiciones de uso" (click)="$event.stopPropagation()">
        <header class="ta-cab">
          <div>
            <h2>📜 Términos y condiciones de uso</h2>
            <small>Un solo texto para toda la asociación. Se exige en los capítulos con el parámetro encendido (⚙️).</small>
          </div>
          @if (!enPagina) { <button type="button" class="ta-x" (click)="cerrar.emit()" aria-label="Cerrar">&times;</button> }
        </header>

        @if (!editando()) {
          <!-- Lista de versiones -->
          <div class="ta-barra">
            <button type="button" class="ta-btn ta-pri" (click)="nuevoBorrador()" [disabled]="hayBorrador() || ocupado()">＋ Nuevo borrador (copia de la vigente)</button>
            @if (hayBorrador()) { <small>Ya hay un borrador: edítelo, publíquelo o bórrelo.</small> }
            <span class="ta-esp"></span>
            @if (!enPagina) { <button type="button" class="ta-btn" (click)="verAceptaciones.set(true)">✅ Aceptaciones (quién aceptó)</button> }
          </div>
          <table class="ta-tabla">
            <thead><tr><th>Versión</th><th>Estado</th><th>Creado</th><th>Publicado</th><th>Aceptaciones</th><th></th></tr></thead>
            <tbody>
              @for (v of versiones(); track v.id) {
                <tr>
                  <td><strong>{{ v.version }}</strong><small>{{ v.titulo }}</small></td>
                  <td><span class="ta-estado" [class]="'ta-estado ' + v.estado">{{ v.estado === 'publicada' ? 'Vigente' : v.estado === 'borrador' ? 'Borrador' : 'Archivada' }}</span></td>
                  <td>{{ v.creado_en }}@if (v.creado_por) { <small>{{ v.creado_por }}</small> }</td>
                  <td>{{ v.publicado_en || '—' }}@if (v.publicado_por) { <small>{{ v.publicado_por }}</small> }</td>
                  <td>{{ v.estado === 'borrador' ? '—' : v.aceptaciones }}</td>
                  <td class="ta-acc">
                    <button type="button" class="ta-btn" (click)="verPrevia(v)">Ver</button>
                    <button type="button" class="ta-btn" (click)="pdf(v)" [disabled]="generando()" title="Descargar esta versión en PDF">📄 PDF</button>
                    @if (v.estado === 'borrador') {
                      <button type="button" class="ta-btn" (click)="editar(v)">Editar</button>
                      <button type="button" class="ta-btn ta-pri" (click)="publicar(v)" [disabled]="ocupado()">Publicar</button>
                      <button type="button" class="ta-btn ta-peligro" (click)="borrar(v)" [disabled]="ocupado()">Borrar</button>
                    } @else if (!hayBorrador()) {
                      <button type="button" class="ta-btn" (click)="nuevoBorrador(v)" [disabled]="ocupado()" title="Crear un borrador con este texto">Copiar a borrador</button>
                    }
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="6" class="ta-vacio">{{ cargando() ? 'Cargando…' : 'No hay versiones.' }}</td></tr>
              }
            </tbody>
          </table>
          <p class="ta-nota">Lo publicado no se edita ni se borra: es la constancia de lo que cada usuario aceptó. Al publicar un borrador, la versión vigente se archiva y todos deben aceptar la nueva al entrar (con su firma).</p>
        } @else {
          <!-- Editor del borrador -->
          <div class="ta-barra">
            <strong>Borrador {{ editando()!.version }}</strong>
            <div class="ta-tabs">
              <button type="button" [class.activo]="!previa()" (click)="previa.set(false)">✏️ Editar</button>
              <button type="button" [class.activo]="previa()" (click)="previa.set(true)">👁️ Vista previa</button>
            </div>
          </div>
          @if (!previa()) {
            <div class="ta-editor">
              <label class="ta-campo"><span>Título</span><input type="text" maxlength="150" [(ngModel)]="edTitulo" /></label>
              <label class="ta-campo"><span>Introducción</span><textarea rows="3" maxlength="3000" [(ngModel)]="edIntro"></textarea></label>
              @for (s of edSecciones(); track $index; let i = $index; let ult = $last) {
                <div class="ta-seccion">
                  <div class="ta-sec-cab">
                    <span class="ta-num">{{ i + 1 }}</span>
                    <input type="text" maxlength="150" placeholder="Título de la sección" [(ngModel)]="s.titulo" />
                    <button type="button" class="ta-btn" (click)="mover(i, -1)" [disabled]="i === 0" title="Subir">↑</button>
                    <button type="button" class="ta-btn" (click)="mover(i, 1)" [disabled]="ult" title="Bajar">↓</button>
                    <button type="button" class="ta-btn ta-peligro" (click)="quitar(i)" title="Quitar sección">✕</button>
                  </div>
                  <label class="ta-campo"><span>Párrafos (deje una línea en blanco entre párrafos)</span><textarea rows="3" [(ngModel)]="s.parrafos"></textarea></label>
                  <label class="ta-campo"><span>Puntos de la lista (uno por línea)</span><textarea rows="4" [(ngModel)]="s.lista"></textarea></label>
                </div>
              }
              <button type="button" class="ta-btn" (click)="agregar()">＋ Agregar sección</button>
            </div>
          } @else {
            <div class="ta-previa">
              <h3>{{ edTitulo }}</h3>
              <p>{{ edIntro }}</p>
              @for (s of seccionesLimpias(); track $index) {
                <h4>{{ s.titulo }}</h4>
                @for (p of s.parrafos || []; track $index) { <p>{{ p }}</p> }
                @if (s.lista?.length) { <ul>@for (l of s.lista; track $index) { <li>{{ l }}</li> }</ul> }
              }
            </div>
          }
          <div class="ta-pie">
            <button type="button" class="ta-btn" (click)="volver()">← Volver a las versiones</button>
            <span class="ta-esp"></span>
            <button type="button" class="ta-btn" (click)="pdfBorrador()" [disabled]="generando()" title="PDF con lo que tiene escrito ahora (aunque no esté guardado)">📄 PDF</button>
            <button type="button" class="ta-btn" (click)="guardar()" [disabled]="ocupado()">{{ ocupado() ? 'Guardando…' : '💾 Guardar borrador' }}</button>
            <button type="button" class="ta-btn ta-pri" (click)="guardarYPublicar()" [disabled]="ocupado()">📢 Guardar y publicar</button>
          </div>
        }

        @if (verAceptaciones()) { <app-aceptaciones (cerrar)="verAceptaciones.set(false)"></app-aceptaciones> }
        @if (viendo(); as v) {
          <div class="ta-fondo ta-sobre" (click)="viendo.set(null)">
            <section class="ta-modal ta-chico" (click)="$event.stopPropagation()">
              <header class="ta-cab"><h2>{{ v.version }} · {{ v.estado === 'publicada' ? 'Vigente' : v.estado === 'borrador' ? 'Borrador' : 'Archivada' }}</h2>
                <div class="ta-acc"><button type="button" class="ta-btn" (click)="pdf(v)" [disabled]="generando()">📄 Descargar PDF</button>
                <button type="button" class="ta-x" (click)="viendo.set(null)" aria-label="Cerrar">&times;</button></div></header>
              <div class="ta-previa">
                <h3>{{ v.titulo }}</h3><p>{{ v.introduccion }}</p>
                @for (s of v.secciones; track $index) {
                  <h4>{{ s.titulo }}</h4>
                  @for (p of s.parrafos || []; track $index) { <p>{{ p }}</p> }
                  @if (s.lista?.length) { <ul>@for (l of s.lista; track $index) { <li>{{ l }}</li> }</ul> }
                }
              </div>
            </section>
          </div>
        }
      </section>
    </div>
  `,
  styles: [`
    .ta-fondo { position: fixed; inset: 0; z-index: 1600; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, 0.6); backdrop-filter: blur(3px); }
    .ta-sobre { z-index: 1700; }
    .ta-modal { width: min(980px, 100%); max-height: calc(100dvh - 32px); overflow: auto; padding: 18px 20px; border-radius: 18px;
      background: var(--surface-color); color: var(--text-main); border: 1px solid var(--border-color); box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45); }
    .ta-chico { width: min(720px, 100%); }
    .ta-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 12px;
      h2 { margin: 0; font-size: 1.1rem; } small { color: var(--text-muted); font-size: 0.8rem; } }
    .ta-x { border: none; background: none; color: var(--text-muted); font-size: 1.6rem; line-height: 1; cursor: pointer; }
    .ta-barra { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 10px; small { color: var(--text-muted); } }
    .ta-btn { padding: 0.4rem 0.8rem; border-radius: 0.6rem; border: 1px solid var(--border-color); background: none; color: var(--text-main);
      font: inherit; font-size: 0.82rem; font-weight: 600; cursor: pointer;
      &.ta-pri { background: var(--brand-600); border-color: var(--brand-600); color: #fff; }
      &.ta-peligro { color: #dc3c3d; border-color: rgba(220, 60, 61, 0.45); } &:disabled { opacity: 0.5; cursor: not-allowed; } }
    .ta-tabla { width: 100%; border-collapse: collapse; font-size: 0.85rem;
      th { text-align: left; font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted); padding: 6px 8px; border-bottom: 1px solid var(--border-color); }
      td { padding: 8px; border-bottom: 1px solid var(--border-color); vertical-align: top; small { display: block; color: var(--text-muted); font-size: 0.75rem; } } }
    .ta-acc { display: flex; flex-wrap: wrap; gap: 6px; }
    .ta-estado { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 0.75rem; font-weight: 700;
      &.publicada { background: rgba(10, 172, 35, 0.14); color: #0aac23; } &.borrador { background: rgba(251, 179, 21, 0.16); color: #c98a00; }
      &.archivada { background: rgba(148, 163, 184, 0.18); color: var(--text-muted); } }
    .ta-vacio { text-align: center; color: var(--text-muted); padding: 1.2rem !important; }
    .ta-nota { font-size: 0.78rem; color: var(--text-muted); margin: 10px 0 0; }
    .ta-tabs { display: inline-flex; border: 1px solid var(--border-color); border-radius: 0.6rem; overflow: hidden;
      button { border: none; background: none; color: var(--text-main); padding: 0.4rem 0.8rem; font: inherit; font-size: 0.82rem; cursor: pointer; }
      button.activo { background: rgba(13, 148, 136, 0.16); font-weight: 700; } }
    .ta-editor { display: flex; flex-direction: column; gap: 10px; }
    .ta-campo { display: flex; flex-direction: column; gap: 4px; font-size: 0.75rem; color: var(--text-muted); font-weight: 600;
      input, textarea { padding: 0.5rem 0.6rem; border-radius: 0.5rem; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color));
        color: var(--text-main); font: inherit; font-size: 0.88rem; font-weight: 400; } textarea { resize: vertical; } }
    .ta-seccion { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--border-color); background: rgba(148, 163, 184, 0.05); }
    .ta-sec-cab { display: flex; align-items: center; gap: 6px;
      input { flex: 1; min-width: 0; padding: 0.45rem 0.6rem; border-radius: 0.5rem; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color)); color: var(--text-main); font: inherit; font-weight: 700; } }
    .ta-num { display: inline-grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--brand-600); color: #fff; font-size: 0.8rem; font-weight: 800; flex: none; }
    .ta-previa { padding: 12px 16px; border-radius: 12px; border: 1px solid var(--border-color); line-height: 1.5; font-size: 0.9rem;
      h3 { margin: 0 0 6px; } h4 { margin: 14px 0 4px; color: var(--brand-600); } p { margin: 4px 0; } ul { margin: 4px 0 0 18px; } }
    .ta-pie { display: flex; align-items: center; gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border-color); }
    .ta-esp { flex: 1; }
    .ta-fondo.en-pagina { position: static; display: block; padding: 0; background: none; backdrop-filter: none; z-index: auto; }
    .ta-modal.en-pagina { width: 100%; max-height: none; overflow: visible; }
  `]
})
export class TerminosAdminComponent implements OnInit {
  /** true = dentro de la pantalla «Términos y aceptaciones» (sin ventana ni botón de cerrar). */
  @Input() enPagina = false;
  @Output() cerrar = new EventEmitter<void>();
  private readonly api = `${environment.apiUrl}/terminos`;

  versiones = signal<Version[]>([]);
  cargando = signal(true);
  ocupado = signal(false);
  hayBorrador = computed(() => this.versiones().some(v => v.estado === 'borrador'));
  viendo = signal<Version | null>(null);
  verAceptaciones = signal(false);

  editando = signal<Version | null>(null);
  previa = signal(false);
  edTitulo = '';
  edIntro = '';
  edSecciones = signal<SeccionEd[]>([]);

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }
  private async pedir<T>(ruta: string, opts: RequestInit = {}): Promise<T> {
    const res = await fetch(this.api + ruta, { ...opts, headers: this.headers(), cache: 'no-store' });
    const d = await res.json().catch(() => null);
    if (!res.ok) throw new Error(d?.message || 'No se pudo completar la acción.');
    return d as T;
  }

  ngOnInit(): void { void this.cargar(); }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    try { this.versiones.set(await this.pedir<Version[]>('')); }
    catch (e: any) { avisar(e.message, 'error'); }
    finally { this.cargando.set(false); }
  }

  verPrevia(v: Version): void { this.viendo.set(v); }

  // ---------- PDF ----------
  generando = signal(false);
  async pdf(v: Version): Promise<void> {
    this.generando.set(true);
    try { await descargarTerminosPdf(v); }
    catch (e: any) { avisar(e?.message || 'No se pudo generar el PDF.', 'error'); }
    finally { this.generando.set(false); }
  }
  /** PDF del borrador con lo que está escrito en el editor. */
  pdfBorrador(): Promise<void> {
    const v = this.editando();
    if (!v) return Promise.resolve();
    return this.pdf({ ...v, titulo: this.edTitulo, introduccion: this.edIntro, secciones: this.seccionesLimpias() });
  }

  async nuevoBorrador(desde?: Version): Promise<void> {
    this.ocupado.set(true);
    try {
      const r = await this.pedir<{ message: string; id: number }>('', { method: 'POST', body: JSON.stringify(desde ? { desde: desde.id } : {}) });
      avisar(r.message, 'exito');
      await this.cargar();
      const v = this.versiones().find(x => x.id === r.id);
      if (v) this.editar(v);
    } catch (e: any) { avisar(e.message, 'error'); }
    finally { this.ocupado.set(false); }
  }

  editar(v: Version): void {
    this.edTitulo = v.titulo;
    this.edIntro = v.introduccion;
    this.edSecciones.set(v.secciones.map(s => ({ titulo: s.titulo, parrafos: (s.parrafos || []).join('\n\n'), lista: (s.lista || []).join('\n') })));
    this.previa.set(false);
    this.editando.set(v);
  }
  volver(): void { this.editando.set(null); void this.cargar(); }
  agregar(): void { this.edSecciones.set([...this.edSecciones(), { titulo: '', parrafos: '', lista: '' }]); }
  quitar(i: number): void { this.edSecciones.set(this.edSecciones().filter((_, j) => j !== i)); }
  mover(i: number, d: number): void {
    const l = [...this.edSecciones()];
    const j = i + d;
    if (j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
    this.edSecciones.set(l);
  }

  /** Secciones como las guarda el servidor (párrafos y puntos sin líneas vacías). */
  seccionesLimpias(): Seccion[] {
    return this.edSecciones().map(s => {
      const parrafos = s.parrafos.split(/\n\s*\n/).map(p => p.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
      const lista = s.lista.split('\n').map(p => p.trim()).filter(Boolean);
      return { titulo: s.titulo.trim(), ...(parrafos.length ? { parrafos } : {}), ...(lista.length ? { lista } : {}) };
    });
  }

  /** Guarda el borrador; devuelve true si quedó guardado. */
  async guardar(silencioso = false): Promise<boolean> {
    const v = this.editando();
    if (!v) return false;
    this.ocupado.set(true);
    try {
      const r = await this.pedir<{ message: string }>(`/${v.id}`, { method: 'PUT', body: JSON.stringify({ titulo: this.edTitulo, introduccion: this.edIntro, secciones: this.seccionesLimpias() }) });
      if (!silencioso) avisar(r.message, 'exito');
      return true;
    } catch (e: any) { avisar(e.message, 'error'); return false; }
    finally { this.ocupado.set(false); }
  }
  async guardarYPublicar(): Promise<void> {
    const v = this.editando();
    if (!v || !(await this.guardar(true))) return;
    if (await this.publicar(v)) this.editando.set(null);
  }

  async publicar(v: Version): Promise<boolean> {
    const ok = await confirmar(
      `La versión ${v.version} pasará a ser la vigente y la actual se archivará. Al entrar, todos los usuarios de los capítulos que exigen los términos deberán aceptarla de nuevo y firmar.`,
      { titulo: 'Publicar términos y condiciones', aceptar: 'Publicar', peligro: true });
    if (!ok) return false;
    this.ocupado.set(true);
    try {
      const r = await this.pedir<{ message: string }>(`/${v.id}/publicar`, { method: 'POST', body: '{}' });
      avisar(r.message, 'exito');
      await this.cargar();
      return true;
    } catch (e: any) { avisar(e.message, 'error'); return false; }
    finally { this.ocupado.set(false); }
  }

  async borrar(v: Version): Promise<void> {
    const ok = await confirmar(`Se borrará el borrador ${v.version}. La versión vigente no cambia.`, { titulo: 'Borrar borrador', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      const r = await this.pedir<{ message: string }>(`/${v.id}`, { method: 'DELETE' });
      avisar(r.message, 'exito');
      await this.cargar();
    } catch (e: any) { avisar(e.message, 'error'); }
    finally { this.ocupado.set(false); }
  }
}
