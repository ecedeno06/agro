import { Component, signal, computed, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { SessionService } from '../../core/services/session.service';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-seguridad',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './seguridad.component.html',
  styleUrls: ['./seguridad.component.scss']
})
export class SeguridadComponent implements OnInit {
  readonly sessionService = inject(SessionService);
  private readonly apiBaseUrl = environment.apiUrl;

  readonly user = this.sessionService.user;

  readonly activeSeguridadTab = signal<'password' | 'two-factor'>('password');

  async ngOnInit(): Promise<void> {
    this.cargarEstado2fa();
    try {
      const response = await fetch(`${this.apiBaseUrl}/auth/session-config`);
      if (response.ok) {
        const config = await response.json();
        if (config.hintMaxSimilarity) {
          this.maxSimilitud.set(Number(config.hintMaxSimilarity));
        }
        if (config.passwordPolicy) this.politica.set(config.passwordPolicy);
      }
    } catch (e) {
      console.error('Error al cargar configuracion de similitud:', e);
    }
  }

  // --- Política de contraseñas (checklist en vivo, como ISE) ---
  readonly politica = signal<{ minLength: number; upper: boolean; numbers: boolean; special: boolean }>({ minLength: 12, upper: false, numbers: false, special: false });

  /** Requisitos de la nueva contraseña, marcados en vivo. */
  readonly requisitos = computed(() => {
    const p = this.politica();
    const pwd = this.nuevoPassword();
    const lista = [
      { texto: `Al menos ${p.minLength} caracteres`, ok: pwd.length >= p.minLength },
      { texto: 'Una letra minúscula', ok: /[a-z]/.test(pwd) }
    ];
    if (p.upper) lista.push({ texto: 'Una letra mayúscula', ok: /[A-Z]/.test(pwd) });
    if (p.numbers) lista.push({ texto: 'Un número', ok: /[0-9]/.test(pwd) });
    if (p.special) lista.push({ texto: 'Un carácter especial (!@#$…)', ok: /[^A-Za-z0-9]/.test(pwd) });
    lista.push({ texto: 'Distinta de la contraseña actual', ok: !!pwd && pwd !== this.passwordActual() });
    return lista;
  });
  readonly cumplePolitica = computed(() => this.requisitos().every(r => r.ok));
  /** Fortaleza visual 0–4 según requisitos cumplidos y largo extra. */
  readonly fortaleza = computed(() => {
    const pwd = this.nuevoPassword();
    if (!pwd) return 0;
    const ok = this.requisitos().filter(r => r.ok).length / this.requisitos().length;
    const extra = pwd.length >= this.politica().minLength + 4 ? 1 : 0;
    return Math.min(4, Math.round(ok * 3) + extra);
  });
  readonly textoFortaleza = computed(() => ['', 'Débil', 'Regular', 'Buena', 'Fuerte'][this.fortaleza()]);
  readonly coinciden = computed(() => !!this.confirmarPassword() && this.confirmarPassword() === this.nuevoPassword());

  /** Genera una contraseña aleatoria que cumple la política y la muestra. */
  generar(): void {
    const p = this.politica();
    const min = 'abcdefghijkmnopqrstuvwxyz', may = 'ABCDEFGHJKLMNPQRSTUVWXYZ', num = '23456789', esp = '!@#$%&*?-_+=';
    const azar = (c: string) => c[crypto.getRandomValues(new Uint32Array(1))[0] % c.length];
    let base = min + may + num;
    const partes = [azar(min), azar(may), azar(num)];
    if (p.special) { base += esp; partes.push(azar(esp)); }
    while (partes.length < Math.max(p.minLength, 14)) partes.push(azar(base));
    for (let i = partes.length - 1; i > 0; i--) {
      const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
      [partes[i], partes[j]] = [partes[j], partes[i]];
    }
    const pwd = partes.join('');
    this.nuevoPassword.set(pwd);
    this.confirmarPassword.set(pwd);
    this.showNuevoPassword.set(true);
    this.validarSimilitud();
    navigator.clipboard?.writeText(pwd).catch(() => {});
  }

  limpiarPassword(): void {
    this.passwordActual.set(''); this.nuevoPassword.set(''); this.confirmarPassword.set(''); this.pista.set('');
    this.similitudPorcentaje.set(0); this.pwdErrorMsg.set(''); this.pwdSuccessMsg.set('');
  }

  // --- Formulario de cambio de contraseña ---
  readonly passwordActual = signal('');
  readonly nuevoPassword = signal('');
  readonly confirmarPassword = signal('');
  readonly pista = signal('');
  readonly similitudPorcentaje = signal(0);
  readonly maxSimilitud = signal(70);
  readonly pwdErrorMsg = signal('');
  readonly pwdSuccessMsg = signal('');
  readonly pwdLoading = signal(false);

  readonly showPasswordActual = signal(false);
  readonly showNuevoPassword = signal(false);
  readonly showConfirmarPassword = signal(false);

  toggleShowPasswordActual(): void { this.showPasswordActual.update(v => !v); }
  toggleShowNuevoPassword(): void { this.showNuevoPassword.update(v => !v); }
  toggleShowConfirmarPassword(): void { this.showConfirmarPassword.update(v => !v); }

