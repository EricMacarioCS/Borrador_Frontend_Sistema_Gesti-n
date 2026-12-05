using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Domain.Errors;
using Microsoft.Extensions.Options;

namespace Cinepolis.Gestion.Application.Auth;

public sealed record SessionUserDto(string Id, string Name, string Username, string Email, string RoleName);

/// <summary>
/// <c>ComplexId</c> es el campo del contrato vigente (<c>null</c> = administrador).
/// <c>ComplexIds</c> se conserva para el frontend anterior: el cliente ignora los campos que no conoce.
/// </summary>
public sealed record SessionDto(SessionUserDto? User, IReadOnlyList<string> Permissions, string? ComplexId, IReadOnlyList<string>? ComplexIds, string? CsrfToken);

/// <summary>Cuenta del sistema de gestión (<c>usuario_admin</c> + permisos de su <c>rol</c>).</summary>
public sealed record AdminAccount(
    int Id, string Name, string Username, string Email, string PasswordHash, bool Active, string RoleName, int? ComplexId, IReadOnlyList<string> Permissions)
{
    /// <summary>Sin complejo asignado administra toda la cadena.</summary>
    public IReadOnlyList<int>? ComplexIds => ComplexId is { } id ? [id] : null;
}

public sealed record AdminSessionRecord(DateTime ExpiresAt, bool Revoked, AdminAccount Account);

public interface IAdminAccountRepository
{
    /// <summary>Busca por correo o por nombre de usuario, sin distinguir mayúsculas.</summary>
    Task<AdminAccount?> FindByLoginAsync(string login, CancellationToken cancellationToken);
    Task TouchLastAccessAsync(int userId, DateTime at, CancellationToken cancellationToken);
}

public interface IAdminSessionRepository
{
    Task CreateAsync(int userId, string tokenHash, string? ip, string? userAgent, DateTime startedAt, DateTime expiresAt, CancellationToken cancellationToken);
    Task<AdminSessionRecord?> FindAsync(string tokenHash, CancellationToken cancellationToken);
    Task RevokeAsync(string tokenHash, CancellationToken cancellationToken);
}

public sealed class AdminSessionOptions
{
    public const string Section = "Session";
    /// <summary>Duración absoluta de la sesión: después hay que volver a entrar.</summary>
    public int AbsoluteHours { get; set; } = 12;
}

public abstract record SessionResolution
{
    public sealed record Anonymous : SessionResolution;
    public sealed record Expired : SessionResolution;
    public sealed record Active(AdminAccount Account) : SessionResolution;
}

public sealed record SignInResult(string Token, AdminAccount Account);

/// <summary>Acceso al sistema: inicio y cierre de sesión, y validación de la sesión en cada petición.</summary>
public sealed class AuthService(
    IAdminAccountRepository accounts,
    IAdminSessionRepository sessions,
    IPasswordHasher passwords,
    ILoginThrottle throttle,
    ISessionTokens tokens,
    IBusinessClock clock,
    IAuditLog audit,
    IUnitOfWork unitOfWork,
    IOptions<AdminSessionOptions> options)
{
    /// <param name="login">Correo o nombre de usuario.</param>
    public async Task<SignInResult> SignInAsync(string? login, string? password, string? ip, string? userAgent, CancellationToken ct)
    {
        var normalized = login?.Trim().ToLowerInvariant() ?? "";
        if (throttle.LockedFor(normalized) is { } wait) throw Fail.AccountLocked((int)Math.Ceiling(wait.TotalSeconds));

        var account = normalized.Length == 0 ? null : await accounts.FindByLoginAsync(normalized, ct);
        // Se verifica una contraseña aunque la cuenta no exista, para no revelar qué cuentas existen por el tiempo de respuesta.
        var valid = passwords.Verify(password ?? "", account?.PasswordHash ?? FakeHash.Value) && account is { Active: true };
        if (!valid)
        {
            throttle.RegisterFailure(normalized);
            throw Fail.InvalidCredentials();
        }

        throttle.Reset(normalized);
        var sessionToken = tokens.NewToken();
        var now = clock.ToLocalWallClock(clock.Now);
        await unitOfWork.InTransactionAsync(async token =>
        {
            await sessions.CreateAsync(account!.Id, tokens.Hash(sessionToken), ip, userAgent, now, now.AddHours(options.Value.AbsoluteHours), token);
            await accounts.TouchLastAccessAsync(account.Id, now, token);
            await audit.RecordAsync("Acceso", $"{account.Name} inició sesión.", "usuario_admin", account.Id.ToString(), AuditAction.Login, token, account.Id);
            return true;
        }, ct);
        return new SignInResult(sessionToken, account!);
    }

    public async Task<SessionResolution> ResolveAsync(string? token, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(token)) return new SessionResolution.Anonymous();
        var session = await sessions.FindAsync(tokens.Hash(token), ct);
        if (session is null || session.Revoked || !session.Account.Active) return new SessionResolution.Anonymous();
        if (session.ExpiresAt <= clock.ToLocalWallClock(clock.Now)) return new SessionResolution.Expired();
        return new SessionResolution.Active(session.Account);
    }

    public Task SignOutAsync(string? token, CancellationToken ct) =>
        string.IsNullOrEmpty(token) ? Task.CompletedTask : sessions.RevokeAsync(tokens.Hash(token), ct);

    public static SessionDto ToDto(AdminAccount? account, string? csrfToken) => account is null
        ? new SessionDto(null, [], null, null, csrfToken)
        : new SessionDto(
            new SessionUserDto(account.Id.ToString(), account.Name, account.Username, account.Email, account.RoleName),
            account.Permissions,
            account.ComplexId?.ToString(),
            account.ComplexIds?.Select(id => id.ToString()).ToList(),
            csrfToken);

    /// <summary>Huella válida pero imposible de adivinar, para igualar el tiempo de respuesta.</summary>
    private static class FakeHash
    {
        public static readonly string Value = "pbkdf2-sha256$600000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    }
}
