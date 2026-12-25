import { Component, ElementRef, HostListener, ViewChild, signal } from '@angular/core';

/**
 * «UA» con su explicación al pasar el mouse (o al tocarlo / enfocarlo):
 * 1 UA = 450 kg de peso vivo, con ejemplos. El cuadro usa posición fija para
 * no quedar recortado dentro de tablas con desplazamiento.
 */
@Component({
  selector: 'app-ua',
  standalone: true,
  template: `<span #ancla class="ua" tabindex="0" role="button" aria-label="UA: unidad animal, 450 kilos de peso vivo"
      (mouseenter)="abrir()" (mouseleave)="cerrar()" (focus)="abrir()" (blur)="cerrar()" (click)="alternar($event)">UA</span>
    @if (visible()) {
      <span class="ua-tip" role="tooltip" [style.top.px]="pos().top" [style.left.px]="pos().left" [class.arriba]="pos().arriba">
        <b>UA = unidad animal</b>
        <span class="ua-sub">1 UA = 450 kg de peso vivo</span>
        <table>
          <thead><tr><th>Animal</th><th>Peso</th><th>UA</th></tr></thead>
          <tbody>
            <tr><td>Vaca adulta</td><td>450 kg</td><td>1</td></tr>
            <tr><td>Novilla</td><td>225 kg</td><td>0.5</td></tr>
            <tr><td>Toro</td><td>675 kg</td><td>1.5</td></tr>
          </tbody>
        </table>
        <span class="ua-sub">Capacidad = carga del pasto (UA por ha) × hectáreas.</span>
      </span>
    }`,
  styles: [`
    :host { display: inline; }
    .ua { border-bottom: 1px dotted currentColor; cursor: help; outline: none; }
    .ua:focus-visible { box-shadow: 0 0 0 2px var(--primary-color); border-radius: 3px; }
    .ua-tip { position: fixed; z-index: 3000; width: 240px; transform: translate(-50%, 8px); display: flex; flex-direction: column; gap: 4px;
      background: rgba(15, 23, 42, .96); color: #f1f5f9; border-radius: 10px; padding: 10px 12px; box-shadow: 0 10px 30px rgba(0,0,0,.35);
      font-size: 12.5px; font-weight: 400; line-height: 1.35; text-align: left; text-transform: none; letter-spacing: normal; white-space: normal; pointer-events: none; }
    .ua-tip.arriba { transform: translate(-50%, calc(-100% - 8px)); }
    .ua-sub { color: #cbd5e1; font-size: 11.5px; }
    table { border-collapse: collapse; margin: 2px 0; width: 100%; }
    th, td { padding: 3px 6px; border-bottom: 1px solid rgba(148, 163, 184, .25); text-align: left; }
    th { font-weight: 700; color: #fff; }
    td:last-child, th:last-child { text-align: right; }
  `]
})
export class UaAyudaComponent {
  @ViewChild('ancla', { static: true }) ancla!: ElementRef<HTMLElement>;
  visible = signal(false);
  pos = signal({ top: 0, left: 0, arriba: false });

  abrir(): void {
    const r = this.ancla.nativeElement.getBoundingClientRect();
    const arriba = window.innerHeight - r.bottom < 230;
    const left = Math.min(Math.max(r.left + r.width / 2, 130), window.innerWidth - 130);
    this.pos.set({ top: arriba ? r.top : r.bottom, left, arriba });
    this.visible.set(true);
  }

  cerrar(): void { this.visible.set(false); }

  /** En el teléfono no hay «pasar el mouse»: tocar abre y cierra. */
  alternar(ev: Event): void {
    ev.stopPropagation();
    if (this.visible()) this.cerrar(); else this.abrir();
  }

  @HostListener('window:scroll') @HostListener('window:resize') alMover(): void { if (this.visible()) this.cerrar(); }
}
