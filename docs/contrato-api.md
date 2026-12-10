# Contrato del API de gestión (`/api/admin/v1`)

Lo que el frontend del sistema de gestión espera del backend. La fuente ejecutable es `src/adapters/http/schemas.ts` (formas JSON) y `src/mocks/contract.test.ts` (reglas). El simulador de `src/mocks` implementa todo esto.

## Convenciones

- JSON en camelCase. Los IDs son texto (los `serial` de PostgreSQL se envían como cadena).
- Dinero: `{ "amount": 8550, "currency": "MXN" }`, en **centavos enteros**. Los `numeric` de la BD se convierten con aritmética decimal, nunca con `double`.
- Instantes (fechas de registro, actividad, cambios): ISO 8601 **con zona** (`2026-11-24T19:30:00-06:00`). Sin zona se rechaza como `MALFORMED_RESPONSE`.
- Fechas de negocio: `AAAA-MM-DD`. Horas de función: `HH:MM` locales del complejo, igual que `funcion.hora_inicio`.
- Listas: `{ "items": [...] }`.
- Errores: Problem Details (RFC 9457) con `code` estable; la interfaz decide por `code`. En reglas de negocio (`VALIDATION_FAILED`, `RESOURCE_IN_USE`, `SCHEDULE_CONFLICT`, `DUPLICATE`) el `detail` se muestra al usuario, así que debe estar en español y ser claro. `errors` lleva los campos con problema.
- Encabezados: `X-CSRF-Token` en escrituras, `Idempotency-Key` en las operaciones marcadas, `X-Correlation-Id` en todas.
- **Concurrencia optimista:** todo registro editable trae `version`. El cliente la reenvía al guardar (`PUT`, y en `DELETE` como `?version=`). Si cambió, `409 VERSION_CONFLICT`. En PostgreSQL puede usarse `xmin` o una columna `version` que se incrementa en cada `UPDATE`.

## Sesión y permisos

| Método y ruta | Uso |
| --- | --- |
| `GET /session` | Sesión actual y token CSRF. Crea una sesión anónima si no existe. |
| `POST /session` | `{ login, password }` → sesión. `login` es el correo o el nombre de usuario de `usuario_admin` (sin distinguir mayúsculas). Credenciales incorrectas: `401 INVALID_CREDENTIALS` (mismo error si la cuenta no existe o está desactivada). Al entrar se actualiza `ultimo_acceso`. Tras 5 fallos, `423 ACCOUNT_LOCKED` por 15 minutos con `Retry-After`. Emite una sesión nueva (evita fijación). |
| `DELETE /session` | Cierra la sesión. |
| `PUT /session/password` | `{ currentPassword, newPassword }` → `204`. Cambia la contraseña propia: 12 caracteres o más, sin el usuario o correo y sin palabras obvias. La actual equivocada da `422` (no `401`, para no cerrar la sesión) y cuenta como intento fallido: tras 5, `423 ACCOUNT_LOCKED`. Cierra las demás sesiones de la cuenta. |

Todas las respuestas del API llevan `Cache-Control: no-store`.

```json
{
  "user": { "id": "u-1", "name": "Ana Torres", "username": "admin", "email": "admin@cinepolis.test", "roleName": "Administrador del sistema" },
  "permissions": ["dashboard.view", "movies.manage", "..."],
  "complexId": null,
  "csrfToken": "…"
}
```

- `user` sale de `usuario_admin` (`username`, `correo`), del empleado ligado (`name` = nombre y apellido) y del puesto (`roleName` = `rol.nombre`).
- `complexId` = `usuario_admin.complejo_id`. **`null` = administrador:** todos los permisos sobre toda la cadena. Con un complejo, la cuenta solo lee y modifica lo de ese complejo; el servidor filtra las lecturas y rechaza con `403 FORBIDDEN` cualquier lectura o escritura de otro complejo (salas, plano, tarifas, catálogo, historial de precios, funciones y personal). La versión VIP de una plaza es otro complejo.
- Una cuenta desactivada (`activo = false`) pierde el acceso también en las sesiones que ya tenía abiertas.
- Permisos: `dashboard.view`, `movies.manage`, `screenings.manage`, `products.manage`, `content.manage`, `prices.manage`, `promotions.manage`, `complexes.manage`, `employees.manage`, `settings.view`. Un permiso desconocido se ignora en el cliente.
- Sin sesión: `401 SESSION_REQUIRED`. Sesión vencida (absoluta de 12 horas): `401 SESSION_EXPIRED`. Sin permiso: `403 FORBIDDEN`. Sin CSRF válido: `403 CSRF_INVALID` (el cliente renueva el token con `GET /session` y repite una vez).
- Lo que es de toda la cadena solo lo modifica el administrador (`complexId: null`), aunque la cuenta tenga el permiso del módulo: productos y categorías de dulcería, tipos de boleto y puestos. Películas, banners y promociones requieren permisos que solo tiene el administrador.
- Permisos de una cuenta de complejo (en el simulador): `dashboard.view`, `screenings.manage`, `products.manage`, `prices.manage`, `complexes.manage`, `employees.manage`, `settings.view`. En el backend real los asigna el servidor; el cliente solo los obedece.

