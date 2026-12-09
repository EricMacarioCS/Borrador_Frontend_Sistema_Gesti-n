# Base visual y despliegue

Lo que comparten todas las pantallas y cómo se publica el sistema.

## Base visual (`src/styles/base.css`)

| Pieza | Clase | Uso |
| --- | --- | --- |
| Encabezado de cada pantalla | `.page-head` con `.eyebrow` + `h1` | Etiqueta pequeña en color de marca y título grande en mayúsculas. Sin subtítulo gris salvo que explique algo necesario. |
| Opciones de un clic | `.chips` + `.chip` | Filtros (`aria-pressed`) y elecciones (`role="radio"` + `aria-checked`). La elegida se rellena con el color de marca. `.chips-small` para atajos y `.chip-danger` para "Baja". |
| Etiqueta que se puede quitar | `span.chip` con un botón dentro | Fechas elegidas, reparto. |

Antes cada módulo tenía su copia (`pro-chip`, `ban-chip`, `emp-chip`, `dul-chip`, `set-chip`, y seis títulos iguales). Ahora hay una sola definición; cambiar el color o el tamaño se hace en un lugar.

Otros cambios visibles:

- Todas las pantallas usan el mismo título (antes Películas, Funciones y Complejos tenían otro tamaño y letra).
- El menú dice **Inicio** en lugar de "Panel principal".
- En *Funciones y horarios*, los atajos Hoy, 7 días y 14 días son chips y se resalta el que está activo.

### Modo oscuro y color

- El modo oscuro usa superficies casi neutras (sin el resplandor rojizo de fondo), bordes finos y menos sombra de neón; la marca se aclara un poco para leerse sobre oscuro.
- Las cifras (Inicio, Complejos) son tarjetas con borde: el tono va solo en el ícono y en el número, igual en claro y en oscuro.
- Los grupos de opciones (`.chips`) ya no llevan un color por opción: todas en un tono neutro y la elegida con el color de marca.

### Selector de complejo y carga

- `shared/ui/ComplexPicker`: reemplaza al `<select>` de complejo en Inicio, Tarifas y Empleados. Es una píldora con el complejo elegido; al abrirla sale una ventana con buscador (por complejo o ciudad) y la lista agrupada por ciudad, con corona en los VIP. Se maneja con flechas, Enter y Escape. La ventana va en `<body>` con posición fija para que ninguna tarjeta la recorte.
- `shared/ui/Loader`: animación de carga de la marca con dos variantes. `arrow` (la de siempre): una flecha circular que gira, con la cola punteada, luego en guiones y luego continua. `orbs`: cuatro círculos (dos de marca y dos grises) que se juntan, se abren, giran un cuarto de vuelta y se vuelven a juntar; se usa arriba al cambiar de módulo. La flecha se ve al arrancar el sistema («Cargando el sistema…») y sobre las siluetas de `StateView` mientras llega la información. Con «reducir movimiento» se calma.

### Tarjetas agrupadas

- `shared/ui/CardCarousel`: cuando hay varias tarjetas de la misma categoría, van en una fila que se desliza con flechas y «N de M»; la de enfrente se ve completa y las demás un poco atrás. Si todas caben no hay flechas, y con una sola tarjeta no hay carrusel.
- Se usa en Complejos (por ciudad), Promociones (por tipo) y Banners (por dónde salen: «Toda la cadena» primero y luego los complejos por nombre). Los grupos de una sola tarjeta se acomodan lado a lado (`.card-groups`) para no dejar renglones vacíos.

## Despliegue (`deploy/`, `Dockerfile`)

```mermaid
flowchart LR
  navegador -->|HTTPS| Kong
  Kong -->|/api| API[".NET API"]
  Kong -->|todo lo demás| nginx["nginx sin privilegios (puerto 8080)"]
  nginx --> estaticos["dist/ + config.json generado al arrancar"]
```

