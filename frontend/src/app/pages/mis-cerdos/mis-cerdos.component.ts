import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { MontoDirective } from '../../core/directives/monto.directive';
import { TiposGastoService } from '../../core/tipos-gasto/tipos-gasto.service';
import { adjuntarComprobanteVenta, verComprobanteAdjunto, numeroVenta } from '../../core/pdf/comprobante-venta-pdf';
import { SessionService } from '../../core/services/session.service';
import { PrecioRecomendadoComponent, UnidadPrecio } from '../../core/ventas/precio-recomendado.component';

interface Resumen {
  cabezas_actuales: number; costo_total: number; utilidad: number; margen_pct: number | null;
  costo_por_cabeza: number; costo_por_kg_vendido: number | null; precio_prom_kg: number | null;
  precio_prom_cabeza: number | null; mortalidad_pct: number; equilibrio_por_cabeza: number | null;
}
type Etapa = 'preinicio' | 'inicio' | 'crecimiento' | 'engorde';
interface Crecimiento {
  dias: number; peso_ingreso_kg: number | null; peso_prom_kg: number | null; ultimo_pesaje: string | null; pesajes: number;
  etapa: Etapa | null; ganancia_diaria_kg: number | null; fecha_estimada_venta: string | null;
  listo: boolean; listo_por: 'peso' | 'dias' | null; pasado: boolean;
}
interface Alimento {
  kg: number; sin_kg: number; kg_ganados: number | null; ca: number | null;
  semaforo: 'verde' | 'amarillo' | 'rojo' | null; por_cerdo_kg: number | null;
  por_etapa?: { etapa: string; kg: number }[];
}
type EstadoCal = 'hecha' | 'atrasada' | 'hoy' | 'proxima' | 'no_aplicada';
interface CalItem { id_plan: number; nombre: string; dia: number; descripcion: string | null; fecha: string; estado: EstadoCal }
interface Sanidad {
  retiro_hasta: string | null; retiro_producto: string | null; atrasadas: number; hoy: number;
  proxima: { nombre: string; fecha: string } | null; calendario?: CalItem[];
}
interface Aplicacion {
  id_aplicacion: number; id_plan: number | null; fecha: string; producto: string; dosis: string | null; cerdos: number | null;
  dias_retiro: number; responsable: string | null; costo: number | null; id_gasto: number | null; notas: string | null; retiro_hasta: string;
  id_enfermedad: number | null; enfermedad: string | null;
}
interface Enfermedad { id_enfermedad: number; nombre: string; sintomas: string | null; notificable: boolean }
interface Caso { id_caso: number; fecha: string; cerdos: number; id_enfermedad: number | null; enfermedad: string | null; notificable: boolean | null; estado: 'sospecha' | 'confirmada'; veterinario: string | null; notas: string | null }
interface Corral {
  id_corral: number; id_finca: number; nombre_finca: string; nombre: string; area_m2: number; notas: string | null; activo: boolean;
  estado: 'ocupado' | 'limpieza' | 'libre'; limpieza_hasta: string | null; lotes: { id_lote: number; nombre: string }[];
  cerdos: number; m2_por_cerdo: number | null; capacidad: number;
}
interface CorralEdit { id_corral?: number; id_finca: number | null; nombre: string; area_m2: number | null; notas: string; activo: boolean }
interface PlanItem { id_plan?: number; nombre: string; dia: number | null; aplica: 'camada' | 'compra' | 'ambos'; descripcion: string | null; activo: boolean }
interface Pesaje { id_pesaje: number; fecha: string; cerdos: number; peso_total_kg: number; promedio_kg: number; notas: string | null }
type Semaforo = 'verde' | 'amarillo' | 'rojo' | null;
interface Indicadores {
  mortalidad: { valor: number; semaforo: Semaforo };
  conversion: { valor: number | null; semaforo: Semaforo };
  alimento_pct: { valor: number | null; semaforo: Semaforo };
}
interface Rubro { clave: string; nombre: string; icono: string; monto: number; por_cerdo: number; min: number; max: number; semaforo: Semaforo }
interface Presupuesto { rubros: Rubro[]; total_min: number; total_max: number; costo_por_cerdo: number; completo: boolean }
interface Proyeccion {
  precio_lb: number | null; precio_origen: 'lote' | 'ultima_venta' | null; ultima_venta: string | null;
  peso_venta_lb: number; cerdos: number; falta_alimento: number | null; falta: string[];
  costo_final: number | null; ingresos_final: number | null; utilidad_final: number | null;
}
interface Referencia { clave: string; nombre: string; valor: number; inicial: number; grupo: string }
/** Libras por kilo: el peso se escribe en libras y se guarda en kg. */
const LB = 2.20462;

interface Lote {
  id_lote: number; nombre: string; id_finca: number | null; nombre_finca: string | null; propietario: string;
  fecha_compra: string; cabezas: number; peso_compra_kg: number | null; costo_compra: number;
  proveedor: string | null; estado: 'activo' | 'cerrado'; notas: string | null;
  origen: 'compra' | 'camada'; nacidos_muertos: number | null; madre: string | null;
  gastos: number; vendidas: number; kg_vendidos: number; ingresos: number; gastos_venta: number; muertes: number; bajas: number;
  resumen: Resumen; crecimiento: Crecimiento | null; alimento: Alimento | null; sanidad?: Sanidad;
  aplicaciones_detalle?: Aplicacion[]; casos_detalle?: Caso[];
  indicadores?: Indicadores; presupuesto?: Presupuesto; proyeccion?: Proyeccion | null;
  id_corral: number | null; corral: { nombre: string; area_m2: number; m2_por_cerdo: number | null; apretado?: boolean } | null;
  machos: number | null; hembras: number | null; edad_ingreso_dias: number | null;
  gastos_detalle?: any[]; ventas_detalle?: any[]; bajas_detalle?: any[]; pesajes_detalle?: Pesaje[];
}
interface FincaOpcion { id_finca: number; nombre_finca: string }
type Pestana = 'resumen' | 'numeros' | 'gastos' | 'pesajes' | 'sanidad' | 'ventas' | 'bajas';
/** Una tarea de «Qué le toca»: el aviso y, si aplica, el botón que lleva a resolverlo. */
interface Tarea { icono: string; texto: string; tipo: 'rojo' | 'alerta' | 'ok' | 'info'; boton?: string; accion?: Pestana | 'precio' | 'calendario' | 'alimento' | 'caso' }
type Registro = 'gastos' | 'pesajes' | 'aplicaciones' | 'ventas' | 'bajas';

const hoy = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);

/**
 * Mis Cerdos (prueba de concepto): lotes de cerdos con su compra, sus gastos,
 * sus bajas y sus ventas, y la utilidad del lote.
 */
