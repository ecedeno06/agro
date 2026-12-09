/**
 * Términos y condiciones de uso de la plataforma: responsabilidad del usuario
 * sobre su cuenta, lo que registra y lo que publica.
 *
 * Se muestran y aceptan junto con el aviso de privacidad (misma ventana) en los
 * capítulos que tienen encendido el parámetro «terminos_activos» (encendido por
 * defecto; lo cambia el superadmin en Capítulos › Parámetros).
 *
 * El texto vigente vive en la tabla terminos_versiones y lo edita el superadmin
 * (Capítulos › «📜 Términos y condiciones»): se edita un borrador y al publicarlo
 * pasa a ser la versión vigente (t1, t2…); todos deben aceptarla de nuevo.
 * El texto de abajo (terminosBase) es la versión inicial t1 con que se llena la tabla.
 *
 * IMPORTANTE: borrador; el texto debe ser validado por asesoría legal.
 */

import { query } from '../db.js';
import { parametroCapitulo, sqlTerminosRequeridos } from '../helpers/parametros.helper.js';

const VERSION_BASE = 't1';
const FECHA_BASE = '2026-12-08';

let vigenteCache = null;
/** Términos vigentes: la última versión publicada (o el texto base si la tabla aún no existe). Se guarda 60 s. */
export async function terminosVigentes() {
  if (vigenteCache && vigenteCache.hasta > Date.now()) return vigenteCache.datos;
  let datos;
  try {
    const r = await query(
      `SELECT id, version, titulo, introduccion, secciones, to_char(publicado_en AT TIME ZONE 'America/Panama', 'YYYY-MM-DD') AS fecha
       FROM public.terminos_versiones WHERE estado = 'publicada' ORDER BY publicado_en DESC, id DESC LIMIT 1`);
    datos = r.rowCount ? r.rows[0] : terminosBase();
  } catch {
    datos = terminosBase();
  }
  vigenteCache = { datos, hasta: Date.now() + 60 * 1000 };
  return datos;
}
/** Tras publicar una versión: que todos usen la nueva de inmediato. */
export function olvidarTerminosVigentes() { vigenteCache = null; }

/** ¿El capítulo exige los términos? (sin capítulo, p. ej. superadmin global: no) */
export async function terminosRequeridos(idCapitulo) {
  if (idCapitulo == null) return false;
  return !!(await parametroCapitulo(idCapitulo, 'terminos_activos'));
}

let algunoCache = { valor: true, hasta: 0 };
/** ¿Algún capítulo activo los exige? Para quien pide el aviso sin sesión (apps anteriores): se le muestra el documento completo. */
export async function terminosEnAlgunCapitulo() {
  if (algunoCache.hasta > Date.now()) return algunoCache.valor;
  const r = await query(`SELECT EXISTS (SELECT 1 FROM public.capitulo c WHERE c.activo = true AND ${sqlTerminosRequeridos('c.id_capitulo')}) AS si`);
  algunoCache = { valor: !!r.rows[0]?.si, hasta: Date.now() + 60 * 1000 };
  return algunoCache.valor;
}

