using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Promotions;

/// <summary>
/// Reglas estructuradas de una promoción (contrato de promociones v1). Gestión solo las captura y valida; el motor
/// de la página web las aplica al cobro. Estas validaciones repiten los CHECK de la base para responder 400 con un
/// mensaje claro en lugar del error de la base.
/// </summary>
public sealed record PromotionRulesDto(
    string AppliesTo, string? Benefit, decimal? Percent, MoneyDto? Amount, string? GiftProductId,
    IReadOnlyList<int>? Weekdays, IReadOnlyList<string>? RoomTypes, IReadOnlyList<string> Projections,
    string? StartsFrom, string? StartsUntil, int? MinTickets, int? MaxTickets, int? QuotaPerMember, string? QuotaPeriod,
    bool Stackable, bool Online, bool RequiresCode);

/// <param name="Weekdays">0 = domingo … 6 = sábado, como <c>EXTRACT(DOW)</c> y <c>getDay()</c>. Nulo: todos los días.</param>
/// <param name="RoomTypes">Códigos de tipo de sala. Nulo: todos.</param>
/// <param name="Projections">Códigos de proyección. Vacío o nulo: todas.</param>
public sealed record PromotionRulesInput(
    string? AppliesTo, string? Benefit, decimal? Percent, MoneyInput? Amount, string? GiftProductId,
    IReadOnlyList<int>? Weekdays, IReadOnlyList<string>? RoomTypes, IReadOnlyList<string>? Projections,
    string? StartsFrom, string? StartsUntil, int? MinTickets, int? MaxTickets, int? QuotaPerMember, string? QuotaPeriod,
    bool? Stackable, bool? Online, bool? RequiresCode);

/// <summary>Reglas con los valores de la base (<c>promocion</c> y <c>promocion_formato</c>).</summary>
public sealed record PromotionRulesRecord(
    string AppliesTo, string? Benefit, decimal? Value, int? GiftProductId, short[]? Weekdays, string[]? RoomTypes,
    IReadOnlyList<int> FormatIds, TimeOnly? StartsFrom, TimeOnly? StartsUntil, short? MinTickets, short? MaxTickets,
    int? QuotaPerMember, string? QuotaPeriod, bool Stackable, bool Online, bool RequiresCode)
{
    /// <summary>Las de una promoción que todavía no tiene reglas: solo informativa, en boletos, todos los días.</summary>
    public static PromotionRulesRecord Informative { get; } =
        new("boletos", null, null, null, null, null, [], null, null, null, null, null, null, false, true, false);
}

/// <summary>Reglas ya validadas; las proyecciones siguen como código hasta resolverlas contra <c>formato_sala</c>.</summary>
public sealed record ParsedPromotionRules(
    string AppliesTo, string? Benefit, decimal? Value, int? GiftProductId, short[]? Weekdays, string[]? RoomTypes,
    IReadOnlyList<string> ProjectionCodes, TimeOnly? StartsFrom, TimeOnly? StartsUntil, short? MinTickets, short? MaxTickets,
    int? QuotaPerMember, string? QuotaPeriod, bool Stackable, bool Online, bool RequiresCode)
{
    public PromotionRulesRecord WithFormats(IReadOnlyList<int> formatIds) =>
        new(AppliesTo, Benefit, Value, GiftProductId, Weekdays, RoomTypes, formatIds, StartsFrom, StartsUntil, MinTickets, MaxTickets,
            QuotaPerMember, QuotaPeriod, Stackable, Online, RequiresCode);
}

public static class PromotionRules
{
    private const int MaxTicketsPerSale = 99;

