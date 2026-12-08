-- Cargo por lentes 3D (Tarifas). Versión acordada con quien administra la base.
-- Correr una sola vez en cinepolis_vision. Se puede repetir sin error (IF NOT EXISTS).
-- Para revertir: ver el final del archivo.

begin;

-- Lo que cobra cada complejo por los lentes en cada boleto de una función 3D. 0 = no se cobra.
alter table public.complejo
    add column if not exists cargo_lentes_3d numeric(8,2) not null default 0;
alter table public.complejo drop constraint if exists ck_complejo_cargo_lentes_3d;
alter table public.complejo
    add constraint ck_complejo_cargo_lentes_3d check (cargo_lentes_3d >= 0 and cargo_lentes_3d <= 100);
comment on column public.complejo.cargo_lentes_3d is
    'Tarifas · Cargo por lentes 3D por boleto. Se suma solo si la función es 3D (formato_sala.nombre_formato = ''3D''). Lo edita la gestión.';

-- Lo cobrado en cada venta NO lleva columna propia: usa el flujo de cargos adicionales que ya existe
-- (detalle_carrito.cargo_extra + concepto_extra → detalle_venta_boleto.cargo_extra + concepto_extra → venta.cargo_extra_total).

commit;

-- Revertir:
-- alter table public.complejo drop column cargo_lentes_3d;
