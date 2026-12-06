# Módulo de Acceso y sesión

Quién entra, cómo y por cuánto tiempo. Solo tienen cuenta los puestos de mando (ver [empleados-y-puestos.md](empleados-y-puestos.md)).

## Casos de uso

| Caso de uso | Pasos | Endpoint |
| --- | --- | --- |
| Iniciar sesión | 1. Correo o usuario · 2. Contraseña · 3. Entrar | `POST /session` |
| Cambiar mi contraseña (por ejemplo, la temporal) | 1. Ícono de llave arriba a la derecha · 2. Actual y nueva · 3. Guardar | `PUT /session/password` |
| Cerrar sesión | 1. Ícono de salida | `DELETE /session` |
| Olvidé mi contraseña | La persona pide a su gerente (o al administrador) una contraseña temporal desde *Empleados* | `POST /employees/{id}/account/password` |

### Qué se cuidó para el usuario

- **Cuenta regresiva** cuando la cuenta queda en pausa por intentos fallidos, con el botón deshabilitado hasta que termina.
- **Aviso de mayúsculas activadas** mientras se escribe la contraseña.
- **Reglas visibles** al elegir contraseña: se marcan en verde conforme se cumplen. Una frase larga sirve; no se exigen símbolos raros.
- Ver u ocultar la contraseña con un clic.

## Diagrama E-R

```mermaid
erDiagram
  usuario_admin ||--o{ sesion_admin : "abre"
  usuario_admin ||--o{ auditoria_cambio : "hizo"
  usuario_admin {
    int usuario_admin_id PK
    varchar username "UNIQUE"
    varchar correo "UNIQUE"
    varchar password_hash "PBKDF2-SHA256, 600 000 iteraciones"
    boolean activo
    timestamp ultimo_acceso
  }
  sesion_admin {
    int sesion_admin_id PK
    int usuario_admin_id FK
    varchar token_hash "UNIQUE, SHA-256 del token"
    inet ip_origen
    timestamp fecha_expiracion "12 horas"
    boolean revocada
  }
```

No se cambió nada en la base.

## Seguridad

| Riesgo | Cómo se cubre |
| --- | --- |
| Adivinar contraseñas | 5 intentos fallidos → pausa de 15 minutos por cuenta, más un límite de intentos por minuto por IP. El mismo error para usuario inexistente, contraseña mala o cuenta desactivada, y el mismo tiempo de respuesta. |
| Robo de la base | Solo se guardan huellas: PBKDF2 para contraseñas y SHA-256 para los tokens de sesión. |
| Robo de la cookie | Cookie `HttpOnly`, `Secure`, `SameSite=Strict`; token CSRF en cada escritura; sesión nueva en cada acceso (sin fijación); vence a las 12 horas y por inactividad (`IDLE_MINUTES`). |
| Contraseñas débiles | 12 caracteres o más, sin usuario ni correo, sin palabras obvias (NIST SP 800-63B). Se revisa en la pantalla y en el servidor. |
| Alguien más tiene mi contraseña | Al cambiarla se cierran todas mis demás sesiones. Cambiarla exige la actual, y equivocarse cuenta como intento fallido. |
| Datos en caché del navegador o de un proxy | Todas las respuestas del API llevan `Cache-Control: no-store`. |
| Saber quién entró | `auditoria_cambio` registra cada acceso y cada cambio de contraseña. `ultimo_acceso` se ve en *Empleados*. |

## Recomendaciones

1. **Obligar a cambiar la contraseña temporal** en el primer acceso (columna `debe_cambiar_password`).
2. **Guardar el bloqueo en la base** (`intentos_fallidos`, `bloqueado_hasta`): hoy vive en la memoria del servidor y se reinicia si el servidor se reinicia.
3. **Segundo factor** (código por app) para el administrador de la cadena.
