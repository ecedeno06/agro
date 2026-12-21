import { Injectable, computed, signal } from '@angular/core';
import { environment } from '../../../environments/environment';

export type AmbitoGasto = 'res' | 'produccion' | 'cerdo' | 'ave';
export type GrupoGasto = 'alimento' | 'salud' | 'transporte' | 'labores' | 'insumos' | 'otro';

export interface TipoGasto {
  ambito: AmbitoGasto;
  codigo: string;
  nombre: string;
  icono: string | null;
  grupo: GrupoGasto;
  unidad_sugerida: string | null;
  reparto_sugerido: 'iguales' | 'peso' | 'ua' | null;
  usa_jornales: boolean;
  activo: boolean;
}

/** Copia de la carga inicial del servidor: se usa mientras llega el catálogo o si no se pudo leer. */
const RESPALDO: TipoGasto[] = ([
  ['res', 'vacuna', 'Vacuna', '💉', 'salud', 'dosis', 'iguales'],
  ['res', 'vitamina', 'Vitamina', '🧪', 'salud', 'dosis', 'iguales'],
  ['res', 'desparasitante', 'Desparasitante', '🪱', 'salud', 'dosis', 'iguales'],
  ['res', 'medicamento', 'Medicamento', '💊', 'salud', 'dosis', 'iguales'],
  ['res', 'veterinario', 'Veterinario', '🩺', 'salud', null, 'iguales'],
  ['res', 'alimento', 'Alimento', '🌾', 'alimento', 'kg', 'peso'],
  ['res', 'suplemento', 'Suplemento / Sal', '🧂', 'alimento', 'kg', 'peso'],
  ['res', 'inseminacion', 'Inseminación', '🧬', 'salud', null, 'iguales'],
  ['res', 'transporte', 'Transporte', '🚚', 'transporte', null, 'iguales'],
  ['res', 'alquiler', 'Alquiler de pasto', '🏷️', 'otro', null, 'iguales'],
  ['res', 'otro', 'Otro', '📦', 'otro', null, 'iguales'],
  ['produccion', 'terreno', 'Preparación del terreno', '🚜', 'labores'],
  ['produccion', 'semilla', 'Semilla o plantones', '🌱', 'insumos'],
  ['produccion', 'siembra', 'Siembra', '🌾', 'labores'],
  ['produccion', 'abono', 'Abono o fertilizante', '🧪', 'insumos'],
  ['produccion', 'fumigacion', 'Fumigación', '💨', 'insumos'],
  ['produccion', 'riego', 'Riego', '💧', 'labores'],
  ['produccion', 'maleza', 'Control de maleza', '🌿', 'labores'],
  ['produccion', 'cultivo', 'Labores de cultivo', '🧤', 'labores'],
  ['produccion', 'cosecha', 'Cosecha', '🧺', 'labores'],
  ['produccion', 'mano_obra', 'Mano de obra (general)', '👷', 'labores'],
  ['produccion', 'maquinaria', 'Maquinaria y combustible', '⛽', 'insumos'],
  ['produccion', 'alquiler', 'Alquiler de tierra', '🏷️', 'otro'],
  ['produccion', 'alimento', 'Alimento, sal y melaza', '🌽', 'alimento'],
  ['produccion', 'medicina', 'Medicinas y veterinario', '💉', 'salud'],
  ['produccion', 'ordeno', 'Ordeño', '🥛', 'labores'],
  ['produccion', 'otro', 'Otro', '📌', 'otro'],
  ['cerdo', 'alimento', 'Alimento', '🌽', 'alimento', 'sacos'],
  ['cerdo', 'medicina', 'Vacunas y medicinas', '💉', 'salud', 'dosis'],
  ['cerdo', 'veterinario', 'Veterinario', '🩺', 'salud'],
  ['cerdo', 'mano_obra', 'Mano de obra', '👷', 'labores'],
  ['cerdo', 'transporte', 'Transporte', '🚚', 'transporte'],
  ['cerdo', 'instalaciones', 'Instalaciones y equipo', '🏗️', 'insumos'],
  ['cerdo', 'servicios', 'Servicios y mantenimiento', '🔧', 'insumos'],
  ['cerdo', 'otro', 'Otro', '📦', 'otro'],
  ['ave', 'alimento', 'Alimento', '🌽', 'alimento', 'sacos'],
  ['ave', 'cama', 'Cama o viruta', '🪵', 'insumos', 'sacos'],
  ['ave', 'gas', 'Gas y calefacción', '🔥', 'insumos'],
  ['ave', 'medicina', 'Vacunas y medicinas', '💉', 'salud', 'dosis'],
  ['ave', 'servicios', 'Luz y agua', '💡', 'insumos'],
  ['ave', 'mano_obra', 'Mano de obra', '👷', 'labores'],
  ['ave', 'matanza', 'Matanza y pelado', '🔪', 'labores'],
  ['ave', 'transporte', 'Transporte', '🚚', 'transporte'],
  ['ave', 'otro', 'Otro', '📦', 'otro']
] as any[]).map(([ambito, codigo, nombre, icono, grupo, unidad, reparto]) => ({
  ambito, codigo, nombre, icono, grupo, unidad_sugerida: unidad ?? null, reparto_sugerido: reparto ?? null,
  usa_jornales: codigo === 'mano_obra' && ambito === 'produccion', activo: true
}));

