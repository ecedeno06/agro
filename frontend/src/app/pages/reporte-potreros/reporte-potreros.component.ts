import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, computed, effect, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as L from 'leaflet';
import { environment } from '../../../environments/environment';
import { UaAyudaComponent } from '../../core/components/ua-ayuda.component';
import { avisar } from '../../core/avisos/avisos';
import { LatLng, leerPoligono } from '../../core/geo/potreros-geo';
import { estadoPotrero, hoyLocal } from '../../core/geo/potrero-estado';
import { CENTRO_PANAMA, GRADIENTE_CALOR, agruparPorZoom, dibujarFoco } from '../../core/geo/mapa-calor.util';

interface FincaApi {
  id_finca: number; nombre_finca: string; id_propietario: number; propietario: string;
  provincia: string; distrito: string; corregimiento: string; geografia: string;
  distribucion: number | null; area_m2: number | null; lat: number | null; lng: number | null; ubicacion_mapa: any;
}
interface PotreroApi {
  id_potrero: number; id_finca: number; nombre: string; hectareas: number; poligono: any; color: string | null;
  pasto: string; carga_ua_ha: number; dias_descanso: number; calidad: number; apto_leche: boolean;
  ocupado_desde: string | null; reses_ocupacion: number | null; descanso_desde: string | null;
}
interface ResAgg { id_finca: number; id_potrero: number | null; sexo: 'M' | 'H'; categoria: string | null; proposito: string | null; tercero: boolean; cabezas: number; ua: number; demo: number; }
interface Ocupacion { id_potrero: number; entrada: string; salida: string | null; reses: number | null; }
interface Fuente { id: number; id_finca: number; tipo: string; nombre: string | null; permanente: boolean; lat: number | null; lng: number | null; }
interface Prod { mes: string; id_finca: number; tipo: string; producto: string; unidad: string; cantidad: number; valor: number; demo: number; }

export type Estado = 'produccion' | 'alquiler' | 'descanso' | 'listo' | 'sin';
type Nivel = 'provincia' | 'distrito' | 'corregimiento';

interface Finca extends FincaApi { poli: LatLng[]; centro: [number, number] | null; }
export interface Potrero extends PotreroApi {
  finca: Finca; poli: LatLng[]; centro: [number, number] | null;
  cabezas: number; hembras: number; machos: number; ua: number; terceros: number;
  capacidad: number; uso: number; estado: Estado; detalle: string; dias: number; avance: number;
  tipoProduccion: string; aguaDentro: Fuente[]; agua: 'perm' | 'temp' | 'sin';
  diasOcupado: number; rotaciones: number; prodValor: number;
}
interface Barra { etiqueta: string; valor: number; pct: number; texto: string; color?: string; sub?: string; partes?: { pct: number; clase: string }[]; }
type Columna = { clave: string; texto: string; num?: boolean };

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const TIPOS_FUENTE: Record<string, string> = {
  rio: 'Río', quebrada: 'Quebrada', pozo: 'Pozo', ojo_de_agua: 'Ojo de agua', reservorio: 'Reservorio / represa', acueducto: 'Acueducto', otro: 'Otro'
};
const CATEGORIAS: Record<string, string> = { ternero: 'Ternero', ternera: 'Ternera', novillo: 'Novillo', novilla: 'Novilla', vaca: 'Vaca', toro: 'Toro', buey: 'Buey' };
const PROPOSITOS: Record<string, string> = { carne: 'Carne', leche: 'Leche', doble: 'Doble propósito', reproduccion: 'Reproducción' };

/** Estados: paleta categórica en orden fijo (azul, naranja, amarillo, aqua) + gris para "sin registro". */
export const ESTADOS: { clave: Estado; texto: string; color: string }[] = [
  { clave: 'produccion', texto: 'En producción', color: '#257de0' },
  { clave: 'alquiler', texto: 'En alquiler (pastaje)', color: '#f47230' },
  { clave: 'descanso', texto: 'En descanso', color: '#f2a600' },
  { clave: 'listo', texto: 'Listo para pastoreo', color: '#00b894' },
  { clave: 'sin', texto: 'Sin registro', color: '#9ca3af' }
];

const diasEntre = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000));

/** Punto dentro de un polígono [lat, lng] (ray casting). */
function dentro(p: [number, number], poli: LatLng[]): boolean {
  let ok = false;
  for (let i = 0, j = poli.length - 1; i < poli.length; j = i++) {
    const [yi, xi] = poli[i], [yj, xj] = poli[j];
    if ((yi > p[0]) !== (yj > p[0]) && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi) ok = !ok;
  }
  return ok;
}
const centroDe = (poli: LatLng[]): [number, number] | null =>
  poli.length >= 3 ? [poli.reduce((s, q) => s + q[0], 0) / poli.length, poli.reduce((s, q) => s + q[1], 0) / poli.length] : null;

/**
 * Informe de potreros: distribución geográfica, estado (en producción, en
 * alquiler, en descanso, listo), ganado dentro, carga animal, fuentes hídricas,
 * pastos, geografía y producción de las fincas, con filtros, gráficos, mapa,
 * tabla y PDF. Asociado: solo sus potreros; administración: los de su capítulo;
 * superadmin: todos.
 */
@Component({
  selector: 'app-reporte-potreros',
  standalone: true,
  imports: [CommonModule, FormsModule, UaAyudaComponent],
  templateUrl: './reporte-potreros.component.html',
  styleUrls: ['../reporte-produccion/reporte-produccion.component.scss', './reporte-potreros.component.scss']
})
export class ReportePotrerosComponent implements OnInit, OnDestroy {
  private readonly api = environment.apiUrl;
  readonly hoy = hoyLocal();
  readonly estados = ESTADOS;
  readonly tiposFuente = TIPOS_FUENTE;

  cargando = signal(true);
  error = signal('');
  modo = signal<'global' | 'capitulo' | 'propio'>('propio');
  capitulos = signal<{ id_capitulo: number; nombre_capitulo: string }[]>([]);
  private fincasApi = signal<FincaApi[]>([]);
  private potrerosApi = signal<PotreroApi[]>([]);
  private resesApi = signal<ResAgg[]>([]);
  private ocupaciones = signal<Ocupacion[]>([]);
  fuentes = signal<Fuente[]>([]);
  private produccion = signal<Prod[]>([]);

  // ---------- Filtros ----------
  readonly periodos = [
    { v: '3', t: 'Últimos 3 meses' }, { v: '6', t: 'Últimos 6 meses' }, { v: '12', t: 'Últimos 12 meses' },
    { v: '24', t: 'Últimos 24 meses' }, { v: 'custom', t: 'Personalizado' }
  ];
  periodo = signal('12');
  desde = signal('');
  hasta = signal('');
  fCapitulo = signal('');
  fPropietario = signal('');
  fFinca = signal('');
  fProvincia = signal('');
  fDistrito = signal('');
  fCorregimiento = signal('');
  fEstado = signal('');
  fPasto = signal('');
  fGeografia = signal('');
  fAgua = signal('');
  nivel = signal<Nivel>('provincia');
  readonly nombresNivel: Record<Nivel, string> = { provincia: 'Provincia', distrito: 'Distrito', corregimiento: 'Corregimiento' };

  // ---------- Datos armados ----------
  fincas = computed<Finca[]>(() => this.fincasApi().map(f => {
    const poli = leerPoligono(f.ubicacion_mapa);
    const centro: [number, number] | null = f.lat != null && f.lng != null ? [f.lat, f.lng] : centroDe(poli);
    return { ...f, poli, centro };
  }));

