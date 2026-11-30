using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Domain.Errors;
using Microsoft.AspNetCore.Diagnostics;

namespace Cinepolis.Gestion.Api.Http;

/// <summary>Escribe errores como Problem Details (RFC 9457) con el <c>code</c> estable del contrato.</summary>
public static class Problems
{
    public static int StatusOf(ErrorKind kind) => kind switch
    {
        ErrorKind.Validation => StatusCodes.Status422UnprocessableEntity,
        ErrorKind.Malformed => StatusCodes.Status400BadRequest,
        ErrorKind.NotFound => StatusCodes.Status404NotFound,
        ErrorKind.Forbidden or ErrorKind.CsrfInvalid => StatusCodes.Status403Forbidden,
        ErrorKind.VersionConflict or ErrorKind.Duplicate or ErrorKind.InUse or ErrorKind.ScheduleConflict or ErrorKind.IdempotencyConflict
            => StatusCodes.Status409Conflict,
        ErrorKind.InvalidCredentials or ErrorKind.SessionRequired or ErrorKind.SessionExpired => StatusCodes.Status401Unauthorized,
        ErrorKind.AccountLocked => StatusCodes.Status423Locked,
        _ => StatusCodes.Status500InternalServerError
    };

    public static Task WriteAsync(HttpContext context, AppException error) =>
        WriteAsync(context, StatusOf(error.Kind), error.Code, error.Detail, error.Fields, error.Extra, error.RetryAfterSeconds);

    public static async Task WriteAsync(
        HttpContext context, int status, string code, string? detail = null, IReadOnlyDictionary<string, string[]>? fields = null,
        IReadOnlyDictionary<string, object>? extra = null, int? retryAfterSeconds = null)
    {
        if (context.Response.HasStarted) return;
        var body = new Dictionary<string, object?>
        {
            ["type"] = "about:blank",
            ["title"] = code,
            ["status"] = status,
            ["code"] = code,
            ["detail"] = detail,
            ["traceId"] = context.TraceIdentifier
        };
        if (fields is not null) body["errors"] = fields;
        foreach (var (key, value) in extra ?? new Dictionary<string, object>()) body[key] = value;
        if (retryAfterSeconds is { } seconds) context.Response.Headers.RetryAfter = seconds.ToString();

        context.Response.StatusCode = status;
        await context.Response.WriteAsJsonAsync(body, (System.Text.Json.JsonSerializerOptions?)null, "application/problem+json");
    }
}

/// <summary>
/// Convierte cualquier excepción en un Problem Details. Los errores de negocio se muestran tal cual;
/// los de infraestructura pasan por los traductores; lo inesperado se registra y responde 500 sin detalles internos.
/// </summary>
public sealed class ProblemExceptionHandler(IEnumerable<IExceptionTranslator> translators, ILogger<ProblemExceptionHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext context, Exception exception, CancellationToken cancellationToken)
    {
        if (exception is OperationCanceledException && context.RequestAborted.IsCancellationRequested) return true;

        var error = exception as AppException ?? translators.Select(t => t.Translate(exception)).FirstOrDefault(e => e is not null);
        if (error is not null)
        {
            await Problems.WriteAsync(context, error);
            return true;
        }
        if (exception is BadHttpRequestException bad)
        {
            await Problems.WriteAsync(context, bad.StatusCode == 413 ? 413 : 400, "MALFORMED_REQUEST",
                "La solicitud no tiene el formato esperado. Revisa los datos e inténtalo de nuevo.");
            return true;
        }

        logger.LogError(exception, "Error no controlado en {Method} {Path}", context.Request.Method, context.Request.Path);
        await Problems.WriteAsync(context, 500, "SERVICE_UNAVAILABLE", "Ocurrió un error inesperado. Inténtalo de nuevo en unos momentos.");
        return true;
    }
}

/// <summary>Propaga <c>X-Correlation-Id</c> (o crea uno) para rastrear una petición en los registros.</summary>
public sealed class CorrelationIdMiddleware(RequestDelegate next, ILogger<CorrelationIdMiddleware> logger)
{
    private const string Header = "X-Correlation-Id";

    public async Task InvokeAsync(HttpContext context)
    {
        var incoming = context.Request.Headers[Header].ToString();
        var id = incoming.Length is > 0 and <= 64 && incoming.All(char.IsAsciiLetterOrDigit) ? incoming : Guid.NewGuid().ToString("N");
        context.TraceIdentifier = id;
        context.Response.Headers[Header] = id;
        using (logger.BeginScope(new Dictionary<string, object> { ["CorrelationId"] = id }))
        {
            await next(context);
        }
    }
}
