import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { PendientesTesoreriaService } from '../../core/tesoreria/pendientes-tesoreria.service';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { AdjuntoComprobanteComponent, Adjunto } from '../../core/adjuntos/adjunto-comprobante.component';
import {
  ESTADO_MES, ESTADO_PAGO, EstadoCuenta, MESES, MESES_LARGO, METODOS_PAGO, MesCuota, PagoCuota,
  abrirComprobante, authHeaders, datosRecibo, leerArchivo, mesTexto, metodoTexto
} from '../mis-cuotas/cuotas.shared';

interface CapituloT { id_capitulo: number; nombre_capitulo: string; }
interface AsociadoResumen {
  id_usuario: number;
  nombre: string;
  email: string;
  inicio: string;
  /** Roles activos de la persona en el capítulo (Asociado, Tesorero, Veterinario…). */
  roles?: string[];
  deuda_vencida: number;
  meses_vencidos: number;
  mora_total: number;
  saldo_favor: number;
  total_pagado: number;
  por_verificar: number;
  ultimo_pago: string | null;
  al_dia: boolean;
}
interface ConfigCuota {
  id: number;
  vigente_desde: string;
  monto_mensual: number;
  dia_vencimiento: number;
  mora_tipo: 'ninguno' | 'fijo' | 'porcentaje';
  mora_valor: number;
  dias_gracia: number;
  /** Años futuros que ve el asociado (0 = solo el año en curso). */
  anios_visibles?: number;
  creado_en: string;
}
type Pestana = 'verificar' | 'asociados' | 'config';

/**
 * Tesorería (tesorero del capítulo o superadmin): verificación de pagos
 * reportados, estado de cuenta por asociado, registro de pagos recibidos
 * y configuración de la cuota (monto con vigencia, vencimiento y mora).
 */
import { MontoDirective } from '../../core/directives/monto.directive';
import { numeroRecibo, reciboBase64, verDataUrlPdf, verReciboPago } from '../../core/pdf/recibo-pago-pdf';
@Component({
  selector: 'app-tesoreria',
  standalone: true,
  imports: [MontoDirective, CommonModule, FormsModule, AdjuntoComprobanteComponent],
  templateUrl: './tesoreria.component.html',
  styleUrls: ['./tesoreria.component.scss', '../mis-cuotas/mis-cuotas.component.scss']
})
export class TesoreriaComponent implements OnInit {
  private readonly api = `${environment.apiUrl}/tesoreria`;
  readonly metodos = METODOS_PAGO;
  readonly estadoPago = ESTADO_PAGO;
  readonly estadoMes = ESTADO_MES;
  readonly mesesLargo = MESES_LARGO;
  readonly mesesCortos = MESES;
  readonly mesTexto = mesTexto;
  readonly metodoTexto = metodoTexto;

  pestana = signal<Pestana>('verificar');
  capitulos = signal<CapituloT[]>([]);
  idCapitulo = signal<number | null>(null);
  error = signal('');
  exito = signal('');

