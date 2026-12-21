import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { MontoDirective } from '../../core/directives/monto.directive';
import { SessionService } from '../../core/services/session.service';

type TipoLote = 'engorde' | 'postura';
interface Lote {
  id_lote: number; tipo: TipoLote; nombre: string; id_finca: number | null; nombre_finca: string | null; propietario: string;
  id_galpon: number | null; fecha_ingreso: string; aves: number; edad_ingreso_dias: number; peso_ingreso_g: number | null;
  costo_compra: number; raza: string | null; proveedor: string | null; estado: 'activo' | 'cerrado'; notas: string | null;
  resumen: { aves_actuales: number; costo_total: number; costo_por_ave: number; costo_por_pollito: number };
  edad: { dias: number; semanas: number; dias_en_finca: number; venta_desde: string | null; listo: boolean; pasado: boolean };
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
interface RazaEdit { id_raza?: number; nombre: string; tipo: TipoRaza; descripcion: string; activo: boolean }
const OTRA = '__otra__';
interface FincaOpcion { id_finca: number; nombre_finca: string }
/** Una tarea de «Qué le toca»: el aviso y, si aplica, el botón que lo resuelve. */
interface Tarea { icono: string; texto: string; tipo: 'rojo' | 'alerta' | 'ok' | 'info'; boton?: string; accion?: 'editar' | 'galpones' }

const hoy = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);

/**
 * Mis Aves: lotes de pollos de engorde (y, más adelante, de gallinas ponedoras) por galpón.
 * Fase 1: galpones y compra de pollitos. Usa los estilos de Mis Cerdos (clases mc-).
 */
