# AgroAzuero (web + backend)

## Guía del asociado: se actualiza en el mismo cambio

Todo cambio que afecte lo que el asociado ve o hace debe actualizar la guía **en el mismo commit**. Eso incluye pantallas, botones, flujos, reglas, avisos, la app del teléfono y los reportes que el asociado ve. No hace falta preguntarlo ni dejarlo para después.

- La guía está en `frontend/src/app/core/guia/guia-pasos.ts`. Es la pantalla «Guía del asociado» y su PDF.
  - El asistente de IA de la app lee la guía desde `public/guia/guia.json`. Ese archivo **solo se genera cuando el usuario lo pide** (`npm run guia` en `frontend`, script `scripts/guia-json.mjs`); no lo regenere en cada build ni en cada cambio.
- **Pantalla nueva:** agregue su paso (`id`, `icono`, `titulo`, `resumen`, `pasos`, `ruta`).
  - Si el paso tiene `ruta`, agregue también la entrada en el mapa de rutas a menú de `frontend/src/app/core/pdf/guia-pdf.ts`.
- **Cambio de comportamiento:** corrija los pasos y consejos afectados. Los textos de la guía nunca deben describir algo que ya no funciona así.
- **Cambio en la app del teléfono** (`c:\proyectos\agro-movil`): actualice el paso `app-movil` de esta guía.
- **Estilo de la guía:**
  - Español de Panamá, tratamiento de «usted», frases cortas.
  - Nombres de botones y menús tal como aparecen en pantalla, entre «».
  - Sin detalles técnicos.
- **Imágenes:** si una captura queda desactualizada, avísele al usuario. No invente imágenes; `imagenes: []` es válido.
- Los cambios que solo ven administración, tesorería o superadmin no van en esta guía.
