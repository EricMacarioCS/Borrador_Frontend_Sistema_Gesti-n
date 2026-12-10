using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>Alta de salas: la sala nace con su plano, porque la BD exige capacidad mayor que cero.</summary>
[Collection(ApiCollection.Name)]
public sealed class RoomsTests(ApiFixture api)
{
    private static object Room(int number, string type = "traditional") => new
    {
        number,
        name = "",
        type,
        projections = new[] { "2d", "3d" },
        rows = new[]
        {
            new { label = "A", seats = new[] { new { column = 1, kind = "standard" }, new { column = 2, kind = "accessible" }, new { column = 4, kind = "standard" } } },
            new { label = "B", seats = new[] { new { column = 1, kind = "standard" }, new { column = 2, kind = "standard" } } }
        }
    };

    [Fact]
    public async Task Se_agrega_una_sala_con_su_plano()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);

        var room = (await admin.PostAsync("complexes/2/rooms", Room(50))).Expect(HttpStatusCode.Created);

        Assert.Equal("Sala 50", room.Text("name"));
        Assert.Equal("5", room.Text("capacity"));
        Assert.True(room.Body.GetProperty("hasSeatTemplate").GetBoolean());
        var template = (await admin.GetAsync($"rooms/{room.Text("id")}/seat-template")).Expect(HttpStatusCode.OK);
        Assert.Equal(2, template.Body.GetProperty("rows").GetArrayLength());
        var rooms = (await admin.GetAsync("complexes/2/rooms")).Expect(HttpStatusCode.OK);
        Assert.Contains(rooms.Items, r => r.GetProperty("number").GetInt32() == 50);
    }

    [Fact]
    public async Task No_se_repite_el_numero_de_sala_en_el_complejo()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);

        (await admin.PostAsync("complexes/2/rooms", Room(1))).ExpectProblem(HttpStatusCode.Conflict, "DUPLICATE");
    }

    [Fact]
    public async Task Una_sala_sin_asientos_o_sin_proyeccion_se_rechaza()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);

        (await admin.PostAsync("complexes/2/rooms", new { number = 60, type = "traditional", projections = new[] { "2d" }, rows = Array.Empty<object>() }))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        (await admin.PostAsync("complexes/2/rooms", new { number = 61, type = "traditional", projections = Array.Empty<string>(), rows = new[] { new { label = "A", seats = new[] { new { column = 1, kind = "standard" } } } } }))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }

    [Fact]
    public async Task El_gerente_no_agrega_salas_en_otro_complejo()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);

        (await manager.PostAsync("complexes/2/rooms", Room(70))).ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
    }
}