@Component({
  selector: 'app-mis-aves',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective],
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

  formLote = signal(false);
  formGalpones = signal(false);
  formRefs = signal(false);
  formRazas = signal(false);
  rEdit: RazaEdit | null = null;
  /** Raza elegida en la lista (o «Otra», que se escribe en lRaza). */
  lRazaSel = '';
  editandoLote = signal<Lote | null>(null);
  gEdit: GalponEdit | null = null;
  refsEdit: Record<string, number | null> = {};

  // Formulario de compra de pollitos
  lNombre = ''; lFecha = hoy(); lFinca: number | null = null; lGalpon: number | null = null;
  lAves: number | null = null; lEdad: number | null = 1; lPesoG: number | null = null; lRaza = ''; lProveedor = ''; lNotas = '';
  lModoCosto: 'total' | 'ave' = 'total'; lCosto: number | null = null; lPrecio: number | null = null;

  /** En el teléfono el lote (o un formulario) ocupa la pantalla y la lista se esconde. */
  readonly enDetalle = computed(() => !!this.seleccionado() || this.formLote() || this.formGalpones() || this.formRefs() || this.formRazas());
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
      else if (this.lista().length && window.innerWidth > 1100 && !this.formLote() && !this.formGalpones() && !this.formRefs() && !this.formRazas()) await this.abrir(this.lista()[0].id_lote);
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
    try { this.seleccionado.set(await this.pedir(`/lotes/${id}`)); }
    catch (e: any) { avisar(e.message, 'error'); this.seleccionado.set(null); }
  }

  /** Toca un lote de la lista. */
  elegir(id: number): void {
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
  refsGrupo(grupo: string): Referencia[] { return this.referencias().filter(r => r.grupo === grupo); }
  abrirReferencias(): void {
    this.refsEdit = Object.fromEntries(this.referencias().map(r => [r.clave, r.valor]));
    this.cerrarPaneles(); this.formRefs.set(true);
    this.subirEnTelefono();
  }
  refsIniciales(): void { this.refsEdit = Object.fromEntries(this.referencias().map(r => [r.clave, r.inicial])); }
  async guardarReferencias(): Promise<void> {
    this.guardando.set(true);
    try {
      const data = await this.pedir('/referencias', 'PUT', this.refsEdit);
      avisar(data?.message || 'Referencias guardadas.', 'exito');
      this.formRefs.set(false);
      await this.cargarReferencias();
      await Promise.all([this.cargar(), this.cargarGalpones()]);
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }

  // ---- Razas o líneas (catálogo; lo administra el superadmin) --------------
  private cerrarPaneles(): void { this.formLote.set(false); this.formGalpones.set(false); this.formRefs.set(false); this.formRazas.set(false); }
  async cargarRazas(): Promise<void> {
    try { const r = await this.pedir('/razas'); this.razas.set(Array.isArray(r) ? r : []); } catch { /* lista vacía: queda «Otra» */ }
  }
  /** Razas que se ofrecen en un lote de engorde (activas, de engorde o doble propósito). */
  razasLote(): Raza[] { return this.razas().filter(r => r.activo && r.tipo !== 'postura'); }
  razaElegida(): string { return this.lRazaSel === OTRA ? this.lRaza.trim() : this.lRazaSel; }
  tipoRazaTxt(t: TipoRaza): string { return t === 'engorde' ? '🍗 Engorde' : t === 'postura' ? '🥚 Postura' : '🔁 Ambos'; }
  abrirRazas(): void { this.cerrarPaneles(); this.rEdit = null; this.cargarRazas(); this.formRazas.set(true); this.subirEnTelefono(); }
  nuevaRaza(): void { this.rEdit = { nombre: '', tipo: 'engorde', descripcion: '', activo: true }; }
  editarRaza(r: Raza): void { this.rEdit = { id_raza: r.id_raza, nombre: r.nombre, tipo: r.tipo, descripcion: r.descripcion || '', activo: r.activo }; }
  async guardarRaza(): Promise<void> {
    const r = this.rEdit;
    if (!r) return;
    this.guardando.set(true);
    try {
      const data = await this.pedir(r.id_raza ? `/razas/${r.id_raza}` : '/razas', r.id_raza ? 'PUT' : 'POST', r);
      avisar(data?.message || 'Guardado.', 'exito');
      this.rEdit = null;
      await this.cargarRazas();
      if (r.id_raza) await this.cargar();
    } catch (e: any) { avisar(e.message, 'error'); } finally { this.guardando.set(false); }
  }
  async borrarRaza(r: Raza): Promise<void> {
    const ok = await confirmar(`¿Borrar la raza «${r.nombre}»? Solo se puede si ningún lote la usa.`, { titulo: 'Borrar raza', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    try { const d = await this.pedir(`/razas/${r.id_raza}`, 'DELETE'); avisar(d?.message || 'Borrada.', 'exito'); await this.cargarRazas(); }
    catch (e: any) { avisar(e.message, 'error'); }
  }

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

  // ---- Qué le toca ----------------------------------------------------------
  tareas(l: Lote): Tarea[] {
    const t: Tarea[] = [];
    const activo = l.estado === 'activo' && l.resumen.aves_actuales > 0;
    if (activo && l.edad.pasado) t.push({ icono: '⚠️', tipo: 'alerta', texto: `Tiene ${l.edad.dias} días: pasa de los ${this.ref('dias_venta_max')} días del ciclo. Cada día de más come alimento y gana poco: conviene vender.` });
    else if (activo && l.edad.listo) t.push({ icono: '✅', tipo: 'ok', texto: `Ya está en edad de venta (${l.edad.dias} días). Pese una muestra para confirmar.` });
    if (activo && l.galpon?.apretado) t.push({ icono: '📏', tipo: 'alerta', texto: `Galera apretada: ${l.galpon.aves_por_m2} aves por m² (hasta ${this.ref('aves_por_m2')}). Con poco espacio crecen menos y se enferman más.` });
    if (activo && !l.galpon) t.push({ icono: '🏠', tipo: 'info', boton: 'Elegir galera', accion: 'editar', texto: 'El lote no tiene galera. Elíjala para ver el espacio por ave.' });
    if (activo && !l.edad.listo && l.edad.venta_desde) t.push({ icono: '🗓️', tipo: 'info', texto: `Edad de venta desde el ${l.edad.venta_desde.split('-').reverse().join('/')} (día ${this.ref('dias_venta_min')}).` });
    if (!t.length) t.push({ icono: '👍', tipo: 'ok', texto: 'Todo al día.' });
    return t;
  }
  hacer(l: Lote, t: Tarea): void {
    if (t.accion === 'editar') this.editarLote(l);
    else if (t.accion === 'galpones') this.abrirGalpones();
  }
  /** Avance de la edad hacia el día de venta (0–100). */
  avanceEdad(l: Lote): number {
    const meta = this.ref('dias_venta_min');
    return meta ? Math.max(0, Math.min(100, (l.edad.dias / meta) * 100)) : 0;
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