  readonly canSubmitChangePassword = computed(() => {
    const act = this.passwordActual().trim();
    const newP = this.nuevoPassword().trim();
    const conf = this.confirmarPassword().trim();
    const pst = this.pista().trim();

    if (pst.length > 0 && this.similitudPorcentaje() > this.maxSimilitud()) {
      return false;
    }
    return act.length > 0 && newP.length > 0 && newP === conf && this.cumplePolitica();
  });

  validarSimilitud(): void {
    const pwd = this.nuevoPassword().toLowerCase().trim();
    const pst = this.pista().toLowerCase().trim();

    if (!pwd || !pst) {
      this.similitudPorcentaje.set(0);
      return;
    }

    const dist = this.calcularLevenshtein(pwd, pst);
    const maxLen = Math.max(pwd.length, pst.length);
    const sim = Math.round((1 - (dist / maxLen)) * 100);
    this.similitudPorcentaje.set(sim);
  }

  private calcularLevenshtein(a: string, b: string): number {
    const matrix = [];
    for (let i = 0; i <= b.length; i++) matrix[i] = [i];
    for (let j = 0; j <= a.length; j++) matrix[0][j] = j;

    for (let i = 1; i <= b.length; i++) {
      for (let j = 1; j <= a.length; j++) {
        if (b.charAt(i - 1) === a.charAt(j - 1)) {
          matrix[i][j] = matrix[i - 1][j - 1];
        } else {
          matrix[i][j] = Math.min(
            matrix[i - 1][j - 1] + 1, // Sustitución
            matrix[i][j - 1] + 1,     // Inserción
            matrix[i - 1][j] + 1      // Eliminación
          );
        }
      }
    }
    return matrix[b.length][a.length];
  }

