-- Revisión de solo lectura: ¿lo que guarda el sistema de gestión es lo que lee la página web?
-- Solo hace SELECT; no cambia nada. Córrelo en DataGrip o psql conectada a cinepolis_vision.
-- En cada consulta se dice qué resultado es el bueno.

-- 1) Tipos de sala. Bueno: solo aparecen Tradicional, Junior, MACRO XE, IMAX, 4DX y VIP
--    (así los escribe la gestión en precio_boleto; la web compara texto exacto con sala.tipo_sala).
select tipo_sala, count(*) as salas from sala group by tipo_sala order by 1;

-- 2) Área de los asientos de funciones de hoy en adelante. Bueno: todo en 0000000001
--    (la gestión edita solo los precios de esa área; la web busca el precio del área del asiento).
select coalesce(a.area_category_code, '(nulo)') as area, count(*) as asientos
from asiento a join funcion f using (funcion_id)
where f.fecha_funcion >= current_date
group by 1 order by 1;

-- 3) Precios por área. Si hay filas con otra área, esos precios no se ven en la gestión.
select coalesce(area_category_code, '(nulo)') as area, count(*) as precios
from precio_boleto group by 1 order by 1;

-- 4) Funciones a la venta cuya sala y proyección no tienen precio en el área estándar.
--    Bueno: ninguna fila (si sale alguna, esa función no se puede vender en línea con precios de la gestión).
select distinct c.nombre_comercial, s.tipo_sala, fs.nombre_formato
from funcion f join sala s using (sala_id) join complejo c on c.complejo_id = s.complejo_id
join formato_sala fs on fs.formato_id = f.formato_id
where f.activa and f.fecha_funcion >= current_date
  and not exists (select 1 from precio_boleto b
                  where b.complejo_id = s.complejo_id and b.tipo_sala = s.tipo_sala
                    and b.formato_id = f.formato_id and b.area_category_code = '0000000001')
order by 1, 2, 3;

-- 5) Complejos con más de un catálogo de dulcería. Bueno: ninguna fila
--    (la gestión edita el primer catálogo; si hay dos, la web muestra el precio más bajo de ambos).
select complejo_id, count(*) as catalogos from catalogo_complejo group by complejo_id having count(*) > 1;

-- 6) Cargo en línea por fila (sala + proyección). Bueno: un solo cargo por fila ($6).
--    Si una fila tiene 0 y 6 mezclados, la gestión ahora muestra el que no es 0 y al guardar lo copia a toda la fila.
select c.nombre_comercial, b.tipo_sala, fs.nombre_formato, b.area_category_code,
       array_agg(distinct b.cargo_servicio_online order by b.cargo_servicio_online) as cargos, count(*) as precios
from precio_boleto b join complejo c using (complejo_id) join formato_sala fs using (formato_id)
group by 1, 2, 3, 4
having count(distinct b.cargo_servicio_online) > 1 or max(b.cargo_servicio_online) = 0
order by 1, 2, 3;

-- 7) Vice City: lo que la web va a cobrar en cada función a la venta (mismo cálculo que AsientoRepository).
select f.funcion_id, f.fecha_funcion, s.tipo_sala, fs.nombre_formato, t.nombre as boleto,
       coalesce(t.precio_fijo, b.precio) as precio, b.cargo_servicio_online as cargo
from funcion f join sala s using (sala_id) join complejo c on c.complejo_id = s.complejo_id
join formato_sala fs on fs.formato_id = f.formato_id
join precio_boleto b on b.complejo_id = s.complejo_id and b.formato_id = f.formato_id and b.tipo_sala = s.tipo_sala
join tipo_boleto t on t.tipo_boleto_id = b.tipo_boleto_id
where c.nombre_comercial ilike '%vice city%' and f.activa and f.fecha_funcion >= current_date
order by f.fecha_funcion, f.funcion_id, t.nombre
limit 60;
