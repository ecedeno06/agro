# Plan: lo que le falta a la lechería en AgroAzuero

Escrito el 2026-12-24. Se consulta antes de iniciar cada fase y las preguntas se hacen una a una. El flujo actual está en `docs/AgroAzuero-flujo-lecheria.pdf` (fuente `docs/flujo-lecheria/index.html`).

## Lo que ya está hecho
| Parte | Dónde | Estado |
|---|---|---|
| Ordeño por turno (mañana/tarde), salidas sin venta (animales, casa, pérdida, otro) | Finca › «🚜 Producción» › «📥 Producción»; `produccion_registros`, `produccion_salidas`; `productos-venta.controller.js` | Hecha (2026-12-10) |
| Entregas a planta sin precio (por cobrar) y pago por período (liquidación → una venta con `ventas.liquidacion`) | «🚚 Entregas», «💵 Registrar pago»; `produccion_entregas`; `entregas.controller.js` | Hecha (2026-12-10) |
| Gastos por ciclo, costo y ganancia (PEPS), precio recomendado | «💵 Gastos»; `produccion_ciclos`, `produccion_gastos`; `helpers/costo-produccion.helper.js` | Hecha |
| Informe «🥛 Producción y ventas»: ordeño, ventas, gastos, merma, resultado, por cobrar, CSV | Reportes › Lechería; `GET /api/reportes/lecheria/resultados` | Hecha (2026-12-24, d62ec77) |
| Informe PDF de lechería | `core/pdf/reporte-lecheria-pdf.ts` | Hecha (2026-12-24, 2d2f40b) |

## Lo que hay hoy de reproducción
Las reses guardan madre, padre, fecha de nacimiento y origen (nacida o comprada), y existe el tipo de gasto «Inseminación». No hay eventos reproductivos, preñez, secado ni partos.

## Indicadores reproductivos (L6, con su meta de referencia)
| Indicador | Cómo se calcula | Referencia |
|---|---|---|
| Intervalo entre partos | Días entre dos partos de la misma vaca | 365–400 días |
| Días abiertos | Del parto a la nueva preñez | Menos de 120 |
| Servicios por preñez | Servicios ÷ preñeces confirmadas | Menos de 2 |
| Tasa de preñez | Vacas preñadas ÷ vacas aptas | Más de 50 % |
| Edad al primer parto | Nacimiento → primer parto | 24–30 meses |
| Días secas | Secado → parto | 45–60 días |
| Natalidad y mortalidad de crías | Crías vivas ÷ partos; muertes antes del destete | — |

## Lo que falta (fases)
Orden recomendado: primero lo que cierra el ciclo del dinero (L1), luego lo que más usa el productor a diario (L2 y L3), después la reproducción (L6 y L7, que también sirve a la ganadería de carne) y al final lo que agrega análisis. L6 puede adelantarse si el capítulo lo pide.