  /** Potreros con su ganado, estado, agua, ocupación del período y producción prorrateada. */
  potreros = computed<Potrero[]>(() => {
    const fincas = new Map(this.fincas().map(f => [Number(f.id_finca), f]));
    const porFinca = new Map<number, PotreroApi[]>();
    for (const p of this.potrerosApi()) {
      const l = porFinca.get(Number(p.id_finca)) || [];
      l.push(p); porFinca.set(Number(p.id_finca), l);
    }
    const reses = new Map<number, ResAgg[]>();
    for (const r of this.resesApi()) {
      if (r.id_potrero == null) continue;
      const l = reses.get(Number(r.id_potrero)) || [];
      l.push(r); reses.set(Number(r.id_potrero), l);
    }
    const fuentesFinca = new Map<number, Fuente[]>();
    for (const f of this.fuentes()) {
      const l = fuentesFinca.get(Number(f.id_finca)) || [];
      l.push(f); fuentesFinca.set(Number(f.id_finca), l);
    }
    const ocup = new Map<number, Ocupacion[]>();
    for (const o of this.ocupaciones()) {
      const l = ocup.get(Number(o.id_potrero)) || [];
      l.push(o); ocup.set(Number(o.id_potrero), l);
    }
    const valorFinca = new Map<number, number>();
    for (const x of this.produccion()) valorFinca.set(Number(x.id_finca), (valorFinca.get(Number(x.id_finca)) || 0) + x.valor);
    const desde = this.desde() || this.hoy, hasta = this.hasta() || this.hoy;

    const lista: Potrero[] = [];
    for (const p of this.potrerosApi()) {
      const finca = fincas.get(Number(p.id_finca));
      if (!finca) continue;
      const hermanos = porFinca.get(Number(p.id_finca)) || [];
      const poli = leerPoligono(p.poligono);
      const centro = centroDe(poli) || finca.centro;
      const rs = reses.get(Number(p.id_potrero)) || [];
      const cabezas = rs.reduce((s, r) => s + r.cabezas, 0);
      const terceros = rs.filter(r => r.tercero).reduce((s, r) => s + r.cabezas, 0);
      const ua = rs.reduce((s, r) => s + r.ua, 0);
      const capacidad = (p.carga_ua_ha || 0) * (p.hectareas || 0);

      // Estado: ocupación registrada o reses asignadas al potrero
      const e = estadoPotrero(p, p.dias_descanso, hermanos.length, this.hoy);
      let estado: Estado; let detalle: string;
      const ocupado = e.tipo === 'ocupado' || cabezas > 0;
      const propositos = new Map<string, number>();
      for (const r of rs) {
        const k = PROPOSITOS[r.proposito || ''] || 'Ganado';
        propositos.set(k, (propositos.get(k) || 0) + r.cabezas);
      }
      const tipoProduccion = ocupado ? ([...propositos.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'Ganado') : '';
      if (ocupado && terceros > 0 && terceros * 2 >= cabezas) {
        estado = 'alquiler';
        detalle = `${terceros} cab. de terceros` + (e.tipo === 'ocupado' ? ` · ${e.dias} d` : '');
      } else if (ocupado) {
        estado = 'produccion';
        detalle = `${tipoProduccion}` + (e.tipo === 'ocupado' ? ` · ${e.dias} d${e.excedido ? ' (excedido)' : ''}` : '');
      } else if (e.tipo === 'descanso') {
        estado = 'descanso';
        detalle = `${e.dias} de ${e.requeridos} d (${e.avance} %)`;
      } else if (e.tipo === 'listo') {
        estado = 'listo';
        detalle = `${e.dias} d de descanso`;
      } else {
        estado = 'sin';
        detalle = 'Sin entradas ni salidas';
      }

      // Agua: fuentes dentro del potrero dibujado; si no, la de la finca
      const ff = fuentesFinca.get(Number(p.id_finca)) || [];
      const aguaDentro = poli.length >= 3 ? ff.filter(f => f.lat != null && f.lng != null && dentro([f.lat, f.lng], poli)) : [];
      const base = aguaDentro.length ? aguaDentro : ff;
      const agua = base.some(f => f.permanente) ? 'perm' : base.length ? 'temp' : 'sin';

      // Días ocupado y entradas dentro del período
      let diasOcupado = 0, rotaciones = 0;
      for (const o of ocup.get(Number(p.id_potrero)) || []) {
        const ini = o.entrada > desde ? o.entrada : desde;
        const fin = (o.salida || this.hoy) < hasta ? (o.salida || this.hoy) : hasta;
        if (fin >= ini) diasOcupado += diasEntre(ini, fin) + 1;
        if (o.entrada >= desde && o.entrada <= hasta) rotaciones++;
      }
      const haFinca = hermanos.reduce((s, h) => s + (h.hectareas || 0), 0);
      const prodValor = haFinca ? (valorFinca.get(Number(p.id_finca)) || 0) * (p.hectareas || 0) / haFinca : 0;

      lista.push({
        ...p, finca, poli, centro, cabezas, terceros, ua, capacidad,
        hembras: rs.filter(r => r.sexo === 'H').reduce((s, r) => s + r.cabezas, 0),
        machos: rs.filter(r => r.sexo === 'M').reduce((s, r) => s + r.cabezas, 0),
        uso: capacidad ? (ua / capacidad) * 100 : 0,
        estado, detalle, dias: e.dias, avance: e.avance, tipoProduccion,
        aguaDentro, agua, diasOcupado, rotaciones, prodValor
      });
    }
    return lista;
  });

  // Opciones de los filtros (dependientes)
  propietarios = computed(() => this.unicosPor(this.fincas().map(f => ({ v: String(f.id_propietario), t: f.propietario || 'Sin nombre' }))));
  private fincasDelPropietario = computed(() => this.fincas().filter(f => !this.fPropietario() || String(f.id_propietario) === this.fPropietario()));
  opcionesFinca = computed(() => this.unicosPor(this.fincasDelPropietario().map(f => ({ v: String(f.id_finca), t: f.nombre_finca }))));
  provincias = computed(() => this.unicos(this.fincasDelPropietario().map(f => f.provincia)));
  distritos = computed(() => this.unicos(this.fincasDelPropietario().filter(f => !this.fProvincia() || f.provincia === this.fProvincia()).map(f => f.distrito)));
  corregimientos = computed(() => this.unicos(this.fincasDelPropietario()
    .filter(f => (!this.fProvincia() || f.provincia === this.fProvincia()) && (!this.fDistrito() || f.distrito === this.fDistrito()))
    .map(f => f.corregimiento)));
  pastos = computed(() => this.unicos(this.potrerosApi().map(p => p.pasto)));
  geografias = computed(() => this.unicos(this.fincas().map(f => f.geografia)));

  private fincaPasa(f: Finca): boolean {
    return (!this.fPropietario() || String(f.id_propietario) === this.fPropietario()) &&
      (!this.fFinca() || String(f.id_finca) === this.fFinca()) &&
      (!this.fProvincia() || f.provincia === this.fProvincia()) &&
      (!this.fDistrito() || f.distrito === this.fDistrito()) &&
      (!this.fCorregimiento() || f.corregimiento === this.fCorregimiento()) &&
      (!this.fGeografia() || f.geografia === this.fGeografia());
  }

  /** Potreros con los filtros aplicados. */
  lista = computed(() => this.potreros().filter(p =>
    this.fincaPasa(p.finca) &&
    (!this.fEstado() || p.estado === this.fEstado()) &&
    (!this.fPasto() || p.pasto === this.fPasto()) &&
    (!this.fAgua() || p.agua === this.fAgua())
  ));
  /** Fincas que pasan los filtros de ubicación/propietario pero no tienen potreros. */
  fincasSinPotreros = computed(() => {
    const con = new Set(this.potrerosApi().map(p => Number(p.id_finca)));
    return this.fincas().filter(f => this.fincaPasa(f) && !con.has(Number(f.id_finca)));
  });
  potrerosApiVacio = computed(() => !this.potrerosApi().length);
  private idsFincasVista = computed(() => new Set(this.lista().map(p => Number(p.finca.id_finca))));

  // ---------- Pastillas ----------
  kpis = computed(() => {
    const l = this.lista();
    const ha = l.reduce((s, p) => s + p.hectareas, 0);
    const cuenta = (e: Estado) => l.filter(p => p.estado === e);
    const ua = l.reduce((s, p) => s + p.ua, 0);
    const capacidad = l.reduce((s, p) => s + p.capacidad, 0);
    const ids = this.idsFincasVista();
    const fu = this.fuentes().filter(f => ids.has(Number(f.id_finca)));
    const prod = this.produccion().filter(x => ids.has(Number(x.id_finca)));
    const sinPotreroCab = this.resesApi().filter(r => r.id_potrero == null && ids.has(Number(r.id_finca))).reduce((s, r) => s + r.cabezas, 0);
    const haDe = (e: Estado) => cuenta(e).reduce((s, p) => s + p.hectareas, 0);
    return {
      potreros: l.length, fincas: ids.size, ha, haProm: l.length ? ha / l.length : 0,
      produccion: cuenta('produccion').length, haProduccion: haDe('produccion'),
      alquiler: cuenta('alquiler').length, haAlquiler: haDe('alquiler'),
      descanso: cuenta('descanso').length, listos: cuenta('listo').length, sinRegistro: cuenta('sin').length,
      cabezas: l.reduce((s, p) => s + p.cabezas, 0), hembras: l.reduce((s, p) => s + p.hembras, 0), machos: l.reduce((s, p) => s + p.machos, 0),
      terceros: l.reduce((s, p) => s + p.terceros, 0), sinPotreroCab,
      ua, capacidad, uso: capacidad ? (ua / capacidad) * 100 : 0, cargaHa: ha ? ua / ha : 0,
      fuentes: fu.length, permanentes: fu.filter(f => f.permanente).length,
      conAgua: l.filter(p => p.agua !== 'sin').length, sinAgua: l.filter(p => p.agua === 'sin').length,
      valorProd: prod.reduce((s, x) => s + x.valor, 0), valorHa: ha ? prod.reduce((s, x) => s + x.valor, 0) / ha : 0,
      sobrecarga: l.filter(p => p.capacidad && p.uso > 100).length,
      demo: this.resesApi().filter(r => ids.has(Number(r.id_finca))).reduce((s, r) => s + r.demo, 0) + prod.reduce((s, x) => s + x.demo, 0)
    };
  });

  // ---------- Gráficos ----------
  porEstado = computed<Barra[]>(() => {
    const l = this.lista();
    const max = Math.max(1, ...ESTADOS.map(e => l.filter(p => p.estado === e.clave).length));
    return ESTADOS.map(e => {
      const ps = l.filter(p => p.estado === e.clave);
      const ha = ps.reduce((s, p) => s + p.hectareas, 0);
      return { etiqueta: e.texto, valor: ps.length, pct: (ps.length / max) * 100, texto: `${ps.length}`, sub: `${this.num(ha)} ha`, color: e.color, clave: e.clave } as Barra & { clave: Estado };
    });
  });
  /** Barra apilada de hectáreas por estado. */
  haPorEstado = computed(() => {
    const total = this.kpis().ha || 1;
    return ESTADOS.map(e => ({ ...e, ha: this.lista().filter(p => p.estado === e.clave).reduce((s, p) => s + p.hectareas, 0) }))
      .map(x => ({ ...x, pct: (x.ha / total) * 100 })).filter(x => x.ha > 0);
  });

  porPasto = computed<Barra[]>(() => this.agrupar(this.lista(), p => p.pasto, p => p.hectareas,
    (v, ps) => `${this.num(v)} ha`, ps => `${ps.length} potrero(s) · cap. ${this.num(ps.reduce((s, p) => s + p.capacidad, 0))} UA`));
  porGeografia = computed<Barra[]>(() => this.agrupar(this.lista(), p => p.finca.geografia, p => p.hectareas,
    v => `${this.num(v)} ha`, ps => `${ps.length} potrero(s) · ${new Set(ps.map(p => p.finca.id_finca)).size} finca(s)`));
  porSector = computed<Barra[]>(() => this.agrupar(this.lista(), p => p.finca[this.nivel()], p => p.hectareas,
    v => `${this.num(v)} ha`, ps => `${ps.length} potrero(s) · ${ps.reduce((s, p) => s + p.cabezas, 0)} cab.`));

  ganPorCategoria = computed<Barra[]>(() => {
    const ids = new Set(this.lista().map(p => Number(p.id_potrero)));
    const m = new Map<string, number>();
    for (const r of this.resesApi()) {
      if (r.id_potrero == null || !ids.has(Number(r.id_potrero))) continue;
      const k = CATEGORIAS[r.categoria || ''] || (r.sexo === 'H' ? 'Hembra sin categoría' : 'Macho sin categoría');
      m.set(k, (m.get(k) || 0) + r.cabezas);
    }
    const max = Math.max(1, ...m.values());
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ etiqueta: k, valor: v, pct: (v / max) * 100, texto: `${v} cab.` }));
  });
  ganPorPotrero = computed<Barra[]>(() => {
    const l = this.lista().filter(p => p.cabezas > 0).sort((a, b) => b.cabezas - a.cabezas).slice(0, 15);
    const max = Math.max(1, ...l.map(p => p.cabezas));
    return l.map(p => ({
      etiqueta: `${p.nombre} · ${p.finca.nombre_finca}`, valor: p.cabezas, pct: (p.cabezas / max) * 100,
      texto: `${p.cabezas} cab.`, sub: `${p.hembras} H · ${p.machos} M${p.terceros ? ` · ${p.terceros} terceros` : ''}`,
      partes: [{ pct: (p.hembras / max) * 100, clase: 'h' }, { pct: (p.machos / max) * 100, clase: 'm' }]
    }));
  });
  /** Carga actual frente a la capacidad del pasto (UA). */
  carga = computed(() => this.lista().filter(p => p.cabezas > 0 && p.capacidad > 0)
    .sort((a, b) => b.uso - a.uso).slice(0, 15)
    .map(p => ({
      etiqueta: `${p.nombre} · ${p.finca.nombre_finca}`, uso: p.uso, pct: Math.min(100, p.uso / 1.5),
      tope: 100 / 1.5, texto: `${this.num(p.ua)} / ${this.num(p.capacidad)} UA`,
      nivel: p.uso > 100 ? 'critico' : p.uso >= 80 ? 'alerta' : 'bien'
    })));
  descansos = computed(() => this.lista().filter(p => p.estado === 'descanso' || p.estado === 'listo')
    .sort((a, b) => a.avance - b.avance || a.dias - b.dias).slice(0, 15)
    .map(p => ({ etiqueta: `${p.nombre} · ${p.finca.nombre_finca}`, pct: Math.min(100, p.avance), listo: p.estado === 'listo', texto: p.detalle })));

  aguaPorTipo = computed<Barra[]>(() => {
    const ids = this.idsFincasVista();
    const m = new Map<string, { p: number; t: number }>();
    for (const f of this.fuentes()) {
      if (!ids.has(Number(f.id_finca))) continue;
      const k = TIPOS_FUENTE[f.tipo] || f.tipo;
      const x = m.get(k) || { p: 0, t: 0 };
      if (f.permanente) x.p++; else x.t++;
      m.set(k, x);
    }
    const max = Math.max(1, ...[...m.values()].map(x => x.p + x.t));
    return [...m.entries()].sort((a, b) => (b[1].p + b[1].t) - (a[1].p + a[1].t)).map(([k, x]) => ({
      etiqueta: k, valor: x.p + x.t, pct: ((x.p + x.t) / max) * 100, texto: `${x.p + x.t}`, sub: `${x.p} perm. · ${x.t} invierno`,
      partes: [{ pct: (x.p / max) * 100, clase: 'perm' }, { pct: (x.t / max) * 100, clase: 'temp' }]
    }));
  });
  aguaPotreros = computed(() => {
    const l = this.lista();
    return [
      { texto: 'Con agua permanente', n: l.filter(p => p.agua === 'perm').length, clase: 'perm' },
      { texto: 'Solo agua de invierno', n: l.filter(p => p.agua === 'temp').length, clase: 'temp' },
      { texto: 'Sin fuente registrada', n: l.filter(p => p.agua === 'sin').length, clase: 'sin' }
    ];
  });

  produccionPorProducto = computed<Barra[]>(() => {
    const ids = this.idsFincasVista();
    const m = new Map<string, { valor: number; cant: number; unidad: string }>();
    for (const x of this.produccion()) {
      if (!ids.has(Number(x.id_finca))) continue;
      const k = x.producto;
      const it = m.get(k) || { valor: 0, cant: 0, unidad: x.unidad };
      it.valor += x.valor; it.cant += x.cantidad;
      m.set(k, it);
    }
    const max = Math.max(1, ...[...m.values()].map(x => x.valor));
    return [...m.entries()].sort((a, b) => b[1].valor - a[1].valor).map(([k, x]) => ({
      etiqueta: k, valor: x.valor, pct: (x.valor / max) * 100, texto: `B/. ${this.dinero(x.valor)}`, sub: `${this.num(x.cant)} ${x.unidad}`.trim()
    }));
  });
  produccionPorFinca = computed<Barra[]>(() => {
    const m = new Map<number, { nombre: string; valor: number; ha: number }>();
    for (const p of this.lista()) {
      const x = m.get(Number(p.finca.id_finca)) || { nombre: p.finca.nombre_finca, valor: 0, ha: 0 };
      x.valor += p.prodValor; x.ha += p.hectareas;
      m.set(Number(p.finca.id_finca), x);
    }
    const l = [...m.values()].filter(x => x.valor > 0).sort((a, b) => b.valor - a.valor);
    const max = Math.max(1, ...l.map(x => x.valor));
    return l.map(x => ({ etiqueta: x.nombre, valor: x.valor, pct: (x.valor / max) * 100, texto: `B/. ${this.dinero(x.valor)}`, sub: `B/. ${this.dinero(x.ha ? x.valor / x.ha : 0)} por ha de potrero` }));
  });

  // ---------- Uso mensual (% de hectáreas ocupadas) ----------
  private meses = computed(() => {
    const [dy, dm] = (this.desde() || this.hoy).slice(0, 7).split('-').map(Number);
    const [hy, hm] = (this.hasta() || this.hoy).slice(0, 7).split('-').map(Number);
    const l: string[] = [];
    let y = dy, m = dm;
    while ((y < hy || (y === hy && m <= hm)) && l.length < 60) { l.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
    return l;
  });
  usoMensual = computed(() => {
    const l = this.lista();
    const ha = new Map(l.map(p => [Number(p.id_potrero), p.hectareas]));
    const haTotal = l.reduce((s, p) => s + p.hectareas, 0);
    const ocup = this.ocupaciones().filter(o => ha.has(Number(o.id_potrero)));
    return this.meses().map(mes => {
      const [y, m] = mes.split('-').map(Number);
      const ini = `${mes}-01`;
      const diasMes = new Date(y, m, 0).getDate();
      const finMes = `${mes}-${String(diasMes).padStart(2, '0')}`;
      const fin = finMes > this.hoy ? this.hoy : finMes;
      const dias = fin >= ini ? diasEntre(ini, fin) + 1 : 0;
      let haDias = 0;
      for (const o of ocup) {
        const a = o.entrada > ini ? o.entrada : ini;
        const b = (o.salida || this.hoy) < fin ? (o.salida || this.hoy) : fin;
        if (b >= a) haDias += (ha.get(Number(o.id_potrero)) || 0) * (diasEntre(a, b) + 1);
      }
      const valor = haTotal && dias ? Math.min(100, (haDias / (haTotal * dias)) * 100) : 0;
      return { mes, etiqueta: `${MESES[m - 1]} ${String(y).slice(2)}`, valor, enCurso: mes === this.hoy.slice(0, 7) };
    });
  });
  hover = signal<number | null>(null);
  grafico = computed(() => {
    const serie = this.usoMensual();
    const W = 760, H = 220, IZQ = 40, DER = 10, ARR = 12, ABA = 28;
    const anchoArea = W - IZQ - DER, altoArea = H - ARR - ABA;
    const paso = anchoArea / Math.max(1, serie.length);
    const w = Math.max(3, Math.min(30, paso * 0.62));
    const ticks = [0, 25, 50, 75, 100].map(v => ({ valor: v, y: ARR + altoArea - (v / 100) * altoArea }));
    const cada = Math.max(1, Math.ceil(serie.length / 12));
    const barras = serie.map((s, i) => {
      const h = (s.valor / 100) * altoArea;
      const x = IZQ + i * paso + (paso - w) / 2;
      return { ...s, i, x, w, cx: x + w / 2, y: ARR + altoArea - h, h, d: this.barraVertical(x, ARR + altoArea - h, w, h), hitX: IZQ + i * paso, hitW: paso, mostrar: i % cada === 0 };
    });
    return { W, H, IZQ, DER, base: ARR + altoArea, ticks, barras, ARR };
  });
  promedioUso = computed(() => {
    const s = this.usoMensual().filter(x => !x.enCurso);
    return s.length ? s.reduce((a, x) => a + x.valor, 0) / s.length : 0;
  });

  // ---------- Tabla ----------
  readonly columnas: Columna[] = [
    { clave: 'finca', texto: 'Finca' }, { clave: 'nombre', texto: 'Potrero' }, { clave: 'pasto', texto: 'Pasto' },
    { clave: 'hectareas', texto: 'Ha', num: true }, { clave: 'estado', texto: 'Estado' }, { clave: 'detalle', texto: 'Detalle' },
    { clave: 'cabezas', texto: 'Cabezas', num: true }, { clave: 'ua', texto: 'UA', num: true }, { clave: 'capacidad', texto: 'Capacidad UA', num: true },
    { clave: 'uso', texto: 'Uso %', num: true }, { clave: 'terceros', texto: 'De terceros', num: true }, { clave: 'agua', texto: 'Agua' },
    { clave: 'geografia', texto: 'Geografía' }, { clave: 'sector', texto: 'Sector' }, { clave: 'diasOcupado', texto: 'Días ocupado', num: true },
    { clave: 'rotaciones', texto: 'Entradas', num: true }, { clave: 'prodValor', texto: 'Producción B/.', num: true }
  ];
  filtrosCol = signal<Record<string, string>>({});
  orden = signal<{ clave: string; asc: boolean }>({ clave: 'finca', asc: true });

  textoCelda(p: Potrero, clave: string): string {
    switch (clave) {
      case 'finca': return p.finca.nombre_finca;
      case 'hectareas': return this.num(p.hectareas);
      case 'estado': return ESTADOS.find(e => e.clave === p.estado)!.texto;
      case 'ua': return this.num(p.ua);
      case 'capacidad': return this.num(p.capacidad);
      case 'uso': return p.capacidad && p.cabezas ? `${Math.round(p.uso)} %` : '—';
      case 'agua': return p.agua === 'perm' ? 'Permanente' : p.agua === 'temp' ? 'Invierno' : 'Sin fuente';
      case 'geografia': return p.finca.geografia;
      case 'sector': return `${p.finca.provincia} / ${p.finca.distrito} / ${p.finca.corregimiento}`;
      case 'prodValor': return this.dinero(p.prodValor);
      default: return String((p as any)[clave] ?? '');
    }
  }
  private valorOrden(p: Potrero, clave: string): string | number {
    const c = this.columnas.find(x => x.clave === clave);
    if (c?.num) return Number((p as any)[clave]) || 0;
    return this.textoCelda(p, clave).toLowerCase();
  }
  tabla = computed(() => {
    const f = this.filtrosCol();
    const { clave, asc } = this.orden();
    return this.lista()
      .filter(p => Object.entries(f).every(([k, v]) => !v || this.textoCelda(p, k).toLowerCase().includes(v.toLowerCase())))
      .sort((a, b) => {
        const x = this.valorOrden(a, clave), y = this.valorOrden(b, clave);
        return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1);
      });
  });
  ordenar(clave: string): void {
    const o = this.orden();
    this.orden.set({ clave, asc: o.clave === clave ? !o.asc : true });
  }
  filtrarCol(clave: string, v: string): void { this.filtrosCol.set({ ...this.filtrosCol(), [clave]: v }); }
  colorEstado(e: Estado): string { return ESTADOS.find(x => x.clave === e)!.color; }

  // ---------- Mapa ----------
  private mapa?: L.Map;
  private capa?: L.LayerGroup;
  private encuadreClave = '';
  maximizado = signal(false);
  readonly gradienteCalor = GRADIENTE_CALOR;
  /** Vista del mapa: mapa de calor (por defecto) o polígonos por estado. */
  vistaMapa = signal<'calor' | 'potreros'>('calor');
  readonly medidasCalor = [
    { v: 'ha', t: 'Hectáreas' }, { v: 'cabezas', t: 'Ganado dentro (cabezas)' }, { v: 'ua', t: 'Carga (UA)' },
    { v: 'uso', t: 'Uso de capacidad (%)' }, { v: 'produccion', t: 'Producción (B/.)' }
  ] as const;
  medidaCalor = signal<'ha' | 'cabezas' | 'ua' | 'uso' | 'produccion'>('ha');
  private valorCalor(p: Potrero): number {
    switch (this.medidaCalor()) {
      case 'cabezas': return p.cabezas;
      case 'ua': return p.ua;
      case 'uso': return p.capacidad && p.cabezas ? p.uso : 0;
      case 'produccion': return p.prodValor;
      default: return p.hectareas;
    }
  }
  textoCalor(v: number, grupo = 1): string {
    switch (this.medidaCalor()) {
      case 'cabezas': return `${Math.round(v)} cab.`;
      case 'ua': return `${this.num(v)} UA`;
      case 'uso': return `${Math.round(v / grupo)} % uso`;
      case 'produccion': return `B/. ${this.dinero(v)}`;
      default: return `${this.num(v)} ha`;
    }
  }
  /** Un punto por potrero ubicado, con la medida elegida. */
  puntosCalor = computed(() => this.lista().filter(p => p.centro).map(p => ({ p, lat: p.centro![0], lng: p.centro![1], valor: this.valorCalor(p) }))
    .filter(x => x.valor > 0));
  /** Etiquetas fijas (nombre y estado) sobre cada potrero; se ocultan con el botón 🏷. */
  etiquetas = signal(localStorage.getItem('rpo_etiquetas') !== '0');
  alternarEtiquetas(): void {
    this.etiquetas.set(!this.etiquetas());
    localStorage.setItem('rpo_etiquetas', this.etiquetas() ? '1' : '0');
  }
  potreroElegido = signal<number | null>(null);
  @ViewChild('cajaMapa') cajaMapa?: ElementRef<HTMLElement>;
  @ViewChild('mapaPotreros') set elMapa(el: ElementRef<HTMLElement> | undefined) {
    if (el && !this.mapa) {
      const calles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap', maxZoom: 20, maxNativeZoom: 19 });
      const satelite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { attribution: '&copy; Esri', maxZoom: 20, maxNativeZoom: 18 });
      this.mapa = L.map(el.nativeElement, { layers: [satelite] }).setView(CENTRO_PANAMA, 7);
      this.mapa.attributionControl.setPrefix(false);
      L.control.layers({ '🛰️ Satélite': satelite, '🗺️ Calles': calles }).addTo(this.mapa);
      this.capa = L.layerGroup().addTo(this.mapa);
      this.mapa.on('zoomend', () => { if (this.vistaMapa() === 'calor') this.dibujarMapa(false); });
      setTimeout(() => { this.mapa?.invalidateSize(); this.dibujarMapa(true); }, 150);
    }
  }
  sinUbicacion = computed(() => this.lista().filter(p => !p.centro).length);

  constructor() {
    effect(() => {
      const l = this.lista();
      this.potreroElegido();
      this.etiquetas();
      this.vistaMapa();
      this.puntosCalor();
      const clave = l.map(p => p.id_potrero).join(',');
      const reencuadrar = clave !== this.encuadreClave;
      this.encuadreClave = clave;
      this.dibujarMapa(reencuadrar);
    });
  }

  private dibujarMapa(encuadrar: boolean): void {
    if (!this.mapa || !this.capa) return;
    this.capa.clearLayers();
    const l = this.lista();
    const limites: L.LatLngTuple[] = [];
    const elegido = this.potreroElegido();
    const fijas = this.etiquetas();
    if (this.vistaMapa() === 'calor') { this.dibujarCalor(encuadrar, fijas, elegido); return; }
    // Contorno de las fincas con potreros a la vista
    const fincas = new Map<number, Finca>();
    for (const p of l) fincas.set(Number(p.finca.id_finca), p.finca);
    for (const f of fincas.values()) {
      if (f.poli.length >= 3) {
        L.polygon(f.poli, { color: '#ffffff', weight: 2, dashArray: '6 4', fill: false, interactive: false }).addTo(this.capa);
        limites.push(...f.poli);
      }
    }
    // Potreros sin dibujo: un punto por finca con la cuenta por estado
    const sinDibujo = new Map<number, Potrero[]>();
    for (const p of l) {
      const color = this.colorEstado(p.estado);
      const pop = this.popup(p);
      if (p.poli.length >= 3) {
        const pol = L.polygon(p.poli, { color: p.id_potrero === elegido ? '#ffffff' : color, weight: p.id_potrero === elegido ? 4 : 2, fillColor: color, fillOpacity: 0.45 })
          .bindTooltip(this.etiqueta(p), fijas
            ? { permanent: true, direction: 'center', className: 'rpo-etiqueta', opacity: 1 }
            : { sticky: true })
          .bindPopup(pop)
          .on('click', () => this.potreroElegido.set(p.id_potrero));
        pol.addTo(this.capa);
        limites.push(...p.poli);
      } else if (p.centro) {
        const lst = sinDibujo.get(Number(p.finca.id_finca)) || [];
        lst.push(p); sinDibujo.set(Number(p.finca.id_finca), lst);
      }
    }
    for (const ps of sinDibujo.values()) {
      const c = ps[0].centro!;
      const principal = [...ESTADOS].sort((a, b) => ps.filter(p => p.estado === b.clave).length - ps.filter(p => p.estado === a.clave).length)[0];
      const html = `<b>${this.esc(ps[0].finca.nombre_finca)}</b><br><i>${ps.length} potrero(s) sin dibujo</i><br>` +
        ps.map(p => `<span style="color:${this.colorEstado(p.estado)}">●</span> ${this.esc(p.nombre)} · ${this.num(p.hectareas)} ha · ${this.esc(p.detalle)}`).join('<br>');
      L.circleMarker(c, { radius: 8 + Math.min(10, ps.length * 1.5), color: '#ffffff', weight: 2, fillColor: principal.color, fillOpacity: 0.9 })
        .bindTooltip(`<b>${this.esc(ps[0].finca.nombre_finca)}</b><span>${ps.length} potrero(s) sin dibujo</span>`,
          fijas ? { permanent: true, direction: 'top', offset: [0, -10], className: 'rpo-etiqueta', opacity: 1 } : {})
        .bindPopup(html).addTo(this.capa);
      limites.push(c);
    }
    // Fuentes de agua de esas fincas
    for (const f of this.fuentes()) {
      if (f.lat == null || f.lng == null || !fincas.has(Number(f.id_finca))) continue;
      L.marker([f.lat, f.lng], {
        icon: L.divIcon({ className: 'rpo-agua' + (f.permanente ? '' : ' temporal'), html: '💧', iconSize: [24, 24], iconAnchor: [12, 12] })
      }).bindTooltip(`${this.esc(TIPOS_FUENTE[f.tipo] || f.tipo)}${f.nombre ? ': ' + this.esc(f.nombre) : ''}${f.permanente ? '' : ' (invierno)'}`).addTo(this.capa);
      limites.push([f.lat, f.lng]);
    }
    if (encuadrar && limites.length) this.mapa.fitBounds(L.latLngBounds(limites), { padding: [30, 30], maxZoom: 16 });
  }
  /** Mapa de calor: un foco por potrero (o varios cercanos según el zoom). */
  private dibujarCalor(encuadrar: boolean, fijas: boolean, elegido: number | null): void {
    if (!this.mapa || !this.capa) return;
    const pts = this.puntosCalor();
    if (encuadrar && pts.length) this.mapa.fitBounds(L.latLngBounds(pts.map(x => [x.lat, x.lng] as L.LatLngTuple)), { padding: [50, 50], maxZoom: 16 });
    const focos = agruparPorZoom(this.mapa, pts);
    const max = Math.max(0, ...focos.map(f => this.medidaCalor() === 'uso' ? f.valor / f.miembros.length : f.valor));
    for (const f of focos) {
      const unico = f.miembros.length === 1 ? f.miembros[0].p : null;
      const valor = this.medidaCalor() === 'uso' ? f.valor / f.miembros.length : f.valor;
      const fincas = new Set(f.miembros.map(m => m.p.finca.nombre_finca));
      const titulo = unico ? this.esc(unico.nombre) : `${f.miembros.length} potreros`;
      const sub = unico ? this.esc(unico.finca.nombre_finca) : this.esc(fincas.size === 1 ? [...fincas][0] : `${fincas.size} fincas`);
      const etiqueta = `<strong class="tc-titulo">${titulo}</strong><span class="tc-prod">${sub}</span>` +
        (unico ? `<span class="tc-prod" style="color:${this.colorEstado(unico.estado)}">● ${this.esc(ESTADOS.find(e => e.clave === unico.estado)!.texto)}</span>` : '') +
        `<span class="tc-valor">${this.esc(this.textoCalor(this.medidaCalor() === 'uso' ? valor : f.valor))}</span>`;
      const detalle = unico ? this.popup(unico)
        : `<b>${f.miembros.length} potreros</b><br>${f.miembros.slice(0, 8).map(m => this.esc(m.p.nombre) + ' · ' + this.esc(this.textoCalor(m.valor))).join('<br>')}${f.miembros.length > 8 ? '<br>…' : ''}<br><i>Acerque el mapa para separarlos.</i>`;
      dibujarFoco(this.capa, [f.lat, f.lng], max ? valor / max : 0, etiqueta, detalle, !!unico && unico.id_potrero === elegido,
        () => {
          if (unico) this.potreroElegido.set(unico.id_potrero);
          else this.mapa?.setView([f.lat, f.lng], Math.min((this.mapa?.getZoom() || 7) + 2, 18));
        }, fijas);
    }
  }
  cambiarVista(v: 'calor' | 'potreros'): void { this.encuadreClave = ''; this.vistaMapa.set(v); }
  cambiarMedida(v: any): void { this.encuadreClave = ''; this.medidaCalor.set(v); }

  /** Etiqueta del potrero: nombre, estado corto y ganado. */
  private etiqueta(p: Potrero): string {
    const e = ESTADOS.find(x => x.clave === p.estado)!;
    const corto = p.estado === 'produccion' ? (p.tipoProduccion || 'Producción') : p.estado === 'alquiler' ? 'Alquiler'
      : p.estado === 'descanso' ? `Descanso ${p.avance} %` : p.estado === 'listo' ? 'Listo' : 'Sin registro';
    return `<b>${this.esc(p.nombre)}</b><span style="color:${e.color}">● ${this.esc(corto)}</span>` +
      (p.cabezas ? `<span>🐄 ${p.cabezas} · ${this.num(p.hectareas)} ha</span>` : `<span>${this.num(p.hectareas)} ha</span>`);
  }

  private popup(p: Potrero): string {
    return `<b>${this.esc(p.nombre)}</b> · ${this.esc(p.finca.nombre_finca)}<br>` +
      `${this.esc(p.pasto)} · ${this.num(p.hectareas)} ha<br>` +
      `<b style="color:${this.colorEstado(p.estado)}">${this.esc(ESTADOS.find(e => e.clave === p.estado)!.texto)}</b> · ${this.esc(p.detalle)}<br>` +
      (p.cabezas ? `🐄 ${p.cabezas} cab. (${p.hembras} H · ${p.machos} M) · ${this.num(p.ua)} / ${this.num(p.capacidad)} UA<br>` : '') +
      `💧 ${p.aguaDentro.length ? p.aguaDentro.map(f => this.esc(TIPOS_FUENTE[f.tipo] || f.tipo)).join(', ') : p.agua === 'sin' ? 'Sin fuente' : 'Agua de la finca'}`;
  }
  irAPotrero(p: Potrero): void {
    this.potreroElegido.set(p.id_potrero);
    if (!this.mapa) return;
    if (p.poli.length >= 3) this.mapa.fitBounds(L.latLngBounds(p.poli), { padding: [40, 40], maxZoom: 18 });
    else if (p.centro) this.mapa.setView(p.centro, 15);
    this.cajaMapa?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  verTodoMapa(): void { this.potreroElegido.set(null); this.dibujarMapa(true); }
  async alternarMaximizado(): Promise<void> {
    const caja = this.cajaMapa?.nativeElement;
    if (document.fullscreenElement) { await document.exitFullscreen().catch(() => {}); return; }
    if (!this.maximizado() && caja?.requestFullscreen) {
      try { await caja.requestFullscreen(); return; } catch { /* respaldo CSS */ }
    }
    this.maximizado.set(!this.maximizado());
    document.body.classList.toggle('pa-mapa-abierto', this.maximizado());
    setTimeout(() => this.mapa?.invalidateSize(), 120);
  }
  @HostListener('document:fullscreenchange')
  alCambiarPantallaCompleta(): void {
    this.maximizado.set(!!document.fullscreenElement);
    setTimeout(() => this.mapa?.invalidateSize(), 120);
  }
  @HostListener('document:keydown.escape')
  alEscape(): void {
    if (this.maximizado() && !document.fullscreenElement) {
      this.maximizado.set(false);
      document.body.classList.remove('pa-mapa-abierto');
      setTimeout(() => this.mapa?.invalidateSize(), 120);
    }
  }

  // ---------- Carga ----------
  ngOnInit(): void { this.aplicarPeriodo('12'); }
  ngOnDestroy(): void {
    document.body.classList.remove('pa-mapa-abierto');
    this.mapa?.remove();
  }

  aplicarPeriodo(v: string): void {
    this.periodo.set(v);
    if (v === 'custom') return;
    const d = new Date();
    const ini = new Date(d.getFullYear(), d.getMonth() - (Number(v) - 1), 1);
    this.desde.set(`${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, '0')}-01`);
    this.hasta.set(this.hoy);
    this.cargar();
  }
  cambiarFechas(c: 'desde' | 'hasta', v: string): void {
    (c === 'desde' ? this.desde : this.hasta).set(v);
    this.periodo.set('custom');
    if (this.desde() && this.hasta() && this.desde() <= this.hasta()) this.cargar();
  }
  cambiarCapitulo(v: string): void { this.fCapitulo.set(v); this.cargar(); }
  cambiarPropietario(v: string): void { this.fPropietario.set(v); this.fFinca.set(''); }
  cambiarProvincia(v: string): void { this.fProvincia.set(v); this.fDistrito.set(''); this.fCorregimiento.set(''); }
  cambiarDistrito(v: string): void { this.fDistrito.set(v); this.fCorregimiento.set(''); }
  alternarEstado(e: string): void { this.fEstado.set(this.fEstado() === e ? '' : e); }
  limpiar(): void {
    for (const s of [this.fPropietario, this.fFinca, this.fProvincia, this.fDistrito, this.fCorregimiento, this.fEstado, this.fPasto, this.fGeografia, this.fAgua]) s.set('');
    this.filtrosCol.set({});
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      const q = new URLSearchParams({ desde: this.desde(), hasta: this.hasta() });
      if (this.fCapitulo()) q.set('capitulo', this.fCapitulo());
      const token = localStorage.getItem('agro_session_token');
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const r = await fetch(`${this.api}/reportes/potreros?${q}`, { headers });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'No se pudo cargar el informe.');
      this.modo.set(d.modo || 'propio');
      if (d.capitulos?.length) this.capitulos.set(d.capitulos);
      this.fincasApi.set(d.fincas || []);
      this.potrerosApi.set(d.potreros || []);
      this.resesApi.set(d.reses || []);
      this.ocupaciones.set(d.ocupaciones || []);
      this.fuentes.set(d.fuentes || []);
      this.produccion.set(d.produccion || []);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión');
    } finally {
      this.cargando.set(false);
    }
  }

  exportar(): void {
    const enc = this.columnas.map(c => c.texto);
    const filas = this.tabla().map(p => this.columnas.map(c => this.textoCelda(p, c.clave)));
    const csv = [enc, ...filas].map(f => f.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `informe-potreros-${this.hoy}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- PDF ----------
  generandoPdf = signal(false);
  alcanceTexto = computed(() => this.modo() === 'global'
    ? (this.fCapitulo() ? (this.capitulos().find(c => String(c.id_capitulo) === this.fCapitulo())?.nombre_capitulo || 'Capítulo') : 'Todos los capítulos')
    : this.modo() === 'propio' ? 'Mis potreros' : 'Potreros del capítulo');

  async imprimirPdf(): Promise<void> {
    this.generandoPdf.set(true);
    try {
      const k = this.kpis();
      const fecha = (iso: string) => iso ? iso.split('-').reverse().join('/') : '';
      const nombreDe = (v: string, l: { v: string; t: string }[]) => l.find(x => x.v === v)?.t || v;
      const filtros = [
        { etiqueta: 'Período', valor: `${fecha(this.desde())} al ${fecha(this.hasta())}` },
        { etiqueta: 'Alcance', valor: this.alcanceTexto() },
        ...(this.modo() !== 'propio' ? [{ etiqueta: 'Propietario', valor: this.fPropietario() ? nombreDe(this.fPropietario(), this.propietarios()) : 'Todos' }] : []),
        { etiqueta: 'Finca', valor: this.fFinca() ? nombreDe(this.fFinca(), this.opcionesFinca()) : 'Todas' },
        { etiqueta: 'Provincia', valor: this.fProvincia() || 'Todas' },
        { etiqueta: 'Distrito', valor: this.fDistrito() || 'Todos' },
        { etiqueta: 'Corregimiento', valor: this.fCorregimiento() || 'Todos' },
        { etiqueta: 'Estado', valor: this.fEstado() ? ESTADOS.find(e => e.clave === this.fEstado())!.texto : 'Todos' },
        { etiqueta: 'Pasto', valor: this.fPasto() || 'Todos' },
        { etiqueta: 'Geografía', valor: this.fGeografia() || 'Todas' },
        { etiqueta: 'Agua', valor: this.fAgua() === 'perm' ? 'Permanente' : this.fAgua() === 'temp' ? 'Solo invierno' : this.fAgua() === 'sin' ? 'Sin fuente' : 'Todas' }
      ];
      const pasto = this.porPasto()[0], geo = this.porGeografia()[0], sector = this.porSector()[0];
      const resumen = [
        `${k.potreros} potrero(s) en ${k.fincas} finca(s), con ${this.num(k.ha)} ha (promedio ${this.num(k.haProm)} ha por potrero).`,
        `Estado: ${k.produccion} en producción (${this.num(k.haProduccion)} ha), ${k.alquiler} en alquiler, ${k.descanso} en descanso, ${k.listos} listos para pastoreo y ${k.sinRegistro} sin registro.`,
        `Ganado dentro: ${k.cabezas} cabezas (${k.hembras} hembras y ${k.machos} machos)${k.terceros ? `, ${k.terceros} de terceros` : ''}; ${this.num(k.ua)} UA frente a una capacidad de ${this.num(k.capacidad)} UA (${Math.round(k.uso)} % de uso, ${this.num(k.cargaHa)} UA/ha).`,
        ...(k.sobrecarga ? [`${k.sobrecarga} potrero(s) superan la capacidad de su pasto.`] : []),
        ...(k.sinPotreroCab ? [`${k.sinPotreroCab} cabeza(s) en estas fincas no tienen potrero asignado.`] : []),
        `Agua: ${k.fuentes} fuente(s) (${k.permanentes} permanentes); ${k.sinAgua} potrero(s) sin fuente registrada.`,
        `Uso promedio del período: ${Math.round(this.promedioUso())} % de las hectáreas ocupadas.`,
        ...(k.valorProd ? [`Producción de las fincas en el período: B/. ${this.dinero(k.valorProd)} (B/. ${this.dinero(k.valorHa)} por ha de potrero).`] : []),
        ...(pasto ? [`Pasto principal: ${pasto.etiqueta} (${pasto.texto}).`] : []),
        ...(geo ? [`Geografía predominante: ${geo.etiqueta} (${geo.texto}).`] : []),
        ...(sector ? [`Sector con más hectáreas (${this.nombresNivel[this.nivel()].toLowerCase()}): ${sector.etiqueta} (${sector.texto}).`] : [])
      ];
      const { mapaPotrerosPng, mapaCalorPng } = await import('../../core/geo/mapa-estatico.util');
      const l = this.lista();
      const sinDibujo = new Map<number, Potrero>();
      for (const p of l) if (p.poli.length < 3 && p.centro) sinDibujo.set(Number(p.finca.id_finca), p);
      const ids = this.idsFincasVista();
      const calor = this.vistaMapa() === 'calor';
      const medidaTxt = this.medidasCalor.find(m => m.v === this.medidaCalor())!.t;
      const imagen = calor
        ? await mapaCalorPng(this.puntosCalor().map(x => ({ lat: x.lat, lng: x.lng, valor: x.valor, nombre: x.p.nombre, texto: this.textoCalor(x.valor) })), 1100, 640, 'potreros', this.etiquetas())
        : await mapaPotrerosPng(
        l.filter(p => p.poli.length >= 3).map(p => ({ puntos: p.poli, color: this.colorEstado(p.estado), nombre: p.nombre })),
        [...sinDibujo.values()].map(p => ({ lat: p.centro![0], lng: p.centro![1], color: this.colorEstado(p.estado), nombre: p.finca.nombre_finca })),
        this.fuentes().filter(f => f.lat != null && f.lng != null && ids.has(Number(f.id_finca))).map(f => ({ lat: f.lat!, lng: f.lng!, permanente: f.permanente })),
        ESTADOS.filter(e => l.some(p => p.estado === e.clave)).map(e => ({ color: e.color, texto: e.texto })),
        this.etiquetas()
      );
      const { verInformePotreros } = await import('../../core/pdf/reporte-potreros-pdf');
      await verInformePotreros({
        alcance: this.alcanceTexto(), filtros, resumen,
        kpis: [
          { etiqueta: 'Potreros', valor: String(k.potreros), sub: `${k.fincas} finca(s) · ${this.num(k.ha)} ha`, color: '#0F766E' },
          { etiqueta: 'En producción', valor: String(k.produccion), sub: `${k.alquiler} en alquiler` },
          { etiqueta: 'Descanso / listos', valor: `${k.descanso} / ${k.listos}`, sub: `${k.sinRegistro} sin registro` },
          { etiqueta: 'Ganado dentro', valor: `${k.cabezas} cab.`, sub: `${this.num(k.ua)} UA` },
          { etiqueta: 'Uso de capacidad', valor: `${Math.round(k.uso)} %`, sub: `${this.num(k.cargaHa)} UA/ha`, color: k.uso > 100 ? '#c00000' : undefined },
          { etiqueta: 'Fuentes de agua', valor: String(k.fuentes), sub: `${k.permanentes} permanentes` }
        ],
        estados: this.haPorEstado().map(e => ({ texto: e.texto, color: e.color, ha: e.ha, pct: e.pct, n: this.lista().filter(p => p.estado === e.clave).length })),
        uso: this.usoMensual().map(s => ({ etiqueta: s.etiqueta, valor: s.valor, enCurso: s.enCurso })),
        graficos: [
          { titulo: 'Hectáreas por tipo de pasto', sub: 'ha · potreros y capacidad (UA)', barras: this.porPasto() },
          { titulo: 'Ganado dentro por categoría', sub: 'cabezas en los potreros', barras: this.ganPorCategoria() },
          { titulo: 'Carga animal frente a la capacidad', sub: 'UA actual / capacidad del pasto (100 % = capacidad)', barras: this.carga().map(c => ({ etiqueta: c.etiqueta, pct: c.pct, texto: `${this.textoUso(c.uso)} · ${c.texto}`, color: c.nivel === 'critico' ? '#dc3c3d' : c.nivel === 'alerta' ? '#d28e05' : '#0aac23' })) },
          { titulo: 'Descanso de potreros', sub: 'avance del descanso que pide el pasto', barras: this.descansos().map(d => ({ etiqueta: d.etiqueta, pct: d.pct, texto: d.texto, color: d.listo ? '#00b894' : '#f2a600' })) },
          { titulo: 'Fuentes hídricas por tipo', sub: 'cantidad · permanentes e invierno', barras: this.aguaPorTipo() },
          { titulo: 'Hectáreas por geografía', sub: 'tipo de geografía de la finca', barras: this.porGeografia() },
          { titulo: `Hectáreas por sector · ${this.nombresNivel[this.nivel()]}`, sub: 'ubicación de la finca', barras: this.porSector() },
          { titulo: 'Producción por producto', sub: 'valor estimado en el período', barras: this.produccionPorProducto() }
        ],
        mapa: {
          imagen, sinUbicacion: this.sinUbicacion(),
          titulo: calor ? `Mapa de calor · ${medidaTxt}` : 'Distribución geográfica de los potreros',
          nota: calor
            ? `Cada foco es un potrero (o varios cercanos); el color y el tamaño crecen con ${medidaTxt.toLowerCase()}.`
            : 'Polígonos: potreros dibujados, del color de su estado. Círculos: fincas con potreros sin dibujo. Gotas: fuentes de agua.'
        },
        columnas: this.columnas.map(c => ({ texto: c.texto, num: c.num })),
        filas: this.tabla().map(p => this.columnas.map(c => this.textoCelda(p, c.clave))),
        demo: k.demo
      });
    } catch (e: any) {
      avisar(e.message || 'No se pudo generar el PDF.', 'error');
    } finally {
      this.generandoPdf.set(false);
    }
  }

  // ---------- Utilidades ----------
  textoUso(v: number): string { return `${Math.round(v)} %`; }
  private agrupar(l: Potrero[], clave: (p: Potrero) => string, medida: (p: Potrero) => number,
    texto: (v: number, ps: Potrero[]) => string, sub: (ps: Potrero[]) => string): Barra[] {
    const m = new Map<string, Potrero[]>();
    for (const p of l) { const k = clave(p) || '—'; const x = m.get(k) || []; x.push(p); m.set(k, x); }
    const filas = [...m.entries()].map(([k, ps]) => ({ k, ps, v: ps.reduce((s, p) => s + medida(p), 0) })).sort((a, b) => b.v - a.v);
    const max = Math.max(0.0001, ...filas.map(f => f.v));
    return filas.map(f => ({ etiqueta: f.k, valor: f.v, pct: (f.v / max) * 100, texto: texto(f.v, f.ps), sub: sub(f.ps) }));
  }
  private unicos(v: string[]): string[] { return [...new Set(v.filter(Boolean))].sort((a, b) => a.localeCompare(b)); }
  private unicosPor(v: { v: string; t: string }[]): { v: string; t: string }[] {
    const m = new Map(v.map(x => [x.v, x]));
    return [...m.values()].sort((a, b) => a.t.localeCompare(b.t));
  }
  private barraVertical(x: number, y: number, w: number, h: number): string {
    if (h <= 0) return '';
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
  }
  private esc(t: string): string {
    return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }
  num(v: number): string { return new Intl.NumberFormat('es-PA', { maximumFractionDigits: 1 }).format(v || 0); }
  dinero(v: number): string { return new Intl.NumberFormat('es-PA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v || 0); }
}