  // ---- Pagos
  pagos = signal<PagoCuota[]>([]);
  cargandoPagos = signal(false);
  fpFecha = signal('');
  fpAsociado = signal('');
  fpMetodo = signal('');
  fpReferencia = signal('');
  fpEstado = signal('por_verificar');
  pagosFiltrados = computed(() => {
    const f = this.fpFecha(), a = this.fpAsociado().toLowerCase().trim(), m = this.fpMetodo();
    const r = this.fpReferencia().toLowerCase().trim(), e = this.fpEstado();
    return this.pagos().filter(p =>
      (!f || p.fecha_pago.includes(f)) &&
      (!a || `${p.nombre_asociado} ${p.email_asociado}`.toLowerCase().includes(a)) &&
      (!m || p.metodo === m) && (!r || (p.referencia || '').toLowerCase().includes(r)) && (!e || p.estado === e)
    );
  });
  totalPorVerificar = computed(() => this.pagos().filter(p => p.estado === 'por_verificar').length);
  /** Cola de verificación: los más antiguos primero. */
  colaPorVerificar = computed(() => this.pagos().filter(p => p.estado === 'por_verificar')
    .sort((a, b) => (a.fecha_pago < b.fecha_pago ? -1 : a.fecha_pago > b.fecha_pago ? 1 : a.id_pago - b.id_pago)));
  montoPorVerificar = computed(() => this.colaPorVerificar().reduce((s, p) => s + p.monto, 0));
  /** Pagos aprobados con fecha de este mes, por método. */
  cobradoMes = computed(() => {
    const mes = this.hoy.slice(0, 7);
    const l = this.pagos().filter(p => p.estado === 'aprobado' && String(p.fecha_pago).startsWith(mes));
    const total = l.reduce((s, p) => s + p.monto, 0);
    const porMetodo = [...new Set(l.map(p => p.metodo))]
      .map(m => { const t = l.filter(p => p.metodo === m).reduce((s, p) => s + p.monto, 0); return { metodo: m, total: t, pct: total ? Math.round((t / total) * 100) : 0 }; })
      .sort((a, b) => b.total - a.total);
    return { total, cantidad: l.length, porMetodo };
  });

  pagoRevision = signal<PagoCuota | null>(null);
  comprobanteRevision = signal<string | null>(null);
  /** Cuotas a las que se aplicó el pago en revisión (undefined = cargando). */
  aplicacionRevision = signal<{ aplicado: { anio: number; mes: number; monto: number }[]; a_favor: number } | null | undefined>(undefined);
  motivo = signal('');
  /** Monto a aprobar: el tesorero lo corrige si no coincide con el comprobante. */
  montoAprobar = signal('');
  private readonly pendientes = inject(PendientesTesoreriaService);
  procesando = signal(false);
  errorPanel = signal('');

  // ---- Asociados
  asociados = signal<AsociadoResumen[]>([]);
  sinConfig = signal(false);
  cargandoAsociados = signal(false);
  faNombre = signal('');
  faSituacion = signal<'' | 'al_dia' | 'moroso' | 'favor' | 'verificar'>('');
  faMeses = signal('');
  asociadosFiltrados = computed(() => {
    const n = this.faNombre().toLowerCase().trim(), s = this.faSituacion(), m = this.faMeses().trim();
    return this.asociados().filter(a =>
      (!n || `${a.nombre} ${a.email}`.toLowerCase().includes(n)) &&
      (!s || (s === 'al_dia' && a.al_dia) || (s === 'moroso' && a.deuda_vencida > 0) ||
        (s === 'favor' && a.saldo_favor > 0) || (s === 'verificar' && a.por_verificar > 0)) &&
      (!m || this.cumpleNumero(a.meses_vencidos, m))
    );
  });
  kpiMorosos = computed(() => this.asociados().filter(a => a.deuda_vencida > 0).length);
  kpiDeuda = computed(() => this.asociados().reduce((s, a) => s + a.deuda_vencida, 0));
  kpiAlDia = computed(() => this.asociados().filter(a => a.al_dia).length);
  kpiSinCuota = computed(() => this.asociados().filter(a => !a.al_dia && a.deuda_vencida === 0).length);
  kpiSaldoFavor = computed(() => this.asociados().reduce((s, a) => s + (a.saldo_favor || 0), 0));
  /** Porcentaje de un número sobre el total de asociados (para la barra de situación). */
  pctAsociados(n: number): number { const t = this.asociados().length; return t ? Math.round((n / t) * 100) : 0; }
  mayoresDeudas = computed(() => this.asociados().filter(a => a.deuda_vencida > 0)
    .sort((a, b) => b.deuda_vencida - a.deuda_vencida).slice(0, 5));

