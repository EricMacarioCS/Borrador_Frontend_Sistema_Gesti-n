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

    /* Estadísticas del Club */

    [Fact]
    public async Task Las_estadisticas_del_Club_cuentan_socios_niveles_puntos_y_edades()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var levels = await EnsureLevelsAsync(admin);
        var url = $"club/stats?from={TestData.Date(-6)}&to={TestData.Date(0)}";
        var before = (await admin.GetAsync(url)).Expect(HttpStatusCode.OK).Body;

        // Un socio nuevo del primer nivel a una visita de subir, con puntos que vencen pronto, ganados y canjeados en el periodo.
        var first = levels[0];
        var nextMin = levels[1].GetProperty("minVisits").GetInt32();
        var levelId = int.Parse(first.GetProperty("id").GetString()!);
        var memberId = await api.ScalarAsync<int>("""
            insert into cuenta_club (usuario_cc, numero_tarjeta, nombre, apellidos, correo, fecha_nacimiento, genero, fecha_registro,
                                     puntos_acumulados, puntos_vencen_fecha, visitas_semestre_actual, semestre_actual, nivel_id)
            values (@user, @card, 'Ana', 'Prueba', @user, @born, 'Mujer', @today, 120, @soon, @visits, '2026-2', @levelId)
            returning socio_id
            """, new { user = TestData.Unique("socio") + "@prueba.test", card = Guid.NewGuid().ToString("N")[..16],
                       born = TestData.Today.AddYears(-30), today = TestData.Today, soon = TestData.Today.AddDays(10),
                       visits = nextMin - 1, levelId });
        try
        {
            await api.ExecuteAsync("""
                insert into detalle_puntos (fecha_movimiento, tipo_movimiento, cantidad_puntos, socio_id) values
                    (@at, 'acumulacion', 50, @memberId), (@at, 'canje', 20, @memberId)
                """, new { memberId, at = TestData.Today.ToDateTime(new TimeOnly(12, 0)) });
            // La base recalcula el saldo con los movimientos (un trigger): se compara contra lo que quedó.
            var balance = await api.ScalarAsync<decimal>("select puntos_acumulados from cuenta_club where socio_id = @memberId", new { memberId });
            var after = (await admin.GetAsync(url)).Expect(HttpStatusCode.OK).Body;

            int Int(JsonElement e, string name) => e.GetProperty(name).GetInt32();
            decimal Points(JsonElement e, string name) => e.GetProperty("points").GetProperty(name).GetDecimal();
            JsonElement Level(JsonElement e) => e.GetProperty("levels").EnumerateArray().Single(l => l.GetProperty("levelId").GetString() == levelId.ToString());
            int Bucket(JsonElement e, string list, string name) =>
                e.GetProperty(list).EnumerateArray().Where(x => x.GetProperty("name").GetString() == name).Select(x => x.GetProperty("count").GetInt32()).FirstOrDefault();

            Assert.Equal(Int(before, "members") + 1, Int(after, "members"));
            Assert.Equal(Int(before, "newMembers") + 1, Int(after, "newMembers"));
            Assert.Equal(Int(Level(before), "members") + 1, Int(Level(after), "members"));
            Assert.Equal(Int(Level(before), "nearNext") + 1, Int(Level(after), "nearNext"));
            Assert.Equal(Points(before, "balance") + balance, Points(after, "balance"));
            Assert.Equal(Points(before, "earned") + 50, Points(after, "earned"));
            Assert.Equal(Points(before, "redeemed") + 20, Points(after, "redeemed"));
            Assert.Equal(Points(before, "expiring") + balance, Points(after, "expiring"));
            Assert.Equal(Bucket(before, "ages", "25 a 34") + 1, Bucket(after, "ages", "25 a 34"));
            Assert.Equal(Bucket(before, "genders", "Mujer") + 1, Bucket(after, "genders", "Mujer"));
        }
        finally
        {
            await api.ExecuteAsync("delete from detalle_puntos where socio_id = @memberId; delete from cuenta_club where socio_id = @memberId", new { memberId });
        }
    }

    [Fact]
    public async Task El_gerente_de_un_complejo_no_ve_las_estadisticas_del_Club()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var response = await manager.GetAsync($"club/stats?from={TestData.Date(-6)}&to={TestData.Date(0)}");
        Assert.Equal(HttpStatusCode.Forbidden, response.Status);
    }
}
