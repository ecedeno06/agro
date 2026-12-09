import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { avisar, confirmar, pedirIdentidad } from '../../core/avisos/avisos';
import { SessionService } from '../../core/services/session.service';
import { Anuncio, AnunciosService, BloqueoAnuncios, RegistroModeracion, PruebaModeracion, TIPOS_ANUNCIO, TipoAnuncio, iconoAnuncio } from '../../core/anuncios/anuncios.service';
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

      <!-- Métricas: al tocarlas filtran la tabla correspondiente -->
      <div class="an-metricas" role="group" aria-label="Métricas de anuncios">
        <button type="button" class="an-met" [class.activa]="metrica() === 'publicados'" (click)="verMetrica('publicados')">
          <span class="an-met-n">{{ anuncios().length }}</span><span>📢 {{ moderador() ? 'Publicados' : 'Mis publicados' }}</span>
        </button>
        <button type="button" class="an-met" [class.activa]="metrica() === 'activos'" (click)="verMetrica('activos')">
          <span class="an-met-n">{{ activos() }}</span><span>🟢 En la cinta</span>
        </button>
        <button type="button" class="an-met morada" [class.activa]="metrica() === 'votaciones'" (click)="verMetrica('votaciones')" title="Ver solo las votaciones con sus resultados">
          <span class="an-met-n">{{ votaciones() }}</span><span>🗳️ Votaciones</span>
        </button>
        @if (moderador()) {
          <button type="button" class="an-met roja" [class.activa]="metrica() === 'ia'" (click)="verMetrica('ia')" title="Rechazados por la IA (OpenAI)">
            <span class="an-met-n">{{ rechazadosIA() }}</span><span>🤖 Rechazados por la IA</span>
          </button>
          <button type="button" class="an-met roja" [class.activa]="metrica() === 'lista'" (click)="verMetrica('lista')" title="Rechazados por la lista de palabras ofensivas">
            <span class="an-met-n">{{ rechazadosLista() }}</span><span>🤬 Ofensivos (palabras)</span>
          </button>
          <button type="button" class="an-met" [class.activa]="metrica() === 'bloqueados'" (click)="verMetrica('bloqueados')">
            <span class="an-met-n">{{ bloqueadosVigentes() }}</span><span>🚫 Usuarios bloqueados</span>
          </button>
        }
      </div>

      @if (bloqueo(); as b) {
        <div class="glass-card an-panel an-bloqueado">
          <h2>🚫 No puede publicar anuncios</h2>
          <p>{{ b.mensaje }}</p>
          <p class="an-nota">Si cree que es un error, hable con la administración o la tesorería de su capítulo.</p>
        </div>
      }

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

      <div class="glass-card an-panel" id="an-tabla-anuncios">
        <div class="an-titulo">
          <h2>{{ soloVotaciones() ? '🗳️ Votaciones y sus resultados' : moderador() ? 'Anuncios del capítulo' : 'Mis anuncios' }}</h2>
          @if (soloVotaciones()) { <button type="button" class="an-chip" (click)="verMetrica('votaciones')">Ver todos los anuncios ✕</button> }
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
                          <select [ngModel]="edTipo()" (ngModelChange)="edTipo.set($event)" aria-label="Tipo" [disabled]="a.tipo === 'votacion'">
                            @for (t of tipos; track t.v) { @if (t.v !== 'votacion' || a.tipo === 'votacion') { <option [value]="t.v">{{ t.icono }} {{ t.t }}</option> } }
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
                      @if (a.editado_en) { <small>(editado)</small> }
                      @if (a.tipo === 'votacion') {
                        <div class="an-vot">
                          @for (o of (a.opciones || []); track $index; let i = $index) {
                            <span class="an-vot-op"><span class="an-vot-barra" [style.width.%]="pctVoto(a, i)"></span><span class="an-vot-txt">{{ o }}: <b>{{ (a.conteo || [])[i] || 0 }}</b> ({{ pctVoto(a, i) }}%)</span></span>
                          }
                          <small>🔒 Voto secreto · {{ a.estado === 'activo' ? 'abierta' : a.estado === 'programado' ? 'todavía no empieza' : 'cerrada' }}</small>
                          <span class="an-quorum" [class.ok]="a.quorum_alcanzado" [class.no]="!a.quorum_alcanzado && (a.estado === 'vencido' || a.estado === 'desactivado')">
                            Votaron {{ a.total_votos || 0 }} de {{ a.miembros || 0 }} ({{ a.participacion || 0 }}%) · quórum {{ a.quorum || 51 }}% ({{ a.votos_necesarios || 0 }} votos) ·
                            @if (a.quorum_alcanzado) { {{ a.estado === 'activo' || a.estado === 'programado' ? '✅ quórum alcanzado' : '✅ Válida' }} }
                            @else if (a.estado === 'vencido' || a.estado === 'desactivado') { ❌ Sin quórum: no es válida }
                            @else { faltan {{ a.faltan_votos }} voto(s) }
                          </span>
                        </div>
                      }</td>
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
                <tr><td [attr.colspan]="columnas.length + 1" class="an-vacio">{{ cargando() ? 'Cargando…' : soloVotaciones() ? 'Todavía no hay votaciones. Cree una con el tipo «🗳️ Votación».' : 'No hay anuncios.' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <p class="an-nota">Vencen solos al cumplirse los días. Solo quien lo creó, la administración o la tesorería del capítulo y el superadmin pueden desactivarlo antes.</p>
      </div>

      @if (moderador()) {
        <!-- Registro de moderación: solo administración del capítulo y superadmin -->
        <div class="glass-card an-panel" id="an-moderacion">
          <div class="an-titulo">
            <h2>🛡️ Moderación <small class="an-sub">últimos 90 días{{ modGlobal() ? ' · todos los capítulos' : '' }}</small></h2>
            @if (fFuente()) {
              <button type="button" class="an-chip" (click)="fFuente.set(''); metrica.set('')">{{ fFuente() === 'ia' ? 'Solo rechazados por la IA' : 'Solo ofensivos (palabras)' }} ✕</button>
            }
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
                    <td class="an-usuario">{{ m.usuario }}
                      @if (m.id_usuario && m.id_usuario !== miId()) {
                        @if (bloqueoDe(m.id_usuario); as bv) {
                          <span class="an-bloq-tag" [title]="bv.motivo">🚫 Bloqueado {{ bv.hasta ? 'hasta ' + fecha(bv.hasta) : '(indefinido)' }}</span>
                        } @else {
                          <button type="button" class="an-btn an-peligro an-bloq-btn" (click)="abrirBloqueo(m.id_usuario, m.usuario || 'este usuario', m.id_capitulo)"
                                  title="Quitarle a este usuario el permiso de publicar anuncios por un tiempo">🚫 Bloquear usuario</button>
                        }
                      } @else if (m.id_usuario === miId()) {
                        <small title="Nadie puede bloquearse a sí mismo">(es usted)</small>
                      }
                    </td>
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

        <!-- Usuarios bloqueados para publicar -->
        <div class="glass-card an-panel" id="an-bloqueos">
          <div class="an-titulo">
            <h2>🚫 Usuarios bloqueados <small class="an-sub">vigentes y últimos 90 días</small></h2>
            <div class="an-ed-fila">
              <label class="an-filtros"><input type="checkbox" [ngModel]="soloVigentes()" (ngModelChange)="soloVigentes.set($event)" /> Solo vigentes</label>
              <button type="button" class="an-btn an-peligro-lleno" (click)="abrirBloqueo(0, '', null)">🚫 Bloquear un usuario</button>
            </div>
          </div>
          <div class="an-tabla-caja">
            <table class="an-tabla">
              <thead><tr><th>Usuario</th>@if (modGlobal()) { <th>Capítulo</th> }<th>Motivo</th><th>Desde</th><th>Hasta</th><th>Estado</th><th>Bloqueó</th><th></th></tr></thead>
              <tbody>
                @for (b of tablaBloqueos(); track b.id) {
                  <tr [class.apagado]="b.estado !== 'vigente'">
                    <td>{{ b.usuario }}</td>
                    @if (modGlobal()) { <td>{{ b.capitulo || 'Todos' }}</td> }
                    <td class="an-mensaje">{{ b.motivo }}</td>
                    <td>{{ fecha(b.desde) }}</td>
                    <td>{{ b.hasta ? fecha(b.hasta) : 'Indefinido' }}</td>
                    <td><span class="an-estado" [class]="'an-estado ' + (b.estado === 'vigente' ? 'desactivado' : 'vencido')">{{ b.estado === 'vigente' ? 'Vigente' : b.estado === 'vencido' ? 'Venció' : 'Levantado' }}</span>
                      @if (b.levantado_por) { <small>Levantó: {{ b.levantado_por }}</small> }</td>
                    <td>{{ b.automatico ? '🤖 Automático' : b.bloqueado_por }}</td>
                    <td class="an-acciones">
                      @if (b.puede_levantar) { <button type="button" class="an-btn" (click)="levantar(b)">Levantar bloqueo</button> }
                    </td>
                  </tr>
                } @empty {
                  <tr><td [attr.colspan]="modGlobal() ? 8 : 7" class="an-vacio">No hay usuarios bloqueados.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <p class="an-nota">El bloqueado no puede crear ni editar anuncios, y sus anuncios vigentes salen de la cinta. Le llega un aviso al bloquearlo y al levantarlo. Además, quien junte 3 anuncios rechazados en 7 días queda bloqueado 7 días automáticamente.</p>
        </div>
      }

      @if (bloqueando(); as bq) {
        <div class="an-modal-fondo" (click)="bloqueando.set(null)">
          <div class="an-modal glass-card" role="dialog" aria-modal="true" aria-label="Bloquear usuario" (click)="$event.stopPropagation()">
            <h2>🚫 {{ bq.id_usuario ? 'Bloquear a ' + bq.nombre : 'Bloquear un usuario' }}</h2>
            @if (!bq.id_usuario) {
              <label class="an-campo"><span>Busque al usuario por su nombre</span>
                <input type="search" placeholder="Escriba al menos 2 letras" [ngModel]="bqBuscar()" (ngModelChange)="buscarUsuario($event)" autofocus />
              </label>
              <div class="an-resultados">
                @for (u of bqResultados(); track u.id_usuario) {
                  <button type="button" (click)="bloqueando.set({ id_usuario: u.id_usuario, nombre: u.nombre, id_capitulo: u.id_capitulo })">
                    <strong>{{ u.nombre }}</strong>@if (u.capitulos) { <small>{{ u.capitulos }}</small> }
                  </button>
                } @empty {
                  @if (bqBuscar().trim().length >= 2) { <p class="an-nota">No se encontró ningún usuario con ese nombre.</p> }
                }
              </div>
            } @else {
            <p class="an-nota">No podrá crear ni editar anuncios, y sus anuncios vigentes saldrán de la cinta.
              @if (rechazosDe(bq.id_usuario); as n) { Tiene {{ n }} anuncio(s) rechazado(s) en los últimos 90 días. }</p>
            <label class="an-campo"><span>Duración</span>
              <select [ngModel]="bqDuracion()" (ngModelChange)="bqDuracion.set($event)">
                <option value="7">7 días</option><option value="30">30 días</option><option value="indefinido">Indefinido (hasta que se levante)</option>
              </select>
            </label>
            <label class="an-campo"><span>Motivo (lo verá el usuario)</span>
              <textarea rows="3" maxlength="300" [ngModel]="bqMotivo()" (ngModelChange)="bqMotivo.set($event)"></textarea>
            </label>
            @if (modGlobal()) {
              <label class="an-filtros"><input type="checkbox" [ngModel]="bqTodos()" (ngModelChange)="bqTodos.set($event)" /> En todos los capítulos</label>
            }
            }
            <div class="an-ed-fila an-ed-botones">
              <button type="button" class="an-btn" (click)="bloqueando.set(null)">Cancelar</button>
              <button type="button" class="an-btn an-peligro-lleno" (click)="bloquear()" [disabled]="!bq.id_usuario || bloqueandoEnvio() || bqMotivo().trim().length < 5">{{ bloqueandoEnvio() ? 'Bloqueando…' : 'Bloquear' }}</button>
            </div>
          </div>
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
    .an-metricas { display: flex; flex-wrap: wrap; gap: 10px; }
    .an-met { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 150px; padding: 10px 16px; border-radius: 14px;
      border: 1px solid var(--border-color); background: var(--surface-color); color: var(--text-main); font: inherit; font-size: 12.5px; cursor: pointer; text-align: left;
      transition: border-color .15s, background .15s;
      &:hover { border-color: var(--brand-600); }
      &.activa { border-color: var(--brand-600); background: rgba(13, 148, 136, 0.12); box-shadow: 0 0 0 1px var(--brand-600) inset; }
      &.roja .an-met-n { color: #dc3c3d; } &.morada .an-met-n { color: #7c3aed; } }
    .an-met-n { font-size: 22px; font-weight: 800; line-height: 1.1; }
    .an-chip { padding: 3px 10px; border-radius: 999px; border: 1px solid var(--brand-600); background: rgba(13, 148, 136, 0.12); color: var(--text-main); font: inherit; font-size: 12px; cursor: pointer; }
    .an-bloqueado { border: 1px solid rgba(220, 60, 61, 0.5); p { margin: 0 0 6px; } }
    .an-usuario { min-width: 170px; }
    .an-vot { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; max-width: 360px; }
    .an-vot-op { position: relative; overflow: hidden; display: block; padding: 3px 8px; border-radius: 6px; border: 1px solid var(--border-color); font-size: 12px; }
    .an-vot-barra { position: absolute; inset: 0 auto 0 0; background: rgba(124, 58, 237, 0.18); }
    .an-vot-txt { position: relative; }
    .an-quorum { font-size: 12px; font-weight: 600; padding: 3px 8px; border-radius: 6px; background: rgba(251, 179, 21, 0.12); color: var(--text-main);
      &.ok { background: rgba(10, 172, 35, 0.14); } &.no { background: rgba(220, 60, 61, 0.12); color: #dc3c3d; } }
    .an-campo input { padding: 0.5rem 0.6rem; border-radius: 8px; border: 1px solid var(--border-color); background: var(--surface-raised); color: var(--text-main); font: inherit; font-size: 13px; }
    .an-resultados { display: flex; flex-direction: column; gap: 4px; max-height: 240px; overflow: auto;
      button { display: flex; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border-color);
        background: var(--surface-color); color: var(--text-main); font: inherit; font-size: 13px; text-align: left; cursor: pointer;
        &:hover { border-color: #dc3c3d; } small { color: var(--text-muted); } } }
    .an-bloq-btn { display: block; margin-top: 6px; white-space: nowrap; }
    .an-bloq-tag { display: inline-block; margin-top: 6px; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; background: rgba(220, 60, 61, 0.12); color: #dc3c3d; }
    .an-peligro-lleno { background: #dc3c3d !important; border-color: #dc3c3d !important; color: #fff !important; }
    .an-modal-fondo { position: fixed; inset: 0; z-index: 1000; background: rgba(0, 0, 0, 0.65); backdrop-filter: blur(3px); display: grid; place-items: center; padding: 16px; }
    .an-modal { width: min(460px, 100%); padding: 18px 20px; background: var(--surface-color) !important; border: 1px solid var(--border-color); border-radius: 16px; box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45); display: flex; flex-direction: column; gap: 10px; h2 { font-size: 16px; margin: 0; } }
    .an-campo { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--text-muted);
      select, textarea { padding: 0.5rem 0.6rem; border-radius: 8px; border: 1px solid var(--border-color); background: var(--surface-raised); color: var(--text-main); font: inherit; font-size: 13px; } }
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

  // ---------- Métricas (pastillas) ----------
  bloqueo = signal<{ mensaje: string; hasta: string | null; automatico: boolean } | null>(null);
  metrica = signal<'' | 'publicados' | 'activos' | 'votaciones' | 'ia' | 'lista' | 'bloqueados'>('');
  /** Mostrar solo votaciones en la tabla (pastilla «Votaciones»). */
  soloVotaciones = signal(false);
  votaciones = computed(() => this.anuncios().filter(a => a.tipo === 'votacion').length);
  /** Filtro del registro de moderación por quién rechazó: '' todos, 'ia' o 'lista'. */
  fFuente = signal<'' | 'ia' | 'lista'>('');
  activos = computed(() => this.anuncios().filter(a => a.estado === 'activo').length);
  rechazadosIA = computed(() => this.registrosMod().filter(m => m.resultado === 'rechazado' && m.fuente === 'ia').length);
  rechazadosLista = computed(() => this.registrosMod().filter(m => m.resultado === 'rechazado' && m.fuente === 'lista').length);
  bloqueadosVigentes = computed(() => this.bloqueos().filter(b => b.estado === 'vigente').length);
  /** Al tocar una pastilla: aplica su filtro y lleva a la tabla. Tocarla otra vez quita el filtro. */
  verMetrica(m: 'publicados' | 'activos' | 'votaciones' | 'ia' | 'lista' | 'bloqueados'): void {
    const quitar = this.metrica() === m;
    this.metrica.set(quitar ? '' : m);
    let destino = 'an-tabla-anuncios';
    this.soloVotaciones.set(m === 'votaciones' && !quitar);
    if (m === 'votaciones') {
      this.fEstado.set('');
      this.soloMios.set(false);
    } else if (m === 'publicados' || m === 'activos') {
      this.fEstado.set(quitar || m === 'publicados' ? '' : 'activo');
      this.soloMios.set(false);
    } else if (m === 'ia' || m === 'lista') {
      this.fFuente.set(quitar ? '' : m);
      destino = 'an-moderacion';
    } else {
      this.soloVigentes.set(!quitar);
      destino = 'an-bloqueos';
    }
    if (!quitar) setTimeout(() => document.getElementById(destino)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  }

  // ---------- Bloqueos ----------
  bloqueos = signal<BloqueoAnuncios[]>([]);
  soloVigentes = signal(false);
  tablaBloqueos = computed(() => this.bloqueos().filter(b => !this.soloVigentes() || b.estado === 'vigente'));
  bloqueando = signal<{ id_usuario: number; nombre: string; id_capitulo: number | null } | null>(null);
  bqDuracion = signal<'7' | '30' | 'indefinido'>('7');
  bqMotivo = signal('');
  bqTodos = signal(false);
  bloqueandoEnvio = signal(false);
  /** Bloqueo vigente del usuario (para mostrar «Bloqueado hasta…» en vez del botón). */
  bloqueoDe(id: number): BloqueoAnuncios | null { return this.bloqueos().find(b => b.estado === 'vigente' && b.id_usuario === Number(id)) || null; }
  rechazosDe(id: number): number { return this.registrosMod().filter(m => m.resultado === 'rechazado' && m.id_usuario === id).length; }
  bqBuscar = signal('');
  bqResultados = signal<{ id_usuario: number; nombre: string; id_capitulo: number | null; capitulos: string | null }[]>([]);
  private bqTemporizador: ReturnType<typeof setTimeout> | null = null;
  /** Búsqueda de usuarios para «Bloquear un usuario» (espera a que deje de escribir). */
  buscarUsuario(q: string): void {
    this.bqBuscar.set(q);
    if (this.bqTemporizador) clearTimeout(this.bqTemporizador);
    if (q.trim().length < 2) { this.bqResultados.set([]); return; }
    this.bqTemporizador = setTimeout(async () => {
      try { this.bqResultados.set(await this.svc.buscarUsuarios(q.trim())); } catch (e: any) { avisar(e.message || 'No se pudo buscar.', 'error'); }
    }, 300);
  }
  abrirBloqueo(id_usuario: number, nombre: string, id_capitulo: number | null): void {
    this.bqBuscar.set('');
    this.bqResultados.set([]);
    this.bqDuracion.set('7');
    this.bqMotivo.set('Lenguaje ofensivo en los anuncios.');
    this.bqTodos.set(false);
    this.bloqueando.set({ id_usuario: Number(id_usuario), nombre, id_capitulo });
  }
  async bloquear(): Promise<void> {
    const bq = this.bloqueando();
    if (!bq) return;
    this.bloqueandoEnvio.set(true);
    try {
      avisar(await this.svc.bloquear({ id_usuario: bq.id_usuario, duracion: this.bqDuracion(), motivo: this.bqMotivo().trim(), id_capitulo: bq.id_capitulo, todos: this.bqTodos() }), 'exito');
      this.bloqueando.set(null);
    } catch (e: any) {
      avisar(e.message || 'No se pudo bloquear.', 'error');
    } finally {
      this.bloqueandoEnvio.set(false);
    }
  }
  async levantar(b: BloqueoAnuncios): Promise<void> {
    const ok = await confirmar(`${b.usuario} podrá volver a publicar anuncios.`, { titulo: 'Levantar bloqueo', aceptar: 'Levantar' });
    if (!ok) return;
    try { avisar(await this.svc.levantarBloqueo(b.id), 'exito'); } catch (e: any) { avisar(e.message, 'error'); }
  }
  async cargarBloqueos(): Promise<void> {
    try { this.bloqueos.set(await this.svc.bloqueos()); } catch { /* sin acceso: la sección no muestra nada */ }
  }

  tabla = computed(() => {
    const f = this.filtros();
    return this.anuncios().filter(a =>
      (!this.soloMios() || a.creado_por === this.miId()) &&
      (!this.fEstado() || a.estado === this.fEstado()) &&
      (!this.soloVotaciones() || a.tipo === 'votacion') &&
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
      this.bloqueo.set(d.bloqueo || null);
      if (d.moderador) { void this.cargarModeracion(); void this.cargarBloqueos(); }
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
    const fuente = this.fFuente();
    return this.registrosMod().filter(m => (!fuente || (m.resultado === 'rechazado' && m.fuente === fuente)) && Object.entries(f).every(([k, v]) => !v || this.textoMod(m, k).toLowerCase().includes(v.toLowerCase())));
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
    const clave = await pedirIdentidad(`${ajeno ? `Este anuncio es de ${a.remitente}. ` : ''}Dejará de verse en la cinta de todos los usuarios del capítulo. Para confirmar que es usted, use su contraseña${this.svc.con2FA() ? ' o el código de su autenticador' : ''}.`,
      { titulo: 'Desactivar anuncio', aceptar: 'Desactivar', con2FA: this.svc.con2FA() });
    if (clave == null) return;
    try { avisar(await this.svc.desactivar(a.id, clave), 'exito'); } catch (e: any) { avisar(e.message, 'error'); }
  }
  duplicar(a: Anuncio): void {
    this.svc.borrador.set({ mensaje: a.mensaje, tipo: a.tipo, enlace: a.enlace || '' });
    this.svc.formularioAbierto.set(true);
  }
  wa(a: Anuncio): string | null { return enlaceWhatsapp(a.whatsapp_remitente, `Hola ${a.remitente || ''}, te escribo por tu anuncio en AgroAzuero: "${a.mensaje.slice(0, 80)}"`); }
  filtrar(k: string, v: string): void { this.filtros.set({ ...this.filtros(), [k]: v }); }
  textoEstado(a: Anuncio): string { return { activo: 'Activo', programado: 'Programado', vencido: 'Vencido', desactivado: 'Desactivado' }[a.estado]; }
  pctVoto(a: Anuncio, i: number): number { const t = a.total_votos || 0; return t ? Math.round(((a.conteo || [])[i] || 0) * 100 / t) : 0; }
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
