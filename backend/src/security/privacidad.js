/**
 * Aviso de privacidad (Ley 81 de 2019, Panamá) y su versión vigente.
 *
 * Cada cambio sustancial del texto debe subir AVISO_VERSION: todos los usuarios
 * deberán aceptar la nueva versión al volver a entrar.
 *
 * El responsable y el contacto se configuran por variables de entorno:
 *   PRIVACIDAD_RESPONSABLE, PRIVACIDAD_CONTACTO
 *
 * IMPORTANTE: borrador técnico; el texto debe ser validado por asesoría legal.
 */

export const AVISO_VERSION = '2026-12-v1';
export const AVISO_FECHA = '2026-12-04';

export function avisoPrivacidad() {
  const responsable = process.env.PRIVACIDAD_RESPONSABLE || 'AgroAzuero (la asociación)';
  const contacto = process.env.PRIVACIDAD_CONTACTO || 'el administrador o la tesorería de su capítulo';

  return {
    version: AVISO_VERSION,
    fecha: AVISO_FECHA,
    titulo: 'Aviso de privacidad y tratamiento de datos personales',
    introduccion:
      `En cumplimiento de la Ley 81 de 2019 sobre Protección de Datos Personales de la República de Panamá y su reglamento, ` +
      `le informamos cómo tratamos sus datos personales en la plataforma AgroAzuero. Para usar la plataforma debe leer y aceptar este aviso.`,
    secciones: [
      {
        titulo: '1. Responsable del tratamiento',
        parrafos: [`${responsable} es responsable del tratamiento de sus datos. Puede contactarnos a través de ${contacto}.`]
      },
      {
        titulo: '2. Datos que tratamos',
        lista: [
          'Identificación: nombre, apellidos, cédula, RUC, fecha de nacimiento, nacionalidad y foto de perfil.',
          'Contacto: correo electrónico, teléfonos, WhatsApp y direcciones.',
          'Fincas y producción: datos legales de la finca (tomo, folio, número), ubicación, área, pastos, fuentes de agua, ganado, gastos y traslados.',
          'Financieros: pagos de cuotas, referencias bancarias y comprobantes que usted adjunte.',
          'Seguridad: contraseña cifrada, configuración de verificación en dos pasos, dirección IP, navegador y registro de accesos y acciones.'
        ],
        parrafos: ['No solicitamos datos de salud ni otros datos sensibles.']
      },
      {
        titulo: '3. Para qué los usamos',
        lista: [
          'Administrar su membresía en la asociación y en su capítulo.',
          'Registrar y gestionar sus fincas, su ganado y los movimientos de hato.',
          'Calcular y cobrar las cuotas, verificar pagos y emitir su estado de cuenta.',
          'Proteger su cuenta, prevenir fraudes y auditar el uso de la plataforma.',
          'Enviarle comunicaciones relacionadas con su cuenta (por ejemplo, recuperación de contraseña).'
        ]
      },
      {
        titulo: '4. Con quién se comparten',
        lista: [
          'El tesorero y los administradores de su capítulo, según sus funciones (por ejemplo, para verificar sus pagos).',
          'Otros asociados del capítulo, únicamente el nombre de su finca y de su propietario cuando evalúan fincas para el movimiento de hatos.',
          'Proveedores tecnológicos que actúan como encargados del tratamiento: alojamiento de la base de datos (Supabase, sobre Amazon Web Services), servidor de la aplicación (Render), publicación web (Vercel) y envío de correos (Resend).',
          'Autoridades, cuando una ley u orden competente lo exija.'
        ],
        parrafos: ['No vendemos ni cedemos sus datos a terceros con fines comerciales.']
      },
      {
        titulo: '5. Transferencia internacional',
        parrafos: [
          'Sus datos se almacenan en servidores ubicados en los Estados Unidos de América (base de datos en la región us-west-2 de Amazon Web Services). ' +
          'Al aceptar este aviso usted consiente esta transferencia internacional. Exigimos a nuestros proveedores medidas de seguridad y confidencialidad adecuadas.'
        ]
      },
      {
        titulo: '6. Conservación',
        parrafos: [
          'Conservamos sus datos mientras mantenga su cuenta o su condición de asociado. Los registros de pagos y de auditoría se conservan por el plazo que exijan las obligaciones legales y contables; ' +
          'vencido ese plazo se eliminan o se anonimizan.'
        ]
      },
      {
        titulo: '7. Sus derechos',
        parrafos: [
          `Usted puede ejercer en cualquier momento sus derechos de acceso, rectificación, cancelación, oposición y portabilidad, escribiendo a ${contacto}. ` +
          'Puede corregir directamente sus datos en "Mi Perfil". Si considera que sus derechos no fueron atendidos, puede acudir a la Autoridad Nacional de Transparencia y Acceso a la Información (ANTAI).',
          'Puede revocar su consentimiento desde "Mi Perfil > Privacidad". La revocación no tiene efectos retroactivos y, como el tratamiento es necesario para prestar el servicio, impedirá seguir usando la plataforma.'
        ]
      },
      {
        titulo: '8. Seguridad',
        parrafos: [
          'Aplicamos medidas técnicas y organizativas: comunicaciones cifradas (HTTPS), contraseñas cifradas, sesiones con vencimiento, verificación en dos pasos, control de acceso por rol y capítulo, y registro de accesos. ' +
          'Ante un incidente de seguridad que afecte sus datos le notificaremos conforme a la ley.'
        ]
      },
      {
        titulo: '9. Cambios a este aviso',
        parrafos: ['Si este aviso cambia de forma sustancial publicaremos una nueva versión y le pediremos aceptarla nuevamente.']
      }
    ]
  };
}
