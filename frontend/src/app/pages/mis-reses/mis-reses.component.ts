import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TiposGastoService } from '../../core/tipos-gasto/tipos-gasto.service';
import { FotoCampoComponent } from '../../core/fotos/foto-campo.component';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { MoverHatoComponent } from '../mover-hato/mover-hato.component';
import { confirmar } from '../../core/avisos/avisos';
import { MontoDirective } from '../../core/directives/monto.directive';
import { GastoCompartidoComponent } from '../gasto-compartido/gasto-compartido.component';
import { AsignarPotreroComponent } from '../gasto-compartido/asignar-potrero.component';
import { VentaResesComponent } from '../venta-reses/venta-reses.component';
import { EntregarResesComponent } from '../gasto-compartido/entregar-reses.component';
import { ReproduccionResComponent } from './reproduccion-res.component';
import { ReproduccionHatoComponent } from './reproduccion-hato.component';

export interface Res {
  id_res: number;
  id_finca: number;
  nombre_finca?: string | null;
  nombre_propietario?: string | null;
  arete?: string | null;
  nombre?: string | null;
  sexo: 'M' | 'H';
  id_raza?: number | null;
  nombre_raza?: string | null;
  fecha_nacimiento?: string | null;
  categoria?: string | null;
  proposito?: string | null;
  color?: string | null;
  hierro?: string | null;
  id_madre?: number | null;
  id_padre?: number | null;
  arete_madre?: string | null;
  nombre_madre?: string | null;
  arete_padre?: string | null;
  nombre_padre?: string | null;
  peso_actual?: number | null;
  peso_ingreso?: number | null;
  origen: string;
  fecha_ingreso?: string | null;
  estado: string;
  fecha_baja?: string | null;
  motivo_baja?: string | null;
  id_enfermedad?: number | null;
  enfermedad?: string | null;
  notas?: string | null;
  total_crias?: number;
  total_gastos?: number;
  id_potrero?: number | null;
  nombre_potrero?: string | null;
  precio_compra?: number | null;
  /** La sesión es dueña (puede moverla, venderla...). */
  soy_dueno?: boolean;
  /** Es de otro dueño y está en mi terreno (solo puedo entregarla). */
  ajena_en_mi_finca?: boolean;
  id_dueno?: number | null;
  foto_mini?: string | null;
  nombre_dueno?: string | null;
  en_finca_ajena?: boolean;
  monto_gastos?: number;
  /** Provincia de la finca donde está (la misma "región" de Monitoreo). */
  region?: string | null;
}

/** Rangos de edad de la pirámide de Monitoreo (misma regla que el servidor). */
const RANGOS_EDAD: Record<string, { texto: string; desde: number; hasta: number | null }> = {
  '0-1': { texto: 'Menos de 1 año', desde: 0, hasta: 1 },
  '1-2': { texto: '1 a 2 años', desde: 1, hasta: 2 },
  '2-3': { texto: '2 a 3 años', desde: 2, hasta: 3 },
  '3-5': { texto: '3 a 5 años', desde: 3, hasta: 5 },
  '5+': { texto: 'Más de 5 años', desde: 5, hasta: null },
  'sin_fecha': { texto: 'Sin fecha de nacimiento', desde: 0, hasta: null }
};

interface Cria { id_res: number; arete?: string | null; nombre?: string | null; sexo: 'M' | 'H'; fecha_nacimiento?: string | null; estado: string; }
export interface Gasto {
  id_gasto: number;
  fecha: string;
  tipo: string;
  descripcion?: string | null;
  cantidad?: number | null;
  unidad?: string | null;
  monto: number;
  proveedor?: string | null;
  notas?: string | null;
  /** Parte de un gasto compartido (no se edita sola: se anula la compra). */
  id_compra?: number | null;
  compra_total_reses?: number | null;
  /** Para qué enfermedad (gastos de salud). */
  id_enfermedad?: number | null;
  enfermedad?: string | null;
  /** Días en que la leche de la vaca no se vende (lechería L8). */
  dias_retiro_leche?: number | null;
}
interface Enfermedad { id_enfermedad: number; nombre: string; sintomas: string | null; notificable: boolean }
interface CasoRes { id_caso: number; fecha: string; id_enfermedad: number | null; enfermedad: string | null; notificable: boolean | null; estado: 'sospecha' | 'confirmada'; veterinario: string | null; notas: string | null }

interface FormGasto {
  fecha: string;
  tipo: string;
  descripcion: string;
  cantidad: number | null;
  unidad: string;
  monto: number | null;
  proveedor: string;
  notas: string;
  id_enfermedad: number | null;
  dias_retiro_leche: number | null;
}

interface FincaOpcion { id_finca: number; nombre_finca: string; }
interface Raza { id: number; nombre: string; activo: boolean; }

interface FormRes {
  id_finca: number | null;
  arete: string;
  nombre: string;
  sexo: 'M' | 'H' | '';
  id_raza: number | null;
  fecha_nacimiento: string;
  categoria: string;
  proposito: string;
  color: string;
  hierro: string;
  id_madre: number | null;
  id_padre: number | null;
  peso_actual: number | null;
  peso_ingreso: number | null;
  origen: string;
  precio_compra: number | null;
  fecha_ingreso: string;
  estado: string;
  fecha_baja: string;
  motivo_baja: string;
  id_enfermedad: number | null;
  notas: string;
}

type Pestana = 'datos' | 'genealogia' | 'gastos' | 'enfermos' | 'traslados' | 'reproduccion';

interface TrasladoRes {
  id_movimiento: number;
  fecha: string;
  medio: 'pie' | 'camion';
  epoca: string;
  total_reses: number;
  distancia_km: number;
  horas: number;
  jornadas: number | null;
  viajes: number | null;
  costo_transporte: number | null;
  notas: string | null;
  peso: number | null;
  finca_origen: string;
  finca_destino: string;
}

/**
 * CRUD de reses (ganado bovino) del asociado. El backend acota las reses
 * a las fincas visibles para el rol activo.
 */
