using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Infrastructure.Security;

/// <summary>
/// Contraseñas con PBKDF2-SHA256 (600 000 iteraciones, recomendación OWASP) y sal aleatoria.
/// Formato: <c>pbkdf2-sha256$iteraciones$sal$huella</c>, en Base64.
/// </summary>
public sealed class Pbkdf2PasswordHasher : IPasswordHasher
{
    private const string Prefix = "pbkdf2-sha256";
    private const int Iterations = 600_000;
    private const int SaltSize = 16;
    private const int HashSize = 32;

    public string Hash(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(SaltSize);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, Iterations, HashAlgorithmName.SHA256, HashSize);
        return $"{Prefix}${Iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    public bool Verify(string password, string stored)
    {
        var parts = stored.Split('$');
        if (parts.Length != 4 || parts[0] != Prefix || !int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out var iterations))
            return false;
        try
        {
            var salt = Convert.FromBase64String(parts[2]);
            var expected = Convert.FromBase64String(parts[3]);
            var actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, expected.Length);
            return CryptographicOperations.FixedTimeEquals(actual, expected);
        }
        catch (FormatException)
        {
            return false;
        }
    }
}

/// <summary>Bloqueo de 15 minutos tras 5 intentos fallidos con el mismo correo (en memoria de esta instancia).</summary>
public sealed class MemoryLoginThrottle(TimeProvider time) : ILoginThrottle
{
    private const int MaxFailures = 5;
    private static readonly TimeSpan LockTime = TimeSpan.FromMinutes(15);
    private readonly ConcurrentDictionary<string, (int Failures, DateTimeOffset LockedUntil)> attempts = new();

    public TimeSpan? LockedFor(string email)
    {
        if (!attempts.TryGetValue(email, out var state)) return null;
        var left = state.LockedUntil - time.GetUtcNow();
        return left > TimeSpan.Zero ? left : null;
    }

    public void RegisterFailure(string email) =>
        attempts.AddOrUpdate(email, (1, DateTimeOffset.MinValue), (_, state) =>
            state.Failures + 1 >= MaxFailures ? (0, time.GetUtcNow() + LockTime) : (state.Failures + 1, state.LockedUntil));

    public void Reset(string email) => attempts.TryRemove(email, out _);
}

/// <summary>Tokens de 256 bits; en la BD solo se guarda su SHA-256, así que una copia de la tabla no permite entrar.</summary>
public sealed class SessionTokens : ISessionTokens
{
    public string NewToken() => Base64Url(RandomNumberGenerator.GetBytes(32));

    public string Hash(string token) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

/// <summary>
/// Idempotencia en memoria por 24 horas. Una clave repetida con el mismo cuerpo devuelve el resultado original;
/// con otro cuerpo, <c>IDEMPOTENCY_CONFLICT</c>. Las peticiones simultáneas con la misma clave se esperan entre sí.
/// </summary>
public sealed class MemoryIdempotencyStore(TimeProvider time) : IIdempotencyStore
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromHours(24);
    private readonly ConcurrentDictionary<string, SemaphoreSlim> gates = new();
    private readonly ConcurrentDictionary<string, (string Fingerprint, object? Result, DateTimeOffset Expires)> results = new();

    public async Task<T> RunAsync<T>(string scope, string key, string fingerprint, Func<Task<T>> run, CancellationToken ct)
    {
        var id = $"{scope}|{key}";
        var gate = gates.GetOrAdd(id, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            Purge();
            if (results.TryGetValue(id, out var saved))
            {
                if (saved.Fingerprint != fingerprint) throw Fail.IdempotencyConflict();
                return (T)saved.Result!;
            }
            var result = await run();
            results[id] = (fingerprint, result, time.GetUtcNow() + Lifetime);
            return result;
        }
        finally { gate.Release(); }
    }

    private void Purge()
    {
        var now = time.GetUtcNow();
        foreach (var (id, entry) in results)
        {
            if (entry.Expires < now && results.TryRemove(id, out _)) gates.TryRemove(id, out _);
        }
    }
}

/// <summary>Reloj de negocio en <c>America/Mexico_City</c>, la zona de todos los complejos.</summary>
public sealed class BusinessClock(TimeProvider time) : IBusinessClock
{
    private static readonly TimeZoneInfo Zone = TimeZoneInfo.FindSystemTimeZoneById("America/Mexico_City");

    public DateTimeOffset Now => TimeZoneInfo.ConvertTime(time.GetUtcNow(), Zone);
    public DateOnly Today => DateOnly.FromDateTime(Now.DateTime);
    public TimeOnly TimeOfDay => TimeOnly.FromDateTime(Now.DateTime);

    public string ToInstant(DateTime localWallClock)
    {
        var unspecified = DateTime.SpecifyKind(localWallClock, DateTimeKind.Unspecified);
        return new DateTimeOffset(unspecified, Zone.GetUtcOffset(unspecified)).ToString("yyyy-MM-ddTHH:mm:sszzz", CultureInfo.InvariantCulture);
    }

    public DateTime ToLocalWallClock(DateTimeOffset instant) =>
        DateTime.SpecifyKind(TimeZoneInfo.ConvertTime(instant, Zone).DateTime, DateTimeKind.Unspecified);
}