| Riesgo | Cómo se cubre |
| --- | --- |
| Inyección de scripts | `Content-Security-Policy` con `script-src 'self'`, `object-src 'none'`, `base-uri 'self'`. |
| Incrustar el sistema en otro sitio (clickjacking) | `frame-ancestors 'none'` y `X-Frame-Options: DENY`. |
| Otra pestaña manipula la ventana | **Nuevo:** `Cross-Origin-Opener-Policy: same-origin`. |
| Otros sitios cargan nuestros archivos | **Nuevo:** `Cross-Origin-Resource-Policy: same-origin` y `X-Permitted-Cross-Domain-Policies: none`. |
| Peticiones raras al servidor de archivos | **Nuevo:** solo `GET` y `HEAD`; lo demás responde 405. |
| Archivos ocultos publicados por error (`.env`, `.git`) | **Nuevo:** cualquier ruta con `/.` responde 404 (además de `.dockerignore`). |
| Código fuente expuesto | Los `.map` se borran de la imagen y nginx responde 404. |
| Permisos del navegador | `Permissions-Policy` apaga cámara, micrófono, ubicación, pagos y USB. |
| Contenedor con privilegios | Imagen `nginx-unprivileged` (usuario 101, puerto 8080). |
| Configuración incorrecta | `40-runtime-config.sh` valida `API_MODE` e `IDLE_MINUTES` y escapa los textos antes de escribir `config.json`. |
| HTTPS | Lo termina Kong, que agrega HSTS. |

Para revisar la configuración de nginx antes de publicar:

```bash
docker build -t gestion .
docker run --rm gestion nginx -t
docker run --rm -p 8080:8080 gestion   # y abrir http://localhost:8080
curl -sI http://localhost:8080/ | grep -i -E "content-security|cross-origin|x-frame"
```

## Rediseño con referencias (diciembre 2026)

Inspirado en tableros de referencia de Vane: tarjetas suaves y redondas, colores pastel para las cifras y modo noche. Se mantienen los colores de marca, la barra lateral oscura y el logo.

| Pieza | Dónde | Qué cambió |
| --- | --- | --- |
| Fondo y tarjetas | `styles/tokens.css`, `base.css` | Fondo con degradado muy suave; radios de 10, 14 y 20 px; sombras ligeras; barra superior translúcida. |
| Tonos pastel | `--pastel-*` y `--pastel-*-ink` | Azul, durazno, lila, menta y mantequilla. Siempre texto en el tono fuerte del mismo color (contraste AA). |
| Inicio | `features/dashboard` | Saludo con ilustración propia y accesos a lo más usado (según permisos), anillos de «Cómo va el día» y cifras en tarjetas pastel. |
| Anillo de avance | `shared/ui/ProgressRing.tsx` | Reutilizable: valor, total, etiqueta y detalle. |
| Modo noche | `app/theme` | Interruptor de día y noche en la barra superior. Solo se guarda la preferencia (`cp-theme`) en el navegador. Cambia las variables de color; la pantalla de acceso se queda clara. |

Para agregar un color nuevo, defínelo en `:root` y en `:root[data-theme='dark']` de `tokens.css`; no uses colores sueltos en los componentes.

### Color en opciones, buscadores y complejos (diciembre 2026)

- **Opciones de un clic** (`.chips > .chip`): cada opción del grupo toma un tono pastel de la marca (azul, menta, durazno, lila, mantequilla, en ese orden). La elegida se rellena con su tono fuerte. `chip-danger` sigue en rojo.
- **Buscadores**: la lupa (`svg.lucide-search`) se levanta e inclina al entrar al campo y se mueve en círculo mientras hay texto escrito, como si buscara. Usa `translate`/`rotate`/`scale` sueltos para no mover el centrado de cada buscador. Con «reducir movimiento» solo cambia de color.
- **Complejos y salas**: cifras en tarjetas pastel; ciudades y tarjetas sobrias (salas, asientos y apertura en mosaicos grises). Los VIP se distinguen en dorado: franja, ícono de corona, etiqueta y borde.
