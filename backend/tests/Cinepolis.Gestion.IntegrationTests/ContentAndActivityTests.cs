using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

[Collection(ApiCollection.Name)]
public sealed class ContentAndActivityTests(ApiFixture api)
{
    [Fact]
    public async Task Las_preguntas_frecuentes_conservan_acentos_y_detectan_ediciones_simultaneas()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var current = (await admin.GetAsync("content/faq")).Expect(HttpStatusCode.OK);
        const string question = "¿Puedo cambiar mi función después de comprar?";
        const string answer = "Sí, hasta 30 minutos antes. Aplica en taquilla y en línea: ñ, ü, é.";

        var saved = (await admin.PutAsync("content/faq", new { version = current.Version, items = new[] { new { question, answer } } }))
            .Expect(HttpStatusCode.OK);

        var read = (await admin.GetAsync("content/faq")).Expect(HttpStatusCode.OK).Items;
        Assert.Equal(question, read[0].GetProperty("question").GetString());
        Assert.Equal(answer, read[0].GetProperty("answer").GetString());
        Assert.NotEqual(current.Version, saved.Version);

        (await admin.PutAsync("content/faq", new { version = current.Version, items = Array.Empty<object>() }))
            .ExpectProblem(HttpStatusCode.Conflict, "VERSION_CONFLICT");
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
    public async Task Los_datos_de_referencia_traen_complejos_y_proyecciones()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);

        var reference = (await admin.GetAsync("reference-data")).Expect(HttpStatusCode.OK);

        Assert.Equal(2, reference.Body.GetProperty("complexes").GetArrayLength());
        var projections = reference.Body.GetProperty("projections").EnumerateArray().Select(p => p.GetProperty("code").GetString()).ToList();
        Assert.Equal(["2d", "3d"], projections);
    }
}
