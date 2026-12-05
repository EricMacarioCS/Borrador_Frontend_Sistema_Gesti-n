using Cinepolis.Gestion.Domain.Common;

namespace Cinepolis.Gestion.Application.Common;

/// <summary>Dinero del contrato: centavos enteros en MXN.</summary>
public sealed record MoneyDto(long Amount, string Currency)
{
    public static MoneyDto FromCents(long cents) => new(cents, Money.Currency);
    public static MoneyDto FromPesos(decimal pesos) => FromCents(Money.ToCents(pesos));
}

/// <summary>Dinero recibido del cliente; se valida con <see cref="Read"/>.</summary>
public sealed record MoneyInput(long? Amount, string? Currency)
{
    public static long Read(MoneyInput? money, string label, string field, long min = 0) =>
        Money.Require(money?.Amount, money?.Currency, label, field, min);
}

/// <summary>Valor de catálogo con código y nombre visible.</summary>
public sealed record LabeledDto(string Code, string Name);

/// <summary>Listas del contrato: <c>{ "items": [...] }</c>.</summary>
public sealed record ListDto<T>(IReadOnlyList<T> Items);

public static class ListDto
{
    public static ListDto<T> Of<T>(IEnumerable<T> items) => new(items.ToList());
}

/// <summary>Opciones de programación (<c>appsettings.json</c>, sección <c>Scheduling</c>).</summary>
public sealed class SchedulingOptions
{
    public const string Section = "Scheduling";
    public int CleaningMinutes { get; set; } = 20;
    public int MaxScreeningsPerBatch { get; set; } = 1000;
}
