// Monto en letras para recibos: 1234.5 -> "MIL DOSCIENTOS TREINTA Y CUATRO CON 50/100".
const UNIDADES = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ',
  'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE',
  'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
const DECENAS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const CENTENAS = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

function menorMil(n: number): string {
  if (n === 0) return '';
  if (n === 100) return 'CIEN';
  const c = Math.floor(n / 100), r = n % 100;
  let t = CENTENAS[c];
  if (r) {
    const dr = r < 30 ? UNIDADES[r] : DECENAS[Math.floor(r / 10)] + (r % 10 ? ' Y ' + UNIDADES[r % 10] : '');
    t = (t ? t + ' ' : '') + dr;
  }
  return t;
}

function entero(n: number): string {
  if (n === 0) return 'CERO';
  const millones = Math.floor(n / 1_000_000), miles = Math.floor((n % 1_000_000) / 1000), resto = n % 1000;
  const partes: string[] = [];
  if (millones) partes.push(millones === 1 ? 'UN MILLÓN' : menorMil(millones).replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/UNO$/, 'UN') + ' MILLONES');
  if (miles) partes.push(miles === 1 ? 'MIL' : menorMil(miles).replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/UNO$/, 'UN') + ' MIL');
  if (resto) partes.push(menorMil(resto));
  return partes.join(' ');
}

export function montoEnLetras(monto: number, moneda = 'BALBOAS'): string {
  const centavos = Math.round(Math.abs(monto) * 100);
  const e = Math.floor(centavos / 100), c = centavos % 100;
  const mon = e === 1 ? moneda.replace(/S$/, '') : moneda;
  const de = e >= 1_000_000 && e % 1_000_000 === 0 ? 'DE ' : '';
  return `${entero(e).replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/UNO$/, 'UN')} ${de}${mon} CON ${String(c).padStart(2, '0')}/100`;
}
