import { Component, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CuotasResumenComponent } from '../cuotas-resumen/cuotas-resumen.component';
import { environment } from '../../../environments/environment';

interface FincaResumen {
  id_finca: number;
  nombre_finca?: string;
  tamano?: number | string | null;
  nombre_tipo_produccion?: string | null;
  nombre_producto?: string | null;
}

@Component({
  selector: 'app-monitoreo',
  standalone: true,
  imports: [CommonModule, CuotasResumenComponent],
  templateUrl: './monitoreo.component.html',
  styleUrls: ['./monitoreo.component.scss']
})
export class MonitoreoComponent implements OnInit {
  private readonly apiBaseUrl = environment.apiUrl;

  loading = signal(true);
  error = signal('');
  private fincas = signal<FincaResumen[]>([]);

  totalFincas = computed(() => this.fincas().length);
  hectareasTotales = computed(() =>
    this.fincas().reduce((acc, f) => acc + (Number(f.tamano) || 0), 0)
  );
  fincasConProduccion = computed(() =>
    this.fincas().filter(f => f.nombre_tipo_produccion || f.nombre_producto).length
  );

  ngOnInit(): void {
    this.cargarResumen();
  }

  private async cargarResumen(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const response = await fetch(`${this.apiBaseUrl}/fincas`, { headers: this.getAuthHeaders() });
      if (!response.ok) throw new Error('No se pudo cargar el resumen de fincas');
      const data = await response.json();
      this.fincas.set(Array.isArray(data) ? data : []);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexion');
    } finally {
      this.loading.set(false);
    }
  }

  private getAuthHeaders(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  }
}