@Component({
  selector: 'app-mis-cerdos',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective, PrecioRecomendadoComponent],
  templateUrl: './mis-cerdos.component.html',
  styleUrls: ['./mis-cerdos.component.scss']
})
export class MisCerdosComponent implements OnInit {
  /** Tipos de gasto: catálogo «Tipos de gasto» (ámbito cerdo), que administra el superadmin. */
  private readonly catalogoGastos = inject(TiposGastoService);
  private readonly sesion = inject(SessionService);
  /** El superadmin ajusta las referencias (etapas, peso y días de venta) para todos. */
  readonly esSuperadmin = computed(() => this.sesion.isSuperadmin());
  readonly etapas: { v: Etapa; t: string; icono: string }[] = [
    { v: 'preinicio', t: 'Pre-inicio', icono: '🍼' }, { v: 'inicio', t: 'Inicio', icono: '🌱' },
    { v: 'crecimiento', t: 'Crecimiento', icono: '📈' }, { v: 'engorde', t: 'Engorde', icono: '🐖' }
  ];
  referencias = signal<Referencia[]>([]);
  /** Calendario sanitario (lo edita el superadmin junto con las referencias). */
  plan = signal<PlanItem[]>([]);
  /** Corrales de las fincas del usuario. */
  corrales = signal<Corral[]>([]);
  formCorrales = signal(false);
  cEdit: CorralEdit | null = null;
  readonly aplicaOpciones = [{ v: 'camada', t: 'Camadas' }, { v: 'compra', t: 'Compras' }, { v: 'ambos', t: 'Ambos' }];
  /** Lote pedido en el enlace (?lote=N), por ejemplo desde un aviso. */
  private loteEnlace = Number(new URLSearchParams(window.location.search).get('lote')) || null;
  formRefs = signal(false);
  refsEdit: Record<string, number | null> = {};
  readonly tiposGasto = computed(() => this.catalogoGastos.activos('cerdo'));
  readonly motivosBaja = [
    { v: 'muerte', t: 'Muerte' }, { v: 'consumo', t: 'Consumo propio' }, { v: 'robo', t: 'Robo' }, { v: 'otro', t: 'Otro' }
  ];
  readonly hoy = hoy();

  lotes = signal<Lote[]>([]);
  fincas = signal<FincaOpcion[]>([]);
  cargando = signal(false);
  guardando = signal(false);
  filtro = signal<'activo' | 'cerrado' | 'todos'>('activo');
  seleccionado = signal<Lote | null>(null);
  pestana = signal<Pestana>('resumen');
  readonly secciones: { v: Pestana; t: string; icono: string }[] = [
    { v: 'resumen', t: 'Resumen', icono: '📋' }, { v: 'numeros', t: 'Números', icono: '📊' },
    { v: 'gastos', t: 'Gastos', icono: '🧾' }, { v: 'pesajes', t: 'Pesajes', icono: '⚖️' }, { v: 'sanidad', t: 'Sanidad', icono: '💉' },
    { v: 'ventas', t: 'Ventas', icono: '💰' }, { v: 'bajas', t: 'Bajas', icono: '✝️' }
  ];
  /** En el teléfono el lote (o un formulario) ocupa la pantalla y la lista se esconde. */
  readonly enDetalle = computed(() => !!this.seleccionado() || this.formLote() || this.formCorrales() || this.formRefs());

  // Formulario de compra (crear / editar lote)
  formLote = signal(false);
  editandoLote = signal<Lote | null>(null);
  lNombre = ''; lFecha = hoy(); lCabezas: number | null = null; lPeso: number | null = null;
  lCosto: number | null = null; lFinca: number | null = null; lProveedor = ''; lNotas = '';
  lOrigen: 'compra' | 'camada' = 'compra'; lMuertos: number | null = null; lMadre = '';
  /** Ingreso: corral, sexo, edad; el peso se escribe en libras y el costo total, por cerdo o por libra. */
  lCorral: number | null = null; lMachos: number | null = null; lHembras: number | null = null; lEdad: number | null = null;
  lLibras: number | null = null; lModoCosto: 'total' | 'cabeza' | 'lb' = 'total'; lPrecio: number | null = null;

  // Formularios de movimientos
  gFecha = hoy(); gTipo = 'alimento'; gDescripcion = ''; gCantidad: number | null = null; gUnidad = ''; gMonto: number | null = null; gProveedor = '';
  vFecha = hoy(); vCabezas: number | null = null; vComprador = ''; vNotas = '';
  /** Venta en libras: en pie, en canal (con rendimiento) o por cabeza; peso al salir para la merma. */
  vModalidad: 'lb_pie' | 'lb_canal' | 'cabeza' = 'lb_pie'; vPrecioLb: number | null = null; vPrecioCabeza: number | null = null;
  vLibras: number | null = null; vCanal: number | null = null; vSalida: number | null = null;
  vDocumento = ''; vTelefono = ''; vGuia = ''; vFormaPago: 'contado' | 'credito' = 'contado'; vVence = '';
  vGastos: { concepto: string; monto: number | null }[] = [];
  /** Margen deseado de esta venta (arranca con el de «Mi perfil»). */
  vMargen: number | null = null;
  /** Gastos típicos de una venta de cerdos (se agregan con un toque). */
  readonly conceptosVenta = ['Transporte', 'Entrega', 'Comisión', 'Guía de movilización', 'Pesaje', 'Impuesto / tasa'];
  readonly numeroVenta = numeroVenta;
  bFecha = hoy(); bCabezas: number | null = null; bMotivo = 'muerte'; bNotas = ''; bEnf: number | null = null;
  /** Catálogo de enfermedades de cerdos (Configuración › Enfermedades). */
  enfermedades = signal<Enfermedad[]>([]);
  // Caso de enfermos (nuevo o en edición)
  cEditId: number | null = null; cFecha = hoy(); cCerdos: number | null = null; cEnf: number | null = null;
  cEstado: 'sospecha' | 'confirmada' = 'sospecha'; cVeterinario = ''; cNotas = '';
  pFecha = hoy(); pCerdos: number | null = null; pLibras: number | null = null; pNotas = '';
  aFecha = hoy(); aProducto = ''; aPlan: number | null = null; aDosis = ''; aCerdos: number | null = null; aRetiro: number | null = null;
  aCosto: number | null = null; aResponsable = ''; aNotas = ''; aEnf: number | null = null;
  /** Alimento: unidad, peso del saco (lb) y etapa del alimento. */
  gUnidadAli: 'saco' | 'quintal' | 'lb' | 'kg' = 'saco'; gPesoSaco: number | null = 100; gEtapa: Etapa | '' = '';
  readonly unidadesAli = [{ v: 'saco', t: 'Sacos' }, { v: 'quintal', t: 'Quintales (100 lb)' }, { v: 'lb', t: 'Libras' }, { v: 'kg', t: 'Kilos' }];

  readonly lista = computed(() => {
    const f = this.filtro();
    return this.lotes().filter(l => f === 'todos' || l.estado === f);
  });

