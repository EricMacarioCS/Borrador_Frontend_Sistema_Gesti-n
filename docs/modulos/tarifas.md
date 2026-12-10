# Módulo de Tarifas

Precios de boletos por complejo y tipos de boleto de la cadena. Las promociones y los niveles del Club son otro módulo.

## Casos de uso

| Actor | Caso de uso | Dónde se hace | Endpoint |
| --- | --- | --- | --- |
| Gerente de complejo | Consultar tarifas del complejo | Tarifas → *Precios por complejo* | `GET /complexes/{id}/ticket-prices` |
| Gerente de complejo | Editar matriz de precios | Misma pantalla: se edita la celda y se guarda con *Revisar y guardar* | `PUT /complexes/{id}/ticket-prices` |
| Gerente de complejo | Fijar el cargo por lentes 3D | Misma pantalla: tarjeta *Lentes 3D* (un clic en Sin cargo, $4 u otro monto) y *Revisar y guardar* | `PUT /complexes/{id}/ticket-prices` (`glassesFee`) |
| Administrador o gerente con varios complejos | Poner el mismo cargo en todos sus complejos | Tarjeta *Lentes 3D* → *Aplicar $X a los N complejos* y confirmar | `PUT /glasses-fee` |
| Gerente de complejo | «extend» Llenar la tabla con la calculadora | Botón *Llenar con la calculadora* | Ninguno: solo llena la tabla en el navegador |
| Gerente de complejo | Consultar el historial de la tarifa | Tarifas → *Historial* | `GET /complexes/{id}/ticket-price-history` |
| Administrador general | Crear y editar tipos de boleto | Tarifas → *Tipos de boleto* | `POST /ticket-types`, `PUT /ticket-types/{id}` |

El administrador también hace todo lo del gerente (hereda sus casos de uso), en cualquier complejo. El gerente solo ve y guarda el complejo de su cuenta (`usuario_admin.complejo_id`).

## Diagrama E-R

```mermaid
erDiagram
    complejo ||--o{ sala : "tiene"
    sala ||--o{ sala_formato_sala : "admite"
    formato_sala ||--o{ sala_formato_sala : "se proyecta en"
    complejo ||--o{ precio_boleto : "define"
    formato_sala ||--o{ precio_boleto : "proyección"
    tipo_boleto ||--o{ precio_boleto : "precio de"
    tipo_boleto ||--o{ detalle_venta_boleto : "se vendió como"
    tipo_boleto ||--o{ detalle_carrito : "se aparta como"

    complejo {
        int complejo_id PK
        varchar nombre
    }
    sala {
        int sala_id PK
        int complejo_id FK
        varchar tipo_sala "Tradicional, Junior, MACRO XE, IMAX, 4DX, VIP"
    }
    formato_sala {
        int formato_id PK
        varchar nombre_formato "2D, 3D..."
        bool es_proyeccion
    }
    sala_formato_sala {
        int sala_id PK, FK
        int formato_id PK, FK
    }
    tipo_boleto {
        int tipo_boleto_id PK
        varchar nombre UK
        text descripcion
        bool es_promocional
        numeric precio_fijo "NULL = usa la tarifa del complejo"
    }
    complejo {
        int complejo_id PK
        numeric cargo_lentes_3d "NUEVO: 0 a 100, 0 = sin cargo"
    }
    detalle_venta_boleto {
        int detalle_venta_boleto_id PK
        numeric precio_unitario
        numeric cargo_extra "lo cobrado por lentes (concepto_extra = Lentes 3D)"
        varchar concepto_extra
    }
    precio_boleto {
        int precio_boleto_id PK
        int complejo_id FK
        varchar tipo_sala "mismo CHECK que sala.tipo_sala"
        int formato_id FK
        int tipo_boleto_id FK
        numeric precio "mayor que 0"
        numeric cargo_servicio_online "0 o más"
        varchar area_category_code "0000000001 = área estándar"
    }
```

Claves que importan:

- **`uq_precio_boleto`**: `UNIQUE NULLS NOT DISTINCT (complejo_id, formato_id, tipo_boleto_id, tipo_sala, area_category_code)`. Por eso hay **un solo precio** por complejo + proyección + tipo de sala + tipo de boleto + área.
- `precio_boleto.tipo_sala` **no** es llave foránea a `sala`: es el mismo catálogo de texto (`CHECK`). El precio vale para todas las salas de ese tipo en el complejo.
- Las tres llaves foráneas de `precio_boleto` son `ON DELETE RESTRICT`: no se puede borrar un complejo, formato o tipo de boleto que tenga precios.
- Nada apunta a `precio_boleto`. Las ventas (`detalle_venta_boleto`) guardan el precio cobrado y el `tipo_boleto_id`, así que **cambiar una tarifa no cambia ventas pasadas**.
- Los cambios quedan en `auditoria_cambio` (tabla `precio_boleto`, registro = `complejo_id`) con quién, cuándo y el resumen.