  async realizarCambioPassword(): Promise<void> {
    if (!this.canSubmitChangePassword() || this.pwdLoading()) return;

    this.pwdLoading.set(true);
    this.pwdErrorMsg.set('');
    this.pwdSuccessMsg.set('');

    const token = localStorage.getItem('agro_session_token');
    try {
      const response = await fetch(`${this.apiBaseUrl}/usuarios/cambiar-password`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          passwordActual: this.passwordActual(),
          nuevoPassword: this.nuevoPassword().trim(),
          pista: this.pista().trim()
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.mensaje || 'Error al cambiar contraseña');
      }

      this.pwdSuccessMsg.set(data.message || 'Contraseña cambiada exitosamente.');
      this.passwordActual.set('');
      this.nuevoPassword.set('');
      this.confirmarPassword.set('');
      this.pista.set('');
      this.similitudPorcentaje.set(0);
    } catch (error: any) {
      this.pwdErrorMsg.set(error.message || 'Ocurrió un error al cambiar la contraseña.');
    } finally {
      this.pwdLoading.set(false);
    }
  }

  // --- Flujo 2FA ---
  readonly show2faSetup = signal(false);
  readonly show2faDisable = signal(false);
  readonly qrCode = signal('');
  readonly secretKey = signal('');
  readonly confirmCode = signal('');
  readonly disableCode = signal('');
  readonly error2faMsg = signal('');
  readonly success2faMsg = signal('');
  readonly loading2fa = signal(false);

  /** Frase de recuperación (al activar o al registrarla después). */
  readonly frase = signal('');
  readonly fraseCode = signal('');
  readonly mostrarFrase = signal(false);
  /** Datos del 2FA que no trae la sesión guardada: frase registrada y si es obligatorio. */
  readonly estado2fa = signal<{ cargado: boolean; tieneFrase: boolean; exige: boolean }>({ cargado: false, tieneFrase: false, exige: false });
  private readonly fraseValida = computed(() => this.frase().trim().length >= 4);
  readonly puedeGuardarFrase = computed(() => this.fraseValida() && /^\d{6}$/.test(this.fraseCode().trim()));
  readonly canSubmitConfirm2fa = computed(() => /^\d{6}$/.test(this.confirmCode().trim()) && this.fraseValida());

  async cargarEstado2fa(): Promise<void> {
    try {
      const r = await fetch(`${this.apiBaseUrl}/auth/me`, { headers: this.headersSesion() });
      if (!r.ok) return;
      const u = (await r.json()).usuario || {};
      this.estado2fa.set({ cargado: true, tieneFrase: !!u.tieneFrase2FA, exige: !!u.exige2FA });
    } catch { /* sin datos extra: se muestra lo básico */ }
  }

  readonly copiada = signal(false);
  soloDigitos(v: string): string { return String(v || '').replace(/\D/g, '').slice(0, 6); }
  irA(id: string): void { document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  async copiarClave(): Promise<void> {
    try { await navigator.clipboard.writeText(this.secretKey()); this.copiada.set(true); setTimeout(() => this.copiada.set(false), 2000); } catch { /* sin portapapeles */ }
  }
  /** Qué falta para poder guardar la contraseña (texto corto). */
  faltaParaGuardar(): string {
    const f: string[] = [];
    if (!this.passwordActual()) f.push('escriba su contraseña actual');
    if (!this.cumplePolitica()) f.push('cumpla los requisitos de la lista');
    if (!this.coinciden()) f.push('repita la nueva contraseña igual');
    return f.join(', ') || 'revise la pista (muy parecida a la contraseña)';
  }

  abrirFrase(): void {
    this.error2faMsg.set('');
    this.success2faMsg.set('');
    this.frase.set('');
    this.fraseCode.set('');
    this.mostrarFrase.set(true);
  }

  async guardarFrase(): Promise<void> {
    if (!this.puedeGuardarFrase() || this.loading2fa()) return;
    this.loading2fa.set(true);
    this.error2faMsg.set('');
    this.success2faMsg.set('');
    try {
      const r = await fetch(`${this.apiBaseUrl}/auth/2fa/frase`, {
        method: 'POST', headers: this.headersSesion(), body: JSON.stringify({ code: this.fraseCode().trim(), frase: this.frase() })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.message || 'No se pudo guardar la frase.');
      this.success2faMsg.set(d.message || 'Frase de recuperación guardada.');
      this.mostrarFrase.set(false);
      this.frase.set('');
      this.fraseCode.set('');
      this.estado2fa.update(e => ({ ...e, tieneFrase: true }));
    } catch (e: any) {
      this.error2faMsg.set(e.message || 'No se pudo guardar la frase.');
    } finally {
      this.loading2fa.set(false);
    }
  }
  readonly canSubmitDisable2fa = computed(() => /^\d{6}$/.test(this.disableCode().trim()));

  async iniciarSetup2FA(): Promise<void> {
    this.error2faMsg.set('');
    this.success2faMsg.set('');
    this.confirmCode.set('');
    this.loading2fa.set(true);

    try {
      const response = await fetch(`${this.apiBaseUrl}/auth/2fa/setup`, {
        method: 'POST',
        headers: this.headersSesion(),
        body: JSON.stringify({})
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || data.mensaje || 'Error al iniciar configuración 2FA');
      }

      this.qrCode.set(data.qrCode);
      this.secretKey.set(data.secret);
      this.show2faSetup.set(true);
      this.show2faDisable.set(false);
    } catch (error: any) {
      this.error2faMsg.set(error.message || 'Error al conectar con el servidor 2FA.');
    } finally {
      this.loading2fa.set(false);
    }
  }

  async activar2FA(): Promise<void> {
    if (!this.canSubmitConfirm2fa() || this.loading2fa()) return;

    this.loading2fa.set(true);
    this.error2faMsg.set('');
    this.success2faMsg.set('');

    try {
      const response = await fetch(`${this.apiBaseUrl}/auth/2fa/enable`, {
        method: 'POST',
        headers: this.headersSesion(),
        body: JSON.stringify({
          secret: this.secretKey(),
          code: this.confirmCode().trim(),
          frase: this.frase()
        })
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || data.mensaje || 'Código incorrecto. No se activó el 2FA.');
      }

      this.success2faMsg.set('Autenticación de Doble Factor (2FA) activada correctamente.');
      this.sessionService.setUser({ ...this.user(), twoFactorEnabled: true });

      this.show2faSetup.set(false);
      this.confirmCode.set('');
      this.frase.set('');
      this.estado2fa.update(e => ({ ...e, tieneFrase: true }));
    } catch (error: any) {
      this.error2faMsg.set(error.message || 'Error al validar el código 2FA.');
    } finally {
      this.loading2fa.set(false);
    }
  }

  iniciarDesactivacion2FA(): void {
    this.error2faMsg.set('');
    this.success2faMsg.set('');
    this.disableCode.set('');
    this.show2faDisable.set(true);
    this.show2faSetup.set(false);
  }

  async desactivar2FA(): Promise<void> {
    if (!this.canSubmitDisable2fa() || this.loading2fa()) return;

    this.loading2fa.set(true);
    this.error2faMsg.set('');
    this.success2faMsg.set('');

    try {
      const response = await fetch(`${this.apiBaseUrl}/auth/2fa/disable`, {
        method: 'POST',
        headers: this.headersSesion(),
        body: JSON.stringify({
          code: this.disableCode().trim()
        })
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || data.mensaje || 'Código incorrecto. No se desactivó el 2FA.');
      }

      this.success2faMsg.set('Autenticación de Doble Factor (2FA) desactivada correctamente.');
      this.sessionService.setUser({ ...this.user(), twoFactorEnabled: false });

      this.show2faDisable.set(false);
      this.disableCode.set('');
    } catch (error: any) {
      this.error2faMsg.set(error.message || 'Error al desactivar el 2FA.');
    } finally {
      this.loading2fa.set(false);
    }
  }

  cancelarFlujo2fa(): void {
    this.show2faSetup.set(false);
    this.show2faDisable.set(false);
    this.confirmCode.set('');
    this.disableCode.set('');
    this.error2faMsg.set('');
  }

  /** Los endpoints de 2FA exigen sesión: el usuario lo determina el token, no el cuerpo. */
  private headersSesion(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }
}
