import { Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { MontoDirective } from '../../core/directives/monto.directive';
import { avisar, confirmar } from '../../core/avisos/avisos';

interface Ciclo { id_ciclo: number; nombre: string | null; estado: 'abierto' | 'cerrado'; desde: string; hasta: string | null;
  cosecha_esperada: number | null; costo: number; cosechado: number; costo_unidad: number | null; vendido: number; ingresos: number; usado: number; perdido: number; entregado: number; resultado: number; }
interface GastoProd {
  id_gasto: number; id_ciclo: number; fecha: string; tipo: string; descripcion: string | null; cantidad: number | null; unidad: string | null;
  monto: number; proveedor: string | null; notas: string | null; trabajo_propio: boolean; anios: number; grupo: string | null; monto_total: number | null; hectareas: number | null;
}
interface ProductoGasto { id: number; producto: string; unidad: string | null; area: number | null; activo: boolean; desde: string | null; hasta: string | null; }
export interface ResumenGasto { id_finca_producto: number; id_ciclo: number; nombre: string | null; desde: string; hasta: string | null; total: number; cantidad: number; }

const TIPOS = [
  { id: 'terreno', nombre: 'Preparación del terreno', icono: '🚜' },
  { id: 'semilla', nombre: 'Semilla o plantones', icono: '🌱' },
  { id: 'siembra', nombre: 'Siembra', icono: '🌾' },
  { id: 'abono', nombre: 'Abono o fertilizante', icono: '🧪' },
  { id: 'fumigacion', nombre: 'Fumigación', icono: '💨' },
  { id: 'riego', nombre: 'Riego', icono: '💧' },
  { id: 'maleza', nombre: 'Control de maleza', icono: '🌿' },
  { id: 'cultivo', nombre: 'Labores de cultivo', icono: '🧤' },
  { id: 'cosecha', nombre: 'Cosecha', icono: '🧺' },
  { id: 'mano_obra', nombre: 'Mano de obra (general)', icono: '👷' },
  { id: 'maquinaria', nombre: 'Maquinaria y combustible', icono: '⛽' },
  { id: 'alquiler', nombre: 'Alquiler de tierra', icono: '🏷️' },
  { id: 'alimento', nombre: 'Alimento, sal y melaza', icono: '🌽' },
  { id: 'medicina', nombre: 'Medicinas y veterinario', icono: '💉' },
  { id: 'ordeno', nombre: 'Ordeño', icono: '🥛' },
  { id: 'otro', nombre: 'Otro', icono: '📌' }
];
const JORNAL = 'jornales';
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const r2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Gastos de producción de un producto de la finca, por ciclo (siembra o período).
 * Muestra cuánto cuesta producir cada unidad y si el ciclo va ganando o perdiendo.
 * Solo los ve el dueño de la finca.
 * Está dentro del <form> de la finca → ngModel standalone y Enter bloqueado.
 */
@Component({
  selector: 'app-gastos-produccion',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective],
  templateUrl: './gastos-produccion.component.html',
  styleUrls: ['./productos-venta.component.scss', './gastos-produccion.component.scss']
})
export class GastosProduccionComponent implements OnChanges {
  @Input() idFinca!: number;
  /** Se abrió este panel (el padre cierra los demás). */
  @Output() abierto = new EventEmitter<void>();

  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly tipos = TIPOS;
  readonly so = { standalone: true };
  readonly hoy = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  /** La finca es del usuario: solo entonces se ofrecen los gastos. */
  propia = signal(false);
  private resumen = signal<Map<number, ResumenGasto>>(new Map());

  producto = signal<ProductoGasto | null>(null);
  ciclos = signal<Ciclo[]>([]);
  gastos = signal<GastoProd[]>([]);
  otros = signal<ProductoGasto[]>([]);
  /** Producido antes del primer ciclo: no tiene costo. */
  antes = signal(0);
  idCiclo = signal<number | null>(null);
  error = signal('');
  ocupado = signal(false);

  // Gasto
  editando = signal<number | null>(null);
  fecha = signal(this.hoy);
  tipo = signal('');
  descripcion = signal('');
  porJornales = signal(false);
  cantidad = signal<number | null>(null);
  unidad = signal('');
  pagoDia = signal<number | null>(null);
  montoFijo = signal<number | null>(null);
  proveedor = signal('');
  /** Hectáreas a las que se aplicó el gasto (opcional). */
  hectareas = signal<number | null>(null);
  notas = signal('');
  propio = signal(false);
  anios = signal<number | null>(1);
  repartir = signal<number[]>([]);

