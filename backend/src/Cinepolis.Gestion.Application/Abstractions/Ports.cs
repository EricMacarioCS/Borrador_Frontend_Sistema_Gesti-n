using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Application.Abstractions;

/// <summary>Usuario que hace la petición: permisos y alcance por complejo.</summary>
public interface ICurrentUser
{
    int UserId { get; }
    string Name { get; }
    IReadOnlyCollection<string> Permissions { get; }
    /// <summary><c>null</c>: toda la cadena. Una lista: solo esos complejos.</summary>
    IReadOnlyList<int>? ComplexIds { get; }
}

public static class CurrentUserExtensions
{
    public static bool InScope(this ICurrentUser user, int complexId) =>
        user.ComplexIds is null || user.ComplexIds.Contains(complexId);

    public static void RequireScope(this ICurrentUser user, int complexId)
    {
        if (!user.InScope(complexId)) throw Fail.Forbidden("No administras ese complejo.");
    }

    /// <summary>Lo que es de toda la cadena (productos, categorías) solo lo define quien la administra completa.</summary>
    public static void RequireChain(this ICurrentUser user, string detail)
    {
        if (user.ComplexIds is not null) throw Fail.Forbidden(detail);
    }
}

/// <summary>Reloj de negocio en la zona de los complejos (<c>America/Mexico_City</c>).</summary>
public interface IBusinessClock
{
    DateTimeOffset Now { get; }
    DateOnly Today { get; }
    TimeOnly TimeOfDay { get; }
    /// <summary>Convierte un <c>timestamp</c> sin zona de la BD (hora local de los complejos) a ISO 8601 con zona.</summary>
    string ToInstant(DateTime localWallClock);
    /// <summary>Hora local de pared para guardar en columnas <c>timestamp</c> sin zona.</summary>
    DateTime ToLocalWallClock(DateTimeOffset instant);
}

/// <summary>Unidad de trabajo: todo lo que corre dentro se confirma o se revierte junto.</summary>
public interface IUnitOfWork
{
    Task<T> InTransactionAsync<T>(Func<CancellationToken, Task<T>> work, CancellationToken cancellationToken);
}

/// <summary>Se guarda en mayúsculas en <c>auditoria_cambio.accion</c> (ck_auditoria_accion).</summary>
public enum AuditAction { Insert, Update, Delete, Login, Cancelacion, Reembolso }

/// <summary>Bitácora de cambios (tabla <c>auditoria_cambio</c>).</summary>
public interface IAuditLog
{
    /// <summary>Registra un cambio. El autor es el usuario actual, salvo que se indique otro (por ejemplo, al iniciar sesión).</summary>
    Task RecordAsync(string area, string summary, string table, string recordId, AuditAction action, CancellationToken cancellationToken, int? actorUserId = null);
}

public sealed record VersionedDocument<T>(T Value, long Version);

/// <summary>
/// Documentos JSON con versión para lo que la BD todavía no modela (contenido, reglas de compra, fechas de cartelera...).
/// Ver <c>docs/pendientes-bd.md</c>: cuando existan las tablas, se cambia la implementación y no los casos de uso.
/// </summary>
public interface IDocumentStore
{
    Task<VersionedDocument<T>?> GetAsync<T>(string key, CancellationToken cancellationToken);

    /// <summary>Guarda si la versión coincide; si no, lanza <c>VERSION_CONFLICT</c>.</summary>
    Task<VersionedDocument<T>> SaveAsync<T>(string key, T value, long expectedVersion, CancellationToken cancellationToken);

    /// <summary>Lee, modifica y guarda de forma atómica (para mapas compartidos, como fechas por película).</summary>
    Task MutateAsync<T>(string key, Func<T?, T> mutate, CancellationToken cancellationToken) where T : class;
}

/// <summary>Repetir una operación con la misma clave devuelve el resultado original.</summary>
public interface IIdempotencyStore
{
    Task<T> RunAsync<T>(string scope, string key, string fingerprint, Func<Task<T>> run, CancellationToken cancellationToken);
}

public interface IPasswordHasher
{
    string Hash(string password);
    bool Verify(string password, string hash);
}

/// <summary>Bloqueo temporal tras varios intentos fallidos de acceso.</summary>
public interface ILoginThrottle
{
    TimeSpan? LockedFor(string email);
    void RegisterFailure(string email);
    void Reset(string email);
}

/// <summary>Tokens de sesión: se generan al azar y en la BD solo se guarda su huella.</summary>
public interface ISessionTokens
{
    string NewToken();
    string Hash(string token);
}

/// <summary>Traduce excepciones de infraestructura (por ejemplo, de PostgreSQL) a errores del contrato.</summary>
public interface IExceptionTranslator
{
    AppException? Translate(Exception exception);
}
