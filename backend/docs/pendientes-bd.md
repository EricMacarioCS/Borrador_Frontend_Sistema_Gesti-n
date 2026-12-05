# Pendientes en la base de datos

El backend funciona con el esquema actual de `cinepolis_vision`. Lo que el esquema todavía no guarda vive en el **almacén de documentos** (`IDocumentStore`). Cuando exista cada columna o tabla de esta lista, se cambia el repositorio correspondiente; los casos de uso y el contrato del API no cambian.

| # | Dato | Dónde vive hoy | Propuesta para la BD |
| --- | --- | --- | --- |
| 1 | Fechas de cartelera: estreno, inicio de preventa y último día | Documento `movie-dates` | `pelicula.fecha_estreno`, `inicio_preventa`, `fecha_fin` (`date`, nulas). |
| 2 | Reglas automáticas de promoción: días, tipos de sala, proyecciones y porcentaje | Documento `promotion-rules` | Tabla `promocion_regla` o columnas en `promocion` (`dias smallint[]`, `tipos_sala text[]`, `formatos int[]`, `porcentaje numeric(5,2)`). |
| 3 | Si un producto exige folio de boleto | Documento `product-flags` | `producto_dulceria.requiere_folio boolean not null default false`. |
| 4 | Si una regla permite mitades (mitad y mitad) | Documento `product-flags` | `modificador_regla.permite_mitades boolean not null default false`. |
| 5 | Portada, preguntas frecuentes y páginas legales | Documentos `content-*` | Tablas simples o la tabla `gestion_documento`. |
| 6 | Reglas de compra: asientos por compra, minutos de apartado, minutos para cancelar, días de cartelera | Documento `settings-purchase-rules` | Tabla `configuracion`. **El sitio web también debe leerla**: hoy el carrito usa 15 minutos fijos. |

## Lo más fácil: una sola tabla

[`database/001_gestion_documento.sql`](../database/001_gestion_documento.sql) crea `gestion_documento`. La tiene que correr el dueño del esquema (`admin_cinepolis`), porque `app_cinepolis` no puede crear tablas. Después, en `appsettings.json`:

```json
"Documents": { "Provider": "Postgres" }
```

Al crear funciones por día (`/screening-lists`), `funcion.es_preventa` se marca desde la casilla Preventa (por omisión `false`; viene marcada si la película tiene categoría Preventa). El lote antiguo (`/screening-batches`) la deja en `false`. Al editar se conserva. No se calcula sola desde las fechas de cartelera.

Con esa tabla, los documentos entran en la misma transacción que el resto de los cambios. El archivo local no lo hace: si una escritura en la BD falla después de guardar el documento, el documento se queda con el cambio.

## Datos que bloquean la programación

- **Salas sin plano de asientos.** En casi todos los complejos, las salas 6, 7 y 8 no tienen filas en `asiento_plantilla` (capacidad 100 puesta a mano). `trg_generar_asientos` crea sus funciones sin asientos y no se pueden vender. El panel no las ofrece y el servidor rechaza programar en ellas. Hay que cargar su plano o darlas de baja si no existen.
- **Carritos que nunca se borran.** El sitio web solo cambia `carrito.estado` (abandonado, convertido) y deja los renglones de `detalle_carrito`. Con `detalle_carrito_asiento_id_fkey ON DELETE RESTRICT`, cualquier asiento que alguien tocó impide borrar su función. El panel quita los renglones de carritos abandonados o vencidos al eliminar funciones. Arreglo de fondo: que la limpieza del sitio borre esos renglones, o cambiar la llave a `ON DELETE CASCADE`.
- **Vencimiento de carritos.** `carrito.fecha_expiracion` se compara con la hora local de los complejos (America/Mexico_City). Si el sitio la guarda en UTC, hay que ajustarlo.

## Otras observaciones del esquema

- **Concurrencia.** Ninguna tabla tiene columna `version`. El backend usa `xmin`, la columna de sistema de PostgreSQL, que cambia en cada `UPDATE`. No hace falta agregar nada.
- **Instantes sin zona.** `fecha_evento`, `fecha_cambio` y similares son `timestamp` sin zona. El backend los interpreta en `America/Mexico_City`, la zona del servidor. Con `timestamptz` desaparecería la ambigüedad del cambio de horario.
- **Bloqueo de acceso.** `usuario_admin` no tiene intentos fallidos ni fecha de bloqueo. El bloqueo tras 5 intentos vive en memoria del servidor: se pierde al reiniciar y no se comparte entre instancias. Propuesta: `intentos_fallidos int` y `bloqueado_hasta timestamp`.
- **Idempotencia.** Las claves `Idempotency-Key` del lote de funciones se guardan 24 horas en memoria. Con más de una instancia haría falta una tabla.
- **Alcance de gerentes.** `usuario_admin.complejo_id` permite un solo complejo por cuenta. El contrato admite varios; para eso haría falta una tabla `usuario_complejo`.
- **Categorías de película.** El `CHECK` de `pelicula.categoria` no coincide con el frontend, que solo ofrece "Normal" y "Garantía Cinépolis". El backend muestra los demás valores como "Normal" y los conserva al guardar. Conviene acordar una sola lista.
- **Autor del cambio de precio.** `historial_producto` no guarda quién cambió el precio. La bitácora (`auditoria_cambio`) sí lo registra.
