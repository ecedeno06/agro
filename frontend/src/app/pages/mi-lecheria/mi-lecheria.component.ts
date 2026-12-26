import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { MontoDirective } from '../../core/directives/monto.directive';
import { DatosVenta, verComprobanteVenta, numeroVenta } from '../../core/pdf/comprobante-venta-pdf';
import { SessionService } from '../../core/services/session.service';
import { VacasLecheriaComponent } from './vacas-lecheria.component';

/** Calidad del recibo de la planta (L5). */
export interface CalidadLeche { grasa?: number | null; solidos?: number | null; bacterias?: number | null; celulas?: number | null; temperatura?: number | null; }
interface CampoCalidad { clave: keyof CalidadLeche; nombre: string; unidad: string; min: number; max: number; decimales: number; }
interface RefCalidad { clave: string; campo: keyof CalidadLeche; tipo: 'min' | 'max'; nombre: string; inicial: number; valor: number; }

interface Leche { id_finca_producto: number; finca_id: number; nombre_finca: string; producto: string; unidad: string; existencia: number; activo: boolean; }
interface Comprador {
  id: number; nombre: string; habitual: boolean; activo: boolean; precio: number | null; precio_desde: string | null;
  precios: { desde: string; precio: number }[]; litros_por_cobrar: number; deuda: number; litros_sin_precio: number;
  pendiente_desde: string | null; ultimo_pago: string | null;
  /** Plazo de pago en días; lo vencido y la próxima fecha en que vence algo. */
  plazo_dias: number | null; vencido: number; litros_vencidos: number; vence: string | null;
}
interface RegistroDia { id: number; turno: 'manana' | 'tarde' | null; cantidad: number; }
interface SalidaDia { id: number; destino: string; cantidad: number; }
interface EntregaDia { id: number; comprador: string; id_comprador: number | null; cantidad: number; precio: number | null; id_venta: number | null; }
interface Datos {
  producto: { id_finca_producto: number; producto: string; unidad: string | null; stock: number };
  fecha: string; ciclo_cerrado: boolean; compradores: Comprador[];
  dia: { registros: RegistroDia[]; salidas: SalidaDia[]; entregas: EntregaDia[] };
  dias: { fecha: string; ordeno: number; entregado: number; otros: number }[];
  /** Vacas con la leche en retiro ese día (L8): `hasta` es el primer día en que se vende otra vez. */
  retiros?: { id_res: number; arete: string | null; nombre: string | null; hasta: string; producto: string; litros: number | null }[];
}
interface Cuenta {
  pendientes: { id: number; fecha: string; cantidad: number; precio: number | null }[];
  pagos: { id_venta: number; fecha: string; neto: number; estado: string; litros: number; entregado: number; desde: string; hasta: string; calidad: CalidadLeche | null }[];
}
interface Previa {
  deuda: number; litros_pagados: number; litros_no_pagados: number; precio: number; desde: string; hasta: string;
  bonificacion: number; sobrante: number; total_descuentos: number; queda_debiendo: number;
}
interface FilaEntrega { id_comprador: number | null; cantidad: number | null; }
type Panel = { tipo: 'pago' | 'cuenta' | 'precio'; id: number } | null;

const hoyLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * «🥛 Mi Lechería»: el ordeño del día (lo que no va a terneros, casa o pérdida se entrega solo al comprador de siempre),
 * los compradores con su precio y lo que deben, y «💵 Me pagaron» con solo el monto.
 */
