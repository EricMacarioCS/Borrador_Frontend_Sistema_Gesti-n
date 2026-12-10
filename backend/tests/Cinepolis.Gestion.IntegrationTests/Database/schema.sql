-- Esquema de cinepolis_vision (solo estructura, sin datos ni dueños).
-- Regenerar: pg_dump --schema-only --no-owner --no-privileges -d cinepolis_vision
-- y quitar las líneas \restrict y \unrestrict que agrega pg_dump 18 (ver backend/README.md).
--
-- PostgreSQL database dump
--


-- Dumped from database version 18.7
-- Dumped by pg_dump version 18.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: fn_check_asiento_vendido(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_check_asiento_vendido() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.estado = 'vendido' THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.detalle_venta_boleto
            WHERE asiento_id = NEW.asiento_id
              AND estado = 'activo'
            FOR SHARE
        ) THEN
            RAISE EXCEPTION
                'ASIENTO asiento_id=% no puede marcarse como ''vendido'' '
                'sin un DETALLE_VENTA_BOLETO activo asociado.',
                NEW.asiento_id;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: fn_check_formato_proyeccion(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_check_formato_proyeccion() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM FORMATO_SALA
        WHERE formato_id = NEW.formato_id
          AND es_proyeccion = TRUE
    ) THEN
        RAISE EXCEPTION
            'SALA_FORMATO_SALA: el formato_id=% tiene es_proyeccion=FALSE. '
            'Solo se permiten formatos de proyección (2D, 3D, IMAX 3D).',
            NEW.formato_id;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: fn_check_funcion_formato_sala(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_check_funcion_formato_sala() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM sala_formato_sala
        WHERE sala_id = NEW.sala_id
          AND formato_id = NEW.formato_id
    ) THEN
        RAISE EXCEPTION 'FUNCION inválida: La sala_id=% no tiene habilitado el formato_id=% en SALA_FORMATO_SALA.',
            NEW.sala_id, NEW.formato_id;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: fn_check_garantia_categoria(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_check_garantia_categoria() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pelicula
        WHERE pelicula_id = NEW.pelicula_id
          AND categoria IN ('Garantia Cinepolis', 'Cartelera', 'En Cartelera')
    ) THEN
        RAISE EXCEPTION 'GARANTIA_RECLAMO: La película ID % no aplica para garantía.', NEW.pelicula_id;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: fn_generar_asientos(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_generar_asientos() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    v_count INT;
BEGIN
    INSERT INTO asiento (asiento_api_id, fila, columna, tipo_asiento, area_category_code, estado, funcion_id)
    SELECT
        ap.asiento_api_id,
        ap.fila,
        ap.columna,
        ap.tipo_asiento,
        COALESCE(ap.area_category_code, '0000000001'),
        'disponible',
        NEW.funcion_id
    FROM asiento_plantilla ap
    WHERE ap.sala_id = NEW.sala_id;

    GET DIAGNOSTICS v_count = ROW_COUNT;

    IF v_count = 0 THEN
        RAISE WARNING 'FUNCION % (sala_id=%) creada sin asientos: ASIENTO_PLANTILLA vacía.', NEW.funcion_id, NEW.sala_id;
    END IF;

    RETURN NEW;
END;
$$;


--
-- Name: fn_registrar_historial_precio(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_registrar_historial_precio() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF OLD.precio_actual IS DISTINCT FROM NEW.precio_actual THEN
        INSERT INTO historial_producto (fecha_cambio, precio_nuevo, precio_anterior, detalle_id)
        VALUES (CURRENT_TIMESTAMP, NEW.precio_actual, OLD.precio_actual, NEW.detalle_id);
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: fn_update_puntos_cache(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_update_puntos_cache() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    v_socio_id      INT;
    v_total_decimal DECIMAL(10,2);
BEGIN
    v_socio_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.socio_id ELSE NEW.socio_id END;

    SELECT COALESCE(SUM(
        CASE
            WHEN tipo_movimiento IN ('vencimiento', 'canje') THEN -ABS(cantidad_puntos)
            ELSE ABS(cantidad_puntos)
        END
    ), 0)
    INTO v_total_decimal
    FROM detalle_puntos
    WHERE socio_id = v_socio_id;

    UPDATE cuenta_club
    SET puntos_acumulados = GREATEST(0, FLOOR(v_total_decimal)::INT)
    WHERE socio_id = v_socio_id;

    -- Si en un UPDATE cambió el socio_id, recalcular también al socio anterior
    IF TG_OP = 'UPDATE' AND OLD.socio_id IS DISTINCT FROM NEW.socio_id THEN
        SELECT COALESCE(SUM(
            CASE
                WHEN tipo_movimiento IN ('vencimiento', 'canje') THEN -ABS(cantidad_puntos)
                ELSE ABS(cantidad_puntos)
            END
        ), 0)
        INTO v_total_decimal
        FROM detalle_puntos
        WHERE socio_id = OLD.socio_id;

        UPDATE cuenta_club
        SET puntos_acumulados = GREATEST(0, FLOOR(v_total_decimal)::INT)
        WHERE socio_id = OLD.socio_id;
    END IF;

    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: asiento; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.asiento (
    asiento_id integer NOT NULL,
    asiento_api_id character varying(100),
    fila character varying(5) NOT NULL,
    columna integer NOT NULL,
    tipo_asiento character varying(20) NOT NULL,
    estado character varying(15) DEFAULT 'disponible'::character varying NOT NULL,
    funcion_id integer NOT NULL,
    area_category_code character varying(20) DEFAULT '0000000001'::character varying NOT NULL,
    CONSTRAINT asiento_columna_check CHECK ((columna > 0)),
    CONSTRAINT asiento_estado_check CHECK (((estado)::text = ANY (ARRAY[('disponible'::character varying)::text, ('reservado'::character varying)::text, ('vendido'::character varying)::text, ('bloqueado'::character varying)::text]))),
    CONSTRAINT asiento_tipo_asiento_check CHECK (((tipo_asiento)::text = ANY (ARRAY[('Tradicional'::character varying)::text, ('Especial'::character varying)::text, ('MACRO XE'::character varying)::text, ('VIP'::character varying)::text, ('IMAX'::character varying)::text, ('Silla de ruedas'::character varying)::text])))
);
ALTER TABLE ONLY public.asiento ALTER COLUMN asiento_id SET (pg_attver=29650320);
ALTER TABLE ONLY public.asiento ALTER COLUMN asiento_api_id SET (pg_attver=29650320);
ALTER TABLE ONLY public.asiento ALTER COLUMN fila SET (pg_attver=29650320);
ALTER TABLE ONLY public.asiento ALTER COLUMN columna SET (pg_attver=29650320);
ALTER TABLE ONLY public.asiento ALTER COLUMN tipo_asiento SET (pg_attver=29650320);
ALTER TABLE ONLY public.asiento ALTER COLUMN estado SET (pg_attver=29650320);
ALTER TABLE ONLY public.asiento ALTER COLUMN funcion_id SET (pg_attver=29650320);
ALTER TABLE ONLY public.asiento ALTER COLUMN area_category_code SET (pg_attver=29650320);


--
-- Name: TABLE asiento; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.asiento IS 'Módulo 2 · Asientos de una función específica. Generados por trigger desde ASIENTO_PLANTILLA. NO pertencen a SALA directamente, sino a la FUNCION.';


--
-- Name: COLUMN asiento.asiento_api_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.asiento.asiento_api_id IS 'Copiado desde la plantilla. Obligatorio para procesar transacciones en la API real.';


--
-- Name: COLUMN asiento.estado; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.asiento.estado IS 'disponible → reservado (al agregar al carrito) → vendido (al pagar) → disponible (al expirar carrito).';


--
-- Name: asiento_asiento_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.asiento_asiento_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: asiento_asiento_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.asiento_asiento_id_seq OWNED BY public.asiento.asiento_id;


--
-- Name: asiento_plantilla; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.asiento_plantilla (
    plantilla_id integer NOT NULL,
    asiento_api_id character varying(100),
    sala_id integer NOT NULL,
    fila character varying(5) NOT NULL,
    columna integer NOT NULL,
    tipo_asiento character varying(20) NOT NULL,
    area_category_code character varying(20),
    CONSTRAINT asiento_plantilla_columna_check CHECK ((columna > 0)),
    CONSTRAINT asiento_plantilla_tipo_asiento_check CHECK (((tipo_asiento)::text = ANY (ARRAY[('Tradicional'::character varying)::text, ('Especial'::character varying)::text, ('MACRO XE'::character varying)::text, ('VIP'::character varying)::text, ('IMAX'::character varying)::text, ('Silla de ruedas'::character varying)::text])))
);
ALTER TABLE ONLY public.asiento_plantilla ALTER COLUMN plantilla_id SET (pg_attver=29770928);
ALTER TABLE ONLY public.asiento_plantilla ALTER COLUMN asiento_api_id SET (pg_attver=29770928);
ALTER TABLE ONLY public.asiento_plantilla ALTER COLUMN sala_id SET (pg_attver=29770928);
ALTER TABLE ONLY public.asiento_plantilla ALTER COLUMN fila SET (pg_attver=29770928);
ALTER TABLE ONLY public.asiento_plantilla ALTER COLUMN columna SET (pg_attver=29770928);
ALTER TABLE ONLY public.asiento_plantilla ALTER COLUMN tipo_asiento SET (pg_attver=29770928);
ALTER TABLE ONLY public.asiento_plantilla ALTER COLUMN area_category_code SET (pg_attver=29770928);


--
-- Name: TABLE asiento_plantilla; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.asiento_plantilla IS 'Módulo 2 · Geometría real de asientos por sala. Fuente de verdad. El trigger trg_generar_asientos la lee al crear cada FUNCION.';


--
-- Name: COLUMN asiento_plantilla.asiento_api_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.asiento_plantilla.asiento_api_id IS 'Hash alfanumérico inyectado desde la API. Requerido por el servidor de Cinépolis para concretar compras reales.';


--
-- Name: COLUMN asiento_plantilla.fila; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.asiento_plantilla.fila IS 'Letra de fila (A, B, C...). Las salas NO son rectangulares: cada fila puede tener diferente número de columnas.';


--
-- Name: COLUMN asiento_plantilla.columna; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.asiento_plantilla.columna IS 'Número de columna dentro de la fila.';


--
-- Name: asiento_plantilla_plantilla_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.asiento_plantilla_plantilla_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: asiento_plantilla_plantilla_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.asiento_plantilla_plantilla_id_seq OWNED BY public.asiento_plantilla.plantilla_id;


--
-- Name: auditoria_cambio; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auditoria_cambio (
    auditoria_id bigint NOT NULL,
    usuario_admin_id integer,
    tabla_afectada character varying(100) NOT NULL,
    registro_id character varying(100) NOT NULL,
    accion character varying(20) NOT NULL,
    datos_anteriores jsonb,
    datos_nuevos jsonb,
    ip_origen inet,
    fecha_evento timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT ck_auditoria_accion CHECK (((accion)::text = ANY ((ARRAY['INSERT'::character varying, 'UPDATE'::character varying, 'DELETE'::character varying, 'LOGIN'::character varying, 'CANCELACION'::character varying, 'REEMBOLSO'::character varying])::text[])))
);
ALTER TABLE ONLY public.auditoria_cambio ALTER COLUMN auditoria_id SET (pg_attver=2083480032);
ALTER TABLE ONLY public.auditoria_cambio ALTER COLUMN usuario_admin_id SET (pg_attver=2083480032);
ALTER TABLE ONLY public.auditoria_cambio ALTER COLUMN tabla_afectada SET (pg_attver=2083480032);
ALTER TABLE ONLY public.auditoria_cambio ALTER COLUMN registro_id SET (pg_attver=2083480032);
ALTER TABLE ONLY public.auditoria_cambio ALTER COLUMN accion SET (pg_attver=2083480032);
ALTER TABLE ONLY public.auditoria_cambio ALTER COLUMN datos_anteriores SET (pg_attver=2083480032);
ALTER TABLE ONLY public.auditoria_cambio ALTER COLUMN datos_nuevos SET (pg_attver=2083480032);
ALTER TABLE ONLY public.auditoria_cambio ALTER COLUMN ip_origen SET (pg_attver=2083480032);
ALTER TABLE ONLY public.auditoria_cambio ALTER COLUMN fecha_evento SET (pg_attver=2083480032);


--
-- Name: auditoria_cambio_auditoria_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.auditoria_cambio ALTER COLUMN auditoria_id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.auditoria_cambio_auditoria_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: banner_promo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.banner_promo (
    banner_id integer NOT NULL,
    titulo character varying(150) NOT NULL,
    imagen_url character varying(500) NOT NULL,
    url_destino character varying(500) NOT NULL,
    fecha_inicio date NOT NULL,
    fecha_fin date,
    activo boolean DEFAULT true NOT NULL,
    aplica_todos boolean DEFAULT true NOT NULL
);
ALTER TABLE ONLY public.banner_promo ALTER COLUMN banner_id SET (pg_attver=29831664);
ALTER TABLE ONLY public.banner_promo ALTER COLUMN titulo SET (pg_attver=29831664);
ALTER TABLE ONLY public.banner_promo ALTER COLUMN imagen_url SET (pg_attver=29831664);
ALTER TABLE ONLY public.banner_promo ALTER COLUMN url_destino SET (pg_attver=29831664);
ALTER TABLE ONLY public.banner_promo ALTER COLUMN fecha_inicio SET (pg_attver=29831664);
ALTER TABLE ONLY public.banner_promo ALTER COLUMN fecha_fin SET (pg_attver=29831664);
ALTER TABLE ONLY public.banner_promo ALTER COLUMN activo SET (pg_attver=29831664);
ALTER TABLE ONLY public.banner_promo ALTER COLUMN aplica_todos SET (pg_attver=29831664);


--
-- Name: TABLE banner_promo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.banner_promo IS 'Módulo 8 · Banners publicitarios e inyecciones de marketing web.';


--
-- Name: COLUMN banner_promo.url_destino; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.banner_promo.url_destino IS 'Enlace profundo; suele inyectar slugs dinámicos del complejo en producción.';


--
-- Name: banner_promo_banner_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.banner_promo_banner_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: banner_promo_banner_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.banner_promo_banner_id_seq OWNED BY public.banner_promo.banner_id;


--
-- Name: banner_promo_complejo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.banner_promo_complejo (
    banner_id integer NOT NULL,
    complejo_id integer NOT NULL
);
ALTER TABLE ONLY public.banner_promo_complejo ALTER COLUMN banner_id SET (pg_attver=29882536);
ALTER TABLE ONLY public.banner_promo_complejo ALTER COLUMN complejo_id SET (pg_attver=29882536);


--
-- Name: TABLE banner_promo_complejo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.banner_promo_complejo IS 'Módulo 8 · Puente N:M para banners segmentados por región o cine.';


--
-- Name: carrito; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.carrito (
    carrito_id integer NOT NULL,
    uuid_sesion_web character varying(100),
    fecha_creacion timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    fecha_expiracion timestamp without time zone NOT NULL,
    estado character varying(15) DEFAULT 'activo'::character varying NOT NULL,
    sesion_id integer,
    socio_id integer,
    CONSTRAINT carrito_estado_check CHECK (((estado)::text = ANY (ARRAY[('activo'::character varying)::text, ('abandonado'::character varying)::text, ('convertido'::character varying)::text])))
);
ALTER TABLE ONLY public.carrito ALTER COLUMN carrito_id SET (pg_attver=29889160);
ALTER TABLE ONLY public.carrito ALTER COLUMN uuid_sesion_web SET (pg_attver=29889160);
ALTER TABLE ONLY public.carrito ALTER COLUMN fecha_creacion SET (pg_attver=29889160);
ALTER TABLE ONLY public.carrito ALTER COLUMN fecha_expiracion SET (pg_attver=29889160);
ALTER TABLE ONLY public.carrito ALTER COLUMN estado SET (pg_attver=29889160);
ALTER TABLE ONLY public.carrito ALTER COLUMN sesion_id SET (pg_attver=29889160);
ALTER TABLE ONLY public.carrito ALTER COLUMN socio_id SET (pg_attver=29889160);


--
-- Name: TABLE carrito; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.carrito IS 'Módulo 4 · Carrito pre-venta. Existe antes de la VENTA confirmada.';


--
-- Name: COLUMN carrito.uuid_sesion_web; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.carrito.uuid_sesion_web IS 'Fundamental para persistir datos y selecciones de un usuario web anónimo que aún no inicia sesión.';


--
-- Name: COLUMN carrito.fecha_expiracion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.carrito.fecha_expiracion IS '~15 minutos tras la creación. Los asientos reservados se liberan al expirar.';


--
-- Name: COLUMN carrito.estado; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.carrito.estado IS 'activo: en curso. abandonado: expirado sin pagar. convertido: generó una VENTA.';


--
-- Name: carrito_carrito_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.carrito_carrito_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: carrito_carrito_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.carrito_carrito_id_seq OWNED BY public.carrito.carrito_id;


--
-- Name: catalogo_complejo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.catalogo_complejo (
    catalogo_id integer NOT NULL,
    catalogo_nombre character varying(150) NOT NULL,
    complejo_id integer NOT NULL
);
ALTER TABLE ONLY public.catalogo_complejo ALTER COLUMN catalogo_id SET (pg_attver=29908784);
ALTER TABLE ONLY public.catalogo_complejo ALTER COLUMN catalogo_nombre SET (pg_attver=29908784);
ALTER TABLE ONLY public.catalogo_complejo ALTER COLUMN complejo_id SET (pg_attver=29908784);


--
-- Name: TABLE catalogo_complejo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.catalogo_complejo IS 'Módulo 5 · El portafolio de dulcería ligado a un cine. Permite múltiples catálogos (1:N, ej: "Halloween") por complejo si se requiere.';


--
-- Name: catalogo_complejo_catalogo_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.catalogo_complejo_catalogo_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: catalogo_complejo_catalogo_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.catalogo_complejo_catalogo_id_seq OWNED BY public.catalogo_complejo.catalogo_id;


--
-- Name: categoria_dulceria; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.categoria_dulceria (
    categoria_id integer NOT NULL,
    nombre_categoria character varying(100) NOT NULL
);
ALTER TABLE ONLY public.categoria_dulceria ALTER COLUMN categoria_id SET (pg_attver=29921000);
ALTER TABLE ONLY public.categoria_dulceria ALTER COLUMN nombre_categoria SET (pg_attver=29921000);


--
-- Name: TABLE categoria_dulceria; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.categoria_dulceria IS 'Módulo 5 · Agrupadores principales de dulcería: Combos, Alimentos, Promocionales.';


--
-- Name: categoria_dulceria_categoria_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.categoria_dulceria_categoria_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: categoria_dulceria_categoria_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.categoria_dulceria_categoria_id_seq OWNED BY public.categoria_dulceria.categoria_id;


--
-- Name: ciudad; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ciudad (
    ciudad_id integer NOT NULL,
    nombre_ciudad character varying(100) NOT NULL
);
ALTER TABLE ONLY public.ciudad ALTER COLUMN ciudad_id SET (pg_attver=29931904);
ALTER TABLE ONLY public.ciudad ALTER COLUMN nombre_ciudad SET (pg_attver=29931904);


--
-- Name: TABLE ciudad; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.ciudad IS 'Módulo 1 · Ciudades del estado de Veracruz donde opera Cinépolis. Sin tabla ESTADO (alcance = solo Veracruz).';


--
-- Name: COLUMN ciudad.ciudad_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.ciudad.ciudad_id IS 'PK autoincrementable.';


--
-- Name: ciudad_ciudad_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ciudad_ciudad_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ciudad_ciudad_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ciudad_ciudad_id_seq OWNED BY public.ciudad.ciudad_id;


--
-- Name: complejo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.complejo (
    complejo_id integer NOT NULL,
    vista_id character varying(50),
    nombre_comercial character varying(150) NOT NULL,
    tipo_complejo character varying(15) NOT NULL,
    direccion character varying(255) NOT NULL,
    codigo_postal character varying(10) NOT NULL,
    fecha_apertura date NOT NULL,
    slug character varying(100) NOT NULL,
    imagen_url character varying(500),
    ciudad_id integer NOT NULL,
    CONSTRAINT complejo_tipo_complejo_check CHECK (((tipo_complejo)::text = ANY (ARRAY[('Tradicional'::character varying)::text, ('VIP'::character varying)::text])))
);
ALTER TABLE ONLY public.complejo ALTER COLUMN complejo_id SET (pg_attver=29943104);
ALTER TABLE ONLY public.complejo ALTER COLUMN vista_id SET (pg_attver=29943104);
ALTER TABLE ONLY public.complejo ALTER COLUMN nombre_comercial SET (pg_attver=29943104);
ALTER TABLE ONLY public.complejo ALTER COLUMN tipo_complejo SET (pg_attver=29943104);
ALTER TABLE ONLY public.complejo ALTER COLUMN direccion SET (pg_attver=29943104);
ALTER TABLE ONLY public.complejo ALTER COLUMN codigo_postal SET (pg_attver=29943104);
ALTER TABLE ONLY public.complejo ALTER COLUMN fecha_apertura SET (pg_attver=29943104);
ALTER TABLE ONLY public.complejo ALTER COLUMN slug SET (pg_attver=29943104);
ALTER TABLE ONLY public.complejo ALTER COLUMN imagen_url SET (pg_attver=29943104);
ALTER TABLE ONLY public.complejo ALTER COLUMN ciudad_id SET (pg_attver=29943104);


--
-- Name: TABLE complejo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.complejo IS 'Módulo 1 · 19 complejos Cinépolis en Veracruz. Complejos VIP y Tradicional son entidades distintas aunque compartan ubicación física.';


--
-- Name: COLUMN complejo.vista_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.complejo.vista_id IS 'Llave extraída de la API (Visión). ID numérico del servidor backend. Nulable para inserciones manuales si la API no está disponible.';


--
-- Name: COLUMN complejo.tipo_complejo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.complejo.tipo_complejo IS 'Tradicional: cine estándar. VIP: sala premium con servicios adicionales.';


--
-- Name: COLUMN complejo.slug; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.complejo.slug IS 'Identificador URL amigable. Usado por el frontend web de Cinépolis (Ej: "cinepolis-la-florida-acayucan").';


--
-- Name: complejo_complejo_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.complejo_complejo_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: complejo_complejo_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.complejo_complejo_id_seq OWNED BY public.complejo.complejo_id;


--
-- Name: corte_caja; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.corte_caja (
    corte_id integer NOT NULL,
    monto_efectivo_contado numeric(10,2) NOT NULL,
    monto_reportado_sistema numeric(10,2) NOT NULL,
    diferencia numeric(10,2) GENERATED ALWAYS AS ((monto_efectivo_contado - monto_reportado_sistema)) STORED NOT NULL,
    fecha_hora_cierre timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    sesion_id integer NOT NULL
);
ALTER TABLE ONLY public.corte_caja ALTER COLUMN corte_id SET (pg_attver=29984048);
ALTER TABLE ONLY public.corte_caja ALTER COLUMN monto_efectivo_contado SET (pg_attver=29984048);
ALTER TABLE ONLY public.corte_caja ALTER COLUMN monto_reportado_sistema SET (pg_attver=29984048);
ALTER TABLE ONLY public.corte_caja ALTER COLUMN diferencia SET (pg_attver=29984048);
ALTER TABLE ONLY public.corte_caja ALTER COLUMN fecha_hora_cierre SET (pg_attver=29984048);
ALTER TABLE ONLY public.corte_caja ALTER COLUMN sesion_id SET (pg_attver=29984048);


--
-- Name: TABLE corte_caja; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.corte_caja IS 'Módulo 4 · Corte de caja al cierre de una sesión. Relación 1:1 con SESION.';


--
-- Name: COLUMN corte_caja.diferencia; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.corte_caja.diferencia IS 'Columna generada: monto_efectivo_contado − monto_reportado_sistema.';


--
-- Name: corte_caja_corte_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.corte_caja_corte_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: corte_caja_corte_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.corte_caja_corte_id_seq OWNED BY public.corte_caja.corte_id;


--
-- Name: cuenta_club; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cuenta_club (
    socio_id integer NOT NULL,
    usuario_cc character varying(100) NOT NULL,
    numero_tarjeta character varying(20) NOT NULL,
    nombre character varying(100) NOT NULL,
    apellidos character varying(150) NOT NULL,
    correo character varying(150) NOT NULL,
    telefono character varying(20),
    fecha_nacimiento date NOT NULL,
    genero character varying(30),
    codigo_postal character varying(10),
    fecha_registro date DEFAULT CURRENT_DATE NOT NULL,
    puntos_acumulados integer DEFAULT 0 NOT NULL,
    puntos_vencen_fecha date NOT NULL,
    visitas_semestre_actual integer DEFAULT 0 NOT NULL,
    semestre_actual character varying(20) NOT NULL,
    nivel_id integer NOT NULL,
    CONSTRAINT cuenta_club_genero_check CHECK (((genero)::text = ANY (ARRAY[('Hombre'::character varying)::text, ('Mujer'::character varying)::text, ('Prefiero no responder'::character varying)::text]))),
    CONSTRAINT cuenta_club_puntos_acumulados_check CHECK ((puntos_acumulados >= 0)),
    CONSTRAINT cuenta_club_visitas_semestre_actual_check CHECK ((visitas_semestre_actual >= 0))
);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN socio_id SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN usuario_cc SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN numero_tarjeta SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN nombre SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN apellidos SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN correo SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN telefono SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN fecha_nacimiento SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN genero SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN codigo_postal SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN fecha_registro SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN puntos_acumulados SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN puntos_vencen_fecha SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN visitas_semestre_actual SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN semestre_actual SET (pg_attver=30011376);
ALTER TABLE ONLY public.cuenta_club ALTER COLUMN nivel_id SET (pg_attver=30011376);


--
-- Name: TABLE cuenta_club; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.cuenta_club IS 'Módulo 7 · Cuentas del Club Cinépolis.';


--
-- Name: COLUMN cuenta_club.apellidos; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.cuenta_club.apellidos IS 'Unificado paterno+materno en un campo, como aparece en el formulario web.';


--
-- Name: COLUMN cuenta_club.puntos_acumulados; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.cuenta_club.puntos_acumulados IS 'Campo CACHÉ. La fuente de verdad es DETALLE_PUNTOS. Actualizado por trigger trg_update_puntos_cache.';


--
-- Name: COLUMN cuenta_club.semestre_actual; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.cuenta_club.semestre_actual IS 'Formato: "2026-S1" = Enero-Junio 2026 · "2026-S2" = Julio-Diciembre 2026.';


--
-- Name: cuenta_club_socio_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.cuenta_club ALTER COLUMN socio_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.cuenta_club_socio_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: detalle_carrito; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.detalle_carrito (
    detalle_carrito_id integer NOT NULL,
    carrito_id integer NOT NULL,
    tipo_item character varying(10) NOT NULL,
    cantidad integer NOT NULL,
    precio_unitario numeric(8,2) NOT NULL,
    asiento_id integer,
    producto_id integer,
    promocion_id integer,
    tipo_boleto_id integer,
    CONSTRAINT ck_detalle_carrito_arco_exclusivo CHECK (((((tipo_item)::text = 'boleto'::text) AND (asiento_id IS NOT NULL) AND (producto_id IS NULL)) OR (((tipo_item)::text = 'producto'::text) AND (producto_id IS NOT NULL) AND (asiento_id IS NULL)))),
    CONSTRAINT detalle_carrito_cantidad_check CHECK ((cantidad > 0)),
    CONSTRAINT detalle_carrito_precio_unitario_check CHECK ((precio_unitario >= (0)::numeric)),
    CONSTRAINT detalle_carrito_tipo_item_check CHECK (((tipo_item)::text = ANY (ARRAY[('boleto'::character varying)::text, ('producto'::character varying)::text])))
);
ALTER TABLE ONLY public.detalle_carrito ALTER COLUMN detalle_carrito_id SET (pg_attver=30068032);
ALTER TABLE ONLY public.detalle_carrito ALTER COLUMN carrito_id SET (pg_attver=30068032);
ALTER TABLE ONLY public.detalle_carrito ALTER COLUMN tipo_item SET (pg_attver=30068032);
ALTER TABLE ONLY public.detalle_carrito ALTER COLUMN cantidad SET (pg_attver=30068032);
ALTER TABLE ONLY public.detalle_carrito ALTER COLUMN precio_unitario SET (pg_attver=30068032);
ALTER TABLE ONLY public.detalle_carrito ALTER COLUMN asiento_id SET (pg_attver=30068032);
ALTER TABLE ONLY public.detalle_carrito ALTER COLUMN producto_id SET (pg_attver=30068032);
ALTER TABLE ONLY public.detalle_carrito ALTER COLUMN promocion_id SET (pg_attver=30068032);
ALTER TABLE ONLY public.detalle_carrito ALTER COLUMN tipo_boleto_id SET (pg_attver=30068032);


--
-- Name: TABLE detalle_carrito; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.detalle_carrito IS 'Módulo 4 · Ítems pre-venta. Mantiene el arco exclusivo para asegurar que el registro apunte o a un asiento o a unas palomitas, nunca a ambos.';


--
-- Name: detalle_carrito_detalle_carrito_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.detalle_carrito_detalle_carrito_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: detalle_carrito_detalle_carrito_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.detalle_carrito_detalle_carrito_id_seq OWNED BY public.detalle_carrito.detalle_carrito_id;


--
-- Name: detalle_catalogo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.detalle_catalogo (
    detalle_id integer NOT NULL,
    precio_actual numeric(8,2) NOT NULL,
    disponibilidad boolean DEFAULT true NOT NULL,
    catalogo_id integer NOT NULL,
    producto_id integer NOT NULL,
    CONSTRAINT detalle_catalogo_precio_actual_check CHECK ((precio_actual >= (0)::numeric))
);
ALTER TABLE ONLY public.detalle_catalogo ALTER COLUMN detalle_id SET (pg_attver=30129960);
ALTER TABLE ONLY public.detalle_catalogo ALTER COLUMN precio_actual SET (pg_attver=30129960);
ALTER TABLE ONLY public.detalle_catalogo ALTER COLUMN disponibilidad SET (pg_attver=30129960);
ALTER TABLE ONLY public.detalle_catalogo ALTER COLUMN catalogo_id SET (pg_attver=30129960);
ALTER TABLE ONLY public.detalle_catalogo ALTER COLUMN producto_id SET (pg_attver=30129960);


--
-- Name: TABLE detalle_catalogo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.detalle_catalogo IS 'Módulo 5 · Configuración local de precio y stock para un producto en un cine específico.';


--
-- Name: COLUMN detalle_catalogo.precio_actual; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.detalle_catalogo.precio_actual IS 'Precio vigente (en MXN) para ese complejo local.';


--
-- Name: detalle_catalogo_detalle_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.detalle_catalogo_detalle_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: detalle_catalogo_detalle_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.detalle_catalogo_detalle_id_seq OWNED BY public.detalle_catalogo.detalle_id;


--
-- Name: detalle_personalizacion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.detalle_personalizacion (
    personalizacion_id integer NOT NULL,
    detalle_carrito_id integer NOT NULL,
    opcion_id integer NOT NULL,
    cantidad integer DEFAULT 1 NOT NULL,
    porcentaje numeric(5,2),
    CONSTRAINT detalle_personalizacion_cantidad_check CHECK ((cantidad > 0)),
    CONSTRAINT detalle_personalizacion_porcentaje_check CHECK (((porcentaje > (0)::numeric) AND (porcentaje <= (100)::numeric)))
);
ALTER TABLE ONLY public.detalle_personalizacion ALTER COLUMN personalizacion_id SET (pg_attver=30147336);
ALTER TABLE ONLY public.detalle_personalizacion ALTER COLUMN detalle_carrito_id SET (pg_attver=30147336);
ALTER TABLE ONLY public.detalle_personalizacion ALTER COLUMN opcion_id SET (pg_attver=30147336);
ALTER TABLE ONLY public.detalle_personalizacion ALTER COLUMN cantidad SET (pg_attver=30147336);
ALTER TABLE ONLY public.detalle_personalizacion ALTER COLUMN porcentaje SET (pg_attver=30147336);


--
-- Name: TABLE detalle_personalizacion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.detalle_personalizacion IS 'Módulo 5 (Motor Vision) · Captura las elecciones del usuario en el carrito web (Ej: Eligió la opción de sabor Caramelo).';


--
-- Name: COLUMN detalle_personalizacion.cantidad; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.detalle_personalizacion.cantidad IS 'Cuántas "porciones" de esta opción se aplicaron.';


--
-- Name: COLUMN detalle_personalizacion.porcentaje; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.detalle_personalizacion.porcentaje IS 'Distribución porcentual de la opción elegida (Ej. 50% Caramelo, 50% Mantequilla) para recrear gráficas frontend.';


--
-- Name: detalle_personalizacion_personalizacion_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.detalle_personalizacion_personalizacion_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: detalle_personalizacion_personalizacion_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.detalle_personalizacion_personalizacion_id_seq OWNED BY public.detalle_personalizacion.personalizacion_id;


--
-- Name: detalle_puntos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.detalle_puntos (
    detalle_puntos_id integer NOT NULL,
    fecha_movimiento timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    tipo_movimiento character varying(15) NOT NULL,
    cantidad_puntos numeric(10,2) NOT NULL,
    descripcion_movimiento character varying(200),
    socio_id integer NOT NULL,
    venta_id integer,
    CONSTRAINT detalle_puntos_tipo_movimiento_check CHECK (((tipo_movimiento)::text = ANY (ARRAY[('acumulacion'::character varying)::text, ('canje'::character varying)::text, ('vencimiento'::character varying)::text])))
);
ALTER TABLE ONLY public.detalle_puntos ALTER COLUMN detalle_puntos_id SET (pg_attver=30166512);
ALTER TABLE ONLY public.detalle_puntos ALTER COLUMN fecha_movimiento SET (pg_attver=30166512);
ALTER TABLE ONLY public.detalle_puntos ALTER COLUMN tipo_movimiento SET (pg_attver=30166512);
ALTER TABLE ONLY public.detalle_puntos ALTER COLUMN cantidad_puntos SET (pg_attver=30166512);
ALTER TABLE ONLY public.detalle_puntos ALTER COLUMN descripcion_movimiento SET (pg_attver=30166512);
ALTER TABLE ONLY public.detalle_puntos ALTER COLUMN socio_id SET (pg_attver=30166512);
ALTER TABLE ONLY public.detalle_puntos ALTER COLUMN venta_id SET (pg_attver=30166512);


--
-- Name: TABLE detalle_puntos; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.detalle_puntos IS 'Módulo 7 · Libro mayor de transacciones del Club Cinépolis.';


--
-- Name: COLUMN detalle_puntos.cantidad_puntos; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.detalle_puntos.cantidad_puntos IS 'Convención contable: Acumulación y vencimiento (positivos); canje de compra (negativo).';


--
-- Name: COLUMN detalle_puntos.descripcion_movimiento; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.detalle_puntos.descripcion_movimiento IS 'Ej: "Vcombo Crepa Pareja Control". NULL para canjes directos.';


--
-- Name: detalle_puntos_detalle_puntos_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.detalle_puntos_detalle_puntos_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: detalle_puntos_detalle_puntos_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.detalle_puntos_detalle_puntos_id_seq OWNED BY public.detalle_puntos.detalle_puntos_id;


--
-- Name: detalle_venta_boleto; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.detalle_venta_boleto (
    detalle_venta_boleto_id integer NOT NULL,
    tipo_boleto_id integer NOT NULL,
    precio_unitario numeric(8,2) NOT NULL,
    venta_id integer NOT NULL,
    asiento_id integer NOT NULL,
    estado character varying(20) DEFAULT 'activo'::character varying NOT NULL,
    CONSTRAINT ck_detalle_venta_boleto_estado CHECK (((estado)::text = ANY ((ARRAY['activo'::character varying, 'cancelado'::character varying])::text[]))),
    CONSTRAINT detalle_venta_boleto_precio_unitario_check CHECK ((precio_unitario >= (0)::numeric))
);
ALTER TABLE ONLY public.detalle_venta_boleto ALTER COLUMN detalle_venta_boleto_id SET (pg_attver=30185616);
ALTER TABLE ONLY public.detalle_venta_boleto ALTER COLUMN tipo_boleto_id SET (pg_attver=30185616);
ALTER TABLE ONLY public.detalle_venta_boleto ALTER COLUMN precio_unitario SET (pg_attver=30185616);
ALTER TABLE ONLY public.detalle_venta_boleto ALTER COLUMN venta_id SET (pg_attver=30185616);
ALTER TABLE ONLY public.detalle_venta_boleto ALTER COLUMN asiento_id SET (pg_attver=30185616);
ALTER TABLE ONLY public.detalle_venta_boleto ALTER COLUMN estado SET (pg_attver=2083566216);


--
-- Name: TABLE detalle_venta_boleto; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.detalle_venta_boleto IS 'Módulo 4 · Boletos confirmados. UNIQUE asiento_id garantiza relación 1:1 con la butaca.';


--
-- Name: COLUMN detalle_venta_boleto.precio_unitario; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.detalle_venta_boleto.precio_unitario IS 'Snapshot económico al momento del cobro (inmune a futuras inflaciones).';


--
-- Name: detalle_venta_boleto_detalle_venta_boleto_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.detalle_venta_boleto_detalle_venta_boleto_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: detalle_venta_boleto_detalle_venta_boleto_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.detalle_venta_boleto_detalle_venta_boleto_id_seq OWNED BY public.detalle_venta_boleto.detalle_venta_boleto_id;


--
-- Name: detalle_venta_producto; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.detalle_venta_producto (
    detalle_producto_id integer NOT NULL,
    cantidad integer NOT NULL,
    precio_unitario numeric(8,2) NOT NULL,
    venta_id integer NOT NULL,
    producto_id integer NOT NULL,
    detalle_catalogo_id integer,
    CONSTRAINT detalle_venta_producto_cantidad_check CHECK ((cantidad > 0)),
    CONSTRAINT detalle_venta_producto_precio_unitario_check CHECK ((precio_unitario >= (0)::numeric))
);
ALTER TABLE ONLY public.detalle_venta_producto ALTER COLUMN detalle_producto_id SET (pg_attver=30202344);
ALTER TABLE ONLY public.detalle_venta_producto ALTER COLUMN cantidad SET (pg_attver=30202344);
ALTER TABLE ONLY public.detalle_venta_producto ALTER COLUMN precio_unitario SET (pg_attver=30202344);
ALTER TABLE ONLY public.detalle_venta_producto ALTER COLUMN venta_id SET (pg_attver=30202344);
ALTER TABLE ONLY public.detalle_venta_producto ALTER COLUMN producto_id SET (pg_attver=30202344);
ALTER TABLE ONLY public.detalle_venta_producto ALTER COLUMN detalle_catalogo_id SET (pg_attver=2083643112);


--
-- Name: TABLE detalle_venta_producto; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.detalle_venta_producto IS 'Módulo 4 · Contenido consolidado de dulcería en una orden de venta.';


--
-- Name: detalle_venta_producto_detalle_producto_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.detalle_venta_producto_detalle_producto_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: detalle_venta_producto_detalle_producto_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.detalle_venta_producto_detalle_producto_id_seq OWNED BY public.detalle_venta_producto.detalle_producto_id;


--
-- Name: detalle_venta_promocion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.detalle_venta_promocion (
    detalle_venta_promocion_id integer NOT NULL,
    cantidad integer NOT NULL,
    promocion_id integer NOT NULL,
    venta_id integer NOT NULL,
    CONSTRAINT detalle_venta_promocion_cantidad_check CHECK ((cantidad > 0))
);
ALTER TABLE ONLY public.detalle_venta_promocion ALTER COLUMN detalle_venta_promocion_id SET (pg_attver=30221280);
ALTER TABLE ONLY public.detalle_venta_promocion ALTER COLUMN cantidad SET (pg_attver=30221280);
ALTER TABLE ONLY public.detalle_venta_promocion ALTER COLUMN promocion_id SET (pg_attver=30221280);
ALTER TABLE ONLY public.detalle_venta_promocion ALTER COLUMN venta_id SET (pg_attver=30221280);


--
-- Name: TABLE detalle_venta_promocion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.detalle_venta_promocion IS 'Módulo 4 · Registro de descuentos y promociones aplicados a la venta final.';


--
-- Name: detalle_venta_promocion_detalle_venta_promocion_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.detalle_venta_promocion_detalle_venta_promocion_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: detalle_venta_promocion_detalle_venta_promocion_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.detalle_venta_promocion_detalle_venta_promocion_id_seq OWNED BY public.detalle_venta_promocion.detalle_venta_promocion_id;


--
-- Name: disponibilidad_modificador; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.disponibilidad_modificador (
    disp_id integer NOT NULL,
    opcion_id integer NOT NULL,
    catalogo_id integer NOT NULL,
    activo boolean DEFAULT true NOT NULL,
    precio_extra numeric(10,2) DEFAULT 0.00 NOT NULL,
    actualizado_en timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.disponibilidad_modificador ALTER COLUMN disp_id SET (pg_attver=30236344);
ALTER TABLE ONLY public.disponibilidad_modificador ALTER COLUMN opcion_id SET (pg_attver=30236344);
ALTER TABLE ONLY public.disponibilidad_modificador ALTER COLUMN catalogo_id SET (pg_attver=30236344);
ALTER TABLE ONLY public.disponibilidad_modificador ALTER COLUMN activo SET (pg_attver=30236344);
ALTER TABLE ONLY public.disponibilidad_modificador ALTER COLUMN precio_extra SET (pg_attver=30236344);
ALTER TABLE ONLY public.disponibilidad_modificador ALTER COLUMN actualizado_en SET (pg_attver=30236344);


--
-- Name: disponibilidad_modificador_disp_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.disponibilidad_modificador_disp_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: disponibilidad_modificador_disp_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.disponibilidad_modificador_disp_id_seq OWNED BY public.disponibilidad_modificador.disp_id;


--
-- Name: empleado; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.empleado (
    empleado_id integer NOT NULL,
    nombre character varying(100) NOT NULL,
    apellido_paterno character varying(100) NOT NULL,
    apellido_materno character varying(100),
    telefono character varying(20),
    salario numeric(10,2) NOT NULL,
    fecha_nacimiento date NOT NULL,
    estatus character varying(10) NOT NULL,
    fecha_contratacion date NOT NULL,
    correo character varying(150),
    complejo_id integer NOT NULL,
    rol_id integer NOT NULL,
    CONSTRAINT empleado_estatus_check CHECK (((estatus)::text = ANY (ARRAY[('activo'::character varying)::text, ('inactivo'::character varying)::text, ('baja'::character varying)::text]))),
    CONSTRAINT empleado_salario_check CHECK ((salario >= (0)::numeric))
);
ALTER TABLE ONLY public.empleado ALTER COLUMN empleado_id SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN nombre SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN apellido_paterno SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN apellido_materno SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN telefono SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN salario SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN fecha_nacimiento SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN estatus SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN fecha_contratacion SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN correo SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN complejo_id SET (pg_attver=30267648);
ALTER TABLE ONLY public.empleado ALTER COLUMN rol_id SET (pg_attver=30267648);


--
-- Name: TABLE empleado; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.empleado IS 'Módulo 6 · Personal de los complejos Cinépolis.';


--
-- Name: empleado_empleado_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.empleado_empleado_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: empleado_empleado_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.empleado_empleado_id_seq OWNED BY public.empleado.empleado_id;


--
-- Name: folio; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.folio (
    folio_id integer NOT NULL,
    codigo character varying(100) NOT NULL,
    tipo_folio character varying(20) NOT NULL,
    tipo_uso character varying(10) NOT NULL,
    estado character varying(10) DEFAULT 'activo'::character varying NOT NULL,
    venta_id integer,
    socio_id integer,
    CONSTRAINT folio_estado_check CHECK (((estado)::text = ANY (ARRAY[('activo'::character varying)::text, ('usado'::character varying)::text, ('vencido'::character varying)::text]))),
    CONSTRAINT folio_tipo_folio_check CHECK (((tipo_folio)::text = ANY (ARRAY[('Corporativo'::character varying)::text, ('Mastercard2x1'::character varying)::text, ('Cinepass'::character varying)::text, ('Promocional'::character varying)::text]))),
    CONSTRAINT folio_tipo_uso_check CHECK (((tipo_uso)::text = ANY (ARRAY[('boletos'::character varying)::text, ('alimentos'::character varying)::text])))
);
ALTER TABLE ONLY public.folio ALTER COLUMN folio_id SET (pg_attver=30291776);
ALTER TABLE ONLY public.folio ALTER COLUMN codigo SET (pg_attver=30291776);
ALTER TABLE ONLY public.folio ALTER COLUMN tipo_folio SET (pg_attver=30291776);
ALTER TABLE ONLY public.folio ALTER COLUMN tipo_uso SET (pg_attver=30291776);
ALTER TABLE ONLY public.folio ALTER COLUMN estado SET (pg_attver=30291776);
ALTER TABLE ONLY public.folio ALTER COLUMN venta_id SET (pg_attver=30291776);
ALTER TABLE ONLY public.folio ALTER COLUMN socio_id SET (pg_attver=30291776);


--
-- Name: TABLE folio; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.folio IS 'Módulo 4 · Folios de beneficio externo. Actúan como moneda de cambio.';


--
-- Name: COLUMN folio.venta_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.folio.venta_id IS 'NULL hasta que el folio se consuma en una venta real.';


--
-- Name: folio_folio_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.folio_folio_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: folio_folio_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.folio_folio_id_seq OWNED BY public.folio.folio_id;


--
-- Name: formato_sala; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.formato_sala (
    formato_id integer NOT NULL,
    nombre_formato character varying(50) NOT NULL,
    descripcion text,
    es_proyeccion boolean NOT NULL
);
ALTER TABLE ONLY public.formato_sala ALTER COLUMN formato_id SET (pg_attver=30316664);
ALTER TABLE ONLY public.formato_sala ALTER COLUMN nombre_formato SET (pg_attver=30316664);
ALTER TABLE ONLY public.formato_sala ALTER COLUMN descripcion SET (pg_attver=30316664);
ALTER TABLE ONLY public.formato_sala ALTER COLUMN es_proyeccion SET (pg_attver=30316664);


--
-- Name: TABLE formato_sala; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.formato_sala IS 'Módulo 2 · Formatos de sala: proyección (2D, 3D) e infraestructura (MACRO XE, IMAX, VIP, Junior, 4DX).';


--
-- Name: COLUMN formato_sala.es_proyeccion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.formato_sala.es_proyeccion IS 'TRUE = tipo de proyección (2D, 3D). FALSE = infraestructura de sala. Solo los TRUE pueden usarse en SALA_FORMATO_SALA.';


--
-- Name: formato_sala_formato_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.formato_sala_formato_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: formato_sala_formato_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.formato_sala_formato_id_seq OWNED BY public.formato_sala.formato_id;


--
-- Name: funcion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.funcion (
    funcion_id integer NOT NULL,
    fecha_funcion date NOT NULL,
    hora_inicio time without time zone NOT NULL,
    hora_termino time without time zone NOT NULL,
    idioma character varying(15) NOT NULL,
    es_preventa boolean DEFAULT false NOT NULL,
    formato_id integer NOT NULL,
    sala_id integer NOT NULL,
    pelicula_id integer NOT NULL,
    activa boolean DEFAULT true NOT NULL,
    CONSTRAINT funcion_idioma_check CHECK (((idioma)::text = ANY (ARRAY[('Español'::character varying)::text, ('Subtitulada'::character varying)::text, ('Doblada'::character varying)::text])))
);
ALTER TABLE ONLY public.funcion ALTER COLUMN funcion_id SET (pg_attver=30343672);
ALTER TABLE ONLY public.funcion ALTER COLUMN fecha_funcion SET (pg_attver=30343672);
ALTER TABLE ONLY public.funcion ALTER COLUMN hora_inicio SET (pg_attver=30343672);
ALTER TABLE ONLY public.funcion ALTER COLUMN hora_termino SET (pg_attver=30343672);
ALTER TABLE ONLY public.funcion ALTER COLUMN idioma SET (pg_attver=30343672);
ALTER TABLE ONLY public.funcion ALTER COLUMN es_preventa SET (pg_attver=30343672);
ALTER TABLE ONLY public.funcion ALTER COLUMN formato_id SET (pg_attver=30343672);
ALTER TABLE ONLY public.funcion ALTER COLUMN sala_id SET (pg_attver=30343672);
ALTER TABLE ONLY public.funcion ALTER COLUMN pelicula_id SET (pg_attver=30343672);
ALTER TABLE ONLY public.funcion ALTER COLUMN activa SET (pg_attver=30343672);


--
-- Name: TABLE funcion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.funcion IS 'Módulo 3 · Programación de funciones. Al INSERT el trigger trg_generar_asientos crea automáticamente los registros en ASIENTO desde ASIENTO_PLANTILLA.';


--
-- Name: funcion_funcion_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.funcion_funcion_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: funcion_funcion_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.funcion_funcion_id_seq OWNED BY public.funcion.funcion_id;


--
-- Name: garantia_reclamo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.garantia_reclamo (
    reclamo_id integer NOT NULL,
    nombre_reclamante character varying(150) NOT NULL,
    correo character varying(150) NOT NULL,
    motivo text NOT NULL,
    fecha_reclamo timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    estado_reclamo character varying(15) DEFAULT 'pendiente'::character varying NOT NULL,
    venta_id integer,
    pelicula_id integer NOT NULL,
    complejo_id integer NOT NULL,
    CONSTRAINT garantia_reclamo_estado_reclamo_check CHECK (((estado_reclamo)::text = ANY (ARRAY[('pendiente'::character varying)::text, ('aprobado'::character varying)::text, ('rechazado'::character varying)::text])))
);
ALTER TABLE ONLY public.garantia_reclamo ALTER COLUMN reclamo_id SET (pg_attver=30372136);
ALTER TABLE ONLY public.garantia_reclamo ALTER COLUMN nombre_reclamante SET (pg_attver=30372136);
ALTER TABLE ONLY public.garantia_reclamo ALTER COLUMN correo SET (pg_attver=30372136);
ALTER TABLE ONLY public.garantia_reclamo ALTER COLUMN motivo SET (pg_attver=30372136);
ALTER TABLE ONLY public.garantia_reclamo ALTER COLUMN fecha_reclamo SET (pg_attver=30372136);
ALTER TABLE ONLY public.garantia_reclamo ALTER COLUMN estado_reclamo SET (pg_attver=30372136);
ALTER TABLE ONLY public.garantia_reclamo ALTER COLUMN venta_id SET (pg_attver=30372136);
ALTER TABLE ONLY public.garantia_reclamo ALTER COLUMN pelicula_id SET (pg_attver=30372136);
ALTER TABLE ONLY public.garantia_reclamo ALTER COLUMN complejo_id SET (pg_attver=30372136);


--
-- Name: TABLE garantia_reclamo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.garantia_reclamo IS 'Módulo 7 · Reclamaciones de garantía de satisfacción. Solo aplica para películas con categoria="Garantia Cinepolis".';


--
-- Name: COLUMN garantia_reclamo.venta_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.garantia_reclamo.venta_id IS 'NULL si el reclamante exige la garantía en taquilla sin el ticket físico en mano.';


--
-- Name: garantia_reclamo_reclamo_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.garantia_reclamo_reclamo_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: garantia_reclamo_reclamo_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.garantia_reclamo_reclamo_id_seq OWNED BY public.garantia_reclamo.reclamo_id;


--
-- Name: historial_producto; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.historial_producto (
    historial_id integer NOT NULL,
    fecha_cambio timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    precio_nuevo numeric(8,2) NOT NULL,
    precio_anterior numeric(8,2) NOT NULL,
    detalle_id integer NOT NULL,
    CONSTRAINT historial_producto_precio_anterior_check CHECK ((precio_anterior >= (0)::numeric)),
    CONSTRAINT historial_producto_precio_nuevo_check CHECK ((precio_nuevo >= (0)::numeric))
);
ALTER TABLE ONLY public.historial_producto ALTER COLUMN historial_id SET (pg_attver=30402736);
ALTER TABLE ONLY public.historial_producto ALTER COLUMN fecha_cambio SET (pg_attver=30402736);
ALTER TABLE ONLY public.historial_producto ALTER COLUMN precio_nuevo SET (pg_attver=30402736);
ALTER TABLE ONLY public.historial_producto ALTER COLUMN precio_anterior SET (pg_attver=30402736);
ALTER TABLE ONLY public.historial_producto ALTER COLUMN detalle_id SET (pg_attver=30402736);


--
-- Name: TABLE historial_producto; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.historial_producto IS 'Módulo 5 · Registro de inflación/cambios de precio a lo largo del tiempo.';


--
-- Name: historial_producto_historial_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.historial_producto_historial_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: historial_producto_historial_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.historial_producto_historial_id_seq OWNED BY public.historial_producto.historial_id;


--
-- Name: modificador_opcion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.modificador_opcion (
    opcion_id integer NOT NULL,
    regla_id integer NOT NULL,
    api_id_opcion character varying(50) NOT NULL,
    nombre_opcion character varying(100) NOT NULL,
    precio_adicional numeric(8,2) DEFAULT 0 NOT NULL,
    imagen_url text,
    es_default boolean DEFAULT false,
    CONSTRAINT modificador_opcion_precio_adicional_check CHECK ((precio_adicional >= (0)::numeric))
);
ALTER TABLE ONLY public.modificador_opcion ALTER COLUMN opcion_id SET (pg_attver=30432224);
ALTER TABLE ONLY public.modificador_opcion ALTER COLUMN regla_id SET (pg_attver=30432224);
ALTER TABLE ONLY public.modificador_opcion ALTER COLUMN api_id_opcion SET (pg_attver=30432224);
ALTER TABLE ONLY public.modificador_opcion ALTER COLUMN nombre_opcion SET (pg_attver=30432224);
ALTER TABLE ONLY public.modificador_opcion ALTER COLUMN precio_adicional SET (pg_attver=30432224);
ALTER TABLE ONLY public.modificador_opcion ALTER COLUMN imagen_url SET (pg_attver=30432224);
ALTER TABLE ONLY public.modificador_opcion ALTER COLUMN es_default SET (pg_attver=30432224);


--
-- Name: TABLE modificador_opcion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.modificador_opcion IS 'Módulo 5 (Motor Vision) · Opciones seleccionables dentro de una regla. Funciona como la "tabla periódica de sabores".';


--
-- Name: COLUMN modificador_opcion.api_id_opcion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.modificador_opcion.api_id_opcion IS 'El ID del producto secundario (Ej: "16560" para sabor caramelo).';


--
-- Name: modificador_opcion_opcion_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.modificador_opcion_opcion_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: modificador_opcion_opcion_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.modificador_opcion_opcion_id_seq OWNED BY public.modificador_opcion.opcion_id;


--
-- Name: modificador_regla; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.modificador_regla (
    regla_id integer NOT NULL,
    producto_id integer NOT NULL,
    titulo_regla character varying(150) NOT NULL,
    tipo_modificador character varying(50) NOT NULL,
    min_items integer DEFAULT 0 NOT NULL,
    max_items integer DEFAULT 1 NOT NULL,
    grupo_titulo text,
    grupo_orden integer DEFAULT 0,
    CONSTRAINT ck_modificador_rango CHECK ((min_items <= max_items)),
    CONSTRAINT ck_tipo_modificador CHECK (((tipo_modificador)::text = ANY (ARRAY[('flavor'::character varying)::text, ('size'::character varying)::text, ('extra'::character varying)::text, ('ingredient'::character varying)::text, ('popcorn'::character varying)::text, ('compound'::character varying)::text])))
);
ALTER TABLE ONLY public.modificador_regla ALTER COLUMN regla_id SET (pg_attver=30472184);
ALTER TABLE ONLY public.modificador_regla ALTER COLUMN producto_id SET (pg_attver=30472184);
ALTER TABLE ONLY public.modificador_regla ALTER COLUMN titulo_regla SET (pg_attver=30472184);
ALTER TABLE ONLY public.modificador_regla ALTER COLUMN tipo_modificador SET (pg_attver=30472184);
ALTER TABLE ONLY public.modificador_regla ALTER COLUMN min_items SET (pg_attver=30472184);
ALTER TABLE ONLY public.modificador_regla ALTER COLUMN max_items SET (pg_attver=30472184);
ALTER TABLE ONLY public.modificador_regla ALTER COLUMN grupo_titulo SET (pg_attver=30472184);
ALTER TABLE ONLY public.modificador_regla ALTER COLUMN grupo_orden SET (pg_attver=30472184);


--
-- Name: TABLE modificador_regla; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.modificador_regla IS 'Módulo 5 (Motor Vision) · Define las limitantes dinámicas de personalización descubiertas en la red.';


--
-- Name: COLUMN modificador_regla.titulo_regla; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.modificador_regla.titulo_regla IS 'Texto visible (Ej: "ELIGE DE 1 A 4 SABORES").';


--
-- Name: COLUMN modificador_regla.tipo_modificador; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.modificador_regla.tipo_modificador IS 'Ej: "flavor" (Sabor), "size" (Tamaño), "extra" (Adicionales). Validado con CHECK.';


--
-- Name: CONSTRAINT ck_modificador_rango ON modificador_regla; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON CONSTRAINT ck_modificador_rango ON public.modificador_regla IS 'Evita configuraciones absurdas donde el mínimo supere al máximo permitido.';


--
-- Name: modificador_regla_regla_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.modificador_regla_regla_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: modificador_regla_regla_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.modificador_regla_regla_id_seq OWNED BY public.modificador_regla.regla_id;


--
-- Name: nivel_club; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.nivel_club (
    nivel_id integer NOT NULL,
    nombre_nivel character varying(50) NOT NULL,
    visitas_min_semestre integer NOT NULL,
    visitas_max_semestre integer,
    porcentaje_acumulacion_puntos numeric(5,2) NOT NULL,
    descripcion_beneficios text,
    CONSTRAINT ck_nivel_visitas CHECK (((visitas_max_semestre IS NULL) OR (visitas_max_semestre >= visitas_min_semestre))),
    CONSTRAINT nivel_club_porcentaje_acumulacion_puntos_check CHECK ((porcentaje_acumulacion_puntos > (0)::numeric)),
    CONSTRAINT nivel_club_visitas_min_semestre_check CHECK ((visitas_min_semestre >= 0))
);
ALTER TABLE ONLY public.nivel_club ALTER COLUMN nivel_id SET (pg_attver=30508792);
ALTER TABLE ONLY public.nivel_club ALTER COLUMN nombre_nivel SET (pg_attver=30508792);
ALTER TABLE ONLY public.nivel_club ALTER COLUMN visitas_min_semestre SET (pg_attver=30508792);
ALTER TABLE ONLY public.nivel_club ALTER COLUMN visitas_max_semestre SET (pg_attver=30508792);
ALTER TABLE ONLY public.nivel_club ALTER COLUMN porcentaje_acumulacion_puntos SET (pg_attver=30508792);
ALTER TABLE ONLY public.nivel_club ALTER COLUMN descripcion_beneficios SET (pg_attver=30508792);


--
-- Name: TABLE nivel_club; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.nivel_club IS 'Módulo 7 · Niveles del Club Cinépolis: Fan, Fanático, Súper Fanático.';


--
-- Name: COLUMN nivel_club.visitas_max_semestre; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.nivel_club.visitas_max_semestre IS 'NULL para Súper Fanático (sin límite superior).';


--
-- Name: COLUMN nivel_club.porcentaje_acumulacion_puntos; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.nivel_club.porcentaje_acumulacion_puntos IS 'Porcentaje del gasto que se convierte en puntos.';


--
-- Name: CONSTRAINT ck_nivel_visitas ON nivel_club; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON CONSTRAINT ck_nivel_visitas ON public.nivel_club IS 'Valida que el techo del rango sea mayor o igual al piso (QA Fix).';


--
-- Name: nivel_club_nivel_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.nivel_club_nivel_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: nivel_club_nivel_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.nivel_club_nivel_id_seq OWNED BY public.nivel_club.nivel_id;


--
-- Name: otp_verificacion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.otp_verificacion (
    otp_id integer NOT NULL,
    correo character varying(150) NOT NULL,
    codigo character varying(6) NOT NULL,
    intentos integer DEFAULT 0 NOT NULL,
    expiracion timestamp without time zone NOT NULL,
    usado boolean DEFAULT false NOT NULL,
    CONSTRAINT otp_verificacion_intentos_check CHECK (((intentos >= 0) AND (intentos <= 3)))
);
ALTER TABLE ONLY public.otp_verificacion ALTER COLUMN otp_id SET (pg_attver=30535456);
ALTER TABLE ONLY public.otp_verificacion ALTER COLUMN correo SET (pg_attver=30535456);
ALTER TABLE ONLY public.otp_verificacion ALTER COLUMN codigo SET (pg_attver=30535456);
ALTER TABLE ONLY public.otp_verificacion ALTER COLUMN intentos SET (pg_attver=30535456);
ALTER TABLE ONLY public.otp_verificacion ALTER COLUMN expiracion SET (pg_attver=30535456);
ALTER TABLE ONLY public.otp_verificacion ALTER COLUMN usado SET (pg_attver=30535456);


--
-- Name: TABLE otp_verificacion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.otp_verificacion IS 'Módulo 8 · Códigos One-Time Password para validación sin contraseñas estáticas.';


--
-- Name: COLUMN otp_verificacion.intentos; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.otp_verificacion.intentos IS 'Máximo 3 intentos. Bloqueo automático para evitar fuerza bruta.';


--
-- Name: COLUMN otp_verificacion.expiracion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.otp_verificacion.expiracion IS 'TTL de ~2 minutos recomendado tras la emisión.';


--
-- Name: otp_verificacion_otp_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.otp_verificacion_otp_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: otp_verificacion_otp_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.otp_verificacion_otp_id_seq OWNED BY public.otp_verificacion.otp_id;


--
-- Name: pago; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pago (
    pago_id integer NOT NULL,
    venta_id integer NOT NULL,
    proveedor character varying(50) NOT NULL,
    referencia_proveedor character varying(150),
    idempotency_key character varying(100),
    monto numeric(10,2) NOT NULL,
    moneda character varying(3) DEFAULT 'MXN'::character varying NOT NULL,
    estado character varying(25) DEFAULT 'pendiente'::character varying NOT NULL,
    fecha_pago timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    fecha_conciliacion timestamp without time zone,
    respuesta_proveedor jsonb,
    CONSTRAINT ck_pago_estado CHECK (((estado)::text = ANY ((ARRAY['pendiente'::character varying, 'autorizado'::character varying, 'aprobado'::character varying, 'rechazado'::character varying, 'cancelado'::character varying, 'reembolsado'::character varying])::text[]))),
    CONSTRAINT pago_monto_check CHECK ((monto >= (0)::numeric))
);
ALTER TABLE ONLY public.pago ALTER COLUMN pago_id SET (pg_attver=2083667440);
ALTER TABLE ONLY public.pago ALTER COLUMN venta_id SET (pg_attver=2083667440);
ALTER TABLE ONLY public.pago ALTER COLUMN proveedor SET (pg_attver=2083667440);
ALTER TABLE ONLY public.pago ALTER COLUMN referencia_proveedor SET (pg_attver=2083667440);
ALTER TABLE ONLY public.pago ALTER COLUMN idempotency_key SET (pg_attver=2083667440);
ALTER TABLE ONLY public.pago ALTER COLUMN monto SET (pg_attver=2083667440);
ALTER TABLE ONLY public.pago ALTER COLUMN moneda SET (pg_attver=2083667440);
ALTER TABLE ONLY public.pago ALTER COLUMN estado SET (pg_attver=2083667440);
ALTER TABLE ONLY public.pago ALTER COLUMN fecha_pago SET (pg_attver=2083667440);
ALTER TABLE ONLY public.pago ALTER COLUMN fecha_conciliacion SET (pg_attver=2083667440);
ALTER TABLE ONLY public.pago ALTER COLUMN respuesta_proveedor SET (pg_attver=2083667440);


--
-- Name: pago_pago_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.pago ALTER COLUMN pago_id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.pago_pago_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: pelicula; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pelicula (
    pelicula_id integer NOT NULL,
    vista_id character varying(50),
    titulo character varying(200) NOT NULL,
    slug character varying(200) NOT NULL,
    clasificacion character varying(5) NOT NULL,
    genero character varying(100) NOT NULL,
    duracion_min integer NOT NULL,
    sinopsis text NOT NULL,
    categoria character varying(25) NOT NULL,
    es_especial boolean DEFAULT false NOT NULL,
    poster_url character varying(500),
    banner_url character varying(500),
    trailer_url character varying(500),
    CONSTRAINT pelicula_categoria_check CHECK (((categoria)::text = ANY (ARRAY[('Estreno'::character varying)::text, ('Preventa'::character varying)::text, ('Cartelera'::character varying)::text, ('En Cartelera'::character varying)::text, ('Garantia Cinepolis'::character varying)::text, ('Evento'::character varying)::text, ('Contenido Alternativo'::character varying)::text, ('Festival'::character varying)::text]))),
    CONSTRAINT pelicula_clasificacion_check CHECK (((clasificacion)::text = ANY (ARRAY[('A'::character varying)::text, ('AA'::character varying)::text, ('B'::character varying)::text, ('B15'::character varying)::text, ('C'::character varying)::text, ('D'::character varying)::text, ('TBC'::character varying)::text, ('S/C'::character varying)::text]))),
    CONSTRAINT pelicula_duracion_min_check CHECK ((duracion_min > 0))
);
ALTER TABLE ONLY public.pelicula ALTER COLUMN pelicula_id SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN vista_id SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN titulo SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN slug SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN clasificacion SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN genero SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN duracion_min SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN sinopsis SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN categoria SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN es_especial SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN poster_url SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN banner_url SET (pg_attver=30579664);
ALTER TABLE ONLY public.pelicula ALTER COLUMN trailer_url SET (pg_attver=30579664);


--
-- Name: TABLE pelicula; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.pelicula IS 'Módulo 3 · Catálogo de películas. Unifica PELICULA + OBRA_CINEMATOGRAFICA.';


--
-- Name: COLUMN pelicula.vista_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.pelicula.vista_id IS 'ID Global del proyector en Vista Entertainment. Clave para comprar. Nullable por robustez manual.';


--
-- Name: COLUMN pelicula.slug; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.pelicula.slug IS 'URL amigable para el frontend (Ej: "boda-sangrienta-2").';


--
-- Name: COLUMN pelicula.genero; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.pelicula.genero IS 'Almacenado como texto libre (ej: "TERROR, SUSPENSO"). Si se requieren filtros complejos, normalizar en N:M.';


--
-- Name: COLUMN pelicula.categoria; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.pelicula.categoria IS '"Garantia Cinepolis" habilita el formulario de reclamación de satisfacción (GARANTIA_RECLAMO).';


--
-- Name: COLUMN pelicula.es_especial; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.pelicula.es_especial IS 'TRUE para conciertos, eventos deportivos, anime y otros eventos especiales.';


--
-- Name: pelicula_pelicula_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.pelicula_pelicula_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pelicula_pelicula_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.pelicula_pelicula_id_seq OWNED BY public.pelicula.pelicula_id;


--
-- Name: pelicula_persona; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pelicula_persona (
    pelicula_id integer NOT NULL,
    persona_id integer NOT NULL,
    rol character varying(10) NOT NULL,
    CONSTRAINT pelicula_persona_rol_check CHECK (((rol)::text = ANY (ARRAY[('director'::character varying)::text, ('actor'::character varying)::text])))
);
ALTER TABLE ONLY public.pelicula_persona ALTER COLUMN pelicula_id SET (pg_attver=30622016);
ALTER TABLE ONLY public.pelicula_persona ALTER COLUMN persona_id SET (pg_attver=30622016);
ALTER TABLE ONLY public.pelicula_persona ALTER COLUMN rol SET (pg_attver=30622016);


--
-- Name: TABLE pelicula_persona; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.pelicula_persona IS 'Módulo 3 · N:M Película↔Persona. La PK compuesta incluye rol para permitir que alguien sea director y actor a la vez.';


--
-- Name: permiso; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.permiso (
    permiso_id integer NOT NULL,
    codigo character varying(80) NOT NULL,
    modulo character varying(50) NOT NULL,
    descripcion text
);
ALTER TABLE ONLY public.permiso ALTER COLUMN permiso_id SET (pg_attver=2083326152);
ALTER TABLE ONLY public.permiso ALTER COLUMN codigo SET (pg_attver=2083326152);
ALTER TABLE ONLY public.permiso ALTER COLUMN modulo SET (pg_attver=2083326152);
ALTER TABLE ONLY public.permiso ALTER COLUMN descripcion SET (pg_attver=2083326152);


--
-- Name: permiso_permiso_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.permiso ALTER COLUMN permiso_id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.permiso_permiso_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: persona; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.persona (
    persona_id integer NOT NULL,
    nombre character varying(150) NOT NULL
);
ALTER TABLE ONLY public.persona ALTER COLUMN persona_id SET (pg_attver=30632120);
ALTER TABLE ONLY public.persona ALTER COLUMN nombre SET (pg_attver=30632120);


--
-- Name: TABLE persona; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.persona IS 'Módulo 3 · Actores y directores vinculados a películas vía PELICULA_PERSONA.';


--
-- Name: persona_persona_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.persona_persona_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: persona_persona_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.persona_persona_id_seq OWNED BY public.persona.persona_id;


--
-- Name: personalizacion_venta; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.personalizacion_venta (
    personalizacion_venta_id integer NOT NULL,
    detalle_venta_producto_id integer NOT NULL,
    opcion_id integer NOT NULL,
    cantidad integer DEFAULT 1 NOT NULL,
    porcentaje numeric(5,2),
    CONSTRAINT personalizacion_venta_cantidad_check CHECK ((cantidad > 0)),
    CONSTRAINT personalizacion_venta_porcentaje_check CHECK (((porcentaje > (0)::numeric) AND (porcentaje <= (100)::numeric)))
);
ALTER TABLE ONLY public.personalizacion_venta ALTER COLUMN personalizacion_venta_id SET (pg_attver=30643896);
ALTER TABLE ONLY public.personalizacion_venta ALTER COLUMN detalle_venta_producto_id SET (pg_attver=30643896);
ALTER TABLE ONLY public.personalizacion_venta ALTER COLUMN opcion_id SET (pg_attver=30643896);
ALTER TABLE ONLY public.personalizacion_venta ALTER COLUMN cantidad SET (pg_attver=30643896);
ALTER TABLE ONLY public.personalizacion_venta ALTER COLUMN porcentaje SET (pg_attver=30643896);


--
-- Name: TABLE personalizacion_venta; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.personalizacion_venta IS 'Módulo 5 (Motor Vision) · Historial fosilizado de las opciones de sabor que el cliente compró. Deriva de DETALLE_PERSONALIZACION.';


--
-- Name: personalizacion_venta_personalizacion_venta_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.personalizacion_venta_personalizacion_venta_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: personalizacion_venta_personalizacion_venta_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.personalizacion_venta_personalizacion_venta_id_seq OWNED BY public.personalizacion_venta.personalizacion_venta_id;


--
-- Name: precio_boleto; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.precio_boleto (
    precio_boleto_id integer NOT NULL,
    complejo_id integer NOT NULL,
    formato_id integer NOT NULL,
    tipo_boleto_id integer NOT NULL,
    tipo_sala character varying(15) NOT NULL,
    precio numeric(8,2) NOT NULL,
    cargo_servicio_online numeric(8,2) DEFAULT 0 NOT NULL,
    area_category_code character varying(20),
    CONSTRAINT precio_boleto_cargo_servicio_online_check CHECK ((cargo_servicio_online >= (0)::numeric)),
    CONSTRAINT precio_boleto_precio_check CHECK ((precio > (0)::numeric)),
    CONSTRAINT precio_boleto_tipo_sala_check CHECK (((tipo_sala)::text = ANY (ARRAY[('Tradicional'::character varying)::text, ('MACRO XE'::character varying)::text, ('IMAX'::character varying)::text, ('VIP'::character varying)::text, ('Junior'::character varying)::text, ('4DX'::character varying)::text])))
);
ALTER TABLE ONLY public.precio_boleto ALTER COLUMN precio_boleto_id SET (pg_attver=30677392);
ALTER TABLE ONLY public.precio_boleto ALTER COLUMN complejo_id SET (pg_attver=30677392);
ALTER TABLE ONLY public.precio_boleto ALTER COLUMN formato_id SET (pg_attver=30677392);
ALTER TABLE ONLY public.precio_boleto ALTER COLUMN tipo_boleto_id SET (pg_attver=30677392);
ALTER TABLE ONLY public.precio_boleto ALTER COLUMN tipo_sala SET (pg_attver=30677392);
ALTER TABLE ONLY public.precio_boleto ALTER COLUMN precio SET (pg_attver=30677392);
ALTER TABLE ONLY public.precio_boleto ALTER COLUMN cargo_servicio_online SET (pg_attver=30677392);
ALTER TABLE ONLY public.precio_boleto ALTER COLUMN area_category_code SET (pg_attver=30677392);


--
-- Name: TABLE precio_boleto; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.precio_boleto IS 'Módulo 4 · Precios de boletos por combinación única: complejo + formato + tipo_boleto + tipo_sala.';


--
-- Name: COLUMN precio_boleto.cargo_servicio_online; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.precio_boleto.cargo_servicio_online IS 'Cargo adicional por compra digital (~$6 por boleto en compras online).';


--
-- Name: precio_boleto_precio_boleto_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.precio_boleto_precio_boleto_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: precio_boleto_precio_boleto_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.precio_boleto_precio_boleto_id_seq OWNED BY public.precio_boleto.precio_boleto_id;


--
-- Name: producto_dulceria; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.producto_dulceria (
    producto_id integer NOT NULL,
    api_id character varying(50) NOT NULL,
    nombre_producto character varying(150) NOT NULL,
    estructura character varying(20) NOT NULL,
    descripcion text,
    imagen_url character varying(500),
    categoria_id integer NOT NULL,
    CONSTRAINT producto_dulceria_estructura_check CHECK (((estructura)::text = ANY (ARRAY[('simple'::character varying)::text, ('compound'::character varying)::text, ('combo'::character varying)::text])))
);
ALTER TABLE ONLY public.producto_dulceria ALTER COLUMN producto_id SET (pg_attver=30702080);
ALTER TABLE ONLY public.producto_dulceria ALTER COLUMN api_id SET (pg_attver=30702080);
ALTER TABLE ONLY public.producto_dulceria ALTER COLUMN nombre_producto SET (pg_attver=30702080);
ALTER TABLE ONLY public.producto_dulceria ALTER COLUMN estructura SET (pg_attver=30702080);
ALTER TABLE ONLY public.producto_dulceria ALTER COLUMN descripcion SET (pg_attver=30702080);
ALTER TABLE ONLY public.producto_dulceria ALTER COLUMN imagen_url SET (pg_attver=30702080);
ALTER TABLE ONLY public.producto_dulceria ALTER COLUMN categoria_id SET (pg_attver=30702080);


--
-- Name: TABLE producto_dulceria; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.producto_dulceria IS 'Módulo 5 (Motor Vision) · Unifica PRODUCTO_BASE y COMBOS. Modela los objetos exactamente como los devuelve la API de Cinépolis.';


--
-- Name: COLUMN producto_dulceria.api_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.producto_dulceria.api_id IS 'ID alfanumérico extraído (Ej: "14301" para Combo Nachos).';


--
-- Name: COLUMN producto_dulceria.estructura; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.producto_dulceria.estructura IS '"simple" (Sabritas), "compound" (Palomitas configurables), "combo" (paquete con múltiples items).';


--
-- Name: producto_dulceria_producto_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.producto_dulceria_producto_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: producto_dulceria_producto_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.producto_dulceria_producto_id_seq OWNED BY public.producto_dulceria.producto_id;


--
-- Name: promocion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promocion (
    promocion_id integer NOT NULL,
    nombre_promocion character varying(150) NOT NULL,
    tipo_promocion character varying(20) NOT NULL,
    aplica_todos boolean DEFAULT true NOT NULL,
    restricciones text,
    fecha_inicio_vigencia date NOT NULL,
    fecha_fin_vigencia date,
    descripcion text,
    nivel_id integer,
    CONSTRAINT promocion_tipo_promocion_check CHECK (((tipo_promocion)::text = ANY (ARRAY[('descuento'::character varying)::text, ('2x1'::character varying)::text, ('combo'::character varying)::text, ('beneficio_nivel'::character varying)::text, ('precio_especial'::character varying)::text])))
);
ALTER TABLE ONLY public.promocion ALTER COLUMN promocion_id SET (pg_attver=30727696);
ALTER TABLE ONLY public.promocion ALTER COLUMN nombre_promocion SET (pg_attver=30727696);
ALTER TABLE ONLY public.promocion ALTER COLUMN tipo_promocion SET (pg_attver=30727696);
ALTER TABLE ONLY public.promocion ALTER COLUMN aplica_todos SET (pg_attver=30727696);
ALTER TABLE ONLY public.promocion ALTER COLUMN restricciones SET (pg_attver=30727696);
ALTER TABLE ONLY public.promocion ALTER COLUMN fecha_inicio_vigencia SET (pg_attver=30727696);
ALTER TABLE ONLY public.promocion ALTER COLUMN fecha_fin_vigencia SET (pg_attver=30727696);
ALTER TABLE ONLY public.promocion ALTER COLUMN descripcion SET (pg_attver=30727696);
ALTER TABLE ONLY public.promocion ALTER COLUMN nivel_id SET (pg_attver=30727696);


--
-- Name: TABLE promocion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.promocion IS 'Módulo 7 · Promociones del Club Cinépolis.';


--
-- Name: COLUMN promocion.aplica_todos; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.promocion.aplica_todos IS 'TRUE = todos los complejos (ej: Martes 2x1). FALSE = requiere tabla puente.';


--
-- Name: COLUMN promocion.fecha_fin_vigencia; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.promocion.fecha_fin_vigencia IS 'NULL = sin vencimiento.';


--
-- Name: promocion_complejo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promocion_complejo (
    promocion_id integer NOT NULL,
    complejo_id integer NOT NULL
);
ALTER TABLE ONLY public.promocion_complejo ALTER COLUMN promocion_id SET (pg_attver=30748712);
ALTER TABLE ONLY public.promocion_complejo ALTER COLUMN complejo_id SET (pg_attver=30748712);


--
-- Name: TABLE promocion_complejo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.promocion_complejo IS 'Módulo 7 · Puente N:M para promociones locales.';


--
-- Name: promocion_promocion_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.promocion_promocion_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: promocion_promocion_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.promocion_promocion_id_seq OWNED BY public.promocion.promocion_id;


--
-- Name: punto_venta; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.punto_venta (
    punto_venta_id integer NOT NULL,
    tipo_punto character varying(10) NOT NULL,
    descripcion character varying(200),
    complejo_id integer NOT NULL,
    CONSTRAINT punto_venta_tipo_punto_check CHECK (((tipo_punto)::text = ANY (ARRAY[('Taquilla'::character varying)::text, ('Kiosco'::character varying)::text, ('Dulcería'::character varying)::text, ('Online'::character varying)::text])))
);
ALTER TABLE ONLY public.punto_venta ALTER COLUMN punto_venta_id SET (pg_attver=30759680);
ALTER TABLE ONLY public.punto_venta ALTER COLUMN tipo_punto SET (pg_attver=30759680);
ALTER TABLE ONLY public.punto_venta ALTER COLUMN descripcion SET (pg_attver=30759680);
ALTER TABLE ONLY public.punto_venta ALTER COLUMN complejo_id SET (pg_attver=30759680);


--
-- Name: TABLE punto_venta; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.punto_venta IS 'Módulo 4 · Puntos de venta de un complejo: taquillas, kioscos, dulcería y canal online.';


--
-- Name: punto_venta_punto_venta_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.punto_venta_punto_venta_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: punto_venta_punto_venta_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.punto_venta_punto_venta_id_seq OWNED BY public.punto_venta.punto_venta_id;


--
-- Name: rol; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rol (
    rol_id integer NOT NULL,
    nombre_rol character varying(100) NOT NULL,
    es_mando boolean DEFAULT false NOT NULL,
    descripcion_responsabilidades text,
    area_trabajo character varying(100)
);
ALTER TABLE ONLY public.rol ALTER COLUMN rol_id SET (pg_attver=30775936);
ALTER TABLE ONLY public.rol ALTER COLUMN nombre_rol SET (pg_attver=30775936);
ALTER TABLE ONLY public.rol ALTER COLUMN es_mando SET (pg_attver=30775936);
ALTER TABLE ONLY public.rol ALTER COLUMN descripcion_responsabilidades SET (pg_attver=30775936);
ALTER TABLE ONLY public.rol ALTER COLUMN area_trabajo SET (pg_attver=30775936);


--
-- Name: TABLE rol; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.rol IS 'Módulo 6 · Roles laborales del personal de los complejos.';


--
-- Name: COLUMN rol.es_mando; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.rol.es_mando IS 'TRUE para puestos directivos: Gerente, Subgerente Administrativo, Subgerente Operativo, Supervisor.';


--
-- Name: rol_permiso; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rol_permiso (
    rol_id integer NOT NULL,
    permiso_id integer NOT NULL
);
ALTER TABLE ONLY public.rol_permiso ALTER COLUMN rol_id SET (pg_attver=2083361720);
ALTER TABLE ONLY public.rol_permiso ALTER COLUMN permiso_id SET (pg_attver=2083361720);


--
-- Name: rol_rol_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.rol_rol_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: rol_rol_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.rol_rol_id_seq OWNED BY public.rol.rol_id;


--
-- Name: sala; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sala (
    sala_id integer NOT NULL,
    numero_sala integer NOT NULL,
    nombre_sala character varying(50) NOT NULL,
    capacidad_asientos integer NOT NULL,
    tipo_sala character varying(15) NOT NULL,
    complejo_id integer NOT NULL,
    CONSTRAINT sala_capacidad_asientos_check CHECK ((capacidad_asientos > 0)),
    CONSTRAINT sala_tipo_sala_check CHECK (((tipo_sala)::text = ANY (ARRAY[('Tradicional'::character varying)::text, ('MACRO XE'::character varying)::text, ('IMAX'::character varying)::text, ('VIP'::character varying)::text, ('Junior'::character varying)::text, ('4DX'::character varying)::text])))
);
ALTER TABLE ONLY public.sala ALTER COLUMN sala_id SET (pg_attver=30812416);
ALTER TABLE ONLY public.sala ALTER COLUMN numero_sala SET (pg_attver=30812416);
ALTER TABLE ONLY public.sala ALTER COLUMN nombre_sala SET (pg_attver=30812416);
ALTER TABLE ONLY public.sala ALTER COLUMN capacidad_asientos SET (pg_attver=30812416);
ALTER TABLE ONLY public.sala ALTER COLUMN tipo_sala SET (pg_attver=30812416);
ALTER TABLE ONLY public.sala ALTER COLUMN complejo_id SET (pg_attver=30812416);


--
-- Name: TABLE sala; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.sala IS 'Módulo 2 · Salas de proyección. El tipo_sala es el tipo físico-estructural (fijo). La proyección (2D/3D) se define en FUNCION.formato_id.';


--
-- Name: COLUMN sala.tipo_sala; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.sala.tipo_sala IS 'Tipo estructural: fijo, no cambia. La pantalla muestra: "Sala 5 · MACRO XE · 3D" donde MACRO XE viene de aquí y 3D viene de FUNCION.formato_id.';


--
-- Name: sala_formato_sala; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sala_formato_sala (
    sala_id integer NOT NULL,
    formato_id integer NOT NULL
);
ALTER TABLE ONLY public.sala_formato_sala ALTER COLUMN sala_id SET (pg_attver=30843680);
ALTER TABLE ONLY public.sala_formato_sala ALTER COLUMN formato_id SET (pg_attver=30843680);


--
-- Name: TABLE sala_formato_sala; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.sala_formato_sala IS 'Módulo 2 · N:M Sala↔FormatoSala. Registra qué proyecciones puede ofrecer cada sala. Solo formatos con es_proyeccion=TRUE (verificado por trigger trg_check_formato_proyeccion).';


--
-- Name: sala_sala_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sala_sala_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sala_sala_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sala_sala_id_seq OWNED BY public.sala.sala_id;


--
-- Name: sesion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sesion (
    sesion_id integer NOT NULL,
    usuario_empleado character varying(100) NOT NULL,
    estado_sesion character varying(10) DEFAULT 'abierta'::character varying NOT NULL,
    monto_inicial numeric(10,2) NOT NULL,
    monto_final_sistema numeric(10,2),
    fecha_hora_inicio timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    fecha_hora_fin timestamp without time zone,
    empleado_id integer NOT NULL,
    punto_venta_id integer NOT NULL,
    CONSTRAINT sesion_estado_sesion_check CHECK (((estado_sesion)::text = ANY (ARRAY[('abierta'::character varying)::text, ('cerrada'::character varying)::text]))),
    CONSTRAINT sesion_monto_inicial_check CHECK ((monto_inicial >= (0)::numeric))
);
ALTER TABLE ONLY public.sesion ALTER COLUMN sesion_id SET (pg_attver=30856400);
ALTER TABLE ONLY public.sesion ALTER COLUMN usuario_empleado SET (pg_attver=30856400);
ALTER TABLE ONLY public.sesion ALTER COLUMN estado_sesion SET (pg_attver=30856400);
ALTER TABLE ONLY public.sesion ALTER COLUMN monto_inicial SET (pg_attver=30856400);
ALTER TABLE ONLY public.sesion ALTER COLUMN monto_final_sistema SET (pg_attver=30856400);
ALTER TABLE ONLY public.sesion ALTER COLUMN fecha_hora_inicio SET (pg_attver=30856400);
ALTER TABLE ONLY public.sesion ALTER COLUMN fecha_hora_fin SET (pg_attver=30856400);
ALTER TABLE ONLY public.sesion ALTER COLUMN empleado_id SET (pg_attver=30856400);
ALTER TABLE ONLY public.sesion ALTER COLUMN punto_venta_id SET (pg_attver=30856400);


--
-- Name: TABLE sesion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.sesion IS 'Módulo 4 · Sesiones de trabajo de empleados en puntos de venta.';


--
-- Name: COLUMN sesion.monto_final_sistema; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.sesion.monto_final_sistema IS 'NULL mientras la sesión está abierta. Se llena al cerrar.';


--
-- Name: sesion_admin; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sesion_admin (
    sesion_admin_id integer NOT NULL,
    usuario_admin_id integer NOT NULL,
    token_hash character varying(255) NOT NULL,
    ip_origen inet,
    user_agent text,
    fecha_inicio timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    fecha_expiracion timestamp without time zone NOT NULL,
    revocada boolean DEFAULT false NOT NULL,
    CONSTRAINT ck_sesion_admin_fechas CHECK ((fecha_expiracion > fecha_inicio))
);
ALTER TABLE ONLY public.sesion_admin ALTER COLUMN sesion_admin_id SET (pg_attver=2083399984);
ALTER TABLE ONLY public.sesion_admin ALTER COLUMN usuario_admin_id SET (pg_attver=2083399984);
ALTER TABLE ONLY public.sesion_admin ALTER COLUMN token_hash SET (pg_attver=2083399984);
ALTER TABLE ONLY public.sesion_admin ALTER COLUMN ip_origen SET (pg_attver=2083399984);
ALTER TABLE ONLY public.sesion_admin ALTER COLUMN user_agent SET (pg_attver=2083399984);
ALTER TABLE ONLY public.sesion_admin ALTER COLUMN fecha_inicio SET (pg_attver=2083399984);
ALTER TABLE ONLY public.sesion_admin ALTER COLUMN fecha_expiracion SET (pg_attver=2083399984);
ALTER TABLE ONLY public.sesion_admin ALTER COLUMN revocada SET (pg_attver=2083399984);


--
-- Name: sesion_admin_sesion_admin_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.sesion_admin ALTER COLUMN sesion_admin_id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.sesion_admin_sesion_admin_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: sesion_sesion_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sesion_sesion_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sesion_sesion_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sesion_sesion_id_seq OWNED BY public.sesion.sesion_id;


--
-- Name: tipo_boleto; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tipo_boleto (
    tipo_boleto_id integer NOT NULL,
    nombre character varying(100) NOT NULL,
    descripcion text,
    es_promocional boolean DEFAULT false NOT NULL,
    precio_fijo numeric(8,2),
    activo boolean DEFAULT true NOT NULL,
    tipos_sala text[],
    formatos_id integer[],
    categoria_tarifa text,
    CONSTRAINT tipo_boleto_precio_fijo_check CHECK ((precio_fijo > (0)::numeric))
);
ALTER TABLE ONLY public.tipo_boleto ALTER COLUMN tipo_boleto_id SET (pg_attver=30880048);
ALTER TABLE ONLY public.tipo_boleto ALTER COLUMN nombre SET (pg_attver=30880048);
ALTER TABLE ONLY public.tipo_boleto ALTER COLUMN descripcion SET (pg_attver=30880048);
ALTER TABLE ONLY public.tipo_boleto ALTER COLUMN es_promocional SET (pg_attver=30880048);
ALTER TABLE ONLY public.tipo_boleto ALTER COLUMN precio_fijo SET (pg_attver=30880048);


--
-- Name: TABLE tipo_boleto; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.tipo_boleto IS 'Módulo 4 · Categorías tarifarias de boletos: Admisión General, Niño, INAPAM, Estudiante, etc.';


--
-- Name: COLUMN tipo_boleto.precio_fijo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tipo_boleto.precio_fijo IS 'Solo para boletos con precio fijo (ej: Fiesta Cinépolis $35). NULL para boletos que usan PRECIO_BOLETO.';


--
-- Name: tipo_boleto_tipo_boleto_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tipo_boleto_tipo_boleto_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tipo_boleto_tipo_boleto_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tipo_boleto_tipo_boleto_id_seq OWNED BY public.tipo_boleto.tipo_boleto_id;


--
-- Name: usuario_admin; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.usuario_admin (
    usuario_admin_id integer NOT NULL,
    empleado_id integer,
    username character varying(80) NOT NULL,
    correo character varying(150) NOT NULL,
    password_hash character varying(255) NOT NULL,
    rol_id integer NOT NULL,
    complejo_id integer,
    activo boolean DEFAULT true NOT NULL,
    ultimo_acceso timestamp without time zone,
    fecha_creacion timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
ALTER TABLE ONLY public.usuario_admin ALTER COLUMN usuario_admin_id SET (pg_attver=2083047264);
ALTER TABLE ONLY public.usuario_admin ALTER COLUMN empleado_id SET (pg_attver=2083047264);
ALTER TABLE ONLY public.usuario_admin ALTER COLUMN username SET (pg_attver=2083047264);
ALTER TABLE ONLY public.usuario_admin ALTER COLUMN correo SET (pg_attver=2083047264);
ALTER TABLE ONLY public.usuario_admin ALTER COLUMN password_hash SET (pg_attver=2083047264);
ALTER TABLE ONLY public.usuario_admin ALTER COLUMN rol_id SET (pg_attver=2083047264);
ALTER TABLE ONLY public.usuario_admin ALTER COLUMN complejo_id SET (pg_attver=2083047264);
ALTER TABLE ONLY public.usuario_admin ALTER COLUMN activo SET (pg_attver=2083047264);
ALTER TABLE ONLY public.usuario_admin ALTER COLUMN ultimo_acceso SET (pg_attver=2083047264);
ALTER TABLE ONLY public.usuario_admin ALTER COLUMN fecha_creacion SET (pg_attver=2083047264);


--
-- Name: usuario_admin_usuario_admin_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.usuario_admin ALTER COLUMN usuario_admin_id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.usuario_admin_usuario_admin_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: venta; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.venta (
    venta_id integer NOT NULL,
    importe_total numeric(10,2) NOT NULL,
    cargo_servicio numeric(8,2) DEFAULT 0 NOT NULL,
    forma_pago character varying(15) NOT NULL,
    tipo_venta character varying(10) NOT NULL,
    fecha_venta timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    sesion_id integer,
    socio_id integer,
    nombre_comprador character varying(100),
    apellido_comprador character varying(100),
    correo_comprador character varying(150),
    estado character varying(20) DEFAULT 'pagada'::character varying NOT NULL,
    fecha_cancelacion timestamp without time zone,
    motivo_cancelacion text,
    monto_reembolsado numeric(10,2) DEFAULT 0 NOT NULL,
    cancelado_por_admin_id integer,
    complejo_id integer,
    carrito_id integer,
    CONSTRAINT ck_venta_cancelacion_fecha CHECK (((((estado)::text = ANY ((ARRAY['cancelada'::character varying, 'reembolsada'::character varying])::text[])) AND (fecha_cancelacion IS NOT NULL)) OR ((estado)::text <> ALL ((ARRAY['cancelada'::character varying, 'reembolsada'::character varying])::text[])))),
    CONSTRAINT ck_venta_estado CHECK (((estado)::text = ANY ((ARRAY['pendiente'::character varying, 'pagada'::character varying, 'cancelada'::character varying, 'reembolsada'::character varying])::text[]))),
    CONSTRAINT ck_venta_monto_reembolsado CHECK (((monto_reembolsado >= (0)::numeric) AND (monto_reembolsado <= importe_total))),
    CONSTRAINT ck_venta_sesion_online CHECK (((sesion_id IS NOT NULL) OR ((tipo_venta)::text = 'Online'::text))),
    CONSTRAINT venta_cargo_servicio_check CHECK ((cargo_servicio >= (0)::numeric)),
    CONSTRAINT venta_forma_pago_check CHECK (((forma_pago)::text = ANY (ARRAY[('Tarjeta'::character varying)::text, ('PayPal'::character varying)::text, ('ClickToPay'::character varying)::text, ('Aplazo'::character varying)::text, ('Efectivo'::character varying)::text, ('Puntos'::character varying)::text]))),
    CONSTRAINT venta_importe_total_check CHECK ((importe_total >= (0)::numeric)),
    CONSTRAINT venta_tipo_venta_check CHECK (((tipo_venta)::text = ANY (ARRAY[('Online'::character varying)::text, ('Taquilla'::character varying)::text, ('Kiosco'::character varying)::text, ('Dulcería'::character varying)::text])))
);
ALTER TABLE ONLY public.venta ALTER COLUMN venta_id SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN importe_total SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN cargo_servicio SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN forma_pago SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN tipo_venta SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN fecha_venta SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN sesion_id SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN socio_id SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN nombre_comprador SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN apellido_comprador SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN correo_comprador SET (pg_attver=30906008);
ALTER TABLE ONLY public.venta ALTER COLUMN estado SET (pg_attver=2083510584);
ALTER TABLE ONLY public.venta ALTER COLUMN fecha_cancelacion SET (pg_attver=2083527800);
ALTER TABLE ONLY public.venta ALTER COLUMN motivo_cancelacion SET (pg_attver=2083528240);
ALTER TABLE ONLY public.venta ALTER COLUMN monto_reembolsado SET (pg_attver=2083528680);
ALTER TABLE ONLY public.venta ALTER COLUMN cancelado_por_admin_id SET (pg_attver=2083530416);
ALTER TABLE ONLY public.venta ALTER COLUMN complejo_id SET (pg_attver=2083635704);
ALTER TABLE ONLY public.venta ALTER COLUMN carrito_id SET (pg_attver=2083654400);


--
-- Name: TABLE venta; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.venta IS 'Módulo 4 · Venta confirmada. Generada desde un CARRITO convertido.';


--
-- Name: COLUMN venta.cargo_servicio; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.venta.cargo_servicio IS '~$6 por boleto en compras online.';


--
-- Name: COLUMN venta.sesion_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.venta.sesion_id IS 'NULL para ventas online. RESTRICT previene borrar sesiones con ventas ligadas (QA Fix).';


--
-- Name: CONSTRAINT ck_venta_sesion_online ON venta; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON CONSTRAINT ck_venta_sesion_online ON public.venta IS 'Impide que una venta en físico (Taquilla/Kiosco/Dulcería) se registre sin apuntar a una sesión activa del cajero.';


--
-- Name: venta_venta_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.venta_venta_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: venta_venta_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.venta_venta_id_seq OWNED BY public.venta.venta_id;


--
-- Name: vw_cartelera_horarios; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.vw_cartelera_horarios AS
 SELECT f.funcion_id,
    f.fecha_funcion,
    f.hora_inicio,
    f.hora_termino,
    f.idioma,
    f.es_preventa,
    c.complejo_id,
    c.nombre_comercial AS complejo,
    c.slug AS complejo_slug,
    c.tipo_complejo,
    ci.ciudad_id,
    ci.nombre_ciudad,
    s.sala_id,
    s.numero_sala,
    s.nombre_sala,
    s.tipo_sala,
    fs.formato_id,
    fs.nombre_formato AS formato_proyeccion,
    p.pelicula_id,
    p.titulo,
    p.slug AS pelicula_slug,
    p.clasificacion,
    p.duracion_min,
    p.genero,
    p.categoria,
    p.poster_url,
    p.banner_url
   FROM (((((public.funcion f
     JOIN public.sala s ON ((f.sala_id = s.sala_id)))
     JOIN public.complejo c ON ((s.complejo_id = c.complejo_id)))
     JOIN public.ciudad ci ON ((c.ciudad_id = ci.ciudad_id)))
     JOIN public.formato_sala fs ON ((f.formato_id = fs.formato_id)))
     JOIN public.pelicula p ON ((f.pelicula_id = p.pelicula_id)))
  WHERE (f.activa = true);


--
-- Name: vw_mapa_asientos_funcion; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.vw_mapa_asientos_funcion AS
 SELECT a.asiento_id,
    a.funcion_id,
    a.fila,
    a.columna,
    ((a.fila)::text || a.columna) AS codigo_butaca,
    a.tipo_asiento,
    a.estado,
    a.area_category_code,
    s.sala_id,
    s.nombre_sala,
    s.tipo_sala,
    s.complejo_id,
    f.formato_id
   FROM ((public.asiento a
     JOIN public.funcion f ON ((a.funcion_id = f.funcion_id)))
     JOIN public.sala s ON ((f.sala_id = s.sala_id)));


--
-- Name: vw_tarifas_por_funcion; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.vw_tarifas_por_funcion AS
 SELECT f.funcion_id,
    s.complejo_id,
    s.tipo_sala,
    f.formato_id,
    tb.tipo_boleto_id,
    tb.nombre AS tipo_boleto,
    tb.es_promocional,
    pb.area_category_code,
    COALESCE(tb.precio_fijo, pb.precio) AS precio_unitario,
    COALESCE(pb.cargo_servicio_online, 0.00) AS cargo_servicio_online
   FROM (((public.funcion f
     JOIN public.sala s ON ((f.sala_id = s.sala_id)))
     JOIN public.precio_boleto pb ON (((pb.complejo_id = s.complejo_id) AND (pb.formato_id = f.formato_id) AND ((pb.tipo_sala)::text = (s.tipo_sala)::text))))
     JOIN public.tipo_boleto tb ON ((pb.tipo_boleto_id = tb.tipo_boleto_id)));


--
-- Name: asiento asiento_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.asiento ALTER COLUMN asiento_id SET DEFAULT nextval('public.asiento_asiento_id_seq'::regclass);


--
-- Name: asiento_plantilla plantilla_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.asiento_plantilla ALTER COLUMN plantilla_id SET DEFAULT nextval('public.asiento_plantilla_plantilla_id_seq'::regclass);


--
-- Name: banner_promo banner_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.banner_promo ALTER COLUMN banner_id SET DEFAULT nextval('public.banner_promo_banner_id_seq'::regclass);


--
-- Name: carrito carrito_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.carrito ALTER COLUMN carrito_id SET DEFAULT nextval('public.carrito_carrito_id_seq'::regclass);


--
-- Name: catalogo_complejo catalogo_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalogo_complejo ALTER COLUMN catalogo_id SET DEFAULT nextval('public.catalogo_complejo_catalogo_id_seq'::regclass);


--
-- Name: categoria_dulceria categoria_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categoria_dulceria ALTER COLUMN categoria_id SET DEFAULT nextval('public.categoria_dulceria_categoria_id_seq'::regclass);


--
-- Name: ciudad ciudad_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ciudad ALTER COLUMN ciudad_id SET DEFAULT nextval('public.ciudad_ciudad_id_seq'::regclass);


--
-- Name: complejo complejo_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.complejo ALTER COLUMN complejo_id SET DEFAULT nextval('public.complejo_complejo_id_seq'::regclass);


--
-- Name: corte_caja corte_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corte_caja ALTER COLUMN corte_id SET DEFAULT nextval('public.corte_caja_corte_id_seq'::regclass);


--
-- Name: detalle_carrito detalle_carrito_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_carrito ALTER COLUMN detalle_carrito_id SET DEFAULT nextval('public.detalle_carrito_detalle_carrito_id_seq'::regclass);


--
-- Name: detalle_catalogo detalle_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_catalogo ALTER COLUMN detalle_id SET DEFAULT nextval('public.detalle_catalogo_detalle_id_seq'::regclass);


--
-- Name: detalle_personalizacion personalizacion_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_personalizacion ALTER COLUMN personalizacion_id SET DEFAULT nextval('public.detalle_personalizacion_personalizacion_id_seq'::regclass);


--
-- Name: detalle_puntos detalle_puntos_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_puntos ALTER COLUMN detalle_puntos_id SET DEFAULT nextval('public.detalle_puntos_detalle_puntos_id_seq'::regclass);


--
-- Name: detalle_venta_boleto detalle_venta_boleto_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_boleto ALTER COLUMN detalle_venta_boleto_id SET DEFAULT nextval('public.detalle_venta_boleto_detalle_venta_boleto_id_seq'::regclass);


--
-- Name: detalle_venta_producto detalle_producto_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_producto ALTER COLUMN detalle_producto_id SET DEFAULT nextval('public.detalle_venta_producto_detalle_producto_id_seq'::regclass);


--
-- Name: detalle_venta_promocion detalle_venta_promocion_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_promocion ALTER COLUMN detalle_venta_promocion_id SET DEFAULT nextval('public.detalle_venta_promocion_detalle_venta_promocion_id_seq'::regclass);


--
-- Name: disponibilidad_modificador disp_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disponibilidad_modificador ALTER COLUMN disp_id SET DEFAULT nextval('public.disponibilidad_modificador_disp_id_seq'::regclass);


--
-- Name: empleado empleado_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.empleado ALTER COLUMN empleado_id SET DEFAULT nextval('public.empleado_empleado_id_seq'::regclass);


--
-- Name: folio folio_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.folio ALTER COLUMN folio_id SET DEFAULT nextval('public.folio_folio_id_seq'::regclass);


--
-- Name: formato_sala formato_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.formato_sala ALTER COLUMN formato_id SET DEFAULT nextval('public.formato_sala_formato_id_seq'::regclass);


--
-- Name: funcion funcion_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funcion ALTER COLUMN funcion_id SET DEFAULT nextval('public.funcion_funcion_id_seq'::regclass);


--
-- Name: garantia_reclamo reclamo_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garantia_reclamo ALTER COLUMN reclamo_id SET DEFAULT nextval('public.garantia_reclamo_reclamo_id_seq'::regclass);


--
-- Name: historial_producto historial_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.historial_producto ALTER COLUMN historial_id SET DEFAULT nextval('public.historial_producto_historial_id_seq'::regclass);


--
-- Name: modificador_opcion opcion_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.modificador_opcion ALTER COLUMN opcion_id SET DEFAULT nextval('public.modificador_opcion_opcion_id_seq'::regclass);


--
-- Name: modificador_regla regla_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.modificador_regla ALTER COLUMN regla_id SET DEFAULT nextval('public.modificador_regla_regla_id_seq'::regclass);


--
-- Name: nivel_club nivel_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.nivel_club ALTER COLUMN nivel_id SET DEFAULT nextval('public.nivel_club_nivel_id_seq'::regclass);


--
-- Name: otp_verificacion otp_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.otp_verificacion ALTER COLUMN otp_id SET DEFAULT nextval('public.otp_verificacion_otp_id_seq'::regclass);


--
-- Name: pelicula pelicula_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pelicula ALTER COLUMN pelicula_id SET DEFAULT nextval('public.pelicula_pelicula_id_seq'::regclass);


--
-- Name: persona persona_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.persona ALTER COLUMN persona_id SET DEFAULT nextval('public.persona_persona_id_seq'::regclass);


--
-- Name: personalizacion_venta personalizacion_venta_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.personalizacion_venta ALTER COLUMN personalizacion_venta_id SET DEFAULT nextval('public.personalizacion_venta_personalizacion_venta_id_seq'::regclass);


--
-- Name: precio_boleto precio_boleto_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.precio_boleto ALTER COLUMN precio_boleto_id SET DEFAULT nextval('public.precio_boleto_precio_boleto_id_seq'::regclass);


--
-- Name: producto_dulceria producto_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.producto_dulceria ALTER COLUMN producto_id SET DEFAULT nextval('public.producto_dulceria_producto_id_seq'::regclass);


--
-- Name: promocion promocion_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promocion ALTER COLUMN promocion_id SET DEFAULT nextval('public.promocion_promocion_id_seq'::regclass);


--
-- Name: punto_venta punto_venta_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.punto_venta ALTER COLUMN punto_venta_id SET DEFAULT nextval('public.punto_venta_punto_venta_id_seq'::regclass);


--
-- Name: rol rol_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rol ALTER COLUMN rol_id SET DEFAULT nextval('public.rol_rol_id_seq'::regclass);


--
-- Name: sala sala_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sala ALTER COLUMN sala_id SET DEFAULT nextval('public.sala_sala_id_seq'::regclass);


--
-- Name: sesion sesion_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sesion ALTER COLUMN sesion_id SET DEFAULT nextval('public.sesion_sesion_id_seq'::regclass);


--
-- Name: tipo_boleto tipo_boleto_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tipo_boleto ALTER COLUMN tipo_boleto_id SET DEFAULT nextval('public.tipo_boleto_tipo_boleto_id_seq'::regclass);


--
-- Name: venta venta_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.venta ALTER COLUMN venta_id SET DEFAULT nextval('public.venta_venta_id_seq'::regclass);


--
-- Name: asiento asiento_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.asiento
    ADD CONSTRAINT asiento_pkey PRIMARY KEY (asiento_id);


--
-- Name: asiento_plantilla asiento_plantilla_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.asiento_plantilla
    ADD CONSTRAINT asiento_plantilla_pkey PRIMARY KEY (plantilla_id);


--
-- Name: auditoria_cambio auditoria_cambio_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auditoria_cambio
    ADD CONSTRAINT auditoria_cambio_pkey PRIMARY KEY (auditoria_id);


--
-- Name: banner_promo_complejo banner_promo_complejo_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.banner_promo_complejo
    ADD CONSTRAINT banner_promo_complejo_pkey PRIMARY KEY (banner_id, complejo_id);


--
-- Name: banner_promo banner_promo_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.banner_promo
    ADD CONSTRAINT banner_promo_pkey PRIMARY KEY (banner_id);


--
-- Name: carrito carrito_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.carrito
    ADD CONSTRAINT carrito_pkey PRIMARY KEY (carrito_id);


--
-- Name: catalogo_complejo catalogo_complejo_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalogo_complejo
    ADD CONSTRAINT catalogo_complejo_pkey PRIMARY KEY (catalogo_id);


--
-- Name: categoria_dulceria categoria_dulceria_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categoria_dulceria
    ADD CONSTRAINT categoria_dulceria_pkey PRIMARY KEY (categoria_id);


--
-- Name: ciudad ciudad_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ciudad
    ADD CONSTRAINT ciudad_pkey PRIMARY KEY (ciudad_id);


--
-- Name: complejo complejo_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.complejo
    ADD CONSTRAINT complejo_pkey PRIMARY KEY (complejo_id);


--
-- Name: complejo complejo_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.complejo
    ADD CONSTRAINT complejo_slug_key UNIQUE (slug);


--
-- Name: complejo complejo_vista_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.complejo
    ADD CONSTRAINT complejo_vista_id_key UNIQUE (vista_id);


--
-- Name: corte_caja corte_caja_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corte_caja
    ADD CONSTRAINT corte_caja_pkey PRIMARY KEY (corte_id);


--
-- Name: corte_caja corte_caja_sesion_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corte_caja
    ADD CONSTRAINT corte_caja_sesion_id_key UNIQUE (sesion_id);


--
-- Name: cuenta_club cuenta_club_correo_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cuenta_club
    ADD CONSTRAINT cuenta_club_correo_key UNIQUE (correo);


--
-- Name: cuenta_club cuenta_club_numero_tarjeta_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cuenta_club
    ADD CONSTRAINT cuenta_club_numero_tarjeta_key UNIQUE (numero_tarjeta);


--
-- Name: cuenta_club cuenta_club_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cuenta_club
    ADD CONSTRAINT cuenta_club_pkey PRIMARY KEY (socio_id);


--
-- Name: cuenta_club cuenta_club_usuario_cc_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cuenta_club
    ADD CONSTRAINT cuenta_club_usuario_cc_key UNIQUE (usuario_cc);


--
-- Name: detalle_carrito detalle_carrito_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_carrito
    ADD CONSTRAINT detalle_carrito_pkey PRIMARY KEY (detalle_carrito_id);


--
-- Name: detalle_catalogo detalle_catalogo_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_catalogo
    ADD CONSTRAINT detalle_catalogo_pkey PRIMARY KEY (detalle_id);


--
-- Name: detalle_personalizacion detalle_personalizacion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_personalizacion
    ADD CONSTRAINT detalle_personalizacion_pkey PRIMARY KEY (personalizacion_id);


--
-- Name: detalle_puntos detalle_puntos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_puntos
    ADD CONSTRAINT detalle_puntos_pkey PRIMARY KEY (detalle_puntos_id);


--
-- Name: detalle_venta_boleto detalle_venta_boleto_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_boleto
    ADD CONSTRAINT detalle_venta_boleto_pkey PRIMARY KEY (detalle_venta_boleto_id);


--
-- Name: detalle_venta_producto detalle_venta_producto_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_producto
    ADD CONSTRAINT detalle_venta_producto_pkey PRIMARY KEY (detalle_producto_id);


--
-- Name: detalle_venta_promocion detalle_venta_promocion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_promocion
    ADD CONSTRAINT detalle_venta_promocion_pkey PRIMARY KEY (detalle_venta_promocion_id);


--
-- Name: disponibilidad_modificador disponibilidad_modificador_opcion_id_catalogo_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disponibilidad_modificador
    ADD CONSTRAINT disponibilidad_modificador_opcion_id_catalogo_id_key UNIQUE (opcion_id, catalogo_id);


--
-- Name: disponibilidad_modificador disponibilidad_modificador_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disponibilidad_modificador
    ADD CONSTRAINT disponibilidad_modificador_pkey PRIMARY KEY (disp_id);


--
-- Name: empleado empleado_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.empleado
    ADD CONSTRAINT empleado_pkey PRIMARY KEY (empleado_id);


--
-- Name: folio folio_codigo_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.folio
    ADD CONSTRAINT folio_codigo_key UNIQUE (codigo);


--
-- Name: folio folio_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.folio
    ADD CONSTRAINT folio_pkey PRIMARY KEY (folio_id);


--
-- Name: formato_sala formato_sala_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.formato_sala
    ADD CONSTRAINT formato_sala_pkey PRIMARY KEY (formato_id);


--
-- Name: funcion funcion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funcion
    ADD CONSTRAINT funcion_pkey PRIMARY KEY (funcion_id);


--
-- Name: garantia_reclamo garantia_reclamo_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garantia_reclamo
    ADD CONSTRAINT garantia_reclamo_pkey PRIMARY KEY (reclamo_id);


--
-- Name: historial_producto historial_producto_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.historial_producto
    ADD CONSTRAINT historial_producto_pkey PRIMARY KEY (historial_id);


--
-- Name: modificador_opcion modificador_opcion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.modificador_opcion
    ADD CONSTRAINT modificador_opcion_pkey PRIMARY KEY (opcion_id);


--
-- Name: modificador_regla modificador_regla_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.modificador_regla
    ADD CONSTRAINT modificador_regla_pkey PRIMARY KEY (regla_id);


--
-- Name: nivel_club nivel_club_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.nivel_club
    ADD CONSTRAINT nivel_club_pkey PRIMARY KEY (nivel_id);


--
-- Name: otp_verificacion otp_verificacion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.otp_verificacion
    ADD CONSTRAINT otp_verificacion_pkey PRIMARY KEY (otp_id);


--
-- Name: pago pago_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pago
    ADD CONSTRAINT pago_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: pago pago_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pago
    ADD CONSTRAINT pago_pkey PRIMARY KEY (pago_id);


--
-- Name: pelicula_persona pelicula_persona_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pelicula_persona
    ADD CONSTRAINT pelicula_persona_pkey PRIMARY KEY (pelicula_id, persona_id, rol);


--
-- Name: pelicula pelicula_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pelicula
    ADD CONSTRAINT pelicula_pkey PRIMARY KEY (pelicula_id);


--
-- Name: pelicula pelicula_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pelicula
    ADD CONSTRAINT pelicula_slug_key UNIQUE (slug);


--
-- Name: permiso permiso_codigo_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permiso
    ADD CONSTRAINT permiso_codigo_key UNIQUE (codigo);


--
-- Name: permiso permiso_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permiso
    ADD CONSTRAINT permiso_pkey PRIMARY KEY (permiso_id);


--
-- Name: persona persona_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.persona
    ADD CONSTRAINT persona_pkey PRIMARY KEY (persona_id);


--
-- Name: personalizacion_venta personalizacion_venta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.personalizacion_venta
    ADD CONSTRAINT personalizacion_venta_pkey PRIMARY KEY (personalizacion_venta_id);


--
-- Name: precio_boleto precio_boleto_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.precio_boleto
    ADD CONSTRAINT precio_boleto_pkey PRIMARY KEY (precio_boleto_id);


--
-- Name: producto_dulceria producto_dulceria_api_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.producto_dulceria
    ADD CONSTRAINT producto_dulceria_api_id_key UNIQUE (api_id);


--
-- Name: producto_dulceria producto_dulceria_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.producto_dulceria
    ADD CONSTRAINT producto_dulceria_pkey PRIMARY KEY (producto_id);


--
-- Name: promocion_complejo promocion_complejo_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promocion_complejo
    ADD CONSTRAINT promocion_complejo_pkey PRIMARY KEY (promocion_id, complejo_id);


--
-- Name: promocion promocion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promocion
    ADD CONSTRAINT promocion_pkey PRIMARY KEY (promocion_id);


--
-- Name: punto_venta punto_venta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.punto_venta
    ADD CONSTRAINT punto_venta_pkey PRIMARY KEY (punto_venta_id);


--
-- Name: rol_permiso rol_permiso_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rol_permiso
    ADD CONSTRAINT rol_permiso_pkey PRIMARY KEY (rol_id, permiso_id);


--
-- Name: rol rol_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rol
    ADD CONSTRAINT rol_pkey PRIMARY KEY (rol_id);


--
-- Name: sala_formato_sala sala_formato_sala_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sala_formato_sala
    ADD CONSTRAINT sala_formato_sala_pkey PRIMARY KEY (sala_id, formato_id);


--
-- Name: sala sala_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sala
    ADD CONSTRAINT sala_pkey PRIMARY KEY (sala_id);


--
-- Name: sesion_admin sesion_admin_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sesion_admin
    ADD CONSTRAINT sesion_admin_pkey PRIMARY KEY (sesion_admin_id);


--
-- Name: sesion_admin sesion_admin_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sesion_admin
    ADD CONSTRAINT sesion_admin_token_hash_key UNIQUE (token_hash);


--
-- Name: sesion sesion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sesion
    ADD CONSTRAINT sesion_pkey PRIMARY KEY (sesion_id);


--
-- Name: tipo_boleto tipo_boleto_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tipo_boleto
    ADD CONSTRAINT tipo_boleto_pkey PRIMARY KEY (tipo_boleto_id);


--
-- Name: asiento uq_asiento_funcion; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.asiento
    ADD CONSTRAINT uq_asiento_funcion UNIQUE (funcion_id, fila, columna);


--
-- Name: CONSTRAINT uq_asiento_funcion ON asiento; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON CONSTRAINT uq_asiento_funcion ON public.asiento IS 'Protege contra la duplicación accidental de coordenadas (fila, columna) en una misma función.';


--
-- Name: asiento_plantilla uq_asiento_plantilla; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.asiento_plantilla
    ADD CONSTRAINT uq_asiento_plantilla UNIQUE (sala_id, fila, columna);


--
-- Name: CONSTRAINT uq_asiento_plantilla ON asiento_plantilla; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON CONSTRAINT uq_asiento_plantilla ON public.asiento_plantilla IS 'Evita que se registren dos asientos con la misma fila y columna en la misma sala.';


--
-- Name: categoria_dulceria uq_cat_nombre; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categoria_dulceria
    ADD CONSTRAINT uq_cat_nombre UNIQUE (nombre_categoria);


--
-- Name: catalogo_complejo uq_catalogo_complejo_nombre; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalogo_complejo
    ADD CONSTRAINT uq_catalogo_complejo_nombre UNIQUE (complejo_id, catalogo_nombre);


--
-- Name: ciudad uq_ciudad_nombre; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ciudad
    ADD CONSTRAINT uq_ciudad_nombre UNIQUE (nombre_ciudad);


--
-- Name: detalle_catalogo uq_detalle_catalogo; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_catalogo
    ADD CONSTRAINT uq_detalle_catalogo UNIQUE (catalogo_id, producto_id);


--
-- Name: CONSTRAINT uq_detalle_catalogo ON detalle_catalogo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON CONSTRAINT uq_detalle_catalogo ON public.detalle_catalogo IS 'Evita que un mismo producto se registre más de una vez en el mismo catálogo.';


--
-- Name: detalle_venta_promocion uq_detalle_venta_promo; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_promocion
    ADD CONSTRAINT uq_detalle_venta_promo UNIQUE (venta_id, promocion_id);


--
-- Name: CONSTRAINT uq_detalle_venta_promo ON detalle_venta_promocion; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON CONSTRAINT uq_detalle_venta_promo ON public.detalle_venta_promocion IS 'Evita que una promoción se registre dos veces en el mismo ticket de venta.';


--
-- Name: funcion uq_funcion_logica; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funcion
    ADD CONSTRAINT uq_funcion_logica UNIQUE (sala_id, fecha_funcion, hora_inicio);


--
-- Name: modificador_opcion uq_opcion_regla_api; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.modificador_opcion
    ADD CONSTRAINT uq_opcion_regla_api UNIQUE (regla_id, api_id_opcion);


--
-- Name: persona uq_persona_nombre; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.persona
    ADD CONSTRAINT uq_persona_nombre UNIQUE (nombre);


--
-- Name: precio_boleto uq_precio_boleto; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.precio_boleto
    ADD CONSTRAINT uq_precio_boleto UNIQUE NULLS NOT DISTINCT (complejo_id, formato_id, tipo_boleto_id, tipo_sala, area_category_code);


--
-- Name: modificador_regla uq_regla_prod_grupo_titulo_tipo_orden; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.modificador_regla
    ADD CONSTRAINT uq_regla_prod_grupo_titulo_tipo_orden UNIQUE NULLS NOT DISTINCT (producto_id, grupo_titulo, grupo_orden, titulo_regla, tipo_modificador);


--
-- Name: sala uq_sala_complejo; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sala
    ADD CONSTRAINT uq_sala_complejo UNIQUE (complejo_id, numero_sala);


--
-- Name: CONSTRAINT uq_sala_complejo ON sala; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON CONSTRAINT uq_sala_complejo ON public.sala IS 'Evita que dos salas del mismo complejo tengan el mismo número.';


--
-- Name: tipo_boleto uq_tipo_boleto_nombre; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tipo_boleto
    ADD CONSTRAINT uq_tipo_boleto_nombre UNIQUE (nombre);


--
-- Name: usuario_admin usuario_admin_correo_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usuario_admin
    ADD CONSTRAINT usuario_admin_correo_key UNIQUE (correo);


--
-- Name: usuario_admin usuario_admin_empleado_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usuario_admin
    ADD CONSTRAINT usuario_admin_empleado_id_key UNIQUE (empleado_id);


--
-- Name: usuario_admin usuario_admin_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usuario_admin
    ADD CONSTRAINT usuario_admin_pkey PRIMARY KEY (usuario_admin_id);


--
-- Name: usuario_admin usuario_admin_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usuario_admin
    ADD CONSTRAINT usuario_admin_username_key UNIQUE (username);


--
-- Name: venta venta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.venta
    ADD CONSTRAINT venta_pkey PRIMARY KEY (venta_id);


--
-- Name: idx_asiento_estado; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_asiento_estado ON public.asiento USING btree (estado);


--
-- Name: idx_asiento_func_estado; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_asiento_func_estado ON public.asiento USING btree (funcion_id, estado);


--
-- Name: idx_asiento_funcion; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_asiento_funcion ON public.asiento USING btree (funcion_id);


--
-- Name: idx_asiento_funcion_coords; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_asiento_funcion_coords ON public.asiento USING btree (funcion_id, fila, columna);


--
-- Name: idx_asiento_plantilla_area; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_asiento_plantilla_area ON public.asiento_plantilla USING btree (sala_id, area_category_code);


--
-- Name: idx_auditoria_tabla_fecha; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_auditoria_tabla_fecha ON public.auditoria_cambio USING btree (tabla_afectada, fecha_evento DESC);


--
-- Name: idx_auditoria_usuario_fecha; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_auditoria_usuario_fecha ON public.auditoria_cambio USING btree (usuario_admin_id, fecha_evento DESC);


--
-- Name: idx_carrito_estado; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_carrito_estado ON public.carrito USING btree (estado);


--
-- Name: idx_carrito_expiracion; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_carrito_expiracion ON public.carrito USING btree (fecha_expiracion) WHERE ((estado)::text = 'activo'::text);


--
-- Name: idx_carrito_sesion; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_carrito_sesion ON public.carrito USING btree (sesion_id) WHERE (sesion_id IS NOT NULL);


--
-- Name: idx_carrito_socio; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_carrito_socio ON public.carrito USING btree (socio_id) WHERE (socio_id IS NOT NULL);


--
-- Name: idx_carrito_uuid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_carrito_uuid ON public.carrito USING btree (uuid_sesion_web) WHERE ((estado)::text = 'activo'::text);


--
-- Name: idx_complejo_ciudad; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_complejo_ciudad ON public.complejo USING btree (ciudad_id);


--
-- Name: idx_cuenta_club_correo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cuenta_club_correo ON public.cuenta_club USING btree (correo);


--
-- Name: idx_cuenta_club_nivel; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cuenta_club_nivel ON public.cuenta_club USING btree (nivel_id);


--
-- Name: idx_cuenta_club_tarjeta; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cuenta_club_tarjeta ON public.cuenta_club USING btree (numero_tarjeta);


--
-- Name: idx_det_carrito_asiento; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_det_carrito_asiento ON public.detalle_carrito USING btree (asiento_id) WHERE (asiento_id IS NOT NULL);


--
-- Name: idx_det_carrito_producto; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_det_carrito_producto ON public.detalle_carrito USING btree (producto_id) WHERE (producto_id IS NOT NULL);


--
-- Name: idx_det_pers_carrito; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_det_pers_carrito ON public.detalle_personalizacion USING btree (detalle_carrito_id);


--
-- Name: idx_det_pers_opcion; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_det_pers_opcion ON public.detalle_personalizacion USING btree (opcion_id);


--
-- Name: idx_det_venta_bol_tipo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_det_venta_bol_tipo ON public.detalle_venta_boleto USING btree (tipo_boleto_id);


--
-- Name: idx_det_venta_bol_venta; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_det_venta_bol_venta ON public.detalle_venta_boleto USING btree (venta_id);


--
-- Name: idx_det_venta_prod_producto; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_det_venta_prod_producto ON public.detalle_venta_producto USING btree (producto_id);


--
-- Name: idx_det_venta_prod_venta; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_det_venta_prod_venta ON public.detalle_venta_producto USING btree (venta_id);


--
-- Name: idx_detalle_carrito; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_detalle_carrito ON public.detalle_carrito USING btree (carrito_id);


--
-- Name: idx_detalle_catalogo_cat; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_detalle_catalogo_cat ON public.detalle_catalogo USING btree (catalogo_id);


--
-- Name: idx_detalle_catalogo_prod; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_detalle_catalogo_prod ON public.detalle_catalogo USING btree (producto_id);


--
-- Name: idx_detalle_puntos_socio; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_detalle_puntos_socio ON public.detalle_puntos USING btree (socio_id);


--
-- Name: idx_detalle_puntos_venta; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_detalle_puntos_venta ON public.detalle_puntos USING btree (venta_id);


--
-- Name: idx_detalle_venta_producto_catalogo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_detalle_venta_producto_catalogo ON public.detalle_venta_producto USING btree (detalle_catalogo_id);


--
-- Name: idx_disp_mod_catalogo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_disp_mod_catalogo ON public.disponibilidad_modificador USING btree (catalogo_id);


--
-- Name: idx_empleado_complejo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_empleado_complejo ON public.empleado USING btree (complejo_id);


--
-- Name: idx_empleado_rol; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_empleado_rol ON public.empleado USING btree (rol_id);


--
-- Name: idx_folio_socio; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_folio_socio ON public.folio USING btree (socio_id) WHERE (socio_id IS NOT NULL);


--
-- Name: idx_folio_venta; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_folio_venta ON public.folio USING btree (venta_id) WHERE (venta_id IS NOT NULL);


--
-- Name: idx_funcion_fecha; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_funcion_fecha ON public.funcion USING btree (fecha_funcion);


--
-- Name: idx_funcion_formato; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_funcion_formato ON public.funcion USING btree (formato_id);


--
-- Name: idx_funcion_pelicula; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_funcion_pelicula ON public.funcion USING btree (pelicula_id);


--
-- Name: idx_funcion_preventa; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_funcion_preventa ON public.funcion USING btree (es_preventa) WHERE (es_preventa = true);


--
-- Name: idx_funcion_sala; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_funcion_sala ON public.funcion USING btree (sala_id);


--
-- Name: idx_garantia_complejo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_garantia_complejo ON public.garantia_reclamo USING btree (complejo_id);


--
-- Name: idx_garantia_pelicula; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_garantia_pelicula ON public.garantia_reclamo USING btree (pelicula_id);


--
-- Name: idx_historial_detalle; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_historial_detalle ON public.historial_producto USING btree (detalle_id, fecha_cambio DESC);


--
-- Name: idx_otp_correo_exp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_otp_correo_exp ON public.otp_verificacion USING btree (correo, expiracion) WHERE (usado = false);


--
-- Name: idx_pago_venta_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pago_venta_id ON public.pago USING btree (venta_id);


--
-- Name: idx_pelicula_categoria; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pelicula_categoria ON public.pelicula USING btree (categoria);


--
-- Name: idx_pelicula_persona_persona; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pelicula_persona_persona ON public.pelicula_persona USING btree (persona_id);


--
-- Name: idx_pelicula_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pelicula_slug ON public.pelicula USING btree (slug);


--
-- Name: idx_pelicula_vista; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pelicula_vista ON public.pelicula USING btree (vista_id);


--
-- Name: idx_pers_venta_det_prod; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pers_venta_det_prod ON public.personalizacion_venta USING btree (detalle_venta_producto_id);


--
-- Name: idx_pers_venta_opcion; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pers_venta_opcion ON public.personalizacion_venta USING btree (opcion_id);


--
-- Name: idx_precio_boleto_area; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_precio_boleto_area ON public.precio_boleto USING btree (complejo_id, area_category_code);


--
-- Name: idx_prod_dulceria_categoria; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_prod_dulceria_categoria ON public.producto_dulceria USING btree (categoria_id);


--
-- Name: idx_promocion_nivel; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_promocion_nivel ON public.promocion USING btree (nivel_id);


--
-- Name: idx_punto_venta_complejo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_punto_venta_complejo ON public.punto_venta USING btree (complejo_id);


--
-- Name: idx_sala_formato_formato; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sala_formato_formato ON public.sala_formato_sala USING btree (formato_id);


--
-- Name: idx_sesion_admin_usuario_activa; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sesion_admin_usuario_activa ON public.sesion_admin USING btree (usuario_admin_id) WHERE (revocada = false);


--
-- Name: idx_sesion_empleado; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sesion_empleado ON public.sesion USING btree (empleado_id);


--
-- Name: idx_sesion_pv; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sesion_pv ON public.sesion USING btree (punto_venta_id);


--
-- Name: idx_venta_complejo_fecha; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_venta_complejo_fecha ON public.venta USING btree (complejo_id, fecha_venta DESC);


--
-- Name: idx_venta_fecha; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_venta_fecha ON public.venta USING btree (fecha_venta DESC);


--
-- Name: idx_venta_sesion; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_venta_sesion ON public.venta USING btree (sesion_id);


--
-- Name: idx_venta_socio; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_venta_socio ON public.venta USING btree (socio_id);


--
-- Name: uq_detalle_venta_boleto_asiento_activo; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_detalle_venta_boleto_asiento_activo ON public.detalle_venta_boleto USING btree (asiento_id) WHERE ((estado)::text = 'activo'::text);


--
-- Name: uq_pago_proveedor_referencia; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_pago_proveedor_referencia ON public.pago USING btree (proveedor, referencia_proveedor) WHERE (referencia_proveedor IS NOT NULL);


--
-- Name: uq_venta_carrito_activo; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_venta_carrito_activo ON public.venta USING btree (carrito_id) WHERE ((carrito_id IS NOT NULL) AND ((estado)::text <> 'cancelada'::text));


--
-- Name: asiento trg_check_asiento_vendido; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_check_asiento_vendido BEFORE UPDATE OF estado ON public.asiento FOR EACH ROW WHEN (((new.estado)::text = 'vendido'::text)) EXECUTE FUNCTION public.fn_check_asiento_vendido();


--
-- Name: sala_formato_sala trg_check_formato_proyeccion; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_check_formato_proyeccion BEFORE INSERT OR UPDATE ON public.sala_formato_sala FOR EACH ROW EXECUTE FUNCTION public.fn_check_formato_proyeccion();


--
-- Name: funcion trg_check_funcion_formato_sala; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_check_funcion_formato_sala BEFORE INSERT OR UPDATE OF sala_id, formato_id ON public.funcion FOR EACH ROW EXECUTE FUNCTION public.fn_check_funcion_formato_sala();


--
-- Name: garantia_reclamo trg_check_garantia_categoria; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_check_garantia_categoria BEFORE INSERT ON public.garantia_reclamo FOR EACH ROW EXECUTE FUNCTION public.fn_check_garantia_categoria();


--
-- Name: funcion trg_generar_asientos; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_generar_asientos AFTER INSERT ON public.funcion FOR EACH ROW EXECUTE FUNCTION public.fn_generar_asientos();


--
-- Name: detalle_catalogo trg_registrar_historial_precio; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_registrar_historial_precio AFTER UPDATE OF precio_actual ON public.detalle_catalogo FOR EACH ROW EXECUTE FUNCTION public.fn_registrar_historial_precio();


--
-- Name: detalle_puntos trg_update_puntos_cache; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_update_puntos_cache AFTER INSERT OR DELETE OR UPDATE ON public.detalle_puntos FOR EACH ROW EXECUTE FUNCTION public.fn_update_puntos_cache();


--
-- Name: asiento asiento_funcion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.asiento
    ADD CONSTRAINT asiento_funcion_id_fkey FOREIGN KEY (funcion_id) REFERENCES public.funcion(funcion_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: asiento_plantilla asiento_plantilla_sala_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.asiento_plantilla
    ADD CONSTRAINT asiento_plantilla_sala_id_fkey FOREIGN KEY (sala_id) REFERENCES public.sala(sala_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: auditoria_cambio auditoria_cambio_usuario_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auditoria_cambio
    ADD CONSTRAINT auditoria_cambio_usuario_admin_id_fkey FOREIGN KEY (usuario_admin_id) REFERENCES public.usuario_admin(usuario_admin_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: banner_promo_complejo banner_promo_complejo_banner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.banner_promo_complejo
    ADD CONSTRAINT banner_promo_complejo_banner_id_fkey FOREIGN KEY (banner_id) REFERENCES public.banner_promo(banner_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: banner_promo_complejo banner_promo_complejo_complejo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.banner_promo_complejo
    ADD CONSTRAINT banner_promo_complejo_complejo_id_fkey FOREIGN KEY (complejo_id) REFERENCES public.complejo(complejo_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: carrito carrito_sesion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.carrito
    ADD CONSTRAINT carrito_sesion_id_fkey FOREIGN KEY (sesion_id) REFERENCES public.sesion(sesion_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: carrito carrito_socio_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.carrito
    ADD CONSTRAINT carrito_socio_id_fkey FOREIGN KEY (socio_id) REFERENCES public.cuenta_club(socio_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: catalogo_complejo catalogo_complejo_complejo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalogo_complejo
    ADD CONSTRAINT catalogo_complejo_complejo_id_fkey FOREIGN KEY (complejo_id) REFERENCES public.complejo(complejo_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: complejo complejo_ciudad_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.complejo
    ADD CONSTRAINT complejo_ciudad_id_fkey FOREIGN KEY (ciudad_id) REFERENCES public.ciudad(ciudad_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: corte_caja corte_caja_sesion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corte_caja
    ADD CONSTRAINT corte_caja_sesion_id_fkey FOREIGN KEY (sesion_id) REFERENCES public.sesion(sesion_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: cuenta_club cuenta_club_nivel_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cuenta_club
    ADD CONSTRAINT cuenta_club_nivel_id_fkey FOREIGN KEY (nivel_id) REFERENCES public.nivel_club(nivel_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_carrito detalle_carrito_asiento_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_carrito
    ADD CONSTRAINT detalle_carrito_asiento_id_fkey FOREIGN KEY (asiento_id) REFERENCES public.asiento(asiento_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_carrito detalle_carrito_carrito_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_carrito
    ADD CONSTRAINT detalle_carrito_carrito_id_fkey FOREIGN KEY (carrito_id) REFERENCES public.carrito(carrito_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: detalle_carrito detalle_carrito_producto_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_carrito
    ADD CONSTRAINT detalle_carrito_producto_id_fkey FOREIGN KEY (producto_id) REFERENCES public.producto_dulceria(producto_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_carrito detalle_carrito_promocion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_carrito
    ADD CONSTRAINT detalle_carrito_promocion_id_fkey FOREIGN KEY (promocion_id) REFERENCES public.promocion(promocion_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: detalle_carrito detalle_carrito_tipo_boleto_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_carrito
    ADD CONSTRAINT detalle_carrito_tipo_boleto_id_fkey FOREIGN KEY (tipo_boleto_id) REFERENCES public.tipo_boleto(tipo_boleto_id);


--
-- Name: detalle_catalogo detalle_catalogo_catalogo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_catalogo
    ADD CONSTRAINT detalle_catalogo_catalogo_id_fkey FOREIGN KEY (catalogo_id) REFERENCES public.catalogo_complejo(catalogo_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_catalogo detalle_catalogo_producto_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_catalogo
    ADD CONSTRAINT detalle_catalogo_producto_id_fkey FOREIGN KEY (producto_id) REFERENCES public.producto_dulceria(producto_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_personalizacion detalle_personalizacion_detalle_carrito_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_personalizacion
    ADD CONSTRAINT detalle_personalizacion_detalle_carrito_id_fkey FOREIGN KEY (detalle_carrito_id) REFERENCES public.detalle_carrito(detalle_carrito_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: detalle_personalizacion detalle_personalizacion_opcion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_personalizacion
    ADD CONSTRAINT detalle_personalizacion_opcion_id_fkey FOREIGN KEY (opcion_id) REFERENCES public.modificador_opcion(opcion_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_puntos detalle_puntos_socio_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_puntos
    ADD CONSTRAINT detalle_puntos_socio_id_fkey FOREIGN KEY (socio_id) REFERENCES public.cuenta_club(socio_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_puntos detalle_puntos_venta_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_puntos
    ADD CONSTRAINT detalle_puntos_venta_id_fkey FOREIGN KEY (venta_id) REFERENCES public.venta(venta_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: detalle_venta_boleto detalle_venta_boleto_asiento_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_boleto
    ADD CONSTRAINT detalle_venta_boleto_asiento_id_fkey FOREIGN KEY (asiento_id) REFERENCES public.asiento(asiento_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_venta_boleto detalle_venta_boleto_tipo_boleto_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_boleto
    ADD CONSTRAINT detalle_venta_boleto_tipo_boleto_id_fkey FOREIGN KEY (tipo_boleto_id) REFERENCES public.tipo_boleto(tipo_boleto_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_venta_boleto detalle_venta_boleto_venta_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_boleto
    ADD CONSTRAINT detalle_venta_boleto_venta_id_fkey FOREIGN KEY (venta_id) REFERENCES public.venta(venta_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_venta_producto detalle_venta_producto_detalle_catalogo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_producto
    ADD CONSTRAINT detalle_venta_producto_detalle_catalogo_id_fkey FOREIGN KEY (detalle_catalogo_id) REFERENCES public.detalle_catalogo(detalle_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_venta_producto detalle_venta_producto_producto_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_producto
    ADD CONSTRAINT detalle_venta_producto_producto_id_fkey FOREIGN KEY (producto_id) REFERENCES public.producto_dulceria(producto_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_venta_producto detalle_venta_producto_venta_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_producto
    ADD CONSTRAINT detalle_venta_producto_venta_id_fkey FOREIGN KEY (venta_id) REFERENCES public.venta(venta_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_venta_promocion detalle_venta_promocion_promocion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_promocion
    ADD CONSTRAINT detalle_venta_promocion_promocion_id_fkey FOREIGN KEY (promocion_id) REFERENCES public.promocion(promocion_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: detalle_venta_promocion detalle_venta_promocion_venta_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.detalle_venta_promocion
    ADD CONSTRAINT detalle_venta_promocion_venta_id_fkey FOREIGN KEY (venta_id) REFERENCES public.venta(venta_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: disponibilidad_modificador disponibilidad_modificador_catalogo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disponibilidad_modificador
    ADD CONSTRAINT disponibilidad_modificador_catalogo_id_fkey FOREIGN KEY (catalogo_id) REFERENCES public.catalogo_complejo(catalogo_id) ON DELETE CASCADE;


--
-- Name: disponibilidad_modificador disponibilidad_modificador_opcion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disponibilidad_modificador
    ADD CONSTRAINT disponibilidad_modificador_opcion_id_fkey FOREIGN KEY (opcion_id) REFERENCES public.modificador_opcion(opcion_id) ON DELETE CASCADE;


--
-- Name: empleado empleado_complejo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.empleado
    ADD CONSTRAINT empleado_complejo_id_fkey FOREIGN KEY (complejo_id) REFERENCES public.complejo(complejo_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: empleado empleado_rol_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.empleado
    ADD CONSTRAINT empleado_rol_id_fkey FOREIGN KEY (rol_id) REFERENCES public.rol(rol_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: folio folio_socio_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.folio
    ADD CONSTRAINT folio_socio_id_fkey FOREIGN KEY (socio_id) REFERENCES public.cuenta_club(socio_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: folio folio_venta_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.folio
    ADD CONSTRAINT folio_venta_id_fkey FOREIGN KEY (venta_id) REFERENCES public.venta(venta_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: funcion funcion_formato_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funcion
    ADD CONSTRAINT funcion_formato_id_fkey FOREIGN KEY (formato_id) REFERENCES public.formato_sala(formato_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: funcion funcion_pelicula_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funcion
    ADD CONSTRAINT funcion_pelicula_id_fkey FOREIGN KEY (pelicula_id) REFERENCES public.pelicula(pelicula_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: funcion funcion_sala_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funcion
    ADD CONSTRAINT funcion_sala_id_fkey FOREIGN KEY (sala_id) REFERENCES public.sala(sala_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: garantia_reclamo garantia_reclamo_complejo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garantia_reclamo
    ADD CONSTRAINT garantia_reclamo_complejo_id_fkey FOREIGN KEY (complejo_id) REFERENCES public.complejo(complejo_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: garantia_reclamo garantia_reclamo_pelicula_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garantia_reclamo
    ADD CONSTRAINT garantia_reclamo_pelicula_id_fkey FOREIGN KEY (pelicula_id) REFERENCES public.pelicula(pelicula_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: garantia_reclamo garantia_reclamo_venta_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garantia_reclamo
    ADD CONSTRAINT garantia_reclamo_venta_id_fkey FOREIGN KEY (venta_id) REFERENCES public.venta(venta_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: historial_producto historial_producto_detalle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.historial_producto
    ADD CONSTRAINT historial_producto_detalle_id_fkey FOREIGN KEY (detalle_id) REFERENCES public.detalle_catalogo(detalle_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: modificador_opcion modificador_opcion_regla_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.modificador_opcion
    ADD CONSTRAINT modificador_opcion_regla_id_fkey FOREIGN KEY (regla_id) REFERENCES public.modificador_regla(regla_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: modificador_regla modificador_regla_producto_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.modificador_regla
    ADD CONSTRAINT modificador_regla_producto_id_fkey FOREIGN KEY (producto_id) REFERENCES public.producto_dulceria(producto_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: pago pago_venta_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pago
    ADD CONSTRAINT pago_venta_id_fkey FOREIGN KEY (venta_id) REFERENCES public.venta(venta_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: pelicula_persona pelicula_persona_pelicula_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pelicula_persona
    ADD CONSTRAINT pelicula_persona_pelicula_id_fkey FOREIGN KEY (pelicula_id) REFERENCES public.pelicula(pelicula_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: pelicula_persona pelicula_persona_persona_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pelicula_persona
    ADD CONSTRAINT pelicula_persona_persona_id_fkey FOREIGN KEY (persona_id) REFERENCES public.persona(persona_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: personalizacion_venta personalizacion_venta_detalle_venta_producto_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.personalizacion_venta
    ADD CONSTRAINT personalizacion_venta_detalle_venta_producto_id_fkey FOREIGN KEY (detalle_venta_producto_id) REFERENCES public.detalle_venta_producto(detalle_producto_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: personalizacion_venta personalizacion_venta_opcion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.personalizacion_venta
    ADD CONSTRAINT personalizacion_venta_opcion_id_fkey FOREIGN KEY (opcion_id) REFERENCES public.modificador_opcion(opcion_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: precio_boleto precio_boleto_complejo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.precio_boleto
    ADD CONSTRAINT precio_boleto_complejo_id_fkey FOREIGN KEY (complejo_id) REFERENCES public.complejo(complejo_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: precio_boleto precio_boleto_formato_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.precio_boleto
    ADD CONSTRAINT precio_boleto_formato_id_fkey FOREIGN KEY (formato_id) REFERENCES public.formato_sala(formato_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: precio_boleto precio_boleto_tipo_boleto_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.precio_boleto
    ADD CONSTRAINT precio_boleto_tipo_boleto_id_fkey FOREIGN KEY (tipo_boleto_id) REFERENCES public.tipo_boleto(tipo_boleto_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: producto_dulceria producto_dulceria_categoria_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.producto_dulceria
    ADD CONSTRAINT producto_dulceria_categoria_id_fkey FOREIGN KEY (categoria_id) REFERENCES public.categoria_dulceria(categoria_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: promocion_complejo promocion_complejo_complejo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promocion_complejo
    ADD CONSTRAINT promocion_complejo_complejo_id_fkey FOREIGN KEY (complejo_id) REFERENCES public.complejo(complejo_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: promocion_complejo promocion_complejo_promocion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promocion_complejo
    ADD CONSTRAINT promocion_complejo_promocion_id_fkey FOREIGN KEY (promocion_id) REFERENCES public.promocion(promocion_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: promocion promocion_nivel_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promocion
    ADD CONSTRAINT promocion_nivel_id_fkey FOREIGN KEY (nivel_id) REFERENCES public.nivel_club(nivel_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: punto_venta punto_venta_complejo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.punto_venta
    ADD CONSTRAINT punto_venta_complejo_id_fkey FOREIGN KEY (complejo_id) REFERENCES public.complejo(complejo_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: rol_permiso rol_permiso_permiso_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rol_permiso
    ADD CONSTRAINT rol_permiso_permiso_id_fkey FOREIGN KEY (permiso_id) REFERENCES public.permiso(permiso_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: rol_permiso rol_permiso_rol_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rol_permiso
    ADD CONSTRAINT rol_permiso_rol_id_fkey FOREIGN KEY (rol_id) REFERENCES public.rol(rol_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: sala sala_complejo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sala
    ADD CONSTRAINT sala_complejo_id_fkey FOREIGN KEY (complejo_id) REFERENCES public.complejo(complejo_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sala_formato_sala sala_formato_sala_formato_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sala_formato_sala
    ADD CONSTRAINT sala_formato_sala_formato_id_fkey FOREIGN KEY (formato_id) REFERENCES public.formato_sala(formato_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sala_formato_sala sala_formato_sala_sala_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sala_formato_sala
    ADD CONSTRAINT sala_formato_sala_sala_id_fkey FOREIGN KEY (sala_id) REFERENCES public.sala(sala_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: sesion_admin sesion_admin_usuario_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sesion_admin
    ADD CONSTRAINT sesion_admin_usuario_admin_id_fkey FOREIGN KEY (usuario_admin_id) REFERENCES public.usuario_admin(usuario_admin_id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: sesion sesion_empleado_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sesion
    ADD CONSTRAINT sesion_empleado_id_fkey FOREIGN KEY (empleado_id) REFERENCES public.empleado(empleado_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sesion sesion_punto_venta_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sesion
    ADD CONSTRAINT sesion_punto_venta_id_fkey FOREIGN KEY (punto_venta_id) REFERENCES public.punto_venta(punto_venta_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: usuario_admin usuario_admin_complejo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usuario_admin
    ADD CONSTRAINT usuario_admin_complejo_id_fkey FOREIGN KEY (complejo_id) REFERENCES public.complejo(complejo_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: usuario_admin usuario_admin_empleado_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usuario_admin
    ADD CONSTRAINT usuario_admin_empleado_id_fkey FOREIGN KEY (empleado_id) REFERENCES public.empleado(empleado_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: usuario_admin usuario_admin_rol_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usuario_admin
    ADD CONSTRAINT usuario_admin_rol_id_fkey FOREIGN KEY (rol_id) REFERENCES public.rol(rol_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: venta venta_cancelado_por_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.venta
    ADD CONSTRAINT venta_cancelado_por_admin_id_fkey FOREIGN KEY (cancelado_por_admin_id) REFERENCES public.usuario_admin(usuario_admin_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: venta venta_carrito_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.venta
    ADD CONSTRAINT venta_carrito_id_fkey FOREIGN KEY (carrito_id) REFERENCES public.carrito(carrito_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: venta venta_complejo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.venta
    ADD CONSTRAINT venta_complejo_id_fkey FOREIGN KEY (complejo_id) REFERENCES public.complejo(complejo_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: venta venta_sesion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.venta
    ADD CONSTRAINT venta_sesion_id_fkey FOREIGN KEY (sesion_id) REFERENCES public.sesion(sesion_id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: venta venta_socio_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.venta
    ADD CONSTRAINT venta_socio_id_fkey FOREIGN KEY (socio_id) REFERENCES public.cuenta_club(socio_id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--



-- Cambio pendiente de aplicar en el servidor: backend/db/2026-12-lentes-3d.sql.
-- Al regenerar este archivo con pg_dump después de aplicarlo, quitar este bloque.
ALTER TABLE public.complejo ADD COLUMN cargo_lentes_3d numeric(8,2) NOT NULL DEFAULT 0
    CONSTRAINT ck_complejo_cargo_lentes_3d CHECK (cargo_lentes_3d >= 0 AND cargo_lentes_3d <= 100);

-- Migración de promociones v1 (migration_promociones_v1.sql), ya aplicada en cinepolis_vision el 9 de diciembre de 2026.
-- Solo lo que usa gestión, con las mismas reglas que la base. Al regenerar este archivo con pg_dump, quitar este bloque.
CREATE TABLE public.cat_tipo_promocion (
    codigo character varying(50) PRIMARY KEY,
    nombre character varying(80) NOT NULL,
    descripcion text,
    activo boolean DEFAULT true NOT NULL
);
INSERT INTO public.cat_tipo_promocion (codigo, nombre, descripcion) VALUES
    ('2x1', '2x1', 'Dos boletos al precio de uno en funciones elegibles'),
    ('beneficio_nivel', 'Beneficio de nivel', 'Beneficio exclusivo por nivel de Club Cinépolis'),
    ('combo', 'Combo promocional', 'Beneficio aplicable a paquetes o productos de dulcería'),
    ('descuento', 'Descuento', 'Reducción porcentual o de monto fijo sobre el subtotal'),
    ('precio_especial', 'Precio especial', 'Tarifa fija preferencial por boleto o producto');

ALTER TABLE public.promocion DROP CONSTRAINT promocion_tipo_promocion_check;
ALTER TABLE public.promocion ALTER COLUMN tipo_promocion TYPE character varying(50);
ALTER TABLE public.promocion
    ADD COLUMN activo boolean DEFAULT true NOT NULL,
    ADD COLUMN aplica_a character varying(20) DEFAULT 'boletos' NOT NULL,
    ADD COLUMN tipo_beneficio character varying(25),
    ADD COLUMN valor numeric(10,2),
    ADD COLUMN producto_regalo_id integer,
    ADD COLUMN dias_semana smallint[],
    ADD COLUMN tipos_sala character varying(30)[],
    ADD COLUMN hora_inicio_min time without time zone,
    ADD COLUMN hora_inicio_max time without time zone,
    ADD COLUMN boletos_min smallint,
    ADD COLUMN boletos_max smallint,
    ADD COLUMN cupo_por_socio integer,
    ADD COLUMN periodo_cupo character varying(20),
    ADD COLUMN acumulable boolean DEFAULT false NOT NULL,
    ADD COLUMN aplica_en_linea boolean DEFAULT true NOT NULL,
    ADD COLUMN requiere_folio boolean DEFAULT false NOT NULL,
    ADD CONSTRAINT promocion_tipo_promocion_fkey FOREIGN KEY (tipo_promocion) REFERENCES public.cat_tipo_promocion(codigo) ON UPDATE CASCADE ON DELETE RESTRICT,
    ADD CONSTRAINT promocion_producto_regalo_id_fkey FOREIGN KEY (producto_regalo_id) REFERENCES public.producto_dulceria(producto_id) ON UPDATE CASCADE ON DELETE RESTRICT,
    ADD CONSTRAINT promocion_aplica_a_check CHECK (aplica_a IN ('boletos', 'dulceria', 'ambos')),
    ADD CONSTRAINT promocion_tipo_beneficio_check CHECK (tipo_beneficio IS NULL OR tipo_beneficio IN ('2x1', 'porcentaje', 'precio_fijo', 'monto_fijo', 'producto_gratis')),
    ADD CONSTRAINT promocion_valor_consistencia_check CHECK (
        (tipo_beneficio IS NULL AND valor IS NULL AND producto_regalo_id IS NULL)
        OR (tipo_beneficio = '2x1' AND valor IS NULL AND producto_regalo_id IS NULL)
        OR (tipo_beneficio = 'porcentaje' AND valor > 0 AND valor <= 100 AND producto_regalo_id IS NULL)
        OR (tipo_beneficio = 'precio_fijo' AND valor >= 0 AND producto_regalo_id IS NULL)
        OR (tipo_beneficio = 'monto_fijo' AND valor > 0 AND producto_regalo_id IS NULL)
        OR (tipo_beneficio = 'producto_gratis' AND producto_regalo_id IS NOT NULL AND (valor IS NULL OR valor = 0))),
    ADD CONSTRAINT promocion_dias_semana_check CHECK (dias_semana IS NULL OR (cardinality(dias_semana) > 0 AND dias_semana <@ ARRAY[0,1,2,3,4,5,6]::smallint[])),
    ADD CONSTRAINT promocion_tipos_sala_check CHECK (tipos_sala IS NULL OR cardinality(tipos_sala) > 0),
    ADD CONSTRAINT promocion_horario_check CHECK (hora_inicio_min IS NULL OR hora_inicio_max IS NULL OR hora_inicio_max > hora_inicio_min),
    ADD CONSTRAINT promocion_boletos_rango_check CHECK ((boletos_min IS NULL OR boletos_min > 0) AND (boletos_max IS NULL OR boletos_max > 0)
        AND (boletos_min IS NULL OR boletos_max IS NULL OR boletos_max >= boletos_min)),
    ADD CONSTRAINT promocion_cupo_socio_check CHECK ((cupo_por_socio IS NULL AND periodo_cupo IS NULL)
        OR (cupo_por_socio > 0 AND periodo_cupo IN ('dia', 'semana', 'mes', 'semestre', 'vigencia')));

CREATE TABLE public.promocion_formato (
    promocion_id integer NOT NULL REFERENCES public.promocion(promocion_id) ON UPDATE CASCADE ON DELETE CASCADE,
    formato_id integer NOT NULL REFERENCES public.formato_sala(formato_id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT pk_promocion_formato PRIMARY KEY (promocion_id, formato_id)
);

ALTER TABLE public.banner_promo ADD COLUMN promocion_id integer REFERENCES public.promocion(promocion_id) ON DELETE SET NULL;

-- Folios y descuentos de la misma migración de promociones v1.
ALTER TABLE public.folio DROP CONSTRAINT folio_tipo_folio_check;
ALTER TABLE public.folio DROP CONSTRAINT folio_tipo_uso_check;
ALTER TABLE public.folio
    ALTER COLUMN tipo_uso TYPE character varying(10),
    ADD COLUMN promocion_id integer REFERENCES public.promocion(promocion_id) ON UPDATE CASCADE ON DELETE RESTRICT,
    ADD COLUMN fecha_vencimiento date,
    ADD COLUMN usos_max integer DEFAULT 1,
    ADD COLUMN usos integer DEFAULT 0 NOT NULL,
    ADD CONSTRAINT folio_tipo_folio_check CHECK (tipo_folio IN ('Compra', 'Corporativo', 'Mastercard2x1', 'Cinepass', 'Promocional')),
    ADD CONSTRAINT folio_tipo_uso_check CHECK (tipo_uso IN ('boletos', 'alimentos', 'ambos')),
    ADD CONSTRAINT folio_usos_check CHECK (usos >= 0 AND (usos_max IS NULL OR (usos_max > 0 AND usos <= usos_max)));
ALTER TABLE public.venta ADD COLUMN descuento_total numeric(10,2) DEFAULT 0.00 NOT NULL CHECK (descuento_total >= 0);
ALTER TABLE public.detalle_venta_promocion
    ADD COLUMN monto_descuento numeric(10,2) DEFAULT 0.00 NOT NULL CHECK (monto_descuento >= 0),
    ADD COLUMN folio_id integer REFERENCES public.folio(folio_id) ON UPDATE CASCADE ON DELETE RESTRICT;

-- Cargos adicionales por boleto (lentes 3D), como en cinepolis_vision: la página web los copia del carrito a la venta.
ALTER TABLE public.detalle_venta_boleto
    ADD COLUMN cargo_extra numeric(10,2) DEFAULT 0 NOT NULL,
    ADD COLUMN concepto_extra character varying(100);
ALTER TABLE public.venta ADD COLUMN cargo_extra_total numeric(10,2) DEFAULT 0 NOT NULL;
