using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>Promociones con reglas estructuradas (contrato de promociones v1): tipos del catálogo, reglas, formatos y pausa.</summary>
[Collection(ApiCollection.Name)]
public sealed class PromotionsTests(ApiFixture api)
{
    private static object Promotion(string name, object rules, string kind = "2x1") => new
    {
        name,
        kind,
        description = "Dos boletos al precio de uno.",
        restrictions = "No es acumulable.",
        validFrom = TestData.Date(0),
        validTo = TestData.Date(30),
        appliesToAll = true,
        complexIds = Array.Empty<string>(),
        clubLevelId = (string?)null,
        rules
    };

    [Fact]
    public async Task Los_tipos_salen_del_catalogo()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var kinds = (await admin.GetAsync("promotion-kinds")).Expect(HttpStatusCode.OK).Items;
        Assert.Contains(kinds, k => k.GetProperty("code").GetString() == "beneficio_nivel" && k.GetProperty("active").GetBoolean());
    }

    [Fact]
    public async Task Las_reglas_y_los_formatos_se_guardan_como_los_lee_el_motor()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var rules = new { appliesTo = "tickets", benefit = "2x1", weekdays = new[] { 2 }, roomTypes = new[] { "traditional" }, projections = new[] { "2d" }, minTickets = 2 };

        var created = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Martes"), rules))).Expect(HttpStatusCode.Created);
        var id = int.Parse(created.Text("id"));

        Assert.Equal("2x1", await api.ScalarAsync<string>("select tipo_beneficio from promocion where promocion_id = @id", new { id }));
        Assert.Equal("{2}", await api.ScalarAsync<string>("select dias_semana::text from promocion where promocion_id = @id", new { id }));
        Assert.Equal("{Tradicional}", await api.ScalarAsync<string>("select tipos_sala::text from promocion where promocion_id = @id", new { id }));
        Assert.Equal(1L, await api.ScalarAsync<long>("select count(*) from promocion_formato where promocion_id = @id", new { id }));
        var read = created.Body.GetProperty("rules");
        Assert.Equal("2d", read.GetProperty("projections")[0].GetString());
        Assert.Equal(2, read.GetProperty("minTickets").GetInt32());
    }

    [Fact]
    public async Task Un_horario_que_cruza_la_medianoche_se_rechaza_con_mensaje_claro()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var rules = new { benefit = "percent", percent = 20, startsFrom = "22:00", startsUntil = "01:00" };

        (await admin.PostAsync("promotions", Promotion(TestData.Unique("Noche"), rules, "descuento")))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }

    [Fact]
    public async Task Pausar_y_reanudar_no_toca_la_vigencia()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var created = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Pausa"), new { benefit = "2x1" }))).Expect(HttpStatusCode.Created);

        var paused = (await admin.PutAsync($"promotions/{created.Text("id")}/active", new { version = created.Version, active = false })).Expect(HttpStatusCode.OK);
        Assert.False(paused.Body.GetProperty("active").GetBoolean());
        Assert.Equal(created.Text("validTo"), paused.Text("validTo"));

        (await admin.PutAsync($"promotions/{created.Text("id")}/active", new { version = created.Version, active = true }))
            .ExpectProblem(HttpStatusCode.Conflict, "VERSION_CONFLICT");
    }

    [Fact]
    public async Task Solo_el_administrador_de_la_cadena_pausa()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var created = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Cadena"), new { benefit = "2x1" }))).Expect(HttpStatusCode.Created);

        (await manager.PutAsync($"promotions/{created.Text("id")}/active", new { version = created.Version, active = false }))
            .ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
    }
}
