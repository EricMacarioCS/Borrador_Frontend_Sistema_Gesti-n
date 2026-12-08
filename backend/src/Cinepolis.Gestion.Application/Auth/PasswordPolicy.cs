using System.Globalization;
using System.Text;

namespace Cinepolis.Gestion.Application.Auth;

/// <summary>
/// Reglas para una contraseña elegida por la persona (NIST SP 800-63B): largo mínimo, sin reglas de símbolos obligatorios,
/// y sin palabras obvias ni su propio usuario o correo. El frontend aplica las mismas reglas para avisar antes de enviar.
/// </summary>
public static class PasswordPolicy
{
    public const int MinLength = 12;
    public const int MaxLength = 128;

    private static readonly string[] Obvious =
        ["password", "contrasena", "cinepolis", "123456", "qwerty", "abcdef", "admin", "gerente", "12345678"];

    /// <summary>Qué le falta a la contraseña, o <c>null</c> si cumple.</summary>
    public static string? Problem(string password, string username, string email)
    {
        if (password.Length < MinLength) return $"Usa al menos {MinLength} caracteres.";
        if (password.Length > MaxLength) return $"Usa como máximo {MaxLength} caracteres.";
        var plain = Plain(password);
        if (plain.Distinct().Count() < 5) return "Usa más caracteres distintos.";
        var local = Plain(email.Split('@')[0]);
        if ((username.Length >= 3 && plain.Contains(Plain(username), StringComparison.Ordinal)) || (local.Length >= 3 && plain.Contains(local, StringComparison.Ordinal)))
            return "No uses tu usuario ni tu correo.";
        if (Obvious.Any(word => plain.Contains(word, StringComparison.Ordinal))) return "Evita palabras obvias como «contraseña», «cinepolis» o «123456».";
        return null;
    }

    /// <summary>Minúsculas y sin acentos, para comparar.</summary>
    private static string Plain(string value) =>
        new(value.Normalize(NormalizationForm.FormD).Where(c => CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)
            .Select(char.ToLowerInvariant).ToArray());
}