| Fase | Qué | Por qué | Estado |
|---|---|---|---|
| L1 | **Cobro de pagos a crédito** (abonos): registrar abonos a una venta a crédito hasta saldarla; «Por cobrar» del informe separa *litros sin liquidar* y *dinero liquidado sin cobrar*; aviso de vencimiento. Sirve también para reses y productos (`ventas.saldo` ya existe) | Hoy un pago a crédito de la planta queda con saldo para siempre; el resultado lo cuenta como cobrado | Hecho; en main desde 2026-12-25 (c014fe6) |
| L1b | **Pantalla única «🥛 Mi Lechería»** (menú propio): ordeño del día con entrega automática del resto al comprador de siempre; compradores con precio por fecha; cuenta por comprador (entregas × precio) y «💵 Me pagaron» con solo el monto (paga lo más antiguo primero; «▸ Más detalles» para bonificación, descuentos y litros no pagados). Reemplaza Ordeño/Entregas/Registrar pago de la tarjeta de la finca | El flujo de hoy pasa por 4 lugares y se siente complicado (usuario, 2026-12-24) | Hecho; con plazo de pago por comprador; en main desde 2026-12-25 (c014fe6) |
| L2 | **Ordeño, entregas y pago desde la app** (agro-movil): pantalla de ordeño rápido por finca (mañana/tarde, salidas, entrega), lista de entregas por cobrar y registrar pago. Guardar sin señal y enviar al volver (cola local) | El ordeño se anota en el corral, dos veces al día; hoy solo se puede en la web | Hecho; en main desde 2026-12-25 (web 0a08fab, app 1.6.0 393b2ab, tag v1.6.0) |
| L3 | **Recordatorios push**: ordeño del día sin anotar (hora configurable por el asociado) y entregas de un período ya vencido sin liquidar (por semana/quincena/mes según la costumbre del comprador). Va en `backend/src/notificaciones` | Sin datos diarios el costo por litro y la merma no sirven | Hecho 2026-12-25 en main (app 1.6.1) |
| L4 | **Queso y derivados** (antes «fase 3» de lácteos): transformar leche en queso; descuenta litros de la existencia, suma kilos de queso; costo = costo de esa leche + cuajo/sal/empaque; rendimiento litros por kilo con semáforo; venta del queso en kilos. Informe: leche procesada, kilos, rendimiento, resultado del queso | El asociado también hace queso (decisión del 2026-12-10) | Pendiente |
| L5 | **Calidad de la leche en el pago**: grasa %, sólidos %, conteo bacteriano/células somáticas y temperatura opcionales en la liquidación; tendencia por período y relación con precio y bonificación | Explica por qué cambia el precio de la planta | Hecho 2026-12-25 en main |
| L6 | **Reproducción de la vaca**: eventos por res hembra (celo, servicio por monta o inseminación con toro o pajilla, diagnóstico de preñez por palpación o ecografía, aborto, secado, parto). Fecha probable de parto (283 días), fecha sugerida de secado (60 días antes), estado reproductivo (vacía, servida, preñada, seca, recién parida). Al anotar el parto: cría(s) registradas solas como res nueva con madre, padre, sexo y peso, o nacida muerta; la vaca vuelve a ordeño. Ficha reproductiva de cada vaca e indicadores del hato | Sin reproducción no hay leche: el parto inicia la lactancia y el secado la termina | Hecho 2026-12-25 en main (app 1.6.2) |
| L7 | **Calendario y avisos reproductivos**: repetir celo a los 21 días del servicio, diagnóstico a los 35–45 días, secado, parto próximo (7 días antes), vacas vacías más de 90 días después del parto, novillas en edad de servicio. Push y lista «📌 Qué le toca» como en cerdos | Que no se pase un celo, un secado ni un parto | Hecho 2026-12-25 en main (app 1.6.3) |
| L8 | **Producción por vaca** (antes «fase 4»): días en leche y curva de lactancia desde el parto, pesaje de leche por vaca, retiro por antibiótico (la leche de ese período va a pérdida con aviso), litros por vaca y por día en el informe | Saber qué vacas rinden y cuáles conviene secar o vender | Hecho 2026-12-26 en main (app 1.6.4) |
| L9 | **Comparativos y metas**: mes contra mes y mismo mes del año anterior, precio por litro de cada comprador, meta de litros por día y por vaca; lechería en el informe de la app | Decidir a qué planta venderle y si la finca mejora | Pendiente |

## Preguntas por fase (se hacen una a una al iniciarla)
- **L1:** ¿Los abonos los registra solo el asociado o también el tesorero? ¿El aviso de vencimiento va por push? ¿Se puede anular un abono?
  - Decidido: solo el asociado (vendedor); push 3 días antes y el día que vence; el abono se anula con motivo (queda tachado); vale para todas las ventas a crédito. Una venta con abonos activos no se anula hasta anular sus abonos.
- **L1b:** Decidido (2026-12-24): menú propio; cuenta por comprador con pago FIFO; precio con fecha de vigencia; el resto del ordeño se entrega solo al comprador habitual (editable); las pantallas de la finca se reemplazan por un botón a «Mi Lechería» y lo registrado se conserva; web primero, la app en L2.
- **L2:** ¿La app guarda sin señal (cola local) o basta con avisar que no hay conexión? ¿Incluir el pago de la planta o solo ordeño y entregas en esta fase?
  - Decidido (2026-12-25): guarda el ordeño sin señal y lo envía solo al volver la conexión (clave por envío: `lecheria_envios`, un reintento no anota dos veces); en esta fase solo el ordeño del día (con entregas y otros usos), «Le deben» y últimos 14 días para ver; «Me pagaron», precios, plazos y compradores siguen en la web; pestaña propia «Leche» abajo, visible solo si el asociado tiene leche.
- **L3:** ¿A qué hora avisar el ordeño sin anotar? ¿Cuántos días después del período se avisa la liquidación pendiente?
  - Decidido (2026-12-25): un solo aviso al día por usuario a la hora que elija (18:00 por omisión, de 10:00 a 22:00, o apagado), en «Mi Lechería» y en la pestaña «Leche» de la app (mismo ajuste, `leche_recordatorio`); solo si anotó ordeño en los últimos 14 días. La liquidación pendiente ya la cubre el aviso por plazo de pago de cada comprador (L1b). Trabajado directo en main.