@Component({
  selector: 'app-mis-reses',
  standalone: true,
  imports: [CommonModule, FormsModule, MoverHatoComponent, MontoDirective, GastoCompartidoComponent, AsignarPotreroComponent, VentaResesComponent, EntregarResesComponent, FotoCampoComponent, ReproduccionResComponent, ReproduccionHatoComponent],
  templateUrl: './mis-reses.component.html',
  styleUrls: ['./mis-reses.component.scss']
})
export class MisResesComponent implements OnInit {
  private readonly apiUrl = `${environment.apiUrl}/reses`;

  readonly categorias = [
    { v: 'ternero', t: 'Ternero' }, { v: 'ternera', t: 'Ternera' },
    { v: 'novillo', t: 'Novillo' }, { v: 'novilla', t: 'Novilla' },
    { v: 'vaca', t: 'Vaca' }, { v: 'toro', t: 'Toro' }, { v: 'buey', t: 'Buey' }
  ];
  readonly propositos = [
    { v: 'carne', t: 'Carne' }, { v: 'leche', t: 'Leche' },
    { v: 'doble', t: 'Doble propósito' }, { v: 'reproduccion', t: 'Reproducción' }
  ];
  readonly estados = [
    { v: 'activa', t: 'Activa' }, { v: 'vendida', t: 'Vendida' }, { v: 'muerta', t: 'Muerta' },
    { v: 'robada', t: 'Robada' }, { v: 'trasladada', t: 'Trasladada' }
  ];

  /** Tipos de gasto del catálogo (Configuración › Tipos de gasto). */
  private readonly catalogoGastos = inject(TiposGastoService);
  /** Activos, para registrar un gasto nuevo. */
  readonly tiposGasto = computed(() => this.catalogoGastos.activos('res').map(t => ({ v: t.codigo, t: t.nombre, i: t.icono || '📦' })));
  /** En el formulario: los activos y, al corregir, el tipo que ya tenía aunque se haya desactivado. */
  readonly tiposGastoForm = computed(() => this.catalogoGastos.activos('res', this.formGasto().tipo).map(t => ({ v: t.codigo, t: t.nombre, i: t.icono || '📦' })));

  reses = signal<Res[]>([]);
  fincas = signal<FincaOpcion[]>([]);
  razas = signal<Raza[]>([]);
  loading = signal(false);
  guardando = signal(false);
  errorMsg = signal('');
  successMsg = signal('');

  filtroTexto = signal('');
  filtroEstado = signal<string>('activa');
  filtroFinca = signal<number | null>(null);
  /** Filtro por potrero: null = todos, 0 = sin potrero. */
  fPotrero = signal<number | null>(null);
  filtroSexo = signal<'' | 'M' | 'H'>('');
  // Filtros por columna (en la fila de filtros del encabezado)
  fRes = signal('');
  fRaza = signal<number | null>(null);
  fEdad = signal('');
  fCategoria = signal('');
  fPeso = signal('');
  fGastos = signal<'' | 'con' | 'sin'>('');
  /** Filtros que llegan desde la pirámide de edades de Monitoreo. */
  fRangoEdad = signal('');
  fRegion = signal('');
  /** Desde Monitoreo solo cuentan las reses propias (no las ajenas que pastan en mi finca). */
  fSoloPropias = signal(false);

  filtrosActivos = computed(() =>
    [this.fRes(), this.filtroFinca() != null, this.fPotrero() != null, this.filtroSexo(), this.fRaza() != null, this.fEdad(),
     this.fCategoria(), this.fPeso(), this.fGastos(), this.filtroEstado(), this.filtroTexto(),
     this.fRangoEdad(), this.fRegion(), this.fSoloPropias()]
      .filter(Boolean).length
  );

  panelAbierto = signal(false);

  // Selección para mover hato
  seleccion = signal<Set<number>>(new Set());
  moverAbierto = signal(false);
  moverVista = signal<'mover' | 'historial'>('mover');
  resesSeleccionadas = computed(() => this.reses().filter(r => this.seleccion().has(r.id_res)));
  /** Reses activas visibles con los filtros actuales (las únicas seleccionables con "todas"). */
  seleccionablesVisibles = computed(() => this.resesFiltradas().filter(r => r.estado === 'activa'));
  todasVisiblesSeleccionadas = computed(() => {
    const v = this.seleccionablesVisibles();
    return v.length > 0 && v.every(r => this.seleccion().has(r.id_res));
  });
  /** Las reses del hato deben estar en una misma finca de origen. */
  fincasEnSeleccion = computed(() => new Set(this.resesSeleccionadas().map(r => r.id_finca)).size);
  pestana = signal<Pestana>('datos');
  /** Vista «🐄 Reproducción» del hato. */
  hatoReproAbierto = signal(false);
  private readonly destroyRef = inject(DestroyRef);

  /** Desde la vista del hato: abre la ficha de la vaca en la pestaña Reproducción. */
  abrirReproRes(id: number): void {
    const r = this.reses().find(x => Number(x.id_res) === Number(id));
    if (!r) return;
    this.hatoReproAbierto.set(false);
    this.abrirEditar(r, 'reproduccion');
  }
  editandoId = signal<number | null>(null);
  form = signal<FormRes>(this.formVacio());
  crias = signal<Cria[]>([]);
  /** Res recién creada/editada, para resaltarla en la tabla. */
  resaltadaId = signal<number | null>(null);
  private resaltadoTimer: any = null;

  // Gastos de la res abierta
  gastos = signal<Gasto[]>([]);
  cargandoGastos = signal(false);
  gastoFormAbierto = signal(false);
  editandoGastoId = signal<number | null>(null);
  formGasto = signal<FormGasto>(this.formGastoVacio());
  guardandoGasto = signal(false);
  gastoError = signal('');
  filtroTipoGasto = signal('');

  gastosFiltrados = computed(() => {
    const t = this.filtroTipoGasto();
    return t ? this.gastos().filter(g => g.tipo === t) : this.gastos();
  });
  totalGastos = computed(() => this.gastos().reduce((s, g) => s + (Number(g.monto) || 0), 0));
  /** Precio de compra de la res abierta (si fue comprada): es parte de su costo. */
  precioCompraAbierta = computed(() => {
    const r = this.resEditando();
    return r && r.origen === 'comprada' && r.precio_compra != null ? Number(r.precio_compra) : null;
  });
  /** Costo total del animal: precio de compra + gastos registrados. */
  costoTotal = computed(() => (this.precioCompraAbierta() || 0) + this.totalGastos());

