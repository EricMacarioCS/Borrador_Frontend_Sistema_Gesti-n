-- Datos mínimos para las pruebas de integración. Todo es ficticio.
-- Los id se generan solos; en una base vacía salen 1, 2, 3... en el orden de inserción.

insert into ciudad (nombre_ciudad) values ('Ciudad de Prueba');

-- Complejo 1 (el del gerente) y complejo 2 (fuera de su alcance)
insert into complejo (nombre_comercial, tipo_complejo, direccion, codigo_postal, fecha_apertura, slug, ciudad_id) values
    ('Plaza Norte', 'Tradicional', 'Av. Norte 1', '01000', '2020-01-01', 'plaza-norte', 1),
    ('Plaza Sur', 'Tradicional', 'Av. Sur 2', '02000', '2020-01-01', 'plaza-sur', 1);

-- Proyecciones: 2D = 1, 3D = 2
insert into formato_sala (nombre_formato, descripcion, es_proyeccion) values
    ('2D', 'Proyección estándar en 2D', true),
    ('3D', 'Proyección estereoscópica en 3D', true);

-- Salas: 1 y 2 en Plaza Norte, 3 en Plaza Sur
insert into sala (numero_sala, nombre_sala, capacidad_asientos, tipo_sala, complejo_id) values
    (1, 'Sala 1', 4, 'Tradicional', 1),
    (2, 'Sala 2', 4, 'Tradicional', 1),
    (1, 'Sala 1', 4, 'Tradicional', 2);

insert into sala_formato_sala (sala_id, formato_id) values (1, 1), (1, 2), (2, 1), (3, 1);

-- Cuatro asientos por sala: el disparador trg_generar_asientos los copia a cada función
insert into asiento_plantilla (asiento_api_id, sala_id, fila, columna, tipo_asiento)
select format('S%s-A%s', s, c), s, 'A', c, 'Tradicional'
from generate_series(1, 3) s, generate_series(1, 4) c;

-- Puestos: 1 administrador, 2 gerente de complejo, 3 sin cuenta de acceso
insert into rol (nombre_rol, es_mando, descripcion_responsabilidades, area_trabajo) values
    ('Administrador del sistema', true, 'Administra toda la cadena.', 'Corporativo'),
    ('Gerente de complejo', true, 'Administra un complejo.', 'Gerencia'),
    ('Taquillero', false, 'Vende boletos.', 'Taquilla');

insert into empleado (nombre, apellido_paterno, salario, fecha_nacimiento, estatus, fecha_contratacion, correo, complejo_id, rol_id) values
    ('Ana', 'Norte', 9000, '1990-01-01', 'activo', '2021-01-01', 'ana.norte@prueba.test', 1, 3),
    ('Beto', 'Sur', 9000, '1990-01-01', 'activo', '2021-01-01', 'beto.sur@prueba.test', 2, 3);

insert into tipo_boleto (nombre, descripcion, es_promocional) values ('General', 'Boleto general', false);

-- area_category_code 0000000001 es el área estándar, la que administra la hoja de tarifas.
insert into precio_boleto (complejo_id, formato_id, tipo_boleto_id, tipo_sala, precio, area_category_code) values
    (1, 1, 1, 'Tradicional', 80.00, '0000000001'),
    (2, 1, 1, 'Tradicional', 75.00, '0000000001');

insert into categoria_dulceria (nombre_categoria) values ('Palomitas');
insert into producto_dulceria (api_id, nombre_producto, estructura, descripcion, categoria_id) values
    ('PROD-1', 'Palomitas grandes', 'simple', 'Palomitas de mantequilla', 1);
insert into catalogo_complejo (catalogo_nombre, complejo_id) values ('Dulcería Plaza Norte', 1);
insert into detalle_catalogo (precio_actual, disponibilidad, catalogo_id, producto_id) values (95.00, true, 1, 1);

insert into pelicula (titulo, slug, clasificacion, genero, duracion_min, sinopsis, categoria) values
    ('Película de prueba', 'pelicula-de-prueba', 'B', 'DRAMA', 100, 'Sinopsis de prueba.', 'Cartelera');
