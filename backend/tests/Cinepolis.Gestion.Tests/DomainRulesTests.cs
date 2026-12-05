using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Movies;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Tests;

public sealed class CodeMapTests
{
    [Theory]
    [InlineData("MACRO XE", "macro-xe")]
    [InlineData("Tradicional", "traditional")]
    [InlineData("4DX", "4dx")]
    public void Traduce_los_tipos_de_sala_de_la_BD(string db, string code) => Assert.Equal(code, Codes.RoomTypes.ToCode(db));

    [Fact]
    public void Varios_valores_de_la_BD_comparten_un_codigo_y_se_conservan_al_guardar()
    {
        Assert.Equal("premium", Codes.SeatKinds.ToCode("IMAX"));
        Assert.Equal("IMAX", Codes.SeatKinds.ToDb("premium", "kind", currentDbValue: "IMAX"));
        Assert.Equal("ingredient", Codes.ModifierKinds.ToDb("choice", "kind", currentDbValue: "ingredient"));
    }

    [Fact]
    public void Las_categorias_de_pelicula_usan_exactamente_los_valores_de_la_BD()
    {
        Assert.Equal(["Cartelera", "En Cartelera", "Estreno", "Preventa", "Garantia Cinepolis", "Evento", "Contenido Alternativo", "Festival"],
            Codes.MovieCategories.Entries.Select(e => e.DbValue));
        Assert.Equal("Preventa", Codes.MovieCategories.ToDb("preventa", "category"));
    }

    [Fact]
    public void Un_codigo_desconocido_es_un_error_de_validacion()
    {
        var error = Assert.Throws<AppException>(() => Codes.RoomTypes.ToDb("cine-al-aire-libre", "type"));
        Assert.Equal(ErrorKind.Validation, error.Kind);
        Assert.Equal("type", error.Fields!.Keys.Single());
    }

    [Fact]
    public void El_codigo_de_proyeccion_sale_del_nombre_del_formato() => Assert.Equal("imax-3d", Codes.ProjectionCode("IMAX 3D"));

    [Theory]
    [InlineData("traditional", "VIP")]
    [InlineData("macro-xe", "MACRO XE")]
    [InlineData("imax", "IMAX")]
    public void El_asiento_preferente_depende_de_la_sala(string room, string seat) => Assert.Equal(seat, Codes.PremiumSeatFor(room));
}

public sealed class MoneyAndTextTests
{
    [Theory]
    [InlineData(85.50, 8550)]
    [InlineData(0.01, 1)]
    [InlineData(99.995, 10000)]
    public void Convierte_pesos_a_centavos_con_decimal(decimal pesos, long cents) => Assert.Equal(cents, Money.ToCents(pesos));

    [Fact]
    public void Rechaza_otra_moneda_o_importes_negativos()
    {
        Assert.Throws<AppException>(() => Money.Require(100, "USD", "El precio", "price"));
        Assert.Throws<AppException>(() => Money.Require(-1, "MXN", "El precio", "price"));
        Assert.Equal(100, Money.Require(100, "MXN", "El precio", "price"));
    }

    [Theory]
    [InlineData("Cómo entrenar a tu dragón", "como-entrenar-a-tu-dragon")]
    [InlineData("  ¡Ópera!  ", "opera")]
    public void Genera_URLs_amigables(string title, string slug) => Assert.Equal(slug, Slug.From(title));
}

public sealed class ClockAndMovieTests
{
    [Fact]
    public void Calcula_la_duracion_aunque_el_termino_sea_del_dia_siguiente()
    {
        Assert.Equal(120, ClockTime.DurationBetween(new TimeOnly(23, 0), new TimeOnly(1, 0)));
        Assert.Equal(95, ClockTime.DurationBetween(new TimeOnly(18, 0), new TimeOnly(19, 35)));
    }

    [Theory]
    [InlineData("24:00")]
    [InlineData("7:30")]
    [InlineData("12:60")]
    public void Rechaza_horas_invalidas(string value) => Assert.False(ClockTime.IsValid(value));

    [Fact]
    public void Rechaza_fechas_imposibles() => Assert.Throws<AppException>(() => ClockTime.ParseDate("2026-02-30", "date", "Fecha"));

    [Fact]
    public void Valida_las_fechas_de_cartelera()
    {
        var release = new DateOnly(2026, 12, 10);
        Assert.Equal("Escribe la fecha de estreno.", new MovieDates(null, release, null).Problem());
        Assert.Equal("La preventa debe empezar antes del estreno.", new MovieDates(release, release.AddDays(1), null).Problem());
        Assert.Equal("El último día no puede ser anterior al estreno.", new MovieDates(release, null, release.AddDays(-1)).Problem());
        Assert.Null(new MovieDates(release, release.AddDays(-7), release.AddDays(30)).Problem());
    }

    [Fact]
    public void Una_funcion_es_de_preventa_antes_del_estreno()
    {
        var dates = new MovieDates(new DateOnly(2026, 12, 10), new DateOnly(2026, 12, 1), null);
        Assert.True(dates.IsPresale(new DateOnly(2026, 12, 12), today: new DateOnly(2026, 12, 5)));
        Assert.False(dates.IsPresale(new DateOnly(2026, 12, 12), today: new DateOnly(2026, 12, 11)));
    }
}
