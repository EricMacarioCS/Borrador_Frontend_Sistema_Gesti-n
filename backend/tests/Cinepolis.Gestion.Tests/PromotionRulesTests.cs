using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Application.Promotions;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Tests;

/// <summary>Reglas estructuradas de promociones: las mismas que imponen los CHECK de la base (contrato de promociones v1).</summary>
public class PromotionRulesTests
{
    private static PromotionRulesInput Rules(
        string? benefit = null, decimal? percent = null, long? amount = null, string? gift = null, IReadOnlyList<int>? weekdays = null,
        IReadOnlyList<string>? roomTypes = null, IReadOnlyList<string>? projections = null, string? from = null, string? until = null,
        int? min = null, int? max = null, int? quota = null, string? period = null, string appliesTo = "tickets") =>
        new(appliesTo, benefit, percent, amount is null ? null : new MoneyInput(amount, "MXN"), gift, weekdays, roomTypes, projections,
            from, until, min, max, quota, period, null, null, null);

    private static string FieldOf(Action action) => Assert.Throws<AppException>(action).Fields?.Keys.Single() ?? "";

    [Fact]
    public void Sin_reglas_es_solo_informativa_en_boletos_y_con_los_valores_por_defecto()
    {
        var parsed = PromotionRules.Read(null);
        Assert.Null(parsed.Benefit);
        Assert.Equal("boletos", parsed.AppliesTo);
        Assert.False(parsed.Stackable);
        Assert.True(parsed.Online);
        Assert.False(parsed.RequiresCode);
    }

    [Fact]
    public void El_2x1_de_los_martes_se_guarda_como_lo_espera_el_motor()
    {
        var parsed = PromotionRules.Read(Rules("2x1", weekdays: [2], roomTypes: ["traditional"], projections: ["2d"], min: 2));
        Assert.Equal("2x1", parsed.Benefit);
        Assert.Null(parsed.Value);
        Assert.Equal(new short[] { 2 }, parsed.Weekdays);
        Assert.Equal(["Tradicional"], parsed.RoomTypes!);
        Assert.Equal(["2d"], parsed.ProjectionCodes);
        Assert.Equal((short)2, parsed.MinTickets);
    }

    [Fact]
    public void Cada_beneficio_lleva_solo_su_dato()
    {
        Assert.Equal(20m, PromotionRules.Read(Rules("percent", percent: 20)).Value);
        Assert.Equal(49.50m, PromotionRules.Read(Rules("fixed-price", amount: 4950)).Value);
        Assert.Equal(0m, PromotionRules.Read(Rules("fixed-price", amount: 0)).Value);
        Assert.Equal(30m, PromotionRules.Read(Rules("fixed-amount", amount: 3000)).Value);
        var gift = PromotionRules.Read(Rules("free-product", gift: "15"));
        Assert.Equal(15, gift.GiftProductId);
        Assert.Null(gift.Value);
        // El 2×1 ignora un porcentaje que haya quedado del formulario.
        Assert.Null(PromotionRules.Read(Rules("2x1", percent: 30)).Value);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(100.5)]
    [InlineData(12.345)]
    public void El_porcentaje_va_de_mas_de_0_a_100_con_dos_decimales(double percent)
    {
        Assert.Equal("rules.percent", FieldOf(() => PromotionRules.Read(Rules("percent", percent: (decimal)percent))));
    }

    [Fact]
    public void Descuento_en_pesos_mayor_que_cero_y_producto_gratis_con_producto()
    {
        Assert.Equal("rules.amount", FieldOf(() => PromotionRules.Read(Rules("fixed-amount", amount: 0))));
        Assert.Equal("rules.giftProductId", FieldOf(() => PromotionRules.Read(Rules("free-product"))));
    }

    [Fact]
    public void Los_siete_dias_o_todas_las_salas_es_lo_mismo_que_no_restringir()
    {
        var parsed = PromotionRules.Read(Rules(weekdays: [0, 1, 2, 3, 4, 5, 6, 3]));
        Assert.Null(parsed.Weekdays);
        Assert.Null(PromotionRules.Read(Rules(roomTypes: ["traditional", "junior", "macro-xe", "imax", "4dx", "vip"])).RoomTypes);
        Assert.Equal("rules.weekdays", FieldOf(() => PromotionRules.Read(Rules(weekdays: []))));
        Assert.Equal("rules.weekdays", FieldOf(() => PromotionRules.Read(Rules(weekdays: [7]))));
        Assert.Equal("rules.roomTypes", FieldOf(() => PromotionRules.Read(Rules(roomTypes: ["planetario"]))));
    }

    [Fact]
    public void El_horario_no_cruza_la_medianoche()
    {
        var ok = PromotionRules.Read(Rules(from: "12:00", until: "18:00"));
        Assert.Equal(new TimeOnly(12, 0), ok.StartsFrom);
        var error = Assert.Throws<AppException>(() => PromotionRules.Read(Rules(from: "22:00", until: "01:00")));
        Assert.Equal("rules.startsUntil", error.Fields!.Keys.Single());
        Assert.Contains("medianoche", error.Message);
        Assert.Equal("rules.startsUntil", FieldOf(() => PromotionRules.Read(Rules(from: "18:00", until: "18:00"))));
    }

    [Fact]
    public void Boletos_y_cupo_por_socio()
    {
        Assert.Equal("rules.maxTickets", FieldOf(() => PromotionRules.Read(Rules(min: 4, max: 2))));
        Assert.Equal("rules.minTickets", FieldOf(() => PromotionRules.Read(Rules(min: 0))));
        var quota = PromotionRules.Read(Rules(quota: 2, period: "month"));
        Assert.Equal((2, "mes"), (quota.QuotaPerMember!.Value, quota.QuotaPeriod!));
        // Van juntos: los dos o ninguno.
        Assert.Equal("rules.quotaPeriod", FieldOf(() => PromotionRules.Read(Rules(quota: 2))));
        Assert.Equal("rules.quotaPerMember", FieldOf(() => PromotionRules.Read(Rules(period: "week"))));
    }

    [Fact]
    public void De_la_base_al_contrato_y_de_regreso_da_lo_mismo()
    {
        var input = Rules("fixed-amount", amount: 2500, weekdays: [5, 6], roomTypes: ["vip"], from: "16:00", until: "23:30", max: 4,
            quota: 1, period: "week", appliesTo: "both");
        var record = PromotionRules.Read(input).WithFormats([7]);
        var dto = PromotionRules.ToDto(record, id => id == 7 ? "3d" : "?");

        Assert.Equal("both", dto.AppliesTo);
        Assert.Equal("fixed-amount", dto.Benefit);
        Assert.Equal(2500, dto.Amount!.Amount);
        Assert.Null(dto.Percent);
        Assert.Equal([5, 6], dto.Weekdays!);
        Assert.Equal(["vip"], dto.RoomTypes!);
        Assert.Equal(["3d"], dto.Projections);
        Assert.Equal(("16:00", "23:30"), (dto.StartsFrom!, dto.StartsUntil!));
        Assert.Equal(("week", 1), (dto.QuotaPeriod!, dto.QuotaPerMember!.Value));
    }
}
