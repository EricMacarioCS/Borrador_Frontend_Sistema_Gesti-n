-- Tabla de documentos del sistema de gestión.
-- Guarda en JSON lo que la base todavía no modela (contenido del sitio, reglas de compra, fechas de cartelera,
-- reglas de promoción y banderas de productos). Ver docs/pendientes-bd.md.
--
-- Mientras no exista, el backend usa un archivo JSON local (Documents:Provider = File).
-- Al crearla, cambiar Documents:Provider a Postgres: los cambios entran en la misma transacción que lo demás.
--
-- Debe correrla el dueño del esquema (admin_cinepolis): app_cinepolis no puede crear tablas.

create table if not exists gestion_documento (
    clave          varchar(100) primary key,
    contenido      jsonb        not null,
    version        integer      not null default 1 check (version > 0),
    actualizado_en timestamptz  not null default now()
);

comment on table gestion_documento is 'Documentos JSON con versión del sistema de gestión (contenido, reglas de compra y datos pendientes de modelar).';

grant select, insert, update on gestion_documento to app_cinepolis;