    /// <summary>Valida las reglas y las pasa a valores de la base. Sin reglas: promoción solo informativa.</summary>
    public static ParsedPromotionRules Read(PromotionRulesInput? input)
    {
        if (input is null)
            return new("boletos", null, null, null, null, null, [], null, null, null, null, null, null, false, true, false);

        var appliesTo = Codes.PromotionTargets.ToDb(input.AppliesTo ?? "tickets", "rules.appliesTo");
        var benefit = string.IsNullOrEmpty(input.Benefit) ? null : Codes.PromotionBenefits.ToDb(input.Benefit, "rules.benefit");
        var (value, giftId) = ReadValue(benefit, input);

        short[]? weekdays = null;
        if (input.Weekdays is not null)
        {
            if (input.Weekdays.Count == 0) throw Fail.Validation("Elige al menos un día, o deja «Todos los días».", "rules.weekdays");
            if (input.Weekdays.Any(d => d is < 0 or > 6)) throw Fail.Validation("Día de la semana inválido (0 = domingo … 6 = sábado).", "rules.weekdays");
            var days = input.Weekdays.Distinct().Order().ToList();
            // Los siete días es lo mismo que no restringir: se guarda nulo.
            weekdays = days.Count == 7 ? null : days.Select(d => (short)d).ToArray();
        }

        string[]? roomTypes = null;
        if (input.RoomTypes is not null)
        {
            if (input.RoomTypes.Count == 0) throw Fail.Validation("Elige al menos un tipo de sala, o deja «Todas».", "rules.roomTypes");
            roomTypes = input.RoomTypes.Distinct().Select(code => Codes.RoomTypes.ToDb(code, "rules.roomTypes")).ToArray();
            if (roomTypes.Length == Codes.RoomTypes.Entries.Count) roomTypes = null;
        }

        var projections = (input.Projections ?? []).Where(c => !string.IsNullOrWhiteSpace(c)).Distinct().ToList();

        TimeOnly? from = string.IsNullOrEmpty(input.StartsFrom) ? null : ClockTime.Parse(input.StartsFrom, "rules.startsFrom", "Hora inicial");
        TimeOnly? until = string.IsNullOrEmpty(input.StartsUntil) ? null : ClockTime.Parse(input.StartsUntil, "rules.startsUntil", "Hora final");
        if (from is not null && until is not null && until <= from)
            throw Fail.Validation("La hora final debe ser después de la inicial. Un horario no puede cruzar la medianoche " +
                "(por ejemplo, de 22:00 a 01:00): si lo necesitas, crea dos promociones.", "rules.startsUntil");

        short? min = ReadTickets(input.MinTickets, "El mínimo de boletos", "rules.minTickets");
        short? max = ReadTickets(input.MaxTickets, "El máximo de boletos", "rules.maxTickets");
        if (min is not null && max is not null && max < min)
            throw Fail.Validation("El máximo de boletos no puede ser menor que el mínimo.", "rules.maxTickets");

        int? quota = null;
        string? period = null;
        if (input.QuotaPerMember is not null || !string.IsNullOrEmpty(input.QuotaPeriod))
        {
            if (input.QuotaPerMember is null) throw Fail.Validation("Indica cuántas veces puede usarla cada socio.", "rules.quotaPerMember");
            if (string.IsNullOrEmpty(input.QuotaPeriod)) throw Fail.Validation("Indica el periodo del cupo (por día, semana, mes…).", "rules.quotaPeriod");
            quota = Input.Integer(input.QuotaPerMember, "El cupo por socio", "rules.quotaPerMember", 1, 1000);
            period = Codes.QuotaPeriods.ToDb(input.QuotaPeriod, "rules.quotaPeriod");
        }

        return new ParsedPromotionRules(appliesTo, benefit, value, giftId, weekdays, roomTypes, projections, from, until, min, max,
            quota, period, input.Stackable == true, input.Online != false, input.RequiresCode == true);
    }

    /// <summary>Igual que <c>promocion_valor_consistencia_check</c>: cada beneficio lleva solo el dato que usa.</summary>
    private static (decimal? Value, int? GiftId) ReadValue(string? benefit, PromotionRulesInput input)
    {
        var giftText = string.IsNullOrEmpty(input.GiftProductId) ? null : input.GiftProductId;
        switch (benefit)
        {
            case null or "2x1":
                return (null, null);
            case "porcentaje":
                if (input.Percent is not (> 0 and <= 100)) throw Fail.Validation("El porcentaje de descuento va de más de 0 a 100.", "rules.percent");
                if (decimal.Round(input.Percent.Value, 2) != input.Percent.Value) throw Fail.Validation("El porcentaje admite hasta dos decimales.", "rules.percent");
                return (input.Percent.Value, null);
            case "precio_fijo":
                return (Money.ToPesos(MoneyInput.Read(input.Amount, "El precio fijo", "rules.amount", min: 0)), null);
            case "monto_fijo":
                return (Money.ToPesos(MoneyInput.Read(input.Amount, "El descuento en pesos", "rules.amount", min: 1)), null);
            case "producto_gratis":
                if (giftText is null) throw Fail.Validation("Elige el producto que se regala.", "rules.giftProductId");
                return (null, Input.BodyId(giftText, "El producto de regalo", "rules.giftProductId"));
            default:
                throw Fail.Validation("Beneficio desconocido.", "rules.benefit");
        }
    }

    private static short? ReadTickets(int? value, string label, string field) =>
        value is null ? null : (short)Input.Integer(value, label, field, 1, MaxTicketsPerSale);

    /// <summary>De la base al contrato del API.</summary>
    public static PromotionRulesDto ToDto(PromotionRulesRecord r, Func<int, string> projectionCode)
    {
        var benefit = r.Benefit is null ? null : Codes.PromotionBenefits.ToCode(r.Benefit);
        return new PromotionRulesDto(
            Codes.PromotionTargets.ToCode(r.AppliesTo, "tickets"), benefit,
            benefit == "percent" ? r.Value : null,
            benefit is "fixed-price" or "fixed-amount" && r.Value is not null ? MoneyDto.FromPesos(r.Value.Value) : null,
            r.GiftProductId?.ToString(),
            r.Weekdays?.Select(d => (int)d).ToList(),
            r.RoomTypes?.Select(t => Codes.RoomTypes.ToCode(t)).ToList(),
            r.FormatIds.Select(projectionCode).ToList(),
            r.StartsFrom is { } from ? ClockTime.Format(from) : null,
            r.StartsUntil is { } until ? ClockTime.Format(until) : null,
            r.MinTickets, r.MaxTickets, r.QuotaPerMember,
            r.QuotaPeriod is null ? null : Codes.QuotaPeriods.ToCode(r.QuotaPeriod),
            r.Stackable, r.Online, r.RequiresCode);
    }
}