  readonly kpi = computed(() => {
    const l = this.lotes();
    const suma = (fn: (x: Lote) => number) => l.reduce((a, x) => a + fn(x), 0);
    return {
      activos: l.filter(x => x.estado === 'activo').length,
      enPie: suma(x => x.resumen.cabezas_actuales),
      invertido: suma(x => x.resumen.costo_total),
      vendido: suma(x => x.ingresos),
      utilidad: suma(x => x.resumen.utilidad)
    };
  });

  ngOnInit(): void {
    this.cargar();
    this.cargarFincas();
    this.cargarReferencias();
    this.cargarCorrales();
    this.cargarEnfermedades();
    this.catalogoGastos.cargar().then(() => {
      const t = this.tiposGasto();
      if (t.length && !t.some(x => x.codigo === this.gTipo)) this.gTipo = t[0].codigo;
    });
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private async pedir(ruta: string, metodo = 'GET', cuerpo?: unknown): Promise<any> {
    const res = await fetch(`${environment.apiUrl}/cerdos${ruta}`, {
      method: metodo, headers: this.headers(), cache: 'no-store',
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) { const err: any = new Error(data?.message || 'No se pudo completar la operación.'); err.data = data; throw err; }
    return data;
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      // El lote abierto se recarga a la vez que la lista (antes iba uno detrás del otro)
      const sel = this.seleccionado();
      const pedido = this.loteEnlace;
      this.loteEnlace = null;
      const detalle = sel && !pedido ? this.abrir(sel.id_lote, false) : null;
      const data = await this.pedir('/lotes');
      this.lotes.set(Array.isArray(data) ? data : []);
      if (pedido && this.lotes().some(x => x.id_lote === pedido)) { this.pestana.set('sanidad'); await this.abrir(pedido); }
      else if (detalle) await detalle;
      // En pantalla ancha, abre el primer lote para que el panel no quede vacío
      else if (this.lista().length && window.innerWidth > 1100) await this.abrir(this.lista()[0].id_lote, false);
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    } finally {
      this.cargando.set(false);
    }
  }

  private async cargarFincas(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/fincas`, { headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data)) return;
      this.fincas.set(data
        .map((f: any) => ({ id_finca: Number(f.id_finca), nombre_finca: f.nombre_finca || `Finca #${f.id_finca}` }))
        .sort((a: FincaOpcion, b: FincaOpcion) => a.nombre_finca.localeCompare(b.nombre_finca)));
    } catch { /* el selector quedará vacío */ }
  }

  async abrir(id: number, desplazar = true): Promise<void> {
    try {
      const data = await this.pedir(`/lotes/${id}`);
      if (this.seleccionado()?.id_lote !== data?.id_lote) {
        this.limpiarCaso();
        this.pCerdos = data?.resumen?.cabezas_actuales || null;
        // Recuerda el último peso de saco del lote y propone la etapa actual
        const ultimo = (data?.gastos_detalle || []).find((g: any) => g.tipo === 'alimento' && Number(g.peso_saco_lb) > 0);
        this.gPesoSaco = ultimo ? Number(ultimo.peso_saco_lb) : 100;
        this.gEtapa = data?.crecimiento?.etapa || '';
      }
      this.seleccionado.set(data);
      if (desplazar && window.innerWidth <= 1100) setTimeout(() => document.querySelector('.mc-detalle')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
    } catch (e: any) {
      avisar(e.message, 'error');
      this.seleccionado.set(null);
    }
  }

  cerrarDetalle(): void { this.seleccionado.set(null); }

  /** Toca un lote de la lista: lo abre en su resumen. */
  elegir(id: number): void {
    this.formLote.set(false); this.formRefs.set(false); this.formCorrales.set(false);
    if (this.seleccionado()?.id_lote !== id) this.pestana.set('resumen');
    this.abrir(id);
  }
  /** «← Mis lotes» (teléfono): vuelve a la lista. */
  volverLista(): void {
    this.formLote.set(false); this.formRefs.set(false); this.formCorrales.set(false);
    this.seleccionado.set(null);
    setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 0);
  }
  /** Cambia de sección y, si las pestañas quedaron arriba de la pantalla, las trae a la vista. */
  ir(p: Pestana): void {
    this.pestana.set(p);
    setTimeout(() => {
      const nav = document.querySelector('.mc-secciones');
      if (nav && nav.getBoundingClientRect().top < 0) nav.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  }
  /** Cuántos registros tiene cada sección (para el numerito de la pestaña). */
  cuenta(l: Lote, p: Pestana): number {
    switch (p) {
      case 'gastos': return l.gastos_detalle?.length || 0;
      case 'pesajes': return l.pesajes_detalle?.length || 0;
      case 'sanidad': return (l.aplicaciones_detalle?.length || 0) + (l.casos_detalle?.length || 0);
      case 'ventas': return l.ventas_detalle?.length || 0;
      case 'bajas': return l.bajas_detalle?.length || 0;
      default: return 0;
    }
  }
  /** «Qué le toca»: los avisos del lote, de lo más urgente a lo informativo, cada uno con su botón. */
  tareas(l: Lote): Tarea[] {
    const t: Tarea[] = [];
    const fecha = (d: string) => d.slice(0, 10).split('-').reverse().slice(0, 2).join('/');
    const activo = l.estado === 'activo' && l.resumen.cabezas_actuales > 0;
    const s = l.sanidad, c = l.crecimiento;
    if (s?.retiro_hasta) t.push({ icono: '⛔', tipo: 'rojo', texto: `En días de retiro hasta el ${fecha(s.retiro_hasta)} por «${s.retiro_producto}». No venda para carne cerdos tratados antes de esa fecha.` });
    const notif = this.notificables(l);
    if (notif) t.unshift({ icono: '⚠️', tipo: 'rojo', boton: 'Ver casos', accion: 'caso', texto: `${notif} es de notificación obligatoria. Mantenga apartados los cerdos enfermos y avise a la agencia del MIDA de su región.` });
    const sos = this.sospechas(l);
    if (activo && sos.length) {
      const c0 = sos[0];
      t.push({ icono: '🤒', tipo: 'alerta', boton: 'Ver casos', accion: 'caso', texto: `${sos.reduce((a, x) => a + x.cerdos, 0)} cerdo(s) con sospecha${c0.enfermedad ? ' de ' + c0.enfermedad : ' de enfermedad'} desde el ${fecha(c0.fecha)}. Apártelos y confirme con un veterinario.` });
    }
    if (activo && (s?.hoy || s?.atrasadas)) t.push({ icono: '💉', tipo: 'alerta', boton: 'Anotar', accion: 'calendario',
      texto: s.hoy ? 'Hoy toca una aplicación del calendario sanitario.' : `Tiene ${s.atrasadas} aplicación(es) del calendario sin anotar.` });
    if (activo && c?.pasado) t.push({ icono: '⚠️', tipo: 'alerta', boton: '💰 Vender', accion: 'ventas', texto: `El peso promedio pasa de ${this.lb(this.ref('venta_max_kg'))} lb: cada día cuesta más alimento por libra. Conviene vender.` });
    else if (activo && c?.listo) t.push({ icono: '✅', tipo: 'ok', boton: '💰 Vender', accion: 'ventas',
      texto: c.listo_por === 'peso' ? 'Listo para vender: ya llegó al peso de venta.' : `Lleva ${c.dias} días: ya está en el tiempo de venta. Péselo para confirmar.` });
    if (activo && l.corral?.apretado) t.push({ icono: '📏', tipo: 'alerta', texto: `Corral apretado: ${(l.corral.m2_por_cerdo ?? 0).toFixed(2)} m² por cerdo (se recomienda ${this.ref('m2_por_cerdo')}). Con poco espacio comen menos y crecen más lento.` });
    if (activo && c) {
      const dias = c.ultimo_pesaje ? Math.round((Date.parse(this.hoy) - Date.parse(c.ultimo_pesaje.slice(0, 10))) / 86400000) : null;
      if (dias === null) t.push({ icono: '⚖️', tipo: 'info', boton: 'Anotar pesaje', accion: 'pesajes', texto: 'Aún no ha pesado este lote. Pese algunos cerdos para ver su etapa y cuánto ganan por día.' });
      else if (dias >= 21) t.push({ icono: '⚖️', tipo: 'info', boton: 'Anotar pesaje', accion: 'pesajes', texto: `El último pesaje fue hace ${dias} días. Conviene pesar cada 2 o 3 semanas.` });
    }
    if (activo && l.alimento && !l.alimento.kg) t.push({ icono: '🌽', tipo: 'info', boton: 'Anotar alimento', accion: 'alimento', texto: 'Anote el alimento con su cantidad para ver la conversión y la proyección.' });
    if (activo && l.proyeccion?.falta?.includes('precio')) t.push({ icono: '🔮', tipo: 'info', boton: 'Poner precio', accion: 'precio', texto: 'Ponga un precio por libra para ver cuánto espera ganar con este lote.' });
    if (activo && s?.proxima && !s.hoy) t.push({ icono: '🗓️', tipo: 'info', texto: `Próxima aplicación: «${s.proxima.nombre}» el ${fecha(s.proxima.fecha)}.` });
    if (!t.length) t.push(l.estado === 'cerrado'
      ? { icono: '📦', tipo: 'info', boton: 'Ver números', accion: 'numeros', texto: 'Todos los cerdos salieron del lote. Revise sus números finales.' }
      : { icono: '👍', tipo: 'ok', texto: 'Todo al día. Siga anotando los gastos, pesajes y aplicaciones.' });
    return t;
  }
  hacer(l: Lote, t: Tarea): void {
    if (!t.accion) return;
    if (t.accion === 'calendario') {
      this.ir('sanidad');
      const item = l.sanidad?.calendario?.find(x => x.estado === 'hoy') || l.sanidad?.calendario?.find(x => x.estado === 'atrasada');
      if (item) this.anotarDelCalendario(item);
    } else if (t.accion === 'caso') {
      this.ir('sanidad');
    } else if (t.accion === 'alimento') {
      this.gTipo = 'alimento'; this.ir('gastos');
    } else if (t.accion === 'precio') {
      this.ir('numeros');
      if (l.proyeccion) this.editarPrecio(l.proyeccion);
    } else this.ir(t.accion);
  }

  // ---- Referencias (las cambia el superadmin) ------------------------------
  private async cargarReferencias(): Promise<void> {
    try { const r = await this.pedir('/referencias'); this.referencias.set(Array.isArray(r) ? r : []); } catch { /* usa los textos sin rangos */ }
  }
  ref(clave: string): number { return this.referencias().find(r => r.clave === clave)?.valor ?? 0; }
  abrirReferencias(): void {
    this.formCorrales.set(false);
    this.refsEdit = Object.fromEntries(this.referencias().map(r => [r.clave, r.valor]));
    this.cargarPlan();
    this.formLote.set(false);
    this.formRefs.set(true);
  }
  refsIniciales(): void { this.refsEdit = Object.fromEntries(this.referencias().map(r => [r.clave, r.inicial])); }
  async guardarReferencias(): Promise<void> {
    this.guardando.set(true);
    try {
      const data = await this.pedir('/referencias', 'PUT', this.refsEdit);
      avisar(data?.message || 'Referencias guardadas.', 'exito');
      this.formRefs.set(false);
      await this.cargarReferencias();
      await this.cargar();
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  // ---------- Presupuesto y proyección ----------
  /** Ancho de la barra del rubro: la escala llega a 1.5 veces el «hasta». */
  anchoRubro(r: Rubro, valor: number): number { return r.max > 0 ? Math.min(100, (valor / (r.max * 1.5)) * 100) : 0; }
  semaforoTxt(s: Semaforo): string { return s === 'verde' ? 'Bien' : s === 'amarillo' ? 'Cuidado' : s === 'rojo' ? 'Alto' : 'Sin datos'; }
  faltaTxt(f: string[]): string {
    const t: Record<string, string> = { peso: 'un pesaje del lote', alimento: 'el alimento con su cantidad', precio: 'el precio por libra' };
    return f.map(x => t[x] || x).join(', ');
  }
  pPrecioLb: number | null = null;
  editandoPrecio = signal(false);
  editarPrecio(p: Proyeccion): void { this.pPrecioLb = p.precio_lb; this.editandoPrecio.set(true); }
  async guardarPrecio(lote: Lote, quitar = false): Promise<void> {
    if (!quitar && !(this.pPrecioLb && this.pPrecioLb > 0)) { avisar('Escriba el precio por libra.', 'error'); return; }
    this.guardando.set(true);
    try {
      const data = await this.pedir(`/lotes/${lote.id_lote}/proyeccion`, 'PUT', { precio_lb: quitar ? null : this.pPrecioLb });
      avisar(data?.message || 'Precio guardado.', 'exito');
      this.editandoPrecio.set(false);
      await this.abrir(lote.id_lote, false);
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async cargarPlan(): Promise<void> {
    try { const r = await this.pedir('/sanidad-plan'); this.plan.set(Array.isArray(r) ? r.map((p: PlanItem) => ({ ...p })) : []); } catch (e: any) { avisar(e.message, 'error'); }
  }
  agregarPlan(): void { this.plan.update(l => [...l, { nombre: '', dia: null, aplica: 'ambos', descripcion: '', activo: true }]); }
  async guardarPlan(p: PlanItem): Promise<void> {
    this.guardando.set(true);
    try {
      const data = await this.pedir(p.id_plan ? `/sanidad-plan/${p.id_plan}` : '/sanidad-plan', p.id_plan ? 'PUT' : 'POST', p);
      avisar(data?.message || 'Guardado.', 'exito');
      await this.cargarPlan();
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  refsGrupo(grupo: string): Referencia[] { return this.referencias().filter(r => r.grupo === grupo); }

  // ---- Peso: se escribe en libras, se muestra «220 lb (100 kg)» -----------
  lb(kg: number | null | undefined): number { return Math.round((Number(kg) || 0) * LB); }
  peso(kg: number | null | undefined): string {
    if (kg == null) return '—';
    const k = Number(kg);
    return `${this.lb(k).toLocaleString('en-US')} lb (${k.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg)`;
  }
  /** Rango de la etapa en libras, para la barra de etapas. */
  rangoEtapa(v: Etapa): string {
    const lim = [0, this.ref('etapa_inicio_kg'), this.ref('etapa_crecimiento_kg'), this.ref('etapa_engorde_kg'), this.ref('venta_min_kg')];
    const i = this.etapas.findIndex(e => e.v === v);
    if (!lim[i + 1]) return '';
    return i === 0 ? `hasta ${this.lb(lim[1])} lb` : `${this.lb(lim[i])}–${this.lb(lim[i + 1])} lb`;
  }
  etapaIdx(c: Crecimiento | null): number { return c?.etapa ? this.etapas.findIndex(e => e.v === c.etapa) : -1; }
  etapaTxt(v: Etapa | null | undefined): string { const e = this.etapas.find(x => x.v === v); return e ? `${e.icono} ${e.t}` : '—'; }
  /** Avance hacia el peso de venta (0–100). */
  avanceVenta(c: Crecimiento): number {
    const meta = this.ref('venta_min_kg');
    return c.peso_prom_kg && meta ? Math.max(0, Math.min(100, (c.peso_prom_kg / meta) * 100)) : 0;
  }
  /** Etapa de un pesaje según su promedio (para la tabla). */
  etapaDePeso(kg: number): Etapa {
    if (kg < this.ref('etapa_inicio_kg')) return 'preinicio';
    if (kg < this.ref('etapa_crecimiento_kg')) return 'inicio';
    if (kg < this.ref('etapa_engorde_kg')) return 'crecimiento';
    return 'engorde';
  }
  promedioPesaje(): number | null { return this.pCerdos && this.pLibras ? this.pLibras / this.pCerdos : null; }

  /** Porcentaje de cerdos que siguen en pie (para la barra del lote). */
  pctEnPie(l: Lote): number { return l.cabezas ? Math.max(0, Math.min(100, (l.resumen.cabezas_actuales / l.cabezas) * 100)) : 0; }

  // ---- Lote (compra) ------------------------------------------------------
  nuevoLote(origen: 'compra' | 'camada' = 'compra'): void {
    this.editandoLote.set(null);
    this.formRefs.set(false);
    this.lOrigen = origen; this.lMuertos = null; this.lMadre = '';
    this.lNombre = ''; this.lFecha = hoy(); this.lCabezas = null; this.lPeso = null; this.lCosto = null;
    this.lFinca = this.fincas().length === 1 ? this.fincas()[0].id_finca : null; this.lProveedor = ''; this.lNotas = '';
    this.lCorral = null; this.lMachos = null; this.lHembras = null; this.lEdad = null; this.lLibras = null; this.lModoCosto = 'total'; this.lPrecio = null;
    this.formCorrales.set(false);
    this.formLote.set(true);
    if (window.innerWidth <= 1100) setTimeout(() => document.querySelector('.mc-detalle')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  editarLote(l: Lote): void {
    this.editandoLote.set(l);
    this.lNombre = l.nombre; this.lFecha = l.fecha_compra; this.lCabezas = l.cabezas; this.lPeso = l.peso_compra_kg;
    this.lCosto = l.costo_compra; this.lFinca = l.id_finca; this.lProveedor = l.proveedor || ''; this.lNotas = l.notas || '';
    this.lOrigen = l.origen || 'compra'; this.lMuertos = l.nacidos_muertos; this.lMadre = l.madre || '';
    this.lCorral = l.id_corral; this.lMachos = l.machos; this.lHembras = l.hembras; this.lEdad = l.edad_ingreso_dias;
    this.lLibras = l.peso_compra_kg ? Math.round(l.peso_compra_kg * LB * 10) / 10 : null; this.lModoCosto = 'total'; this.lPrecio = null;
    this.formCorrales.set(false);
    this.formLote.set(true);
  }

  /** Costo total de la compra según el modo elegido. */
  costoCompra(): number | null {
    if (this.lModoCosto === 'total') return this.lCosto;
    const p = Number(this.lPrecio) || 0;
    if (!p) return null;
    const v = this.lModoCosto === 'cabeza' ? p * (Number(this.lCabezas) || 0) : p * (Number(this.lLibras) || 0);
    return Math.round(v * 100) / 100;
  }
  corralesDeFinca(): Corral[] { return this.corrales().filter(c => c.activo && (!this.lFinca || c.id_finca === this.lFinca) || c.id_corral === this.lCorral); }
  estadoCorral(c: Corral): string {
    if (c.estado === 'ocupado') return 'ocupado: ' + c.lotes.map(x => x.nombre).join(', ');
    if (c.estado === 'limpieza') return 'en limpieza hasta ' + c.limpieza_hasta!.split('-').reverse().join('/');
    return 'libre';
  }

  async guardarLote(confirmarCorral = false): Promise<void> {
    const e = this.editandoLote();
    this.guardando.set(true);
    try {
      const data = await this.pedir(e ? `/lotes/${e.id_lote}` : '/lotes', e ? 'PUT' : 'POST', {
        nombre: this.lNombre, fecha_compra: this.lFecha, cabezas: this.lCabezas,
        peso_compra_kg: this.lLibras ? Math.round((this.lLibras / LB) * 100) / 100 : null,
        costo_compra: this.lOrigen === 'camada' ? 0 : (this.costoCompra() ?? 0), id_finca: this.lFinca, proveedor: this.lProveedor, notas: this.lNotas,
        origen: this.lOrigen, nacidos_muertos: this.lMuertos, madre: this.lMadre,
        id_corral: this.lCorral, machos: this.lMachos, hembras: this.lHembras, edad_ingreso_dias: this.lOrigen === 'compra' ? this.lEdad : null,
        confirmar_corral: confirmarCorral
      });
      avisar(data?.message || 'Guardado.', 'exito');
      this.formLote.set(false);
      await this.cargar();
      if (!e && data?.lote) await this.abrir(data.lote.id_lote);
      this.cargarCorrales();
    } catch (err: any) {
      if (err.data?.codigo === 'corral' && !confirmarCorral) {
        this.guardando.set(false);
        const ok = await confirmar(err.message, { titulo: '🏠 Corral', aceptar: 'Asignar igual' });
        if (ok) await this.guardarLote(true);
        return;
      }
      avisar(err.message, 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  // ---- Corrales -----------------------------------------------------------
  async cargarCorrales(): Promise<void> {
    try { const r = await this.pedir('/corrales'); this.corrales.set(Array.isArray(r) ? r : []); } catch { /* sin corrales */ }
  }
  abrirCorrales(): void {
    this.formLote.set(false); this.formRefs.set(false); this.cEdit = null;
    this.cargarCorrales();
    this.formCorrales.set(true);
    if (window.innerWidth <= 1100) setTimeout(() => document.querySelector('.mc-detalle')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }
  nuevoCorral(): void { this.cEdit = { id_finca: this.fincas().length === 1 ? this.fincas()[0].id_finca : null, nombre: '', area_m2: null, notas: '', activo: true }; }
  editarCorral(c: Corral): void { this.cEdit = { id_corral: c.id_corral, id_finca: c.id_finca, nombre: c.nombre, area_m2: c.area_m2, notas: c.notas || '', activo: c.activo }; }
  async guardarCorral(): Promise<void> {
    const c = this.cEdit;
    if (!c) return;
    this.guardando.set(true);
    try {
      const data = await this.pedir(c.id_corral ? `/corrales/${c.id_corral}` : '/corrales', c.id_corral ? 'PUT' : 'POST', c);
      avisar(data?.message || 'Guardado.', 'exito');
      this.cEdit = null;
      await this.cargarCorrales();
      await this.cargar();
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarCorral(c: Corral): Promise<void> {
    const ok = await confirmar(`¿Borrar el corral «${c.nombre}»? Solo se puede si nunca tuvo lotes.`, { titulo: 'Borrar corral', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const d = await this.pedir(`/corrales/${c.id_corral}`, 'DELETE'); avisar(d?.message || 'Borrado.', 'exito'); await this.cargarCorrales(); }
    catch (e: any) { avisar(e.message, 'error'); }
  }
  corralesPorFinca(): { finca: string; lista: Corral[] }[] {
    const m = new Map<string, Corral[]>();
    for (const c of this.corrales()) m.set(c.nombre_finca || 'Sin finca', [...(m.get(c.nombre_finca || 'Sin finca') || []), c]);
    return [...m.entries()].map(([finca, lista]) => ({ finca, lista }));
  }
  nombresLotes(c: Corral): string { return c.lotes.map(x => x.nombre).join(', '); }
  sexoTxt(l: Lote): string {
    const p = [l.machos ? l.machos + ' machos' : '', l.hembras ? l.hembras + ' hembras' : ''].filter(Boolean);
    return p.join(' y ');
  }

  async eliminarLote(l: Lote): Promise<void> {
    const ok = await confirmar(`¿Eliminar el lote «${l.nombre}»? Solo se puede si no tiene gastos, ventas ni bajas.`,
      { titulo: 'Eliminar lote', aceptar: 'Eliminar', peligro: true });
    if (!ok) return;
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}`, 'DELETE');
      avisar(data?.message || 'Lote eliminado.', 'exito');
      this.seleccionado.set(null);
      await this.cargar();
    } catch (e: any) { avisar(e.message, 'error'); }
  }

  // ---- Gastos, ventas y bajas --------------------------------------------
  private async registrar(ruta: string, cuerpo: unknown, limpiar: () => void): Promise<void> {
    const l = this.seleccionado();
    if (!l) return;
    this.guardando.set(true);
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}/${ruta}`, 'POST', cuerpo);
      avisar(data?.message || 'Registrado.', 'exito');
      limpiar();
      await this.cargar();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  registrarGasto(): Promise<void> {
    const ali = this.gTipo === 'alimento';
    return this.registrar('gastos', {
      fecha: this.gFecha, tipo: this.gTipo, descripcion: this.gDescripcion, cantidad: this.gCantidad,
      unidad: ali ? this.gUnidadAli : this.gUnidad, monto: this.gMonto, proveedor: this.gProveedor,
      peso_saco_lb: ali && this.gUnidadAli === 'saco' ? this.gPesoSaco : null, etapa_alimento: ali ? this.gEtapa || null : null
    }, () => { this.gDescripcion = ''; this.gCantidad = null; this.gUnidad = ''; this.gMonto = null; });
  }
  /** Libras de alimento que se están anotando. */
  alimentoLb(): number | null {
    const c = Number(this.gCantidad) || 0;
    if (!c) return null;
    return this.gUnidadAli === 'saco' ? c * (Number(this.gPesoSaco) || 0) : this.gUnidadAli === 'quintal' ? c * 100 : this.gUnidadAli === 'lb' ? c : c * LB;
  }
  gastoListo(): boolean {
    if (!this.gMonto) return false;
    if (this.gTipo !== 'alimento') return true;
    return !!this.gCantidad && (this.gUnidadAli !== 'saco' || Number(this.gPesoSaco) > 0);
  }
  /** «10 sacos de 100 lb», «5 quintales»… */
  cantidadAli(g: any): string {
    const c = this.num(g.cantidad);
    switch (g.unidad) {
      case 'saco': return `${c} saco(s) de ${this.num(g.peso_saco_lb)} lb`;
      case 'quintal': return `${c} quintal(es)`;
      case 'lb': return `${c} lb`;
      case 'kg': return `${c} kg`;
      default: return `${c} ${g.unidad || ''}`;
    }
  }
  caTxt(s: string | null): string {
    return s === 'verde' ? 'Buena' : s === 'amarillo' ? 'Un poco alta' : s === 'rojo' ? 'Alta' : '';
  }

  // ---- Venta (como la de reses: queda en «Mis Ventas» con su comprobante) ----
  ventaBruto(): number {
    if (this.vModalidad === 'lb_pie') return (Number(this.vLibras) || 0) * (Number(this.vPrecioLb) || 0);
    if (this.vModalidad === 'lb_canal') return (Number(this.vCanal) || 0) * (Number(this.vPrecioLb) || 0);
    return (Number(this.vCabezas) || 0) * (Number(this.vPrecioCabeza) || 0);
  }
  /** Rendimiento en canal (%) de la venta que se anota. */
  rendimiento(): number | null { return this.vCanal && this.vLibras ? (this.vCanal / this.vLibras) * 100 : null; }
  /** Merma por transporte: lo que pesaban al salir menos lo que pesaron donde el comprador. */
  merma(): { lb: number; pct: number } | null {
    if (!this.vSalida || !this.vLibras) return null;
    const lb = this.vSalida - this.vLibras;
    return { lb, pct: (lb / this.vSalida) * 100 };
  }
  rendimientoVenta(v: any): number | null { return v.peso_canal_kg && v.peso_kg ? (Number(v.peso_canal_kg) / Number(v.peso_kg)) * 100 : null; }
  mermaVenta(v: any): number | null { return v.peso_salida_kg && v.peso_kg ? ((Number(v.peso_salida_kg) - Number(v.peso_kg)) / Number(v.peso_salida_kg)) * 100 : null; }
  modalidadTxt(v: any): string {
    return ({ lb_pie: 'En pie', lb_canal: 'En canal', cabeza: 'Por cabeza', kg: 'Por kg' } as Record<string, string>)[v.modalidad] || '—';
  }
  ventaGastos(): number { return this.vGastos.reduce((s, g) => s + (Number(g.monto) || 0), 0); }
  ventaNeto(): number { return this.ventaBruto() - this.ventaGastos(); }
  /** Costo de los cerdos que se venden: (compra + gastos del lote) ÷ cerdos del lote × cerdos vendidos. */
  costoVenta(l: Lote): number | null {
    return this.vCabezas && !this.excede(this.vCabezas) ? Math.round(l.resumen.costo_por_cabeza * this.vCabezas * 100) / 100 : null;
  }
  unidadesPrecio(): UnidadPrecio[] {
    const canal = this.vModalidad === 'lb_canal';
    return [
      { clave: 'lb', etiqueta: canal ? 'por libra en canal' : 'por libra en pie', cantidad: canal ? this.vCanal : this.vLibras, usar: this.vModalidad !== 'cabeza' },
      { clave: 'cabeza', etiqueta: 'por cerdo', cantidad: this.vCabezas, usar: this.vModalidad === 'cabeza' }
    ];
  }
  usarPrecio(e: { clave: string; precio: number }): void {
    if (e.clave === 'cabeza') this.vPrecioCabeza = e.precio; else this.vPrecioLb = e.precio;
  }
  ventaLista(): boolean {
    if (this.vCanal && this.vLibras && this.vCanal >= this.vLibras) return false;
    return !!this.vCabezas && !this.excede(this.vCabezas) && this.ventaBruto() > 0 && !!this.vComprador.trim() && this.ventaGastos() <= this.ventaBruto()
      && (this.vFormaPago === 'contado' || !!this.vVence);
  }
  /** ¿Pide más cerdos de los que quedan en pie en el lote elegido? */
  excede(n: number | null): boolean { return Number(n) > (this.seleccionado()?.resumen.cabezas_actuales ?? 0); }
  /** Al salir del campo: deja la cantidad entre 1 y lo que queda en pie. */
  topar(n: number | null, campo: HTMLInputElement): number | null {
    if (n === null || (n as any) === '') return null;
    const max = this.seleccionado()?.resumen.cabezas_actuales ?? 0;
    const v = Math.min(Math.max(1, Math.floor(Number(n) || 0)), max) || null;
    campo.value = v === null ? '' : String(v);
    return v;
  }
  agregarGastoVenta(concepto = ''): void { this.vGastos = [...this.vGastos, { concepto, monto: null }]; }
  quitarGastoVenta(i: number): void { this.vGastos = this.vGastos.filter((_, j) => j !== i); }

  async registrarVenta(confirmarRetiro = false): Promise<void> {
    const l = this.seleccionado();
    if (!l) return;
    this.guardando.set(true);
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}/ventas`, 'POST', {
        confirmar_retiro: confirmarRetiro,
        fecha: this.vFecha, cabezas: this.vCabezas, modalidad: this.vModalidad,
        peso_lb: this.vLibras, peso_canal_lb: this.vCanal, peso_salida_lb: this.vSalida,
        precio_lb: this.vPrecioLb, precio_cabeza: this.vPrecioCabeza,
        comprador_nombre: this.vComprador, comprador_documento: this.vDocumento, comprador_telefono: this.vTelefono,
        gastos: this.vGastos.filter(g => Number(g.monto) > 0), forma_pago: this.vFormaPago,
        fecha_vencimiento: this.vFormaPago === 'credito' ? this.vVence : null, guia_movilizacion: this.vGuia, notas: this.vNotas
      });
      avisar(data?.message || 'Venta registrada.', 'exito');
      this.vCabezas = null; this.vLibras = null; this.vCanal = null; this.vSalida = null; this.vPrecioLb = null; this.vPrecioCabeza = null; this.vGastos = [];
      this.vNotas = ''; this.vGuia = ''; this.vFormaPago = 'contado'; this.vVence = '';
      await this.cargar();
      if (data?.id_venta) {
        // Igual que en reses: el comprobante queda adjunto a la venta
        await adjuntarComprobanteVenta(environment.apiUrl, data.id_venta);
        const ver = await confirmar(`Venta ${numeroVenta(data.id_venta)} registrada. ¿Quiere ver el comprobante?`, { titulo: 'Comprobante de venta', aceptar: '📄 Ver comprobante' });
        if (ver) await this.comprobante(data.id_venta);
      }
    } catch (e: any) {
      if (e.data?.codigo === 'retiro' && !confirmarRetiro) {
        this.guardando.set(false);
        const ok = await confirmar(e.message, { titulo: '⛔ Lote en días de retiro', aceptar: 'Sí, no fueron tratados: vender', peligro: true });
        if (ok) await this.registrarVenta(true);
        return;
      }
      avisar(e.message, 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  async comprobante(idVenta: number): Promise<void> {
    try { await verComprobanteAdjunto(environment.apiUrl, idVenta); } catch (e: any) { avisar(e.message || 'No se pudo abrir el comprobante.', 'error'); }
  }

  registrarPesaje(): Promise<void> {
    return this.registrar('pesajes', {
      fecha: this.pFecha, cerdos: this.pCerdos, peso_total_kg: Math.round(((Number(this.pLibras) || 0) / LB) * 100) / 100, notas: this.pNotas
    }, () => { this.pLibras = null; this.pNotas = ''; });
  }

  // ---- Sanidad ---------------------------------------------------------------
  /** Prepara el formulario con una aplicación del calendario. */
  anotarDelCalendario(c: CalItem): void {
    this.aProducto = c.nombre; this.aPlan = c.id_plan; this.aFecha = this.hoy;
    this.aCerdos = this.seleccionado()?.resumen.cabezas_actuales || null;
    setTimeout(() => document.getElementById('mc-form-aplicacion')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
  }
  limpiarPlan(): void { this.aPlan = null; }
  registrarAplicacion(): Promise<void> {
    return this.registrar('aplicaciones', {
      fecha: this.aFecha, producto: this.aProducto, id_plan: this.aPlan, dosis: this.aDosis, cerdos: this.aCerdos,
      dias_retiro: this.aRetiro, costo: this.aCosto, responsable: this.aResponsable, notas: this.aNotas, id_enfermedad: this.aEnf
    }, () => { this.aProducto = ''; this.aPlan = null; this.aDosis = ''; this.aRetiro = null; this.aCosto = null; this.aNotas = ''; this.aEnf = null; });
  }
  nombrePlan(id: number | null): string { return this.seleccionado()?.sanidad?.calendario?.find(c => c.id_plan === id)?.nombre || ''; }
  readonly estadosCal: Record<EstadoCal, string> = { hecha: '✅ Hecha', atrasada: '⚠️ Atrasada', hoy: '📌 Hoy', proxima: '🗓️ Próxima', no_aplicada: '— No anotada' };
  /** ¿La venta que se anota cae dentro del retiro del lote? */
  ventaEnRetiro(): boolean {
    const r = this.seleccionado()?.sanidad?.retiro_hasta;
    return !!r && r > (this.vFecha || this.hoy);
  }

  registrarBaja(): Promise<void> {
    return this.registrar('bajas', {
      fecha: this.bFecha, cabezas: this.bCabezas, motivo: this.bMotivo, notas: this.bNotas,
      id_enfermedad: this.bMotivo === 'muerte' ? this.bEnf : null
    }, () => { this.bCabezas = null; this.bNotas = ''; this.bEnf = null; });
  }

  // ---- Enfermedades y casos de enfermos ------------------------------------
  private async cargarEnfermedades(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/enfermedades?especie=cerdo`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data)) this.enfermedades.set(data.filter((e: any) => e.activo !== false));
    } catch { /* sin catálogo: se anota sin enfermedad */ }
  }
  /** ¿La enfermedad es de notificación obligatoria (MIDA)? */
  esNotificable(id: number | null | undefined): boolean { return !!id && !!this.enfermedades().find(e => e.id_enfermedad === Number(id))?.notificable; }
  sintomasDe(id: number | null): string { return this.enfermedades().find(e => e.id_enfermedad === Number(id))?.sintomas || ''; }
  limpiarCaso(): void { this.cEditId = null; this.cFecha = hoy(); this.cCerdos = null; this.cEnf = null; this.cEstado = 'sospecha'; this.cVeterinario = ''; this.cNotas = ''; }
  editarCaso(c: Caso): void {
    this.cEditId = c.id_caso; this.cFecha = c.fecha; this.cCerdos = c.cerdos; this.cEnf = c.id_enfermedad; this.cEstado = c.estado;
    this.cVeterinario = c.veterinario || ''; this.cNotas = c.notas || '';
    setTimeout(() => document.getElementById('mc-form-caso')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
  }
  /** «Confirmar»: abre el caso para elegir la enfermedad y el veterinario. */
  confirmarCaso(c: Caso): void { this.editarCaso(c); this.cEstado = 'confirmada'; }
  anotarCaso(): void { this.limpiarCaso(); this.ir('sanidad'); setTimeout(() => document.getElementById('mc-form-caso')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); }
  async guardarCaso(l: Lote): Promise<void> {
    this.guardando.set(true);
    try {
      const cuerpo = { fecha: this.cFecha, cerdos: this.cCerdos, id_enfermedad: this.cEnf, estado: this.cEstado, veterinario: this.cVeterinario, notas: this.cNotas };
      const data = await this.pedir(this.cEditId ? `/lotes/${l.id_lote}/casos/${this.cEditId}` : `/lotes/${l.id_lote}/casos`, this.cEditId ? 'PUT' : 'POST', cuerpo);
      avisar(data?.message || 'Caso guardado.', 'exito');
      this.limpiarCaso();
      await this.cargar();
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarCaso(l: Lote, c: Caso): Promise<void> {
    const ok = await confirmar(`¿Borrar el caso del ${c.fecha.split('-').reverse().join('/')} (${c.cerdos} cerdos)?`, { titulo: 'Borrar caso', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}/casos/${c.id_caso}`, 'DELETE');
      avisar(data?.message || 'Caso borrado.', 'exito');
      if (this.cEditId === c.id_caso) this.limpiarCaso();
      await this.cargar();
    } catch (e: any) { avisar(e.message, 'error'); }
  }
  /** Enfermedad de notificación obligatoria anotada en un caso de los últimos 14 días (su nombre). */
  notificables(l: Lote): string {
    const desde = new Date(Date.parse(this.hoy) - 14 * 86400000).toISOString().slice(0, 10);
    return (l.casos_detalle || []).find(c => c.notificable && c.fecha >= desde)?.enfermedad || '';
  }
  /** Casos en sospecha de los últimos 14 días. */
  sospechas(l: Lote): Caso[] {
    const desde = new Date(Date.parse(this.hoy) - 14 * 86400000).toISOString().slice(0, 10);
    return (l.casos_detalle || []).filter(c => c.estado === 'sospecha' && c.fecha >= desde);
  }

  async borrar(tipo: Registro, id: number, conGasto = false): Promise<void> {
    const l = this.seleccionado();
    if (!l) return;
    const nombres = { gastos: 'el gasto', pesajes: 'el pesaje', aplicaciones: 'la aplicación', ventas: 'la venta', bajas: 'la baja' };
    const extra = tipo === 'ventas' || tipo === 'bajas' ? ' Los cerdos vuelven al lote.' : tipo === 'aplicaciones' && conGasto ? ' También se borra su gasto.' : '';
    const ok = await confirmar(`¿Borrar ${nombres[tipo]}?${extra}`, { titulo: 'Borrar registro', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}/${tipo}/${id}`, 'DELETE');
      avisar(data?.message || 'Borrado.', 'exito');
      await this.cargar();
    } catch (e: any) { avisar(e.message, 'error'); }
  }

  // ---- Ayudas de vista ----------------------------------------------------
  tipoGasto(codigo: string) { const t = this.catalogoGastos.tipo('cerdo', codigo); return { nombre: t.nombre, icono: t.icono || '📦' }; }
  motivoTexto(v: string): string { return this.motivosBaja.find(m => m.v === v)?.t || v; }
  num(v: unknown): number { return Number(v) || 0; }
  /** Monto en balboas: B/. 1,234.56 (b0: sin centavos). */
  b(n: number | null | undefined): string {
    const v = Number(n || 0);
    return (v < 0 ? '-' : '') + 'B/. ' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  b0(n: number | null | undefined): string {
    const v = Number(n || 0);
    return (v < 0 ? '-' : '') + 'B/. ' + Math.round(Math.abs(v)).toLocaleString('en-US');
  }
  /** Precio por kg de la venta que se está anotando (si se vende por cabeza y hay peso). */
  precioLbPrevio(): number | null { return this.vLibras && this.ventaBruto() ? this.ventaBruto() / this.vLibras : null; }
  /** Gastos del lote agrupados por tipo, para la barra de composición del costo. */
  composicion(l: Lote): { nombre: string; icono: string; monto: number; pct: number }[] {
    const total = l.resumen.costo_total;
    if (!total) return [];
    const mapa = new Map<string, number>();
    mapa.set('__compra', l.costo_compra);
    for (const g of l.gastos_detalle || []) mapa.set(g.tipo, (mapa.get(g.tipo) || 0) + Number(g.monto));
    return [...mapa.entries()].filter(([, m]) => m > 0).map(([k, m]) => {
      const t = k === '__compra' ? { nombre: 'Compra', icono: '🐖' } : this.tipoGasto(k);
      return { nombre: t.nombre, icono: t.icono, monto: m, pct: (m / total) * 100 };
    }).sort((a, b) => b.monto - a.monto);
  }
}