## Endpoints

| Método y ruta | Permiso | Notas |
| --- | --- | --- |
| `GET /reference-data` | sesión | `serverNow`, ciudades, complejos (con `roomCount` y `seatCount`), tipos de sala, proyecciones, idiomas (Español y Subtitulada), clasificaciones, `movieCategories` (valores de `pelicula.categoria`), `promotionKinds` (valores de `promocion.tipo_promocion`), géneros y límites (`maxScreeningsPerBatch`, `cleaningMinutes`). |
| `PUT /complexes/{id}` | `complexes.manage` | Datos del complejo. `slug` único. |
| `GET /complexes/{id}/rooms` | sesión | Salas con tipo, proyecciones, capacidad y `hasSeatTemplate` (tiene plano en `asiento_plantilla`). Sin plano no se puede programar: la función quedaría sin asientos. |
| `POST /complexes/{id}/rooms` | `complexes.manage` | Agrega una sala con `number`, `name` (vacío: «Sala N»), `type`, `projections` y su plano `rows`: la BD exige capacidad mayor que cero. Número repetido en el complejo: `DUPLICATE`. Responde `201` con la sala. |
| `PUT /rooms/{id}` | `complexes.manage` | Nombre, tipo y proyecciones. Con funciones futuras no se cambia el tipo ni se quita una proyección en uso (`RESOURCE_IN_USE`). |
| `GET`/`PUT /rooms/{id}/seat-template` | sesión / `complexes.manage` | Plano: filas con `{ column, kind }`. Las columnas que faltan son pasillos. Solo afecta funciones creadas después. |
| `GET /movies` | sesión | Solo lo que guarda `pelicula` y su reparto. `category` es un código de `movieCategories`. Incluye `upcomingScreenings`, `lastScreeningDate` (última función activa, `AAAA-MM-DD` o `null`) e `inShowing`: en cartelera si está en preventa (aunque no tenga funciones), tiene funciones por venir, tuvo alguna en los últimos 10 días o se registró hace menos de 10 días (fecha de alta en `auditoria_cambio`). Es calculado: no se guarda ni se captura. |
| `POST /movies`, `PUT /movies/{id}` | `movies.manage` | `slug` único (`DUPLICATE`). Con funciones programadas no cambia la duración. |
| `DELETE /movies/{id}?version=` | `movies.manage` | Solo sin funciones (pasadas o futuras); si no, `RESOURCE_IN_USE`. |
| `GET /screenings?from&to&complexId&movieId` | sesión | Rango de fechas obligatorio. Filtrado por alcance. |
| `POST /screening-batches/preview` | `screenings.manage` | Planea el lote: un renglón por combinación, con sala asignada o `problem`. `uq_funcion_logica` (sala, fecha, hora de inicio) cuenta también las inactivas: una desactivada **sin boletos vendidos** no estorba y el renglón trae `replacesInactive: true` (al crear se borra en la misma transacción, con la misma limpieza de carritos que `removals`, y queda en la bitácora «Reemplazó la función desactivada…»); una cancelada con boletos es historial y da `problem`. Lo mismo en `screening-lists`. |
| `POST /screening-batches` | `screenings.manage` | **Idempotente.** `{ ...solicitud, excludedKeys }`. Vuelve a planear y crea solo lo válido. |
| `POST /screening-lists/preview` | `screenings.manage` | Lista exacta (`{ items: [{ movieId, complexId, roomId, date, startTime, projection, language, isPresale? }] }`), para agregar funciones por día o copiar una semana. `isPresale` (por omisión `false`) se guarda en `funcion.es_preventa`. Revisa en orden: cada función cuenta las anteriores como ocupadas. Un renglón por elemento, en el mismo orden. |
| `POST /screening-lists` | `screenings.manage` | **Idempotente.** Misma lista; vuelve a revisar y crea solo las válidas. |
| `PUT /screenings/{id}` | `screenings.manage` | Sala, fecha, hora, proyección, idioma y activa. Con boletos vendidos solo cambia idioma o proyección. Traslape: `SCHEDULE_CONFLICT`. Si la nueva hora y sala es la de una desactivada sin boletos, esa se reemplaza (se borra); si es la de una cancelada con boletos, `SCHEDULE_CONFLICT`. |
| `POST /screenings/cancellations/preview` | `screenings.manage` + complejo | `{ ids }` → `{ screenings, tickets, sales, fullSales, partialSales, refund }`. Funciones que no han terminado, con o sin boletos. |
| `POST /screenings/cancellations` | `screenings.manage` + complejo | **Idempotente.** `{ ids, reason }`. Desactiva las funciones, pone sus boletos en `cancelado` y registra el reembolso (académico, sin pagos reales): lo que se pagó por los boletos (precio de lista menos su parte del descuento de promociones: completa si la promoción es de boletos, proporcional si es de «ambos» o si la venta no detalla sus promociones) más sus lentes 3D (`cargo_extra`) y el cargo por servicio proporcional, sin dulcería. Una venta cancelada completa devuelve el uso de sus folios (`usos − 1`; un folio `usado` vuelve a `activo`); el cupo por socio vuelve solo, porque solo cuentan las ventas `pagada`. Venta sin boletos activos → `reembolsada` (y su `pago` → `reembolsado`); con boletos de otras funciones → sigue `pagada` con `monto_reembolsado`. Bitácora `CANCELACION` y `REEMBOLSO`. Las funciones canceladas llegan con `isCancelled: true`. |
| `POST /screenings/status` | `screenings.manage` | `{ complexId, from, to, active, apply }`, rango de 1 a 14 días. Activa o desactiva las funciones del complejo que no han empezado; desactivar no borra. Se saltan, con su motivo en `skipped`, las de boletos vendidos o apartados y las de carritos activos (al desactivar), y las canceladas con reembolso, en sala sin plano u ocupada (al activar). Con `apply: false` solo responde qué pasaría. Responde `{ active, applied, changed, skipped: [{ reason, count }] }`. |
| `POST /screenings/removals` | `screenings.manage` | `{ ids }`. Rechaza funciones con boletos vendidos, que ya empezaron o con asientos en un carrito activo vigente. Los renglones de `detalle_carrito` de carritos abandonados o vencidos se quitan antes de borrar (y esos carritos, si quedan vacíos), porque la llave `RESTRICT` impide borrar los asientos. La gestión ya no tiene botón para esto: solo lo usan los «deshacer» de programar, copiar semana y agregar funciones. Para quitar una función se desactiva (al editarla, o por día o semana) o se cancela. |
| `GET /ticket-types`, `POST`, `PUT /ticket-types/{id}` | sesión / `prices.manage` | `fixedPrice` para boletos de precio fijo. Solo lectura: `active`, `roomTypes` y `projections` (códigos; `null` = en todas) y `category`, de `tipo_boleto.activo`, `tipos_sala`, `formatos_id` y `categoria_tarifa`. Las edita el encargado de la base. |
| `GET`/`PUT /complexes/{id}/ticket-prices` | sesión / `prices.manage` | Hoja de precios completa del complejo con versión, más `glassesFee` (cargo por lentes 3D por boleto, de 0 a $100). En el `PUT`, `glassesFee` es opcional: si no viene, se conserva. |
| `PUT /glasses-fee` | `prices.manage` | Pone el mismo `glassesFee` (de 0 a $100) en todos los complejos que administra la cuenta (toda la cadena para el administrador). Responde `{ glassesFee, updated, unchanged }`. Cada complejo que cambia queda en la bitácora y en su historial de tarifa como «Lentes 3D». |
| `GET /product-categories`, `POST` | sesión / `products.manage` + cadena | |
| `GET /products`, `POST`, `PUT /products/{id}` | sesión / `products.manage` + cadena | Solo columnas de `producto_dulceria`, `modificador_regla` y `modificador_opcion`. Reglas y opciones anidadas; IDs que empiezan con `tmp-` son nuevos. Cada regla trae `group` (`grupo_titulo`, o `null`) y `groupOrder` (`grupo_orden`): el componente del combo al que pertenece. En un combo toda regla necesita `group`. Si una regla existente llega sin `group`/`groupOrder`, conserva los suyos. Dos reglas con el mismo `group` + `groupOrder` + título + tipo: `422` (es la llave de `uq_regla_prod_grupo_titulo_tipo_orden`). Al cambiar opciones se ajustan los catálogos. |
| `GET /complexes/{id}/catalog` | sesión | Producto, precio local, disponibilidad y opciones. No hay existencias. |
| `PUT /complexes/{id}/catalog/{productId}` | `products.manage` | Crea o actualiza. Cada cambio de precio entra en el historial. Una regla obligatoria no puede quedar sin opciones activas. |
| `DELETE /complexes/{id}/catalog/{productId}?version=` | `products.manage` | |
| `GET /complexes/{id}/price-history` | sesión | |
| `PUT /complexes/{id}/catalog/{productId}/availability` | `products.manage` | `{ version, available }`. Marca a mano el producto como disponible o no disponible en ese complejo; no toca precio ni opciones. Queda en la bitácora. |
| `GET /promotions`, `POST`, `PUT /promotions/{id}` | sesión / `promotions.manage` y administrador de la cadena | Contrato de promociones v1. `kind` es un `codigo` de `cat_tipo_promocion` (uno inactivo solo lo conserva la promoción que ya lo tiene). `active` (pausada si es `false`) no se cambia aquí. `rules` son las reglas que el motor de la página web aplica al cobro: `appliesTo` (`tickets`, `concessions`, `both`), `benefit` (`2x1`, `percent`, `fixed-price`, `fixed-amount`, `free-product` o `null` = solo informativa) con su dato (`percent` de más de 0 a 100; `amount` ≥ 0 en precio fijo y > 0 en pesos de descuento; `giftProductId` en producto gratis), `weekdays` (0 = domingo … 6 = sábado; `null` = todos), `roomTypes` (`null` = todas), `projections` (vacío = todas; se guarda en `promocion_formato`), `startsFrom`/`startsUntil` (hora de inicio de la función, `HH:mm`, sin cruzar la medianoche), `minTickets`/`maxTickets` (1 a 99), `quotaPerMember` con `quotaPeriod` (`day`, `week`, `month`, `semester`, `validity`; los dos o ninguno), `stackable`, `online` y `requiresCode`. Las mismas reglas que los CHECK de la base, con `VALIDATION_FAILED` en `rules.*`. La bitácora guarda el antes y el después. |
| `GET /promotion-kinds` | sesión | Tipos de `cat_tipo_promocion` con `{ code, name, description, active }`. |
| `PUT /promotions/{id}/active` | `promotions.manage` y administrador de la cadena | `{ version, active }`. Pausa o reanuda sin tocar la vigencia (`promocion.activo`). |
| `GET /club-levels`, `PUT /club-levels` (todos a la vez), `PUT /club-levels/{id}` | sesión / `promotions.manage` y administrador de la cadena | `PUT /club-levels` recibe `{ levels: [...] }` con **todos** los niveles y rechaza huecos o niveles encimados en las visitas. |
| `GET /banners`, `POST`, `PUT /banners/{id}`, `DELETE /banners/{id}?version=` | sesión / `content.manage` | `promotionId` opcional (`banner_promo.promocion_id`): ligado a una promoción, el servidor pone `targetUrl = /promociones#promo-{id}` (la columna sigue siendo obligatoria y la web la usa). Al ligarla, la promoción debe existir y no haber terminado; un banner que ya apuntaba a ella se puede seguir editando. |
| `POST /banners/relink` | `content.manage` y administrador de la cadena | `{ fromPromotionId, toPromotionId }`: pasa los banners de una promoción a otra con el enlace nuevo (al duplicar). Responde `{ moved }`. |
| `GET /folios?promotionId&status&search` | `promotions.manage` | Folios de gestión: nunca los `Compra` ni los códigos `WEB-%` de la página web. `status`: `active`, `used` o `expired` (un activo con la fecha pasada se informa vencido). Hasta 300: `{ items, total, shown }`. |
| `POST /folios`, `POST /folios/batch` | `promotions.manage` y administrador de la cadena | Uno (`code` opcional; sin él se genera) o de 1 a 1000 con `prefix` opcional (`PREFIJO-XXXXXXXX`, sin 0/O/1/I/L). `kind`: `promotional`, `corporate`, `cinepass`, `mastercard-2x1` (nunca `Compra`); `use`: `tickets`, `concessions`, `both`; `promotionId` de una promoción que no haya terminado; `expiresOn` opcional; `maxUses` o `unlimited`. Los códigos `WEB-` quedan reservados. El lote responde `{ codes }`. |
| `PUT /folios/{id}`, `PUT /folios/{id}/cancel` | `promotions.manage` y administrador de la cadena | Cambiar `expiresOn` y `maxUses` (nunca por debajo de `uses`), o cancelar un folio activo. La base solo admite `activo`, `usado` y `vencido`: cancelar lo deja **vencido**. `usos` y el paso a usado los mueve la página web al cobrar. |
| `GET /employees`, `POST`, `PUT /employees/{id}` | `employees.manage` | Salario en `salary` (dinero). Los empleados no se borran: se dan de baja. `account` (solo lectura): `{ username, active, chainWide, lastAccess }` o `null`. Al dar de baja o pasar a un puesto sin mando, su cuenta se desactiva y se cierran sus sesiones. |
| `POST /employees/{id}/account` | `employees.manage` | Da cuenta (`usuario_admin`) a un mando activo con correo. `201 { employee, temporaryPassword }`: la contraseña temporal se muestra una vez; se guarda solo su huella. `422` si el puesto no es de mando o falta el correo; `403` si el puesto tiene permisos que quien la da no tiene. |
| `PUT /employees/{id}/account` | `employees.manage` | `{ active }`. Quitar el acceso cierra sus sesiones. No aplica a la cuenta propia ni, para un gerente, a una cuenta de toda la cadena (`403`). |
| `POST /employees/{id}/account/password` | `employees.manage` | Nueva contraseña temporal `{ employee, temporaryPassword }`; la anterior deja de servir y se cierran sus sesiones. |
| `GET /roles`, `POST`, `PUT /roles/{id}` | `employees.manage` | `permissions`: códigos de `rol_permiso`. Solo los puestos de mando tienen permisos. Escribir: solo el administrador; nadie cambia los permisos de su propio puesto (`403`). Quitar el mando con cuentas activas: `409 RESOURCE_IN_USE`. |
| `GET /activity?limit&area` | sesión | Bitácora de cambios: quién, cuándo, área y resumen. `limit` de 1 a 100; `area` opcional. El gerente solo recibe lo hecho por usuarios de su complejo. |
| `GET /stats?from&to&complexId` | `dashboard.view` | Solo lectura. De momento no tiene permiso propio: lo ve quien ve el panel, cada quien de sus complejos. `from`/`to` `YYYY-MM-DD`, hasta 366 días (`422`). `complexId` opcional; fuera del alcance de la cuenta: `403`. **Ventas** (`sales`, `previous`, `daily`, `ticketTypes`, `products`) por fecha de venta y solo `venta.estado = 'pagada'`, con `monto_reembolsado` descontado: `revenue = ticketRevenue + extraCharges + concessions + serviceFees + other − discount − refunds` (boletos y dulcería a precio de lista; `ticketRevenue` cuenta todos los boletos vendidos de la venta, también los cancelados después; `extraCharges` = `detalle_venta_boleto.cargo_extra`, como lentes 3D; `discount` = `venta.descuento_total`; `refunds` = `monto_reembolsado` de las ventas que siguen pagadas; `other`: lo que no cuadra con el detalle de la venta, normalmente 0). Al cancelar funciones, el reembolso de cada boleto incluye su `cargo_extra`. `previous` es el periodo anterior del mismo largo. **Funciones** (`screenings`, `movies`, `slots`, `formats`) por fecha de función, solo activas y hasta hoy (`period.screeningsThrough`; `null` si todo el rango es futuro); ocupación = `sold / seats` con `sala.capacidad_asientos`. `slots.weekday` 1 = lunes … 7 = domingo. Cada ocupación trae `empty`: funciones sin ningún boleto. **Más cifras de las mismas ventas**: `channels` (`venta.tipo_venta`) y `payments` (`venta.forma_pago`) con `{ name, sales, revenue }`; `customers` cuenta compradores identificados por `socio_id` o, si no, por correo (`buyers`, `buyersRevenue`, `returningBuyers` = los que compraron más de una vez, `memberSales`, `memberRevenue`); `advance` reparte los boletos por días entre la compra y la función (`sameDay`, `upToTwoDays`, `upToSixDays`, `weekOrMore`); `refunds` son las ventas con `monto_reembolsado > 0` por fecha de cancelación. `complexes`: ranking por ingresos con ventas, boletos y ocupación de cada complejo; vacío si la consulta ve un solo complejo. `discounts`: `total` (suma de `venta.descuento_total`, ya restado de los ingresos), `salesWithDiscount`, `promotions` (`detalle_venta_promocion` por promoción con `sales` y `discount`) y `foliosIssued`, `foliosUsed`, `folioRedemptions` de los folios de gestión (sin fecha de alta: son del total, no del periodo). **Más cifras**: `roomTypes` y `languages` = ocupación por `sala.tipo_sala` y `funcion.idioma` (misma forma que `formats`); `timing` = `{ hours: [24], weekdays: [7] }` con las ventas por hora de `venta.fecha_venta` y por día de la semana (0 = lunes); `carts` = `{ created, converted, abandoned, open }` de los `carrito` creados en el periodo (con complejo: los que tienen un boleto de ese complejo); `salesWithConcessions` = ventas con al menos un `detalle_venta_producto`. |
| `GET /club/stats?from&to` | `promotions.manage` y administrador de la cadena (`403` para cuentas de complejo) | Solo lectura, de toda la cadena. Foto de hoy: `members`, `averageVisits` (de `visitas_semestre_actual`), `levels` (`{ levelId, name, minVisits, maxVisits, members, nearNext }`; `nearNext` = socios a 1 o 2 visitas del mínimo del siguiente nivel), `points.balance` (suma de `puntos_acumulados`), `points.expiring` y `expiringMembers` (puntos que vencen en 30 días), `ages` (rangos por `fecha_nacimiento`) y `genders`. Del periodo: `newMembers` (`fecha_registro`), `activeMembers` (socios con ventas pagadas), `points.earned`/`redeemed` (`detalle_puntos` `acumulacion`/`canje`) y `sales` (`memberSales`, `memberRevenue`, `memberTickets` contra `otherSales`, `otherRevenue`, `otherTickets`). |

