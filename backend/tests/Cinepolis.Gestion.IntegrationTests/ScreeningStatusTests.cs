using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>Activar y desactivar las funciones de un día o una semana. Usa su propia fecha para no compartir salas.</summary>
[Collection(ApiCollection.Name)]
public sealed class ScreeningStatusTests(ApiFixture api)
{
    [Fact]
    public async Task Desactivar_y_volver_a_activar_respeta_la_sala_ocupada()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var roomId = (await admin.GetAsync("complexes/1/rooms")).Expect(HttpStatusCode.OK).Items[0].GetProperty("id").GetString();
        var date = TestData.Date(61);
        object Item(string time) => new { movieId, complexId = "1", roomId, date, startTime = time, projection = "2d", language = "es", isPresale = false };
        (await admin.PostAsync("screening-lists", new { items = new[] { Item("10:00"), Item("14:00") } }, Guid.NewGuid().ToString())).Expect(HttpStatusCode.Created);
        object Status(bool active, bool apply) => new { complexId = "1", from = date, to = date, active, apply };

        // La vista previa no cambia nada.
        var preview = (await admin.PostAsync("screenings/status", Status(active: false, apply: false))).Expect(HttpStatusCode.OK);
        Assert.Equal("2", preview.Text("changed"));
        Assert.Equal(2L, await api.ScalarAsync<long>("select count(*) from funcion where pelicula_id = @movie and activa", new { movie = int.Parse(movieId) }));

        (await admin.PostAsync("screenings/status", Status(active: false, apply: true))).Expect(HttpStatusCode.OK);
        Assert.Equal(0L, await api.ScalarAsync<long>("select count(*) from funcion where pelicula_id = @movie and activa", new { movie = int.Parse(movieId) }));

        // Mientras estaba desactivada, otra función ocupó la sala a las 10:30: la de las 10:00 ya no cabe.
        (await admin.PostAsync("screening-lists", new { items = new[] { Item("10:30") } }, Guid.NewGuid().ToString())).Expect(HttpStatusCode.Created);
        var activated = (await admin.PostAsync("screenings/status", Status(active: true, apply: true))).Expect(HttpStatusCode.OK);
        Assert.Equal("1", activated.Text("changed"));
        Assert.Contains("ocupada", activated.Body.GetProperty("skipped")[0].GetProperty("reason").GetString());
        Assert.Equal(1L, await api.ScalarAsync<long>(
            "select count(*) from funcion where pelicula_id = @movie and activa and hora_inicio = '14:00'", new { movie = int.Parse(movieId) }));
    }

    [Fact]
    public async Task El_gerente_no_cambia_otro_complejo()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var date = TestData.Date(62);

        (await manager.PostAsync("screenings/status", new { complexId = "2", from = date, to = date, active = false, apply = true }))
            .ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
    }
}
