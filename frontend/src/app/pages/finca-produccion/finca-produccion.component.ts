import { Component, Input, OnInit, OnChanges, SimpleChanges, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { confirmar } from '../../core/avisos/avisos';
import { ProductosVentaComponent } from './productos-venta.component';
import { GastosProduccionComponent } from './gastos-produccion.component';
import { esNombreLeche } from '../../core/utils/leche';

export interface FincaProductoItem {
  id: number;
  finca_id: number;
  categoria_producto: number | null;
  subproducto_id: number | null;
  producto_id: number | null;
  area_produccion: number | null;
  desde: string | null;
  hasta: string | null;
  precio: number;
  stock: number;
  activo: boolean;
  ver_mapa: boolean;
  creado_en?: string;
  actualizado_en?: string;
  nombre_categoria?: string;
  icono_categoria?: string;
  nombre_subproducto?: string;
  codigo_subproducto?: string;
  unidad?: string | null;
}

export interface CategoriaOption {
  id: number;
  nombre: string;
  icono: string | null;
  categoria_padre_id: number | null;
  activo: boolean;
}

export interface SubproductoOption {
  id: number;
  nombre: string;
  codigo: string | null;
}

@Component({
  selector: 'app-finca-produccion',
  standalone: true,
  imports: [CommonModule, FormsModule, ProductosVentaComponent, GastosProduccionComponent],
  templateUrl: './finca-produccion.component.html',
  styleUrls: ['./finca-produccion.component.scss']
})
export class FincaProduccionComponent implements OnInit, OnChanges {
  /** La leche se anota en «🥛 Mi Lechería» (el botón de la tarjeta lleva allá). */
  esLeche(item: { nombre_subproducto?: string; nombre_categoria?: string }): boolean {
    return esNombreLeche(item.nombre_subproducto || item.nombre_categoria);
  }
  @Input() idFinca!: number;
  @Input() readOnly: boolean = false;

  private readonly apiBaseUrl = environment.apiUrl;

  readonly producciones = signal<FincaProductoItem[]>([]);
  readonly categorias = signal<CategoriaOption[]>([]);
  readonly subproductos = signal<SubproductoOption[]>([]);

  readonly tamanoFinca = signal<number>(0);
  readonly areaUsadaTotal = signal<number>(0);
  readonly areaDisponible = signal<number>(0);

  readonly loading = signal(false);
  readonly loadingSubproductos = signal(false);
  readonly errorMsg = signal('');
  readonly successMsg = signal('');

  // Formulario
  readonly showForm = signal(false);
  readonly editingId = signal<number | null>(null);

  readonly formCategoriaId = signal<number | null>(null);
  readonly formSubproductoId = signal<number | null>(null);
  readonly formAreaProduccion = signal<number | null>(null);
  readonly formDesde = signal<string>('');
  readonly formHasta = signal<string>('');
  readonly formActivo = signal<boolean>(true);
  readonly formVerMapa = signal<boolean>(false);

  ngOnInit(): void {
    this.cargarDatos();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['idFinca'] && !changes['idFinca'].firstChange) {
      this.cargarDatos();
    }
  }

  getAuthHeaders(): HeadersInit {
    const token = localStorage.getItem('agro_session_token');
    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    };
  }

  async cargarDatos(): Promise<void> {
    if (!this.idFinca) return;
    try {
      this.loading.set(true);
      this.errorMsg.set('');

      await Promise.all([
        this.cargarProduccionesDeFinca(),
        this.cargarCategorias()
      ]);
    } catch (error: any) {
      console.error('Error al cargar datos de producción de la finca:', error);
      this.errorMsg.set('Error de conexión al cargar producciones de la finca.');
    } finally {
      this.loading.set(false);
    }
  }

  async cargarProduccionesDeFinca(): Promise<void> {
    const res = await fetch(`${this.apiBaseUrl}/fincas-productos?finca_id=${this.idFinca}`, {
      headers: this.getAuthHeaders()
    });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        this.tamanoFinca.set(data.tamanoFinca || 0);
        this.areaUsadaTotal.set(data.areaUsadaTotal || 0);
        this.areaDisponible.set(data.areaDisponible || 0);
        this.producciones.set(data.rows || []);
      } else {
        this.producciones.set(Array.isArray(data) ? data : []);
      }
    }
  }

  async cargarCategorias(): Promise<void> {
    // Lista de referencia (solo lectura, categorías activas): no exige el permiso
    // "ver" de Productos, así el asociado también puede elegir la categoría.
    const res = await fetch(`${this.apiBaseUrl}/categorias-producto/referencia`, {
      headers: this.getAuthHeaders()
    });
    if (res.ok) {
      const data: { id: number; nombre: string; icono: string | null }[] = await res.json();
      this.categorias.set(data.map(c => ({ ...c, id: Number(c.id), categoria_padre_id: null, activo: true })));
    } else {
      this.errorMsg.set('No se pudieron cargar las categorías de producción.');
    }
  }

  async onCategoriaChange(catId: number | null): Promise<void> {
    this.formCategoriaId.set(catId ? Number(catId) : null);
    this.formSubproductoId.set(null);
    this.subproductos.set([]);

    if (!catId) return;

    try {
      this.loadingSubproductos.set(true);
      const res = await fetch(`${this.apiBaseUrl}/catalogo-productos/referencia?categoria_id=${catId}`, {
        headers: this.getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        this.subproductos.set(data);
      }
    } catch (err) {
      console.error('Error al cargar subproductos de categoría:', err);
    } finally {
      this.loadingSubproductos.set(false);
    }
  }

  abrirNuevoForm(): void {
    this.editingId.set(null);
    this.formCategoriaId.set(null);
    this.formSubproductoId.set(null);
    this.formAreaProduccion.set(null);
    this.formDesde.set('');
    this.formHasta.set('');
    this.formActivo.set(true);
    this.formVerMapa.set(false);
    this.subproductos.set([]);
    this.errorMsg.set('');
    this.showForm.set(true);
  }

  async abrirEditarForm(item: FincaProductoItem): Promise<void> {
    this.editingId.set(item.id);
    this.formAreaProduccion.set(item.area_produccion);
    this.formDesde.set(item.desde ? item.desde.substring(0, 10) : '');
    this.formHasta.set(item.hasta ? item.hasta.substring(0, 10) : '');
    this.formActivo.set(item.activo);
    this.formVerMapa.set(!!item.ver_mapa);
    this.errorMsg.set('');

    const catId = item.categoria_producto ? Number(item.categoria_producto) : null;
    await this.onCategoriaChange(catId);
    this.formSubproductoId.set(item.subproducto_id || item.producto_id || null);
    this.showForm.set(true);
    this.irAlFormulario();
  }

  /** Lleva la vista al formulario de abajo («Agregar producción» / «Editar producción»). */
  irAlFormulario(): void {
    setTimeout(() => document.querySelector('.fp-der')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  cerrarForm(): void {
    // El formulario queda siempre a la vista: se limpia para una nueva producción.
    this.abrirNuevoForm();
    this.showForm.set(false);
  }

  /** Porcentaje del tamaño de la finca que está en producción (0-100). */
  porcentajeUso(): number {
    const t = this.tamanoFinca();
    return t > 0 ? Math.min(100, Math.round((this.areaUsadaTotal() / t) * 100)) : 0;
  }

  /** Cantidad de producciones activas. */
  activas(): number {
    return this.producciones().filter(p => p.activo).length;
  }

  async guardarProduccion(): Promise<void> {
    if (this.readOnly) return;

    const catId = this.formCategoriaId();
    const subId = this.formSubproductoId();

    if (!catId && !subId) {
      this.errorMsg.set('Debe seleccionar al menos el Tipo de Producción o Subcategoría.');
      return;
    }

    const nuevaAreaNum = this.formAreaProduccion() ? Number(this.formAreaProduccion()) : 0;
    if (this.formActivo() && nuevaAreaNum > 0 && this.tamanoFinca() > 0) {
      const editId = this.editingId();
      const areaUsadaOtros = this.producciones()
        .filter(p => p.activo && p.id !== editId && p.area_produccion)
        .reduce((sum, p) => sum + Number(p.area_produccion), 0);
      
      const proyectada = Number((areaUsadaOtros + nuevaAreaNum).toFixed(2));
      if (proyectada > this.tamanoFinca()) {
        const disp = Number(Math.max(0, this.tamanoFinca() - areaUsadaOtros).toFixed(2));
        this.errorMsg.set(`El área de producción (${nuevaAreaNum} Ha) supera el tamaño total disponible de la finca (${this.tamanoFinca()} Ha). Área usada actual: ${areaUsadaOtros} Ha. Disponible: ${disp} Ha.`);
        return;
      }
    }

    try {
      this.loading.set(true);
      this.errorMsg.set('');
      this.successMsg.set('');

      const editId = this.editingId();
      const method = editId ? 'PUT' : 'POST';
      const url = editId ? `${this.apiBaseUrl}/fincas-productos/${editId}` : `${this.apiBaseUrl}/fincas-productos`;

      const body = {
        finca_id: this.idFinca,
        categoria_producto: catId,
        subproducto_id: subId,
        area_produccion: this.formAreaProduccion(),
        desde: this.formDesde() || null,
        hasta: this.formHasta() || null,
        activo: this.formActivo(),
        ver_mapa: this.formVerMapa()
      };

      const res = await fetch(url, {
        method,
        headers: this.getAuthHeaders(),
        body: JSON.stringify(body)
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Error al guardar producción.');

      this.successMsg.set(editId ? 'Producción actualizada exitosamente.' : 'Producción agregada exitosamente.');
      this.cerrarForm();
      await this.cargarProduccionesDeFinca();
      setTimeout(() => this.successMsg.set(''), 3000);
    } catch (error: any) {
      console.error(error);
      this.errorMsg.set(error.message || 'Error al guardar registro de producción.');
    } finally {
      this.loading.set(false);
    }
  }

  async alternarEstado(item: FincaProductoItem): Promise<void> {
    if (this.readOnly) return;
    try {
      this.loading.set(true);
      this.errorMsg.set('');
      this.successMsg.set('');

      const res = await fetch(`${this.apiBaseUrl}/fincas-productos/${item.id}/toggle`, {
        method: 'PUT',
        headers: this.getAuthHeaders()
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Error al cambiar estado.');

      this.successMsg.set(data.message);
      await this.cargarProduccionesDeFinca();
      setTimeout(() => this.successMsg.set(''), 3000);
    } catch (error: any) {
      console.error(error);
      this.errorMsg.set(error.message || 'Error al cambiar estado.');
    } finally {
      this.loading.set(false);
    }
  }

  async eliminarProduccion(item: FincaProductoItem): Promise<void> {
    if (this.readOnly) return;
    const nombre = item.nombre_subproducto || item.nombre_categoria || 'este registro';
    if (!await confirmar(`¿Está seguro de eliminar la producción de "${nombre}" de esta finca?`)) return;

    try {
      this.loading.set(true);
      this.errorMsg.set('');
      this.successMsg.set('');

      const res = await fetch(`${this.apiBaseUrl}/fincas-productos/${item.id}`, {
        method: 'DELETE',
        headers: this.getAuthHeaders()
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Error al eliminar producción.');

      this.successMsg.set(data.message);
      await this.cargarProduccionesDeFinca();
      setTimeout(() => this.successMsg.set(''), 3000);
    } catch (error: any) {
      console.error(error);
      this.errorMsg.set(error.message || 'Error al eliminar producción.');
    } finally {
      this.loading.set(false);
    }
  }
}