  asociadoSel = signal<AsociadoResumen | null>(null);
  estadoSel = signal<EstadoCuenta | null>(null);
  anioSel = signal(new Date().getFullYear());
  aniosSel = computed(() => [...new Set((this.estadoSel()?.meses || []).map(m => m.anio))]);
  mesesSel = computed(() => (this.estadoSel()?.meses || []).filter(m => m.anio === this.anioSel()));
  // registrar pago recibido
  rpMonto = signal<number | null>(null);
  /** Monto propuesto al abrir el pago: lo que el asociado debe (vencido + mora). */
  rpSugerido = signal<{ total: number; deuda: number; mora: number; meses: number } | null>(null);
  rpMetodo = signal('efectivo');
  rpFecha = signal(new Date().toISOString().slice(0, 10));
  rpReferencia = signal('');
  rpObs = signal('');
  rpComprobante = signal<string | null>(null);
  rpComprobanteNombre = signal('');
  /** Comprobante adjunto del pago (pegado, subido o arrastrado), para el componente de adjunto. */
  rpAdjunto = computed<Adjunto | null>(() => (this.rpComprobante() ? { dataUrl: this.rpComprobante()!, nombre: this.rpComprobanteNombre() || 'Comprobante' } : null));
  fijarAdjuntoRp(a: Adjunto | null): void {
    this.rpComprobante.set(a?.dataUrl ?? null);
    this.rpComprobanteNombre.set(a?.nombre ?? '');
  }

  // ---- Configuración
  configs = signal<ConfigCuota[]>([]);
  cfDesde = signal(new Date().toISOString().slice(0, 7));
  cfMonto = signal<number | null>(null);
  cfDia = signal(10);
  cfMoraTipo = signal<'ninguno' | 'fijo' | 'porcentaje'>('ninguno');
  cfMoraValor = signal<number | null>(null);
  cfGracia = signal(5);
  cfAnios = signal(1);
  guardandoCfg = signal(false);
  /** La próxima configuración que entra en vigor (si hay). */
  configProgramada = computed(() => this.configs().filter(c => c.vigente_desde.slice(0, 7) > this.hoy.slice(0, 7))
    .sort((a, b) => (a.vigente_desde < b.vigente_desde ? -1 : 1))[0] || null);
  configVigente = computed(() => {
    const mes = new Date().toISOString().slice(0, 7);
    return [...this.configs()].reverse().find(c => c.vigente_desde.slice(0, 7) <= mes) || null;
  });

  hoy = new Date().toISOString().slice(0, 10);

