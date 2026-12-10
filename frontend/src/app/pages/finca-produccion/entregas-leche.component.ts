import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, effect, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { MontoDirective } from '../../core/directives/monto.directive';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { adjuntarComprobanteVenta } from '../../core/pdf/comprobante-venta-pdf';

export interface Entrega { id: number; fecha: string; comprador: string; cantidad: number; notas: string | null; id_venta: number | null; }
interface Pendiente { comprador: string; entregas: number; total: number; desde: string; hasta: string; }
interface Descuento { concepto: string; monto: number | null; }
interface Calculo { costo?: number | null; ganancia?: number | null; con_costo?: number; provisional?: boolean; }
type Periodo = 'todo' | 'semana' | 'quincena' | 'mes' | 'fechas';

const r2 = (n: number): number => Math.round(n * 100) / 100;
const positivo = (v: number | null): number => Math.max(0, Number(v) || 0);
const masDias = (f: string, n: number): string => {
  const d = new Date(`${f}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const finDeMes = (f: string): string => new Date(Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)), 0)).toISOString().slice(0, 10);

/**
 * Entregas diarias de leche a una planta o quesera que paga después, y el registro
 * de ese pago: une las entregas de un período (semana, quincena, mes o fechas libres)
 * en una sola venta con su costo y ganancia.
 * Está dentro del <form> de la finca → ngModel standalone.
 */
@Component({
  selector: 'app-entregas-leche',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective],
  templateUrl: './entregas-leche.component.html',
  styleUrls: ['./productos-venta.component.scss', './entregas-leche.component.scss']
})
export class EntregasLecheComponent implements OnChanges {
  @Input() idProducto!: number;
  @Input() unidad: string | null = null;
  /** Precio del último pago, para proponerlo. */
  @Input() precio: number | null = null;
  @Input() entregas: Entrega[] = [];
  /** Cambió una entrega (recargar el producto). */
  @Output() cambio = new EventEmitter<void>();
  /** Se registró el pago: id de la venta creada. */
  @Output() pagada = new EventEmitter<{ id: number; mensaje: string }>();

  readonly so = { standalone: true };
  readonly hoy = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  readonly periodos: { id: Periodo; nombre: string }[] = [
    { id: 'todo', nombre: 'Todo' }, { id: 'semana', nombre: 'Semana' }, { id: 'quincena', nombre: 'Quincena' },
    { id: 'mes', nombre: 'Mes' }, { id: 'fechas', nombre: 'Otras fechas' }
  ];
  readonly conceptos = ['Transporte', 'Calidad', 'Asociación'];
  readonly porPosicion = (i: number): number => i;

  lista = signal<Entrega[]>([]);
  ocupado = signal(false);
  error = signal('');

  // Nueva entrega
  fecha = signal(this.hoy);
  cantidad = signal<number | null>(null);
  comprador = signal('');
  notas = signal('');

  // Pago
  pagoDe = signal<string | null>(null);
  periodo = signal<Periodo>('todo');
  desde = signal('');
  hasta = signal('');
  pagado = signal<number | null>(null);
  precioPago = signal<number | null>(null);
  bonificacion = signal<number | null>(null);
  descuentos = signal<Descuento[]>([]);
  fechaPago = signal(this.hoy);
  credito = signal(false);
  vence = signal('');
  notasPago = signal('');
  esAsociado = signal(false);
  asociados = signal<{ id_usuario: number; nombre: string }[]>([]);
  idAsociado = signal<number | null>(null);
  calculo = signal<Calculo | null>(null);
  errorCalculo = signal('');
  private temporizador: ReturnType<typeof setTimeout> | null = null;
  private vuelta = 0;

  porCobrar = computed<Pendiente[]>(() => {
    const m = new Map<string, Pendiente>();
    for (const e of this.lista().filter(x => !x.id_venta)) {
      const p = m.get(e.comprador);
      if (!p) { m.set(e.comprador, { comprador: e.comprador, entregas: 1, total: e.cantidad, desde: e.fecha, hasta: e.fecha }); continue; }
      p.entregas++;
      p.total = r2(p.total + e.cantidad);
      if (e.fecha < p.desde) p.desde = e.fecha;
      if (e.fecha > p.hasta) p.hasta = e.fecha;
    }
    return [...m.values()].sort((a, b) => a.desde.localeCompare(b.desde));
  });
  compradores = computed(() => [...new Set(this.lista().map(e => e.comprador))].sort((a, b) => a.localeCompare(b, 'es')));

  enPeriodo = computed(() => {
    const es = this.lista().filter(e => !e.id_venta && e.comprador === this.pagoDe() && e.fecha >= this.desde() && e.fecha <= this.hasta());
    return { entregas: es.length, total: r2(es.reduce((s, e) => s + e.cantidad, 0)) };
  });

  /** Total al momento, con el mismo redondeo que el servidor. */
  totales = computed(() => {
    const precio = positivo(this.precioPago()), bonificacion = positivo(this.bonificacion());
    const leche = r2(positivo(this.pagado()) * precio);
    const descuentos = r2(this.descuentos().reduce((s, d) => s + positivo(d.monto), 0));
    const diferencia = r2(positivo(this.pagado()) - this.enPeriodo().total);
    return {
      leche, bonificacion, descuentos, diferencia,
      neto: r2(leche + bonificacion - descuentos),
      montoDiferencia: r2(Math.abs(diferencia) * precio)
    };
  });

  listo = computed(() => this.enPeriodo().entregas > 0 && positivo(this.pagado()) > 0 && positivo(this.precioPago()) > 0 && this.totales().neto >= 0);

  constructor() {
    // Costo y ganancia según los gastos anotados, al cambiar cualquier dato del pago
    effect(() => {
      const cuerpo = this.pagoDe() && this.listo() ? this.cuerpo() : null;
      if (this.temporizador) clearTimeout(this.temporizador);
      const v = ++this.vuelta;
      this.temporizador = setTimeout(() => this.previsualizar(cuerpo, v), 300);
    });
  }

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['entregas']) {
      this.lista.set(this.entregas || []);
      // Lo normal es entregarle siempre al mismo: se propone el último
      if (!this.comprador() && this.entregas?.length) this.comprador.set(this.entregas[0].comprador);
    }
    if (ch['idProducto'] && !ch['idProducto'].firstChange) {
      this.cerrarPago();
      this.comprador.set(this.entregas?.[0]?.comprador || '');
    }
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }
  private async pedir(ruta: string, metodo: string, cuerpo?: object): Promise<any> {
    const res = await fetch(`${environment.apiUrl}${ruta}`, {
      method: metodo, headers: this.headers(), cache: 'no-store', ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {})
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || 'No se pudo completar. Intente de nuevo.');
    return data;
  }

  fechaCorta(f: string): string { return f.split('-').reverse().join('/'); }

  // --- Entrega ---------------------------------------------------------------

  async anotar(): Promise<void> {
    if (this.ocupado()) return;
    if (!(Number(this.cantidad()) > 0)) { this.error.set('Indique cuánto entregó.'); return; }
    if (!this.comprador().trim()) { this.error.set('Indique a quién le entregó la leche.'); return; }
    this.ocupado.set(true);
    this.error.set('');
    try {
      const d = await this.pedir(`/ventas-productos/entregas/${this.idProducto}`, 'POST', {
        fecha: this.fecha(), cantidad: this.cantidad(), comprador: this.comprador(), notas: this.notas()
      });
      avisar(d.message, 'exito');
      this.cantidad.set(null);
      this.notas.set('');
      this.cambio.emit();
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.ocupado.set(false);
    }
  }

  // --- Pago ------------------------------------------------------------------

  abrirPago(p: Pendiente): void {
    this.error.set('');
    this.pagoDe.set(p.comprador);
    this.precioPago.set(this.precio);
    this.bonificacion.set(null);
    this.descuentos.set([]);
    this.fechaPago.set(this.hoy);
    this.credito.set(false);
    this.vence.set('');
    this.notasPago.set('');
    this.esAsociado.set(false);
    this.idAsociado.set(null);
    this.elegirPeriodo('todo');
  }
  cerrarPago(): void {
    this.pagoDe.set(null);
    this.calculo.set(null);
    this.error.set('');
  }

  /** El período empieza en la entrega más vieja sin cobrar. */
  elegirPeriodo(p: Periodo): void {
    const g = this.porCobrar().find(x => x.comprador === this.pagoDe());
    if (!g) return;
    this.periodo.set(p);
    if (p === 'fechas') return;
    const mes = g.desde.slice(0, 8);
    let d = g.desde, h = g.hasta;
    if (p === 'semana') h = masDias(g.desde, 6);
    if (p === 'mes') { d = `${mes}01`; h = finDeMes(g.desde); }
    if (p === 'quincena') {
      const primera = Number(g.desde.slice(8)) <= 15;
      d = `${mes}${primera ? '01' : '16'}`;
      h = primera ? `${mes}15` : finDeMes(g.desde);
    }
    this.desde.set(d);
    this.hasta.set(h);
    this.pagado.set(this.enPeriodo().total || null);
  }
  cambiarFecha(campo: 'desde' | 'hasta', v: string): void {
    (campo === 'desde' ? this.desde : this.hasta).set(v);
    this.periodo.set('fechas');
    this.pagado.set(this.enPeriodo().total || null);
  }

  agregarDescuento(concepto = ''): void { this.descuentos.set([...this.descuentos(), { concepto, monto: null }]); }
  editarDescuento(i: number, campo: keyof Descuento, v: any): void {
    this.descuentos.set(this.descuentos().map((d, j) => (j === i ? { ...d, [campo]: v } : d)));
  }
  quitarDescuento(i: number): void { this.descuentos.set(this.descuentos().filter((_, j) => j !== i)); }

  async cambiarAsociado(si: boolean): Promise<void> {
    this.esAsociado.set(si);
    if (!si) { this.idAsociado.set(null); return; }
    if (!this.asociados().length) {
      try { this.asociados.set(await this.pedir('/ventas/compradores', 'GET')); } catch (e: any) { this.error.set(e.message); }
    }
  }

  private cuerpo() {
    return {
      comprador: this.pagoDe(), desde: this.desde(), hasta: this.hasta(), entregado: this.enPeriodo().total, pagado: this.pagado(),
      precio: this.precioPago(), bonificacion: this.bonificacion(), descuentos: this.descuentos().filter(d => Number(d.monto) > 0)
    };
  }

  private async previsualizar(cuerpo: object | null, v: number): Promise<void> {
    if (!cuerpo) { this.calculo.set(null); this.errorCalculo.set(''); return; }
    try {
      const d = await this.pedir(`/ventas-productos/liquidaciones/${this.idProducto}/previsualizar`, 'POST', cuerpo);
      if (v !== this.vuelta) return;
      this.calculo.set(d);
      this.errorCalculo.set('');
    } catch (e: any) {
      if (v !== this.vuelta) return;
      this.calculo.set(null);
      this.errorCalculo.set(e.message || 'Error de conexión al calcular.');
    }
  }

  async registrarPago(): Promise<void> {
    if (this.ocupado() || !this.listo()) return;
    if (this.credito() && !this.vence()) { this.error.set('Indique la fecha en que le van a pagar.'); return; }
    if (this.esAsociado() && !this.idAsociado()) { this.error.set('Seleccione el asociado comprador.'); return; }
    const t = this.totales(), n = this.enPeriodo();
    const texto = `${this.pagoDe()}: ${n.entregas} entrega(s) del ${this.fechaCorta(this.desde())} al ${this.fechaCorta(this.hasta())}. ${this.credito() ? 'Le deben' : 'Recibe'} B/. ${t.neto.toFixed(2)}. Se crea una sola venta.`;
    if (!(await confirmar(texto, { titulo: 'Registrar pago', aceptar: 'Registrar pago' }))) return;
    this.ocupado.set(true);
    this.error.set('');
    try {
      const d = await this.pedir(`/ventas-productos/liquidaciones/${this.idProducto}`, 'POST', {
        ...this.cuerpo(), fecha: this.fechaPago(), forma_pago: this.credito() ? 'credito' : 'contado',
        fecha_vencimiento: this.credito() ? this.vence() : null, id_comprador: this.esAsociado() ? this.idAsociado() : null, notas: this.notasPago()
      });
      await adjuntarComprobanteVenta(environment.apiUrl, d.id_venta);
      this.cerrarPago();
      this.pagada.emit({ id: d.id_venta, mensaje: d.message });
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
      this.cambio.emit();
    } finally {
      this.ocupado.set(false);
    }
  }
}
