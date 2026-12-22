import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { MontoDirective } from '../../core/directives/monto.directive';
import { SessionService } from '../../core/services/session.service';
import { PrecioRecomendadoComponent, UnidadPrecio } from '../../core/ventas/precio-recomendado.component';
import { adjuntarComprobanteVenta, verComprobanteAdjunto, numeroVenta } from '../../core/pdf/comprobante-venta-pdf';

type TipoLote = 'engorde' | 'postura';
type Etapa = 'inicio' | 'crecimiento' | 'final';
type Pestana = 'resumen' | 'numeros' | 'pesajes' | 'sanidad' | 'gastos' | 'bajas' | 'matanza' | 'ventas';
interface Producto { codigo: string; nombre: string }
type Semaforo = 'verde' | 'amarillo' | 'rojo' | null;
interface Indicadores {
  conversion: { valor: number | null; semaforo: Semaforo }; mortalidad: { valor: number; semaforo: Semaforo };
  costo_lb: { pie: number | null; pelado: number | null; semaforo: Semaforo }; iep: { valor: number | null; semaforo: Semaforo };
}
interface Escenario {
  dias: number; fecha: string; edad: number; peso_ave_lb: number; lb: number; alimento_lb: number; costo_alimento: number | null;
  venta: number | null; costo_final: number | null; ingresos_final: number | null; utilidad: number | null;
}
interface Numeros {
  peso: { total_lb: number; promedio_lb: number | null; hoy_lb: number | null; estimado: boolean; base: 'pesaje' | 'tabla'; crecimiento_pct: number };
  edad_final: number; evaluado: boolean; desde_dia: number; indicadores: Indicadores;
  proyeccion: { precio_lb: number | null; precio_origen: 'lote' | 'ultima_venta' | null; ultima_venta: string | null; precio_alimento_lb: number | null;
    aves: number; escenarios: Escenario[]; mejor_dias: number | null; falta: string[] } | null;
}
interface Comparado {
  id_lote: number; nombre: string; estado: 'activo' | 'cerrado'; propietario: string; nombre_finca: string | null; galpon: string | null;
  raza: string | null; proveedor: string | null; fecha_ingreso: string; aves: number; edad_final: number; peso_promedio_lb: number | null;
  estimado: boolean; evaluado: boolean; indicadores: Indicadores | null; utilidad: number; utilidad_proyectada: number | null;
}
interface Existencia { producto: string; nombre: string; pollos: number; lb: number }
interface Matanza { id_matanza: number; fecha: string; aves: number; peso_vivo_lb: number | null; peso_pelado_lb: number; notas: string | null }
interface Despresado { id_despresado: number; fecha: string; pollos: number; lb_enteros: number; notas: string | null; piezas: { producto: string; lb: number }[] }
interface Salida { id_mov: number; fecha: string; producto: string; pollos: number; lb: number; motivo: string; notas: string | null }
interface LineaVenta { producto: string; nombre?: string; pollos: number | null; lb: number | null; modalidad: 'lb' | 'pollo' | 'ave'; precio: number | null; total?: number; aves?: number }
interface VentaAve {
  id_venta_ave: number; venta_id: number; fecha: string; clase: 'pie' | 'pelado'; aves: number; pollos: number; peso_lb: number | null;
  modalidad: string; detalle: LineaVenta[]; monto: number; gasto: number; neto: number; comprador: string | null; forma_pago: string | null; saldo: number | null;
}
const MOTIVOS: { v: string; t: string }[] = [
  { v: 'consumo', t: '🍽️ Consumo de la casa' }, { v: 'regalo', t: '🎁 Regalo' }, { v: 'danado', t: '🗑️ Dañado o vencido' }, { v: 'otro', t: '📦 Otro' }
];
interface Pesaje { id_pesaje: number; fecha: string; aves: number; peso_total_lb: number; notas: string | null; edad: number; promedio_lb: number; esperado_lb: number | null; dif_pct: number | null }
interface Aplicacion {
  id_aplicacion: number; id_plan: number | null; fecha: string; producto: string; dosis: string | null; via: string | null; aves: number | null;
  dias_retiro: number; responsable: string | null; costo: number | null; id_gasto: number | null; notas: string | null; retiro_hasta: string;
  id_enfermedad: number | null; enfermedad: string | null;
}
interface Vacuna { id_plan: number; nombre: string; dia: number; via: string; descripcion: string | null; fecha: string; estado: 'hecha' | 'antes' | 'no_aplicada' | 'atrasada' | 'hoy' | 'proxima' }
const VIAS: { v: string; t: string }[] = [
  { v: 'agua', t: '💧 En el agua' }, { v: 'ojo', t: '👁️ En el ojo' }, { v: 'inyeccion', t: '💉 Inyección' },
  { v: 'alimento', t: '🌽 En el alimento' }, { v: 'aspersion', t: '🌫️ Aspersión' }, { v: 'otra', t: '📦 Otra' }
];
const ESTADOS_VACUNA: Record<string, string> = { hecha: '✅ Hecha', antes: '➖ Antes de llegar', no_aplicada: '— No aplicada', atrasada: '⚠️ Atrasada', hoy: '📌 Hoy', proxima: '🗓️ Próxima' };
interface Gasto {
  id_gasto: number; fecha: string; tipo: string; descripcion: string | null; cantidad: number | null; unidad: string | null; monto: number;
  proveedor: string | null; alimento_kg: number | null; peso_saco_lb: number | null; etapa_alimento: Etapa | null;
}
interface Baja { id_baja: number; fecha: string; aves: number; causa: string | null; notas: string | null; id_enfermedad: number | null; enfermedad: string | null }
interface Enfermedad { id_enfermedad: number; nombre: string; sintomas: string | null; notificable: boolean }
interface Caso { id_caso: number; fecha: string; aves: number; id_enfermedad: number | null; enfermedad: string | null; notificable: boolean | null; estado: 'sospecha' | 'confirmada'; veterinario: string | null; notas: string | null }
interface Semana { semana: number; bajas: number; vivas_al_inicio: number; pct: number; alta: boolean }
interface TipoGasto { codigo: string; nombre: string; icono: string | null; unidad: string | null }
/** Causas de una baja, con el consejo que se da si la causa se repite. */
const CAUSAS: { v: string; t: string; consejo: string }[] = [
  { v: 'enfermedad', t: '🦠 Enfermedad', consejo: 'Aparte las aves decaídas, revise el plan de vacunas y consulte al veterinario si siguen muriendo.' },
  { v: 'calor', t: '🔥 Calor', consejo: 'Abra cortinas, revise la ventilación y que nunca falte agua fresca. Evite moverlas en las horas de calor.' },
  { v: 'ahogo', t: '😮‍💨 Ahogo o amontonamiento', consejo: 'Se amontonan por frío, miedo o poco espacio: revise la calefacción de noche, la luz y cuántas aves hay por m².' },
  { v: 'depredador', t: '🦊 Depredador', consejo: 'Revise mallas, huecos y puertas de la galera, sobre todo de noche (zarigüeyas, gatos, culebras).' },
  { v: 'descarte', t: '🩼 Descarte (débil o coja)', consejo: 'Muchas aves débiles o cojas pueden ser señal de mala calidad del pollito o del alimento: hable con el proveedor.' },
  { v: 'desconocida', t: '❓ Desconocida', consejo: '' }
];
const ETAPAS: { v: Etapa; t: string; dias: string }[] = [
  { v: 'inicio', t: '🐣 Inicio', dias: '0 a 10 días' }, { v: 'crecimiento', t: '🐥 Crecimiento', dias: '11 a 24 días' }, { v: 'final', t: '🐔 Final', dias: '25 días a la venta' }
];
const LB_POR_KG = 2.20462;
interface Lote {
  id_lote: number; tipo: TipoLote; nombre: string; id_finca: number | null; nombre_finca: string | null; propietario: string;
  id_galpon: number | null; fecha_ingreso: string; aves: number; edad_ingreso_dias: number; peso_ingreso_g: number | null;
  costo_compra: number; raza: string | null; proveedor: string | null; estado: 'activo' | 'cerrado'; notas: string | null;
  resumen: {
    aves_actuales: number; bajas: number; mortalidad_pct: number; mortalidad_alta: boolean; costo_total: number; gastos: number;
    costo_por_ave: number; costo_por_pollito: number; alimento_kg: number; ultimo_alimento: string | null; dias_sin_alimento: number;
    matadas: number; vendidas_pie: number; congelador: { pollos: number; lb: number }; rendimiento_pct: number | null;
    lb_pelado_por_pollo: number | null; ingresos: number; ventas: number; utilidad: number;
  };
  matanzas_detalle?: Matanza[];
  despresados_detalle?: Despresado[];
  salidas_detalle?: Salida[];
  ventas_detalle?: VentaAve[];
  congelador?: Existencia[];
  numeros?: Numeros | null;
  venta_minima?: { dias: number; peso_lb: number | null } | null;
  precio_proy_lb?: number | null;
  edad: { dias: number; semanas: number; dias_en_finca: number; etapa: Etapa; venta_desde: string | null; listo: boolean; pasado: boolean };
  gastos_detalle?: Gasto[];
  bajas_detalle?: Baja[];
  mortalidad?: { semanas: Semana[]; semana_actual: number; causas: { causa: string; aves: number }[]; causas_7_dias: { causa: string; aves: number }[] };
  alimento_por_etapa?: Record<string, number>;
  retiro?: { hasta: string; producto: string } | null;
  pesajes_detalle?: Pesaje[];
  aplicaciones_detalle?: Aplicacion[];
  casos_detalle?: Caso[];
  crecimiento?: { ultimo: Pesaje | null; atrasado: boolean; dias_sin_pesar: number | null; esperado_hoy: number | null; tabla: { semana: number; peso_lb: number }[] };
  sanidad?: { calendario: Vacuna[]; atrasadas: number; hoy: number; proxima: { nombre: string; fecha: string } | null };
  galpon: { nombre: string; area_m2: number; aves_por_m2: number | null; capacidad: number | null; apretado: boolean } | null;
}
interface Galpon {
  id_galpon: number; id_finca: number; nombre_finca: string; nombre: string; area_m2: number; notas: string | null; activo: boolean;
  estado: 'ocupado' | 'limpieza' | 'libre'; limpieza_hasta: string | null; lotes: { id_lote: number; nombre: string }[];
  aves: number; aves_por_m2: number | null; capacidad: number;
}
interface GalponEdit { id_galpon?: number; id_finca: number | null; nombre: string; area_m2: number | null; notas: string; activo: boolean }
interface Referencia { clave: string; nombre: string; valor: number; inicial: number; grupo: string }
type TipoRaza = 'engorde' | 'postura' | 'ambos';
interface Raza { id_raza: number; nombre: string; tipo: TipoRaza; descripcion: string | null; activo: boolean; lotes?: number }
const OTRA = '__otra__';
interface FincaOpcion { id_finca: number; nombre_finca: string }
/** Una tarea de «Qué le toca»: el aviso y, si aplica, el botón que lo resuelve. */
interface Tarea { icono: string; texto: string; tipo: 'rojo' | 'alerta' | 'ok' | 'info'; boton?: string; accion?: 'editar' | 'galpones' | 'alimento' | 'baja' | 'bajas' | 'pesar' | 'vacuna' | 'caso' | 'matanza' | 'ventas' | 'numeros'; vacuna?: Vacuna }

