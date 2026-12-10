using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

[Collection(ApiCollection.Name)]
public sealed class MoviesTests(ApiFixture api)
{
    [Fact]
    public async Task Crear_editar_y_borrar_una_pelicula()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var title = TestData.Unique("Película");

        var created = await TestData.CreateMovieAsync(admin, title);
        var id = created.Text("id");
        Assert.Equal(1, created.Body.GetProperty("cast").GetArrayLength());
        Assert.Equal("cartelera", created.Text("category"));
        Assert.Equal("Cartelera", await api.ScalarAsync<string>("select categoria from pelicula where pelicula_id = @id", new { id = int.Parse(id) }));
        Assert.False(created.Body.TryGetProperty("releaseDate", out _));

        var updated = (await admin.PutAsync($"movies/{id}", TestData.Movie(title + " editada", 110, created.Version))).Expect(HttpStatusCode.OK);
        Assert.Equal(110, updated.Body.GetProperty("durationMinutes").GetInt32());
        Assert.Equal(110, await api.ScalarAsync<int>("select duracion_min from pelicula where pelicula_id = @id", new { id = int.Parse(id) }));

        (await admin.DeleteAsync($"movies/{id}?version={updated.Version}")).Expect(HttpStatusCode.NoContent);
        Assert.DoesNotContain((await admin.GetAsync("movies")).Items, m => m.GetProperty("id").GetString() == id);
    }

    [Fact]
    public async Task El_slug_repetido_se_rechaza()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var title = TestData.Unique("Repetida");
        await TestData.CreateMovieAsync(admin, title);

        (await admin.PostAsync("movies", TestData.Movie(title))).ExpectProblem(HttpStatusCode.Conflict, "DUPLICATE");
    }

    [Fact]
    public async Task Guardar_sobre_una_version_vieja_da_conflicto()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var title = TestData.Unique("Concurrente");
        var created = await TestData.CreateMovieAsync(admin, title);
        var id = created.Text("id");
        (await admin.PutAsync($"movies/{id}", TestData.Movie(title, 100, created.Version))).Expect(HttpStatusCode.OK);

        // Otra persona guardó con la versión que ya no es la actual.
        (await admin.PutAsync($"movies/{id}", TestData.Movie(title, 120, created.Version)))
            .ExpectProblem(HttpStatusCode.Conflict, "VERSION_CONFLICT");
    }

    [Fact]
    public async Task Los_datos_invalidos_se_explican_en_espanol()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);

        var response = await admin.PostAsync("movies", TestData.Movie(TestData.Unique("Inválida"), durationMinutes: 0));

        response.ExpectProblem((HttpStatusCode)422, "VALIDATION_FAILED");
        Assert.False(string.IsNullOrWhiteSpace(response.Text("detail")));
    }

    [Fact]
    public async Task Una_pelicula_con_funciones_no_se_borra_ni_cambia_su_duracion()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var title = TestData.Unique("Programada");
        var movie = await TestData.CreateMovieAsync(admin, title);
        var id = movie.Text("id");
        (await admin.PostAsync("screening-batches", TestData.Schedule(id, "1", TestData.Date(15), "09:00"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created);

        (await admin.PutAsync($"movies/{id}", TestData.Movie(title, 150, movie.Version))).ExpectProblem(HttpStatusCode.Conflict, "RESOURCE_IN_USE");
        (await admin.DeleteAsync($"movies/{id}?version={movie.Version}")).ExpectProblem(HttpStatusCode.Conflict, "RESOURCE_IN_USE");
    }

    [Fact]
    public async Task Las_funciones_desactivadas_no_cuentan_como_programadas()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var title = TestData.Unique("Desactivada");
        var movie = await TestData.CreateMovieAsync(admin, title);
        var id = movie.Text("id");
        var screening = (await admin.PostAsync("screening-batches", TestData.Schedule(id, "1", TestData.Date(16), "09:00"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items[0];
        (await admin.PutAsync($"screenings/{screening.GetProperty("id").GetString()}", new
        {
            version = screening.GetProperty("version").GetInt64(), roomId = screening.GetProperty("room").GetProperty("id").GetString(),
            date = TestData.Date(16), startTime = "09:00", projection = "2d", language = "es", active = false
        })).Expect(HttpStatusCode.OK);

        var listed = (await admin.GetAsync("movies")).Expect(HttpStatusCode.OK).Items.Single(m => m.GetProperty("id").GetString() == id);
        Assert.Equal(0, listed.GetProperty("upcomingScreenings").GetInt32());
        // La duración ya se puede cambiar: la hora de fin de cada función sale de la duración de la película.
        var updated = (await admin.PutAsync($"movies/{id}", TestData.Movie(title, 150, movie.Version))).Expect(HttpStatusCode.OK);
        // Pero no se borra: la función desactivada sigue registrada.
        var refused = await admin.DeleteAsync($"movies/{id}?version={updated.Version}");
        refused.ExpectProblem(HttpStatusCode.Conflict, "RESOURCE_IN_USE");
        Assert.Contains("desactivadas", refused.Text("detail"));
    }
}