@Component({
  selector: 'app-mi-lecheria',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective, VacasLecheriaComponent],
  templateUrl: './mi-lecheria.component.html',
  styleUrls: ['./mi-lecheria.component.scss']
})
export class MiLecheriaComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly numeroVenta = numeroVenta;
  readonly hoy = hoyLocal();
  readonly metodos = [
    { v: 'transferencia', t: '🏦 Transferencia' }, { v: 'efectivo', t: '💵 Efectivo' }, { v: 'yappy', t: '📱 Yappy' },
    { v: 'cheque', t: '🧾 Cheque' }, { v: 'otro', t: 'Otro' }
  ];

  leches = signal<Leche[]>([]);
  idLeche = signal<number | null>(null);
  datos = signal<Datos | null>(null);
  cargando = signal(true);
  guardando = signal(false);
  fecha = signal(this.hoy);

  // Día
  manana: number | null = null;
  tarde: number | null = null;
  animales: number | null = null;
  casa: number | null = null;
  perdida: number | null = null;
  verUsos = false;
  entregas: FilaEntrega[] = [];
  /** Mientras el asociado no toque la cantidad de la primera entrega, esta sigue al resto del ordeño. */
  restoAutomatico = true;

  // Compradores
  nuevoComprador = false;
  ncNombre = '';
  ncPrecio: number | null = null;
  ncDesde = this.hoy;
  ncPlazo: number | null = null;
  panel = signal<Panel>(null);
  // Precio
  pPrecio: number | null = null;
  pDesde = this.hoy;
  pPlazo: number | null = null;
  // Pago
  pgMonto: number | null = null;
  pgFecha = this.hoy;
  pgMetodo = 'transferencia';
  pgReferencia = '';
  pgDetalles = false;
  pgBonificacion: number | null = null;
  pgNoPagados: number | null = null;
  pgDescuentos: { concepto: string; monto: number | null }[] = [];
  previa = signal<Previa | null>(null);
  errorPrevia = signal('');
  private temporizador: any = null;
  // Cuenta
  cuenta = signal<Cuenta | null>(null);
  // Calidad de la leche (L5): datos del recibo en el pago y referencias globales (las cambia el superadmin)
  private readonly sesion = inject(SessionService);
  readonly esSuperadmin = computed(() => this.sesion.isSuperadmin());
  camposCalidad = signal<CampoCalidad[]>([]);
  refsCalidad = signal<RefCalidad[]>([]);
  pgCalidad: CalidadLeche = {};
  verRefs = false;
  refsEdit: Record<string, number | null> = {};
  // Recordatorio del ordeño (uno para todas sus leches; el mismo de la app)
  recActivo = signal(true);
  recHora = signal('18:00');
  readonly horasRecordatorio = Array.from({ length: 25 }, (_, i) => {
    const m = 600 + i * 30; const hh = Math.floor(m / 60); const mm = m % 60;
    return { v: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, t: `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'a. m.' : 'p. m.'}` };
  });

  leche = computed(() => this.leches().find(l => l.id_finca_producto === this.idLeche()) || null);
  unidad = computed(() => this.datos()?.producto.unidad || 'l');
  activos = computed(() => (this.datos()?.compradores || []).filter(c => c.activo));
  totalDeuda = computed(() => this.activos().reduce((s, c) => s + c.deuda, 0));
  totalPorCobrar = computed(() => this.activos().reduce((s, c) => s + c.litros_por_cobrar, 0));
  /** Lo ya anotado ese día, para mostrarlo y saber qué turnos faltan. */
  yaManana = computed(() => this.datos()?.dia.registros.find(r => r.turno === 'manana') || null);
  yaTarde = computed(() => this.datos()?.dia.registros.find(r => r.turno === 'tarde') || null);
  /** Terneros, casa y pérdida ya anotados ese día (uno por día cada uno). */
  yaUso(destino: string): number | null {
    const ss = (this.datos()?.dia.salidas || []).filter(s => s.destino === destino);
    return ss.length ? r2(ss.reduce((t, s) => t + Number(s.cantidad), 0)) : null;
  }
  /** Litros de las vacas en retiro según su último control (L8). */
  litrosRetiro = computed(() => r2((this.datos()?.retiros || []).reduce((s, r) => s + (r.litros || 0), 0)));

  /** Lleva a «Pérdida» la leche estimada de las vacas en retiro. */
  ponerEnPerdida(): void {
    this.perdida = this.litrosRetiro();
    this.verUsos = true;
    this.recalcularResto();
  }

  nombreVaca(v: { arete: string | null; nombre: string | null; id_res: number }): string {
    return [v.arete, v.nombre].filter(Boolean).join(' · ') || `Res #${v.id_res}`;
  }

  ngOnInit(): void {
    this.cargarLeches();
    this.cargarRefsCalidad();
    this.pedir<{ activo: boolean; hora: string }>('/recordatorio').then(r => { this.recActivo.set(r.activo); this.recHora.set(r.hora); }).catch(() => {});
  }

  async cargarRefsCalidad(): Promise<void> {
    try {
      const r = await this.pedir<{ campos: CampoCalidad[]; referencias: RefCalidad[] }>('/calidad/referencias');
      this.camposCalidad.set(r.campos); this.refsCalidad.set(r.referencias);
    } catch { /* sin referencias: se ven los datos sin colores */ }
  }

  /** ¿El dato está fuera de la referencia? */
  fueraRef(campo: keyof CalidadLeche, v: number | null | undefined): boolean {
    if (v === null || v === undefined) return false;
    const r = this.refsCalidad().find(x => x.campo === campo);
    return !!r && (r.tipo === 'min' ? v < r.valor : v > r.valor);
  }

  /** Dato corto para tablas: % con decimales, conteos en miles. */
  datoCalidad(campo: keyof CalidadLeche, v: number | null | undefined): string {
    if (v === null || v === undefined) return '—';
    if (campo === 'bacterias' || campo === 'celulas') return Math.round(v / 1000).toLocaleString('es-PA') + ' mil';
    if (campo === 'temperatura') return v.toLocaleString('es-PA', { maximumFractionDigits: 1 }) + ' °C';
    return v.toLocaleString('es-PA', { maximumFractionDigits: 2 }) + ' %';
  }

  readonly abrevCalidad: Record<string, string> = { grasa: 'Grasa', solidos: 'Sólidos', bacterias: 'Bacterias', celulas: 'Cél. som.', temperatura: 'Temp.' };

  abrirRefs(): void {
    this.verRefs = !this.verRefs;
    this.refsEdit = Object.fromEntries(this.refsCalidad().map(r => [r.clave, r.valor]));
  }

  async guardarRefs(): Promise<void> {
    this.guardando.set(true);
    try {
      const r = await this.pedir<{ message: string }>('/calidad/referencias', 'PUT', this.refsEdit);
      avisar(r.message, 'exito');
      this.verRefs = false;
      await this.cargarRefsCalidad();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  async guardarRecordatorio(activo: boolean, hora: string): Promise<void> {
    const antes = { activo: this.recActivo(), hora: this.recHora() };
    this.recActivo.set(activo); this.recHora.set(hora);
    try {
      const r = await this.pedir<{ message: string }>('/recordatorio', 'PUT', { activo, hora });
      avisar(r.message, 'exito');
    } catch (e: any) {
      this.recActivo.set(antes.activo); this.recHora.set(antes.hora);
      avisar(e.message, 'error');
    }
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private async pedir<T>(ruta: string, metodo = 'GET', cuerpo?: object): Promise<T> {
    const res = await fetch(`${environment.apiUrl}/lecheria${ruta}`, {
      method: metodo, headers: this.headers(), cache: 'no-store', body: cuerpo ? JSON.stringify(cuerpo) : undefined
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || 'No se pudo completar la operación.');
    return data as T;
  }

  async cargarLeches(): Promise<void> {
    try {
      const lista = await this.pedir<Leche[]>('/productos');
      this.leches.set(lista);
      const pedido = Number(this.route.snapshot.queryParamMap.get('producto'));
      const guardado = Number(localStorage.getItem('agro_mi_lecheria'));
      const elegido = lista.find(l => l.id_finca_producto === pedido) || lista.find(l => l.id_finca_producto === guardado) || lista.find(l => l.activo) || lista[0];
      if (elegido) await this.elegirLeche(elegido.id_finca_producto);
      else this.cargando.set(false);
    } catch (e: any) {
      avisar(e.message, 'error');
      this.cargando.set(false);
    }
  }

  async elegirLeche(id: number): Promise<void> {
    this.idLeche.set(Number(id));
    localStorage.setItem('agro_mi_lecheria', String(id));
    this.panel.set(null);
    this.limpiarDia();
    await this.cargar();
  }

  async cargar(): Promise<void> {
    const id = this.idLeche();
    if (!id) return;
    this.cargando.set(true);
    try {
      const d = await this.pedir<Datos>(`/${id}?fecha=${this.fecha()}`);
      this.datos.set(d);
      this.leches.update(ls => ls.map(l => l.id_finca_producto === id ? { ...l, existencia: d.producto.stock } : l));
      if (!this.entregas.length) this.prepararEntregas();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.cargando.set(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Día
  // ---------------------------------------------------------------------------
  async cambiarFecha(f: string): Promise<void> {
    if (!f || f > this.hoy) return;
    this.fecha.set(f);
    this.limpiarDia();
    await this.cargar();
  }

  private limpiarDia(): void {
    this.manana = this.tarde = this.animales = this.casa = this.perdida = null;
    this.entregas = [];
    this.restoAutomatico = true;
  }

  private prepararEntregas(): void {
    const h = this.activos().find(c => c.habitual) || this.activos()[0];
    this.entregas = h ? [{ id_comprador: h.id, cantidad: null }] : [];
    this.restoAutomatico = true;
    this.recalcularResto();
  }

  /** Ordeñado − terneros − casa − pérdida. */
  resto(): number {
    return Math.max(0, r2((Number(this.manana) || 0) + (Number(this.tarde) || 0)
      - (Number(this.animales) || 0) - (Number(this.casa) || 0) - (Number(this.perdida) || 0)));
  }

  recalcularResto(): void {
    if (!this.restoAutomatico || !this.entregas.length) return;
    const otros = this.entregas.slice(1).reduce((s, e) => s + (Number(e.cantidad) || 0), 0);
    this.entregas[0].cantidad = Math.max(0, r2(this.resto() - otros)) || null;
  }

  tocarEntrega(i: number): void {
    if (i === 0) this.restoAutomatico = false;
    else this.recalcularResto();
  }

  agregarEntrega(): void {
    const usados = new Set(this.entregas.map(e => e.id_comprador));
    const otro = this.activos().find(c => !usados.has(c.id));
    this.entregas.push({ id_comprador: otro?.id ?? null, cantidad: null });
  }

  quitarEntrega(i: number): void {
    this.entregas.splice(i, 1);
    this.recalcularResto();
  }

  entregado(): number {
    return r2(this.entregas.reduce((s, e) => s + (Number(e.cantidad) || 0), 0));
  }

  async guardarDia(): Promise<void> {
    const cuerpo = {
      fecha: this.fecha(), manana: this.manana, tarde: this.tarde, animales: this.yaUso('animales') ? null : this.animales, casa: this.yaUso('casa') ? null : this.casa, perdida: this.yaUso('perdida') ? null : this.perdida,
      entregas: this.entregas.filter(e => (Number(e.cantidad) || 0) > 0)
    };
    if (!cuerpo.manana && !cuerpo.tarde && !cuerpo.animales && !cuerpo.casa && !cuerpo.perdida && !cuerpo.entregas.length) {
      avisar('Escriba el ordeño de la mañana o de la tarde.', 'error');
      return;
    }
    this.guardando.set(true);
    try {
      const r = await this.pedir<{ message: string }>(`/${this.idLeche()}/dia`, 'POST', cuerpo);
      avisar(r.message, 'exito');
      this.limpiarDia();
      await this.cargar();
      this.prepararEntregas();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  /** Quita un registro del día (ordeño, uso o entrega sin pagar) con los mismos servicios de la finca. */
  async quitar(tipo: 'registro' | 'salida' | 'entrega', id: number, texto: string): Promise<void> {
    if (!(await confirmar(`¿Quitar ${texto}?`, { titulo: 'Quitar del día', aceptar: 'Quitar', peligro: true }))) return;
    const ruta = { registro: 'produccion/registro', salida: 'salidas', entrega: 'entregas' }[tipo];
    try {
      const res = await fetch(`${environment.apiUrl}/ventas-productos/${ruta}/${id}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo quitar.');
      avisar(data.message, 'exito');
      await this.cargar();
    } catch (e: any) {
      avisar(e.message, 'error');
    }
  }

  nombreDestino(d: string): string {
    return ({ animales: '🐮 Terneros y animales', casa: '🏠 Casa', perdida: '🗑️ Pérdida', otro: 'Otro uso' } as Record<string, string>)[d] || d;
  }

  // ---------------------------------------------------------------------------
  // Compradores y precio
  // ---------------------------------------------------------------------------
  async crearComprador(): Promise<void> {
    if (!this.ncNombre.trim()) { avisar('Escriba el nombre del comprador.', 'error'); return; }
    this.guardando.set(true);
    try {
      const r = await this.pedir<{ message: string }>(`/${this.idLeche()}/compradores`, 'POST',
        { nombre: this.ncNombre, precio: this.ncPrecio, desde: this.ncDesde, plazo_dias: this.ncPlazo });
      avisar(r.message, 'exito');
      this.nuevoComprador = false;
      this.ncNombre = ''; this.ncPrecio = null; this.ncDesde = this.hoy; this.ncPlazo = null;
      await this.cargar();
      if (!this.entregas.length) this.prepararEntregas();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  async hacerHabitual(c: Comprador): Promise<void> {
    try {
      await this.pedir(`/compradores/${c.id}`, 'PATCH', { habitual: true });
      await this.cargar();
      this.prepararEntregas();
    } catch (e: any) {
      avisar(e.message, 'error');
    }
  }

  async desactivar(c: Comprador): Promise<void> {
    if (c.litros_por_cobrar > 0) { avisar(`${c.nombre} todavía le debe leche. Cobre primero lo pendiente.`, 'error'); return; }
    if (!(await confirmar(`¿Quitar a ${c.nombre} de sus compradores? Lo ya cobrado se conserva.`, { titulo: 'Quitar comprador', aceptar: 'Quitar', peligro: true }))) return;
    try {
      await this.pedir(`/compradores/${c.id}`, 'PATCH', { activo: false });
      this.panel.set(null);
      await this.cargar();
      this.prepararEntregas();
    } catch (e: any) {
      avisar(e.message, 'error');
    }
  }

  abrir(tipo: 'pago' | 'cuenta' | 'precio', c: Comprador): void {
    const p = this.panel();
    if (p && p.tipo === tipo && p.id === c.id) { this.panel.set(null); return; }
    this.panel.set({ tipo, id: c.id });
    if (tipo === 'precio') { this.pPrecio = c.precio; this.pDesde = this.hoy; this.pPlazo = c.plazo_dias; }
    if (tipo === 'pago') {
      this.pgMonto = null; this.pgFecha = this.hoy; this.pgMetodo = 'transferencia'; this.pgReferencia = '';
      this.pgDetalles = false; this.pgBonificacion = null; this.pgNoPagados = null; this.pgDescuentos = []; this.pgCalidad = {};
      this.previa.set(null); this.errorPrevia.set('');
    }
    if (tipo === 'cuenta') this.cargarCuenta(c);
  }

  abierto(tipo: 'pago' | 'cuenta' | 'precio', c: Comprador): boolean {
    const p = this.panel();
    return !!p && p.tipo === tipo && p.id === c.id;
  }

  async guardarPrecio(c: Comprador): Promise<void> {
    try {
      const r = await this.pedir<{ message: string }>(`/compradores/${c.id}/precios`, 'POST', { precio: this.pPrecio, desde: this.pDesde });
      avisar(r.message, 'exito');
      this.panel.set(null);
      await this.cargar();
    } catch (e: any) {
      avisar(e.message, 'error');
    }
  }

  async guardarPlazo(c: Comprador): Promise<void> {
    try {
      await this.pedir(`/compradores/${c.id}`, 'PATCH', { plazo_dias: this.pPlazo || null });
      avisar(this.pPlazo ? `${c.nombre} paga a ${this.pPlazo} días.` : `${c.nombre} quedó sin plazo de pago.`, 'exito');
      await this.cargar();
    } catch (e: any) {
      avisar(e.message, 'error');
    }
  }

  /** Días que faltan para una fecha (negativo si ya pasó). */
  diasPara(iso: string | null): number {
    if (!iso) return 0;
    return Math.round((Date.parse(iso + 'T12:00:00') - Date.parse(this.hoy + 'T12:00:00')) / 86400000);
  }

  totalVencido = computed(() => this.activos().reduce((s, c) => s + (c.vencido || 0), 0));

  // ---------------------------------------------------------------------------
  // Me pagaron
  // ---------------------------------------------------------------------------
  private cuerpoPago(): object {
    return {
      monto: this.pgMonto, fecha: this.pgFecha, metodo: this.pgMetodo, referencia: this.pgReferencia,
      bonificacion: this.pgBonificacion, no_pagados: this.pgNoPagados,
      descuentos: this.pgDescuentos.filter(d => (Number(d.monto) || 0) > 0),
      calidad: this.pgCalidad
    };
  }

  /** Vuelve a calcular qué paga el monto, medio segundo después del último cambio. */
  cambioPago(c: Comprador): void {
    clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.previsualizar(c), 450);
  }

  private async previsualizar(c: Comprador): Promise<void> {
    if (!((Number(this.pgMonto) || 0) > 0)) { this.previa.set(null); this.errorPrevia.set(''); return; }
    try {
      this.previa.set(await this.pedir<Previa>(`/compradores/${c.id}/pagos/previsualizar`, 'POST', this.cuerpoPago()));
      this.errorPrevia.set('');
    } catch (e: any) {
      this.previa.set(null);
      this.errorPrevia.set(e.message);
    }
  }

  todoLoQueDebe(c: Comprador): void {
    this.pgMonto = r2(c.deuda);
    this.cambioPago(c);
  }

  agregarDescuento(): void {
    this.pgDescuentos.push({ concepto: '', monto: null });
  }

  async guardarPago(c: Comprador): Promise<void> {
    if (!((Number(this.pgMonto) || 0) > 0)) { avisar('Escriba cuánto le pagaron.', 'error'); return; }
    this.guardando.set(true);
    try {
      const r = await this.pedir<{ message: string; id_venta: number; alertas?: { texto: string; consejo: string }[] }>(`/compradores/${c.id}/pagos`, 'POST', this.cuerpoPago());
      this.panel.set(null);
      await this.cargar();
      if (r.alertas?.length) avisar('⚠️ Calidad fuera de referencia: ' + r.alertas.map(a => a.texto).join('; ') + '. ' + [...new Set(r.alertas.map(a => a.consejo))].join(' '), 'error', 12000);
      if (await confirmar(`${r.message}\n¿Ver el comprobante?`, { titulo: 'Pago registrado', aceptar: 'Ver comprobante' })) await this.comprobante(r.id_venta);
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  async cargarCuenta(c: Comprador): Promise<void> {
    this.cuenta.set(null);
    try {
      this.cuenta.set(await this.pedir<Cuenta>(`/compradores/${c.id}/cuenta`));
    } catch (e: any) {
      avisar(e.message, 'error');
    }
  }

  async comprobante(idVenta: number): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/ventas/${idVenta}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar el pago.');
      await verComprobanteVenta(data as DatosVenta);
    } catch (e: any) {
      avisar(e.message || 'No se pudo generar el comprobante.', 'error');
    }
  }

  irAFinca(): void {
    this.router.navigate(['/dashboard/mis-fincas']);
  }

  b(n: number | null | undefined): string {
    return 'B/. ' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  l(n: number | null | undefined): string {
    return (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + this.unidad();
  }

  fechaCorta(iso: string | null): string {
    return iso ? iso.split('-').reverse().join('/') : '—';
  }
}
