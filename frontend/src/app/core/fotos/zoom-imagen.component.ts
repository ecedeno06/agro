import { Component, ElementRef, Input, OnChanges, ViewChild, signal } from '@angular/core';

/**
 * Imagen con zoom: rueda del ratón, pellizco con dos dedos, doble clic o
 * doble toque (alterna 1× / 2.5×), botones + / − y arrastrar para mover.
 * La imagen nunca se sale del todo del marco.
 */
@Component({
  selector: 'app-zoom-imagen',
  standalone: true,
  template: `
    <div #marco class="zi" [class.zi-ampliada]="escala() > 1"
         (wheel)="rueda($event)" (pointerdown)="bajar($event)" (pointermove)="mover($event)"
         (pointerup)="subir($event)" (pointercancel)="subir($event)" (pointerleave)="subir($event)" (dblclick)="alternar($event)">
      <img [src]="src" [alt]="alt" draggable="false"
           [style.transform]="'translate(' + x() + 'px,' + y() + 'px) scale(' + escala() + ')'" />
    </div>
    <div class="zi-botones">
      <button type="button" (click)="paso(-1)" [disabled]="escala() <= 1" aria-label="Alejar">−</button>
      <span>{{ (escala() * 100).toFixed(0) }}%</span>
      <button type="button" (click)="paso(1)" [disabled]="escala() >= max" aria-label="Acercar">+</button>
      <button type="button" (click)="reiniciar()" [disabled]="escala() === 1" aria-label="Tamaño original">1:1</button>
    </div>
  `,
  styles: [`
    :host { position: relative; display: block; }
    .zi {
      overflow: hidden; touch-action: none; cursor: zoom-in; border-radius: 0.6rem; user-select: none;
      max-width: 95vw; max-height: calc(100vh - 40px); display: grid; place-items: center;
    }
    .zi.zi-ampliada { cursor: grab; }
    .zi.zi-ampliada:active { cursor: grabbing; }
    .zi img {
      display: block; max-width: 95vw; max-height: calc(100vh - 40px); transform-origin: center center;
      transition: transform 0.08s ease-out; will-change: transform; pointer-events: none;
    }
    .zi-botones {
      position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 2;
      display: flex; align-items: center; gap: 0.4rem; background: rgba(0, 0, 0, 0.6); color: #fff; backdrop-filter: blur(4px);
      border-radius: 999px; padding: 0.25rem 0.5rem; font-size: 0.85rem;
    }
    .zi-botones button {
      min-width: 2rem; height: 2rem; border: none; border-radius: 999px; background: rgba(255, 255, 255, 0.15);
      color: #fff; font: inherit; font-weight: 700; cursor: pointer;
    }
    .zi-botones button:disabled { opacity: 0.4; cursor: default; }
    .zi-botones span { min-width: 3rem; text-align: center; }
  `]
})
export class ZoomImagenComponent implements OnChanges {
  @Input({ required: true }) src!: string;
  @Input() alt = 'Foto';
  @ViewChild('marco', { static: true }) marco!: ElementRef<HTMLDivElement>;

  readonly max = 5;
  escala = signal(1);
  x = signal(0);
  y = signal(0);

  private punteros = new Map<number, { x: number; y: number }>();
  private distanciaInicial = 0;
  private escalaInicial = 1;
  private ultimoToque = 0;

  ngOnChanges(): void { this.reiniciar(); }

  reiniciar(): void { this.escala.set(1); this.x.set(0); this.y.set(0); }

  paso(dir: 1 | -1): void { this.zoomEn(this.escala() * (dir > 0 ? 1.5 : 1 / 1.5)); }

  rueda(ev: WheelEvent): void {
    ev.preventDefault();
    this.zoomEn(this.escala() * (ev.deltaY < 0 ? 1.2 : 1 / 1.2), ev.clientX, ev.clientY);
  }

  alternar(ev: MouseEvent): void {
    if (this.escala() > 1) this.reiniciar();
    else this.zoomEn(2.5, ev.clientX, ev.clientY);
  }

  bajar(ev: PointerEvent): void {
    this.marco.nativeElement.setPointerCapture?.(ev.pointerId);
    this.punteros.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.punteros.size === 2) {
      const [a, b] = [...this.punteros.values()];
      this.distanciaInicial = Math.hypot(a.x - b.x, a.y - b.y);
      this.escalaInicial = this.escala();
    } else if (ev.pointerType === 'touch') {
      // Doble toque con el dedo = alternar zoom
      const ahora = Date.now();
      if (ahora - this.ultimoToque < 300) this.alternar(ev);
      this.ultimoToque = ahora;
    }
  }

  mover(ev: PointerEvent): void {
    const antes = this.punteros.get(ev.pointerId);
    if (!antes) return;
    this.punteros.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.punteros.size === 2) {
      const [a, b] = [...this.punteros.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.distanciaInicial > 0) this.zoomEn(this.escalaInicial * d / this.distanciaInicial, (a.x + b.x) / 2, (a.y + b.y) / 2);
    } else if (this.escala() > 1) {
      this.x.set(this.x() + ev.clientX - antes.x);
      this.y.set(this.y() + ev.clientY - antes.y);
      this.limitar();
    }
  }

  subir(ev: PointerEvent): void {
    this.punteros.delete(ev.pointerId);
    if (this.punteros.size < 2) this.distanciaInicial = 0;
  }

  /** Cambia el zoom manteniendo fijo el punto (cx, cy) de la pantalla. */
  private zoomEn(nueva: number, cx?: number, cy?: number): void {
    const anterior = this.escala();
    const e = Math.min(this.max, Math.max(1, nueva));
    if (e === 1) { this.reiniciar(); return; }
    const r = this.marco.nativeElement.getBoundingClientRect();
    const px = (cx ?? r.left + r.width / 2) - (r.left + r.width / 2);
    const py = (cy ?? r.top + r.height / 2) - (r.top + r.height / 2);
    const f = e / anterior;
    this.x.set(px - (px - this.x()) * f);
    this.y.set(py - (py - this.y()) * f);
    this.escala.set(e);
    this.limitar();
  }

  /** Evita que la imagen ampliada se salga del marco. */
  private limitar(): void {
    const r = this.marco.nativeElement.getBoundingClientRect();
    const mx = (r.width * (this.escala() - 1)) / 2;
    const my = (r.height * (this.escala() - 1)) / 2;
    this.x.set(Math.min(mx, Math.max(-mx, this.x())));
    this.y.set(Math.min(my, Math.max(-my, this.y())));
  }
}
