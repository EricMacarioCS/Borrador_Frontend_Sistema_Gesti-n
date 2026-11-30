using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Domain.Catalogs;

/// <summary>Un valor del catálogo: código del contrato, valor guardado en la BD y nombre visible.</summary>
public sealed record CodeEntry(string Code, string DbValue, string Name, params string[] DbAliases);

/// <summary>
/// Traduce entre los valores en español de la base de datos y los códigos del contrato.
/// Varios valores de la BD pueden compartir un código (por ejemplo, tres tipos de asiento son "premium");
/// al guardar, si el código no cambió, se conserva el valor original para no perder información.
/// </summary>
public sealed class CodeMap(string label, IReadOnlyList<CodeEntry> entries)
{
    public IReadOnlyList<CodeEntry> Entries { get; } = entries;

    public bool IsKnownCode(string? code) => code is not null && Entries.Any(e => e.Code == code);

    public string ToCode(string dbValue, string? fallback = null)
    {
        var entry = Entries.FirstOrDefault(e => Matches(e, dbValue));
        return entry?.Code ?? fallback ?? dbValue;
    }

    public string NameOf(string code) => Entries.FirstOrDefault(e => e.Code == code)?.Name ?? code;

    /// <summary>Valor para la BD. Si el valor actual ya corresponde al código, se conserva.</summary>
    public string ToDb(string? code, string field, string? currentDbValue = null)
    {
        if (currentDbValue is not null && code is not null && ToCode(currentDbValue) == code) return currentDbValue;
        var entry = Entries.FirstOrDefault(e => e.Code == code)
            ?? throw Fail.Validation($"{label} desconocido.", field);
        return entry.DbValue;
    }

    private static bool Matches(CodeEntry entry, string dbValue) =>
        string.Equals(entry.DbValue, dbValue, StringComparison.OrdinalIgnoreCase)
        || entry.DbAliases.Any(alias => string.Equals(alias, dbValue, StringComparison.OrdinalIgnoreCase));
}
