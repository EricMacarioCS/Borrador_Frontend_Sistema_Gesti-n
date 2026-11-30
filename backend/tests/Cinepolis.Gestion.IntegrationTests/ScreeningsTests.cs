using System.Net;
using System.Text.Json;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>
/// Plaza Norte (complejo 1) tiene dos salas tradicionales 2D. Cada prueba usa su propia fecha para no compartir salas.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ScreeningsTests(ApiFixture api)
{
    [Fact]
    public async Task La_vista_previa_reparte_las_salas_y_avisa_cuando_ya_no_caben()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");

        var plan = (await admin.PostAsync("screening-batches/preview", TestData.Schedule(movieId, "1", TestData.Date(30), "10:00", "10:30", "11:00")))
            .Expect(HttpStatusCode.OK);

        var rows = plan.Body.GetProperty("rows").EnumerateArray().ToList();
        Assert.Equal(3, rows.Count);
        var rooms = rows.Take(2).Select(r => r.GetProperty("room").GetProperty("id").GetString()).ToList();
        Assert.Equal(2, rooms.Distinct().Count());
        Assert.All(rows.Take(2), r => Assert.Equal(JsonValueKind.Null, r.GetProperty("problem").ValueKind));
        // A las 11:00 las dos salas siguen ocupadas (95 minutos de película + 20 de limpieza).
        Assert.Equal(JsonValueKind.Null, rows[2].GetProperty("room").ValueKind);
        Assert.False(string.IsNullOrEmpty(rows[2].GetProperty("problem").GetString()));
    }

    [Fact]
    public async Task Crear_un_lote_genera_los_asientos_de_cada_funcion()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");

        var created = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", TestData.Date(31), "10:00", "10:30"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items;

        Assert.Equal(2, created.Count);
        foreach (var screening in created)
        {
            var id = int.Parse(screening.GetProperty("id").GetString()!);
            // Lo hace el disparador trg_generar_asientos a partir de asiento_plantilla (4 asientos por sala).
            Assert.Equal(4L, await api.ScalarAsync<long>("select count(*) from asiento where funcion_id = @id", new { id }));
        }
    }

    [Fact]
    public async Task El_lote_es_idempotente_por_clave()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var date = TestData.Date(32);
        var key = Guid.NewGuid().ToString();

        var first = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", date, "10:00"), key)).Expect(HttpStatusCode.Created);
        var repeated = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", date, "10:00"), key)).Expect(HttpStatusCode.Created);

        Assert.Equal(Ids(first), Ids(repeated));
        Assert.Equal(1L, await api.ScalarAsync<long>(
            "select count(*) from funcion where pelicula_id = @movie", new { movie = int.Parse(movieId) }));

        (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", date, "18:00"), key))
            .ExpectProblem(HttpStatusCode.Conflict, "IDEMPOTENCY_CONFLICT");
        // Con otra clave, la misma función ya está programada y no queda nada que crear.
        (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", date, "10:00"), Guid.NewGuid().ToString()))
            .Expect((HttpStatusCode)422);
    }

    [Fact]
    public async Task Mover_una_funcion_encima_de_otra_da_conflicto_de_horario()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var date = TestData.Date(33);
        var created = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", date, "10:00", "10:30"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items;
        var (moving, other) = (created[0], created[1]);

        var response = await admin.PutAsync($"screenings/{moving.GetProperty("id").GetString()}", new
        {
            version = moving.GetProperty("version").GetInt64(),
            roomId = other.GetProperty("room").GetProperty("id").GetString(),
            date,
            startTime = other.GetProperty("startTime").GetString(),
            projection = "2d",
            language = "es",
            active = true
        });

        response.ExpectProblem(HttpStatusCode.Conflict, "SCHEDULE_CONFLICT");
    }

    [Fact]
    public async Task Retirar_funciones_las_borra_con_sus_asientos()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var created = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", TestData.Date(34), "10:00", "10:30"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created);
        var ids = Ids(created);

        (await admin.PostAsync("screenings/removals", new { ids })).Expect(HttpStatusCode.NoContent);

        var numericIds = ids.Select(int.Parse).ToArray();
        Assert.Equal(0L, await api.ScalarAsync<long>("select count(*) from funcion where funcion_id = any(@numericIds)", new { numericIds }));
        Assert.Equal(0L, await api.ScalarAsync<long>("select count(*) from asiento where funcion_id = any(@numericIds)", new { numericIds }));
    }

    [Fact]
    public async Task Consultar_funciones_pide_un_rango_de_fechas()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);

        (await admin.GetAsync("screenings")).Expect(HttpStatusCode.BadRequest);
    }

    private static List<string> Ids(ApiResponse batch) => [.. batch.Items.Select(s => s.GetProperty("id").GetString()!)];
}
