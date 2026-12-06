# Plan: notificaciones push en AgroAzuero (adaptado de ISE)

Estado: **completado (2026-12-06).** Las 6 fases hechas: Firebase `agronetpty`, backend `backend/src/notificaciones`, campana web, app 1.3, prueba en teléfono (los tres casos) y los avisos de ventas, ganado, gastos y el recordatorio diario de cuotas.

**Objetivo:** cada aviso importante llega al celular en 1 o 2 segundos, con sonido, aunque la app esté cerrada. También queda en una **campana real** en la web y en la app. Al tocarlo se abre la pantalla correspondiente.

**Costo:** Firebase Cloud Messaging es gratis y sin límite de mensajes. No agrega costo en Render.

**Decisiones tomadas:**
- Eventos: anuncios del capítulo, cuotas, ventas y transferencias, ganado (los cuatro).
- Firebase: proyecto nuevo `agronetpty` (no se reutiliza el de ISE).
- La campana de la web se vuelve real (hoy es decorativa) y se replica en la app.

## 1. Firebase: proyecto nuevo "agronetpty"
1. En console.firebase.google.com, crear el proyecto `agronetpty` en el plan gratuito (Spark), sin Analytics.
2. Registrar la app Android `com.agroazuero.movil` y descargar `google-services.json`.
   - Va en `agro-movil/android/app/`.
   - Sí se sube a git: es configuración pública de la app. `build.gradle` ya aplica google-services cuando el archivo existe.
3. Generar la **cuenta de servicio** (Configuración del proyecto › Cuentas de servicio › Generar nueva clave privada).
   - Es un JSON **secreto**.
   - Se carga en **Render › Environment › Secret Files** con el nombre `firebase-service-account.json`.
   - **Nunca va a git**, porque este repositorio es público. En local se guarda fuera del repositorio y se apunta con `FIREBASE_SERVICE_ACCOUNT_PATH`.

Sin la cuenta de servicio, el push queda apagado sin errores y la campana funciona igual.

## 2. Backend
- **Tabla `notificaciones`:**
  - Campos: id, id_usuario, tipo, titulo, mensaje, enlace, leida_en, creado_en.
  - Índice: (id_usuario, creado_en DESC).
- **Tabla `dispositivos_push`:**
  - Campos: token UNIQUE, id_usuario, plataforma, dispositivo, creado_en, ultimo_uso_en.
  - Máximo 10 teléfonos por usuario.
- Ambas tablas se crean al arrancar con un `ensureNotificaciones()` en `init-db.helper.js`.
- **`helpers/push.helper.js`:** adaptación de `ISE/backend/src/utils/push.js`.
  - Usa `firebase-admin` y lee la cuenta de servicio de `/etc/secrets/firebase-service-account.json` o de `FIREBASE_SERVICE_ACCOUNT_PATH`.
  - Envía con `sendEachForMulticast` en segundo plano.
  - Borra los tokens que Firebase ya no reconoce.
  - Nunca rompe la operación que originó el aviso.
- **Un solo punto de envío:** `crearNotificaciones(filas)` guarda en la campana y manda el push.
- **Rutas:**
  - `/api/notificaciones`: lista, contador de no leídas, marcar una como leída y marcar todas.
  - `/api/dispositivos`: POST (upsert por token al entrar) y DELETE (al cerrar sesión).
- **Eventos:**

| Evento | Quién recibe |
|---|---|
| 📢 Anuncio publicado en el capítulo (los urgentes con prioridad alta) | Todo el capítulo, menos quien lo publicó |
| 💳 Pago reportado por un asociado | Tesorería del capítulo |
| 💳 Pago aprobado, rechazado o anulado | El asociado |
| 💳 Cuota por vencer (3 días antes) o vencida | El asociado (revisión diaria) |
| 🤝 Reses o productos vendidos o transferidos a tu nombre; venta anulada | El comprador o asociado |
| 🐄 Reses que llegan a tus fincas o salen de ellas (Mover hato) | Dueños de las fincas y de las reses |
| 🐄 Gasto compartido cargado a tus reses | El dueño de esas reses |

## 3. Web: campana real
- Badge con el número de no leídas; se actualiza cada 60 segundos.
- Lista desplegable con ícono, título, "hace 5 min" y "Marcar todas como leídas".
- Tocar un aviso lo marca como leído y lleva a su pantalla: Mis Cuotas, Tesorería, Mis Compras, Mis Reses o Anuncios.

## 4. App móvil (versión 1.3)
- Plugins `@capacitor/push-notifications` y `@capacitor/local-notifications`, más el permiso `POST_NOTIFICATIONS`.
- `push.service.ts`, adaptado de `ISE/app-mi-seguro/src/app/nativo/push.service.ts`:
  - Pide el permiso tras el login, con una explicación previa.
  - Registra el token y crea el canal "Avisos AgroAzuero" con sonido y vibración.
  - Con la app abierta, muestra el aviso como notificación local y recarga la campana.
  - Al tocar un aviso, abre la pestaña que corresponde.
  - Al cerrar sesión borra el token, para que otra cuenta en el mismo teléfono no reciba avisos ajenos.
- Campana con la lista en Inicio.
- En Cuenta: "Notificaciones en este teléfono: activadas / desactivadas", con un botón para activarlas.

## 5. Privacidad
- El push solo lleva título, mensaje corto y enlace. Sin montos detallados ni cédulas; el detalle se ve al abrir la app con sesión.
- Borrador de una línea para el aviso de privacidad: "notificaciones vía Google Firebase". Publicar una versión nueva queda a decisión del administrador.

## Fases (se consulta antes de cada una)
| Fase | Qué | Criterio para seguir |
|---|---|---|
| 1 ✅ | Crear el proyecto de Firebase y el Secret File en Render | Archivos listos |
| 2 ✅ | Backend: tablas, push, campana y rutas, con los eventos de cuotas y anuncios | Pruebas de la API |
| 3 ✅ | Campana real en la web | Se ve y navega |
| 4 ✅ | App 1.3: push y campana | APK compilado |
| 5 ✅ | Pruebas en un teléfono: con la app abierta, en segundo plano y cerrada | Llegan los tres casos |
| 6 ✅ | Eventos de ventas/transferencias y ganado, más el aviso diario de cuotas por vencer | Avisos correctos |

## Riesgos
- Algunos teléfonos (Xiaomi, Huawei, Samsung con ahorro de batería agresivo) retrasan el push con la app cerrada. Se documentará cómo quitar la optimización de batería.
- Los APK 1.2 y anteriores no reciben push hasta actualizar, pero sí ven la campana.