## Cómo funciona

### La matriz

Cada complejo tiene una tabla: una sección por **tipo de sala**, una fila por **proyección** y una columna por **tipo de boleto que usa la tarifa** (`precio_fijo IS NULL`). La última columna es el **cargo en línea** de esa fila.

- Las filas salen de las salas reales del complejo (`sala` + `sala_formato_sala`). Si hay precios para una combinación que ya ninguna sala ofrece, la fila se muestra atenuada («Ninguna sala la ofrece hoy») para poder limpiarla.
- Una celda vacía significa **sin precio**: esa combinación no se puede vender en el complejo. La pantalla avisa cuántas hay.
- Los boletos con precio fijo (por ejemplo, Fiesta Cinépolis) no aparecen en la matriz.

### Editar y guardar

1. Al cambiar una celda se resalta y muestra el precio anterior («antes $85»).
2. Arriba aparece la barra **«N cambios sin guardar»** con *Deshacer* y *Revisar y guardar*. Cambiar de complejo o salir de la página con cambios pide confirmación.
3. *Revisar y guardar* abre la **confirmación**: cuántos precios suben, bajan, se agregan o se quitan, y la lista de cada cambio con su porcentaje.
   - Si algún precio cambia **30 % o más** (por ejemplo, un cero de más) o **se quita** un precio, hay que marcar «Revisé los cambios marcados» antes de poder guardar. Esos renglones salen primero.
4. El servidor, en una sola transacción:
   - vuelve a validar todo (combinaciones conocidas, tipos de boleto existentes y sin precio fijo, sin repetidos, precio mayor que 0, cargo de 0 o más, y los **topes**: boleto hasta $2,000 y cargo en línea hasta $200);
   - bloquea el complejo (`SELECT … FOR UPDATE`) para que dos personas no guarden a la vez;
   - compara la **versión** de la hoja (hash de los `xmin` de sus filas). Si alguien guardó antes, responde `409 VERSION_CONFLICT` y no pisa su cambio;
   - reemplaza las filas del área estándar de los boletos con tarifa (las de precio fijo se conservan, ver abajo);
   - registra en la bitácora: «Guardó la tarifa del complejo: X suben, Y bajan, Z nuevos y W quitados», y en el mismo renglón la lista de precios que cambiaron (ver *Historial*).

Antes de llegar al servidor, la pantalla ya marca en rojo cualquier celda que pase del tope («Pasa del tope») y no deja guardar hasta corregirla.

### Historial

La pestaña **Historial** muestra los últimos 50 guardados de la tarifa del complejo: fecha, quién guardó, el resumen y, al abrir cada uno, la tabla de precios que cambiaron (sala, proyección, boleto, antes, después y el porcentaje).

No usa tablas nuevas. Cada guardado ya escribía un renglón en `auditoria_cambio` (`tabla_afectada = 'precio_boleto'`, `registro_id` = complejo). Ahora `datos_nuevos` (jsonb) lleva también la lista:

```json
{ "resumen": "Guardó la tarifa…", "cambios": [ { "sala": "IMAX", "proyeccion": "3D", "boleto": "General", "antes": 110.00, "despues": 120.00 } ] }
```

Los guardados hechos antes de este cambio no tienen la lista y solo muestran el resumen. Solo lo ven quienes tienen `prices.manage`, y el gerente solo el de su complejo.

### La calculadora (extensión)

Solo **llena la tabla**; no guarda nada.

```
precio completo = base General + recargo del tipo de sala + recargo de la proyección
precio del boleto = precio completo × porcentaje del tipo de boleto, redondeado al peso
```

Ejemplo con los valores iniciales: IMAX 3D General = $85 + $45 + $25 = $155; Niño (75 %) = $116.

Si va a reemplazar precios que ya tienen valor, pregunta antes. Solo llena las filas que tienen salas.

### Tipos de boleto (solo administrador)

- Nombre único (sin importar mayúsculas), descripción, si es promocional y, opcionalmente, precio fijo.
- Antes de guardar, la pantalla explica la consecuencia y pide confirmar:
  - crear uno con tarifa: aparece como columna vacía en todos los complejos y no se vende hasta capturar su precio;
  - pasar de tarifa a precio fijo, o al revés;
  - cambiar el precio fijo;
  - renombrarlo (se ve en todos los complejos y en el sitio).
- No se borran: un tipo con ventas o precios no se puede borrar (`ON DELETE RESTRICT`).

