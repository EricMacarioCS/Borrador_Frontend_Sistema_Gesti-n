# Módulo de Promociones y Club

Pedido del curso: cada tarea en **los menos pasos posibles**, con una pantalla minimalista. Este documento cuenta los pasos de cada caso de uso, cómo se guarda en la base y qué cuida la seguridad.

## Casos de uso

Solo el **administrador general** (cuenta sin complejo, `usuario_admin.complejo_id` nulo). Las promociones y el Club son de toda la cadena.

| Caso de uso | Dónde | Pasos | Endpoint |
| --- | --- | --- | --- |
| Crear promoción («include»: definir vigencia, complejos y reglas) | *Nueva promoción* | 1. Nueva promoción · 2. Nombre, tipo y qué ofrece · 3. Guardar. Lo demás ya viene lleno. | `POST /promotions` |
| Editar promoción | Tarjeta → *Editar* | 1. Editar · 2. Cambiar · 3. Guardar | `PUT /promotions/{id}` |
| Repetir una promoción | Tarjeta → *Duplicar* | 1. Duplicar · 2. Guardar (empieza hoy y dura lo mismo que la original) | `POST /promotions` |
| Terminar una promoción | Tarjeta → *Terminar hoy* | 1. Terminar hoy · 2. Confirmar | `PUT /promotions/{id}` con `validTo` = hoy |
| Configurar niveles del Club | *Niveles del Club* | 1. Escribir en la tarjeta del nivel · 2. Guardar · 3. Confirmar | `PUT /club-levels` |

### Qué se quitó para ahorrar pasos

- **Valores por omisión**: empieza hoy, dura un mes, toda la cadena, todo el público, restricción «No es acumulable.». Una promoción típica solo pide nombre, tipo y descripción.
- **Vigencia con un clic**: *1 semana*, *1 mes*, *3 meses*, *Sin fin*. Las fechas siguen ahí para un caso especial.
- **Tipo como botones** en vez de lista desplegable: se ve todo y se elige con un clic.
- **Filtros Vigentes / Próximas / Terminadas** con su conteo: la lista solo muestra lo que importa hoy.
- **Duplicar y Terminar hoy** desde la tarjeta: no hay que abrir el formulario.
- **Niveles del Club sin ventanas**: se edita sobre la tarjeta. Solo se escribe dónde **termina** cada nivel; el siguiente empieza solo en la visita que sigue. Así no se pueden dejar huecos ni encimar niveles, y el último nivel siempre queda «o más».

## Diagrama E-R

```mermaid
erDiagram
  nivel_club ||--o{ promocion : "nivel_id (opcional)"
  promocion ||--o{ promocion_complejo : "si aplica_todos = false"
  complejo ||--o{ promocion_complejo : ""
  nivel_club ||--o{ cuenta_club : "nivel del socio"
  promocion ||--o{ detalle_venta_promocion : "ventas que la usaron"

  promocion {
    int promocion_id PK
    varchar nombre_promocion
    varchar tipo_promocion "descuento, 2x1, combo, beneficio_nivel, precio_especial"
    boolean aplica_todos
    text restricciones
    date fecha_inicio_vigencia
    date fecha_fin_vigencia "nula = sin fin"
    text descripcion
    int nivel_id FK "nulo = todo el público"
  }
  promocion_complejo {
    int promocion_id PK, FK
    int complejo_id PK, FK
  }
  nivel_club {
    int nivel_id PK
    varchar nombre_nivel
    int visitas_min_semestre
    int visitas_max_semestre "nula = sin límite"
    numeric porcentaje_acumulacion_puntos "> 0"
    text descripcion_beneficios
  }
```

No se cambió nada en la base.

## Cómo funciona

- **Estado de una promoción**: *Vigente* si hoy está entre las fechas, *Próxima* si empieza después, *Terminada* si `fecha_fin_vigencia` ya pasó.
- **No se borran promociones**: `detalle_venta_promocion` las referencia con `RESTRICT`. Por eso existe *Terminar hoy* (pone la fecha de fin en hoy) en lugar de *Eliminar*.
- **Alcance**: con *Toda la cadena* se guarda `aplica_todos = true` y se vacía `promocion_complejo`; con *Algunos complejos* se guarda la lista en `promocion_complejo` (se reemplaza completa, en la misma transacción).
- **Niveles del Club**: se mandan todos juntos (`PUT /club-levels`). El servidor revisa la escalera completa: el primero empieza en 0, cada uno empieza una visita después del anterior, solo el último es «o más», nombres distintos y porcentaje de más de 0 a 100 (la base tiene `CHECK > 0`). Si algo falla, no se guarda ningún nivel.
- **El sitio web**: muestra las promociones vigentes como información (no se aplican al cobro) y usa `porcentaje_acumulacion_puntos` para abonar puntos en cada compra del socio. Por eso cambiar un nivel pide confirmación.

## Seguridad

| Riesgo | Cómo se cubre |
| --- | --- |
| Un gerente de complejo cambia algo de toda la cadena | Las escrituras exigen `promotions.manage` **y** ser administrador de la cadena (`RequireChain`), en el servidor. La pantalla le muestra un aviso y oculta los botones. |
| Terminar una promoción por error | Confirmación que dice qué pasa («deja de mostrarse en el sitio después de hoy; las ventas que ya la usaron no cambian»). |
| Cambiar los puntos de todos los socios sin darse cuenta | La barra de cambios muestra cuántos niveles cambian y la confirmación lista cada cambio con el valor anterior. |
| Dos personas editan a la vez | Versión por fila (`xmin`) con bloqueo `FOR UPDATE`: `409` si alguien guardó antes. |
| Niveles con huecos o encimados | Se evita en la pantalla (el inicio se calcula solo) y se rechaza en el servidor. |
| Saber quién cambió qué | `auditoria_cambio`. En los niveles se guardan el antes y el después de cada nivel modificado. |

## Recomendaciones

1. **Promociones que se apliquen al cobro**: hoy `promocion` no tiene días, formatos ni porcentaje; por eso se escriben en *Restricciones*. Para aplicarlas en el sitio harían falta columnas nuevas (cambio de base, queda fuera por ahora).
2. **Un solo «Beneficio de nivel»**: si la promoción es para socios de un nivel, el tipo *Beneficio de nivel* y el campo *Para quién* dicen casi lo mismo. Se podría elegir el tipo solo.
3. **Socios por nivel**: mostrar cuántos socios hay en cada nivel ayudaría a decidir cambios (necesita una consulta de solo lectura a `cuenta_club`).
