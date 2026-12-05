using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Domain.Common;

/// <summary>
/// Conversión entre los <c>numeric</c> en pesos de la base de datos y los centavos enteros del contrato.
/// Siempre con <see cref="decimal"/>: nunca con <c>double</c>.
/// </summary>
public static class Money
{
    public const string Currency = "MXN";

    public static long ToCents(decimal pesos) => (long)decimal.Round(pesos * 100m, 0, MidpointRounding.AwayFromZero);

    public static decimal ToPesos(long cents) => cents / 100m;

    /// <summary>Valida que un importe venga en MXN y dentro del rango permitido.</summary>
    public static long Require(long? amount, string? currency, string label, string field, long min = 0, long max = 99_999_999)
    {
        if (amount is null || currency != Currency || amount < min || amount > max)
            throw Fail.Validation($"{label} no es un importe válido.", field);
        return amount.Value;
    }
}