/** Texto inicial (versión t1): con él se llena la tabla terminos_versiones la primera vez. */
export function terminosBase() {
  const responsable = process.env.PRIVACIDAD_RESPONSABLE || 'AgroAzuero (la asociación)';
  const contacto = process.env.PRIVACIDAD_CONTACTO || 'el administrador o la tesorería de su capítulo';

  return {
    version: VERSION_BASE,
    fecha: FECHA_BASE,
    titulo: 'Términos y condiciones de uso',
    introduccion:
      `Estos términos regulan el uso de la plataforma AgroAzuero (página web y aplicación del teléfono) que ofrece ${responsable}. ` +
      'Al aceptarlos, usted declara que los leyó, que los entiende y que se hace responsable del uso de su cuenta y de la información que registra y publica.',
    secciones: [
      {
        titulo: '1. Su cuenta es personal',
        lista: [
          'Su usuario y su contraseña son personales e intransferibles. No los preste ni los comparta.',
          'Usted es responsable de cuidar su contraseña, su verificación en dos pasos y el acceso con huella en su teléfono.',
          'Todo lo que se haga con su cuenta se considera hecho por usted, salvo que avise a tiempo de un uso no autorizado.',
          `Si sospecha que otra persona entró a su cuenta, cambie su contraseña y avise de inmediato a ${contacto}.`,
          'Cierre la sesión cuando use un equipo que no es suyo.'
        ]
      },
      {
        titulo: '2. La información que usted registra',
        lista: [
          'Usted declara que los datos que registra son ciertos: sus datos personales, sus fincas, potreros, reses, producción, gastos, pagos y comprobantes.',
          'Usted decide qué datos registra, incluidos los datos legales de sus fincas (número de finca, tomo, folio, título) y su ubicación. Los registra bajo su responsabilidad.',
          'La asociación no verifica ni certifica la propiedad de las fincas ni del ganado. Lo registrado en la plataforma no reemplaza los documentos oficiales.',
          'Solo registre datos de otras personas (por ejemplo, un comprador o un trabajador) si tiene su autorización.'
        ]
      },
      {
        titulo: '3. Lo que usted publica',
        lista: [
          'Usted es el único responsable de lo que publica y comparte: anuncios en la cinta, ventas, alquiler de pasto, objetos o animales extraviados, fotos, enlaces y cualquier otro contenido.',
          'Al publicar un anuncio, los usuarios de su capítulo pueden ver su nombre y su teléfono para contactarlo.',
          'No publique en anuncios datos confidenciales como números de finca, tomos, folios, cédulas, cuentas bancarias o contraseñas. Si lo hace, es bajo su responsabilidad.',
          'Los negocios que haga con otros usuarios (compras, ventas, alquileres, traslados de ganado) son entre ustedes. La asociación no es parte de esos acuerdos ni los garantiza.'
        ]
      },
      {
        titulo: '4. Usos prohibidos',
        lista: [
          'Publicar lenguaje ofensivo, insultos, amenazas, contenido discriminatorio o de acoso.',
          'Publicar información falsa o engañosa, o reportar pagos o comprobantes falsos.',
          'Publicar o usar datos de otras personas sin su permiso.',
          'Hacerse pasar por otra persona o usar la cuenta de otro.',
          'Intentar ver datos que no le corresponden, alterar la plataforma o vulnerar su seguridad.',
          'Usar la plataforma para fines ilegales o ajenos a la asociación.'
        ]
      },
      {
        titulo: '5. Moderación y medidas',
        parrafos: [
          'Los anuncios pasan por una revisión automática de lenguaje ofensivo. La administración, la tesorería de su capítulo y el superadmin pueden desactivar anuncios y suspender el permiso de publicar, por un tiempo o indefinidamente.',
          'Ante faltas graves o repetidas, la asociación puede suspender o cerrar la cuenta. Estas acciones quedan registradas.'
        ]
      },
      {
        titulo: '6. Pagos, votaciones e inteligencia artificial',
        lista: [
          'Un pago reportado se considera aplicado solo cuando la tesorería lo aprueba. Los comprobantes que adjunte deben ser verdaderos.',
          'En las votaciones, cada persona tiene un voto. No intente votar por otra persona.',
          'Las respuestas y explicaciones de la inteligencia artificial son orientativas y pueden equivocarse. Las decisiones sobre su finca y su ganado son suyas.'
        ]
      },
      {
        titulo: '7. Responsabilidad',
        parrafos: [
          'La asociación no responde por: el uso de su cuenta por terceros cuando se deba a su descuido; el contenido que publican los usuarios; los negocios entre usuarios; las decisiones tomadas con información de otros usuarios o de la inteligencia artificial; ni las interrupciones temporales del servicio.',
          'Usted responde ante la asociación y ante terceros por los daños que cause el uso indebido de su cuenta o de la información que publica.'
        ]
      },
      {
        titulo: '8. Sus datos personales',
        parrafos: ['El tratamiento de sus datos personales se rige por el aviso de privacidad, que acepta junto con estos términos.']
      },
      {
        titulo: '9. Cambios y ley aplicable',
        parrafos: [
          'Si estos términos cambian de forma sustancial publicaremos una nueva versión y le pediremos aceptarla de nuevo.',
          'Estos términos se rigen por las leyes de la República de Panamá.'
        ]
      }
    ]
  };
}

/** Compatibilidad (script del PDF): el texto base. */
export const terminosUso = terminosBase;
