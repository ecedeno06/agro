/** Enlace para escribir por WhatsApp: número local de Panamá (8 dígitos o menos) con 507; wa.me en móvil, WhatsApp Web en escritorio. */
export function enlaceWhatsapp(telefono: string | null | undefined, texto: string): string | null {
  let d = String(telefono || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length <= 8) d = '507' + d;
  const movil = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  return movil
    ? `https://wa.me/${d}?text=${encodeURIComponent(texto)}`
    : `https://web.whatsapp.com/send?phone=${d}&text=${encodeURIComponent(texto)}`;
}