  ngOnInit(): void {
    this.cargarCapitulos();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.procesando()) return;
    if (this.pagoRevision()) this.cerrarRevision();
    else if (this.asociadoSel()) this.cerrarAsociado();
  }

  private cumpleNumero(valor: number, filtro: string): boolean {
    const m = filtro.replace(/\s/g, '').match(/^(>=|<=|>|<)?(\d+)$/);
    if (!m) return true;
    const n = +m[2];
    switch (m[1]) {
      case '>': return valor > n;
      case '>=': return valor >= n;
      case '<': return valor < n;
      case '<=': return valor <= n;
      default: return valor === n;
    }
  }

  private q(extra = ''): string {
    const c = this.idCapitulo();
    return `?capitulo=${c ?? ''}${extra}`;
  }

  private async pedir<T = any>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { headers: authHeaders(), cache: 'no-store', ...init });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || 'Error en la solicitud.');
    return data as T;
  }

  private async cargarCapitulos(): Promise<void> {
    try {
      const data = await this.pedir<CapituloT[]>(`${this.api}/capitulos`);
      this.capitulos.set(data);
      if (data.length) {
        this.idCapitulo.set(data[0].id_capitulo);
        await this.recargarTodo();
      }
    } catch (e: any) {
      this.error.set(e.message);
    }
  }

  async cambiarCapitulo(id: number): Promise<void> {
    this.idCapitulo.set(Number(id));
    await this.recargarTodo();
  }

  private async recargarTodo(): Promise<void> {
    await Promise.all([this.cargarPagos(), this.cargarAsociados(), this.cargarConfig()]);
  }

  cambiarPestana(p: Pestana): void {
    this.pestana.set(p);
    this.error.set('');
    this.exito.set('');
  }

  // ======================= PAGOS =======================

  async cargarPagos(): Promise<void> {
    this.cargandoPagos.set(true);
    try {
      const data = await this.pedir<PagoCuota[]>(`${this.api}/pagos${this.q()}`);
      this.pagos.set(data.map(p => ({ ...p, id_pago: Number(p.id_pago), monto: Number(p.monto) })));
    } catch (e: any) {
      this.error.set(e.message);
    } finally {
      this.cargandoPagos.set(false);
    }
  }

  limpiarFiltrosPagos(): void {
    this.fpFecha.set(''); this.fpAsociado.set(''); this.fpMetodo.set(''); this.fpReferencia.set(''); this.fpEstado.set('');
  }

  async revisar(p: PagoCuota): Promise<void> {
    this.pagoRevision.set(p);
    this.comprobanteRevision.set(null);
    this.cargarAplicacion(p);
    this.motivo.set('');
    this.montoAprobar.set(Number(p.monto).toFixed(2));
    this.errorPanel.set('');
    if (p.tiene_comprobante) {
      try {
        const data = await this.pedir<{ comprobante: string }>(`${this.api}/pagos/${p.id_pago}/comprobante`);
        if (this.pagoRevision()?.id_pago === p.id_pago) this.comprobanteRevision.set(data.comprobante);
      } catch (e: any) {
        this.errorPanel.set(e.message);
      }
    }
  }

  /** El reparto se recalcula con el estado de cuenta del asociado. */
  private async cargarAplicacion(p: PagoCuota): Promise<void> {
    this.aplicacionRevision.set(p.estado === 'aprobado' ? undefined : null);
    if (p.estado !== 'aprobado') return;
    try {
      const est = await this.pedir<EstadoCuenta>(`${this.api}/asociados/${p.id_usuario}/estado?capitulo=${p.id_capitulo}`);
      const det = (est.pagos_detalle || []).find(x => String(x.id_pago) === String(p.id_pago));
      if (this.pagoRevision()?.id_pago === p.id_pago) this.aplicacionRevision.set(det?.aplicacion || { aplicado: [], a_favor: 0 });
    } catch {
      if (this.pagoRevision()?.id_pago === p.id_pago) this.aplicacionRevision.set(null);
    }
  }

  generandoRecibo = signal(false);

  /** Recibo PDF del pago, con las cuotas que cubre según el estado de cuenta actual. */
  async descargarRecibo(p: PagoCuota): Promise<void> {
    this.generandoRecibo.set(true);
    try {
      if (p.tiene_recibo) {
        const { recibo } = await this.pedir<{ recibo: string }>(`${this.api}/pagos/${p.id_pago}/recibo`);
        verDataUrlPdf(recibo, `Recibo-${numeroRecibo(p.id_pago)}.pdf`);
        return;
      }
      const est = await this.pedir<EstadoCuenta>(`${this.api}/asociados/${p.id_usuario}/estado?capitulo=${p.id_capitulo}`);
      const pago = (est.pagos_detalle || []).find(x => String(x.id_pago) === String(p.id_pago)) || p;
      if (pago.estado === 'aprobado') {
        const recibo = await this.guardarRecibo(pago);
        if (recibo) { verDataUrlPdf(recibo, `Recibo-${numeroRecibo(p.id_pago)}.pdf`); return; }
      }
      await verReciboPago(datosRecibo(pago));
    } catch (e: any) {
      avisar(e.message || 'No se pudo generar el recibo.', 'error');
    } finally {
      this.generandoRecibo.set(false);
    }
  }

  /** Genera el recibo PDF y lo guarda en el historial de pagos del asociado. */
  private async guardarRecibo(pago: PagoCuota): Promise<string | null> {
    try {
      const recibo = await reciboBase64(datosRecibo(pago));
      await this.pedir(`${this.api}/pagos/${pago.id_pago}/recibo`, { method: 'PUT', body: JSON.stringify({ recibo }) });
      return recibo;
    } catch (e: any) {
      avisar('El pago quedó aplicado, pero no se pudo guardar su recibo: ' + (e?.message || 'error'), 'error');
      return null;
    }
  }

  /** Tras aprobar o registrar: recibo con las cuotas que cubrió. */
  private async reciboDePago(idUsuario: number, idCapitulo: number, idPago: number): Promise<{ pago: PagoCuota; recibo: string | null } | null> {
    const est = await this.pedir<EstadoCuenta>(`${this.api}/asociados/${idUsuario}/estado?capitulo=${idCapitulo}`);
    const pago = (est.pagos_detalle || []).find(x => String(x.id_pago) === String(idPago));
    if (!pago || pago.estado !== 'aprobado') return null;
    return { pago, recibo: await this.guardarRecibo(pago) };
  }

  cerrarRevision(): void {
    if (this.procesando()) return;
    this.pagoRevision.set(null);
    this.comprobanteRevision.set(null);
  }

  esImagen(dataUrl: string | null): boolean {
    return !!dataUrl && dataUrl.startsWith('data:image/');
  }

  abrirComprobante(dataUrl: string): void {
    abrirComprobante(dataUrl);
  }

  async decidir(accion: 'aprobar' | 'rechazar' | 'anular'): Promise<void> {
    const p = this.pagoRevision();
    if (!p) return;
    if (accion !== 'aprobar' && !this.motivo().trim()) {
      this.errorPanel.set(`Indique el motivo para ${accion}.`);
      return;
    }
    if (accion === 'anular' && !await confirmar('¿Anular este pago aprobado? Dejará de contar en el estado de cuenta del asociado.')) return;
    let monto: number | undefined;
    if (accion === 'aprobar') {
      monto = Number(String(this.montoAprobar()).replace(/,/g, ''));
      if (!(monto > 0)) { this.errorPanel.set('Indique el monto a aprobar (mayor que 0).'); return; }
      if (Math.abs(monto - Number(p.monto)) >= 0.005
        && !await confirmar(`El asociado reportó ${Number(p.monto).toFixed(2)}. ¿Aprobar el pago por ${monto.toFixed(2)}? Se le avisará que el monto se corrigió.`)) return;
    }
    this.procesando.set(true);
    this.errorPanel.set('');
    try {
      const data = await this.pedir<{ message: string }>(`${this.api}/pagos/${p.id_pago}/${accion}`, {
        method: 'PUT',
        body: JSON.stringify({ motivo: this.motivo(), ...(monto != null ? { monto } : {}) })
      });
      if (accion === 'aprobar') await this.reciboDePago(p.id_usuario, p.id_capitulo, p.id_pago).catch(() => null);
      this.procesando.set(false);
      this.cerrarRevision();
      this.exito.set(data.message + (accion === 'aprobar' ? ' Recibo guardado en el historial del asociado.' : ''));
      await Promise.all([this.cargarPagos(), this.cargarAsociados(), this.pendientes.cargar()]);
      const sel = this.asociadoSel();
      if (sel) await this.cargarEstadoAsociado(sel.id_usuario);
    } catch (e: any) {
      this.errorPanel.set(e.message);
      this.procesando.set(false);
    }
  }

  // ======================= ASOCIADOS =======================

  async cargarAsociados(): Promise<void> {
    this.cargandoAsociados.set(true);
    try {
      const data = await this.pedir<{ sin_config: boolean; asociados: AsociadoResumen[] }>(`${this.api}/asociados${this.q()}`);
      this.sinConfig.set(data.sin_config);
      this.asociados.set(data.asociados);
    } catch (e: any) {
      this.error.set(e.message);
    } finally {
      this.cargandoAsociados.set(false);
    }
  }

  limpiarFiltrosAsociados(): void {
    this.faNombre.set(''); this.faSituacion.set(''); this.faMeses.set('');
  }

  async abrirAsociado(a: AsociadoResumen): Promise<void> {
    this.asociadoSel.set(a);
    this.estadoSel.set(null);
    this.errorPanel.set('');
    this.rpMonto.set(null);
    this.rpSugerido.set(null);
    this.rpMetodo.set('efectivo');
    this.rpFecha.set(this.hoy);
    this.rpReferencia.set('');
    this.rpObs.set('');
    this.rpComprobante.set(null);
    this.rpComprobanteNombre.set('');
    await this.cargarEstadoAsociado(a.id_usuario);
  }

  private async cargarEstadoAsociado(idUsuario: number): Promise<void> {
    try {
      const data = await this.pedir<EstadoCuenta>(`${this.api}/asociados/${idUsuario}/estado${this.q()}`);
      if (this.asociadoSel()?.id_usuario !== idUsuario) return;
      this.estadoSel.set(data);
      // Si es moroso, el monto del pago se precarga con lo que debe (vencido + mora); se puede cambiar
      const deuda = Number(data.resumen?.deuda_vencida || 0);
      const mora = Number(data.resumen?.mora_total || 0);
      const total = Math.round((deuda + mora) * 100) / 100;
      this.rpSugerido.set(total > 0 ? { total, deuda, mora, meses: Number(data.resumen?.meses_vencidos || 0) } : null);
      if (total > 0 && this.rpMonto() == null) this.rpMonto.set(total);
      const anios = this.aniosSel();
      if (!anios.includes(this.anioSel())) this.anioSel.set(anios.includes(new Date().getFullYear()) ? new Date().getFullYear() : anios[0]);
    } catch (e: any) {
      this.errorPanel.set(e.message);
    }
  }

  cerrarAsociado(): void {
    if (this.procesando()) return;
    this.asociadoSel.set(null);
    this.estadoSel.set(null);
  }

  estadoMesInfo(m: MesCuota) {
    return this.estadoMes[m.estado] || { t: m.estado, c: 'futuro' };
  }

  porcentaje(m: MesCuota): number {
    return m.total > 0 ? Math.min(100, Math.round((m.pagado / m.total) * 100)) : 0;
  }

  async elegirArchivoRp(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      this.rpComprobante.set(await leerArchivo(file));
      this.rpComprobanteNombre.set(file.name);
    } catch (e: any) {
      this.errorPanel.set(e.message);
    }
    input.value = '';
  }

  async registrarPago(): Promise<void> {
    const a = this.asociadoSel();
    const monto = Number(this.rpMonto());
    if (!a) return;
    if (!monto || monto <= 0) { this.errorPanel.set('Indique el monto recibido.'); return; }
    if (!await confirmar(`¿Registrar un pago de ${monto.toFixed(2)} (${metodoTexto(this.rpMetodo())}) a nombre de ${a.nombre}? Quedará aprobado.`, { titulo: 'Registrar pago', aceptar: 'Registrar' })) return;
    this.procesando.set(true);
    this.errorPanel.set('');
    try {
      const data = await this.pedir<{ message: string; id_pago: number }>(`${this.api}/pagos`, {
        method: 'POST',
        body: JSON.stringify({
          id_capitulo: this.idCapitulo(),
          id_usuario: a.id_usuario,
          monto,
          metodo: this.rpMetodo(),
          fecha_pago: this.rpFecha(),
          referencia: this.rpReferencia(),
          observaciones: this.rpObs(),
          comprobante: this.rpComprobante()
        })
      });
      this.exito.set(data.message);
      this.rpMonto.set(null);
      this.rpReferencia.set('');
      this.rpObs.set('');
      this.rpComprobante.set(null);
      this.rpComprobanteNombre.set('');
      await Promise.all([this.cargarEstadoAsociado(a.id_usuario), this.cargarAsociados(), this.cargarPagos()]);
      const r = await this.reciboDePago(a.id_usuario, Number(this.idCapitulo()), data.id_pago).catch(() => null);
      if (r) {
        this.cargarPagos();
        if (await confirmar(`Pago registrado. El recibo ${numeroRecibo(r.pago.id_pago)} quedó en el historial de pagos del asociado. ¿Verlo ahora?`, { titulo: 'Recibo de pago', aceptar: 'Ver recibo' })) {
          if (r.recibo) verDataUrlPdf(r.recibo, `Recibo-${numeroRecibo(r.pago.id_pago)}.pdf`);
          else await verReciboPago(datosRecibo(r.pago));
        }
      }
    } catch (e: any) {
      this.errorPanel.set(e.message);
    } finally {
      this.procesando.set(false);
    }
  }

  revisarDesdeAsociado(p: PagoCuota): void {
    this.revisar({ ...p, nombre_asociado: this.asociadoSel()?.nombre });
  }

  aplicacionTexto(p: PagoCuota): string {
    const ap = p.aplicacion;
    if (!ap || !ap.aplicado.length) return ap?.a_favor ? `A favor ${ap.a_favor.toFixed(2)}` : '';
    return ap.aplicado.map(x => mesTexto(x.anio, x.mes)).join(', ') + (ap.a_favor ? ` · a favor ${ap.a_favor.toFixed(2)}` : '');
  }

  // ======================= CONFIGURACIÓN =======================

  async cargarConfig(): Promise<void> {
    try {
      const data = await this.pedir<ConfigCuota[]>(`${this.api}/config${this.q()}`);
      this.configs.set(data.map(c => ({ ...c, id: Number(c.id), monto_mensual: Number(c.monto_mensual), mora_valor: Number(c.mora_valor) })));
      const v = this.configVigente();
      if (v) {
        this.cfMonto.set(v.monto_mensual);
        this.cfDia.set(v.dia_vencimiento);
        this.cfMoraTipo.set(v.mora_tipo);
        this.cfMoraValor.set(v.mora_valor || null);
        this.cfGracia.set(v.dias_gracia);
        this.cfAnios.set(v.anios_visibles ?? 1);
      }
    } catch (e: any) {
      this.error.set(e.message);
    }
  }

  textoMora(c: { mora_tipo: string; mora_valor: number; dias_gracia: number }): string {
    if (c.mora_tipo === 'ninguno' || !c.mora_valor) return 'Sin mora';
    const v = c.mora_tipo === 'porcentaje' ? `${c.mora_valor} % de la cuota` : c.mora_valor.toFixed(2);
    return `${v}${c.dias_gracia ? ` tras ${c.dias_gracia} días de gracia` : ''}`;
  }

  async guardarConfig(): Promise<void> {
    const monto = Number(this.cfMonto());
    if (!monto || monto <= 0) { this.error.set('Indique el monto mensual de la cuota.'); return; }
    const existe = this.configs().find(c => c.vigente_desde.slice(0, 7) === this.cfDesde());
    const pasado = this.cfDesde() < new Date().toISOString().slice(0, 7);
    const aviso = (existe ? 'Ya hay una configuración para ese mes; se reemplazará.\n' : '') +
      (pasado ? 'El mes es anterior al actual: se recalcularán las cuotas y la mora de los meses pasados de todos los asociados.\n' : '');
    if (!await confirmar(`${aviso}¿Guardar cuota de ${monto.toFixed(2)} vigente desde ${this.cfDesde()}?`)) return;

    this.guardandoCfg.set(true);
    this.error.set('');
    try {
      await this.pedir(`${this.api}/config`, {
        method: 'POST',
        body: JSON.stringify({
          id_capitulo: this.idCapitulo(),
          vigente_desde: this.cfDesde(),
          monto_mensual: monto,
          dia_vencimiento: Number(this.cfDia()),
          mora_tipo: this.cfMoraTipo(),
          mora_valor: Number(this.cfMoraValor() || 0),
          dias_gracia: Number(this.cfGracia() || 0),
          anios_visibles: Number(this.cfAnios())
        })
      });
      this.exito.set('Configuración de cuota guardada.');
      await Promise.all([this.cargarConfig(), this.cargarAsociados()]);
    } catch (e: any) {
      this.error.set(e.message);
    } finally {
      this.guardandoCfg.set(false);
    }
  }

  async eliminarConfig(c: ConfigCuota): Promise<void> {
    if (!await confirmar(`¿Eliminar la configuración vigente desde ${c.vigente_desde.slice(0, 7)}? Se recalcularán los estados de cuenta.`)) return;
    try {
      await this.pedir(`${this.api}/config/${c.id}`, { method: 'DELETE' });
      this.exito.set('Configuración eliminada.');
      await Promise.all([this.cargarConfig(), this.cargarAsociados()]);
    } catch (e: any) {
      this.error.set(e.message);
    }
  }
}