/**
 * Catálogo de tipos de gasto (lo administra el superadmin en Configuración › Tipos de gasto).
 * Se lee una vez por sesión (activos e inactivos: los inactivos solo para mostrar gastos viejos).
 */
@Injectable({ providedIn: 'root' })
export class TiposGastoService {
  private readonly lista = signal<TipoGasto[]>(RESPALDO);
  private carga: Promise<void> | null = null;
  private cargadoEn = 0;

  readonly todos = computed(() => this.lista());

  /** Lee el catálogo del servidor (una vez; se vuelve a leer pasados 10 minutos). */
  cargar(): Promise<void> {
    if (this.carga && Date.now() - this.cargadoEn < 10 * 60 * 1000) return this.carga;
    this.cargadoEn = Date.now();
    this.carga = (async () => {
      try {
        const token = localStorage.getItem('agro_session_token');
        const res = await fetch(`${environment.apiUrl}/tipos-gasto?todos=1`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store'
        });
        const data = await res.json().catch(() => null);
        if (res.ok && Array.isArray(data) && data.length) {
          this.lista.set(data.map((t: any) => ({
            ambito: t.ambito, codigo: t.codigo, nombre: t.nombre, icono: t.icono || null, grupo: t.grupo,
            unidad_sugerida: t.unidad_sugerida || null, reparto_sugerido: t.reparto_sugerido || null,
            usa_jornales: !!t.usa_jornales, activo: !!t.activo
          })));
        } else {
          this.carga = null;
        }
      } catch {
        this.carga = null; // se queda con el respaldo y lo intenta otra vez la próxima vez
      }
    })();
    return this.carga;
  }

  /** Tipos activos de un ámbito (para elegir), más el tipo `actual` si ya no está activo (al corregir un gasto). */
  activos(ambito: AmbitoGasto, actual?: string | null): TipoGasto[] {
    return this.lista().filter(t => t.ambito === ambito && (t.activo || (!!actual && t.codigo === actual)));
  }

  /** Un tipo por su código (activo o no). Si no existe, uno genérico con el código como nombre. */
  tipo(ambito: AmbitoGasto, codigo: string): TipoGasto {
    return this.lista().find(t => t.ambito === ambito && t.codigo === codigo) || {
      ambito, codigo, nombre: codigo, icono: '📦', grupo: 'otro', unidad_sugerida: null,
      reparto_sugerido: null, usa_jornales: false, activo: false
    };
  }
}
