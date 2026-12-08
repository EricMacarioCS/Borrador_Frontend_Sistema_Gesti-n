# Lo que la base no guarda

El backend solo lee y escribe lo que existe en `cinepolis_vision`, más los cambios de `backend/db/` que se apliquen en el servidor. No hay archivos con datos aparte.

## Cambios a la base que hay que aplicar

| Archivo | Qué agrega | Para qué |
| --- | --- | --- |
| `backend/db/2026-12-lentes-3d.sql` | `complejo.cargo_lentes_3d` (`numeric(8,2) not null default 0`) | Cargo por lentes 3D en Tarifas. Sin aplicarlo, la pantalla de Tarifas da error. Lo cobrado en cada venta va por el flujo de cargos adicionales (`cargo_extra` + `concepto_extra`). |

## Lo que se quitó del panel

Estas funciones existían en el borrador del frontend, pero la base no tiene dónde guardarlas, así que se quitaron:

| Función | Lo que haría falta en la base |
| --- | --- |
| Fechas de cartelera (estreno, preventa, último día) y la etapa calculada | `pelicula.fecha_estreno`, `inicio_preventa`, `fecha_fin` (`date`, nulas). Hoy la etapa solo se ve en `pelicula.categoria`. |
| Idiomas en que se puede programar cada película | Tabla `pelicula_idioma (pelicula_id, idioma)` con el mismo `CHECK` que `funcion.idioma`. |
| Películas destacadas de la portada | Tabla `portada_pelicula (pelicula_id, orden)`. |
| Preguntas frecuentes y páginas legales | Tablas simples (`pregunta_frecuente`, `pagina`). |
| Reglas de compra (asientos por compra, minutos de apartado, para cancelar, días de cartelera) | Tabla `configuracion`. El sitio web también tendría que leerla. |
| Reglas automáticas de promoción (días, tipos de sala, proyecciones, porcentaje) | Columnas en `promocion` o tabla `promocion_regla`. Mientras tanto se escriben en `restricciones`. |
| Si un producto exige folio de boleto | `producto_dulceria.requiere_folio boolean not null default false`. |
| Si una regla permite mitad y mitad | `modificador_regla.permite_mitades boolean not null default false`. |

Al crear funciones por día (`/screening-lists`), `funcion.es_preventa` se marca desde la casilla Preventa (por omisión `false`; viene marcada si la película tiene categoría Preventa). El lote antiguo (`/screening-batches`) la deja en `false`. Al editar se conserva. No hay fecha de estreno en `pelicula`, así que no se calcula sola.

## Valores que se usan tal como están en la base

- **Categoría de película:** los 8 valores de `pelicula_categoria_check`.
- **Tipo de promoción:** los 5 valores de `promocion_tipo_promocion_check`.
- **Idioma de función:** Español y Subtitulada. `funcion_idioma_check` también acepta `Doblada`, pero el panel no la ofrece y ninguna función real la usa.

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
