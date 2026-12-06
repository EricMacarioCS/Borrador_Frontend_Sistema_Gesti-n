-- Cargo por lentes 3D (Tarifas).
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

-- Lo que se cobró por lentes en cada boleto vendido: concepto aparte en el ticket.
-- Se copia al vender (como precio_unitario) para que un cambio de tarifa no altere ventas pasadas.
alter table public.detalle_venta_boleto
    add column if not exists cargo_lentes numeric(8,2) not null default 0;
alter table public.detalle_venta_boleto drop constraint if exists ck_detalle_venta_boleto_cargo_lentes;
alter table public.detalle_venta_boleto
    add constraint ck_detalle_venta_boleto_cargo_lentes check (cargo_lentes >= 0);
comment on column public.detalle_venta_boleto.cargo_lentes is
    'Cargo por lentes 3D cobrado en este boleto (copia de complejo.cargo_lentes_3d al vender). 0 en funciones 2D.';

commit;

-- Revertir:
-- alter table public.detalle_venta_boleto drop column cargo_lentes;
-- alter table public.complejo drop column cargo_lentes_3d;