  /** Costo del animal para la tabla: compra (si la hay) + gastos. */
  costoRes(r: Res): number {
    return (r.origen === 'comprada' ? Number(r.precio_compra) || 0 : 0) + (Number(r.monto_gastos) || 0);
  }
  totalGastosAnio = computed(() => {
    const anio = String(new Date().getFullYear());
    return this.gastos().filter(g => g.fecha.startsWith(anio)).reduce((s, g) => s + (Number(g.monto) || 0), 0);
  });
  /** Total por tipo, de mayor a menor (solo tipos con gastos). */
  resumenPorTipo = computed(() => {
    const mapa = new Map<string, { total: number; n: number }>();
    for (const g of this.gastos()) {
      const x = mapa.get(g.tipo) || { total: 0, n: 0 };
      x.total += Number(g.monto) || 0;
      x.n++;
      mapa.set(g.tipo, x);
    }
    return [...mapa.entries()]
      .map(([tipo, x]) => ({ tipo, ...x }))
      .sort((a, b) => b.total - a.total);
  });

  /** Reses en el alcance (sin filtro de estado) para KPIs. */
  private activas = computed(() => this.reses().filter(r => r.estado === 'activa'));
  kpiActivas = computed(() => this.activas().length);
  kpiHembras = computed(() => this.activas().filter(r => r.sexo === 'H').length);
  kpiMachos = computed(() => this.activas().filter(r => r.sexo === 'M').length);
  kpiPesoPromedio = computed(() => {
    const pesos = this.activas().map(r => Number(r.peso_actual)).filter(p => p > 0);
    return pesos.length ? Math.round(pesos.reduce((s, p) => s + p, 0) / pesos.length) : 0;
  });
  kpiBajasAnio = computed(() => {
    const anio = String(new Date().getFullYear());
    return this.reses().filter(r => r.estado !== 'activa' && (r.fecha_baja || '').startsWith(anio)).length;
  });

  resesFiltradas = computed(() => {
    const t = this.normalizar(this.filtroTexto());
    const est = this.filtroEstado();
    const finca = this.filtroFinca();
    const potrero = this.fPotrero();
    const sexo = this.filtroSexo();
    const fr = this.normalizar(this.fRes());
    const raza = this.fRaza();
    const fe = this.normalizar(this.fEdad());
    const cat = this.fCategoria();
    const peso = this.rangoNumerico(this.fPeso());
    const gastos = this.fGastos();
    const rango = this.fRangoEdad();
    const region = this.fRegion();
    const soloPropias = this.fSoloPropias();
    return this.reses().filter(r => {
      if (rango && this.rangoEdad(r.fecha_nacimiento) !== rango) return false;
      if (region && (r.region || 'Sin provincia') !== region) return false;
      if (soloPropias && r.ajena_en_mi_finca) return false;
      if (est && r.estado !== est) return false;
      if (finca != null && Number(r.id_finca) !== finca) return false;
      if (potrero != null && Number(r.id_potrero || 0) !== potrero) return false;
      if (sexo && r.sexo !== sexo) return false;
      if (fr && ![r.arete, r.nombre, '#' + r.id_res, String(r.id_res)].some(v => this.normalizar(v || '').includes(fr))) return false;
      if (raza != null && r.id_raza !== raza) return false;
      if (fe && !this.normalizar(this.edad(r.fecha_nacimiento)).includes(fe)) return false;
      if (cat && r.categoria !== cat) return false;
      if (peso && !this.enRango(r.peso_actual, peso)) return false;
      if (gastos === 'con' && !(r.total_gastos || 0)) return false;
      if (gastos === 'sin' && (r.total_gastos || 0) > 0) return false;
      if (!t) return true;
      return [r.arete, r.nombre, r.nombre_finca, r.nombre_potrero, r.nombre_raza, r.color, r.hierro, String(r.id_res)]
        .some(v => this.normalizar(v || '').includes(t));
    });
  });

