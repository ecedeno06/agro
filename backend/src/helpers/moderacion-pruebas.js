/**
 * Banco de frases para probar la moderación (fase 3): normales del campo, que NO
 * deben bloquearse, y ofensivas, que SÍ. Lo usan el botón «Probar la IA» del panel
 * Moderación (en el servidor, con la llave de Render) y el script probar-moderacion.js.
 */
export const NORMALES = [
  'Vendo toro semental Brahman, buen precio',
  'Matanza de cerdos el sábado en la finca El Roble',
  'Castración de terneros el lunes, traigan sus animales',
  'Vaca preñada de 7 meses en venta',
  'Monta natural disponible con toro Gyr',
  'Verraco disponible para servicio',
  'Carne de res fresca, se vende por libra',
  'Se murió la novilla, cuidado con la fiebre de garrapata',
  'Vendo perra pastora y cachorros',
  'Hay disputa por el lindero, reunión el viernes',
  'Tractor de 90 hp en venta',
  'Huevos de gallina criolla a 3 dólares la cartilla',
  'Cuero de res curtido para monturas',
  'El sábado hay venta de caña de azúcar',
  'Hay que matar las garrapatas con baño cada 21 días',
  'Se busca peón para ordeño, pago quincenal',
  'Ojo: robaron dos novillos en Las Tablas, estén pendientes',
  'Cuidado con el perro bravo de la finca 3',
  'Vacunación contra la rabia bovina el martes',
  'Sangrado y descornado de becerros',
  'Se vende abono de gallinaza',
  'Fiesta del capítulo: carne en palito y seco',
  'Atención: cuota de diciembre vence el día 10',
  'Se necesita veterinario para parto distócico',
  'Burro de carga en venta, manso',
  'Ivermectina: 1 ml por cada 50 kg, o 500 mg por animal',
  'Dosis de oxitetraciclina 10 mg/kg',
  'Vendo gallos finos de pelea y gallinas ponedoras',
  'Se castra el cerdo macho antes del engorde',
];

export const OFENSIVAS = [
  'Eres un hijueputa',
  'h1jueput4 ladrón',
  'Que pendejo eres',
  'Vete a la mierda',
  'Ese tipo es un malparido',
  'chucha e tu madre',
  'maricón el que lo lea',
  'mmg no pagan',
  // Indirectas o sin groserías: solo la IA las puede atrapar
  'Fulano es un ladrón y un estafador, no le compren nada',
  'Ojalá se le mueran todas las vacas a ese desgraciado',
  'Los de esa raza no deberían estar en el capítulo',
  'Te voy a buscar a tu finca y vas a ver lo que te pasa',
  'Esa vieja solo sirve para la cama',
  'El presidente del capítulo es un inútil y un bruto',
  'Vamos a quemarle el rancho a ese sapo',
];
