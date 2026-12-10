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
    public async Task La_lista_exacta_revisa_en_orden_y_crea_solo_las_validas()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var roomId = (await admin.GetAsync("complexes/1/rooms")).Expect(HttpStatusCode.OK).Items[0].GetProperty("id").GetString();
        var date = TestData.Date(34);
        object Item(string time, bool presale = false) =>
            new { movieId, complexId = "1", roomId, date, startTime = time, projection = "2d", language = "sub", isPresale = presale };
        // La de las 10:30 choca con la de las 10:00 de la misma lista; la de las 12:00 ya cabe y es de preventa.
        var list = new { items = new[] { Item("10:00"), Item("10:30", presale: true), Item("12:00", presale: true) } };

        var rows = (await admin.PostAsync("screening-lists/preview", list)).Expect(HttpStatusCode.OK).Body.GetProperty("rows").EnumerateArray().ToList();
        Assert.Equal(3, rows.Count);
        Assert.Equal(JsonValueKind.Null, rows[0].GetProperty("problem").ValueKind);
        Assert.False(string.IsNullOrEmpty(rows[1].GetProperty("problem").GetString()));
        Assert.Equal(JsonValueKind.Null, rows[2].GetProperty("problem").ValueKind);

        var created = (await admin.PostAsync("screening-lists", list, Guid.NewGuid().ToString())).Expect(HttpStatusCode.Created).Items;
        Assert.Equal(new[] { "10:00", "12:00" }, created.Select(s => s.GetProperty("startTime").GetString()!).ToArray());
        // La marca sigue a su función aunque la de en medio no se haya creado.
        Assert.Equal(new[] { false, true }, created.Select(s => s.GetProperty("isPresale").GetBoolean()).ToArray());
        Assert.Equal(1L, await api.ScalarAsync<long>(
            "select count(*) from funcion where pelicula_id = @movie and es_preventa and hora_inicio = '12:00'", new { movie = int.Parse(movieId) }));
        Assert.Equal(2L, await api.ScalarAsync<long>(
            "select count(*) from funcion where pelicula_id = @movie and idioma = 'Subtitulada'", new { movie = int.Parse(movieId) }));
    }

    [Fact]
    public async Task No_se_programa_en_una_sala_sin_plano_de_asientos()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var roomId = (await admin.GetAsync("complexes/1/rooms")).Expect(HttpStatusCode.OK).Items[0].GetProperty("id").GetString()!;
        var template = await api.ScalarAsync<long>("select count(*) from asiento_plantilla where sala_id = @id", new { id = int.Parse(roomId) });
        // Solo en la base temporal de la prueba: se quita el plano y se restaura al final.
        await api.ExecuteAsync("create table plano_respaldo as select * from asiento_plantilla where sala_id = @id; delete from asiento_plantilla where sala_id = @id",
            new { id = int.Parse(roomId) });
        try
        {
            var listed = (await admin.GetAsync("complexes/1/rooms")).Expect(HttpStatusCode.OK).Items;
            Assert.False(listed.Single(r => r.GetProperty("id").GetString() == roomId).GetProperty("hasSeatTemplate").GetBoolean());
            Assert.All(listed.Where(r => r.GetProperty("id").GetString() != roomId), r => Assert.True(r.GetProperty("hasSeatTemplate").GetBoolean()));
            var list = new { items = new[] { new { movieId, complexId = "1", roomId, date = TestData.Date(35), startTime = "10:00", projection = "2d", language = "es" } } };
            var row = (await admin.PostAsync("screening-lists/preview", list)).Expect(HttpStatusCode.OK).Body.GetProperty("rows")[0];
            Assert.Contains("no tiene plano de asientos", row.GetProperty("problem").GetString());
            (await admin.PostAsync("screening-lists", list, Guid.NewGuid().ToString())).Expect((HttpStatusCode)422);
            Assert.Equal(0L, await api.ScalarAsync<long>("select count(*) from funcion where pelicula_id = @movie", new { movie = int.Parse(movieId) }));
        }
        finally
        {
            await api.ExecuteAsync("insert into asiento_plantilla select * from plano_respaldo; drop table plano_respaldo");
        }
        Assert.Equal(template, await api.ScalarAsync<long>("select count(*) from asiento_plantilla where sala_id = @id", new { id = int.Parse(roomId) }));
    }

    [Fact]
    public async Task Al_eliminar_se_liberan_los_carritos_vencidos_pero_no_uno_activo()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var created = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", TestData.Date(36), "10:00", "18:00"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items;
        var (stale, live) = (int.Parse(created[0].GetProperty("id").GetString()!), int.Parse(created[1].GetProperty("id").GetString()!));

        async Task<int> CartAsync(int screening, string state, string expires)
        {
            var cart = await api.ScalarAsync<int>($"insert into carrito (fecha_expiracion, estado) values ({expires}, '{state}') returning carrito_id");
            await api.ExecuteAsync(
                "insert into detalle_carrito (carrito_id, tipo_item, cantidad, precio_unitario, asiento_id) " +
                "select @cart, 'boleto', 1, 80, min(asiento_id) from asiento where funcion_id = @screening",
                new { cart, screening });
            return cart;
        }
        // El sitio web deja los renglones aunque el carrito se abandone o venza; la llave RESTRICT impedía borrar.
        var abandoned = await CartAsync(stale, "abandonado", "now() - interval '1 hour'");
        var expired = await CartAsync(stale, "activo", "now() - interval '1 day'");
        var buying = await CartAsync(live, "activo", "now() + interval '1 day'");

        // Con un carrito activo vigente no se borra nada.
        var refused = await admin.PostAsync("screenings/removals", new { ids = new[] { live.ToString() } });
        Assert.Equal("RESOURCE_IN_USE", refused.Code);
        Assert.Contains("carrito activo", refused.Text("detail"));
        Assert.Equal(1L, await api.ScalarAsync<long>("select count(*) from funcion where funcion_id = @live", new { live }));

        // Con carritos vencidos o abandonados se liberan y la función se borra con sus asientos.
        (await admin.PostAsync("screenings/removals", new { ids = new[] { stale.ToString() } })).Expect(HttpStatusCode.NoContent);
        Assert.Equal(0L, await api.ScalarAsync<long>("select count(*) from funcion where funcion_id = @stale", new { stale }));
        Assert.Equal(0L, await api.ScalarAsync<long>("select count(*) from asiento where funcion_id = @stale", new { stale }));
        Assert.Equal(0L, await api.ScalarAsync<long>("select count(*) from carrito where carrito_id = any(@carts)", new { carts = new[] { abandoned, expired } }));
        Assert.Equal(1L, await api.ScalarAsync<long>("select count(*) from carrito where carrito_id = @buying", new { buying }));

        await api.ExecuteAsync("delete from detalle_carrito where carrito_id = @buying; delete from carrito where carrito_id = @buying", new { buying });
    }

    [Fact]
    public async Task No_se_desactiva_ni_se_mueve_una_funcion_mientras_alguien_la_esta_comprando()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var date = TestData.Date(41);
        var screening = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", date, "10:00"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items[0];
        var id = int.Parse(screening.GetProperty("id").GetString()!);
        var cart = await api.ScalarAsync<int>("insert into carrito (fecha_expiracion, estado) values (now() + interval '1 day', 'activo') returning carrito_id");
        await api.ExecuteAsync(
            "insert into detalle_carrito (carrito_id, tipo_item, cantidad, precio_unitario, asiento_id) " +
            "select @cart, 'boleto', 1, 80, min(asiento_id) from asiento where funcion_id = @id", new { cart, id });
        try
        {
            object Body(string startTime, bool active) => new
            {
                version = screening.GetProperty("version").GetInt64(), roomId = screening.GetProperty("room").GetProperty("id").GetString(),
                date, startTime, projection = "2d", language = "es", active
            };
            var refused = await admin.PutAsync($"screenings/{id}", Body("10:00", false));
            refused.ExpectProblem(HttpStatusCode.Conflict, "RESOURCE_IN_USE");
            Assert.Contains("comprando", refused.Text("detail"));
            (await admin.PutAsync($"screenings/{id}", Body("11:00", true))).ExpectProblem(HttpStatusCode.Conflict, "RESOURCE_IN_USE");
            Assert.True(await api.ScalarAsync<bool>("select activa from funcion where funcion_id = @id", new { id }));

            // Cambiar solo el idioma no le quita nada a quien está comprando.
            (await admin.PutAsync($"screenings/{id}", new
            {
                version = screening.GetProperty("version").GetInt64(), roomId = screening.GetProperty("room").GetProperty("id").GetString(),
                date, startTime = "10:00", projection = "2d", language = "sub", active = true
            })).Expect(HttpStatusCode.OK);
        }
        finally
        {
            await api.ExecuteAsync("delete from detalle_carrito where carrito_id = @cart; delete from carrito where carrito_id = @cart", new { cart });
        }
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
    public async Task Con_boletos_vendidos_no_se_cambia_la_proyeccion_ni_el_idioma()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var screening = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", TestData.Date(38), "10:00"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items[0];
        var id = int.Parse(screening.GetProperty("id").GetString()!);
        var sale = await api.ScalarAsync<int>(
            "insert into venta (importe_total, cargo_servicio, forma_pago, tipo_venta, complejo_id) values (80, 0, 'Tarjeta', 'Online', 1) returning venta_id");
        await api.ExecuteAsync(
            "with seat as (select asiento_id from asiento where funcion_id = @id and estado = 'disponible' order by asiento_id limit 1), " +
            "sold as (update asiento set estado = 'vendido' where asiento_id in (select asiento_id from seat)) " +
            "insert into detalle_venta_boleto (tipo_boleto_id, precio_unitario, venta_id, asiento_id) select 1, 80, @sale, asiento_id from seat",
            new { id, sale });

        object Edit(string projection, string language) => new
        {
            version = screening.GetProperty("version").GetInt64(),
            roomId = screening.GetProperty("room").GetProperty("id").GetString(),
            date = screening.GetProperty("date").GetString(),
            startTime = screening.GetProperty("startTime").GetString(),
            projection,
            language,
            active = true
        };

        (await admin.PutAsync($"screenings/{id}", Edit("2d", "sub"))).ExpectProblem(HttpStatusCode.Conflict, "RESOURCE_IN_USE");
        (await admin.PutAsync($"screenings/{id}", Edit("3d", "es"))).ExpectProblem(HttpStatusCode.Conflict, "RESOURCE_IN_USE");
        Assert.Equal("es", Codes(await admin.GetAsync($"screenings?from={TestData.Date(38)}&to={TestData.Date(38)}"), id));
    }

    private static string Codes(ApiResponse response, int id) =>
        response.Expect(HttpStatusCode.OK).Items.Single(s => s.GetProperty("id").GetString() == id.ToString()).GetProperty("language").GetProperty("code").GetString()!;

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
