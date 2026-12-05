namespace Cinepolis.Gestion.Domain.Errors;

/// <summary>Tipo de falla de negocio. La capa HTTP decide el código de estado; el dominio no conoce HTTP.</summary>
public enum ErrorKind
{
    Validation,
    Malformed,
    NotFound,
    Forbidden,
    VersionConflict,
    Duplicate,
    InUse,
    ScheduleConflict,
    IdempotencyConflict,
    InvalidCredentials,
    AccountLocked,
    SessionRequired,
    SessionExpired,
    CsrfInvalid
}

/// <summary>
/// Error de negocio con un código estable del contrato (<c>docs/contrato-api.md</c>).
/// <see cref="Detail"/> se muestra al usuario, así que va en español y es claro.
/// </summary>
public sealed class AppException(ErrorKind kind, string code, string? detail = null) : Exception(detail ?? code)
{
    public ErrorKind Kind { get; } = kind;
    public string Code { get; } = code;
    public string? Detail { get; } = detail;
    /// <summary>Campos con problema (<c>errors</c> en Problem Details).</summary>
    public IReadOnlyDictionary<string, string[]>? Fields { get; init; }
    /// <summary>Datos adicionales del problema, por ejemplo <c>currentVersion</c>.</summary>
    public IReadOnlyDictionary<string, object>? Extra { get; init; }
    public int? RetryAfterSeconds { get; init; }
}

/// <summary>Fábrica de errores: un solo lugar para los códigos del contrato.</summary>
public static class Fail
{
    public static AppException Validation(string detail, string? field = null) =>
        new(ErrorKind.Validation, "VALIDATION_FAILED", detail)
        {
            Fields = field is null ? null : new Dictionary<string, string[]> { [field] = [detail] }
        };

    public static AppException Malformed(string detail) => new(ErrorKind.Malformed, "MALFORMED_REQUEST", detail);
    public static AppException NotFound(string? detail = null) => new(ErrorKind.NotFound, "NOT_FOUND", detail);
    public static AppException Forbidden(string? detail = null) => new(ErrorKind.Forbidden, "FORBIDDEN", detail);

    public static AppException VersionConflict(long currentVersion) =>
        new(ErrorKind.VersionConflict, "VERSION_CONFLICT", "Alguien más guardó cambios antes. Recarga para ver la versión actual.")
        {
            Extra = new Dictionary<string, object> { ["currentVersion"] = currentVersion }
        };

    public static AppException Duplicate(string detail) => new(ErrorKind.Duplicate, "DUPLICATE", detail);
    public static AppException InUse(string detail) => new(ErrorKind.InUse, "RESOURCE_IN_USE", detail);
    public static AppException ScheduleConflict(string detail) => new(ErrorKind.ScheduleConflict, "SCHEDULE_CONFLICT", detail);
    public static AppException IdempotencyConflict() =>
        new(ErrorKind.IdempotencyConflict, "IDEMPOTENCY_CONFLICT", "La misma clave de idempotencia se usó con otra solicitud.");
    public static AppException InvalidCredentials() => new(ErrorKind.InvalidCredentials, "INVALID_CREDENTIALS", "Correo o contraseña incorrectos.");
    public static AppException AccountLocked(int retryAfterSeconds) =>
        new(ErrorKind.AccountLocked, "ACCOUNT_LOCKED", "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.")
        {
            RetryAfterSeconds = retryAfterSeconds
        };
    public static AppException SessionRequired() => new(ErrorKind.SessionRequired, "SESSION_REQUIRED");
    public static AppException SessionExpired() => new(ErrorKind.SessionExpired, "SESSION_EXPIRED");
    public static AppException CsrfInvalid() => new(ErrorKind.CsrfInvalid, "CSRF_INVALID");
}
