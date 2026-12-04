# AgroAzuero: alcance del proyecto

> Versión 1.0, diciembre de 2026
> © 2026 AgroAzuero. Todos los derechos reservados.

## 1. Propósito

AgroAzuero es una plataforma web para asociaciones agropecuarias organizadas por capítulos. Concentra en un solo lugar la información de los asociados, sus fincas, su ganado y sus cuotas. Así la directiva y la tesorería trabajan con datos actualizados, y el asociado gestiona lo suyo sin depender de hojas de cálculo ni de papel.

**Objetivos:**

- Registrar y georreferenciar las fincas de cada asociado.
- Llevar el inventario de reses con su historial de traslados y gastos.
- Planificar el traslado de un hato a una finca que cumpla los requisitos de pasto, agua, descanso y capacidad.
- Cobrar las cuotas con pagos parciales, pagos adelantados y cargo por mora, con aprobación de tesorería.
- Tratar los datos personales según la Ley 81 de 2019 de Panamá.

## 2. Usuarios y roles

| Rol | Alcance | Uso principal |
|---|---|---|
| Superadministrador | Todos los capítulos | Configuración, catálogos, usuarios, roles y permisos |
| Directiva / administrador de capítulo | Su capítulo | Monitoreo, asociados, fincas y reportes del capítulo |
| Tesorero | Su capítulo | Configurar cuotas, aprobar o rechazar pagos, estado de cuenta |
| Asociado | Lo propio | Sus fincas, reses, gastos, traslados y cuotas |

El acceso se controla con una matriz de permisos por menú (ver, crear, editar y eliminar) asignada a cada rol. Un usuario puede tener varios roles y elige uno al iniciar sesión.

## 3. Alcance funcional (incluido)

### 3.1 Acceso y seguridad

- Inicio de sesión con contraseña y, opcionalmente, doble factor (2FA por aplicación autenticadora).
- Selección de rol al entrar, sesiones con vencimiento y cierre de sesión.
- Recuperación de contraseña y cambio de contraseña desde el perfil.
- Límite de intentos en inicio de sesión, 2FA y recuperación.
- Auditoría de sesiones (quién entró, cuándo y desde dónde).

### 3.2 Panel de monitoreo (dashboard)

- Indicadores generales del capítulo o de la asociación.
- Tarjeta de estado de cuotas con gráfico de barras: al día, en atraso o en mora. Al hacer clic en una barra se abre el detalle ya filtrado.

### 3.3 Mis Fincas

- Alta, edición y baja de fincas. No se puede eliminar una finca que tenga reses o movimientos.
- Ubicación en el mapa y dibujo del perímetro, con cálculo del área.
- Datos de suelo, terreno, geografía, estado legal, productos y fenómenos naturales.
- **Pastos y Agua:** potreros con tipo de pasto, área, fuente hídrica y fechas de uso y descanso.
- Mapa general de fincas.

### 3.4 Mis Reses

- Inventario de ganado bovino. El arete es opcional, y cada asociado registra sus propias reses.
- Ficha de la res: raza, sexo, fecha de nacimiento, peso, padre y madre, finca actual y estado.
- **Gastos por res:** vacunas, vitaminas, veterinario, medicamentos y otros, con fecha y monto, y su total en la ficha.
- Historial de traslados de cada res.
- Filtros en cada columna de las tablas.

### 3.5 Movimiento de hato

Propone fincas de destino para un grupo de reses y registra el traslado. Las fincas candidatas pueden ser del mismo asociado o de otros asociados.

- **Requisitos que debe cumplir el destino:**
  - tipo de pasto adecuado;
  - fuente de agua;
  - tiempo de descanso del potrero cumplido;
  - capacidad de carga en unidades animales (UA), con un ajuste para la época seca.
- **Distancia y tiempo estimados:** la distancia se calcula en línea recta y se corrige con un factor de ruta. El tiempo se estima para dos modos:
  - **a pie:** por jornadas, con paradas para tomar agua;
  - **en camión:** por número de viajes, incluida la carga.
- **Puntaje de cada candidata:** combina cercanía, holgura de capacidad, descanso y calidad del pasto.
- **Al confirmar el traslado:** se actualizan la finca de cada res y su historial, y se registran los gastos del traslado.
- **Configuración:** los parámetros por defecto se pueden ajustar.

