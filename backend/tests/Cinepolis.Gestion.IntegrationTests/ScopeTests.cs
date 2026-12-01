using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>Un gerente (complejo 1) no ve ni toca otro complejo, ni lo que es de toda la cadena.</summary>
[Collection(ApiCollection.Name)]
public sealed class ScopeTests(ApiFixture api)
{
    [Theory]
    [InlineData("complexes/1/rooms")]
    [InlineData("rooms/1/seat-template")]
    [InlineData("complexes/1/ticket-prices")]
    [InlineData("complexes/1/catalog")]
    [InlineData("complexes/1/price-history")]
    public async Task El_gerente_lee_su_complejo(string path)
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);

        (await manager.GetAsync(path)).Expect(HttpStatusCode.OK);
    }

    [Theory]
    [InlineData("complexes/2/rooms")]
    [InlineData("rooms/3/seat-template")]
    [InlineData("complexes/2/ticket-prices")]
    [InlineData("complexes/2/catalog")]
    [InlineData("complexes/2/price-history")]
    public async Task El_gerente_no_lee_otro_complejo(string path)
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);

        (await manager.GetAsync(path)).ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Fact]
    public async Task El_gerente_no_modifica_otro_complejo()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);

        (await manager.PutAsync("complexes/2/catalog/1/availability", new { version = 1, available = false }))
            .ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
        (await manager.PutAsync("complexes/2/ticket-prices", new { version = 1, prices = Array.Empty<object>() }))
            .ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Theory]
    [InlineData("ticket-types")]
    [InlineData("roles")]
    [InlineData("product-categories")]
    public async Task Lo_de_toda_la_cadena_solo_lo_cambia_el_administrador(string path)
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var name = TestData.Unique("Cadena");

        (await manager.PostAsync(path, new { name })).ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
        (await admin.PostAsync(path, new { name })).Expect(HttpStatusCode.Created);
    }

    [Fact]
    public async Task Sin_el_permiso_del_modulo_se_rechaza()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);

        (await manager.PostAsync("movies", TestData.Movie(TestData.Unique("Película")))).ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
        (await manager.PostAsync("banners", new
        {
            title = TestData.Unique("Banner"),
            imageUrl = "https://example.test/banner.jpg",
            targetUrl = "/cartelera",
            startsOn = TestData.Date(0),
            endsOn = (string?)null,
            active = true,
            appliesToAll = true,
            complexIds = Array.Empty<string>()
        })).ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Fact]
    public async Task El_gerente_solo_ve_el_personal_de_su_complejo()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        using var admin = await api.SignedInAsync(ApiFixture.Admin);

        var mine = (await manager.GetAsync("employees")).Expect(HttpStatusCode.OK).Items;
        var all = (await admin.GetAsync("employees")).Expect(HttpStatusCode.OK).Items;

        Assert.NotEmpty(mine);
        Assert.All(mine, e => Assert.Equal("1", e.GetProperty("complexId").GetString()));
        Assert.Contains(all, e => e.GetProperty("complexId").GetString() == "2");
    }

    [Fact]
    public async Task El_gerente_no_da_de_alta_personal_en_otro_complejo()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);

        (await manager.PostAsync("employees", EmployeesTests.Employee(TestData.Unique("Otro"), complexId: "2")))
            .ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Fact]
    public async Task El_gerente_solo_ve_las_funciones_de_su_complejo()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var date = TestData.Date(20);
        foreach (var complex in new[] { "1", "2" })
            (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, complex, date, "12:00"), Guid.NewGuid().ToString()))
                .Expect(HttpStatusCode.Created);

        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var seen = (await manager.GetAsync($"screenings?from={date}&to={date}&movieId={movieId}")).Expect(HttpStatusCode.OK).Items;

        Assert.Single(seen);
        Assert.Equal("1", seen[0].GetProperty("complexId").GetString());
    }
}