### Lentes 3D

Cada complejo tiene un **cargo por lentes 3D** (`complejo.cargo_lentes_3d`). Se edita en la tarjeta *Lentes 3D*, arriba de la tabla, y se guarda junto con la tarifa: entra en la misma confirmación, en la bitácora y en el *Historial* como el concepto «Lentes 3D». La tarjeta muestra cómo saldría un boleto en el ticket.

El botón *Aplicar a todos los complejos* pone el monto escrito en todos los complejos de la cuenta (toda la cadena para el administrador), sin tocar los precios de boletos. Cada complejo que cambia queda en la bitácora y en su *Historial*; los que ya tenían ese monto no se registran. Si hay precios sin guardar en el complejo abierto, primero se guardan o se deshacen, para no perderlos al recargar.

Referencia: Cinépolis no publica el monto aparte; en sus términos de compra la renta de lentes es obligatoria en cada boleto 3D. La cadena usa **$4** como monto de referencia (botón rápido).

- Es por boleto: 4 boletos 3D = 4 cargos.
- Solo aplica cuando la función es 3D (`funcion.formato_id` → `formato_sala.nombre_formato = '3D'`). En 2D nunca se cobra.
- Va **aparte** del precio del boleto. El precio 3D de la tabla sigue siendo el de la entrada; si hoy ya incluye los lentes, conviene bajarlo al mismo tiempo que se activa el cargo para no cobrarlos dos veces.
- Tope de $100 en la pantalla, en el servidor y en la base (`CHECK`).
- **Requiere un cambio en la base**: [`backend/db/2026-12-lentes-3d.sql`](../../backend/db/2026-12-lentes-3d.sql). Agrega `complejo.cargo_lentes_3d` con valor por omisión 0, así que el sitio actual sigue funcionando igual hasta que la use. Lo cobrado en cada venta no lleva columna nueva: usa el flujo de cargos adicionales que ya existe en la base.

Lo que tendrá que hacer el sitio web (no se tocó):

```sql
-- Al armar la orden, por cada boleto:
case when fs.nombre_formato = '3D' then c.cargo_lentes_3d else 0 end   -- cargo por lentes
-- funcion f → formato_sala fs (f.formato_id); sala → complejo c
```

Ese valor sigue el flujo de cargos adicionales: `detalle_carrito.cargo_extra` + `concepto_extra = 'Lentes 3D'` al apartar → `detalle_venta_boleto.cargo_extra` + `concepto_extra` al pagar → suma en `venta.cargo_extra_total`. El ticket lo muestra como «Lentes 3D» (cantidad × cargo).

### Cómo lo usa el sitio web

`AsientoRepository` y `TransaccionOrden` del sitio calculan el precio así:

```sql
coalesce(tipo_boleto.precio_fijo, precio_boleto.precio)   -- precio
precio_boleto.cargo_servicio_online                         -- cargo
-- buscando la fila del complejo, formato, tipo de sala y tipo de boleto;
-- primero la del área del asiento y, si no hay, la de área NULL
```

Consecuencias:

- **Un boleto solo se ofrece si existe su fila en `precio_boleto`**, aunque tenga precio fijo (de ahí sale el cargo en línea). Por eso, al guardar la tarifa, ya **no se borran** las filas de boletos con precio fijo. Antes sí se borraban, y eso habría dejado de ofrecer esos boletos en el sitio.
- Los boletos promocionales no se ofrecen en la compra normal del sitio.

## Seguridad

| Riesgo | Cómo se cubre |
| --- | --- |
| Un gerente cambia precios de otro complejo | El servidor revisa el alcance (`RequireScope`) en lectura y escritura: `403`. La pantalla solo le muestra su complejo. |
| Alguien sin permiso guarda | `PUT` exige el permiso `prices.manage`; los tipos de boleto exigen además ser administrador de la cadena (`RequireChain`). |
| Petición falsificada desde otro sitio | Sesión por cookie `HttpOnly` + `SameSite=Strict` y encabezado `X-CSRF-Token` en cada escritura. |
| Dos personas editan a la vez | Bloqueo del complejo + versión (`409`). |
| Error de captura (un cero de más, una celda borrada) | Resaltado de cambios, confirmación con resumen y casilla obligatoria para cambios de 30 % o más y precios quitados. Tope de $2,000 por boleto y $200 de cargo en línea, en la pantalla y en el servidor. |
| Datos inválidos enviados a mano al API | El servidor valida todo otra vez; además están los `CHECK` de la base (`precio > 0`, `cargo >= 0`, tipos de sala válidos). |
| Saber quién cambió qué | `auditoria_cambio` con el usuario, la fecha, el resumen y cada precio que cambió. Se ve en *Tarifas → Historial* y en el panel principal. |
| Contraseña de la base | En user-secrets (fuera del repositorio), nunca en `appsettings`. |

