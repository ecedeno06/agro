import { Directive, ElementRef, HostListener, Input, forwardRef, inject } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

/**
 * Campo de dinero que se llena de derecha a izquierda, como en un cajero:
 * al escribir 8, 7, 5 muestra 0.08 → 0.87 → 8.75. Borrar quita el último dígito.
 * Se usa sobre <input type="text" appMonto [(ngModel)]> y entrega un number (o null si es 0).
 * Con [montoDecimales]="4" admite precios finos (8, 7, 5 → 0.0875), como el precio por litro de leche.
 * Trabaja con el evento input (no keydown), así funciona también con el teclado del celular.
 */
@Directive({
  selector: 'input[appMonto]',
  standalone: true,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MontoDirective), multi: true }],
  host: { inputmode: 'numeric', autocomplete: 'off', style: 'text-align: right' }
})
export class MontoDirective implements ControlValueAccessor {
  private readonly el = inject(ElementRef<HTMLInputElement>).nativeElement as HTMLInputElement;
  private centavos = 0;
  /** Decimales del monto (2 por defecto). `centavos` cuenta unidades de la última posición decimal. */
  @Input() montoDecimales = 2;
  private get factor(): number { return 10 ** this.montoDecimales; }
  private onChange: (v: number | null) => void = () => {};
  private onTouched: () => void = () => {};

  private static readonly MAX_DIGITOS = 11; // hasta 999,999,999.99

  writeValue(v: number | string | null): void {
    const n = Number(v);
    this.centavos = v === null || v === undefined || v === '' || !Number.isFinite(n) ? 0 : Math.round(Math.abs(n) * this.factor);
    this.pintar();
  }
  registerOnChange(fn: (v: number | null) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }
  setDisabledState(d: boolean): void { this.el.disabled = d; }

  @HostListener('input')
  alEscribir(): void {
    const digitos = this.el.value.replace(/[^0-9]/g, '').replace(/^0+/, '').slice(-MontoDirective.MAX_DIGITOS);
    this.fijar(digitos ? Number(digitos) : 0);
  }

  /** Pegar "1,234.5" o "8.75" se toma como monto, no como dígitos sueltos. */
  @HostListener('paste', ['$event'])
  alPegar(ev: ClipboardEvent): void {
    const texto = ev.clipboardData?.getData('text') || '';
    const n = Number(texto.replace(/[^0-9.]/g, ''));
    if (!texto.trim() || !Number.isFinite(n)) return;
    ev.preventDefault();
    this.fijar(Math.round(n * this.factor));
  }

  @HostListener('keydown', ['$event'])
  alTeclear(ev: KeyboardEvent): void {
    // Supr o Escape dejan el campo en cero.
    if (ev.key === 'Delete') { ev.preventDefault(); this.fijar(0); }
  }

  @HostListener('focus')
  alEnfocar(): void { this.alFinal(); }

  @HostListener('click')
  alClic(): void { this.alFinal(); }

  @HostListener('blur')
  alSalir(): void { this.onTouched(); }

  private fijar(centavos: number): void {
    this.centavos = Math.min(centavos, 10 ** MontoDirective.MAX_DIGITOS - 1);
    this.pintar();
    this.onChange(this.centavos ? this.centavos / this.factor : null);
  }

  private pintar(): void {
    this.el.value = this.centavos
      ? (this.centavos / this.factor).toLocaleString('en-US', { minimumFractionDigits: this.montoDecimales, maximumFractionDigits: this.montoDecimales })
      : '';
    this.alFinal();
  }

  /** El cursor siempre al final: los dígitos entran por la derecha. */
  private alFinal(): void {
    const n = this.el.value.length;
    if (document.activeElement !== this.el) return;
    this.el.setSelectionRange(n, n);
    setTimeout(() => { const f = this.el.value.length; this.el.setSelectionRange(f, f); });
  }
}
