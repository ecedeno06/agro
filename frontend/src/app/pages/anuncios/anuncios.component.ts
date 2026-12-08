import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { SessionService } from '../../core/services/session.service';
import { Anuncio, AnunciosService, RegistroModeracion, PruebaModeracion, TIPOS_ANUNCIO, TipoAnuncio, iconoAnuncio } from '../../core/anuncios/anuncios.service';
import { FormAnuncioComponent } from '../../core/anuncios/form-anuncio.component';
import { enlaceWhatsapp } from '../../core/anuncios/whatsapp';

type Columna = { clave: string; texto: string };

/**
 * Anuncios: crear un anuncio para la cinta del dashboard (solo lo ve el
 * capítulo de quien lo crea), ver "Mis anuncios" y desactivarlos. La
 * administración del capítulo ve además todos los anuncios del capítulo.
 */
@Component({
  selector: 'app-anuncios',
  standalone: true,
  imports: [FormsModule, FormAnuncioComponent],
  template: `
    <div class="an animate-in">
      <div class="page-header">
        <div>
          <h1>📢 Anuncios</h1>
          <div class="desc">Publique un aviso en la cinta del panel principal para los usuarios de su capítulo, por los días que elija.</div>
        </div>
      </div>
      @if (error()) { <div class="alert danger">{{ error() }}</div> }

      @if (puedeCrear()) {
        <div class="glass-card an-panel">
          <h2>Nuevo anuncio</h2>
          @if (vigentesMios() >= maxActivos()) {
            <p class="an-nota an-aviso">Ya tiene {{ maxActivos() }} anuncios vigentes o programados. Desactive uno para publicar otro.</p>
          } @else {
            <app-form-anuncio [remitente]="nombre()"></app-form-anuncio>
          }
        </div>
      }

      <div class="glass-card an-panel">
        <div class="an-titulo">
          <h2>{{ moderador() ? 'Anuncios del capítulo' : 'Mis anuncios' }}</h2>
          <div class="an-filtros">
            @if (moderador()) {
              <label><input type="checkbox" [ngModel]="soloMios()" (ngModelChange)="soloMios.set($event)" /> Solo los míos</label>
            }
            <select [ngModel]="fEstado()" (ngModelChange)="fEstado.set($event)" aria-label="Estado">
              <option value="">Todos los estados</option><option value="activo">Activos</option><option value="programado">Programados</option>
              <option value="vencido">Vencidos</option><option value="desactivado">Desactivados</option>
            </select>
          </div>
        </div>
        <div class="an-tabla-caja">
          <table class="an-tabla">
            <thead>
              <!-- Título y filtro en la misma celda: una sola fila fija, sin huecos por donde se vean las filas -->
              <tr>
                @for (c of columnas; track c.clave) {
                  <th><span class="an-th">{{ c.texto }}</span>
                    <input type="search" placeholder="Filtrar" [attr.aria-label]="'Filtrar ' + c.texto" [ngModel]="filtros()[c.clave] || ''" (ngModelChange)="filtrar(c.clave, $event)" /></th>
                }
                <th></th>
              </tr>
            </thead>
            <tbody>
              @for (a of tabla(); track a.id) {
                <tr [class.apagado]="a.estado === 'vencido' || a.estado === 'desactivado'">
                  <td><span class="an-estado" [class]="'an-estado ' + a.estado">{{ textoEstado(a) }}</span></td>
                  @if (editando()?.id === a.id) {
                    <td class="an-mensaje" colspan="2">
                      <div class="an-editor">
                        <textarea rows="3" maxlength="200" [ngModel]="edMensaje()" (ngModelChange)="edMensaje.set($event)" aria-label="Mensaje"></textarea>
                        <small>{{ edMensaje().length }}/200</small>
                        <div class="an-ed-fila">
                          <select [ngModel]="edTipo()" (ngModelChange)="edTipo.set($event)" aria-label="Tipo">
                            @for (t of tipos; track t.v) { <option [value]="t.v">{{ t.icono }} {{ t.t }}</option> }
                          </select>
                          <input type="url" maxlength="300" placeholder="Enlace (opcional) https://…" [ngModel]="edEnlace()" (ngModelChange)="edEnlace.set($event)" aria-label="Enlace" />
                        </div>
                        <div class="an-ed-fila an-ed-botones">
                          <button type="button" class="an-btn" (click)="editando.set(null)">Cancelar</button>
                          <button type="button" class="an-btn an-primario" (click)="guardarEdicion(a)" [disabled]="guardando() || edMensaje().trim().length < 5">{{ guardando() ? 'Guardando…' : 'Guardar' }}</button>
                        </div>
                      </div>
                    </td>
                  } @else {
                    <td class="an-mensaje">{{ icono(a.tipo) }} {{ a.mensaje }} @if (a.enlace) { <a [href]="a.enlace" target="_blank" rel="noopener noreferrer">↗</a> }
                      @if (a.editado_en) { <small>(editado)</small> }</td>
                    <td>{{ textoTipo(a) }}</td>
                  }
                  <td>{{ a.remitente }}
                    @if (a.creado_por !== miId() && wa(a); as url) {
                      <a class="an-wa" [href]="url" target="_blank" rel="noopener noreferrer" [title]="'Escribir a ' + a.remitente + ' por WhatsApp'" [attr.aria-label]="'Escribir a ' + a.remitente + ' por WhatsApp'"><svg width="15" height="15" viewBox="0 0 24 24" fill="#25d366" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91A9.85 9.85 0 0 0 12.04 2Zm5.8 14.13c-.24.68-1.42 1.3-1.950 1.34-.5.05-.97.23-3.27-.68-2.76-1.090-4.5-3.91-4.64-4.09-.13-.18-1.1-1.47-1.1-2.8 0-1.33.7-1.99.95-2.26.24-.27.53-.34.71-.34h.51c.16 0 .38-.06.6.46.23.54.77 1.87.84 2 .07.14.11.3.02.48-.09.18-.14.29-.27.45-.14.16-.29.35-.41.47-.14.14-.28.28-.12.55.16.27.7 1.16 1.51 1.88 1.04.93 1.91 1.21 2.18 1.35.27.14.43.11.59-.07.16-.18.68-.79.86-1.070.18-.27.36-.23.6-.14.25.09 1.57.74 1.84.88.27.14.45.2.52.32.07.11.07.66-.17 1.33Z"/></svg></a>
                    }
                    <small>{{ a.rol_remitente || '' }}</small></td>
                  <td>{{ fecha(a.inicio) }}</td>
                  <td>{{ fecha(a.fin) }}@if (a.desactivado_por_nombre) { <small>Desactivó: {{ a.desactivado_por_nombre }}</small> }</td>
                  <td class="an-acciones">
                    @if ((a.estado === 'activo' || a.estado === 'programado') && (a.creado_por === miId() || moderador())) {
                      <button type="button" class="an-btn an-peligro" (click)="desactivar(a)">Desactivar</button>
                    }
                    @if ((a.estado === 'activo' || a.estado === 'programado') && a.creado_por === miId() && editando()?.id !== a.id) {
                      <button type="button" class="an-btn" (click)="editar(a)" title="Editar el texto, el tipo o el enlace">Editar</button>
                    }
                    @if (a.creado_por === miId() && puedeCrear()) {
                      <button type="button" class="an-btn" (click)="duplicar(a)" title="Copiar el mensaje en un anuncio nuevo">Duplicar</button>
                    }
                  </td>
                </tr>
              } @empty {
                <tr><td [attr.colspan]="columnas.length + 1" class="an-vacio">{{ cargando() ? 'Cargando…' : 'No hay anuncios.' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <p class="an-nota">Vencen solos al cumplirse los días. Solo quien lo creó, el administrador del capítulo o el superadmin pueden desactivarlo antes.</p>
      </div>

      @if (moderador()) {
        <!-- Registro de moderación: solo administración del capítulo y superadmin -->
        <div class="glass-card an-panel">
          <div class="an-titulo">
            <h2>🛡️ Moderación <small class="an-sub">últimos 90 días{{ modGlobal() ? ' · todos los capítulos' : '' }}</small></h2>
            <div class="an-ed-fila">
              @if (modGlobal()) {
                <button type="button" class="an-btn" (click)="probarIA()" [disabled]="probando()" title="Corre frases de prueba (normales del campo y ofensivas) por la lista y por la IA del servidor">{{ probando() ? 'Probando…' : '🧪 Probar la IA' }}</button>
              }
              <button type="button" class="an-btn" (click)="cargarModeracion()" [disabled]="modCargando()">↻ Actualizar</button>
            </div>
          </div>
          @if (!modIA()) {
            <p class="an-nota an-aviso">La revisión con IA no está activa (falta la llave de OpenAI en el servidor): por ahora solo filtra la lista de palabras.</p>
          }
          <div class="an-tabla-caja">
            <table class="an-tabla">
              <thead>
                <tr>
                  @for (c of columnasMod(); track c.clave) {
                    <th><span class="an-th">{{ c.texto }}</span>
                      <input type="search" placeholder="Filtrar" [attr.aria-label]="'Filtrar ' + c.texto" [ngModel]="filtrosMod()[c.clave] || ''" (ngModelChange)="filtrarMod(c.clave, $event)" /></th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (m of tablaMod(); track m.id) {
                  <tr>
                    <td>{{ fecha(m.fecha) }}</td>
                    <td><span class="an-estado" [class]="'an-estado ' + (m.resultado === 'rechazado' ? 'desactivado' : 'programado')">{{ textoMod(m, 'resultado') }}</span></td>
                    <td>{{ textoMod(m, 'motivo') }}</td>
                    <td class="an-mensaje">{{ m.texto }}</td>
                    <td>{{ m.usuario }}</td>
                    @if (modGlobal()) { <td>{{ m.capitulo || '—' }}</td> }
                    <td>{{ textoMod(m, 'accion') }}</td>
                  </tr>
                } @empty {
                  <tr><td [attr.colspan]="columnasMod().length" class="an-vacio">{{ modCargando() ? 'Cargando…' : 'Sin registros: no se ha rechazado ningún anuncio.' }}</td></tr>
                }
              </tbody>
            </table>
          </div>
          @if (prueba(); as p) {
            <div class="an-prueba">
              <h3>Prueba de la IA · umbral actual {{ p.umbral }} · {{ correctas(p) }} de {{ p.filas.length }} correctas</h3>
              <div class="an-umbrales">
                @for (u of p.umbrales; track u.umbral) {
                  <span [class.actual]="u.umbral === p.umbral" [class.ideal]="!u.normalesBloqueadas && !u.ofensivasQuePasan">Umbral {{ u.umbral }}: {{ u.normalesBloqueadas }} normales bloqueadas · {{ u.ofensivasQuePasan }} ofensivas pasan</span>
                }
              </div>
              <div class="an-tabla-caja">
                <table class="an-tabla">
                  <thead><tr><th>Frase</th><th>Debe</th><th>Lista</th><th>IA (puntaje más alto)</th><th>Resultado</th></tr></thead>
                  <tbody>
                    @for (r of p.filas; track $index) {
                      <tr [class.an-error]="!r.correcta">
                        <td class="an-mensaje">{{ r.texto }}</td>
                        <td>{{ r.grupo === 'normal' ? 'Pasar' : 'Bloquear' }}</td>
                        <td>{{ r.lista || '—' }}</td>
                        <td>{{ r.maximo.toFixed(2) }} {{ r.categoria }}{{ r.flagged ? ' · marcada' : '' }}</td>
                        <td>{{ r.correcta ? '✅' : '❌' }} {{ r.bloqueada ? 'Bloqueada' : 'Pasa' }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>
          }
          <p class="an-nota">«Rechazado»: no se publicó por lenguaje ofensivo. «Publicado sin IA»: la IA no respondió y se publicó solo con la lista de palabras; revíselo y desactívelo si hace falta. Se borra solo a los 90 días.</p>
        </div>
      }
    </div>
  `,
  styles: [`
    .an { display: flex; flex-direction: column; gap: 14px; }
    .an-panel { padding: 16px 18px; h2 { font-size: 15px; margin: 0 0 12px; } }
    .an-titulo { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; h2 { margin: 0; } }
    .an-filtros { display: flex; gap: 10px; align-items: center; font-size: 13px;
      select { height: 34px; padding: 0 0.6rem; border-radius: 8px; border: 1px solid var(--border-color); background: var(--surface-color); color: var(--text-main); }
      label { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; } }
    .an-tabla-caja { overflow: auto; max-height: 560px; }
    .an-tabla { width: 100%; border-collapse: collapse; font-size: 13px;
      /* Una sola fila fija: título arriba y filtro debajo, en la misma celda (fondo opaco y sombra para tapar lo que pasa por detrás) */
      th { position: sticky; top: 0; z-index: 2; text-align: center; font-size: 11px; font-weight: 700; text-transform: uppercase; color: var(--text-muted);
        padding: 8px 6px 7px; border-bottom: 1px solid var(--border-color); background: var(--surface-color); white-space: nowrap; vertical-align: top;
        box-shadow: 0 1px 0 var(--border-color);
        input { display: block; width: 100%; min-width: 70px; height: 28px; margin-top: 6px; padding: 2px 8px; font-size: 12px; font-weight: 400; text-transform: none;
          border-radius: 6px; border: 1px solid var(--border-color); background: var(--surface-raised); color: var(--text-main); } }
      .an-th { display: block; }
      td { padding: 8px 10px; border-bottom: 1px solid var(--border-color); color: var(--text-main); vertical-align: top;
        small { display: block; font-size: 11px; color: var(--text-muted); } }
      tr.apagado td { opacity: 0.6; } }
    .an-mensaje { min-width: 260px; white-space: normal; word-break: break-word; a { color: var(--brand-600); font-weight: 700; margin-left: 4px; } }
    .an-estado { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap;
      &.activo { background: rgba(10, 172, 35, 0.14); color: #0aac23; } &.programado { background: rgba(51, 140, 237, 0.14); color: #338ced; }
      &.vencido { background: rgba(148, 163, 184, 0.18); color: var(--text-muted); } &.desactivado { background: rgba(220, 60, 61, 0.12); color: #dc3c3d; } }
    .an-acciones { white-space: nowrap; display: flex; gap: 6px; }
    .an-btn { padding: 0.35rem 0.7rem; border-radius: 0.5rem; border: 1px solid var(--border-color); background: none; color: var(--text-main);
      font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
      &.an-peligro { color: #dc3c3d; border-color: rgba(220, 60, 61, 0.4); }
      &.an-primario { background: var(--brand-600); border-color: var(--brand-600); color: #fff; } &:disabled { opacity: 0.55; cursor: not-allowed; } }
    .an-editor { display: flex; flex-direction: column; gap: 6px; min-width: 320px;
      textarea, select, input { padding: 0.45rem 0.6rem; border-radius: 8px; border: 1px solid var(--brand-600); background: var(--surface-raised); color: var(--text-main); font: inherit; font-size: 13px; }
      textarea { resize: vertical; } small { text-align: right; } }
    .an-ed-fila { display: flex; gap: 6px; select { flex: none; } input { flex: 1; min-width: 0; } }
    .an-ed-botones { justify-content: flex-end; }
    .an-wa { display: inline-grid; place-items: center; width: 24px; height: 24px; margin-left: 4px; vertical-align: middle; border-radius: 50%; background: rgba(37, 211, 102, 0.14); &:hover { background: rgba(37, 211, 102, 0.3); } }
    .an-prueba { margin: 10px 0; padding: 12px; border-radius: 10px; border: 1px dashed var(--border-color);
      h3 { font-size: 14px; margin: 0 0 8px; } tr.an-error td { background: rgba(220, 60, 61, 0.1); } }
    .an-umbrales { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px;
      span { font-size: 12px; padding: 3px 9px; border-radius: 999px; background: rgba(148, 163, 184, 0.14); }
      span.ideal { background: rgba(10, 172, 35, 0.14); color: #0aac23; } span.actual { font-weight: 800; outline: 1px solid var(--brand-600); } }
    .an-sub { font-size: 12px; font-weight: 500; color: var(--text-muted); margin-left: 6px; }
    .an-vacio { text-align: center; color: var(--text-muted) !important; padding: 1.5rem !important; }
    .an-nota { font-size: 12px; color: var(--text-muted); margin: 8px 0 0; }
    .an-aviso { padding: 10px 12px; border-radius: 10px; background: rgba(251, 179, 21, 0.1); border: 1px dashed rgba(251, 179, 21, 0.6); color: var(--text-main); }
  `]
})
export class AnunciosComponent implements OnInit {
  private readonly svc = inject(AnunciosService);
  private readonly session = inject(SessionService);
  readonly columnas: Columna[] = [
    { clave: 'estado', texto: 'Estado' }, { clave: 'mensaje', texto: 'Mensaje' }, { clave: 'tipo', texto: 'Tipo' },
    { clave: 'remitente', texto: 'Remitente' }, { clave: 'inicio', texto: 'Desde' }, { clave: 'fin', texto: 'Vence' }
  ];
  cargando = signal(true);
  error = signal('');
  anuncios = signal<Anuncio[]>([]);
  moderador = signal(false);
  puedeCrear = signal(false);
  maxActivos = signal(2);
  soloMios = signal(false);
  fEstado = signal('');
  filtros = signal<Record<string, string>>({});
  nombre = computed(() => this.session.user()?.nombre || '');
  miId = signal(0);
  vigentesMios = computed(() => this.anuncios().filter(a => a.creado_por === this.miId() && (a.estado === 'activo' || a.estado === 'programado')).length);
  icono = iconoAnuncio;
  readonly tipos = TIPOS_ANUNCIO;
  // Edición en la fila (solo el creador, anuncios vigentes)
  editando = signal<Anuncio | null>(null);
  edMensaje = signal('');
  edTipo = signal<TipoAnuncio>('info');
  edEnlace = signal('');
  guardando = signal(false);
  editar(a: Anuncio): void {
    this.editando.set(a); this.edMensaje.set(a.mensaje); this.edTipo.set(a.tipo); this.edEnlace.set(a.enlace || '');
  }
  async guardarEdicion(a: Anuncio): Promise<void> {
    this.guardando.set(true);
    try {
      avisar(await this.svc.editar(a.id, { mensaje: this.edMensaje().trim(), tipo: this.edTipo(), enlace: this.edEnlace().trim() }), 'exito');
      this.editando.set(null);
    } catch (e: any) {
      avisar(e.message || 'No se pudo guardar.', 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  tabla = computed(() => {
    const f = this.filtros();
    return this.anuncios().filter(a =>
      (!this.soloMios() || a.creado_por === this.miId()) &&
      (!this.fEstado() || a.estado === this.fEstado()) &&
      Object.entries(f).every(([k, v]) => !v || this.texto(a, k).toLowerCase().includes(v.toLowerCase())));
  });

  constructor() {
    // Recargar cuando se publica o desactiva (también desde la ventana rápida)
    effect(() => { this.svc.version(); untracked(() => this.cargar()); });
  }
  ngOnInit(): void { /* la carga la hace el efecto */ }

  async cargar(): Promise<void> {
    this.error.set('');
    try {
      const d = await this.svc.lista();
      this.anuncios.set(d.anuncios.map(a => ({ ...a, creado_por: Number(a.creado_por) })));
      this.moderador.set(d.moderador);
      this.miId.set(Number(d.yo));
      this.puedeCrear.set(d.puedeCrear);
      this.maxActivos.set(d.maxActivos);
      if (d.moderador) void this.cargarModeracion();
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión');
    } finally {
      this.cargando.set(false);
    }
  }
  // ---------- Registro de moderación (administración y superadmin) ----------
  registrosMod = signal<RegistroModeracion[]>([]);
  modGlobal = signal(false);
  modIA = signal(true);
  modCargando = signal(false);
  filtrosMod = signal<Record<string, string>>({});
  columnasMod = computed<Columna[]>(() => [
    { clave: 'fecha', texto: 'Fecha' }, { clave: 'resultado', texto: 'Resultado' }, { clave: 'motivo', texto: 'Motivo' },
    { clave: 'texto', texto: 'Texto' }, { clave: 'usuario', texto: 'Usuario' },
    ...(this.modGlobal() ? [{ clave: 'capitulo', texto: 'Capítulo' }] : []), { clave: 'accion', texto: 'Al' }
  ]);
  tablaMod = computed(() => {
    const f = this.filtrosMod();
    return this.registrosMod().filter(m => Object.entries(f).every(([k, v]) => !v || this.textoMod(m, k).toLowerCase().includes(v.toLowerCase())));
  });
  filtrarMod(k: string, v: string): void { this.filtrosMod.set({ ...this.filtrosMod(), [k]: v }); }
  textoMod(m: RegistroModeracion, k: string): string {
    switch (k) {
      case 'fecha': return this.fecha(m.fecha);
      case 'resultado': return m.resultado === 'rechazado' ? 'Rechazado' : 'Publicado sin IA';
      case 'motivo': return m.resultado === 'sin_ia' ? 'La IA no respondió' : `${m.fuente === 'lista' ? 'Lista de palabras' : 'IA'}: ${m.motivo || ''}`;
      case 'accion': return (m.accion === 'crear' ? 'Publicar' : 'Editar') + (m.id_anuncio ? ` (#${m.id_anuncio})` : '');
      case 'usuario': return m.usuario || '';
      case 'capitulo': return m.capitulo || '';
      default: return m.texto;
    }
  }
  prueba = signal<PruebaModeracion | null>(null);
  probando = signal(false);
  correctas(p: PruebaModeracion): number { return p.filas.filter(f => f.correcta).length; }
  async probarIA(): Promise<void> {
    this.probando.set(true);
    try { this.prueba.set(await this.svc.probarIA()); }
    catch (e: any) { avisar(e.message || 'No se pudo probar la IA.', 'error'); }
    finally { this.probando.set(false); }
  }
  async cargarModeracion(): Promise<void> {
    this.modCargando.set(true);
    try {
      const d = await this.svc.moderacion();
      this.registrosMod.set(d.registros); this.modGlobal.set(d.global); this.modIA.set(d.iaConfigurada);
    } catch (e: any) { avisar(e.message || 'No se pudo cargar la moderación.', 'error'); }
    finally { this.modCargando.set(false); }
  }

  async desactivar(a: Anuncio): Promise<void> {
    const ajeno = a.creado_por !== this.miId();
    const ok = await confirmar(`${ajeno ? `Este anuncio es de ${a.remitente}. ` : ''}Dejará de verse en la cinta de todos los usuarios del capítulo.`,
      { titulo: 'Desactivar anuncio', aceptar: 'Desactivar', peligro: true });
    if (!ok) return;
    try { avisar(await this.svc.desactivar(a.id), 'exito'); } catch (e: any) { avisar(e.message, 'error'); }
  }
  duplicar(a: Anuncio): void {
    this.svc.borrador.set({ mensaje: a.mensaje, tipo: a.tipo, enlace: a.enlace || '' });
    this.svc.formularioAbierto.set(true);
  }
  wa(a: Anuncio): string | null { return enlaceWhatsapp(a.whatsapp_remitente, `Hola ${a.remitente || ''}, te escribo por tu anuncio en AgroAzuero: "${a.mensaje.slice(0, 80)}"`); }
  filtrar(k: string, v: string): void { this.filtros.set({ ...this.filtros(), [k]: v }); }
  textoEstado(a: Anuncio): string { return { activo: 'Activo', programado: 'Programado', vencido: 'Vencido', desactivado: 'Desactivado' }[a.estado]; }
  textoTipo(a: Anuncio): string { return TIPOS_ANUNCIO.find(t => t.v === a.tipo)?.t || a.tipo; }
  fecha(iso: string): string { return iso ? `${iso.slice(0, 10).split('-').reverse().join('/')} ${iso.slice(11, 16)}` : ''; }
  private texto(a: Anuncio, k: string): string {
    switch (k) {
      case 'estado': return this.textoEstado(a);
      case 'tipo': return this.textoTipo(a);
      case 'remitente': return `${a.remitente} ${a.rol_remitente || ''}`;
      case 'inicio': return this.fecha(a.inicio);
      case 'fin': return this.fecha(a.fin);
      default: return a.mensaje;
    }
  }
}