const hoy = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);

/**
 * Mis Aves: lotes de pollos de engorde (y, más adelante, de gallinas ponedoras) por galpón.
 * Fase 1: galpones y compra de pollitos. Usa los estilos de Mis Cerdos (clases mc-).
 */
@Component({
  selector: 'app-mis-aves',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective, PrecioRecomendadoComponent],
  templateUrl: './mis-aves.component.html',
  styleUrls: ['../mis-cerdos/mis-cerdos.component.scss', './mis-aves.component.scss']
})
export class MisAvesComponent implements OnInit {
  private readonly sesion = inject(SessionService);
  readonly esSuperadmin = computed(() => this.sesion.isSuperadmin());
  readonly hoy = hoy();

  lotes = signal<Lote[]>([]);
  fincas = signal<FincaOpcion[]>([]);
  galpones = signal<Galpon[]>([]);
  referencias = signal<Referencia[]>([]);
  razas = signal<Raza[]>([]);
  readonly OTRA = OTRA;
  cargando = signal(false);
  guardando = signal(false);
  filtro = signal<'activo' | 'cerrado' | 'todos'>('activo');
  seleccionado = signal<Lote | null>(null);
  pestana = signal<Pestana>('resumen');
  readonly secciones: { v: Pestana; t: string; icono: string }[] = [
    { v: 'resumen', t: 'Resumen', icono: '📋' }, { v: 'numeros', t: 'Números', icono: '📊' }, { v: 'pesajes', t: 'Pesajes', icono: '⚖️' }, { v: 'sanidad', t: 'Sanidad', icono: '💉' },
    { v: 'gastos', t: 'Gastos', icono: '🧾' }, { v: 'bajas', t: 'Bajas', icono: '✝️' },
    { v: 'matanza', t: 'Matanza', icono: '🔪' }, { v: 'ventas', t: 'Ventas', icono: '💰' }
  ];
  productos = signal<Producto[]>([]);
  readonly motivos = MOTIVOS;
  readonly numeroVenta = numeroVenta;
  // Matanza
  mFecha = hoy(); mAves: number | null = null; mVivo: number | null = null; mPelado: number | null = null; mNotas = '';
  // Despresar
  dFecha = hoy(); dPollos: number | null = null; dPiezas: Record<string, number | null> = {}; dNotas = '';
  // Salida sin venta
  sFecha = hoy(); sProducto = 'entero'; sPollos: number | null = null; sLb: number | null = null; sMotivo = 'consumo'; sNotas = '';
  // Venta
  vClase: 'pie' | 'pelado' = 'pie';
  vFecha = hoy(); vAves: number | null = null; vModalidad: 'lb' | 'ave' = 'lb'; vLibras: number | null = null; vPrecioLb: number | null = null; vPrecioAve: number | null = null;
  vLineas: LineaVenta[] = [];
  vComprador = ''; vDocumento = ''; vTelefono = ''; vNotas = ''; vFormaPago: 'contado' | 'credito' = 'contado'; vVence = '';
  vGastos: { concepto: string; monto: number | null }[] = [];
  /** Margen deseado de esta venta (arranca con el de «Mi perfil»). */
  vMargen: number | null = null;
  readonly conceptosVenta = ['Transporte', 'Entrega', 'Comisión', 'Bolsas y hielo', 'Impuesto / tasa'];
  tiposGasto = signal<TipoGasto[]>([]);
  readonly causas = CAUSAS;
  readonly vias = VIAS;
  enfermedades = signal<Enfermedad[]>([]);
  bEnf: number | null = null;
  aEnf: number | null = null;
  // Caso de enfermos (nuevo o en edición)
  cEditId: number | null = null; cFecha = hoy(); cAves: number | null = null; cEnf: number | null = null;
  cEstado: 'sospecha' | 'confirmada' = 'sospecha'; cVeterinario = ''; cNotas = '';
  readonly estadosVacuna = ESTADOS_VACUNA;
  // Pesaje
  pFecha = hoy(); pAves: number | null = null; pLibras: number | null = null; pNotas = '';
  // Aplicación (vacuna o medicina)
  aIdPlan: number | null = null; aFecha = hoy(); aProducto = ''; aDosis = ''; aVia = 'agua'; aAves: number | null = null;
  aRetiro: number | null = 0; aResponsable = ''; aCosto: number | null = null; aNotas = '';
  readonly etapas = ETAPAS;
  readonly unidadesAli = [{ v: 'saco', t: 'Sacos' }, { v: 'quintal', t: 'Quintales (100 lb)' }, { v: 'lb', t: 'Libras' }, { v: 'kg', t: 'Kilos' }];

  // Gasto (nuevo o en edición)
  gEditId: number | null = null;
  gFecha = hoy(); gTipo = 'alimento'; gDescripcion = ''; gCantidad: number | null = null; gUnidadAli = 'saco'; gPesoSaco: number | null = 100;
  gEtapa: Etapa | '' = ''; gUnidad = ''; gMonto: number | null = null; gProveedor = '';
  // Baja
  bFecha = hoy(); bAves: number | null = null; bCausa = ''; bNotas = '';

  formLote = signal(false);
  formGalpones = signal(false);
  formComparar = signal(false);
  comparados = signal<Comparado[]>([]);
  cmpCargando = signal(false);
  cmpFiltro: Record<string, string> = { nombre: '', galpon: '', raza: '', proveedor: '', estado: '' };
  cmpVersion = signal(0);
  // Precio por libra para la proyección
  editandoPrecio = false; nPrecio: number | null = null;
  /** Raza elegida en la lista (o «Otra», que se escribe en lRaza). */
  lRazaSel = '';
  editandoLote = signal<Lote | null>(null);
  gEdit: GalponEdit | null = null;

  // Formulario de compra de pollitos
  lNombre = ''; lFecha = hoy(); lFinca: number | null = null; lGalpon: number | null = null;
  lAves: number | null = null; lEdad: number | null = 1; lPesoG: number | null = null; lRaza = ''; lProveedor = ''; lNotas = '';
  lModoCosto: 'total' | 'ave' = 'total'; lCosto: number | null = null; lPrecio: number | null = null;

  /** En el teléfono el lote (o un formulario) ocupa la pantalla y la lista se esconde. */
  readonly enDetalle = computed(() => !!this.seleccionado() || this.formLote() || this.formGalpones() || this.formComparar());
  readonly lista = computed(() => {
    const f = this.filtro();
    return this.lotes().filter(l => f === 'todos' || l.estado === f);
  });
  readonly kpi = computed(() => {
    const l = this.lotes();
    const g = this.galpones().filter(x => x.activo);
    return {
      activos: l.filter(x => x.estado === 'activo').length,
      vivas: l.reduce((a, x) => a + x.resumen.aves_actuales, 0),
      invertido: l.reduce((a, x) => a + x.resumen.costo_total, 0),
      libres: g.filter(x => x.estado === 'libre').length,
      galpones: g.length
    };
  });

