# Backend del sistema de gestión

API de administración de la cadena (`/api/admin/v1`) para el frontend de este repositorio. Implementa el contrato de [`docs/contrato-api.md`](../docs/contrato-api.md) sobre la base `cinepolis_vision` en PostgreSQL.

**Stack:** .NET 10 con Minimal APIs, Dapper y Npgsql, como propone el documento de arquitectura del equipo. Usa .NET 10 porque es el SDK instalado y la versión LTS vigente.

## Ejecutar

Requisitos: .NET SDK 10 y acceso a la base, por Tailscale o con una copia local.

```powershell
cd src/Cinepolis.Gestion.Api

# Una sola vez: credenciales fuera del repositorio (se guardan en tu perfil de usuario)
dotnet user-secrets set "ConnectionStrings:CinepolisDb" "Host=...;Port=5432;Database=cinepolis_vision;Username=...;Password=..."
dotnet user-secrets set "Security:CsrfKey" "<32 bytes en Base64>"

# Una sola vez por base de datos: permisos y primera cuenta
dotnet run -- seed-admin --email admin@ejemplo.mx --password "<12 caracteres o más>" --role-id 1
dotnet run -- seed-admin --email gerente@ejemplo.mx --password "..." --role-id 16 --complex-id 19

dotnet run          # http://localhost:5080
```

`seed-admin` se puede repetir sin duplicar nada. Registra los 10 permisos en `permiso`; si el puesto todavía no tiene permisos, le da todos (sin `--complex-id`) o los de gerente de complejo (con `--complex-id`). Después crea o actualiza la cuenta en `usuario_admin`.

### Con el frontend

En la raíz del repositorio, crea `.env.local` con:

```
VITE_API_MODE=http
VITE_PROXY_TARGET=http://localhost:5080
```

Vite reenvía `/api` al backend. Al ser el mismo origen, no hace falta CORS y la cookie de sesión funciona. Después, `npm run dev` en la raíz y `dotnet run` aquí.

Se puede entrar con el correo o con el nombre de usuario. Una cuenta con complejo (`usuario_admin.complejo_id`) solo lee y modifica ese complejo; lo que es de toda la cadena (productos, categorías, tipos de boleto, puestos) solo lo cambia el administrador.

### Pruebas

```powershell
dotnet test                                   # todas (necesita Docker encendido)
dotnet test tests/Cinepolis.Gestion.Tests     # solo las del dominio, sin Docker
```

- **`Cinepolis.Gestion.Tests`**: reglas puras del dominio (planificador, catálogos, dinero, fechas).
- **`Cinepolis.Gestion.IntegrationTests`**: el API completo contra un PostgreSQL desechable que Testcontainers levanta en Docker. Carga el esquema real (`Database/schema.sql`) y datos ficticios (`Database/seed.sql`), así que no toca ni necesita la base compartida. Cubren:
  - sesión, bloqueo de cuentas y CSRF
  - alcance del gerente
  - conflictos de versión
  - funciones: traslapes, idempotencia y asientos generados por disparador
  - tarifas, dulcería e historial de precios
  - contenido, empleados y bitácora

Si cambia el esquema de la base, hay que regenerar `schema.sql` y quitarle las líneas `\restrict` y `\unrestrict` que agrega `pg_dump` 18:

```powershell
pg_dump --schema-only --no-owner --no-privileges -d cinepolis_vision > schema.sql
```

## Arquitectura

Monolito modular en cuatro proyectos. Las dependencias solo apuntan hacia adentro, y el compilador lo hace cumplir: Dominio no referencia a nadie, Aplicación solo a Dominio.

```
src/
  Cinepolis.Gestion.Domain          Reglas puras: planificador de funciones, catálogos de códigos, dinero, fechas, errores
  Cinepolis.Gestion.Application     Casos de uso por módulo y los puertos (interfaces) que necesitan
  Cinepolis.Gestion.Infrastructure  PostgreSQL con Dapper, contraseñas, reloj
  Cinepolis.Gestion.Api             HTTP: rutas, sesión por cookie, CSRF, permisos, Problem Details
tests/
  Cinepolis.Gestion.Tests             Pruebas del dominio (xUnit)
  Cinepolis.Gestion.IntegrationTests  API completo contra PostgreSQL en Docker (Testcontainers)
```

