using System.Threading.RateLimiting;
using Cinepolis.Gestion.Api.Endpoints;
using Cinepolis.Gestion.Api.Http;
using Cinepolis.Gestion.Api.Security;
using Cinepolis.Gestion.Application;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Auth;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Infrastructure;
using Cinepolis.Gestion.Infrastructure.Database;
using Cinepolis.Gestion.Infrastructure.Seeding;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;

var builder = WebApplication.CreateBuilder(args);

// Capas: aplicación (casos de uso) e infraestructura (PostgreSQL, seguridad, reloj).
builder.Services.Configure<SchedulingOptions>(builder.Configuration.GetSection(SchedulingOptions.Section));
builder.Services.Configure<AdminSessionOptions>(builder.Configuration.GetSection(AdminSessionOptions.Section));
builder.Services.Configure<SecurityOptions>(builder.Configuration.GetSection(SecurityOptions.Section));
builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);

// Seguridad: sesión por cookie, permisos por política y CSRF por filtro.
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<ICurrentUser, HttpCurrentUser>();
builder.Services.AddSingleton<SessionCookie>();
builder.Services.AddSingleton<CsrfTokens>();
builder.Services.AddScoped<CsrfFilter>();
builder.Services.AddAuthentication(SessionAuthenticationHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, SessionAuthenticationHandler>(SessionAuthenticationHandler.SchemeName, null);
builder.Services.AddAuthorization(Policies.Register);
builder.Services.AddSingleton<IAuthorizationMiddlewareResultHandler, ContractAuthorizationResultHandler>();

// Límite de intentos de acceso por IP, además del bloqueo por cuenta.
var loginAttempts = builder.Configuration.GetSection(SecurityOptions.Section).Get<SecurityOptions>()?.LoginAttemptsPerMinute ?? 10;
builder.Services.AddRateLimiter(options =>
{
    options.AddPolicy(SessionEndpoints.LoginRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "desconocida",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = loginAttempts, Window = TimeSpan.FromMinutes(1) }));
    options.OnRejected = async (context, _) =>
        await Problems.WriteAsync(context.HttpContext, StatusCodes.Status429TooManyRequests, "RATE_LIMITED",
            "Demasiados intentos. Espera un minuto.", retryAfterSeconds: 60);
});

builder.Services.AddExceptionHandler<ProblemExceptionHandler>();
builder.Services.AddProblemDetails();

// CORS solo si se configuran orígenes; con el proxy de Vite o detrás del mismo dominio no hace falta.
var origins = builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? [];
if (origins.Length > 0)
{
    builder.Services.AddCors(options => options.AddDefaultPolicy(policy => policy
        .WithOrigins(origins).AllowCredentials()
        .WithHeaders("Content-Type", "X-CSRF-Token", "Idempotency-Key", "X-Correlation-Id")
        .WithMethods("GET", "POST", "PUT", "DELETE")
        .WithExposedHeaders("X-Correlation-Id", "Retry-After")));
}

var app = builder.Build();

// Comando de administración: dotnet run -- seed-admin --email ... --password ... --role-id 1 [--complex-id 2]
if (args.Length > 0 && args[0] == "seed-admin")
{
    await using var scope = app.Services.CreateAsyncScope();
    var seeder = ActivatorUtilities.CreateInstance<AdminSeeder>(scope.ServiceProvider);
    string? Arg(string name) => args.SkipWhile(a => a != name).Skip(1).FirstOrDefault();
    var request = new SeedAdminRequest(
        Arg("--email") ?? throw new ArgumentException("Falta --email."),
        Arg("--password") ?? Environment.GetEnvironmentVariable("SEED_ADMIN_PASSWORD") ?? throw new ArgumentException("Falta --password o SEED_ADMIN_PASSWORD."),
        int.Parse(Arg("--role-id") ?? throw new ArgumentException("Falta --role-id.")),
        Arg("--complex-id") is { } complex ? int.Parse(complex) : null,
        Arg("--username"));
    Console.WriteLine(await seeder.RunAsync(request, CancellationToken.None));
    return;
}

app.UseMiddleware<CorrelationIdMiddleware>();
// Las respuestas del API llevan datos de la sesión (y a veces una contraseña temporal): ningún navegador ni proxy las guarda.
app.Use(async (http, next) =>
{
    http.Response.OnStarting(() =>
    {
        http.Response.Headers.CacheControl = "no-store";
        return Task.CompletedTask;
    });
    await next();
});
app.UseExceptionHandler();
if (origins.Length > 0) app.UseCors();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

app.MapGet("/healthz", () => Results.Text("ok\n"));
var api = app.MapGroup("/api/admin/v1");
api.MapSession();
api.MapManagement();

app.Run();

/// <summary>Visible para las pruebas de integración.</summary>
public partial class Program;
