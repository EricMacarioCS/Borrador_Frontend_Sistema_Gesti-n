using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>Folios (cupones) de gestión y banners ligados a una promoción (contrato de promociones v1).</summary>
[Collection(ApiCollection.Name)]
public sealed class FoliosAndBannersTests(ApiFixture api)
{
    private static object Promotion(string name) => new
    {
        name, kind = "2x1", description = "Dos por uno.", restrictions = "No es acumulable.", validFrom = TestData.Date(0), validTo = TestData.Date(30),
        appliesToAll = true, complexIds = Array.Empty<string>(), clubLevelId = (string?)null, rules = new { benefit = "2x1", requiresCode = true }
    };

    private static object Banner(string title, string? promotionId, string targetUrl = "/promociones") => new
    {
        title, imageUrl = "https://example.test/banner.jpg", targetUrl, startsOn = TestData.Date(0), endsOn = TestData.Date(10),
        active = true, appliesToAll = true, complexIds = Array.Empty<string>(), promotionId
    };

    [Fact]
    public async Task Un_lote_de_folios_genera_codigos_unicos_y_no_toca_los_de_compra()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var promotionId = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Cupón")))).Expect(HttpStatusCode.Created).Text("id");

        var batch = (await admin.PostAsync("folios/batch", new { count = 25, prefix = "navi", kind = "promotional", use = "tickets", promotionId, maxUses = 1 }))
            .Expect(HttpStatusCode.Created);
        var codes = batch.Body.GetProperty("codes").EnumerateArray().Select(c => c.GetString()!).ToList();
        Assert.Equal(25, codes.Distinct().Count());
        Assert.All(codes, c => Assert.StartsWith("NAVI-", c));

        var listed = (await admin.GetAsync($"folios?promotionId={promotionId}")).Expect(HttpStatusCode.OK);
        Assert.Equal(25, listed.Body.GetProperty("total").GetInt32());
        (await admin.PostAsync("folios", new { code = "WEB-0001", kind = "promotional", use = "tickets", promotionId })).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }

    [Fact]
    public async Task Cancelar_deja_el_folio_vencido_y_ya_no_se_puede_volver_a_cancelar()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var promotionId = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Cancelar")))).Expect(HttpStatusCode.Created).Text("id");
        var folio = (await admin.PostAsync("folios", new { kind = "corporate", use = "both", promotionId, unlimited = true })).Expect(HttpStatusCode.Created);
        Assert.Equal("active", folio.Text("status"));

        var cancelled = (await admin.PutAsync($"folios/{folio.Text("id")}/cancel", new { version = folio.Version })).Expect(HttpStatusCode.OK);
        Assert.Equal("expired", cancelled.Text("status"));
        (await admin.PutAsync($"folios/{folio.Text("id")}/cancel", new { version = cancelled.Version })).ExpectProblem(HttpStatusCode.Conflict, "RESOURCE_IN_USE");
    }

    [Fact]
    public async Task Un_banner_ligado_lleva_a_la_tarjeta_y_pasa_a_la_copia()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var original = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Original")))).Expect(HttpStatusCode.Created).Text("id");
        var copy = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Copia")))).Expect(HttpStatusCode.Created).Text("id");

        var banner = (await admin.PostAsync("banners", Banner(TestData.Unique("Banner"), original, "/cualquier-cosa"))).Expect(HttpStatusCode.Created);
        Assert.Equal($"/promociones#promo-{original}", banner.Text("targetUrl"));

        var moved = (await admin.PostAsync("banners/relink", new { fromPromotionId = original, toPromotionId = copy })).Expect(HttpStatusCode.OK);
        Assert.Equal(1, moved.Body.GetProperty("moved").GetInt32());
        Assert.Equal($"/promociones#promo-{copy}", await api.ScalarAsync<string>(
            "select url_destino from banner_promo where banner_id = @id", new { id = int.Parse(banner.Text("id")) }));
    }
}