- **L4:** ¿Qué derivados además del queso (queso blanco, prensado, mantequilla, suero)? ¿El suero se registra como subproducto? ¿Rendimiento de referencia editable por el superadmin, como en cerdos?
- **L5:** ¿Qué parámetros trae el recibo de las plantas de la región? ¿Obligatorios u opcionales?
  - Decidido (2026-12-25): grasa %, sólidos totales %, conteo bacteriano, células somáticas y temperatura, todos opcionales, por pago (en «Me pagaron» › «Más detalles», guardados en ventas.liquidacion.calidad); referencias globales que cambia el superadmin (leche_calidad_referencias, botón «⚙️ Referencias de calidad» en Mi Lechería); aviso push con consejo si algo queda fuera; sección «🧪 Calidad de la leche» en el informe y el PDF (el comprador solo lo ve el dueño). Directo en main.
- **L6:** ¿Aplica solo a vacas de leche y doble propósito, o también a vacas de cría de carne? ¿Se registran los toros y las pajillas (raza, código) como catálogo? ¿Quién anota la palpación: el asociado o también el veterinario? ¿El parto registra la cría en «Mis Reses» de una vez?
  - Decidido (2026-12-25): todas las hembras (leche, doble propósito y carne); en la monta se elige un toro de sus reses o se escribe el nombre, y en la inseminación la raza y el código de la pajilla (sin catálogo); solo el dueño anota; el parto crea solas las crías vivas (madre, padre del último servicio con toro propio, sexo, peso, arete) y las nacidas muertas quedan solo en el parto. Pestaña «🐄 Reproducción» en la ficha de cada hembra (web y app) y botón «🐄 Reproducción» en Mis Reses con el estado de cada vaca, partos y secados de 30 días e indicadores contra la meta (tabla res_reproduccion, /api/reproduccion). Un parto no se borra mientras exista la cría que creó. Natalidad y mortalidad de crías sin meta. Directo en main.
- **L7:** ¿Las referencias (21 días de celo, 283 de gestación, 60 de secado, días vacía) son editables por el superadmin, globales como en cerdos?
  - Decidido (2026-12-25): un solo push de resumen al día por usuario a las 6:00 a. m. (hasta las 11:59 si el servidor estaba dormido; tabla avisos_reproduccion) con los pendientes que empiezan o vencen ese día; referencias globales que cambia solo el superadmin (repro_referencias, «⚙️ Referencias de reproducción» en la vista del hato: celo 21, gestación 283, secado 60, diagnóstico 35–45, aviso de parto 7, vacía 90, novilla 15 meses); «📌 Qué le toca» en la vista del hato (web), arriba de la ficha de cada vaca (web y app) y en la página «📌» de Reses en la app. Solo usa lo anotado: una vaca sin historia no genera avisos, salvo la novilla o ternera en edad de servicio. Directo en main.
- **L8:** ¿Pesaje por vaca mensual o diario? ¿El retiro por antibiótico sale de la sanidad de la res o se anota aparte?
  - Decidido: control lechero **mensual** (mañana y tarde por vaca, tabla res_pesajes_leche); el retiro sale del **gasto de salud** («Días de retiro de la leche» en el gasto de la res y en el compartido). Retiro: aviso en el ordeño del día con «Poner en pérdida», «🚫 Leche en retiro» y «✅ Terminó el retiro» en Qué le toca (aviso de las 6:00 a. m.). Rinde poco: menos del 70 % del promedio del último control (mínimo 3 vacas).
- **L9:** ¿Las metas las pone el asociado o el capítulo?

## Reglas para todas las fases
- Web, backend, app y guía (`frontend/src/app/core/guia/guia-pasos.ts`, paso `app-movil` si cambia la app) en el mismo cambio.
- Solo el asociado ve el detalle de sus gastos; capítulo y superadmin, totales por finca.
- Pruebas contra la base de producción solo de lectura (`BEGIN READ ONLY`/`ROLLBACK`, nunca `SET` de sesión en el pooler).
- Cada fase: commit y push a main al terminar.

## Pendiente fuera de fases
- La captura `19-reporte-lecheria` de la guía muestra solo los potreros; falta una de la pestaña «🥛 Producción y ventas».
- Probar el informe de lechería con datos reales cuando haya ordeño anotado en producción.
