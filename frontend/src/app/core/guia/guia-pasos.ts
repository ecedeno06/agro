// -----------------------------------------------------------------------------
// Contenido de la Guía del asociado (pantalla /dashboard/guia y su PDF).
// Las imágenes están en public/guia/ (capturas reales con datos anonimizados).
// -----------------------------------------------------------------------------

/** Claves que devuelve GET /api/guia/progreso. */
export type ClaveProgreso =
  | 'perfil' | 'direccion' | 'dos_pasos' | 'finca' | 'ubicacion' | 'potrero' | 'agua' | 'produccion'
  | 'res' | 'gasto' | 'compartido' | 'movimiento' | 'venta' | 'anuncio';

export interface ImagenGuia { src: string; pie: string }

export interface PasoGuia {
  id: string;
  icono: string;
  titulo: string;
  /** Para qué sirve, en una o dos frases. */
  resumen: string;
  /** Qué hacer, en orden. */
  pasos: string[];
  consejos?: string[];
  imagenes: ImagenGuia[];
  /** Pantalla a la que lleva el botón "Ir a esta pantalla". */
  ruta?: string;
  /** Si se cumple, el paso aparece como hecho. */
  hecho?: ClaveProgreso;
  opcional?: boolean;
}

export interface SeccionGuia { titulo: string; descripcion: string; pasos: PasoGuia[] }

const img = (n: string, pie: string): ImagenGuia => ({ src: `guia/${n}.jpg`, pie });