### 3.6 Cuotas

**Mis Cuotas (asociado):**

- **Estado de cuenta:** muestra cada mes como pagado, adelantado, parcial, vencido, por vencer o futuro.
- **Pagos y saldos:** acepta pagos parciales y adelantados. El dinero se aplica primero a los meses más antiguos, y el sobrante queda como saldo a favor.
- **Cargo por mora:** se cobra cuando el mes vence y pasan los días de gracia.
- **Reporte de pagos:** el asociado reporta sus pagos manuales (transferencia, depósito o efectivo) con su referencia.
- **Detalle por mes:** al hacer clic en un mes se ven los pagos aplicados.

**Tesorería:**

- **Configuración:** define el monto de la cuota por capítulo con fecha de vigencia, para que cambie con el tiempo.
- **Inicio de la obligación:** la cuota se debe desde que se asigna el rol de asociado.
- **Aprobación de pagos:** el tesorero aprueba o rechaza los pagos reportados.
- **Resumen:** muestra la situación de cada asociado: al día, en atraso o en mora.

### 3.7 Privacidad (Ley 81 de 2019)

- Aviso de privacidad público y versionado.
- El usuario debe aceptar el aviso vigente para usar la aplicación, y puede revocar su consentimiento desde el perfil.
- Solo se recopilan los datos necesarios: no se piden datos sensibles ni se guarda la geolocalización del usuario.
- Medidas técnicas de seguridad:
  - encabezados HTTP de seguridad;
  - CORS restringido;
  - límite de intentos;
  - acceso según el rol y el capítulo.

### 3.8 Administración y catálogos

- Usuarios, roles y matriz de permisos, capítulos y auditoría de sesiones.
- Catálogos de tipos de suelo, terreno, geografía y estado legal, países, ocupaciones, productos, fenómenos, razas y pastos.

## 4. Fuera de alcance (versión actual)

- Especies distintas de la bovina.
- Pagos en línea con tarjeta o billetera: la pasarela está pendiente de definir.
- Facturación electrónica y contabilidad general.
- Aplicación móvil nativa: la web es adaptable, pero no funciona sin conexión.
- Integración con sistemas oficiales, como trazabilidad ganadera o registros públicos.
- Cálculo de rutas reales por carretera: la distancia es estimada.

## 5. Próximas fases (pendientes)

| Tema | Descripción | Estado |
|---|---|---|
| Pasarela de pago | Elegir proveedor (por ejemplo Tilopay, Yappy o PagueloFacil) y decidir si habrá una cuenta central o una por capítulo | Por definir |
| Cuotas, fase 2 | Recibos, reporte de morosidad exportable y avisos automáticos | Por aprobar |
| Derechos ARCO | Pantalla "Mis datos" para descargar o pedir la eliminación de los datos propios | Pendiente |
| Gobierno de datos | Acuerdos con proveedores, plan de respuesta a incidentes y política de conservación de datos | Pendiente |
| Parámetros del hato | Pantalla para configurar los parámetros del motor de traslados | Pendiente |

## 6. Arquitectura

| Capa | Tecnología | Despliegue |
|---|---|---|
| Interfaz | Angular 18 (componentes independientes y signals) | Vercel |
| API | Node.js con Express (módulos ES) | Render |
| Datos | PostgreSQL | Servicio administrado |

- **API:** REST con autenticación por token de sesión. Cada consulta se limita al alcance del rol y del capítulo del usuario.
- **Base de datos:** las tablas y menús nuevos se crean solos y de forma segura al arrancar el servidor (inicialización idempotente).
- **Motores de cálculo** del lado del servidor:
  - cuotas: aplicación de pagos, mora y estados;
  - hato: requisitos, distancias, tiempos y puntaje.

## 7. Supuestos y restricciones

- **Organización:** cada asociado pertenece a un capítulo.
- **Mora:** el monto o porcentaje y los días de gracia los configura la tesorería.
- **Pagos manuales:** no afectan el saldo hasta que la tesorería los aprueba.
- **Hato:** las distancias y los tiempos son estimaciones para planificar, no rutas reales.
- **Infraestructura:** el sistema funciona hoy con una sola instancia de la API. Si se escala a varias, algunos controles que hoy viven en memoria, como el límite de intentos, deberán pasar a un almacenamiento compartido.