### Principios SOLID

| Principio | Dónde se ve |
| --- | --- |
| **Responsabilidad única** | Un servicio por módulo (`MoviesService`, `CatalogService`...). La dulcería se separa en productos de la cadena y catálogo por complejo. La traducción de códigos vive solo en `Codes`. Los endpoints solo traducen HTTP. |
| **Abierto/cerrado** | Otra forma de elegir sala al programar es otra `IRoomSelectionStrategy`, sin tocar el planificador. Los errores de infraestructura entran por `IExceptionTranslator`, así que agregar otra base no toca el manejador. |
| **Sustitución de Liskov** | Cualquier `IRoomSelectionStrategy` sirve al planificador mientras devuelva solo salas compatibles: el planificador no depende de cuál sea. |
| **Segregación de interfaces** | Un repositorio por módulo (`IMovieRepository`, `IScreeningRepository`...) con solo lo que ese caso de uso necesita; nada de un repositorio genérico. |
| **Inversión de dependencias** | Los casos de uso dependen de puertos (`IUnitOfWork`, `IAuditLog`, `IBusinessClock`, `ICurrentUser`...). Las implementaciones se conectan en `DependencyInjection.cs` y `Program.cs`. |

### Patrones

- **Repository** y **Unit of Work** (`DbSession`): todos los repositorios comparten la conexión y la transacción de la petición.
- **Strategy** (`IRoomSelectionStrategy`): cómo elegir sala al programar. Hoy prueba primero la que admite menos proyecciones.
- **Adapter** (`CodeMap`): convierte los valores en español de la BD (`MACRO XE`, `Silla de ruedas`) a los códigos del frontend (`macro-xe`, `accessible`). Cuando varios valores comparten un código, conserva el original al guardar.
- **Composition root** (`Program.cs`): el único lugar que decide qué implementación usa cada puerto.

## Decisiones

1. **Concurrencia optimista con `xmin`.** Ninguna tabla tiene columna `version`; la versión es el `xmin` de la fila, que PostgreSQL cambia en cada `UPDATE`. Para conjuntos de filas (plano de asientos, hoja de precios) es un hash de los `xmin`. Guardar sobre una versión vieja responde `409 VERSION_CONFLICT`.
2. **Sesión por cookie más CSRF**, no JWT. El frontend de gestión ya está hecho así, y para un panel interno es más seguro: la cookie es `HttpOnly` y `SameSite=Strict`. El token se genera al azar y en `sesion_admin` solo se guarda su SHA-256. El token CSRF es un HMAC del token de sesión, así que no se guarda en ningún lado. El JWT y el OTP del documento de arquitectura corresponden al sitio de clientes.
3. **Las reglas de la BD siguen mandando.** Los disparadores (`trg_generar_asientos`, `trg_check_funcion_formato_sala`, `trg_registrar_historial_precio`) hacen su trabajo. El backend valida antes para dar mensajes claros, y `PostgresExceptionTranslator` convierte cualquier restricción violada en un error del contrato.
4. **Funciones sin traslapes.** El planificador reserva 20 minutos de limpieza y compara minutos absolutos, así que también detecta choques que cruzan la medianoche. Al crear un lote, bloquea las salas (`FOR UPDATE`) y vuelve a planear, para que dos personas no programen la misma sala a la vez.
5. **Bitácora** en `auditoria_cambio`. El área y el resumen van en `datos_nuevos`, con `origen: "gestion"`.
6. **Contraseñas** con PBKDF2-SHA256 (600 000 iteraciones). Tras 5 intentos fallidos la cuenta se bloquea 15 minutos, y además hay un límite de 10 intentos por minuto por IP.

Todo sale de la base: no hay tablas, columnas ni archivos extra. Lo que se quitó porque la base no lo guarda: [docs/pendientes-bd.md](docs/pendientes-bd.md).