export const GUIA: SeccionGuia[] = [
  {
    titulo: '1. Primeros pasos',
    descripcion: 'Entre al sistema, conozca la pantalla de inicio y deje su perfil y su cuenta en orden.',
    pasos: [
      {
        id: 'ingreso', icono: '🔑', titulo: 'Ingrese al sistema',
        resumen: 'Su capítulo le crea la cuenta y le llega por correo una contraseña temporal.',
        pasos: [
          'Abra la página de AgroAzuero y escriba su correo y la contraseña que le llegó.',
          'Si tiene más de un perfil, elija «Asociado» y pulse «Ingresar con este perfil».',
          'La primera vez el sistema le pide cambiar la contraseña temporal por una suya.',
          'Lea el aviso de privacidad y los términos y condiciones de uso, marque la casilla de aceptación, escriba su nombre completo como firma y pulse «Aceptar y continuar». (Si su capítulo no pide los términos, solo verá el aviso de privacidad.)',
        ],
        consejos: ['¿Olvidó la contraseña? Use «Olvidé mi contraseña» en la misma pantalla: le llega una temporal al correo.', 'Si le sale «Su usuario está inactivo», pida a la administración de su capítulo que le asigne o restablezca la contraseña: así queda activo.', 'Si se equivoca varias veces y le sale «Demasiados intentos», espere los minutos que indica o pida a la administración de su capítulo que lo libere para intentar de inmediato.', 'Al aceptar los términos de uso, usted se hace responsable de su cuenta y de lo que registra y publica (por ejemplo, números de finca, tomos o folios). No preste su contraseña. Si los términos cambian, el sistema le pedirá aceptarlos de nuevo.'],
        imagenes: [img('00-login', 'Pantalla de ingreso: correo y contraseña.')],
      },
      {
        id: 'inicio', icono: '📊', titulo: 'Conozca su pantalla de inicio',
        resumen: 'Monitoreo es su tablero: resume sus fincas, su producción, su ganado y sus cuotas.',
        pasos: [
          'A la izquierda está el menú con todas las opciones; con «‹» lo puede contraer.',
          'Arriba corre la cinta de anuncios de su capítulo. Toque un anuncio para verlo completo, con el teléfono de quien lo publicó y los botones «Llamar» y «WhatsApp».',
          'Las tarjetas muestran sus fincas, hectáreas, producción por región y producto, sus cuotas y la pirámide de edades de su ganado.',
          'Toque una barra de «Edades del ganado» y lo lleva a «Mis Reses» con esos animales filtrados (por ejemplo, hembras de 2 a 3 años). Arriba verá «Dónde están»: en qué finca y potrero se encuentran; toque uno para ver solo esas.',
          'Arriba a la derecha puede cambiar a tema oscuro y, tocando su nombre, cambiar su foto o cerrar sesión.',
          'La campana 🔔 muestra sus avisos (anuncios, cuotas, ventas, movimientos de ganado, cobros de alquiler). Con ✓ marca uno como leído sin abrirlo y con «Limpiar leídas» borra los ya leídos; se sincroniza con su teléfono.',
        ],
        consejos: ['Al principio el tablero sale vacío: se llena a medida que registra fincas, producción y reses.', 'Todos los PDF (informes, recibos y comprobantes) llevan bajo el título su nombre y el código de esa emisión; además, al pie de cada página, también en la guía, llevan quién lo generó, la fecha y hora, el número de página y un código propio de esa emisión, en negrilla y en un pequeño código QR. Si una página trae otro código, es de otra emisión.'],
        imagenes: [img('01-monitoreo', 'Monitoreo general: el resumen de todo lo suyo.')],
        ruta: '/dashboard/monitoreo',
      },
      {
        id: 'perfil', icono: '👤', titulo: 'Complete su perfil',
        resumen: 'Sus datos de contacto permiten que el capítulo y otros asociados lo ubiquen.',
        pasos: [
          'Entre a «Mi Perfil» › pestaña «👤 Datos personales».',
          'En «Identificación», revise su nombre (obligatorio) y complete tipo de persona, cédula y fecha de nacimiento.',
          'En «Contacto», complete su teléfono y su ocupación. Marque «Este teléfono tiene WhatsApp» si lo tiene: así otros asociados le pueden escribir desde los anuncios y el mapa.',
          'Abajo verá «Cambios sin guardar». Pulse «✔ Guardar»; si se arrepiente, pulse «Descartar cambios».',
          'Para cambiar su foto, toque su foto (o sus iniciales) arriba en «Mi Perfil».',
          'En la pestaña «🔒 Privacidad y términos» ve si ya aceptó el aviso de privacidad y los términos y condiciones de uso, con la fecha y la hora. Pulse «📄 Ver términos y condiciones» para leerlos.',
        ],
        consejos: ['Sus cuotas están en el menú «Mis Cuotas».'],
        imagenes: [img('02-perfil', 'Mi Perfil: datos personales y de contacto.')],
        ruta: '/dashboard/perfil', hecho: 'perfil',
      },
      {
        id: 'direcciones', icono: '📍', titulo: 'Registre su dirección',
        resumen: 'Puede tener varias direcciones y marcar una como principal.',
        pasos: [
          'En «Mi Perfil», abra la pestaña «Direcciones» y pulse «➕ Agregar Dirección».',
          'Escriba la dirección (obligatoria) y elija país, provincia, distrito y corregimiento.',
          'Si quiere, use «Elegir en el mapa» para guardar el punto exacto en Google Maps.',
          'Marque «⭐ Dirección principal» y pulse «Guardar».',
        ],
        imagenes: [img('02b-direcciones', 'Mis Direcciones: la principal se marca con ⭐.')],
        ruta: '/dashboard/perfil', hecho: 'direccion', opcional: true,
      },
      {
        id: 'seguridad', icono: '🔒', titulo: 'Proteja su cuenta',
        resumen: 'Cambie su contraseña cuando quiera y active la verificación en dos pasos.',
        pasos: [
          'Pulse «Ir a esta pantalla» (Seguridad y cuenta).',
          'Contraseña: escriba la actual, la nueva (la lista le indica los requisitos) y repítala. Pulse «Guardar contraseña».',
          'Verificación en dos pasos: instale en su celular Google Authenticator o Microsoft Authenticator.',
          'Pulse «Activar verificación», escanee el código QR con la aplicación, escriba el código de 6 dígitos y una frase de recuperación (distinta de su contraseña). Pulse «Confirmar y activar».',
          'Guarde la frase en un lugar seguro: si pierde el teléfono, en el inicio de sesión toque «No tengo acceso a mi autenticador» y escríbala: la verificación se desactiva y entra con su contraseña.',
          'Desde entonces, al ingresar se le pedirá el código de la aplicación además de la contraseña.',
        ],
        consejos: ['Es muy recomendable: aunque alguien conozca su contraseña, no podrá entrar sin su celular.'],
        imagenes: [img('03-seguridad', 'Seguridad y cuenta: contraseña y verificación en dos pasos.')],
        ruta: '/dashboard/seguridad', hecho: 'dos_pasos', opcional: true,
      },
      {
        id: 'app-movil', icono: '📱', titulo: 'Use la app en su teléfono',
        resumen: 'La app AgroAzuero (Android) usa la misma cuenta y los mismos datos que la web, pensada para usarla en el campo.',
        pasos: [
          'Pida a su capítulo el archivo de instalación (APK) y ábralo en el teléfono. Las versiones nuevas se instalan encima, sin desinstalar.',
          'Entre con su mismo correo y contraseña (y el código de verificación si lo activó). Puede entrar con su huella.',
          'Acepte las notificaciones: le llegan los avisos de la campana aunque la app esté cerrada.',
          'En «Fincas», abra una finca: ve su foto, su estado, el mapa con los potreros y las reses que hay en cada potrero (propias o ajenas en alquiler).',
          'Al crear o editar una finca, toque el mapa donde está (puede arrastrar el punto para corregirlo) o párese dentro de ella y toque «Usar GPS». El botón «🛰️ Satélite» de la esquina del mapa cambia a la vista satelital (y «🗺️ Mapa» la regresa); ayuda a ubicarla. El botón de pantalla completa abre el mapa grande: marque o arrastre el punto ahí y toque «Listo».',
          'Si no sabe dónde queda en el mapa, escriba el nombre de un lugar cercano en «Buscar lugar» (por ejemplo, Cerro Quema Los Santos) y toque «Buscar». Elija el lugar en la lista: el mapa se mueve ahí. Luego toque el mapa donde está la finca.',
          'Si la finca es suya, toque un potrero para cambiar su estado o su foto, o «Editar y redibujar» (marque o arrastre los puntos tocando el mapa o caminando el lindero con «Mi posición»). Con «Nuevo potrero» dibuja uno nuevo.',
          'En «Reses» use los filtros (mías en mis fincas, mías en fincas ajenas, ajenas en mi terreno) y en la ficha de cada res tome su foto con la cámara.',
          'En la ficha de la res, en «Gastos», toque «Registrar gasto» y elija el tipo: son los mismos tipos que en la web. Si el tipo tiene una unidad habitual (dosis, kg), se escribe sola.',
          'En «Mis Reses», el botón «🐖 Cerdos» de arriba abre Mis Cerdos. Con + registra una compra o una camada. Al registrar un lote elija el corral (con «+ Corral» crea uno nuevo), escriba el peso en libras y pague por total, por cerdo o por libra. Cada lote tiene sus pestañas arriba: «📋 Resumen», «📊 Números», «🧾 Gastos», «⚖️ Pesajes», «💉 Sanidad», «💰 Ventas» y «✝️ Bajas». En «📋 Resumen», «📌 Qué le toca» le dice lo que conviene hacer ahora (una aplicación, pesar, anotar el alimento, poner un precio o vender) con su botón; también ve la utilidad y el crecimiento. En «📊 Números» están la conversión, los indicadores en colores, el costo por cerdo de cada rubro y la proyección (toque «✏️ Precio» para cambiar el precio por libra). En cada pestaña, el botón de arriba anota: «Anotar gasto» (el alimento en sacos, quintales, libras o kilos), «⚖️ Anotar pesaje», «💉 Anotar aplicación» (con sus días de retiro; en el calendario toque una línea para anotarla), «💰 Registrar venta» (por libra en pie, en canal o por cerdo, con la merma si pesó al salir) y «✝️ Registrar baja». También puede vender con «💰 Vender» en el resumen. Los avisos de vacunas abren el lote. La venta queda en «Mis Ventas» de la web, con su comprobante.',
          'Toque un anuncio de la cinta de arriba (o el aviso «👆 Toque aquí para ver el anuncio», que aparece debajo mientras hay anuncios) para verlo completo y llamar o escribirle por WhatsApp a quien lo publicó. Si es una votación (🗳️ «Votar»), toque su opción para votar: su respuesta queda con fondo verde.',
          'En «Inicio», arriba a la derecha junto a la campana, toque su foto (o sus iniciales): ahí tiene «Foto de perfil», «Cambiar contraseña», «Mi cuenta» y «Cerrar sesión».',
          'En «Foto de perfil» (o tocando su foto en «Cuenta») puede tomar una foto, elegirla de la galería, verla o quitarla. Es la misma foto de perfil de la web.',
          'En «Inicio» (o en «Cuenta») toque «✨ Pregúntele a la guía» y escriba su duda: la IA le responde con los pasos de esta guía y un botón para ir a la pantalla.',
        ],
        consejos: [
          'El potrero debe quedar dentro del perímetro de la finca y sin montarse sobre otro: si no, la app le avisa al guardar.',
          'Si «Usar GPS» no encuentra su ubicación, encienda la «Ubicación» del teléfono, dele permiso a AgroAzuero o salga a un lugar abierto. También puede buscar un lugar cercano por su nombre y marcar el punto tocando el mapa.',
        ],
        imagenes: [],
        opcional: true,
      },
    ],
  },
  {
    titulo: '2. Sus fincas',
    descripcion: 'La finca es la base de todo: sus potreros, su agua, su producción y sus reses viven en ella.',
    pasos: [
      {
        id: 'finca', icono: '🏡', titulo: 'Registre su finca',
        resumen: 'Registre cada finca que tenga. Sin finca no puede registrar reses.',
        pasos: [
          'Entre a «Mis Fincas» y pulse «＋ Registrar Finca».',
          '«📋 General»: nombre de la finca y tamaño en hectáreas (obligatorios) y clima predominante. Al lado ve el contorno de la finca con sus hectáreas, sus potreros (si la dividió) con su color, nombre y estado, y el botón «🗺️ Ver mapa»; abajo, un resumen de terreno, producción y datos legales con enlace a cada pestaña.',
          'Si ya dibujó el área de la finca en «Mapa», el botón «📐 Según el mapa», junto al tamaño, pone las hectáreas de esa área. Luego presione «💾 Guardar Cambios de la Finca».',
          '«🌱 Terreno y Geo»: tipo de terreno, de suelo y de geografía; área del terreno en m² (le muestra cuántas hectáreas son) y porcentaje útil. La tarjeta «Comparación de superficie» le ayuda a revisar que el tamaño, el área del terreno y el área del mapa coincidan; con «📐 Usar el área del mapa» copia el área dibujada.',
          '«⚖️ Legal y Registro»: número de finca, título, tomo, folio y estado legal (si los tiene a mano). La tarjeta «Estado legal» le muestra cuántos de esos datos tiene y cuáles faltan. Abajo puede escribir notas de la finca.',
          '«🌤️ Fenómenos»: en «Asociar un fenómeno» elija uno del catálogo; antes de asignarlo ve sus meses, su efecto y la merma estimada. Arriba ve cuántos tiene activos, la mayor merma y los meses con riesgo. Cada fenómeno se puede «Desactivar» o «Quitar».',
          'Pulse «💾 Registrar Nueva Finca». Las pestañas Fenómenos, Producción y Pastos y Agua se habilitan después de guardar.',
          'En la lista de «Mis Fincas», el cuadrito 📷 junto al nombre le permite poner la foto de la finca.',
          'Debajo del nombre está la casilla «Visible en el mapa para otros asociados». Viene apagada: si la marca, los asociados de su capítulo verán esa finca en el «Mapa de fincas» (nombre, ubicación, tamaño, estado, producciones, su nombre y su WhatsApp si lo marcó). No ven sus datos legales, notas, correo ni reses. Desmárquela cuando quiera.',
        ],
        imagenes: [
          img('04-mis-fincas', 'Mis Fincas: listado con sus totales.'),
          img('04b-registrar-finca', 'Registrar Nueva Finca: pestaña General.'),
        ],
        ruta: '/dashboard/mis-fincas', hecho: 'finca',
      },
      {
        id: 'ubicacion', icono: '🗺️', titulo: 'Ubique la finca y dibuje su área',
        resumen: 'Con la ubicación, su finca aparece en el mapa y el sistema calcula distancias para mover ganado.',
        pasos: [
          'En la pestaña «📍 Ubicación» elija país, provincia, distrito y corregimiento. Si ya tiene latitud y longitud, «🌎 Detectar» los llena solo. Abajo ve la dirección completa y puede abrirla con «🌐 Abrir en Google Maps».',
          'Guarde la finca y vuelva a abrirla con el lápiz ✏️: aparece la pestaña «Mapa».',
          'Haga clic en el mapa o arrastre el marcador hasta su finca. «🎯 Usar mi GPS» toma su ubicación actual si está en la finca.',
          'Pulse «✏️ Dibujar área» y marque las esquinas del terreno (mínimo 3). Pulse «✔ Terminar»: se calcula el área.',
          'Pulse «💾 Guardar Ubicación y Área», en la tarjeta «Ubicación y área» a la derecha del mapa. Ahí también está «🎯 Usar mi GPS»; en «Compartir» puede enviar la ubicación por WhatsApp o abrirla en Google Maps.',
        ],
        imagenes: [
          img('04c-ubicacion', 'Pestaña Ubicación: país, provincia, distrito y corregimiento.'),
          img('04d-mapa', 'Pestaña Mapa: marcador y contorno de la finca.'),
        ],
        ruta: '/dashboard/mis-fincas', hecho: 'ubicacion',
      },
      {
        id: 'potreros', icono: '🌿', titulo: 'Divida la finca en potreros',
        resumen: 'Los potreros dicen dónde está su ganado, qué pasto come y cuánto descanso lleva cada área.',
        pasos: [
          'Abra la finca con ✏️ y entre a la pestaña «💧 Pastos y Agua». Arriba ve las hectáreas de pasto, la capacidad, la ocupación y el descanso; debajo, las tarjetas «Estado de la finca», «Descanso de la finca», «🌿 Potreros» y «💧 Fuentes de agua».',
          'En «🌿 Potreros» pulse «＋ Agregar potrero»: nombre, tipo de pasto y hectáreas (los tres obligatorios).',
          'Con «✏️ Dibujar» marque el potrero en el mapa: las hectáreas se calculan solas. Puede arrastrar cada punto mientras dibuja.',
          'Para corregir un potrero ya dibujado use «✋ Editar puntos»: arrastre los puntos, haga clic en el mapa para agregar uno en el lado más cercano o doble clic sobre un punto para quitarlo. «Redibujar» empieza de cero.',
          'En cada potrero elija su estado y, ya guardado, su foto (cuadrito 📷).',
          'Pulse «Guardar potreros y agua».',
          'Al mover reses con «🚚 Mover hato» la entrada y el descanso de cada potrero se registran solos; «🐄 Entró ganado» y «🚪 Salió ganado» quedan para registrar a mano.',
        ],
        consejos: ['La suma de los potreros no puede pasar del tamaño de la finca. Si la finca no se divide en potreros, la finca completa es el potrero: indique su tipo de pasto.'],
        imagenes: [
          img('05-pastos-agua', 'Pastos y Agua: estado y foto de la finca, capacidad, ocupación y potreros dibujados.'),
          img('05c-editar-puntos', '«✋ Editar puntos»: arrastre los puntos azules y pulse «Terminar».'),
        ],
        ruta: '/dashboard/mis-fincas', hecho: 'potrero',
      },
      {
        id: 'estados', icono: '🚦', titulo: 'Marque el estado de la finca y de cada potrero',
        resumen: 'El estado le dice al sistema y a los demás asociados para qué está disponible cada terreno.',
        pasos: [
          'En «Pastos y Agua» elija el estado de la finca (en la tarjeta «Estado de la finca», junto a su foto) y el de cada potrero: En producción, En alquiler, En descanso, En venta o Inutilizada.',
          '«En alquiler» ofrece el terreno para ganado de otros asociados y activa el cobro de su tarifa (vea «Alquiler de pasto»).',
          '«En venta» e «Inutilizada» sacan la finca o el potrero de las recomendaciones de «Mover hato».',
          '«En descanso» solo se puede marcar si no tiene reses dentro.',
        ],
        imagenes: [img('05d-potreros-estado', 'Cada potrero con su pasto, sus hectáreas, su estado y su foto.')],
        ruta: '/dashboard/mis-fincas', opcional: true,
      },
      {
        id: 'fotos', icono: '📷', titulo: 'Fotos de fincas, potreros y reses',
        resumen: 'Cada finca, potrero y res puede tener una foto. Solo el dueño la pone o la cambia.',
        pasos: [
          'Toque el cuadrito 📷 (o la miniatura) en Mis Fincas, en la fila del potrero en Pastos y Agua, o en Mis Reses y en la ficha de la res.',
          'Elija la foto del computador o tómela con la cámara del teléfono: el sistema la reduce antes de enviarla.',
          'Al abrirla puede hacer zoom (rueda del ratón, pellizco o botones + y −) y moverla arrastrando.',
          'Los botones flotantes ⬇ Descargar y ↗ Compartir la guardan o la envían por WhatsApp, correo, etc.',
        ],
        imagenes: [img('05e-foto', 'Foto ampliada: zoom abajo y Descargar, Compartir y Cerrar arriba.')],
        opcional: true,
      },
      {
        id: 'agua', icono: '💧', titulo: 'Registre sus fuentes de agua',
        resumen: 'Ríos, quebradas, pozos y reservorios: el sistema los usa para recomendar a dónde mover el ganado.',
        pasos: [
          'En la misma pestaña «Pastos y Agua», baje hasta «💧 Fuentes de agua» y pulse «＋ Agregar fuente».',
          'Elija el tipo (río, quebrada, pozo, ojo de agua, reservorio, acueducto u otro), un nombre opcional y si es permanente o solo de invierno.',
          'Con «📍 Ubicar en el mapa» marque dónde está.',
          'En la tarjeta «Descanso de la finca» puede dejar el cálculo automático o indicar «Sin ganado desde».',
          'Pulse «Guardar potreros y agua».',
        ],
        imagenes: [img('05b-fuentes-agua', 'Fuentes de agua y descanso de la finca.')],
        ruta: '/dashboard/mis-fincas', hecho: 'agua',
      },
      {
        id: 'produccion', icono: '🚜', titulo: 'Registre sus productos y su producción',
        resumen: 'Aquí declara lo que produce su finca (leche, huevos, café…), anota cada cosecha y lo vende.',
        pasos: [
          'Abra la finca con ✏️ y entre a la pestaña «🚜 Producción». Arriba ve la superficie de la finca, cuánto está en producción, cuánto queda libre y cuántos productos tiene activos.',
          'En la tarjeta «Agregar producción», a la derecha, elija el tipo de producción y el producto (obligatorios), el área en hectáreas (le indica cuánto tiene disponible) y las fechas. Pulse «➕ Agregar producción». Para cambiar una, pulse ✏️ en su tarjeta: el mismo formulario pasa a «Editar producción».',
          'Cada vez que produzca, pulse «📥 Producción» en la tarjeta del producto y anote fecha y cantidad: aumenta su existencia.',
          'Si su producto es leche, el mismo botón abre el «🥛 Ordeño»: escriba los litros de la mañana y de la tarde y, si quiere, cuánto fue para los terneros, la casa o se perdió. Puede anotar la mañana ahora y la tarde después.',
          'Si entrega la leche a una planta o quesera que le paga después, anote los litros en «🚚 Entregas» (o en el mismo ordeño), sin precio. La leche sale de la existencia y queda por cobrar.',
          'Cuando le paguen, pulse «💵 Registrar pago»: elija semana, quincena, mes u otras fechas, y escriba los litros que le pagan, el precio, la bonificación y los descuentos. Al pulsar «Guardar pago» se crea una sola venta con su ganancia. Si le pagan menos litros de los que entregó, se lo avisa.',
          'Si algo se dañó, se usó en la finca o se regaló, entre a «📥 Producción», elija «📤 Uso o pérdida» e indique en qué se fue: se descuenta de la existencia sin contarlo como venta.',
          'Anote lo que gasta en «💵 Gastos»: semilla, siembra, abono, fumigación, riego, mano de obra… Los gastos se guardan por ciclo o siembra; el primer ciclo se abre solo con su primer gasto.',
          'Si el gasto es por jornales, marque «👷 Es mano de obra» y escriba los jornales y el pago por día: el monto se calcula solo. Si trabajó usted o su familia, márquelo como trabajo propio y se muestra aparte.',
          'Si el gasto se aplicó solo a una parte del cultivo, escriba en «Hectáreas» cuántas hectáreas cubrió: en la lista verá cuánto le costó por hectárea.',
          'Al terminar la cosecha pulse «🔒 Cerrar ciclo». Para la próxima siembra abra otro con «+ Nuevo ciclo».',
          'En «💵 Gastos» verá lo cosechado, cuánto le cuesta producir cada kilo o unidad y si el ciclo va ganando o perdiendo. En «✏️ Datos del ciclo» puede anotar cuánto espera cosechar: el costo sale más real desde el principio.',
          'Para vender, pulse «💰 Vender»: elija comprador (externo o asociado del capítulo), cantidades y precio. El «Total de la venta» aparece abajo mientras escribe.',
          'En la venta anote los gastos (transporte, empaque, comisión): se descuentan y verá el «Neto a recibir».',
          'Si anotó sus gastos, la venta también muestra el costo de producirlo y la ganancia o pérdida, y le avisa si vende por debajo del costo. Con el ciclo abierto es un estimado; queda fijo al cerrarlo.',
        ],
        consejos: ['Si se equivocó en un pago de leche, anule esa venta: las entregas vuelven a quedar por cobrar.', 'Para la leche, cierre el ciclo al terminar cada mes y abra uno nuevo: así sabe cuánto le costó el litro ese mes.', 'Lo que se usa o se pierde no baja la ganancia de cada venta, pero sí el resultado del ciclo.', 'Se vende primero lo más antiguo: cada venta usa el costo de la cosecha de la que salió.', 'En cultivos de varios años, como naranja o café, use «Más opciones» para repartir la siembra entre varias cosechas.', 'Si un gasto sirve para varios cultivos, en «Más opciones» elija con cuáles repartirlo: se divide según las hectáreas de cada uno.', 'Solo usted ve el detalle de los gastos de su producción. El capítulo solo ve totales, en «Reportes» › «Producción vs gastos».', 'Si no encuentra el tipo de gasto que necesita, use «Otro» y descríbalo, o pida que lo agreguen a la lista.', 'El catálogo de productos lo administra el capítulo. Si su producto no aparece, pida que lo agreguen.'],
        imagenes: [img('06-produccion', 'Producción de la finca: existencia, último precio y botones Producción y Vender.')],
        ruta: '/dashboard/mis-fincas', hecho: 'produccion',
      },
    ],
  },
  {
    titulo: '3. Su ganado',
    descripcion: 'Registre cada res, sus gastos y sus traslados: así el sistema calcula costos y ganancias.',
    pasos: [
      {
        id: 'reses', icono: '🐄', titulo: 'Registre sus reses',
        resumen: 'Cada animal con su arete, raza, sexo, peso y origen.',
        pasos: [
          'Entre a «Mis Reses» y pulse «＋ Nueva Res» (necesita tener al menos una finca).',
          'Obligatorios: la finca y el sexo. Recomendados: arete o chapeta, nombre, raza, fecha de nacimiento, categoría, propósito y peso.',
          'En «Origen» indique si nació en la finca o fue comprada. Si fue comprada, anote el precio de compra: se usa para calcular la ganancia.',
          'Puede indicar madre y padre para llevar la genealogía.',
          'Pulse «Registrar Res».',
          'Si una res muere, ábrala con ✏️, cambie el «Estado» a «Muerta» y anote la fecha. En «¿De qué enfermedad murió?» escoja la enfermedad de la lista o «No sé / no fue enfermedad».',
          'Si una res se enferma, ábrala con ✏️ y entre a la pestaña «🤒 Enfermos». Anote la fecha, la enfermedad si la sospecha (o «No sé todavía») y deje el estado en «Sospecha». Pulse «🤒 Anotar caso». Cuando el veterinario lo confirme, toque «Confirmar» y anote quién lo confirmó.',
        ],
        consejos: [
          'Las enfermedades con ⚠️ son de notificación obligatoria: si sospecha de una, aparte el animal y avise a la agencia del MIDA de su región. Al guardarla, AgroAzuero recibe un aviso enseguida.',
          'Si 3 o más fincas de su distrito anotan la misma enfermedad en 2 semanas, AgroAzuero y la administración de su capítulo reciben una alerta de posible brote, sin nombres de asociados ni de fincas.',
          'Anotar la enfermedad, aunque sea sospecha, ayuda a detectar brotes en su zona a tiempo. Sus datos no se muestran con su nombre a otros asociados.',
          'Use el buscador y los filtros de cada columna para encontrar animales. Marque varias reses para las acciones de grupo.',
          'Si llegó desde la pirámide de edades de Monitoreo, pulse «Quitar este filtro» para volver a ver todas sus reses.',
          'Una res en naranja «Pastando en finca de …» está en terreno ajeno: es de un asociado y pasta en la finca de otro (alquiler de pasto).',
        ],
        imagenes: [
          img('07-mis-reses', 'Mis Reses: foto, finca y potrero de cada res; en naranja las que pastan en finca ajena.'),
          img('07b-nueva-res', 'Formulario Nueva Res.'),
        ],
        ruta: '/dashboard/mis-reses', hecho: 'res',
      },
      {
        id: 'gastos', icono: '💉', titulo: 'Anote los gastos de cada res',
        resumen: 'Vacunas, vitaminas, veterinario, alimento, transporte… Todo suma al costo del animal.',
        pasos: [
          'En «Mis Reses», abra la res con ✏️ y entre a la pestaña «Gastos» (o use la pastilla 💲 de la fila).',
          'Elija el tipo con los botones rápidos, por ejemplo 💉 Vacuna, 🌾 Alimento, 🚚 Transporte u 📦 Otro. Si el tipo tiene una unidad habitual (dosis, kg), se escribe sola; puede cambiarla.',
          'Anote fecha y monto (obligatorios), producto, dosis, proveedor y notas. Pulse «Registrar Gasto».',
          'En los gastos de salud (vacuna, vitamina, desparasitante, medicamento, veterinario o inseminación) elija también «Para qué enfermedad», o «Prevención / ninguna».',
          'La pestaña muestra el costo total: precio de compra más todos los gastos.',
        ],
        imagenes: [img('08-gasto-res', 'Ficha de la res con sus pestañas Datos, Genealogía, Gastos y Traslados.')],
        ruta: '/dashboard/mis-reses', hecho: 'gasto',
      },
      {
        id: 'compartido', icono: '🧾', titulo: 'Reparta un gasto entre varias reses',
        resumen: 'Si compró un saco de alimento o una vacuna para todo el lote, regístrelo una vez y el sistema lo reparte.',
        pasos: [
          'En «Mis Reses» marque las reses del lote y pulse «💵 Gasto compartido».',
          'Elija el tipo, la descripción, la cantidad y la unidad, el costo total (obligatorio), la fecha y el proveedor.',
          'Elija cómo repartir: partes iguales, por peso o por unidad animal. Al elegir el tipo, el sistema le sugiere la unidad y la forma de repartir; puede cambiarlas.',
          'A la derecha, en «Reses incluidas», revise la vista previa (lo que le toca a cada res) y pulse «Registrar y repartir».',
          'En «🧾 Gastos compartidos» ve arriba el total, lo gastado en transporte y en salud, y la fecha del último registro. Filtre por tipo o busque una compra: al elegirla, a la derecha ve cómo se repartió entre las reses y puede «Anular compra completa».',
        ],
        imagenes: [
          img('07c-seleccion', 'Marque las reses: las acciones de grupo muestran cuántas eligió.'),
          img('09-gasto-compartido', 'Gasto compartido con la vista previa del reparto.'),
        ],
        ruta: '/dashboard/mis-reses', hecho: 'compartido', opcional: true,
      },
      {
        id: 'mover', icono: '🚚', titulo: 'Mueva el hato y registre el transporte',
        resumen: 'El sistema le recomienda a qué finca mover el ganado según pasto, agua, descanso y capacidad.',
        pasos: [
          'En «Mis Reses» marque reses de una misma finca y pulse «🚚 Mover hato».',
          'Elija el medio (🐄 arreo a pie o 🚚 camión) y la época (verano o invierno).',
          'Revise la lista de fincas candidatas, propias o de otros asociados (alquiler de pasto): cada una trae puntaje, distancia, tiempo y paradas de agua. Las fincas y potreros «En venta» o «Inutilizada» no aparecen.',
          'Elija la finca y, si tiene potreros, el potrero al que entran (para cambiar de potrero dentro de la misma finca, elija la fila «🔁 Misma finca»). Sin potreros, la finca es el potrero.',
          'Indique la fecha y, si hubo, el costo de transporte: se reparte en partes iguales como gasto de cada res.',
          'Pulse «Mover hato aquí». En «🕓 Movimientos» ve el historial y puede agregar el costo después con «＋ Costo».',
        ],
        imagenes: [img('10-mover-hato', 'Movimiento de hato: mapa, requisitos y fincas candidatas.')],
        ruta: '/dashboard/mis-reses', hecho: 'movimiento', opcional: true,
      },
      {
        id: 'alquiler', icono: '🏷️', titulo: 'Cobre o pague el alquiler de pasto',
        resumen: 'Si reses de otros asociados pastan en su finca, cobre por los días que estuvieron. Si las suyas pastan en finca ajena, vea lo que debe.',
        pasos: [
          'En «🏷️ Alquiler de pasto» › «⚙️ Tarifas de mis fincas» toque la pastilla de la finca (el punto verde indica que ya cobra) y elija la forma de cobro: por cabeza al mes, por cabeza al día, por hectárea al mes o monto fijo al mes.',
          'Ponga el precio de la finca y, si quiere, un precio distinto en algún potrero (mejor pasto, con agua…). Vacío usa el de la finca.',
          'Los días se cuentan solos: la app registra cuándo entra y sale cada res (Mover hato, Entregar al dueño, ventas y bajas).',
          'En «💵 Por cobrar» elija hasta qué fecha cobrar, revise las reses y pulse «Generar cobro». El dueño de las reses recibe el aviso y el gasto queda en cada res.',
          'El pago se hace fuera del sistema (efectivo, Yappy, transferencia). Cuando le paguen, marque «✅ Pagado»: el dueño de las reses recibe el aviso. «↩ Pendiente» lo deshace.',
          'Si se equivocó, «Anular» quita el gasto de las reses y esos días se pueden volver a cobrar. Solo se puede anular el último cobro de cada asociado.',
          'Si sus reses pastan en finca ajena, en «🧾 Cobros y pagos» ve lo que debe. Arriba de cada columna puede filtrar por número, tipo, finca, asociado, fecha del período o estado; «✕ Limpiar» quita los filtros.',
        ],
        consejos: [
          'Un mes se cuenta como 30 días. Cada cobro empieza el día siguiente al último, así ningún día se cobra dos veces: puede cobrar cada fin de mes.',
          'Si una res que pasta en finca ajena se vende, muere o se entrega, deja de contar para el alquiler desde la fecha de la baja.',
          'Una res que pastó en finca ajena no se puede eliminar, porque se perdería el alquiler. Cambie su estado (vendida, muerta…) en lugar de eliminarla.',
        ],
        imagenes: [img('18-alquiler-pasto', 'Tarifas de mis fincas: forma de cobro, precio de la finca y precio por potrero.')],
        ruta: '/dashboard/alquiler-pasto', opcional: true,
      },
    ],
  },
  {
    titulo: '4. Ventas y compras',
    descripcion: 'Venda reses y productos, y consulte cuánto ganó y cuánto gastó.',
    pasos: [
      {
        id: 'vender', icono: '💰', titulo: 'Venda reses',
        resumen: 'Venda a un comprador externo o a otro asociado. Si vende a un asociado, las reses pasan a su nombre.',
        pasos: [
          'En «Mis Reses» marque las reses y pulse «💰 Vender».',
          'Comprador: «Externo» (nombre, cédula o RUC, teléfono) o «Asociado del capítulo».',
          'Precio: por kilo en pie (anote el peso de venta de cada res) o por cabeza.',
          'Gastos de la venta: transporte, comisión de subasta, guía de movilización, impuestos, pesaje… Se descuentan del total.',
          'Pago al contado o a crédito (con fecha de vencimiento). Pulse «Registrar venta»: verá el neto, el costo y la ganancia, y podrá descargar el comprobante.',
        ],
        imagenes: [img('11-vender', 'Venta de reses: comprador, precio, gastos y pago.')],
        ruta: '/dashboard/mis-reses', hecho: 'venta', opcional: true,
      },
      {
        id: 'mis-ventas', icono: '📈', titulo: 'Consulte sus ventas',
        resumen: 'Todo lo vendido (reses, cerdos y productos) con su ganancia, por mes, producto y región.',
        pasos: [
          'Entre a «Mis Ventas». Filtre por periodo, tipo, producto, comprador, región, pago y estado.',
          'Para ver lo que le ha comprado una persona, escriba su nombre (o parte de él) en «Comprador». Los totales, los gráficos y el listado cambian con ese filtro.',
          'Las tarjetas muestran el neto vendido, las reses vendidas, las ventas de productos, lo que le deben y la ganancia en reses y en productos. Los productos sin gastos anotados dicen «sin gastos registrados».',
          'Vea el «📊 Resumen» o el «🗺️ Mapa por región». Exporte a CSV o descargue el comprobante de cada venta.',
        ],
        imagenes: [img('12-mis-ventas', 'Mis Ventas: totales, ganancia y gráficos.')],
        ruta: '/dashboard/mis-ventas',
      },
      {
        id: 'mis-compras', icono: '🛒', titulo: 'Consulte sus compras y gastos',
        resumen: 'Todo lo que pagó: reses compradas, productos de otros asociados e insumos (alimento, vacunas, transporte…).',
        pasos: [
          'Entre a «Mis Compras». Filtre por periodo, tipo, concepto, proveedor, región y estado.',
          'Vea el total comprado, el ganado, los insumos y lo que tiene por pagar.',
          'Revise los paneles por concepto, por proveedor y por mes, o el mapa por región. Exporte a CSV.',
        ],
        consejos: ['Las compras a otros asociados aparecen solas cuando ellos registran la venta a su nombre.'],
        imagenes: [img('13-mis-compras', 'Mis Compras: lo pagado por concepto y por mes.')],
        ruta: '/dashboard/mis-compras',
      },
      {
        id: 'mis-cerdos', icono: '🐖', titulo: 'Lleve sus lotes de cerdos',
        resumen: 'Cada lote de cerdos, comprado o nacido en su finca, hasta la venta: cuánto crece, su sanidad, lo que costó, lo que gastó y lo que ganó.',
        pasos: [
          'Primero cree sus corrales: toque «🏠 Corrales», luego «➕ Nuevo corral», y anote la finca, el nombre y el área en m². Verá cada corral como libre, ocupado o en limpieza.',
          'Toque «➕ Registrar compra». Ponga un nombre al lote, la fecha, la finca y el corral, cuántos cerdos compró, el peso total en libras, la edad al ingreso, los machos y las hembras.',
          'En «Precio de la compra» elija cómo pagó: «Total», «Por cerdo» o «Por libra». El sistema calcula el costo total, el costo por cerdo y el peso promedio.',
          'Si los lechones nacieron en su finca, toque «🐷 Registrar camada». Anote la fecha de nacimiento, los nacidos vivos, los nacidos muertos, el peso total al nacer en libras, los machos y las hembras, y la cerda madre. La camada no tiene costo de compra: su costo son los gastos que le anote.',
          'Toque el lote para abrirlo. Arriba están sus pestañas: «📋 Resumen», «📊 Números», «🧾 Gastos», «⚖️ Pesajes», «💉 Sanidad», «💰 Ventas» y «✝️ Bajas». Al bajar por la página, las pestañas se quedan a la vista.',
          'En «📋 Resumen», la tarjeta «📌 Qué le toca» le dice lo que conviene hacer ahora: una aplicación del calendario, pesar el lote, anotar el alimento, poner un precio o vender. Toque el botón de la línea para ir directo.',
          'En «🧾 Gastos» anote el alimento, las vacunas y medicinas, el veterinario, la mano de obra y otros gastos del lote.',
          'Cuando el gasto es de alimento, indique la cantidad y la unidad: sacos, quintales (100 lb), libras o kilos. Si son sacos, escriba cuánto pesa cada saco (viene puesto 100 lb). Elija también la etapa del alimento.',
          'En «📊 Números», la tarjeta «🌽 Alimento y conversión» muestra cuánto alimento comió el lote, cuánto lleva cada cerdo y la conversión: cuántos kilos de alimento hicieron falta para cada kilo de cerdo.',
          'Pese los cerdos cada 2 o 3 semanas. En «⚖️ Pesajes» anote la fecha, cuántos cerdos pesó y cuánto pesaron juntos, en libras. No hace falta pesarlos todos: una parte del lote sirve.',
          'En «📋 Resumen», la tarjeta «⚖️ Crecimiento» muestra la etapa del lote (Pre-inicio, Inicio, Crecimiento o Engorde), el peso promedio en libras y kilos, cuántas libras gana cada cerdo por día, los días que lleva y la fecha estimada de venta.',
          'En «💉 Sanidad» anote cada vacuna, desparasitante o medicina: la fecha, el producto, la dosis, cuántos cerdos trató, los días de retiro (vienen en la etiqueta), el costo, quién la aplicó y para qué enfermedad es (o «Prevención / ninguna»). Si pone un costo, queda también en «🧾 Gastos».',
          'Si ve cerdos enfermos que todavía no mueren, toque «🤒 Anotar enfermos» en el «📋 Resumen» o vaya a «💉 Sanidad», en «Casos de enfermos». Anote cuántos, la enfermedad si la sospecha (o «No sé todavía») y deje el estado en «Sospecha». Cuando el veterinario lo confirme, toque «Confirmar» y anote quién lo confirmó. «📌 Qué le toca» le recuerda las sospechas de las últimas 2 semanas.',
          'En «💉 Sanidad» también ve el calendario sugerido del lote: qué toca, qué ya se hizo y qué está atrasado. Toque «Anotar» en una línea para registrarla.',
          'Si un cerdo muere o sale del lote sin venderse, anótelo en «✝️ Bajas». Si murió, en «¿De qué enfermedad?» escoja la enfermedad o «No sé / no fue enfermedad».',
          'Cuando venda, toque «💰 Vender» arriba del lote (o la pestaña «💰 Ventas»): anote cuántos cerdos vende y elija «Libra en pie», «Libra en canal» o «Por cabeza». Escriba el peso en libras, el precio y los datos del comprador.',
          'En canal anote el peso en pie y el peso en canal: el sistema calcula el rendimiento (lo normal es 75 a 80 %). Si pesó los cerdos antes de subirlos al camión, anote el «Peso al salir de la finca» y verá la merma del viaje.',
          'En «Gastos de la venta» toque «Transporte», «Entrega», «Comisión» u otro y escriba el monto: se descuentan del total. Elija «Contado» o «Crédito» (con la fecha en que vence) y pulse «💰 Registrar venta». Al terminar puede ver el comprobante.',
          'En «📋 Resumen» verá los cerdos en pie, el costo total, los ingresos, la utilidad, el costo por cerdo y la mortalidad. Cuando vende o da de baja el último cerdo, el lote pasa a «Cerrados».',
          'En «📊 Números», la tarjeta «📊 Indicadores y presupuesto» muestra en verde, amarillo o rojo la mortalidad, la conversión y cuánto del costo se fue en alimento. Abajo, cada rubro (alimento, compra del lechón, sanidad, servicios, mano de obra y flete, imprevistos) muestra lo gastado por cerdo al lado de lo normal.',
          'En un lote activo, la tarjeta «🔮 Proyección» de «📊 Números» calcula cuánto espera recibir y ganar si vende los cerdos en pie al peso de venta. Usa el precio por libra de su última venta de cerdos; con «✏️ Cambiar precio» pone otro solo para ese lote. Si nunca ha vendido cerdos, toque «✏️ Poner precio».',
        ],
        consejos: [
          'En el teléfono, al abrir un lote la lista se esconde para darle todo el espacio. Toque «← Mis lotes» para volver a la lista.',
          'Si el lote va en pérdida, el sistema le dice en cuánto debe vender cada cerdo que queda para no perder.',
          'La venta queda también en «Mis Ventas», con su comprobante (📄). Si se equivocó, anúlela allí: los cerdos vuelven al lote. Una baja se borra con 🗑️.',
          'Si no encuentra el tipo de gasto que necesita, use «Otro» y descríbalo, o pida que lo agreguen a la lista.',
          'Los nacidos muertos de una camada se muestran aparte: no cuentan en los cerdos del lote ni en su mortalidad.',
          'Cuando el peso promedio llega al peso de venta (unas 210 a 240 lb), el lote muestra «✅ Listo para vender». En un lote comprado también avisa cuando lleva los días de engorde. Si pasa del peso máximo, conviene vender: cada libra de más cuesta más alimento.',
          'La ganancia por día se calcula desde el peso al ingreso. Si no lo anotó, se calcula desde el primer pesaje.',
          'Un pesaje equivocado se borra con 🗑️ y se anota de nuevo.',
          'Cuando un corral se vacía, sea por venta o porque cambió el lote de corral, queda unos días «en limpieza» (vacío sanitario) para lavarlo y desinfectarlo. Si le asigna un lote antes, el sistema le avisa y usted decide.',
          'En engorde cada cerdo necesita cerca de 1 m². Si el corral queda apretado, el lote lo avisa: con poco espacio comen menos y crecen más lento.',
          'Mientras corren los días de retiro de una medicina, el lote muestra «⛔ En días de retiro» con la fecha en que terminan. Si registra una venta en ese tiempo, el sistema le pide confirmar que los cerdos que vende no fueron tratados.',
          'El día que toca una aplicación del calendario le llega un aviso al teléfono. Si a los 3 días no la ha anotado, le llega otro.',
          'Si borra una aplicación que tenía costo, también se borra su gasto.',
          'Las enfermedades con ⚠️ son de notificación obligatoria: si sospecha de una, aparte los cerdos y avise a la agencia del MIDA de su región. Al guardarla, AgroAzuero recibe un aviso enseguida, y en «📌 Qué le toca» verá el recordatorio en rojo durante 2 semanas. Anotar la enfermedad, aunque sea sospecha, ayuda a detectar brotes en su zona; sus datos no se muestran con su nombre a otros asociados.',
          'Si 3 o más fincas de su distrito anotan la misma enfermedad en 2 semanas, AgroAzuero y la administración de su capítulo reciben una alerta de posible brote, sin nombres de asociados ni de fincas.',
          'El costo por cerdo se reparte entre todos los cerdos con que empezó el lote. Mientras el lote siga activo, ese costo todavía va a subir: compárelo al cerrar.',
          'La mortalidad sana es de 3 % o menos; pasar de 4 % es una alerta. El alimento suele ser entre 68 y 75 % del costo; ese color sale cuando el lote llega a engorde o se cierra, porque al principio pesa más la compra del lechón.',
          'Anote el agua, la luz, la cal y las reparaciones con el tipo «Servicios y mantenimiento», para que caigan en su rubro.',
          'La proyección es un estimado: usa la conversión del lote y lo que le ha costado el kilo de alimento de crecimiento y engorde. Para calcularla hacen falta un pesaje (o el peso al ingreso), el alimento anotado con su cantidad y un precio por libra.',
          'Una merma de más de 3 % es mucha: revise la distancia, el calor y el ayuno antes de cargar. La merma es solo un dato: no cambia lo que le pagan.',
          'Las ventas que hizo antes por kg siguen igual; ahora se muestran en libras.',
          'Una buena conversión está entre 2.6 y 2.9. En verde va bien; en amarillo está un poco alta; en rojo revise el desperdicio en los comederos, la salud de los cerdos y la calidad del alimento.',
          'Para ver la conversión hacen falta el peso al ingreso (o un primer pesaje) y un pesaje reciente. Un cerdo come entre 570 y 640 lb de alimento en todo el engorde.',
          'El alimento anotado antes de este cambio no tiene los kilos y no cuenta en la conversión. Si quiere que cuente, bórrelo y anótelo de nuevo con su cantidad.',
        ],
        imagenes: [],
        ruta: '/dashboard/mis-cerdos', opcional: true,
      },
      {
        id: 'mis-aves', icono: '🐔', titulo: 'Lleve sus lotes de pollos de engorde',
        resumen: 'Cada lote de pollos de engorde, desde que llegan los pollitos: su galera, su edad, el peso, las vacunas, el alimento, los gastos, las aves que mueren y lo que cuesta cada ave.',
        pasos: [
          'Primero cree sus galeras: toque «🏠 Galeras», luego «➕ Nueva galera», y anote la finca donde está, el nombre y el área en m². Cada galera es parte de una finca. El sistema le dice cuántas aves de engorde caben y si la galera está libre, ocupada o en limpieza.',
          'Toque «➕ Registrar pollitos». Ponga un nombre al lote y la fecha de llegada. Elija la finca y, dentro de ella, la galera: la lista muestra solo las galeras de esa finca. Anote cuántos pollitos compró.',
          'Anote la edad al llegar (1 si son pollitos de un día), el peso promedio en gramos si lo tiene, el proveedor y la raza o línea. Elija la raza de la lista; si la suya no está, elija «Otra…» y escríbala.',
          'En «Precio de la compra» elija «Total» o «Por pollito». El sistema calcula el costo total y el costo por pollito.',
          'Toque el lote para abrirlo. Arriba ve la galera y el espacio por ave, y las pestañas «Resumen», «Pesajes», «Sanidad», «Gastos» y «Bajas».',
          'En «Resumen», «📌 Qué le toca» le dice lo que conviene hacer ahora: desde qué fecha el lote está en edad de venta, si le toca una vacuna, si toca pesar, si van atrasados de peso, si murieron muchas aves en una semana o si hace días que no anota alimento.',
          'En las cifras ve las aves vivas, la edad en días y semanas, el costo por pollito y el costo por ave viva. Más abajo ve la gráfica de crecimiento (el peso de su lote contra el esperado), la mortalidad por semana de vida y los kilos de alimento por etapa.',
          'Una vez por semana pese una muestra: toque «⚖️ Anotar pesaje» o vaya a «Pesajes». Anote cuántos pollos pesó y cuántas libras pesaron en total. El sistema saca el promedio y lo compara con el peso esperado para esa edad.',
          'En «Sanidad» ve el calendario de vacunas por día de vida: hechas, para hoy, atrasadas y próximas. Toque «Anotar» en una vacuna para registrarla. También puede anotar medicinas fuera del calendario.',
          'Al anotar una vacuna o medicina indique para qué enfermedad es (o «Prevención / ninguna»), cómo se dio, la dosis, las aves tratadas, los días de retiro y el costo. El costo pasa solo a «Gastos».',
          'Si ve aves enfermas que todavía no mueren, toque «🤒 Anotar enfermos» o vaya a «Sanidad», en «Casos de enfermos». Anote cuántas, la enfermedad si la sospecha (o «No sé todavía») y deje el estado en «Sospecha». Cuando el veterinario lo confirme, toque «Confirmar» y anote quién lo confirmó.',
          'Para anotar alimento toque «🌽 Anotar alimento» o vaya a «Gastos» y elija el tipo alimento. Anote cuántos sacos, cuántas libras pesa cada saco, el monto y la etapa: inicio (0 a 10 días), crecimiento (11 a 24 días) o final (25 días a la venta). El sistema calcula los kilos.',
          'En «Gastos» anote también la cama o viruta, el gas, las medicinas, la luz y el agua, la mano de obra y el transporte. Toque ✏️ para corregir un gasto o 🗑️ para borrarlo.',
          'Cuando mueran aves, toque «✝️ Anotar baja» o vaya a «Bajas». Anote la fecha, cuántas y, si la sabe, la causa: enfermedad, calor, ahogo o amontonamiento, depredador, descarte o desconocida. Si elige «Enfermedad», escoja cuál de la lista o «No sé». No puede anotar más aves de las que quedan vivas.',
        ],
        consejos: [
          'En engorde caben unas 10 aves por m². Si pone más, el sistema le avisa antes de guardar: con poco espacio crecen menos y se enferman más.',
          'Cuando una galera se vacía, queda unos 15 días «en limpieza» (vacío sanitario) para lavarlo y desinfectarlo. Si le asigna un lote antes, el sistema le avisa y usted decide.',
          'Un pollo de engorde suele venderse entre los 42 y los 49 días de edad.',
          'Anote las bajas el mismo día que pasan. Si en una semana muere más del 1 % del lote, «📌 Qué le toca» le avisa. Si una causa se repite, le da un consejo.',
          'Lo aceptable en todo el lote es hasta un 5 % de mortalidad.',
          'Pese de 10 a 20 pollos tomados de distintas partes de la galera. Si van más de un 10 % por debajo del peso esperado, «📌 Qué le toca» le avisa.',
          'Mientras dure el retiro de una medicina, el lote muestra «⛔ En retiro»: no venda ni mate esas aves antes de esa fecha.',
          'Si los pollitos llegan con varios días de nacidos, las vacunas de días anteriores salen como «Antes de llegar».',
          'Las enfermedades con ⚠️ son de notificación obligatoria: si sospecha de una, aparte las aves y avise a la agencia del MIDA de su región. Al guardarla, AgroAzuero recibe un aviso enseguida, y en «📌 Qué le toca» verá el recordatorio en rojo durante 2 semanas.',
          'Si 3 o más fincas de su distrito anotan la misma enfermedad en 2 semanas, AgroAzuero y la administración de su capítulo reciben una alerta de posible brote, sin nombres de asociados ni de fincas.',
          'Anotar la enfermedad, aunque sea sospecha, ayuda a detectar brotes en su zona a tiempo. Sus datos no se muestran con su nombre a otros asociados.',
          'Si borra una baja, esas aves vuelven al lote. Si ya no quedan aves vivas, el lote se cierra y la galera queda en limpieza.',
          'Si se equivocó al registrar el lote, toque ✏️ para corregirlo. Con 🗑️ lo elimina, solo si no tiene gastos, bajas, pesajes ni vacunas.',
        ],
        imagenes: [],
        ruta: '/dashboard/mis-aves', opcional: true,
      },
    ],
  },
  {
    titulo: '5. Su capítulo',
    descripcion: 'Cuotas de asociado y anuncios para todo el capítulo.',
    pasos: [
      {
        id: 'cuotas', icono: '💳', titulo: 'Revise y pague sus cuotas',
        resumen: 'Su estado de cuenta con el capítulo: meses pagados, pendientes y vencidos, y sus recibos.',
        pasos: [
          'Entre a «Mis Cuotas». Arriba ve su deuda vencida, el próximo vencimiento, los pagos por verificar y su saldo a favor.',
          '«Mis meses» muestra cada mes del año con su estado (pagado, pendiente o vencido).',
          'Después de pagar por Yappy, transferencia o depósito, toque «Pagar» (en el teléfono, «Reportar un pago»). Indique el monto, el método y la fecha, y adjunte la captura o la foto del comprobante, o escriba el número de referencia.',
          'Antes de enviar ve a qué cuotas se aplicará. El pago queda «Por verificar» y al tesorero le llega un aviso.',
          'Cuando el tesorero lo aprueba, el pago se aplica a sus cuotas, empezando por la más vieja, y le llega un aviso. Si el monto no coincidía con el comprobante, el tesorero lo corrige y usted ve el monto que reportó.',
          'Si lo rechaza, le llega un aviso con el motivo. Corrija y repórtelo de nuevo.',
          'También puede entregarle el pago al tesorero: él lo registra y usted lo ve aquí.',
          'En «Mis pagos» descargue el recibo en PDF de cada pago aprobado (en el teléfono, el botón «Recibo»).',
        ],
        consejos: ['Mientras el pago está «Por verificar», puede anularlo si se equivocó.'],
        imagenes: [img('14-mis-cuotas', 'Mis Cuotas: resumen y meses del año.')],
        ruta: '/dashboard/mis-cuotas',
      },
      {
        id: 'anuncios', icono: '📢', titulo: 'Publique avisos en la cinta de anuncios',
        resumen: 'Anuncie ventas, reuniones o avisos importantes: su mensaje corre en la cinta de todo su capítulo.',
        pasos: [
          'Pulse «＋ Anunciar» arriba, o entre a «Anuncios».',
          'Escriba el mensaje (5 a 200 caracteres) y elija el tipo: información, aviso, urgente (el texto brilla en rojo) o celebración.',
          'Elija cuánto dura (cantidad en minutos, horas o días: de 5 minutos a 30 días), desde cuándo (ya viene con la fecha y hora actual; cámbiela para programarlo) y, si quiere, un enlace para dar más información (ubicación en Google Maps, fotos, un formulario o una página; en la cinta sale un «↗» para abrirlo). Revise la vista previa y pulse «Publicar».',
          'En «Mis anuncios» puede editar el texto, duplicarlo o desactivarlo antes de que venza. Para desactivarlo (ahí o tocándolo en la cinta, «Desactivar anuncio») debe confirmar que es usted: con su contraseña, con el código de su autenticador si tiene la verificación en dos pasos, o en la app del teléfono con su huella si entra con huella.',
          'Votaciones: los anuncios con 🗳️ y la etiqueta «Votar» en la cinta son votaciones del capítulo. Tóquelo y toque su opción: queda con fondo verde. Después de votar ve el conteo; puede cambiar su voto mientras la votación esté abierta.',
        ],
        consejos: ['Puede tener hasta 2 anuncios vigentes a la vez. Al tocar su anuncio en la cinta, los demás ven su teléfono y lo pueden llamar o escribirle por WhatsApp: mantenga su teléfono al día en «Mi perfil».', 'Los anuncios con groserías, insultos o lenguaje ofensivo no se publican: el sistema le avisa para que corrija el texto.', 'El voto es secreto: nadie ve qué votó usted, solo el conteo. Votan todos los usuarios del capítulo (un voto por persona), y la votación cierra cuando vence el anuncio. Para que sea válida debe votar al menos el porcentaje de quórum (normalmente 51 %): en la votación ve cuántos han votado de cuántos y cuántos votos faltan.', 'Si le rechazan 3 anuncios en 7 días, no podrá publicar durante 7 días. La administración o la tesorería de su capítulo también pueden suspenderle los anuncios por lenguaje ofensivo; le llega un aviso con el motivo y hasta cuándo dura, y sus anuncios salen de la cinta.'],
        imagenes: [img('15-anuncios', 'Anuncios: formulario, vista previa y la lista de sus anuncios.')],
        ruta: '/dashboard/anuncios', hecho: 'anuncio', opcional: true,
      },
    ],
  },
  {
    titulo: '6. Mapas y reportes',
    descripcion: 'Vea sus fincas en el mapa y analice el estado de sus potreros.',
    pasos: [
      {
        id: 'mapa', icono: '🌎', titulo: 'Mapa de fincas',
        resumen: 'Sus fincas en el mapa con sus potreros, sus fuentes de agua y el ganado, y las fincas que otros asociados de su capítulo decidieron mostrar.',
        pasos: [
          'Entre a «Mapa». Filtre por producción, tipo de pasto, fuente de agua, potreros o descanso, provincia y hectáreas.',
          'Toque una finca para ver su resumen. Con 📤 comparte la ubicación.',
        ],
        imagenes: [img('16-mapa', 'Mapa de fincas con su resumen.')],
        ruta: '/dashboard/mapafincas',
      },
      {
        id: 'reporte-potreros', icono: '🌱', titulo: 'Informe Mis Potreros',
        resumen: 'Estado de cada potrero (en producción, en descanso, en alquiler), su pasto, su carga y su agua.',
        pasos: [
          'Entre a «Reportes» › «Mis Potreros». Filtre por periodo, finca, estado, pasto, agua y ubicación.',
          'Revise los indicadores, los gráficos y el mapa de calor (con botón para ocultar las etiquetas).',
          'Pulse «🖨 Imprimir informe PDF» o «Exportar CSV».',
        ],
        imagenes: [img('17-reporte-potreros', 'Informe Mis Potreros: indicadores y filtros.')],
        ruta: '/dashboard/reporte-potreros',
      },
      {
        id: 'reporte-balance', icono: '💹', titulo: 'Producción vs gastos',
        resumen: 'Compare lo que producen sus fincas con lo que le cuestan, por región, finca, potrero y producto, y vea la proyección de los próximos meses.',
        pasos: [
          'Entre a «Reportes» › «Producción vs gastos». Elija el período y, si quiere, la provincia, el distrito, el corregimiento, la finca, el potrero, el tipo y el producto.',
          'Arriba verá la producción, los gastos, la ganancia o pérdida con su margen y la proyección. Cambie los meses en «Proyección a»; si no está el que busca, elija «Otro…» y escriba los meses (hasta 60).',
          'El gráfico «Mes a mes» compara la producción y los gastos de cada mes; la parte clara de la derecha es la proyección.',
          'Debajo, «¿En qué se gasta?» muestra sus gastos por tipo y «Lo que más deja» muestra en barras la ganancia (verde) o la pérdida (roja) de cada uno; la raya marca el cero.',
          'En la tabla, use «Agrupar por» para ver el resultado por producto, tipo, finca, potrero o región. Toque una línea para desplegar su detalle: el mes a mes, los gastos por tipo y el reparto por finca o por producto. Dentro, toque un mes, un tipo de gasto o una finca para abrir su desglose: un mes o una finca muestran la producción por producto y los gastos por tipo; un tipo de gasto muestra en qué mes y en qué finca se gastó. Los «Gastos de venta» salen por concepto: cuánto en transporte, cuánto en impuesto, etc.',
          'Pulse «🖨 Imprimir informe PDF» para el informe ejecutivo con el resumen, el gráfico, los gastos por tipo, lo que más deja, el detalle y, al final, el desglose de cada línea (mes a mes, gastos por tipo y por finca o producto, cada uno ya abierto); cada página lleva al pie su nombre, un código propio de esa emisión (en negrilla y en un pequeño código QR, para comprobar que las páginas son del mismo informe), la fecha y hora en que se generó y el número de página, o «⬇ Exportar CSV» para llevarse la tabla.',
        ],
        consejos: [
          'La producción suma las ventas reales más lo cosechado que aún no vende, valorado con el precio del producto en la finca.',
          'El potrero solo aplica al ganado: cada gasto o venta de una res cuenta en el potrero donde estaba ese día.',
          'En el ganado cuentan las ventas de reses, sus gastos y la compra de animales. El trabajo propio o de la familia se muestra aparte y no se suma.',
          'Los cerdos también entran: las ventas, los gastos y la compra de cada lote de «Mis Cerdos» (las camadas nacidas en la finca no tienen compra). Cada lote cuenta en su finca, o en «Sin finca» si no la tiene.',
          'El capítulo solo ve totales; el detalle de sus gastos lo ve únicamente usted.',
        ],
        imagenes: [],
        ruta: '/dashboard/reporte-balance',
      },
      {
        id: 'reporte-enfermedades', icono: '🦠', titulo: 'Estadísticas de enfermedades',
        resumen: 'Vea los casos de enfermos, las muertes y los tratamientos que anotó en sus aves, cerdos y reses, por enfermedad, zona y semana.',
        pasos: [
          'Entre a «Reportes» › «Enfermedades». Elija el período y, si quiere, la especie y la enfermedad.',
          'Arriba verá los casos de enfermos (en sospecha y confirmados), los animales enfermos, las muertes por enfermedad, los tratamientos y las fincas con registros. «⚠️ De notificación obligatoria» cuenta los registros de enfermedades que se reportan al MIDA.',
          '«Por enfermedad» muestra cada enfermedad con sus casos, enfermos, muertes, tratamientos y fincas. «Por semana» muestra en barras los casos (naranja) y las muertes (rojo) de cada semana.',
          '«Por zona» agrupa por provincia y distrito. «💊 Productos más usados» muestra las medicinas que anotó para cada enfermedad, y «Registros» la lista de lo anotado, con la finca.',
          'Si aparece «🚨 Posibles brotes», la misma enfermedad se anotó en 3 o más fincas de un distrito en las últimas 2 semanas.',
        ],
        consejos: [
          'Los datos salen de lo que anota en «Mis Aves», «Mis Cerdos» y «Mis Reses»: las bajas o la muerte con su enfermedad, las medicinas con «Para qué enfermedad» y los casos de enfermos.',
          'Usted ve solo sus fincas y animales. La administración de su capítulo ve totales por zona y semana, sin su nombre ni el de su finca.',
          'Los informes que AgroAzuero comparte con proveedores de medicamentos son anónimos: solo totales por provincia y mes.',
        ],
        imagenes: [],
        ruta: '/dashboard/enfermedades-estadisticas',
      },
      {
        id: 'reporte-lecheria', icono: '🥛', titulo: 'Informe de Lechería',
        resumen: 'Fincas y potreros con pasto apto para lechería de su capítulo y si están disponibles, en descanso u ocupados.',
        pasos: [
          'Entre a «Reportes» › «Lechería».',
          'Las tarjetas cuentan los potreros disponibles, en descanso (con los días que faltan), ocupados y no disponibles; tóquelas para filtrar.',
          'Filtre por provincia, pasto o búsqueda, o marque «Solo en alquiler». Con 📍 abre la ubicación en el mapa.',
          'Pulse «Exportar CSV» para llevar la lista a Excel.',
        ],
        imagenes: [img('19-reporte-lecheria', 'Lechería: potreros disponibles, en descanso, ocupados y no disponibles.')],
        ruta: '/dashboard/reporte-lecheria',
      },
      {
        id: 'ia', icono: '✨', titulo: 'Use la IA para entender sus datos',
        resumen: 'Una inteligencia artificial le responde dudas sobre el sistema, le explica sus reportes en palabras y le recomienda qué hacer con sus potreros.',
        pasos: [
          'En «Guía del asociado», arriba, use «✨ Pregúntele a la guía»: escriba su duda (por ejemplo, «¿cómo alquilo un potrero?») y pulse «Preguntar». También puede tocar una de las preguntas de ejemplo. Debajo de la respuesta, «➜ Ir a …» lo lleva a la pantalla. En la app del teléfono está en «Inicio».',
          'En «Reporte de producción», «Lechería» y «Alquiler de pasto», pulse «✨ Explicar con IA»: le resume lo que muestran las cifras de la pantalla, con lo importante y una sugerencia. Use primero los filtros si quiere que explique solo una parte.',
          'En «Mis Fincas», pulse «✨ Recomendaciones para mis potreros»: revisa sus potreros (ocupación, descanso y capacidad) y le dice cuáles están listos para recibir ganado, cuáles deben seguir descansando y cuáles conviene rotar.',
          'Debajo de cada respuesta puede «📋 Copiar» el texto o pulsar «↻ Volver a generar».',
        ],
        consejos: ['Cada usuario tiene un número de consultas por día; debajo de la respuesta ve cuántas le quedan.', 'La IA trabaja con sus datos del sistema: si un dato está incompleto, la respuesta también. Revísela antes de decidir.'],
        imagenes: [],
        opcional: true,
      },
    ],
  },
];

export const TODOS_LOS_PASOS: PasoGuia[] = GUIA.flatMap(s => s.pasos);
