using Cinepolis.Gestion.Api.Security;
using Cinepolis.Gestion.Application.Auth;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Cinepolis.Gestion.Api.Endpoints;

/// <summary><c>Login</c> es el correo o el usuario. <c>Email</c> se acepta por compatibilidad con el frontend anterior.</summary>
public sealed record SignInInput(string? Login, string? Email, string? Password);
public sealed record ChangePasswordInput(string? CurrentPassword, string? NewPassword);

/// <summary><c>/session</c>: consulta, inicio y cierre de sesión.</summary>
public static class SessionEndpoints
{
    public const string LoginRateLimit = "login";

    public static void MapSession(this RouteGroupBuilder api)
    {
        api.MapGet("/session", async (HttpContext http, AuthService auth, SessionCookie cookie, CsrfTokens csrf, CancellationToken ct) =>
        {
            var token = cookie.Read(http.Request);
            var resolution = await auth.ResolveAsync(token, ct);
            if (resolution is SessionResolution.Active(var account)) return TypedResults.Ok(AuthService.ToDto(account, csrf.For(token!)));
            if (token is not null) cookie.Clear(http.Response);
            return TypedResults.Ok(AuthService.ToDto(null, null));
        });

        // Sin CSRF: todavía no hay sesión. SameSite=Strict y el Content-Type JSON impiden enviarla desde otro sitio.
        api.MapPost("/session", async (SignInInput input, HttpContext http, AuthService auth, SessionCookie cookie, CsrfTokens csrf, CancellationToken ct) =>
        {
            var previous = cookie.Read(http.Request);
            var result = await auth.SignInAsync(input.Login ?? input.Email, input.Password, http.Connection.RemoteIpAddress?.ToString(),
                http.Request.Headers.UserAgent.ToString(), ct);
            // Sesión nueva en cada acceso: evita la fijación de sesión.
            await auth.SignOutAsync(previous, ct);
            cookie.Write(http.Response, result.Token);
            return TypedResults.Ok(AuthService.ToDto(result.Account, csrf.For(result.Token)));
        }).RequireRateLimiting(LoginRateLimit);

        api.MapPut("/session/password", async (ChangePasswordInput input, HttpContext http, AuthService auth, SessionCookie cookie, CancellationToken ct) =>
        {
            await auth.ChangePasswordAsync(cookie.Read(http.Request), input.CurrentPassword, input.NewPassword, ct);
            return TypedResults.NoContent();
        }).RequireAuthorization(Policies.Session).AddEndpointFilter<CsrfFilter>().RequireRateLimiting(LoginRateLimit);

        api.MapDelete("/session", async (HttpContext http, AuthService auth, SessionCookie cookie, CancellationToken ct) =>
        {
            await auth.SignOutAsync(cookie.Read(http.Request), ct);
            cookie.Clear(http.Response);
            return TypedResults.Ok(AuthService.ToDto(null, null));
        }).RequireAuthorization(Policies.Session).AddEndpointFilter<CsrfFilter>();
    }
}
