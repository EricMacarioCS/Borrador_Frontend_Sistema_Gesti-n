using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

[Collection(ApiCollection.Name)]
public sealed class ContentAndActivityTests(ApiFixture api)
{
    [Fact]
    public async Task Los_banners_se_guardan_en_banner_promo_y_detectan_ediciones_simultaneas()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        const string title = "Preventa: ñ, ü, é";
        object Banner(long? version, string name) => new
        {
            version, title = name, imageUrl = "https://example.test/banner.jpg", targetUrl = "/cartelera", startsOn = TestData.Date(0),
            endsOn = (string?)null, active = true, appliesToAll = false, complexIds = new[] { "1" }
        };

        var created = (await admin.PostAsync("banners", Banner(null, title))).Expect(HttpStatusCode.Created);
        var id = int.Parse(created.Text("id"));
        Assert.Equal(title, await api.ScalarAsync<string>("select titulo from banner_promo where banner_id = @id", new { id }));
        Assert.Equal(1, await api.ScalarAsync<int>("select complejo_id from banner_promo_complejo where banner_id = @id", new { id }));

        (await admin.PutAsync($"banners/{id}", Banner(created.Version, title + " 2"))).Expect(HttpStatusCode.OK);
        (await admin.PutAsync($"banners/{id}", Banner(created.Version, title + " 3"))).ExpectProblem(HttpStatusCode.Conflict, "VERSION_CONFLICT");
    }

    [Theory]
    [InlineData("content/home")]
    [InlineData("content/faq")]
    [InlineData("content/pages")]
    [InlineData("settings/purchase-rules")]
    public async Task Lo_que_no_existe_en_la_base_ya_no_tiene_ruta(string path)
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync(path)).Status);
    }

    [Fact]
    public async Task La_bitacora_registra_quien_hizo_cada_cambio()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var title = TestData.Unique("Auditada");

        await TestData.CreateMovieAsync(admin, title);

        var activity = (await admin.GetAsync("activity?limit=20")).Expect(HttpStatusCode.OK).Items;
        var entry = Assert.Single(activity, a => a.GetProperty("summary").GetString() == $"Registró {title}.");
        Assert.Equal("Películas", entry.GetProperty("area").GetString());
        Assert.Equal("admin", entry.GetProperty("actor").GetString());
        Assert.Equal(1L, await api.ScalarAsync<long>(
            "select count(*) from auditoria_cambio where datos_nuevos->>'resumen' = @summary and usuario_admin_id is not null",
            new { summary = $"Registró {title}." }));
    }

    [Fact]
    public async Task El_gerente_solo_ve_en_la_bitacora_lo_de_su_complejo_y_se_filtra_por_area()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var title = TestData.Unique("Solo cadena");
        await TestData.CreateMovieAsync(admin, title);
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var name = TestData.Unique("Bit");
        (await manager.PostAsync("employees", EmployeesTests.Employee(name))).Expect(HttpStatusCode.Created);

        var seen = (await manager.GetAsync("activity?limit=100")).Expect(HttpStatusCode.OK).Items.Select(a => a.GetProperty("summary").GetString()).ToList();
        Assert.Contains($"Registró a {name} Prueba.", seen);
        Assert.DoesNotContain($"Registró {title}.", seen);

        var movies = (await admin.GetAsync("activity?limit=100&area=Películas")).Expect(HttpStatusCode.OK).Items;
        Assert.All(movies, a => Assert.Equal("Películas", a.GetProperty("area").GetString()));
    }

    [Fact]
    public async Task Los_datos_de_referencia_traen_complejos_y_proyecciones()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);

        var reference = (await admin.GetAsync("reference-data")).Expect(HttpStatusCode.OK);

        Assert.Equal(2, reference.Body.GetProperty("complexes").GetArrayLength());
        var projections = reference.Body.GetProperty("projections").EnumerateArray().Select(p => p.GetProperty("code").GetString()).ToList();
        Assert.Equal(["2d", "3d"], projections);
    }
}