**Todo sale de la base.** El panel no guarda nada fuera de `cinepolis_vision`: no hay fechas de cartelera, idiomas por película, portada, preguntas frecuentes, páginas legales, reglas de compra, reglas automáticas de promoción ni opciones de folio o mitades, porque la base no tiene columnas para ellos.

## Reglas que el backend debe garantizar

1. **Planeación del lote.** Para cada combinación película × complejo × tipo de sala × proyección × idioma × fecha × hora: usar las salas elegidas o la primera compatible y libre (primero las que admiten menos proyecciones), reservar los minutos de limpieza, detectar traslapes en minutos absolutos (también al cruzar la medianoche), no duplicar una función idéntica y rechazar horarios pasados. Al crear se vuelve a planear todo. Tope por lote: `maxScreeningsPerBatch`.
2. **Funciones con historia.** Una función que ya empezó o tiene boletos vendidos no se mueve, no se desactiva ni se borra. La función solo informa `hasTicketsSold` (booleano); la gestión no muestra cuántos boletos se vendieron.
3. **Plano por función.** Como el disparador `trg_generar_asientos`, el plano de la sala se copia al crear la función; cambiar el plano no altera funciones existentes.
4. **Precios explícitos.** La hoja de precios se guarda completa; el precio cobrado en una venta no cambia después.
5. **Bitácora.** Cada cambio del sistema de gestión queda registrado con el usuario.