  ngOnInit(): void {
    this.cargar();
    this.cargarFincas();
    this.cargarReferencias();
    this.cargarRazas();
    this.cargarTipos();
    this.cargarEnfermedades();
    this.cargarGalpones();
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private async pedir(ruta: string, metodo = 'GET', cuerpo?: unknown): Promise<any> {
    const res = await fetch(`${environment.apiUrl}/aves${ruta}`, {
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
      const sel = this.seleccionado();
      const detalle = sel ? this.abrir(sel.id_lote) : null;
      const data = await this.pedir('/lotes');
      this.lotes.set(Array.isArray(data) ? data : []);
      if (detalle) await detalle;
      // En pantalla ancha, abre el primer lote para que el panel no quede vacío
      else if (this.lista().length && window.innerWidth > 1100 && !this.formLote() && !this.formGalpones()) await this.abrir(this.lista()[0].id_lote);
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

  async abrir(id: number): Promise<void> {
    try {
      const l: Lote = await this.pedir(`/lotes/${id}`);
      this.seleccionado.set(l);
      // La etapa del alimento se sugiere según la edad del lote
      if (!this.gEditId && !this.gEtapa) this.gEtapa = l.edad.etapa;
    }
    catch (e: any) { avisar(e.message, 'error'); this.seleccionado.set(null); }
  }

  /** Toca un lote de la lista. */
  elegir(id: number): void {
    if (this.seleccionado()?.id_lote !== id) { this.pestana.set('resumen'); this.limpiarGasto(); this.limpiarBaja(); this.limpiarPesaje(); this.limpiarAplicacion(); this.limpiarCaso(); }
    this.cerrarPaneles();
    this.abrir(id);
  }
  /** «← Mis lotes» (teléfono): vuelve a la lista. */
  volverLista(): void {
    this.cerrarPaneles();
    this.seleccionado.set(null);
    setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 0);
  }
  private subirEnTelefono(): void {
    if (window.innerWidth <= 1100) setTimeout(() => document.querySelector('.mc-detalle')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  // ---- Referencias (las cambia el superadmin) ------------------------------
  private async cargarReferencias(): Promise<void> {
    try { const r = await this.pedir('/referencias'); this.referencias.set(Array.isArray(r) ? r : []); } catch { /* sin rangos */ }
  }
  ref(clave: string): number { return this.referencias().find(r => r.clave === clave)?.valor ?? 0; }

  // ---- Razas o líneas (catálogo; lo administra el superadmin) --------------
  private cerrarPaneles(): void { this.formLote.set(false); this.formGalpones.set(false); this.formComparar.set(false); }
  async cargarRazas(): Promise<void> {
    try { const r = await this.pedir('/razas'); this.razas.set(Array.isArray(r) ? r : []); } catch { /* lista vacía: queda «Otra» */ }
  }
  /** Razas que se ofrecen en un lote de engorde (activas, de engorde o doble propósito). */
  razasLote(): Raza[] { return this.razas().filter(r => r.activo && r.tipo !== 'postura'); }
  razaElegida(): string { return this.lRazaSel === OTRA ? this.lRaza.trim() : this.lRazaSel; }

  // ---- Lote (compra de pollitos) -------------------------------------------
  nuevoLote(): void {
    this.editandoLote.set(null);
    this.lNombre = ''; this.lFecha = hoy(); this.lFinca = this.fincas().length === 1 ? this.fincas()[0].id_finca : null; this.lGalpon = null;
    this.lAves = null; this.lEdad = 1; this.lPesoG = null; this.lRaza = ''; this.lProveedor = ''; this.lNotas = '';
    this.lModoCosto = 'total'; this.lCosto = null; this.lPrecio = null; this.lRazaSel = '';
    this.cerrarPaneles(); this.formLote.set(true);
    this.subirEnTelefono();
  }
  editarLote(l: Lote): void {
    this.editandoLote.set(l);
    this.lNombre = l.nombre; this.lFecha = l.fecha_ingreso; this.lFinca = l.id_finca; this.lGalpon = l.id_galpon;
    this.lAves = l.aves; this.lEdad = l.edad_ingreso_dias; this.lPesoG = l.peso_ingreso_g; this.lRaza = l.raza || '';
    this.lProveedor = l.proveedor || ''; this.lNotas = l.notas || ''; this.lModoCosto = 'total'; this.lCosto = l.costo_compra; this.lPrecio = null;
    this.lRazaSel = !l.raza ? '' : (this.razasLote().find(r => r.nombre.toLowerCase() === l.raza!.toLowerCase())?.nombre ?? OTRA);
    this.cerrarPaneles(); this.formLote.set(true);
    this.subirEnTelefono();
  }
  /** Costo total de la compra según el modo elegido. */
  costoCompra(): number | null {
    if (this.lModoCosto === 'total') return this.lCosto === null || (this.lCosto as any) === '' ? null : Number(this.lCosto);
    const p = Number(this.lPrecio) || 0;
    if (!p) return null;
    return Math.round(p * (Number(this.lAves) || 0) * 100) / 100;
  }
  /** Las galeras están dentro de una finca: solo se ofrecen las de la finca elegida. */
  galponesDeFinca(): Galpon[] { return this.lFinca ? this.galpones().filter(g => g.id_finca === this.lFinca && (g.activo || g.id_galpon === this.lGalpon)) : []; }
  cambiarFinca(id: number | null): void {
    this.lFinca = id;
    if (this.lGalpon && !this.galponesDeFinca().some(g => g.id_galpon === this.lGalpon)) this.lGalpon = null;
  }
  estadoGalpon(g: Galpon): string {
    if (g.estado === 'ocupado') return 'ocupado: ' + g.lotes.map(x => x.nombre).join(', ');
    if (g.estado === 'limpieza') return 'en limpieza hasta ' + g.limpieza_hasta!.split('-').reverse().join('/');
    return `libre, caben ${g.capacidad}`;
  }
  /** Capacidad del galpón elegido en el formulario. */
  capacidadElegida(): number | null { return this.galpones().find(g => g.id_galpon === this.lGalpon)?.capacidad ?? null; }

  async guardarLote(confirmarGalpon = false): Promise<void> {
    const e = this.editandoLote();
    this.guardando.set(true);
    try {
      const data = await this.pedir(e ? `/lotes/${e.id_lote}` : '/lotes', e ? 'PUT' : 'POST', {
        tipo: 'engorde', nombre: this.lNombre, fecha_ingreso: this.lFecha, id_finca: this.lFinca, id_galpon: this.lGalpon,
        aves: this.lAves, edad_ingreso_dias: this.lEdad, peso_ingreso_g: this.lPesoG, costo_compra: this.costoCompra() ?? 0,
        raza: this.razaElegida(), proveedor: this.lProveedor, notas: this.lNotas, confirmar_galpon: confirmarGalpon
      });
      avisar(data?.message || 'Guardado.', 'exito');
      this.formLote.set(false);
      if (data?.lote) this.seleccionado.set(data.lote);
      await Promise.all([this.cargar(), this.cargarGalpones()]);
    } catch (err: any) {
      if (err.data?.codigo === 'galpon' && !confirmarGalpon) {
        this.guardando.set(false);
        const ok = await confirmar(err.message, { titulo: '🏠 Galera', aceptar: 'Asignar igual' });
        if (ok) await this.guardarLote(true);
        return;
      }
      avisar(err.message, 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  async eliminarLote(l: Lote): Promise<void> {
    const ok = await confirmar(`¿Eliminar el lote «${l.nombre}»? Solo se puede si no tiene gastos.`, { titulo: 'Eliminar lote', aceptar: 'Eliminar', peligro: true });
    if (!ok) return;
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}`, 'DELETE');
      avisar(data?.message || 'Lote eliminado.', 'exito');
      this.seleccionado.set(null);
      await Promise.all([this.cargar(), this.cargarGalpones()]);
    } catch (e: any) { avisar(e.message, 'error'); }
  }

  // ---- Galpones -----------------------------------------------------------
  async cargarGalpones(): Promise<void> {
    try { const r = await this.pedir('/galpones'); this.galpones.set(Array.isArray(r) ? r : []); } catch { /* sin galpones */ }
  }
  abrirGalpones(): void {
    this.cerrarPaneles(); this.gEdit = null;
    this.cargarGalpones();
    this.formGalpones.set(true);
    this.subirEnTelefono();
  }
  nuevoGalpon(): void { this.gEdit = { id_finca: this.fincas().length === 1 ? this.fincas()[0].id_finca : (this.lFinca ?? null), nombre: '', area_m2: null, notas: '', activo: true }; }
  editarGalpon(g: Galpon): void { this.gEdit = { id_galpon: g.id_galpon, id_finca: g.id_finca, nombre: g.nombre, area_m2: g.area_m2, notas: g.notas || '', activo: g.activo }; }
  async guardarGalpon(): Promise<void> {
    const g = this.gEdit;
    if (!g) return;
    this.guardando.set(true);
    try {
      const data = await this.pedir(g.id_galpon ? `/galpones/${g.id_galpon}` : '/galpones', g.id_galpon ? 'PUT' : 'POST', g);
      avisar(data?.message || 'Guardado.', 'exito');
      this.gEdit = null;
      await this.cargarGalpones();
      if (this.seleccionado()) await this.abrir(this.seleccionado()!.id_lote);
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarGalpon(g: Galpon): Promise<void> {
    const ok = await confirmar(`¿Borrar la galera «${g.nombre}»? Solo se puede si nunca tuvo lotes.`, { titulo: 'Borrar galera', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const d = await this.pedir(`/galpones/${g.id_galpon}`, 'DELETE'); avisar(d?.message || 'Borrado.', 'exito'); await this.cargarGalpones(); }
    catch (e: any) { avisar(e.message, 'error'); }
  }
  galponesPorFinca(): { finca: string; lista: Galpon[] }[] {
    const m = new Map<string, Galpon[]>();
    for (const g of this.galpones()) m.set(g.nombre_finca || 'Sin finca', [...(m.get(g.nombre_finca || 'Sin finca') || []), g]);
    return [...m.entries()].map(([finca, lista]) => ({ finca, lista }));
  }
  nombresLotes(g: Galpon): string { return g.lotes.map(x => x.nombre).join(', '); }

  // ---- Pestañas del lote ----------------------------------------------------
  ir(p: Pestana): void {
    this.pestana.set(p);
    setTimeout(() => {
      const nav = document.querySelector('.mc-secciones');
      if (nav && nav.getBoundingClientRect().top < 0) nav.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  }
  cuenta(l: Lote, p: Pestana): number {
    switch (p) {
      case 'gastos': return l.gastos_detalle?.length || 0;
      case 'bajas': return l.bajas_detalle?.length || 0;
      case 'pesajes': return l.pesajes_detalle?.length || 0;
      case 'sanidad': return (l.aplicaciones_detalle?.length || 0) + (l.casos_detalle?.length || 0);
      case 'matanza': return l.matanzas_detalle?.length || 0;
      case 'ventas': return l.ventas_detalle?.length || 0;
      default: return 0;
    }
  }
  /** Tras guardar un gasto o una baja: el lote ya viene recalculado; la lista se refresca aparte. */
  private async alGuardar(data: any): Promise<void> {
    if (data?.lote) this.seleccionado.set(data.lote);
    const sel = this.seleccionado();
    this.lotes.update(ls => ls.map(x => (sel && x.id_lote === sel.id_lote ? { ...x, ...sel } : x)));
    this.cargarGalpones();
  }

  // ---- Gastos ---------------------------------------------------------------
  private async cargarTipos(): Promise<void> {
    try {
      const r = await this.pedir('/tipos');
      this.tiposGasto.set(Array.isArray(r?.gastos) ? r.gastos : []);
      this.productos.set(Array.isArray(r?.productos_pelados) ? r.productos_pelados : []);
    } catch { /* sin tipos */ }
  }
  tipoGasto(codigo: string): { icono: string; nombre: string } {
    const t = this.tiposGasto().find(x => x.codigo === codigo);
    return { icono: t?.icono || '📦', nombre: t?.nombre || codigo };
  }
  etapaTxt(e: string | null): string { return ETAPAS.find(x => x.v === e)?.t || 'Sin etapa'; }
  causaTxt(c: string | null): string { return CAUSAS.find(x => x.v === c)?.t || 'Sin indicar'; }
  limpiarGasto(): void {
    const l = this.seleccionado();
    this.gEditId = null; this.gFecha = hoy(); this.gTipo = 'alimento'; this.gDescripcion = ''; this.gCantidad = null;
    this.gUnidadAli = 'saco'; this.gPesoSaco = 100; this.gEtapa = l ? l.edad.etapa : ''; this.gUnidad = ''; this.gMonto = null; this.gProveedor = '';
  }
  /** Botón «Anotar alimento»: abre Gastos con alimento y la etapa según la edad. */
  anotarAlimento(l: Lote): void { this.limpiarGasto(); this.gEtapa = l.edad.etapa; this.ir('gastos'); }
  editarGasto(g: Gasto): void {
    this.gEditId = g.id_gasto; this.gFecha = g.fecha; this.gTipo = g.tipo; this.gDescripcion = g.descripcion || '';
    this.gCantidad = g.cantidad; this.gMonto = g.monto; this.gProveedor = g.proveedor || '';
    if (g.tipo === 'alimento') { this.gUnidadAli = g.unidad || 'saco'; this.gPesoSaco = g.peso_saco_lb || 100; this.gEtapa = g.etapa_alimento || ''; this.gUnidad = ''; }
    else { this.gUnidad = g.unidad || ''; }
    setTimeout(() => document.querySelector('.ma-form-gasto')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
  }
  /** Libras de alimento que da el formulario. */
  alimentoLb(): number {
    const c = Number(this.gCantidad) || 0;
    if (!c) return 0;
    return this.gUnidadAli === 'saco' ? c * (Number(this.gPesoSaco) || 0) : this.gUnidadAli === 'quintal' ? c * 100 : this.gUnidadAli === 'lb' ? c : c * LB_POR_KG;
  }
  gastoListo(): boolean {
    if (!this.gTipo || !(Number(this.gMonto) > 0)) return false;
    if (this.gTipo === 'alimento') return this.alimentoLb() > 0 && !!this.gEtapa;
    return true;
  }
  async guardarGasto(l: Lote): Promise<void> {
    this.guardando.set(true);
    try {
      const ali = this.gTipo === 'alimento';
      const cuerpo = {
        fecha: this.gFecha, tipo: this.gTipo, descripcion: this.gDescripcion, cantidad: this.gCantidad,
        unidad: ali ? this.gUnidadAli : this.gUnidad, peso_saco_lb: ali && this.gUnidadAli === 'saco' ? this.gPesoSaco : null,
        etapa_alimento: ali ? this.gEtapa : null, monto: this.gMonto, proveedor: this.gProveedor
      };
      const data = await this.pedir(this.gEditId ? `/lotes/${l.id_lote}/gastos/${this.gEditId}` : `/lotes/${l.id_lote}/gastos`, this.gEditId ? 'PUT' : 'POST', cuerpo);
      avisar(data?.message || 'Gasto guardado.', 'exito');
      await this.alGuardar(data);
      this.limpiarGasto();
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarGasto(l: Lote, g: Gasto): Promise<void> {
    const ok = await confirmar(`¿Borrar el gasto de ${this.b(g.monto)} (${this.tipoGasto(g.tipo).nombre})?`, { titulo: 'Borrar gasto', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const data = await this.pedir(`/lotes/${l.id_lote}/gastos/${g.id_gasto}`, 'DELETE'); avisar(data?.message || 'Gasto borrado.', 'exito'); await this.alGuardar(data); if (this.gEditId === g.id_gasto) this.limpiarGasto(); }
    catch (e: any) { avisar(e.message, 'error'); }
  }
  /** Kilos de alimento por etapa, para la tarjeta del resumen. */
  alimentoEtapas(l: Lote): { t: string; kg: number }[] {
    const p = l.alimento_por_etapa || {};
    return ETAPAS.filter(e => p[e.v]).map(e => ({ t: e.t, kg: p[e.v] }));
  }

  // ---- Pesajes --------------------------------------------------------------
  limpiarPesaje(): void { this.pFecha = hoy(); this.pAves = null; this.pLibras = null; this.pNotas = ''; }
  anotarPesaje(): void { this.limpiarPesaje(); this.ir('pesajes'); }
  /** Promedio del formulario y su comparación con el esperado a esa edad. */
  previaPesaje(l: Lote): { prom: number; esperado: number | null; dif: number | null } | null {
    const a = Number(this.pAves) || 0, lb = Number(this.pLibras) || 0;
    if (!a || !lb) return null;
    const prom = lb / a;
    const dias = (l.edad_ingreso_dias || 0) + Math.max(0, Math.round((Date.parse(this.pFecha) - Date.parse(l.fecha_ingreso)) / 86400000));
    const esperado = this.esperadoEn(l, dias);
    return { prom, esperado, dif: esperado ? ((prom - esperado) / esperado) * 100 : null };
  }
  /** Peso esperado (lb) a una edad, interpolando la tabla por semana (día 0 ≈ 0.09 lb). */
  esperadoEn(l: Lote, dias: number): number | null {
    const pts = [[0, 0.09], ...(l.crecimiento?.tabla || []).map(t => [t.semana * 7, t.peso_lb])];
    if (pts.length < 2) return null;
    for (let i = 1; i < pts.length; i++) {
      if (dias <= pts[i][0]) { const [d0, p0] = pts[i - 1], [d1, p1] = pts[i]; return p0 + ((p1 - p0) * (dias - d0)) / (d1 - d0); }
    }
    return null;
  }
  async guardarPesaje(l: Lote): Promise<void> {
    this.guardando.set(true);
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}/pesajes`, 'POST', { fecha: this.pFecha, aves: this.pAves, peso_total_lb: this.pLibras, notas: this.pNotas });
      avisar(data?.message || 'Pesaje registrado.', 'exito');
      await this.alGuardar(data);
      this.limpiarPesaje();
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarPesaje(l: Lote, p: Pesaje): Promise<void> {
    const ok = await confirmar(`¿Borrar el pesaje del ${p.fecha.split('-').reverse().join('/')}?`, { titulo: 'Borrar pesaje', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const data = await this.pedir(`/lotes/${l.id_lote}/pesajes/${p.id_pesaje}`, 'DELETE'); avisar(data?.message || 'Pesaje borrado.', 'exito'); await this.alGuardar(data); }
    catch (e: any) { avisar(e.message, 'error'); }
  }
  difTxt(d: number | null): string { return d === null ? '—' : (d >= 0 ? '+' : '') + d.toFixed(0) + ' %'; }
  /** Gráfica de crecimiento: curva esperada (punteada) y pesajes reales. */
  grafica(l: Lote): { esperado: string; real: string; puntos: { x: number; y: number; t: string }[]; ejeX: { x: number; t: string }[]; ejeY: { y: number; t: string }[]; hoyX: number } | null {
    const tabla = l.crecimiento?.tabla || [];
    if (!tabla.length) return null;
    const pes = [...(l.pesajes_detalle || [])].reverse();
    const W = 600, H = 200, L = 36, B = 22, T = 8;
    const maxDia = Math.max(tabla[tabla.length - 1].semana * 7, l.edad.dias, ...pes.map(p => p.edad));
    const maxLb = Math.ceil(Math.max(tabla[tabla.length - 1].peso_lb, ...pes.map(p => p.promedio_lb)) + 0.5);
    const x = (d: number) => L + (d / maxDia) * (W - L - 6);
    const y = (lb: number) => T + (1 - lb / maxLb) * (H - T - B);
    const esp = [[0, 0.09], ...tabla.map(t => [t.semana * 7, t.peso_lb])];
    const camino = (pts: number[][]) => pts.map((p, i) => (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join(' ');
    const ejeX = [];
    for (let s = 0; s * 7 <= maxDia; s++) ejeX.push({ x: x(s * 7), t: s ? 'S' + s : '0' });
    const ejeY = [];
    const paso = maxLb > 8 ? 2 : 1;
    for (let v = 0; v <= maxLb; v += paso) ejeY.push({ y: y(v), t: v + ' lb' });
    return {
      esperado: camino(esp),
      real: pes.length > 1 ? camino(pes.map(p => [p.edad, p.promedio_lb])) : '',
      puntos: pes.map(p => ({ x: x(p.edad), y: y(p.promedio_lb), t: `Día ${p.edad}: ${p.promedio_lb} lb${p.esperado_lb ? ' (esperado ' + p.esperado_lb + ')' : ''}` })),
      ejeX, ejeY, hoyX: x(l.edad.dias)
    };
  }

  // ---- Sanidad --------------------------------------------------------------
  limpiarAplicacion(): void {
    this.aIdPlan = null; this.aFecha = hoy(); this.aProducto = ''; this.aDosis = ''; this.aVia = 'agua'; this.aAves = null;
    this.aRetiro = 0; this.aResponsable = ''; this.aCosto = null; this.aNotas = ''; this.aEnf = null;
  }
  /** «Anotar» desde el calendario: llena la vacuna, la vía y las aves vivas. */
  anotarVacuna(l: Lote, v: Vacuna): void {
    this.limpiarAplicacion();
    this.aIdPlan = v.id_plan; this.aProducto = v.nombre; this.aVia = v.via; this.aAves = l.resumen.aves_actuales || null;
    this.ir('sanidad');
    setTimeout(() => document.querySelector('.ma-form-aplicacion')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }
  viaTxt(v: string | null): string { return VIAS.find(x => x.v === v)?.t || '—'; }
  async guardarAplicacion(l: Lote): Promise<void> {
    this.guardando.set(true);
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}/aplicaciones`, 'POST', {
        id_plan: this.aIdPlan, fecha: this.aFecha, producto: this.aProducto, dosis: this.aDosis, via: this.aVia, aves: this.aAves,
        dias_retiro: this.aRetiro || 0, responsable: this.aResponsable, costo: this.aCosto, notas: this.aNotas, id_enfermedad: this.aEnf
      });
      avisar(data?.message || 'Aplicación registrada.', 'exito');
      await this.alGuardar(data);
      this.limpiarAplicacion();
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarAplicacion(l: Lote, a: Aplicacion): Promise<void> {
    const ok = await confirmar(`¿Borrar «${a.producto}» del ${a.fecha.split('-').reverse().join('/')}?${a.id_gasto ? ' También se borra su gasto.' : ''}`, { titulo: 'Borrar aplicación', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const data = await this.pedir(`/lotes/${l.id_lote}/aplicaciones/${a.id_aplicacion}`, 'DELETE'); avisar(data?.message || 'Aplicación borrada.', 'exito'); await this.alGuardar(data); }
    catch (e: any) { avisar(e.message, 'error'); }
  }
  // ---- Enfermedades y casos de enfermos ------------------------------------
  private async cargarEnfermedades(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/enfermedades?especie=ave`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data)) this.enfermedades.set(data.filter((e: any) => e.activo !== false));
    } catch { /* sin catálogo: se anota sin enfermedad */ }
  }
  /** ¿La enfermedad es de notificación obligatoria (MIDA)? */
  esNotificable(id: number | null | undefined): boolean { return !!id && !!this.enfermedades().find(e => e.id_enfermedad === Number(id))?.notificable; }
  sintomasDe(id: number | null): string { return this.enfermedades().find(e => e.id_enfermedad === Number(id))?.sintomas || ''; }
  limpiarCaso(): void { this.cEditId = null; this.cFecha = hoy(); this.cAves = null; this.cEnf = null; this.cEstado = 'sospecha'; this.cVeterinario = ''; this.cNotas = ''; }
  editarCaso(c: Caso): void {
    this.cEditId = c.id_caso; this.cFecha = c.fecha; this.cAves = c.aves; this.cEnf = c.id_enfermedad; this.cEstado = c.estado;
    this.cVeterinario = c.veterinario || ''; this.cNotas = c.notas || '';
    setTimeout(() => document.querySelector('.ma-form-caso')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
  }
  /** «Confirmar»: abre el caso para elegir la enfermedad y el veterinario. */
  confirmarCaso(c: Caso): void { this.editarCaso(c); this.cEstado = 'confirmada'; }
  anotarCaso(): void { this.limpiarCaso(); this.ir('sanidad'); setTimeout(() => document.querySelector('.ma-form-caso')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); }
  async guardarCaso(l: Lote): Promise<void> {
    this.guardando.set(true);
    try {
      const cuerpo = { fecha: this.cFecha, aves: this.cAves, id_enfermedad: this.cEnf, estado: this.cEstado, veterinario: this.cVeterinario, notas: this.cNotas };
      const data = await this.pedir(this.cEditId ? `/lotes/${l.id_lote}/casos/${this.cEditId}` : `/lotes/${l.id_lote}/casos`, this.cEditId ? 'PUT' : 'POST', cuerpo);
      avisar(data?.message || 'Caso guardado.', 'exito');
      await this.alGuardar(data);
      this.limpiarCaso();
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarCaso(l: Lote, c: Caso): Promise<void> {
    const ok = await confirmar(`¿Borrar el caso del ${c.fecha.split('-').reverse().join('/')} (${c.aves} aves)?`, { titulo: 'Borrar caso', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const data = await this.pedir(`/lotes/${l.id_lote}/casos/${c.id_caso}`, 'DELETE'); avisar(data?.message || 'Caso borrado.', 'exito'); await this.alGuardar(data); if (this.cEditId === c.id_caso) this.limpiarCaso(); }
    catch (e: any) { avisar(e.message, 'error'); }
  }
  /** Enfermedad de notificación obligatoria anotada en un caso de los últimos 14 días (su nombre). */
  notificables(l: Lote): string {
    const desde = new Date(Date.now() - 5 * 3600000 - 14 * 86400000).toISOString().slice(0, 10);
    return (l.casos_detalle || []).find(c => c.notificable && c.fecha >= desde)?.enfermedad || '';
  }
  /** Casos en sospecha de los últimos 14 días. */
  sospechas(l: Lote): Caso[] {
    const desde = new Date(Date.now() - 5 * 3600000 - 14 * 86400000).toISOString().slice(0, 10);
    return (l.casos_detalle || []).filter(c => c.estado === 'sospecha' && c.fecha >= desde);
  }

  enRetiro(a: Aplicacion): boolean { return a.dias_retiro > 0 && a.retiro_hasta > this.hoy; }

  // ---- Bajas ----------------------------------------------------------------
  limpiarBaja(): void { this.bFecha = hoy(); this.bAves = null; this.bCausa = ''; this.bEnf = null; this.bNotas = ''; }
  anotarBaja(): void { this.limpiarBaja(); this.ir('bajas'); }
  excedeBaja(l: Lote): boolean { return !!this.bAves && this.bAves > l.resumen.aves_actuales; }
  async guardarBaja(l: Lote): Promise<void> {
    this.guardando.set(true);
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}/bajas`, 'POST', { fecha: this.bFecha, aves: this.bAves, causa: this.bCausa || null, id_enfermedad: this.bCausa === 'enfermedad' ? this.bEnf : null, notas: this.bNotas });
      avisar(data?.message || 'Baja registrada.', 'exito');
      await this.alGuardar(data);
      this.limpiarBaja();
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarBaja(l: Lote, x: Baja): Promise<void> {
    const ok = await confirmar(`¿Borrar la baja de ${x.aves} ave${x.aves === 1 ? '' : 's'} del ${x.fecha.split('-').reverse().join('/')}? Vuelven al lote.`, { titulo: 'Borrar baja', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const data = await this.pedir(`/lotes/${l.id_lote}/bajas/${x.id_baja}`, 'DELETE'); avisar(data?.message || 'Baja borrada.', 'exito'); await this.alGuardar(data); }
    catch (e: any) { avisar(e.message, 'error'); }
  }
  /** Semana de vida (1, 2, 3…) en una fecha. */
  semanaDe(l: Lote, fecha: string): number {
    const dias = Math.max(0, Math.round((Date.parse(fecha) - Date.parse(l.fecha_ingreso)) / 86400000));
    return Math.floor(((l.edad_ingreso_dias || 0) + dias) / 7) + 1;
  }
  /** Ancho de la barra de una semana: la referencia semanal ocupa la mitad. */
  anchoSemana(s: Semana): number {
    const ref = this.ref('mortalidad_semana_pct') || 1;
    return Math.min(100, (s.pct / (ref * 2)) * 100);
  }

  // ---- Qué le toca ----------------------------------------------------------
  tareas(l: Lote): Tarea[] {
    const t: Tarea[] = [];
    const activo = l.estado === 'activo' && l.resumen.aves_actuales > 0;
    if (activo && l.edad.pasado) t.push({ icono: '⚠️', tipo: 'alerta', texto: `Tiene ${l.edad.dias} días: pasa de los ${this.ref('dias_venta_max')} días del ciclo. Cada día de más come alimento y gana poco: conviene vender.` });
    else if (activo && l.edad.listo) t.push({ icono: '✅', tipo: 'ok', texto: `Ya está en edad de venta (${l.edad.dias} días). Pese una muestra para confirmar.` });
    if (activo && l.galpon?.apretado) t.push({ icono: '📏', tipo: 'alerta', texto: `Galera apretada: ${l.galpon.aves_por_m2} aves por m² (hasta ${this.ref('aves_por_m2')}). Con poco espacio crecen menos y se enferman más.` });
    if (activo && l.retiro) t.push({ icono: '⛔', tipo: 'rojo', texto: `En retiro hasta el ${l.retiro.hasta.split('-').reverse().join('/')} por «${l.retiro.producto}»: no venda ni mate estas aves antes de esa fecha.` });
    if (activo && l.sanidad) {
      for (const v of l.sanidad.calendario.filter(c => c.estado === 'atrasada' || c.estado === 'hoy')) {
        t.push({ icono: '💉', tipo: v.estado === 'hoy' ? 'ok' : 'alerta', boton: '💉 Anotar', accion: 'vacuna', vacuna: v,
          texto: v.estado === 'hoy' ? `Hoy le toca: ${v.nombre} (día ${v.dia} de vida, ${this.viaTxt(v.via).replace(/^\S+ /, '').toLowerCase()}).`
            : `Vacuna atrasada: ${v.nombre}, tocaba el ${v.fecha.split('-').reverse().join('/')} (día ${v.dia} de vida).` });
      }
    }
    if (activo && l.crecimiento) {
      const c = l.crecimiento;
      const cada = this.ref('dias_entre_pesajes') || 7;
      if (c.atrasado && c.ultimo) t.push({ icono: '🐢', tipo: 'alerta', texto: `Van atrasados: pesaron ${c.ultimo.promedio_lb} lb y a esa edad se esperan ${c.ultimo.esperado_lb} lb (${this.difTxt(c.ultimo.dif_pct)}). Revise el alimento, el agua y el calor de la galera.` });
      if (c.dias_sin_pesar === null ? l.edad.dias_en_finca >= cada : c.dias_sin_pesar >= cada) t.push({ icono: '⚖️', tipo: 'info', boton: '⚖️ Anotar pesaje', accion: 'pesar',
        texto: c.dias_sin_pesar === null ? 'Aún no ha pesado este lote. Pese una muestra de 10 a 20 pollos.' : `Hace ${c.dias_sin_pesar} días del último pesaje. Pese una muestra de 10 a 20 pollos.` });
    }
    const notif = this.notificables(l);
    if (notif) t.unshift({ icono: '⚠️', tipo: 'rojo', boton: 'Ver casos', accion: 'caso', texto: `${notif} es de notificación obligatoria. Mantenga apartadas las aves enfermas y avise a la agencia del MIDA de su región.` });
    if (activo) {
      const sos = this.sospechas(l);
      if (sos.length) {
        const c = sos[0];
        t.push({ icono: '🤒', tipo: 'alerta', boton: 'Ver casos', accion: 'caso', texto: `${sos.reduce((a, x) => a + x.aves, 0)} aves con sospecha${c.enfermedad ? ' de ' + c.enfermedad : ' de enfermedad'} desde el ${c.fecha.split('-').reverse().join('/')}. Apártelas y confirme con un veterinario.` });
      }
    }
    if (activo && l.mortalidad) {
      const sem = l.mortalidad.semanas;
      const actual = sem[sem.length - 1];
      const pasada = sem.length > 1 ? sem[sem.length - 2] : null;
      const alta = actual?.alta ? actual : pasada?.alta ? pasada : null;
      if (alta) t.push({ icono: '🚨', tipo: 'rojo', boton: 'Ver bajas', accion: 'bajas', texto: `Mortalidad alta en la semana ${alta.semana} de vida: murieron ${alta.bajas} (${alta.pct} %). Lo normal es menos de ${this.ref('mortalidad_semana_pct')} % por semana.` });
      const top = l.mortalidad.causas_7_dias.find(c => c.causa !== 'sin' && c.causa !== 'desconocida');
      const consejo = top ? CAUSAS.find(c => c.v === top.causa)?.consejo : '';
      if (top && consejo && top.aves >= 2) t.push({ icono: '💡', tipo: 'info', texto: `En los últimos 7 días murieron ${top.aves} por ${this.causaTxt(top.causa).replace(/^\S+ /, '').toLowerCase()}. ${consejo}` });
    }
    if (activo && l.resumen.mortalidad_alta) t.push({ icono: '📉', tipo: 'alerta', texto: `El lote lleva ${l.resumen.mortalidad_pct} % de mortalidad (${l.resumen.bajas} aves). Lo aceptable es hasta ${this.ref('mortalidad_lote_pct')} %.` });
    if (activo && l.resumen.dias_sin_alimento > 7) t.push({ icono: '🌽', tipo: 'alerta', boton: '🌽 Anotar alimento', accion: 'alimento', texto: l.resumen.ultimo_alimento
      ? `Hace ${l.resumen.dias_sin_alimento} días que no anota alimento. Anótelo para saber cuánto comen y cuánto cuesta cada ave.`
      : 'Aún no ha anotado alimento. Anótelo para saber cuánto comen y cuánto cuesta cada ave.' });
    if (activo && !l.galpon) t.push({ icono: '🏠', tipo: 'info', boton: 'Elegir galera', accion: 'editar', texto: 'El lote no tiene galera. Elíjala para ver el espacio por ave.' });
    if (activo && l.sanidad?.proxima && !l.sanidad.hoy && !l.sanidad.atrasadas) t.push({ icono: '🗓️', tipo: 'info', texto: `Próxima vacuna: ${l.sanidad.proxima.nombre}, el ${l.sanidad.proxima.fecha.split('-').reverse().join('/')}.` });
    if (activo && !l.edad.listo && l.edad.venta_desde) t.push({ icono: '🗓️', tipo: 'info', texto: `Edad de venta desde el ${l.edad.venta_desde.split('-').reverse().join('/')} (día ${this.ref('dias_venta_min')}).` });
    const c = l.resumen.congelador;
    if (c && (c.pollos > 0 || c.lb > 0.005)) t.push({ icono: '🧊', tipo: 'info', boton: 'Vender', accion: 'ventas', texto: `En el congelador: ${c.pollos ? c.pollos + ' pollo' + (c.pollos === 1 ? '' : 's') + ' entero' + (c.pollos === 1 ? '' : 's') + ' · ' : ''}${c.lb} lb en total.` });
    const p = l.numeros?.proyeccion;
    if (activo && l.edad.listo && p && p.mejor_dias !== null) {
      const e = p.escenarios.find(x => x.dias === p.mejor_dias);
      if (e) t.push({ icono: '🔮', tipo: 'info', boton: 'Ver números', accion: 'numeros', texto: `Según la proyección, lo que más deja es vender ${e.dias === 0 ? 'hoy' : 'el ' + e.fecha.split('-').reverse().join('/')} (ganancia esperada ${this.b(e.utilidad)}).` });
    }
    if (activo && l.edad.listo) t.push({ icono: '🔪', tipo: 'info', boton: 'Matar o vender', accion: 'matanza', texto: 'Cuando mate o venda, anótelo: las aves salen del lote y lo pelado queda en el congelador.' });
    if (!t.length) t.push({ icono: '👍', tipo: 'ok', texto: 'Todo al día.' });
    return t;
  }
  hacer(l: Lote, t: Tarea): void {
    if (t.accion === 'editar') this.editarLote(l);
    else if (t.accion === 'galpones') this.abrirGalpones();
    else if (t.accion === 'alimento') this.anotarAlimento(l);
    else if (t.accion === 'baja') this.anotarBaja();
    else if (t.accion === 'bajas') this.ir('bajas');
    else if (t.accion === 'pesar') this.anotarPesaje();
    else if (t.accion === 'caso') this.ir('sanidad');
    else if (t.accion === 'matanza') this.ir('matanza');
    else if (t.accion === 'ventas') this.ir('ventas');
    else if (t.accion === 'numeros') this.ir('numeros');
    else if (t.accion === 'vacuna' && t.vacuna) this.anotarVacuna(l, t.vacuna);
  }
  /** Avance de la edad hacia el día de venta (0–100). */
  avanceEdad(l: Lote): number {
    const meta = this.ref('dias_venta_min');
    return meta ? Math.max(0, Math.min(100, (l.edad.dias / meta) * 100)) : 0;
  }

  // ---- Matanza, congelador y salidas ---------------------------------------
  nombreProducto(c: string): string { return this.productos().find(p => p.codigo === c)?.nombre || (c === 'entero' ? 'Pollo entero' : c); }
  motivoTxt(m: string): string { return MOTIVOS.find(x => x.v === m)?.t || m; }
  piezas(): Producto[] { return this.productos().filter(p => p.codigo !== 'entero'); }
  existencia(l: Lote, producto: string): Existencia { return l.congelador?.find(e => e.producto === producto) || { producto, nombre: this.nombreProducto(producto), pollos: 0, lb: 0 }; }
  /** Libras que pesan n pollos enteros del congelador (promedio; todas si son todos). */
  lbDeEnteros(l: Lote, n: number | null): number {
    const e = this.existencia(l, 'entero');
    if (!n || !e.pollos) return 0;
    return n >= e.pollos ? e.lb : Math.round((e.lb / e.pollos) * n * 100) / 100;
  }
  rendimientoMatanza(): number | null { return this.mVivo && this.mPelado && this.mPelado < this.mVivo ? (this.mPelado / this.mVivo) * 100 : null; }
  excedeMatanza(l: Lote): boolean { return !!this.mAves && this.mAves > l.resumen.aves_actuales; }
  /** Edad en una fecha y peso promedio: avisa si se vende o se mata antes de tiempo (liviano o muy joven). */
  avisoTemprano(l: Lote, fecha: string, aves: number | null, pesoLb: number | null, verbo: 'vender' | 'matar'): string | null {
    const vm = l.venta_minima;
    if (!vm || !aves) return null;
    const edad = (l.edad_ingreso_dias || 0) + Math.max(0, Math.round((Date.parse(fecha) - Date.parse(l.fecha_ingreso)) / 86400000));
    const prom = pesoLb && pesoLb > 0 ? Math.round((pesoLb / aves) * 100) / 100 : null;
    const liviano = prom !== null && vm.peso_lb !== null && prom < vm.peso_lb;
    const joven = prom === null && edad < vm.dias - 7;
    if (!liviano && !joven) return null;
    return `Las aves tienen ${edad} día${edad === 1 ? '' : 's'}${prom !== null ? ` y pesan ${prom} lb en promedio` : ''}. Lo normal es ${verbo} desde el día ${vm.dias}${vm.peso_lb ? `, con ${vm.peso_lb} lb o más por ave` : ''}.`;
  }
  avisoMatanza(l: Lote): string | null {
    const rend = (l.resumen.rendimiento_pct || this.ref('rendimiento_pct') || 75) / 100;
    return this.avisoTemprano(l, this.mFecha, this.mAves, this.mVivo || (this.mPelado ? this.mPelado / rend : null), 'matar');
  }
  avisoVentaPie(l: Lote): string | null { return this.vClase === 'pie' ? this.avisoTemprano(l, this.vFecha, this.vAves, this.vLibras, 'vender') : null; }
  /** Avisos que el servidor pide confirmar: días de retiro y venta o matanza antes de tiempo. */
  /** Devuelve las confirmaciones a enviar de nuevo, o null si el asociado no confirma. */
  private async confirmarAviso(e: any, ya: { retiro?: boolean; temprano?: boolean }, verbo: 'vender' | 'matar'): Promise<{ retiro?: boolean; temprano?: boolean } | null> {
    if (e.data?.codigo === 'retiro') {
      const ok = await confirmar(e.message, { titulo: '⛔ Lote en días de retiro', aceptar: `Sí, no fueron tratadas: ${verbo}`, peligro: true });
      return ok ? { ...ya, retiro: true } : null;
    }
    const ok = await confirmar(e.message, { titulo: '⚠️ Antes de tiempo', aceptar: `Sí, ${verbo}`, peligro: true });
    return ok ? { ...ya, temprano: true } : null;
  }
  private pideConfirmar(e: any, ya: { retiro?: boolean; temprano?: boolean }): boolean {
    return (e.data?.codigo === 'retiro' && !ya.retiro) || (e.data?.codigo === 'temprano' && !ya.temprano);
  }
  async guardarMatanza(l: Lote, ya: { retiro?: boolean; temprano?: boolean } = {}): Promise<void> {
    this.guardando.set(true);
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}/matanzas`, 'POST', { fecha: this.mFecha, aves: this.mAves, peso_vivo_lb: this.mVivo, peso_pelado_lb: this.mPelado, notas: this.mNotas, confirmar_retiro: !!ya.retiro, confirmar_temprano: !!ya.temprano });
      avisar(data?.message || 'Matanza registrada.', 'exito');
      await this.alGuardar(data);
      this.mAves = null; this.mVivo = null; this.mPelado = null; this.mNotas = '';
    } catch (e: any) {
      if (this.pideConfirmar(e, ya)) {
        this.guardando.set(false);
        const sigue = await this.confirmarAviso(e, ya, 'matar');
        if (sigue) await this.guardarMatanza(l, sigue);
        return;
      }
      avisar(e.message, 'error');
    } finally { this.guardando.set(false); }
  }
  async borrarMatanza(l: Lote, m: Matanza): Promise<void> {
    const ok = await confirmar(`¿Borrar la matanza de ${m.aves} pollo${m.aves === 1 ? '' : 's'} del ${m.fecha.split('-').reverse().join('/')}? Las aves vuelven a estar vivas en el lote.`, { titulo: 'Borrar matanza', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const data = await this.pedir(`/lotes/${l.id_lote}/matanzas/${m.id_matanza}`, 'DELETE'); avisar(data?.message || 'Matanza borrada.', 'exito'); await this.alGuardar(data); }
    catch (e: any) { avisar(e.message, 'error'); }
  }

  totalPiezas(): number { return Math.round(Object.values(this.dPiezas).reduce((a: number, x) => a + (Number(x) || 0), 0) * 100) / 100; }
  excedeDespresado(l: Lote): boolean { return !!this.dPollos && this.dPollos > this.existencia(l, 'entero').pollos; }
  despresadoListo(l: Lote): boolean {
    const lb = this.lbDeEnteros(l, this.dPollos);
    return !!this.dPollos && !this.excedeDespresado(l) && this.totalPiezas() > 0 && this.totalPiezas() <= lb * 1.02;
  }
  async guardarDespresado(l: Lote): Promise<void> {
    this.guardando.set(true);
    try {
      const piezas = Object.entries(this.dPiezas).filter(([, lb]) => Number(lb) > 0).map(([producto, lb]) => ({ producto, lb: Number(lb) }));
      const data = await this.pedir(`/lotes/${l.id_lote}/despresados`, 'POST', { fecha: this.dFecha, pollos: this.dPollos, piezas, notas: this.dNotas });
      avisar(data?.message || 'Despresado registrado.', 'exito');
      await this.alGuardar(data);
      this.dPollos = null; this.dPiezas = {}; this.dNotas = '';
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarDespresado(l: Lote, d: Despresado): Promise<void> {
    const ok = await confirmar(`¿Borrar el despresado de ${d.pollos} pollo${d.pollos === 1 ? '' : 's'}? Vuelven a estar enteros en el congelador.`, { titulo: 'Borrar despresado', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const data = await this.pedir(`/lotes/${l.id_lote}/despresados/${d.id_despresado}`, 'DELETE'); avisar(data?.message || 'Despresado borrado.', 'exito'); await this.alGuardar(data); }
    catch (e: any) { avisar(e.message, 'error'); }
  }
  piezasTxt(d: Despresado): string { return (d.piezas || []).map(p => `${this.nombreProducto(p.producto)} ${p.lb} lb`).join(' · '); }

  /** Al cambiar los pollos enteros de una salida o una línea, propone sus libras. */
  sugerirLb(l: Lote, x: { producto: string; pollos: number | null; lb: number | null }): void {
    if (x.producto === 'entero' && x.pollos) x.lb = this.lbDeEnteros(l, x.pollos);
  }
  salidaPollos(l: Lote): void { const x = { producto: this.sProducto, pollos: this.sPollos, lb: this.sLb }; this.sugerirLb(l, x); this.sLb = x.lb; }
  excedeSalida(l: Lote): boolean {
    const e = this.existencia(l, this.sProducto);
    return (this.sProducto === 'entero' && !!this.sPollos && this.sPollos > e.pollos) || (!!this.sLb && this.sLb > e.lb + 0.005);
  }
  salidaLista(l: Lote): boolean { return !!this.sLb && (this.sProducto !== 'entero' || !!this.sPollos) && !this.excedeSalida(l); }
  async guardarSalida(l: Lote): Promise<void> {
    this.guardando.set(true);
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}/salidas`, 'POST', { fecha: this.sFecha, producto: this.sProducto, pollos: this.sProducto === 'entero' ? this.sPollos : 0, lb: this.sLb, motivo: this.sMotivo, notas: this.sNotas });
      avisar(data?.message || 'Salida registrada.', 'exito');
      await this.alGuardar(data);
      this.sPollos = null; this.sLb = null; this.sNotas = '';
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarSalida(l: Lote, x: Salida): Promise<void> {
    const ok = await confirmar(`¿Borrar la salida de ${-x.lb} lb de «${this.nombreProducto(x.producto)}»? Vuelve al congelador.`, { titulo: 'Borrar salida', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const data = await this.pedir(`/lotes/${l.id_lote}/salidas/${x.id_mov}`, 'DELETE'); avisar(data?.message || 'Salida borrada.', 'exito'); await this.alGuardar(data); }
    catch (e: any) { avisar(e.message, 'error'); }
  }

  // ---- Ventas ---------------------------------------------------------------
  nuevaVenta(l: Lote, clase: 'pie' | 'pelado'): void {
    this.vClase = clase;
    if (clase === 'pelado' && !this.vLineas.length) this.agregarLinea(l);
  }
  agregarLinea(l: Lote): void {
    const usados = new Set(this.vLineas.map(x => x.producto));
    const libre = (l.congelador || []).find(e => !usados.has(e.producto));
    this.vLineas = [...this.vLineas, { producto: libre?.producto || 'entero', pollos: null, lb: null, modalidad: 'lb', precio: null }];
  }
  quitarLinea(i: number): void { this.vLineas = this.vLineas.filter((_, j) => j !== i); }
  totalLinea(x: LineaVenta): number {
    const p = Number(x.precio) || 0;
    return Math.round((x.producto === 'entero' && x.modalidad === 'pollo' ? (Number(x.pollos) || 0) * p : (Number(x.lb) || 0) * p) * 100) / 100;
  }
  excedeLinea(l: Lote, x: LineaVenta): boolean {
    const usado = this.vLineas.filter(y => y.producto === x.producto);
    const e = this.existencia(l, x.producto);
    const pollos = usado.reduce((a, y) => a + (Number(y.pollos) || 0), 0), lb = usado.reduce((a, y) => a + (Number(y.lb) || 0), 0);
    return (x.producto === 'entero' && pollos > e.pollos) || lb > e.lb + 0.005;
  }
  excedeVentaPie(l: Lote): boolean { return !!this.vAves && this.vAves > l.resumen.aves_actuales; }
  ventaBruto(): number {
    if (this.vClase === 'pie') return Math.round((this.vModalidad === 'lb' ? (Number(this.vLibras) || 0) * (Number(this.vPrecioLb) || 0) : (Number(this.vAves) || 0) * (Number(this.vPrecioAve) || 0)) * 100) / 100;
    return Math.round(this.vLineas.reduce((a, x) => a + this.totalLinea(x), 0) * 100) / 100;
  }
  ventaGastos(): number { return this.vGastos.reduce((s, g) => s + (Number(g.monto) || 0), 0); }
  ventaNeto(): number { return Math.round((this.ventaBruto() - this.ventaGastos()) * 100) / 100; }
  /** Libras de pelado que se venden. */
  librasPelado(): number { return this.vLineas.reduce((a, x) => a + (Number(x.lb) || 0), 0); }
  /**
   * Costo de lo que se vende, como en el reporte de ventas: (compra + gastos del lote) ÷ aves del lote
   * × aves vendidas. En pelado, las aves son las libras ÷ las libras peladas por pollo del lote.
   */
  costoVenta(l: Lote): number | null {
    const porAve = l.aves ? l.resumen.costo_total / l.aves : 0;
    let aves = 0;
    if (this.vClase === 'pie') aves = this.vAves && !this.excedeVentaPie(l) ? this.vAves : 0;
    else {
      const lb = this.librasPelado();
      const porPollo = l.resumen.lb_pelado_por_pollo;
      aves = porPollo ? lb / porPollo : this.vLineas.reduce((a, x) => a + (x.producto === 'entero' ? Number(x.pollos) || 0 : 0), 0);
    }
    return aves > 0 && porAve > 0 ? Math.round(porAve * aves * 100) / 100 : null;
  }
  unidadesPrecio(): UnidadPrecio[] {
    if (this.vClase === 'pelado') return [{ clave: 'lb', etiqueta: 'por libra (promedio)', cantidad: this.librasPelado() }];
    return [
      { clave: 'lb', etiqueta: 'por libra en pie', cantidad: this.vLibras, usar: this.vModalidad === 'lb' },
      { clave: 'ave', etiqueta: 'por ave', cantidad: this.vAves, usar: this.vModalidad === 'ave' }
    ];
  }
  usarPrecio(e: { clave: string; precio: number }): void {
    if (e.clave === 'ave') this.vPrecioAve = e.precio; else this.vPrecioLb = e.precio;
  }
  ventaLista(l: Lote): boolean {
    const base = this.ventaBruto() > 0 && !!this.vComprador.trim() && this.ventaGastos() <= this.ventaBruto() && (this.vFormaPago === 'contado' || !!this.vVence);
    if (!base) return false;
    if (this.vClase === 'pie') return !!this.vAves && !this.excedeVentaPie(l) && (this.vModalidad === 'ave' || !!this.vLibras);
    return this.vLineas.length > 0 && this.vLineas.every(x => !!x.lb && !!x.precio && (x.producto !== 'entero' || !!x.pollos) && !this.excedeLinea(l, x));
  }
  agregarGastoVenta(concepto = ''): void { this.vGastos = [...this.vGastos, { concepto, monto: null }]; }
  quitarGastoVenta(i: number): void { this.vGastos = this.vGastos.filter((_, j) => j !== i); }
  async registrarVenta(l: Lote, ya: { retiro?: boolean; temprano?: boolean } = {}): Promise<void> {
    this.guardando.set(true);
    try {
      const cuerpo: Record<string, unknown> = {
        confirmar_retiro: !!ya.retiro, confirmar_temprano: !!ya.temprano, fecha: this.vFecha, clase: this.vClase,
        comprador_nombre: this.vComprador, comprador_documento: this.vDocumento, comprador_telefono: this.vTelefono,
        gastos: this.vGastos.filter(g => Number(g.monto) > 0), forma_pago: this.vFormaPago,
        fecha_vencimiento: this.vFormaPago === 'credito' ? this.vVence : null, notas: this.vNotas
      };
      if (this.vClase === 'pie') Object.assign(cuerpo, { aves: this.vAves, modalidad: this.vModalidad, peso_lb: this.vLibras, precio_lb: this.vPrecioLb, precio_ave: this.vPrecioAve });
      else cuerpo['lineas'] = this.vLineas.map(x => ({ producto: x.producto, pollos: x.producto === 'entero' ? x.pollos : 0, lb: x.lb, modalidad: x.producto === 'entero' ? x.modalidad : 'lb', precio: x.precio }));
      const data = await this.pedir(`/lotes/${l.id_lote}/ventas`, 'POST', cuerpo);
      avisar(data?.message || 'Venta registrada.', 'exito');
      await this.alGuardar(data);
      this.vAves = null; this.vLibras = null; this.vPrecioLb = null; this.vPrecioAve = null; this.vLineas = []; this.vGastos = [];
      this.vNotas = ''; this.vFormaPago = 'contado'; this.vVence = '';
      if (data?.id_venta) {
        await adjuntarComprobanteVenta(environment.apiUrl, data.id_venta);
        const ver = await confirmar(`Venta ${numeroVenta(data.id_venta)} registrada. ¿Quiere ver el comprobante?`, { titulo: 'Comprobante de venta', aceptar: '📄 Ver comprobante' });
        if (ver) await this.comprobante(data.id_venta);
      }
    } catch (e: any) {
      if (this.pideConfirmar(e, ya)) {
        this.guardando.set(false);
        const sigue = await this.confirmarAviso(e, ya, 'vender');
        if (sigue) await this.registrarVenta(l, sigue);
        return;
      }
      avisar(e.message, 'error');
    } finally { this.guardando.set(false); }
  }
  async comprobante(idVenta: number): Promise<void> {
    try { await verComprobanteAdjunto(environment.apiUrl, idVenta); } catch (e: any) { avisar(e.message || 'No se pudo abrir el comprobante.', 'error'); }
  }
  ventaTxt(v: VentaAve): string {
    if (v.clase === 'pie') return `${v.aves} en pie${v.peso_lb ? ' · ' + v.peso_lb + ' lb' : ''}`;
    return (v.detalle || []).map(x => `${x.nombre || this.nombreProducto(x.producto)} ${x.pollos ? x.pollos + ' · ' : ''}${x.lb} lb`).join(' · ');
  }

  // ---- Números: indicadores, proyección y comparación ---------------------
  semaforoTxt(s: Semaforo): string { return s === 'verde' ? '🟢 Bien' : s === 'amarillo' ? '🟡 Regular' : s === 'rojo' ? '🔴 Mal' : ''; }
  escenarioTxt(e: Escenario, i: number): string {
    if (e.dias === 0) return 'Vender hoy';
    if (i === 0) return `El día ${e.edad} de vida`;
    return `${i === 1 ? '3' : '7'} días después`;
  }
  editarPrecio(l: Lote): void { this.nPrecio = l.numeros?.proyeccion?.precio_lb ?? null; this.editandoPrecio = true; }
  async guardarPrecio(l: Lote, usarUltima = false): Promise<void> {
    this.guardando.set(true);
    try {
      const data = await this.pedir(`/lotes/${l.id_lote}/precio`, 'PUT', { precio_lb: usarUltima ? null : this.nPrecio });
      avisar(data?.message || 'Precio guardado.', 'exito');
      await this.alGuardar(data);
      this.editandoPrecio = false;
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async abrirComparar(): Promise<void> {
    this.cerrarPaneles();
    this.seleccionado.set(null);
    this.formComparar.set(true);
    this.subirEnTelefono();
    this.cmpCargando.set(true);
    try { const r = await this.pedir('/comparar'); this.comparados.set(Array.isArray(r) ? r : []); }
    catch (e: any) { avisar(e.message, 'error'); } finally { this.cmpCargando.set(false); }
  }
  filtrarComparar(): void { this.cmpVersion.update(v => v + 1); }
  readonly comparadosVista = computed(() => {
    this.cmpVersion();
    const f = this.cmpFiltro;
    const tiene = (v: string | null, q: string) => !q.trim() || (v || '').toLowerCase().includes(q.trim().toLowerCase());
    return this.comparados().filter(c => tiene(c.nombre, f['nombre']) && tiene(c.galpon, f['galpon']) && tiene(c.raza, f['raza'])
      && tiene(c.proveedor, f['proveedor']) && (!f['estado'] || c.estado === f['estado']));
  });
  async abrirDesdeComparar(id: number): Promise<void> {
    this.formComparar.set(false);
    this.filtro.set('todos');
    this.elegir(id);
    this.ir('numeros');
  }

  // ---- Ayudas de vista ------------------------------------------------------
  b(n: number | null | undefined): string {
    const v = Number(n || 0);
    return (v < 0 ? '-' : '') + 'B/. ' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  b0(n: number | null | undefined): string {
    const v = Number(n || 0);
    return (v < 0 ? '-' : '') + 'B/. ' + Math.round(Math.abs(v)).toLocaleString('en-US');
  }
  /** «3 semanas y 2 días» */
  edadTxt(dias: number): string {
    const s = Math.floor(dias / 7), d = dias % 7;
    if (!s) return `${d} día${d === 1 ? '' : 's'}`;
    return `${s} semana${s === 1 ? '' : 's'}${d ? ` y ${d} día${d === 1 ? '' : 's'}` : ''}`;
  }
  pctVivas(l: Lote): number { return l.aves ? Math.max(0, Math.min(100, (l.resumen.aves_actuales / l.aves) * 100)) : 0; }
}
