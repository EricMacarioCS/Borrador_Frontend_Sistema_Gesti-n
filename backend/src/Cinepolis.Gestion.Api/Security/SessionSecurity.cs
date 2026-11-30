using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using Cinepolis.Gestion.Api.Http;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Auth;
using Cinepolis.Gestion.Domain.Common;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Policy;
using Microsoft.Extensions.Options;

namespace Cinepolis.Gestion.Api.Security;

public sealed class SecurityOptions
{
    public const string Section = "Security";
    /// <summary>Clave HMAC (Base64, 32 bytes o más) para derivar el token CSRF de la sesión.</summary>
    public string? CsrfKey { get; set; }
    /// <summary>Exigir HTTPS para la cookie. En desarrollo detrás del proxy de Vite puede ir en <c>false</c>.</summary>
    public bool SecureCookie { get; set; } = true;
    /// <summary>Intentos de acceso por minuto desde una misma IP.</summary>
    public int LoginAttemptsPerMinute { get; set; } = 10;
}

/// <summary>Cookie de sesión: HttpOnly, SameSite=Strict y limitada a la ruta del API.</summary>
public sealed class SessionCookie(IOptions<SecurityOptions> options)
{
    public const string Name = "cp_admin_session";
    private const string Path = "/api/admin";

    public string? Read(HttpRequest request) => request.Cookies[Name];

    public void Write(HttpResponse response, string token) => response.Cookies.Append(Name, token, Options());

    public void Clear(HttpResponse response) => response.Cookies.Delete(Name, Options());

    private CookieOptions Options() => new()
    {
        HttpOnly = true,
        Secure = options.Value.SecureCookie,
        SameSite = SameSiteMode.Strict,
        Path = Path,
        IsEssential = true
    };
}

/// <summary>
/// El token CSRF es un HMAC del token de sesión: no se guarda en ningún lado y cambia con cada sesión.
/// Un sitio ajeno no puede leerlo, así que no puede falsificar escrituras aunque el navegador envíe la cookie.
/// </summary>
public sealed class CsrfTokens
{
    private readonly byte[] key;

    public CsrfTokens(IOptions<SecurityOptions> options, ILogger<CsrfTokens> logger)
    {
        if (string.IsNullOrWhiteSpace(options.Value.CsrfKey))
        {
            key = RandomNumberGenerator.GetBytes(32);
            logger.LogWarning("Security:CsrfKey no está configurada: se generó una clave temporal (las sesiones no sobreviven a un reinicio).");
        }
        else key = Convert.FromBase64String(options.Value.CsrfKey);
    }

    public string For(string sessionToken) =>
        Convert.ToBase64String(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(sessionToken))).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public bool IsValid(string sessionToken, string? candidate) =>
        candidate is not null &&
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(For(sessionToken)), Encoding.UTF8.GetBytes(candidate));
}

/// <summary>Autentica cada petición con la cookie de sesión contra <c>sesion_admin</c>.</summary>
public sealed class SessionAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder,
    AuthService auth, SessionCookie cookie)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "AdminSession";
    public const string PermissionClaim = "permission";
    public const string ComplexClaim = "complex";
    private const string ExpiredKey = "session-expired";

    public static bool IsExpired(HttpContext context) => context.Items.ContainsKey(ExpiredKey);

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var resolution = await auth.ResolveAsync(cookie.Read(Request), Context.RequestAborted);
        switch (resolution)
        {
            case SessionResolution.Active(var account):
                var claims = new List<Claim>
                {
                    new(ClaimTypes.NameIdentifier, account.Id.ToString()),
                    new(ClaimTypes.Name, account.Name),
                    new(ClaimTypes.Email, account.Email),
                    new(ClaimTypes.Role, account.RoleName)
                };
                claims.AddRange(account.Permissions.Select(p => new Claim(PermissionClaim, p)));
                claims.AddRange((account.ComplexIds ?? []).Select(id => new Claim(ComplexClaim, id.ToString())));
                Context.Items[nameof(AdminAccount)] = account;
                return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(new ClaimsIdentity(claims, SchemeName)), SchemeName));
            case SessionResolution.Expired:
                Context.Items[ExpiredKey] = true;
                return AuthenticateResult.Fail("La sesión venció.");
            default:
                return AuthenticateResult.NoResult();
        }
    }
}

/// <summary>Responde 401/403 con los códigos del contrato en lugar de redirigir o devolver un cuerpo vacío.</summary>
public sealed class ContractAuthorizationResultHandler : IAuthorizationMiddlewareResultHandler
{
    public async Task HandleAsync(RequestDelegate next, HttpContext context, AuthorizationPolicy policy, PolicyAuthorizationResult result)
    {
        if (result.Succeeded)
        {
            await next(context);
            return;
        }
        if (result.Challenged)
        {
            var code = SessionAuthenticationHandler.IsExpired(context) ? "SESSION_EXPIRED" : "SESSION_REQUIRED";
            await Problems.WriteAsync(context, StatusCodes.Status401Unauthorized, code, "Tu sesión terminó. Vuelve a entrar.");
            return;
        }
        await Problems.WriteAsync(context, StatusCodes.Status403Forbidden, "FORBIDDEN", "No tienes permiso para esta acción.");
    }
}

/// <summary>En escrituras con sesión exige <c>X-CSRF-Token</c> igual al derivado de la cookie.</summary>
public sealed class CsrfFilter(CsrfTokens csrf, SessionCookie cookie) : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        if (!HttpMethods.IsGet(http.Request.Method) && !HttpMethods.IsHead(http.Request.Method))
        {
            var token = cookie.Read(http.Request);
            if (token is null || !csrf.IsValid(token, http.Request.Headers["X-CSRF-Token"]))
            {
                await Problems.WriteAsync(http, StatusCodes.Status403Forbidden, "CSRF_INVALID");
                // La respuesta ya está escrita: un resultado vacío evita que el endpoint escriba otra encima.
                return Results.Empty;
            }
        }
        return await next(context);
    }
}

/// <summary>Usuario actual a partir de los claims de la sesión.</summary>
public sealed class HttpCurrentUser(IHttpContextAccessor accessor) : ICurrentUser
{
    private ClaimsPrincipal? Principal => accessor.HttpContext?.User;

    public int UserId => int.TryParse(Principal?.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;
    public string Name => Principal?.FindFirstValue(ClaimTypes.Name) ?? "";
    public IReadOnlyCollection<string> Permissions =>
        Principal?.FindAll(SessionAuthenticationHandler.PermissionClaim).Select(c => c.Value).ToList() ?? [];

    public IReadOnlyList<int>? ComplexIds
    {
        get
        {
            var ids = Principal?.FindAll(SessionAuthenticationHandler.ComplexClaim).Select(c => int.Parse(c.Value)).ToList() ?? [];
            return ids.Count == 0 ? null : ids;
        }
    }
}

public static class Policies
{
    public const string Session = "session";
    public static string For(string permission) => $"perm:{permission}";

    public static void Register(AuthorizationOptions options)
    {
        options.AddPolicy(Session, p => p.AddAuthenticationSchemes(SessionAuthenticationHandler.SchemeName).RequireAuthenticatedUser());
        foreach (var (code, _, _) in Domain.Common.Permissions.All)
        {
            options.AddPolicy(For(code), p => p
                .AddAuthenticationSchemes(SessionAuthenticationHandler.SchemeName)
                .RequireAuthenticatedUser()
                .RequireClaim(SessionAuthenticationHandler.PermissionClaim, code));
        }
    }
}
