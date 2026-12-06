# Plan: verificación en dos pasos (2FA) en AgroAzuero, como en ISE

Aprobado el 2026-12-06. Se consulta antes de iniciar cada fase.

## Decisiones
- **Roles con 2FA obligatorio** (configurable por rol con la casilla "Exigir 2FA"):
  - Obligatorio de inicio: administrador de capítulo, tesorero y superadmin.
  - Asociado: opcional.
  - También se puede exigir a un usuario puntual.
- **Usuarios que ya tenían 2FA sin frase:** se les pide la frase al entrar a Seguridad. Mientras no la tengan, solo un administrador puede reiniciarles el 2FA.
- **Correo de recuperación:** se envía con Resend. El enlace usa `FRONTEND_URL`, que en Render debe apuntar a la web actual.

## Fases
| Fase | Qué | Estado |
|---|---|---|
| 1 | Columnas (`usuarios.two_factor_frase_hash`, `usuarios.exige_2fa`, `catalogo_rol.exige_2fa`), cifrado en `security/cifrado-2fa.js`, frase al activar y "Registrar/Cambiar frase", no desactivar si es obligatorio, auditoría (`2FA_ACTIVADO`, `2FA_DESACTIVADO`, `2FA_FRASE_*`), "Seguridad (2FA)" en el menú del avatar | Hecha |
| 2 | Recuperación: "No tengo acceso a mi autenticador", luego la frase, un enlace al correo (1 hora, un solo uso, token guardado como hash) y la página pública `/recuperar-2fa` con clic explícito. Desactiva el 2FA y cierra las sesiones. Si falla la frase, aviso a los superadmin | Pendiente |
| 3 | Reinicio por el administrador en Usuarios (superadmin cualquiera; administrador de su capítulo), confirmando con su contraseña. Cierra las sesiones del usuario y queda en la auditoría | Pendiente |
| 4 | 2FA obligatorio aplicado: al abrir sesión (login, verificación y elección de rol) se exige configurarlo con QR, código y frase en el mismo login, sin poder saltarlo. Casillas en Roles y Permisos y en Usuarios. Se quitan los pasos muertos del login | Pendiente |
| 5 | App móvil (configuración forzada y recuperación) y guía actualizada | Pendiente |

## Notas técnicas
- El secreto TOTP sigue cifrado con AES-256-CBC y `CRYPTO_SECRET_KEY`. No cambiar la clave: los 2FA activos dejarían de funcionar.
- La frase se guarda con bcrypt, sin distinguir mayúsculas ni espacios extra.
- El límite de intentos del 2FA en rutas con sesión se cuenta por el usuario de la sesión.