## Errores (`code`)

| Código | HTTP | Cuándo |
| --- | --- | --- |
| `VALIDATION_FAILED` | 422 | Datos inválidos; `detail` explica y `errors` señala campos. |
| `INVALID_CREDENTIALS` | 401 | Correo o contraseña incorrectos. |
| `ACCOUNT_LOCKED` | 423 | Demasiados intentos. |
| `SESSION_REQUIRED`, `SESSION_EXPIRED` | 401 | Sin sesión o sesión vencida. |
| `FORBIDDEN` | 403 | Sin permiso o fuera del alcance. |
| `CSRF_INVALID` | 403 | Token CSRF ausente o distinto. |
| `NOT_FOUND` | 404 | No existe. |
| `VERSION_CONFLICT` | 409 | Alguien más guardó antes. |
| `DUPLICATE` | 409 | Nombre, URL o correo repetido. |
| `RESOURCE_IN_USE` | 409 | Tiene funciones, boletos u otra dependencia. |
| `SCHEDULE_CONFLICT` | 409 | La sala está ocupada en ese horario. |
| `IDEMPOTENCY_CONFLICT` | 409 | Misma clave con otro cuerpo. |
| `MALFORMED_REQUEST` | 400 | Falta un parámetro o la forma es incorrecta. |
| `RATE_LIMITED` | 429 | Con `Retry-After`. |
| `SERVICE_UNAVAILABLE` | 5xx | Falla temporal; las lecturas se reintentan. |