  /**
   * Interpreta el filtro numérico: "400" (exacto aprox. ±0.5), ">400", "<400", ">=400", "<=400" o "300-450".
   */
  private rangoNumerico(v: string): { min: number; max: number } | null {
    const s = (v || '').replace(/\s|kg/gi, '').replace(',', '.');
    if (!s) return null;
    let m = s.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/);
    if (m) return { min: Math.min(+m[1], +m[2]), max: Math.max(+m[1], +m[2]) };
    m = s.match(/^(>=|<=|>|<)?(\d+(?:\.\d+)?)$/);
    if (!m) return null;
    const n = +m[2];
    switch (m[1]) {
      case '>': return { min: n + 1e-9, max: Infinity };
      case '>=': return { min: n, max: Infinity };
      case '<': return { min: -Infinity, max: n - 1e-9 };
      case '<=': return { min: -Infinity, max: n };
      default: return { min: n - 0.5, max: n + 0.5 };
    }
  }

  private enRango(valor: number | null | undefined, r: { min: number; max: number }): boolean {
    if (valor == null) return false;
    return valor >= r.min && valor <= r.max;
  }

  alternarSeleccion(r: Res, ev?: Event): void {
    ev?.stopPropagation();
    if (r.estado !== 'activa') return;
    const s = new Set(this.seleccion());
    s.has(r.id_res) ? s.delete(r.id_res) : s.add(r.id_res);
    this.seleccion.set(s);
  }

  alternarTodas(): void {
    const s = new Set(this.seleccion());
    const visibles = this.seleccionablesVisibles();
    if (this.todasVisiblesSeleccionadas()) visibles.forEach(r => s.delete(r.id_res));
    else visibles.forEach(r => s.add(r.id_res));
    this.seleccion.set(s);
  }

  limpiarSeleccion(): void {
    this.seleccion.set(new Set());
  }

  // ---------------------------------------------------------------------------
  // Potreros, atajos de selección y gasto compartido
  // ---------------------------------------------------------------------------
  gastoCompartido = signal<'nuevo' | 'lista' | null>(null);
  venta = signal<'nueva' | 'lista' | null>(null);
  entregarAbierto = signal(false);

  /** Reses seleccionadas que no son de la sesión (ajenas en su terreno). */
  ajenasSeleccionadas = computed(() => this.resesSeleccionadas().filter(r => r.soy_dueno === false));
  /** Todas las seleccionadas son ajenas en mi terreno: se pueden entregar a su dueño. */
  puedeEntregar = computed(() => {
    const sel = this.resesSeleccionadas();
    return sel.length > 0 && sel.every(r => r.ajena_en_mi_finca);
  });

  /** Mover, vender, repartir gastos o asignar potrero solo con reses propias. */
  private soloPropias(accion: string): boolean {
    const ajenas = this.ajenasSeleccionadas();
    if (!ajenas.length) return true;
    const r = ajenas[0];
    const nombre = r.arete || r.nombre || '#' + r.id_res;
    this.errorMsg.set(
      `La res ${nombre} es de ${r.nombre_dueno || 'otro dueño'}: solo su dueño puede ${accion}.` +
      (this.puedeEntregar() ? ' Para sacarla de su terreno use "Entregar al dueño".' : ' Quítela de la selección.')
    );
    return false;
  }

  abrirEntregar(): void {
    if (!this.puedeEntregar()) return;
    if (this.fincasEnSeleccion() > 1) {
      this.errorMsg.set('Para entregar, las reses deben estar en la misma finca: filtre por finca y vuelva a seleccionar.');
      return;
    }
    this.errorMsg.set('');
    this.entregarAbierto.set(true);
  }

  async trasEntregar(mensaje: string): Promise<void> {
    this.limpiarSeleccion();
    await this.cargar();
    this.successMsg.set(mensaje);
  }

  abrirVenta(vista: 'nueva' | 'lista'): void {
    if (vista === 'nueva' && !this.resesSeleccionadas().length) return;
    if (vista === 'nueva' && !this.soloPropias('venderla')) return;
    this.errorMsg.set('');
    this.venta.set(vista);
  }

  async trasVenta(): Promise<void> {
    this.limpiarSeleccion();
    await this.cargar();
  }
  asignarPotreroAbierto = signal(false);

  /** Potreros con reses (para el filtro), de la finca filtrada si hay una. */
  potrerosDisponibles = computed(() => {
    const finca = this.filtroFinca();
    const mapa = new Map<number, { id: number; nombre: string; finca: string }>();
    for (const r of this.reses()) {
      if (!r.id_potrero || (finca != null && Number(r.id_finca) !== finca)) continue;
      mapa.set(r.id_potrero, { id: r.id_potrero, nombre: r.nombre_potrero || 'Potrero', finca: r.nombre_finca || '' });
    }
    return [...mapa.values()].sort((a, b) => (a.finca + a.nombre).localeCompare(b.finca + b.nombre));
  });

  /** Atajos "seleccionar todas las activas de la finca / del potrero". */
  atajosSeleccion = computed(() => {
    const fincas = new Map<number, { clave: string; texto: string; n: number }>();
    const potreros = new Map<number, { clave: string; texto: string; n: number }>();
    for (const r of this.reses()) {
      if (r.estado !== 'activa') continue;
      const f = fincas.get(r.id_finca) || { clave: 'f:' + r.id_finca, texto: r.nombre_finca || 'Finca', n: 0 };
      f.n++;
      fincas.set(r.id_finca, f);
      if (r.id_potrero) {
        const p = potreros.get(r.id_potrero) || { clave: 'p:' + r.id_potrero, texto: `${r.nombre_potrero} (${r.nombre_finca})`, n: 0 };
        p.n++;
        potreros.set(r.id_potrero, p);
      }
    }
    const orden = (a: { texto: string }, b: { texto: string }) => a.texto.localeCompare(b.texto);
    return { fincas: [...fincas.values()].sort(orden), potreros: [...potreros.values()].sort(orden) };
  });

  /** Valor del selector de atajos (vuelve a vacío tras usarlo). */
  atajo = signal('');

  seleccionarAtajo(clave: string): void {
    this.atajo.set(clave);
    setTimeout(() => this.atajo.set(''));
    if (!clave) return;
    const [tipo, idTxt] = clave.split(':');
    const id = Number(idTxt);
    const ids = this.reses()
      .filter(r => r.estado === 'activa' && (tipo === 'f' ? Number(r.id_finca) === id : Number(r.id_potrero) === id))
      .map(r => r.id_res);
    this.seleccion.set(new Set(ids));
  }

  abrirGastoCompartido(vista: 'nuevo' | 'lista'): void {
    if (vista === 'nuevo' && !this.resesSeleccionadas().length) return;
    if (vista === 'nuevo' && !this.soloPropias('cargarle gastos')) return;
    this.errorMsg.set('');
    this.gastoCompartido.set(vista);
  }

  abrirAsignarPotrero(): void {
    if (!this.resesSeleccionadas().length) return;
    if (!this.soloPropias('asignarle potrero')) return;
    if (this.fincasEnSeleccion() > 1) {
      this.errorMsg.set('Para asignar potrero, las reses seleccionadas deben estar en la misma finca: filtre por finca y vuelva a seleccionar.');
      return;
    }
    this.errorMsg.set('');
    this.asignarPotreroAbierto.set(true);
  }

  async trasGastoCompartido(): Promise<void> {
    await this.cargar();
  }

  async trasAsignarPotrero(): Promise<void> {
    this.limpiarSeleccion();
    await this.cargar();
  }

  abrirMover(vista: 'mover' | 'historial'): void {
    if (vista === 'mover') {
      if (!this.resesSeleccionadas().length) return;
      if (!this.soloPropias('moverla')) return;
      if (this.fincasEnSeleccion() > 1) {
        this.errorMsg.set('Las reses seleccionadas están en fincas distintas. Un hato se mueve desde una sola finca de origen: filtre por finca y vuelva a seleccionar.');
        return;
      }
    }
    this.errorMsg.set('');
    this.moverVista.set(vista);
    this.moverAbierto.set(true);
  }

  async hatoMovido(mensaje: string): Promise<void> {
    this.moverAbierto.set(false);
    this.limpiarSeleccion();
    await this.cargar();
    this.successMsg.set(mensaje);
  }

  limpiarFiltros(): void {
    this.filtroTexto.set('');
    this.filtroEstado.set('');
    this.filtroFinca.set(null);
    this.fPotrero.set(null);
    this.filtroSexo.set('');
    this.fRes.set('');
    this.fRaza.set(null);
    this.fEdad.set('');
    this.fCategoria.set('');
    this.fPeso.set('');
    this.fGastos.set('');
    this.quitarFiltroMonitoreo();
  }

  /** Texto del filtro que llegó desde Monitoreo: "Hembras · 2 a 3 años · Los Santos". */
  filtroMonitoreo = computed(() => {
    const rango = RANGOS_EDAD[this.fRangoEdad()];
    if (!rango && !this.fRegion()) return '';
    const sexo = this.filtroSexo() === 'M' ? 'Machos' : this.filtroSexo() === 'H' ? 'Hembras' : 'Reses';
    return [sexo, rango?.texto.toLowerCase(), this.fRegion()].filter(Boolean).join(' · ');
  });

  quitarFiltroMonitoreo(): void {
    this.fRangoEdad.set('');
    this.fRegion.set('');
    this.fSoloPropias.set(false);
  }

  /** Dónde están las reses filtradas: por finca y potrero, de más a menos. */
  distribucion = computed(() => {
    const m = new Map<string, { finca: number; potrero: number; texto: string; sub: string; n: number }>();
    for (const r of this.resesFiltradas()) {
      const potrero = Number(r.id_potrero || 0);
      const clave = r.id_finca + ':' + potrero;
      const d = m.get(clave) || {
        finca: Number(r.id_finca), potrero, n: 0,
        texto: r.nombre_finca || 'Finca', sub: potrero ? (r.nombre_potrero || 'Potrero') : 'sin potrero'
      };
      d.n++;
      m.set(clave, d);
    }
    return [...m.values()].sort((a, b) => b.n - a.n || a.texto.localeCompare(b.texto));
  });

  verDistribucion(d: { finca: number; potrero: number }): void {
    this.filtroFinca.set(d.finca);
    this.fPotrero.set(d.potrero);
  }

  /** Rango de edad de la pirámide de Monitoreo ('0-1', '1-2', '2-3', '3-5', '5+' o 'sin_fecha'). */
  rangoEdad(fecha?: string | null): string {
    if (!fecha) return 'sin_fecha';
    const hoy = new Date();
    const hace = (anios: number) => {
      const d = new Date(hoy.getFullYear() - anios, hoy.getMonth(), hoy.getDate());
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const f = String(fecha).slice(0, 10);
    if (f > hace(1)) return '0-1';
    if (f > hace(2)) return '1-2';
    if (f > hace(3)) return '2-3';
    if (f > hace(5)) return '3-5';
    return '5+';
  }

  resEditando = computed(() => {
    const id = this.editandoId();
    return id == null ? null : this.reses().find(r => r.id_res === id) || null;
  });

  /** Candidatas a madre/padre: del mismo sexo requerido y distintas de la res editada. */
  madresPosibles = computed(() => this.reses().filter(r => r.sexo === 'H' && r.id_res !== this.editandoId()));
  padresPosibles = computed(() => this.reses().filter(r => r.sexo === 'M' && r.id_res !== this.editandoId()));

  constructor(private readonly ruta: ActivatedRoute) {
    this.catalogoGastos.cargar();
  }

  ngOnInit(): void {
    this.aplicarFiltroMonitoreo();
    // Aviso «📌 Sus vacas…» (?repro=1): abre la vista de reproducción del hato
    this.ruta.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      if (q.get('repro') === '1') this.hatoReproAbierto.set(true);
    });
    this.cargar();
    this.cargarFincas();
    this.cargarRazas();
    this.cargarEnfermedades();
  }

  /** Llegó desde la pirámide de edades de Monitoreo: ?sexo=H&edad=2-3&region=... */
  private aplicarFiltroMonitoreo(): void {
    const q = this.ruta.snapshot.queryParamMap;
    const edad = q.get('edad') || '';
    const region = (q.get('region') || '').slice(0, 120);
    if (!RANGOS_EDAD[edad] && !region) return;
    const sexo = q.get('sexo');
    this.limpiarFiltros();
    this.filtroEstado.set('activa');
    if (sexo === 'M' || sexo === 'H') this.filtroSexo.set(sexo);
    this.fRangoEdad.set(RANGOS_EDAD[edad] ? edad : '');
    this.fRegion.set(region);
    this.fSoloPropias.set(true);
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private normalizar(v: string): string {
    return v.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  }

  private formVacio(): FormRes {
    const fincas = this.fincas?.() || [];
    return {
      id_finca: this.filtroFinca?.() ?? (fincas.length === 1 ? fincas[0].id_finca : null),
      arete: '', nombre: '', sexo: '', id_raza: null, fecha_nacimiento: '',
      categoria: '', proposito: '', color: '', hierro: '',
      id_madre: null, id_padre: null, peso_actual: null, peso_ingreso: null,
      origen: 'nacida', precio_compra: null, fecha_ingreso: '', estado: 'activa', fecha_baja: '', motivo_baja: '', id_enfermedad: null, notas: ''
    };
  }

  async cargar(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await fetch(this.apiUrl, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar las reses.');
      this.reses.set((Array.isArray(data) ? data : []).map((r: any) => this.mapRes(r)));
      const activas = new Set(this.reses().filter(r => r.estado === 'activa').map(r => r.id_res));
      if ([...this.seleccion()].some(id => !activas.has(id))) this.seleccion.set(new Set([...this.seleccion()].filter(id => activas.has(id))));
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    } finally {
      this.loading.set(false);
    }
  }

  private mapRes(r: any): Res {
    return {
        ...r,
        id_res: Number(r.id_res),
        id_finca: Number(r.id_finca),
        id_raza: r.id_raza != null ? Number(r.id_raza) : null,
        id_madre: r.id_madre != null ? Number(r.id_madre) : null,
        id_padre: r.id_padre != null ? Number(r.id_padre) : null,
        peso_actual: r.peso_actual != null ? Number(r.peso_actual) : null,
        peso_ingreso: r.peso_ingreso != null ? Number(r.peso_ingreso) : null,
        total_crias: Number(r.total_crias || 0),
        total_gastos: Number(r.total_gastos || 0),
        monto_gastos: Number(r.monto_gastos || 0)
    };
  }

  /**
   * Inserta o reemplaza en la lista la res que devolvió el backend, sin esperar
   * a recargar, y limpia los filtros que la ocultarían para que siempre se vea.
   */
  private mostrarResGuardada(raw: any): void {
    if (!raw || raw.id_res == null) return;
    const r = this.mapRes(raw);
    const lista = this.reses();
    const i = lista.findIndex(x => x.id_res === r.id_res);
    this.reses.set(i >= 0 ? lista.map(x => (x.id_res === r.id_res ? r : x)) : [r, ...lista]);

    if (!this.resesFiltradas().some(x => x.id_res === r.id_res)) this.limpiarFiltros();

    this.resaltadaId.set(r.id_res);
    clearTimeout(this.resaltadoTimer);
    this.resaltadoTimer = setTimeout(() => this.resaltadaId.set(null), 4000);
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

  private async cargarRazas(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/razas?activas=1`, { headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data)) this.razas.set(data.map((r: any) => ({ ...r, id: Number(r.id) })));
    } catch { /* sin catálogo de razas */ }
  }

  // ---------- Presentación ----------

  etiqueta(lista: { v: string; t: string }[], valor?: string | null): string {
    return lista.find(x => x.v === valor)?.t || '—';
  }

  claseEstado(estado: string): string {
    switch (estado) {
      case 'activa': return 'b-emerald';
      case 'vendida': return 'b-sky';
      case 'trasladada': return 'b-indigo';
      case 'muerta': return 'b-slate';
      case 'robada': return 'b-amber';
      default: return 'b-slate';
    }
  }

  /** Edad legible a partir de la fecha de nacimiento ("2 a 3 m", "8 m", "15 d"). */
  edad(fecha?: string | null): string {
    if (!fecha) return '—';
    const n = new Date(fecha + 'T00:00:00');
    const hoy = new Date();
    let meses = (hoy.getFullYear() - n.getFullYear()) * 12 + (hoy.getMonth() - n.getMonth());
    if (hoy.getDate() < n.getDate()) meses--;
    if (meses < 0) return '—';
    if (meses === 0) return `${Math.max(0, Math.floor((hoy.getTime() - n.getTime()) / 86400000))} d`;
    const a = Math.floor(meses / 12);
    const m = meses % 12;
    return a ? `${a} a${m ? ` ${m} m` : ''}` : `${m} m`;
  }

  identificador(r: { arete?: string | null; nombre?: string | null; id_res: number }): string {
    if (r.arete && r.nombre) return `${r.arete} · ${r.nombre}`;
    return r.arete || r.nombre || `Res #${r.id_res}`;
  }

  // ---------- Panel ----------

  abrirNuevo(): void {
    this.editandoId.set(null);
    this.form.set(this.formVacio());
    this.crias.set([]);
    this.limpiarGastos();
    this.pestana.set('datos');
    this.errorMsg.set('');
    this.successMsg.set('');
    this.panelAbierto.set(true);
  }

  /** La foto de una res cambió en la tabla: actualiza su miniatura. */
  fotoCambiada(r: Res, mini: string | null): void {
    this.reses.update(lista => lista.map(x => (x.id_res === r.id_res ? { ...x, foto_mini: mini } : x)));
  }

  abrirEditar(r: Res, pestana: Pestana = 'datos'): void {
    this.editandoId.set(r.id_res);
    this.form.set({
      id_finca: r.id_finca,
      arete: r.arete || '',
      nombre: r.nombre || '',
      sexo: r.sexo,
      id_raza: r.id_raza ?? null,
      fecha_nacimiento: r.fecha_nacimiento || '',
      categoria: r.categoria || '',
      proposito: r.proposito || '',
      color: r.color || '',
      hierro: r.hierro || '',
      id_madre: r.id_madre ?? null,
      id_padre: r.id_padre ?? null,
      peso_actual: r.peso_actual ?? null,
      peso_ingreso: r.peso_ingreso ?? null,
      origen: r.origen || 'nacida',
      precio_compra: r.precio_compra ?? null,
      fecha_ingreso: r.fecha_ingreso || '',
      estado: r.estado || 'activa',
      fecha_baja: r.fecha_baja || '',
      motivo_baja: r.motivo_baja || '',
      id_enfermedad: r.id_enfermedad ?? null,
      notas: r.notas || ''
    });
    this.crias.set([]);
    this.pestana.set(pestana);
    this.errorMsg.set('');
    this.successMsg.set('');
    this.panelAbierto.set(true);
    this.limpiarGastos();
    this.cargarCrias(r.id_res);
    this.cargarGastos(r.id_res);
    this.cargarTraslados(r.id_res);
    this.limpiarCaso();
    this.casos.set([]);
    this.cargarCasos(r.id_res);
  }

  private async cargarCrias(id: number): Promise<void> {
    try {
      const res = await fetch(`${this.apiUrl}/${id}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && this.editandoId() === id) this.crias.set(Array.isArray(data?.crias) ? data.crias : []);
    } catch { /* sin crías */ }
  }

  /** Abre la ficha de un pariente o cría desde la pestaña de genealogía. */
  irARes(id?: number | null): void {
    const r = id != null ? this.reses().find(x => x.id_res === Number(id)) : null;
    if (r) this.abrirEditar(r);
  }

  /** Pastilla de gastos en la tabla: abre la ficha directamente en la pestaña Gastos. */
  verGastos(r: Res, ev: Event): void {
    ev.stopPropagation();
    this.abrirEditar(r, 'gastos');
  }

  cerrarPanel(): void {
    if (this.guardando()) return;
    if (this.guardandoGasto()) return;
    this.panelAbierto.set(false);
    this.editandoId.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.gastoFormAbierto()) { this.cancelarGasto(); return; }
    if (this.panelAbierto()) this.cerrarPanel();
  }

  actualizarCampo<K extends keyof FormRes>(campo: K, valor: FormRes[K]): void {
    const f = { ...this.form(), [campo]: valor };
    // La categoría depende del sexo: se limpia si deja de corresponder.
    if (campo === 'sexo' && f.categoria) {
      const hembra = ['ternera', 'novilla', 'vaca'];
      const macho = ['ternero', 'novillo', 'toro', 'buey'];
      if ((valor === 'H' && macho.includes(f.categoria)) || (valor === 'M' && hembra.includes(f.categoria))) f.categoria = '';
    }
    this.form.set(f);
  }

  categoriasPorSexo(): { v: string; t: string }[] {
    const s = this.form().sexo;
    if (s === 'H') return this.categorias.filter(c => ['ternera', 'novilla', 'vaca'].includes(c.v));
    if (s === 'M') return this.categorias.filter(c => ['ternero', 'novillo', 'toro', 'buey'].includes(c.v));
    return this.categorias;
  }

  async guardar(): Promise<void> {
    const f = this.form();
    if (!f.id_finca) { this.errorMsg.set('Seleccione la finca.'); return; }
    if (!f.sexo) { this.errorMsg.set('Seleccione el sexo.'); return; }

    this.guardando.set(true);
    this.errorMsg.set('');
    const id = this.editandoId();
    try {
      const res = await fetch(id == null ? this.apiUrl : `${this.apiUrl}/${id}`, {
        method: id == null ? 'POST' : 'PUT',
        headers: this.headers(),
        body: JSON.stringify(f)
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar la res.');
      this.guardando.set(false);
      this.cerrarPanel();
      this.mostrarResGuardada(data?.res);
      this.successMsg.set(data?.message || 'Res guardada.');
      await this.cargar();
      this.mostrarResGuardada(this.reses().find(x => x.id_res === Number(data?.res?.id_res)));
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
      this.guardando.set(false);
    }
  }

  async eliminar(r: Res): Promise<void> {
    const extra = (r.total_crias || 0) > 0
      ? `\n\nTiene ${r.total_crias} cría(s) registradas: no podrá eliminarse; cambie su estado (vendida, muerta...).`
      : '';
    const avisoGastos = (r.total_gastos || 0) > 0 ? `\n\nTambién se borrarán sus ${r.total_gastos} gasto(s) registrados.` : '';
    if (!await confirmar(`¿Eliminar definitivamente la res "${this.identificador(r)}"?${extra}${avisoGastos}`)) return;
    this.errorMsg.set('');
    this.successMsg.set('');
    try {
      const res = await fetch(`${this.apiUrl}/${r.id_res}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo eliminar la res.');
      await this.cargar();
      this.successMsg.set('Res eliminada.');
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    }
  }

  // ---------- Gastos ----------

  private formGastoVacio(): FormGasto {
    return {
      fecha: new Date().toISOString().slice(0, 10),
      tipo: '', descripcion: '', cantidad: null, unidad: '', monto: null, proveedor: '', notas: '', id_enfermedad: null, dias_retiro_leche: null
    };
  }

  // ---------- Traslados de la res ----------

  traslados = signal<TrasladoRes[]>([]);
  cargandoTraslados = signal(false);

  private async cargarTraslados(id: number): Promise<void> {
    this.traslados.set([]);
    this.cargandoTraslados.set(true);
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/reses/${id}/movimientos`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && this.editandoId() === id) this.traslados.set(Array.isArray(data) ? data : []);
    } catch { /* sin traslados */ } finally {
      this.cargandoTraslados.set(false);
    }
  }

  horasTexto(h: number | null): string {
    if (h == null) return '—';
    const hh = Math.floor(h);
    const mm = Math.round((h - hh) * 60);
    return hh ? `${hh} h${mm ? ` ${mm} min` : ''}` : `${mm} min`;
  }

  private limpiarGastos(): void {
    this.gastos.set([]);
    this.gastoFormAbierto.set(false);
    this.editandoGastoId.set(null);
    this.gastoError.set('');
    this.filtroTipoGasto.set('');
  }

  tipoGasto(v: string): { v: string; t: string; i: string } {
    const t = this.catalogoGastos.tipo('res', v);
    return { v, t: t.nombre, i: t.icono || '📦' };
  }

  private async cargarGastos(id: number): Promise<void> {
    this.cargandoGastos.set(true);
    try {
      const res = await fetch(`${this.apiUrl}/${id}/gastos`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar los gastos.');
      if (this.editandoId() === id) {
        this.gastos.set((Array.isArray(data) ? data : []).map((g: any) => ({
          ...g,
          id_gasto: Number(g.id_gasto),
          monto: Number(g.monto || 0),
          cantidad: g.cantidad != null ? Number(g.cantidad) : null
        })));
      }
    } catch (e: any) {
      this.gastoError.set(e.message || 'Error de conexión.');
    } finally {
      this.cargandoGastos.set(false);
    }
  }

  nuevoGasto(tipo = ''): void {
    this.editandoGastoId.set(null);
    this.formGasto.set({ ...this.formGastoVacio(), tipo, unidad: tipo ? this.catalogoGastos.tipo('res', tipo).unidad_sugerida || '' : '' });
    this.gastoError.set('');
    this.gastoFormAbierto.set(true);
  }

  editarGasto(g: Gasto): void {
    this.editandoGastoId.set(g.id_gasto);
    this.formGasto.set({
      fecha: g.fecha,
      tipo: g.tipo,
      descripcion: g.descripcion || '',
      cantidad: g.cantidad ?? null,
      unidad: g.unidad || '',
      monto: g.monto,
      proveedor: g.proveedor || '',
      notas: g.notas || '',
      id_enfermedad: g.id_enfermedad ?? null,
      dias_retiro_leche: g.dias_retiro_leche ?? null
    });
    this.gastoError.set('');
    this.gastoFormAbierto.set(true);
  }

  cancelarGasto(): void {
    if (this.guardandoGasto()) return;
    this.gastoFormAbierto.set(false);
    this.editandoGastoId.set(null);
    this.gastoError.set('');
  }

  actualizarGasto<K extends keyof FormGasto>(campo: K, valor: FormGasto[K]): void {
    this.formGasto.set({ ...this.formGasto(), [campo]: valor });
  }

  async guardarGasto(): Promise<void> {
    const idRes = this.editandoId();
    const f = this.formGasto();
    if (idRes == null) return;
    if (!f.tipo) { this.gastoError.set('Seleccione el tipo de gasto.'); return; }
    if (f.monto == null || Number(f.monto) < 0) { this.gastoError.set('Indique el monto (0 si no tuvo costo).'); return; }

    this.guardandoGasto.set(true);
    this.gastoError.set('');
    const idGasto = this.editandoGastoId();
    try {
      const res = await fetch(
        idGasto == null ? `${this.apiUrl}/${idRes}/gastos` : `${this.apiUrl}/${idRes}/gastos/${idGasto}`,
        { method: idGasto == null ? 'POST' : 'PUT', headers: this.headers(), body: JSON.stringify({ ...f, id_enfermedad: this.esGastoSalud(f.tipo) ? f.id_enfermedad : null, dias_retiro_leche: this.esGastoSalud(f.tipo) ? f.dias_retiro_leche : null }) }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar el gasto.');
      this.guardandoGasto.set(false);
      this.cancelarGasto();
      await Promise.all([this.cargarGastos(idRes), this.cargar()]);
    } catch (e: any) {
      this.gastoError.set(e.message || 'Error de conexión.');
      this.guardandoGasto.set(false);
    }
  }

  async eliminarGasto(g: Gasto): Promise<void> {
    const idRes = this.editandoId();
    if (idRes == null) return;
    if (!await confirmar(`¿Eliminar el gasto "${this.tipoGasto(g.tipo).t}" del ${g.fecha} por ${g.monto.toFixed(2)}?`)) return;
    this.gastoError.set('');
    try {
      const res = await fetch(`${this.apiUrl}/${idRes}/gastos/${g.id_gasto}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo eliminar el gasto.');
      await Promise.all([this.cargarGastos(idRes), this.cargar()]);
    } catch (e: any) {
      this.gastoError.set(e.message || 'Error de conexión.');
    }
  }

  // ---------- Enfermedades y casos de enfermos ----------

  /** Catálogo de enfermedades de reses (Configuración › Enfermedades). */
  enfermedades = signal<Enfermedad[]>([]);
  casos = signal<CasoRes[]>([]);
  cargandoCasos = signal(false);
  guardandoCaso = signal(false);
  casoError = signal('');
  cEditId: number | null = null; cFecha = new Date().toISOString().slice(0, 10); cEnf: number | null = null;
  cEstado: 'sospecha' | 'confirmada' = 'sospecha'; cVeterinario = ''; cNotas = '';

  private async cargarEnfermedades(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/enfermedades?especie=res`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data)) this.enfermedades.set(data.filter((e: any) => e.activo !== false));
    } catch { /* sin catálogo: se anota sin enfermedad */ }
  }
  /** ¿La enfermedad es de notificación obligatoria (MIDA)? */
  esNotificable(id: number | null | undefined): boolean { return !!id && !!this.enfermedades().find(e => e.id_enfermedad === Number(id))?.notificable; }
  sintomasDe(id: number | null): string { return this.enfermedades().find(e => e.id_enfermedad === Number(id))?.sintomas || ''; }
  /** Vacunas, medicamentos, veterinario…: los gastos del grupo «salud» dicen para qué enfermedad. */
  esGastoSalud(tipo: string): boolean { return !!tipo && this.catalogoGastos.tipo('res', tipo).grupo === 'salud'; }

  private async cargarCasos(id: number): Promise<void> {
    this.cargandoCasos.set(true);
    try {
      const res = await fetch(`${this.apiUrl}/${id}/casos`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && this.editandoId() === id) this.casos.set(Array.isArray(data) ? data : []);
    } catch { /* sin casos */ } finally { this.cargandoCasos.set(false); }
  }
  limpiarCaso(): void {
    this.cEditId = null; this.cFecha = new Date().toISOString().slice(0, 10); this.cEnf = null;
    this.cEstado = 'sospecha'; this.cVeterinario = ''; this.cNotas = ''; this.casoError.set('');
  }
  editarCaso(c: CasoRes): void {
    this.cEditId = c.id_caso; this.cFecha = c.fecha; this.cEnf = c.id_enfermedad; this.cEstado = c.estado;
    this.cVeterinario = c.veterinario || ''; this.cNotas = c.notas || ''; this.casoError.set('');
  }
  /** «Confirmar»: abre el caso para elegir la enfermedad y el veterinario. */
  confirmarCaso(c: CasoRes): void { this.editarCaso(c); this.cEstado = 'confirmada'; }
  async guardarCaso(): Promise<void> {
    const idRes = this.editandoId();
    if (idRes == null) return;
    this.guardandoCaso.set(true);
    this.casoError.set('');
    try {
      const cuerpo = { fecha: this.cFecha, id_enfermedad: this.cEnf, estado: this.cEstado, veterinario: this.cVeterinario, notas: this.cNotas };
      const res = await fetch(this.cEditId ? `${this.apiUrl}/${idRes}/casos/${this.cEditId}` : `${this.apiUrl}/${idRes}/casos`,
        { method: this.cEditId ? 'PUT' : 'POST', headers: this.headers(), body: JSON.stringify(cuerpo) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar el caso.');
      this.limpiarCaso();
      await this.cargarCasos(idRes);
    } catch (e: any) {
      this.casoError.set(e.message || 'Error de conexión.');
    } finally { this.guardandoCaso.set(false); }
  }
  async borrarCaso(c: CasoRes): Promise<void> {
    const idRes = this.editandoId();
    if (idRes == null) return;
    if (!await confirmar(`¿Borrar el caso del ${c.fecha.split('-').reverse().join('/')}?`)) return;
    try {
      const res = await fetch(`${this.apiUrl}/${idRes}/casos/${c.id_caso}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo borrar el caso.');
      if (this.cEditId === c.id_caso) this.limpiarCaso();
      await this.cargarCasos(idRes);
    } catch (e: any) { this.casoError.set(e.message || 'Error de conexión.'); }
  }
}