## Detalles y casos especiales

- **`area_category_code`**: el sistema edita solo el área estándar `0000000001` (la que tienen los asientos por omisión). Si en la base hay precios con otra área o con `NULL`, no se ven ni se tocan aquí. Para revisarlo:
  ```sql
  select coalesce(area_category_code, '(nulo)') as area, count(*) from precio_boleto group by 1 order by 1;
  ```
- **Cargo en línea por fila**: en la base es por precio, pero la pantalla lo maneja uno por fila (sala + proyección) y lo copia a todos los tipos de boleto de esa fila.
- **Regla de niños**: el boleto Niño no se vende en clasificación B15, C y D. Lo aplica el servidor de ventas, no la tarifa.
- **Redondeo**: la calculadora redondea al peso; a mano se aceptan centavos.
- **Vista por sala y proyección**: la tarifa se filtra por tipo de sala (Tradicional por omisión, o Todas) y por proyección (2D, 3D o ambas). Cada combinación es una tarjeta con un renglón por tipo de boleto, el cargo en línea y, en 3D, cuánto cuesta más que 2D y el cargo por lentes.
- **Solo los tipos que aplican**: cada tarjeta muestra los tipos de boleto que la base marca para esa sala y proyección (`tipo_boleto.activo`, `tipos_sala` y `formatos_id`; vacío = en todas), igual que la consulta del encargado de la base. Un tipo que no aplica o está inactivo solo se ve donde ya tiene precio, para no perderlo. En «Tipos de boleto» no salen los inactivos ni los de prueba (no se borran); «Ver los que no se usan» los muestra con la etiqueta «Inactivo». Los que aplican solo en algunas salas dicen, por ejemplo, «Solo 4DX · 3D».
- **Repetidos y proyección equivocada**: si un tipo de boleto dice otra proyección en su nombre («General 3D» en la tarjeta 2D) no aparece ahí, y si hay dos con el mismo nombre, también en singular y plural («Niño» y «Niños»), queda uno: el que tiene precio en esa tarjeta. No se borra nada.
- **Muchas combinaciones**: cada tarjeta muestra primero los tipos de boleto que ya tienen precio (General arriba) y solo los tres primeros; «Ver más (n)» enseña el resto, el cargo en línea y los lentes 3D, y «Abrir todas» las abre juntas. Una tarjeta con cambios o errores siempre se ve abierta.
- **Otros sin precio**: los tipos de boleto sin precio en esa tarjeta no se ven hasta pulsar «Otros sin precio (n)»; ahí se les puede poner uno. Una tarjeta sin ningún precio dice «Sin precios todavía».
- **Ocultas**: se esconden las combinaciones que ninguna sala ofrece y lo que parece de prueba (nombres con «prueba», «test», «demo» o «ejemplo», en tipos de sala, proyecciones o tipos de boleto). No se borra nada: el botón «Ver ocultas» las muestra, y al guardar se conservan tal cual.

## Recomendaciones

Ya hechas sin tocar la base:

- **Historial de tarifas**: se guarda en la bitácora existente (ver *Historial*), en vez de una tabla nueva.
- **Tope de precio**: lo validan la pantalla y el servidor, en vez de un `CHECK` en la base. Si alguien escribe directo en la base, el tope no aplica.

Pendientes porque necesitan cambios en la base (se dejaron fuera a propósito):

1. **Tarifas con fecha de inicio** («a partir del lunes»): `precio_boleto.vigente_desde date`. Hoy el cambio aplica en cuanto se guarda.
2. **`CHECK (precio <= 2000)`** en la base, para que el tope aplique aunque se use otra herramienta.
3. **Doble aprobación** para cambios grandes: que un cambio de más de 30 % quede pendiente hasta que el administrador lo apruebe (necesita una tabla de cambios pendientes).
4. **Usuario de base de datos propio para gestión** con solo los permisos que necesita (no el de la web), y cambiar la contraseña que quedó en GitHub.
5. **Decidir qué hacer con `area_category_code`** (ver arriba) antes de que existan precios por zona de la sala.

## Probar sin tocar el servidor

Con `VITE_API_MODE=mock` (en `.env.local`) la pantalla usa un servidor simulado dentro del navegador: puedes subir o bajar precios, guardar y ver el historial sin conectarte a la base. Los datos viven en el `localStorage` del navegador (clave `cp-admin-mock-v4`); para empezar de cero, bórrala en las herramientas del navegador (F12 → Application → Local Storage).
