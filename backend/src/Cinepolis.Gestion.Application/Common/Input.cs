using System.Globalization;
using System.Text.RegularExpressions;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Application.Common;

/// <summary>Validación de entradas con mensajes en español, iguales a los del simulador del frontend.</summary>
public static partial class Input
{
    public static string Text(string? value, string label, string field, int max = 500)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrEmpty(trimmed)) throw Fail.Validation($"Escribe {label}.", field);
        if (trimmed.Length > max) throw Fail.Validation($"{Capitalize(label)} es demasiado largo.", field);
        return trimmed;
    }

    public static string OptionalText(string? value, string label, string field, int max = 500)
    {
        var trimmed = value?.Trim() ?? "";
        if (trimmed.Length > max) throw Fail.Validation($"{Capitalize(label)} es demasiado largo.", field);
        return trimmed;
    }

    public static string? NullableText(string? value, string label, string field, int max = 500)
    {
        var text = OptionalText(value, label, field, max);
        return text.Length == 0 ? null : text;
    }

    public static int Integer(int? value, string label, string field, int min, int max)
    {
        if (value is null || value < min || value > max) throw Fail.Validation($"{label}: de {min} a {max}.", field);
        return value.Value;
    }

    public static long Version(long? value)
    {
        if (value is null or < 0) throw Fail.Validation("Falta la versión del registro.", "version");
        return value.Value;
    }

    public static IReadOnlyList<T> List<T>(IReadOnlyList<T>? value, string field) =>
        value ?? throw Fail.Validation("Se esperaba una lista.", field);

    /// <summary>ID de la ruta: si no es numérico, el registro no existe.</summary>
    public static int RouteId(string? value) =>
        int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var id) && id > 0 ? id : throw Fail.NotFound();

    /// <summary>ID dentro del cuerpo: si no es numérico, la solicitud es inválida.</summary>
    public static int BodyId(string? value, string label, string field) =>
        int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var id) && id > 0
            ? id
            : throw Fail.Validation($"{label} no existe.", field);

    public static bool IsEmail(string value) => EmailPattern().IsMatch(value);

    private static string Capitalize(string label)
    {
        var text = label.StartsWith("el ", StringComparison.Ordinal) || label.StartsWith("la ", StringComparison.Ordinal) ? label[3..] : label;
        return text.Length == 0 ? text : char.ToUpper(text[0], CultureInfo.GetCultureInfo("es-MX")) + text[1..];
    }

    [GeneratedRegex(@"^[^\s@]+@[^\s@]+\.[^\s@]+$")]
    private static partial Regex EmailPattern();
}
