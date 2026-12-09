# Módulo de Inicio, configuración y errores

La primera pantalla al entrar, la configuración de la propia cuenta, la bitácora de cambios y las páginas de error.

## Casos de uso

| Caso de uso | Pasos | Endpoint |
| --- | --- | --- |
| Ver cómo va el día | 1. Entrar: el inicio muestra funciones, cartelera, promociones y los últimos cambios | `GET /dashboard`, `GET /activity?limit=6` |
| Ver quién cambió algo | 1. *Configuración* → *Bitácora* · 2. (Opcional) elegir un área | `GET /activity?limit&area` |
| Cambiar mi contraseña | 1. *Configuración* → *Cambiar contraseña* (o el ícono de llave) | `PUT /session/password` |
| Página que no existe / sin permiso | Mensaje claro con un botón para volver al inicio | — |

### Qué se cuidó para el usuario

- El inicio saluda por nombre y muestra la fecha; se quitaron los accesos rápidos repetidos del menú.
- "Últimos cambios" en el inicio lleva directo a la bitácora completa.
- "Agotados" muestra los primeros 5 con su total y "Ver todos" (la lista completa se desplaza dentro del panel). El botón de minimizar deja solo el encabezado y se recuerda en el navegador. "Últimos cambios" tiene su propia columna, así que no se mueve aunque la lista crezca.
- Las cifras del inicio (Funciones hoy, En cartelera, Estrenos, Salas) son botones: llevan al calendario de hoy, a Películas con funciones, a Películas en estreno y a Complejos. Si el usuario no tiene ese módulo, la cifra se ve pero no lleva a ningún lado.
- Configuración: sin «Tu cuenta», sin contar cuántos módulos hay en total y sin frases de organización interna; «Permisos» en lista con el ícono de cada módulo, ciudades en lista con cuántos complejos tienen, zona horaria con su desfase (UTC−6) y la hora local. La versión y el ambiente van en una línea discreta al pie: sirven a soporte, no al trabajo diario.
- Los filtros de la bitácora usan un solo tono (el de la marca) con el ícono de cada módulo.
- La bitácora se filtra con un clic por área (Cartelera, Funciones, Tarifas, Promociones, Banners, Personal…). El área elegida queda resaltada.
- Las horas se leen como "hace 5 min", "ayer 18:20".
- Errores 403, 404 y fallos al cargar usan el mismo diseño: código grande, título y una sola acción.

## Diagrama E-R

```mermaid
erDiagram
  usuario_admin ||--o{ auditoria_cambio : "hizo"
  complejo ||--o{ usuario_admin : "trabaja en"
  auditoria_cambio {
    bigint auditoria_cambio_id PK
    varchar tabla_afectada
    int registro_id
    varchar accion "INSERT, UPDATE, DELETE"
    jsonb datos_nuevos "área, resumen y detalles"
    int usuario_admin_id FK
    timestamp fecha_cambio
  }
```

No se cambió nada en la base.

## Seguridad

| Riesgo | Cómo se cubre |
| --- | --- |
| Un gerente ve cambios de otro complejo | La bitácora se filtra en el servidor por los complejos del usuario (`u.complejo_id = any(@complexIds)`). Solo el administrador general ve toda la cadena. |
| Filtros manipulados | `area` y `limit` se validan; el límite tiene tope. |
| Datos en caché | Las respuestas del API llevan `Cache-Control: no-store`. |
| Mensajes de error con detalles internos | Las páginas de error solo muestran un texto amable; los detalles quedan en el registro del servidor. |

## Recomendaciones

- Más adelante: exportar la bitácora a CSV para revisiones mensuales.
