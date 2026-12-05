# Módulo de Banners

Los banners son las imágenes grandes del carrusel del sitio web. Igual que en Promociones, cada tarea se hace en **los menos pasos posibles** y con una pantalla minimalista.

## Casos de uso

Solo el **administrador general** (cuenta sin complejo, `usuario_admin.complejo_id` nulo). Los banners son de toda la cadena; un gerente de complejo ni siquiera ve el módulo (no tiene `content.manage`).

| Caso de uso | Dónde | Pasos | Endpoint |
| --- | --- | --- | --- |
| Publicar un banner | *Nuevo banner* | 1. Nuevo banner · 2. Título e imagen · 3. Guardar. Lo demás ya viene lleno. | `POST /banners` |
| Editar un banner | Tarjeta → *Editar* | 1. Editar · 2. Cambiar · 3. Guardar | `PUT /banners/{id}` |
| Pausar (ocultarlo sin borrarlo) | Tarjeta → *Pausar* | 1. Pausar · 2. Confirmar | `PUT /banners/{id}` con `active = false` |
| Volver a publicar | *Pausados* → *Publicar* | 1. Publicar | `PUT /banners/{id}` con `active = true` |
| Eliminar | Tarjeta → *Eliminar* | 1. Eliminar · 2. Confirmar | `DELETE /banners/{id}?version=` |

### Qué se quitó para ahorrar pasos

- **Vista previa en vivo**: el banner se ve con la proporción del carrusel (12:5) mientras se escribe. Si la imagen no carga, se ve un aviso en lugar de un hueco.
- **Valores por omisión**: empieza hoy, dura un mes, publicado, toda la cadena y lleva a */promociones*.
- **Enlace con un clic**: *Cartelera*, *Promociones*, *Dulcería*, *Club*. Para otra página se escribe la ruta.
- **Vigencia con un clic**: *1 semana*, *1 mes*, *3 meses*, *Sin fin*.
- **Filtros** *Publicados / Programados / Pausados / Terminados* con su conteo.
- **Pausar y Publicar** desde la tarjeta, sin abrir el formulario. Pausar es la forma segura de ocultar un banner; eliminar ya no tiene vuelta atrás.

## Diagrama E-R

```mermaid
erDiagram
  banner_promo ||--o{ banner_promo_complejo : "si aplica_todos = false"
  complejo ||--o{ banner_promo_complejo : ""

  banner_promo {
    int banner_id PK
    varchar titulo "150"
    varchar imagen_url "500, / o https://"
    varchar url_destino "500, / o https://"
    date fecha_inicio
    date fecha_fin "nula = sin fin"
    boolean activo "false = en pausa"
    boolean aplica_todos
  }
  banner_promo_complejo {
    int banner_id PK, FK "ON DELETE CASCADE"
    int complejo_id PK, FK
  }
```

No se cambió nada en la base.

## Cómo funciona

- **Estado**: *Terminado* si `fecha_fin` ya pasó; si no, *Pausado* si `activo = false`; si no, *Programado* si `fecha_inicio` es después de hoy; si no, *Publicado*.
- **Alcance**: con *Toda la cadena* se guarda `aplica_todos = true` y se vacía `banner_promo_complejo`; con *Algunos complejos* se reemplaza la lista completa en la misma transacción.
- **Eliminar** borra la fila; `banner_promo_complejo` se borra sola por el `CASCADE`. Lo que tenía el banner queda guardado en `auditoria_cambio`.
- **El sitio web todavía no lee `banner_promo`**: su carrusel sale de `content.ts` (contenido fijo). Mientras no se agregue el endpoint descrito en `docs/solicitud-endpoint-banner-promo.md` del repositorio web, lo que se guarde aquí no se ve en el sitio. Eso es un cambio del sitio web, no de este sistema.

## Seguridad

| Riesgo | Cómo se cubre |
| --- | --- |
| Un gerente de complejo cambia los banners de toda la cadena | El servidor exige `content.manage` **y** ser administrador de la cadena (`RequireChain`) para crear, editar y eliminar. |
| Un enlace que lleve a otro sitio o ejecute código (`javascript:`, `//otro-sitio`, `http://`) | El enlace y la imagen solo aceptan una ruta del sitio (`/…`) o una dirección `https://` completa, sin espacios. Se revisa en la pantalla y otra vez en el servidor (`SafeUrl`). |
| Ocultar o borrar un banner por error | *Pausar* y *Eliminar* piden confirmación y dicen qué pasa. *Eliminar* sugiere pausar en su lugar. |
| Dos personas editan a la vez | Versión por fila (`xmin`) con bloqueo `FOR UPDATE`: `409` si alguien guardó antes. |
| Saber quién cambió qué | `auditoria_cambio`. Al eliminar se guarda el banner completo («antes»). |

## Recomendaciones

1. **Conectar el carrusel del sitio** a `banner_promo` (filtrando por `activo`, fechas y complejo), con el endpoint ya solicitado.
2. **Subir la imagen** en vez de pegar su dirección: necesita un almacenamiento de archivos (fuera de alcance por ahora).
3. **Orden del carrusel**: hoy se ordena por fecha de inicio; una columna `orden` permitiría acomodarlos a mano (cambio de base, queda fuera).
