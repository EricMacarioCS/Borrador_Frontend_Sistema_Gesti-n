using System.Net;
using System.Text.Json;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>Niveles del Club: renombrar y guardar la escalera completa, como en la base real (Fan, Fanático, Súper Fanático).</summary>
[Collection(ApiCollection.Name)]
public sealed class ClubLevelsTests(ApiFixture api)
{
    private async Task<List<JsonElement>> EnsureLevelsAsync(ApiClient admin)
    {
        if (await api.ScalarAsync<long>("select count(*) from nivel_club") == 0)
        {
            await api.ExecuteAsync("""
                insert into nivel_club (nombre_nivel, visitas_min_semestre, visitas_max_semestre, porcentaje_acumulacion_puntos, descripcion_beneficios) values
                    ('Fan', 0, 11, 5, 'Acumula puntos.'), ('Fanatico', 12, 23, 10, 'Preventas.'), ('Super Fanatico', 24, null, 10, 'Funciones privadas.')
                """);
        }
        return (await admin.GetAsync("club-levels")).Expect(HttpStatusCode.OK).Items.OrderBy(l => l.GetProperty("minVisits").GetInt32()).ToList();
    }

    private static object Body(IEnumerable<JsonElement> levels, Func<JsonElement, string>? rename = null) => new
    {
        levels = levels.Select(l => new
        {
            id = l.GetProperty("id").GetString(), version = l.GetProperty("version").GetInt64(),
            name = rename?.Invoke(l) ?? l.GetProperty("name").GetString(),
            minVisits = l.GetProperty("minVisits").GetInt32(),
            maxVisits = l.GetProperty("maxVisits").ValueKind == JsonValueKind.Null ? (int?)null : l.GetProperty("maxVisits").GetInt32(),
            pointsPercent = l.GetProperty("pointsPercent").GetDecimal(), benefits = l.GetProperty("benefits").GetString()
        })
    };

    [Fact]
    public async Task Renombrar_con_acentos_y_volver_a_renombrar_enseguida()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var levels = await EnsureLevelsAsync(admin);
        var original = levels.Select(l => l.GetProperty("name").GetString()!).ToList();
        try
        {
            var first = (await admin.PutAsync("club-levels", Body(levels, l => l.GetProperty("minVisits").GetInt32() == 12 ? "Fanático" : l.GetProperty("name").GetString()!)))
                .Expect(HttpStatusCode.OK).Items.OrderBy(l => l.GetProperty("minVisits").GetInt32()).ToList();
            Assert.Equal("Fanático", first[1].GetProperty("name").GetString());

            // Con las versiones que devolvió el primer guardado, el segundo entra sin conflicto.
            var second = (await admin.PutAsync("club-levels", Body(first, l => l.GetProperty("minVisits").GetInt32() == 24 ? "Súper Fanático" : l.GetProperty("name").GetString()!)))
                .Expect(HttpStatusCode.OK).Items.OrderBy(l => l.GetProperty("minVisits").GetInt32()).ToList();
            Assert.Equal(["Fan", "Fanático", "Súper Fanático"], second.Select(l => l.GetProperty("name").GetString()!));
        }
        finally
        {
            for (var i = 0; i < levels.Count; i++)
                await api.ExecuteAsync("update nivel_club set nombre_nivel = @name where nivel_id = @id", new { name = original[i], id = int.Parse(levels[i].GetProperty("id").GetString()!) });
        }
    }

    [Fact]
    public async Task Si_alguien_cambia_los_niveles_por_fuera_mientras_se_editan_se_avisa_conflicto()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var levels = await EnsureLevelsAsync(admin);
        var id = int.Parse(levels[1].GetProperty("id").GetString()!);
        var name = levels[1].GetProperty("name").GetString()!;
        try
        {
            // El equipo de base corrige el nombre directo en la base mientras la pantalla está abierta.
            await api.ExecuteAsync("update nivel_club set nombre_nivel = @name where nivel_id = @id", new { name = name + " (base)", id });
            (await admin.PutAsync("club-levels", Body(levels, l => l.GetProperty("name").GetString() + " editado")))
                .ExpectProblem(HttpStatusCode.Conflict, "VERSION_CONFLICT");
        }
        finally
        {
            await api.ExecuteAsync("update nivel_club set nombre_nivel = @name where nivel_id = @id", new { name, id });
        }
    }

    [Fact]
    public async Task Dos_niveles_con_el_mismo_nombre_o_uno_sin_nombre_se_rechazan()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var levels = await EnsureLevelsAsync(admin);
        // Mismo nombre (sin importar mayúsculas): se rechaza.
        (await admin.PutAsync("club-levels", Body(levels, l => "fan"))).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        // Un nombre vacío también.
        (await admin.PutAsync("club-levels", Body(levels, l => l.GetProperty("minVisits").GetInt32() == 0 ? "  " : l.GetProperty("name").GetString()!)))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }
}
