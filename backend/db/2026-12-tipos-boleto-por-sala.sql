-- Tipos de boleto por sala y proyección (cambio hecho en el servidor por el encargado de la base; aquí queda de referencia).
-- Se puede correr varias veces: solo agrega lo que falte.
--   activo            false = ya no se ofrece en tarjetas nuevas (si ya tiene precio en una, ahí se sigue viendo).
--   tipos_sala        valores de sala.tipo_sala donde aplica ('Tradicional', 'MACRO XE', ...); null = en todas.
--   formatos_id       formato_sala.formato_id (proyección) donde aplica; null = en todas.
--   categoria_tarifa  agrupación libre para la tarifa.
-- Si en el servidor alguna columna tiene otro tipo, manda el del servidor.
alter table public.tipo_boleto add column if not exists activo boolean not null default true;
alter table public.tipo_boleto add column if not exists tipos_sala text[];
alter table public.tipo_boleto add column if not exists formatos_id integer[];
alter table public.tipo_boleto add column if not exists categoria_tarifa text;