  // Ciclo
  formCiclo = signal<'nuevo' | 'editar' | null>(null);
  cNombre = signal('');
  cDesde = signal('');
  cHasta = signal('');
  cEsperada = signal<number | null>(null);

  // Filtros por columna
  fFecha = signal('');
  fTipo = signal('');
  fDetalle = signal('');

  ciclo = computed(() => this.ciclos().find(c => c.id_ciclo === this.idCiclo()) || null);
  hayAbierto = computed(() => this.ciclos().some(c => c.estado === 'abierto'));
  /** Se puede anotar en el ciclo abierto, o si el producto aún no tiene ciclos (el primero se crea solo). */
  puedeAnotar = computed(() => !this.ciclos().length || this.ciclo()?.estado === 'abierto');
  monto = computed(() => this.porJornales()
    ? r2((Number(this.cantidad()) || 0) * (Number(this.pagoDia()) || 0))
    : Number(this.montoFijo()) || 0);

  delCiclo = computed(() => this.gastos().filter(g => g.id_ciclo === this.idCiclo()));
  totales = computed(() => {
    const l = this.delCiclo();
    const total = r2(l.reduce((s, g) => s + g.monto, 0));
    const propio = r2(l.filter(g => g.trabajo_propio).reduce((s, g) => s + g.monto, 0));
    const porTipo = TIPOS.map(t => ({ ...t, total: r2(l.filter(g => g.tipo === t.id).reduce((s, g) => s + g.monto, 0)) }))
      .filter(t => t.total > 0).sort((a, b) => b.total - a.total)
      .map(t => ({ ...t, parte: Math.round((t.total / total) * 100) }));
    return { total, propio, pagado: r2(total - propio), porTipo };
  });
  hayFiltros = computed(() => !!(this.fFecha() || this.fTipo() || this.fDetalle()));
  filtrados = computed(() => {
    const limpio = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    const fecha = this.fFecha().trim(), det = limpio(this.fDetalle());
    return this.delCiclo().filter(g =>
      (!fecha || this.fechaCorta(g.fecha).includes(fecha)) &&
      (!this.fTipo() || g.tipo === this.fTipo()) &&
      (!det || limpio([g.descripcion, g.proveedor, g.notas].filter(Boolean).join(' ')).includes(det)));
  });
  /** Vista previa del reparto entre productos: por hectáreas si todos las tienen; si no, en partes iguales. */
  reparto = computed(() => {
    const p = this.producto();
    const otros = this.otros().filter(o => this.repartir().includes(o.id));
    if (!p || !otros.length) return null;
    const todos = [p, ...otros];
    const porArea = todos.every(x => Number(x.area) > 0);
    const suma = todos.reduce((s, x) => s + (porArea ? Number(x.area) : 1), 0);
    return { porArea, filas: todos.map(x => ({ producto: x.producto, monto: r2(this.monto() * (porArea ? Number(x.area) : 1) / suma) })) };
  });

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['idFinca'] && this.idFinca) {
      this.cerrar();
      this.propia.set(false);
      this.resumen.set(new Map());
      void this.cargarResumen();
    }
  }

  resumenDe(idFP: number): ResumenGasto | undefined { return this.resumen().get(idFP); }
  nombreTipo(id: string): string { const t = TIPOS.find(x => x.id === id); return t ? `${t.icono} ${t.nombre}` : id; }
  fechaCorta(iso: string): string { const [a, m, d] = iso.split('-'); return `${d}/${m}/${a}`; }
  /** «Siembra de verano» o, sin nombre, «dic 2026 – mar 2027». */
  nombreCiclo(c: { nombre: string | null; desde: string; hasta: string | null }): string {
    const mes = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
    return c.nombre || `${mes(c.desde)} – ${c.hasta ? mes(c.hasta) : 'hoy'}`;
  }

  private async pedir(ruta: string, method = 'GET', body?: unknown): Promise<any> {
    const token = localStorage.getItem('agro_session_token');
    let res: Response;
    try {
      res = await fetch(`${environment.apiUrl}/produccion-gastos${ruta}`, {
        method, cache: 'no-store',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      });
    } catch { throw new Error('Error de conexión.'); }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || 'No se pudo completar.');
    return data;
  }

  async cargarResumen(): Promise<void> {
    const finca = this.idFinca;
    try {
      const d = await this.pedir(`/resumen?finca_id=${finca}`);
      if (finca !== this.idFinca) return;
      this.propia.set(!!d?.propia);
      this.resumen.set(new Map((d?.productos || []).map((r: ResumenGasto) => [Number(r.id_finca_producto), r])));
    } catch { /* sin resumen: la tarjeta queda sin el dato */ }
  }

  async abrir(idFP: number): Promise<void> {
    this.abierto.emit();
    this.idCiclo.set(null);
    this.formCiclo.set(null);
    this.limpiarFiltros();
    this.limpiarForm();
    this.error.set('');
    try {
      await this.cargar(idFP);
      setTimeout(() => this.el.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch (e: any) { avisar(e.message, 'error'); }
  }

  cerrar(): void { this.producto.set(null); this.error.set(''); }

  private async cargar(idFP: number): Promise<void> {
    const d = await this.pedir(`/producto/${idFP}`);
    const ciclos: Ciclo[] = (d.ciclos || []).map((c: any) => ({ ...c, id_ciclo: Number(c.id_ciclo) }));
    this.ciclos.set(ciclos);
    this.gastos.set((d.gastos || []).map((g: any) => ({ ...g, id_gasto: Number(g.id_gasto), id_ciclo: Number(g.id_ciclo) })));
    this.otros.set(d.otros || []);
    this.antes.set(Number(d.antes_de_ciclos) || 0);
    if (!ciclos.some(c => c.id_ciclo === this.idCiclo())) this.idCiclo.set(ciclos[0]?.id_ciclo ?? null);
    this.producto.set(d.producto);
  }

  /** Ejecuta un cambio, muestra su mensaje y recarga. Devuelve la respuesta, o null si falló. */
  private async cambiar(ruta: string, method: string, body?: unknown): Promise<any> {
    const p = this.producto();
    if (!p || this.ocupado()) return null;
    this.ocupado.set(true);
    this.error.set('');
    try {
      const d = await this.pedir(ruta, method, body);
      avisar(d.message, 'exito');
      if (d.id_ciclo) this.idCiclo.set(Number(d.id_ciclo));
      try { await Promise.all([this.cargar(p.id), this.cargarResumen()]); }
      catch { this.error.set('El cambio se guardó, pero no se pudo actualizar la lista. Cierre y vuelva a abrir.'); }
      return d;
    } catch (e: any) {
      this.error.set(e.message);
      return null;
    } finally { this.ocupado.set(false); }
  }

  // --- Gastos --------------------------------------------------------------

  elegirCiclo(id: number): void { this.idCiclo.set(id); this.limpiarForm(); this.formCiclo.set(null); }

  elegirTipo(t: string): void {
    this.tipo.set(t);
    if (t === 'mano_obra') this.cambiarJornales(true);
  }

  cambiarJornales(si: boolean): void {
    if (si === this.porJornales()) return;
    this.porJornales.set(si);
    this.unidad.set('');
    if (!si) this.propio.set(false);
  }

  alternarReparto(id: number, si: boolean): void {
    this.repartir.set(si ? [...this.repartir(), id] : this.repartir().filter(x => x !== id));
  }

  limpiarForm(): void {
    this.editando.set(null);
    this.fecha.set(this.hoy);
    this.tipo.set('');
    this.descripcion.set('');
    this.porJornales.set(false);
    this.cantidad.set(null);
    this.unidad.set('');
    this.pagoDia.set(null);
    this.montoFijo.set(null);
    this.proveedor.set('');
    this.hectareas.set(null);
    this.notas.set('');
    this.propio.set(false);
    this.anios.set(1);
    this.repartir.set([]);
  }

  editar(g: GastoProd): void {
    this.limpiarForm();
    this.editando.set(g.id_gasto);
    this.fecha.set(g.fecha);
    this.tipo.set(g.tipo);
    this.descripcion.set(g.descripcion || '');
    this.cantidad.set(g.cantidad);
    this.proveedor.set(g.proveedor || '');
    this.hectareas.set(g.hectareas);
    this.notas.set(g.notas || '');
    this.anios.set(g.anios);
    this.montoFijo.set(g.monto);
    if (g.unidad === JORNAL && g.cantidad) {
      this.porJornales.set(true);
      this.pagoDia.set(r2(g.monto / g.cantidad));
      this.propio.set(g.trabajo_propio);
    } else this.unidad.set(g.unidad || '');
    this.error.set('');
  }

  async guardar(): Promise<void> {
    const p = this.producto();
    if (!p) return;
    if (!this.tipo()) { this.error.set('Seleccione el tipo de gasto.'); return; }
    if (!(this.monto() > 0)) { this.error.set(this.porJornales() ? 'Indique los jornales y el pago por día.' : 'Indique el monto del gasto.'); return; }
    const id = this.editando();
    const fecha = this.fecha();
    const cuerpo = {
      fecha, tipo: this.tipo(), descripcion: this.descripcion(), cantidad: this.cantidad(),
      unidad: this.porJornales() ? JORNAL : this.unidad(), monto: this.monto(),
      proveedor: this.porJornales() ? null : this.proveedor(), notas: this.notas(),
      trabajo_propio: this.porJornales() && this.propio(), anios: this.anios() || 1, hectareas: this.hectareas() || null, ...(id ? {} : { repartir_con: this.repartir() })
    };
    if (await this.cambiar(id ? `/${id}` : `/producto/${p.id}`, id ? 'PUT' : 'POST', cuerpo)) {
      this.limpiarForm();
      if (!id) this.fecha.set(fecha); // para anotar varios del mismo día
    }
  }

  async eliminar(g: GastoProd): Promise<void> {
    const detalle = `${this.nombreTipo(g.tipo)} del ${this.fechaCorta(g.fecha)}`;
    const msg = g.grupo
      ? `¿Eliminar ${detalle}? Está repartido entre varios productos (B/. ${Number(g.monto_total).toFixed(2)} en total) y se quitará de todos.`
      : `¿Eliminar ${detalle} por B/. ${g.monto.toFixed(2)}?`;
    if (!(await confirmar(msg, { titulo: 'Eliminar gasto', aceptar: 'Eliminar', peligro: true }))) return;
    if (await this.cambiar(`/${g.id_gasto}`, 'DELETE') && this.editando() === g.id_gasto) this.limpiarForm();
  }

  limpiarFiltros(): void { this.fFecha.set(''); this.fTipo.set(''); this.fDetalle.set(''); }

  // --- Ciclos --------------------------------------------------------------

  nuevoCiclo(): void {
    this.cNombre.set(''); this.cDesde.set(this.hoy); this.cHasta.set(''); this.cEsperada.set(null);
    this.formCiclo.set('nuevo');
  }

  editarCiclo(c: Ciclo): void {
    this.cNombre.set(c.nombre || ''); this.cDesde.set(c.desde); this.cHasta.set(c.hasta || ''); this.cEsperada.set(c.cosecha_esperada);
    this.formCiclo.set('editar');
  }

  async guardarCiclo(): Promise<void> {
    const p = this.producto();
    if (!p) return;
    const cuerpo = { nombre: this.cNombre(), desde: this.cDesde(), hasta: this.cHasta() || null, cosecha_esperada: this.cEsperada() };
    const nuevo = this.formCiclo() === 'nuevo';
    const ok = await this.cambiar(nuevo ? `/producto/${p.id}/ciclos` : `/ciclos/${this.idCiclo()}`, nuevo ? 'POST' : 'PUT', cuerpo);
    if (ok) this.formCiclo.set(null);
  }

  async cerrarCiclo(c: Ciclo): Promise<void> {
    if (!(await confirmar(`¿Cerrar el ciclo «${this.nombreCiclo(c)}»? Su costo queda fijo y ya no recibirá gastos ni cosecha. Podrá consultarlo y reabrirlo.`, { titulo: 'Cerrar ciclo', aceptar: 'Cerrar ciclo', peligro: false }))) return;
    if (await this.cambiar(`/ciclos/${c.id_ciclo}/cerrar`, 'POST')) this.limpiarForm();
  }

  async reabrirCiclo(c: Ciclo): Promise<void> { await this.cambiar(`/ciclos/${c.id_ciclo}/reabrir`, 'POST'); }

  async eliminarCiclo(c: Ciclo): Promise<void> {
    if (!(await confirmar(`¿Eliminar el ciclo «${this.nombreCiclo(c)}»? No tiene gastos.`, { titulo: 'Eliminar ciclo', aceptar: 'Eliminar', peligro: true }))) return;
    await this.cambiar(`/ciclos/${c.id_ciclo}`, 'DELETE');
  }
}
