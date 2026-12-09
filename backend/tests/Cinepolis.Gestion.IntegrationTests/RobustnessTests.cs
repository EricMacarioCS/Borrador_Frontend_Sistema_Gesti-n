using System.Net;
using System.Text.Json;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>
/// Lo que podría fallar en uso real: ediciones simultáneas, datos que cambian por fuera (la página web o la base),
/// permisos, entradas inválidas y límites. Cada caso deja la base como estaba o usa sus propias fechas y nombres.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class RobustnessTests(ApiFixture api)
{
    private static object Promotion(string name, object? rules = null, string kind = "2x1", string? validFrom = null, string? validTo = null) => new
    {
        name, kind, description = "Prueba.", restrictions = "No es acumulable.", validFrom = validFrom ?? TestData.Date(0), validTo = validTo ?? TestData.Date(30),
        appliesToAll = true, complexIds = Array.Empty<string>(), clubLevelId = (string?)null, rules = rules ?? new { benefit = "2x1" }
    };

    private static object Banner(string title, string? promotionId, string targetUrl = "/promociones") => new
    {
        title, imageUrl = "https://example.test/banner.jpg", targetUrl, startsOn = TestData.Date(0), endsOn = TestData.Date(10),
        active = true, appliesToAll = true, complexIds = Array.Empty<string>(), promotionId
    };

    /* Promociones */

    [Fact]
    public async Task Dos_personas_editan_la_misma_promocion_y_la_segunda_recibe_conflicto()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var created = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Conflicto")))).Expect(HttpStatusCode.Created);
        var stale = created.Version;

        (await admin.PutAsync($"promotions/{created.Text("id")}", new { version = stale, name = "Primera", kind = "2x1", description = "A", restrictions = "B",
            validFrom = TestData.Date(0), validTo = TestData.Date(30), appliesToAll = true, complexIds = Array.Empty<string>(), rules = new { benefit = "2x1" } }))
            .Expect(HttpStatusCode.OK);
        (await admin.PutAsync($"promotions/{created.Text("id")}", new { version = stale, name = "Segunda", kind = "2x1", description = "A", restrictions = "B",
            validFrom = TestData.Date(0), validTo = TestData.Date(30), appliesToAll = true, complexIds = Array.Empty<string>(), rules = new { benefit = "2x1" } }))
            .ExpectProblem(HttpStatusCode.Conflict, "VERSION_CONFLICT");
    }

    [Fact]
    public async Task Un_tipo_desactivado_en_el_catalogo_no_se_ofrece_para_nuevas_pero_la_existente_lo_conserva()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var existing = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Combo"), kind: "combo"))).Expect(HttpStatusCode.Created);
        await api.ExecuteAsync("update cat_tipo_promocion set activo = false where codigo = 'combo'");
        try
        {
            (await admin.PostAsync("promotions", Promotion(TestData.Unique("Nueva combo"), kind: "combo"))).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
            (await admin.PutAsync($"promotions/{existing.Text("id")}", new { version = existing.Version, name = "Combo editado", kind = "combo", description = "A",
                restrictions = "B", validFrom = TestData.Date(0), validTo = TestData.Date(30), appliesToAll = true, complexIds = Array.Empty<string>(),
                rules = new { benefit = "2x1" } })).Expect(HttpStatusCode.OK);
            // Un tipo que no existe en el catálogo es un error claro, no un error de la base.
            (await admin.PostAsync("promotions", Promotion(TestData.Unique("Inventado"), kind: "inventado"))).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        }
        finally
        {
            await api.ExecuteAsync("update cat_tipo_promocion set activo = true where codigo = 'combo'");
        }
    }

    [Theory]
    [InlineData("{\"benefit\":\"percent\",\"percent\":0}")]
    [InlineData("{\"benefit\":\"percent\",\"percent\":101}")]
    [InlineData("{\"benefit\":\"fixed-amount\",\"amount\":{\"amount\":0,\"currency\":\"MXN\"}}")]
    [InlineData("{\"benefit\":\"free-product\",\"giftProductId\":\"999999\"}")]
    [InlineData("{\"benefit\":\"2x1\",\"quotaPerMember\":2}")]
    [InlineData("{\"benefit\":\"2x1\",\"minTickets\":5,\"maxTickets\":2}")]
    [InlineData("{\"benefit\":\"2x1\",\"weekdays\":[]}")]
    [InlineData("{\"benefit\":\"2x1\",\"roomTypes\":[\"planetario\"]}")]
    [InlineData("{\"benefit\":\"2x1\",\"projections\":[\"8d\"]}")]
    [InlineData("{\"benefit\":\"regalo-sorpresa\"}")]
    public async Task Reglas_invalidas_se_rechazan_con_validacion_y_no_con_error_de_la_base(string rules)
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var parsed = JsonSerializer.Deserialize<JsonElement>(rules);
        (await admin.PostAsync("promotions", Promotion(TestData.Unique("Inválida"), parsed))).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }

    [Fact]
    public async Task Un_regalo_que_pide_elegir_opciones_no_se_acepta()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        // Un combo que pide elegir el refresco: no se puede entregar sin preguntarle al cliente.
        var comboId = await api.ScalarAsync<int>(
            "insert into producto_dulceria (api_id, nombre_producto, estructura, descripcion, categoria_id) values (@api, 'Combo con refresco', 'combo', 'Prueba', 1) returning producto_id",
            new { api = $"PRUEBA-{Guid.NewGuid():N}"[..20] });
        await api.ExecuteAsync("insert into modificador_regla (producto_id, titulo_regla, tipo_modificador, min_items, max_items) values (@comboId, 'Elige tu refresco', 'flavor', 1, 1)",
            new { comboId });

        (await admin.PostAsync("promotions", Promotion(TestData.Unique("Regalo combo"), new { benefit = "free-product", giftProductId = comboId.ToString(), appliesTo = "concessions" })))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        // Unas palomitas sin opciones sí.
        (await admin.PostAsync("promotions", Promotion(TestData.Unique("Regalo palomitas"), new { benefit = "free-product", giftProductId = "1", appliesTo = "concessions" })))
            .Expect(HttpStatusCode.Created);
    }

    [Fact]
    public async Task Un_gerente_no_crea_promociones_ni_folios()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var promotionId = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Del admin")))).Expect(HttpStatusCode.Created).Text("id");

        Assert.Contains((await manager.PostAsync("promotions", Promotion(TestData.Unique("Del gerente")))).Status, new[] { HttpStatusCode.Forbidden });
        Assert.Equal(HttpStatusCode.Forbidden, (await manager.PostAsync("folios", new { kind = "promotional", use = "tickets", promotionId })).Status);
    }

    /* Folios */

    [Fact]
    public async Task Los_usos_maximos_no_bajan_de_lo_que_ya_uso_la_pagina_web()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var promotionId = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Usos")))).Expect(HttpStatusCode.Created).Text("id");
        var folio = (await admin.PostAsync("folios", new { kind = "promotional", use = "tickets", promotionId, maxUses = 5 })).Expect(HttpStatusCode.Created);
        // La página web lo usó dos veces al cobrar.
        await api.ExecuteAsync("update folio set usos = 2 where folio_id = @id", new { id = int.Parse(folio.Text("id")) });
        var current = (await admin.GetAsync($"folios?search={folio.Text("code")}")).Expect(HttpStatusCode.OK).Items.Single();

        (await admin.PutAsync($"folios/{folio.Text("id")}", new { version = current.GetProperty("version").GetInt64(), maxUses = 1 }))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        var updated = (await admin.PutAsync($"folios/{folio.Text("id")}", new { version = current.GetProperty("version").GetInt64(), maxUses = 2 })).Expect(HttpStatusCode.OK);
        // Llegó a su máximo: queda usado.
        Assert.Equal("used", updated.Text("status"));
    }

    [Fact]
    public async Task Un_comprobante_WEB_mal_etiquetado_como_Cinepass_no_aparece_ni_se_puede_tocar()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var code = $"WEB-{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}";
        // Así guarda hoy la página web sus compras (pendiente de que use 'Compra').
        await api.ExecuteAsync("insert into folio (codigo, tipo_folio, tipo_uso, estado) values (@code, 'Cinepass', 'boletos', 'activo')", new { code });
        var id = await api.ScalarAsync<int>("select folio_id from folio where codigo = @code", new { code });

        Assert.Equal(0, (await admin.GetAsync($"folios?search={code}")).Expect(HttpStatusCode.OK).Body.GetProperty("total").GetInt32());
        (await admin.PutAsync($"folios/{id}/cancel", new { version = 1 })).ExpectProblem(HttpStatusCode.NotFound, "NOT_FOUND");
        Assert.Equal("activo", await api.ScalarAsync<string>("select estado from folio where folio_id = @id", new { id }));
    }

    [Fact]
    public async Task Folios_para_una_promocion_terminada_vencidos_o_de_mas_se_rechazan()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var ended = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Terminada"), validFrom: TestData.Date(-20), validTo: TestData.Date(-1))))
            .Expect(HttpStatusCode.Created).Text("id");
        var current = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Vigente")))).Expect(HttpStatusCode.Created).Text("id");

        (await admin.PostAsync("folios", new { kind = "promotional", use = "tickets", promotionId = ended })).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        (await admin.PostAsync("folios", new { kind = "promotional", use = "tickets", promotionId = current, expiresOn = TestData.Date(-1) }))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        (await admin.PostAsync("folios/batch", new { count = 1001, kind = "promotional", use = "tickets", promotionId = current }))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        (await admin.PostAsync("folios", new { kind = "compra", use = "tickets", promotionId = current })).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }

    [Fact]
    public async Task Un_codigo_de_folio_repetido_es_duplicado()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var promotionId = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Repetido")))).Expect(HttpStatusCode.Created).Text("id");
        var code = $"REP-{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}";
        (await admin.PostAsync("folios", new { code, kind = "promotional", use = "tickets", promotionId })).Expect(HttpStatusCode.Created);
        (await admin.PostAsync("folios", new { code = code.ToLowerInvariant(), kind = "promotional", use = "tickets", promotionId })).ExpectProblem(HttpStatusCode.Conflict, "DUPLICATE");
    }

    /* Banners */

    [Fact]
    public async Task Un_banner_no_se_liga_a_una_promocion_terminada_pero_el_que_ya_estaba_se_puede_editar()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var promotionId = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Se termina")))).Expect(HttpStatusCode.Created).Text("id");
        var banner = (await admin.PostAsync("banners", Banner(TestData.Unique("Ligado"), promotionId))).Expect(HttpStatusCode.Created);
        // La promoción termina después (por ejemplo, con «Terminar hoy» de ayer).
        await api.ExecuteAsync("update promocion set fecha_inicio_vigencia = current_date - 10, fecha_fin_vigencia = current_date - 1 where promocion_id = @id",
            new { id = int.Parse(promotionId) });

        (await admin.PutAsync($"banners/{banner.Text("id")}", new { version = banner.Version, title = "Ligado editado", imageUrl = "https://example.test/banner.jpg",
            targetUrl = "/x", startsOn = TestData.Date(0), endsOn = TestData.Date(10), active = true, appliesToAll = true, complexIds = Array.Empty<string>(), promotionId }))
            .Expect(HttpStatusCode.OK);
        (await admin.PostAsync("banners", Banner(TestData.Unique("Nuevo"), promotionId))).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        (await admin.PostAsync("banners", Banner(TestData.Unique("Fantasma"), "999999"))).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }

    [Theory]
    [InlineData("javascript:alert(1)")]
    [InlineData("http://sin-cifrar.test")]
    [InlineData("//otro-sitio.test")]
    [InlineData("/con espacio")]
    public async Task Un_enlace_de_banner_peligroso_se_rechaza(string targetUrl)
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        (await admin.PostAsync("banners", Banner(TestData.Unique("Peligro"), null, targetUrl))).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }

    [Fact]
    public async Task Pasar_banners_a_una_promocion_inexistente_o_a_la_misma_se_rechaza()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var promotionId = (await admin.PostAsync("promotions", Promotion(TestData.Unique("Relink")))).Expect(HttpStatusCode.Created).Text("id");
        (await admin.PostAsync("banners/relink", new { fromPromotionId = promotionId, toPromotionId = "999999" })).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        (await admin.PostAsync("banners/relink", new { fromPromotionId = promotionId, toPromotionId = promotionId })).ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }

    /* Funciones y salas */

    [Fact]
    public async Task Una_funcion_nueva_a_la_misma_hora_que_una_desactivada_sin_ventas_la_reemplaza()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var roomId = (await admin.GetAsync("complexes/1/rooms")).Expect(HttpStatusCode.OK).Items[0].GetProperty("id").GetString();
        var date = TestData.Date(71);
        object Item(string time) => new { movieId, complexId = "1", roomId, date, startTime = time, projection = "2d", language = "es", isPresale = false };
        var old = (await admin.PostAsync("screening-lists", new { items = new[] { Item("10:00") } }, Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items[0].GetProperty("id").GetString()!;
        (await admin.PostAsync("screenings/status", new { complexId = "1", from = date, to = date, active = false, apply = true })).Expect(HttpStatusCode.OK);

        // uq_funcion_logica cuenta también las inactivas, pero una desactivada sin ventas no estorba: se reemplaza.
        var rows = (await admin.PostAsync("screening-lists/preview", new { items = new[] { Item("10:00") } })).Expect(HttpStatusCode.OK)
            .Body.GetProperty("rows").EnumerateArray().ToList();
        Assert.Equal(JsonValueKind.Null, rows[0].GetProperty("problem").ValueKind);
        Assert.True(rows[0].GetProperty("replacesInactive").GetBoolean());
        var created = (await admin.PostAsync("screening-lists", new { items = new[] { Item("10:00"), Item("12:30") } }, Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items;
        Assert.Equal(["10:00", "12:30"], created.Select(s => s.GetProperty("startTime").GetString()!));
        Assert.Equal(0, await api.ScalarAsync<int>("select count(*) from funcion where funcion_id = @id", new { id = int.Parse(old) }));
        Assert.True(await api.ScalarAsync<bool>(
            "select exists(select 1 from auditoria_cambio where datos_nuevos->>'resumen' like 'Reemplazó la función desactivada%' and registro_id = @id)", new { id = old }));
    }

    [Fact]
    public async Task Mover_una_funcion_a_la_hora_de_una_desactivada_sin_ventas_la_reemplaza()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var roomId = (await admin.GetAsync("complexes/1/rooms")).Expect(HttpStatusCode.OK).Items[0].GetProperty("id").GetString();
        var date = TestData.Date(72);
        object Item(string time) => new { movieId, complexId = "1", roomId, date, startTime = time, projection = "2d", language = "es", isPresale = false };
        var created = (await admin.PostAsync("screening-lists", new { items = new[] { Item("10:00"), Item("16:00") } }, Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items;
        var (inactive, moving) = (created[0], created[1]);
        (await admin.PutAsync($"screenings/{inactive.GetProperty("id").GetString()}", new
        {
            version = inactive.GetProperty("version").GetInt64(), roomId, date, startTime = "10:00", projection = "2d", language = "es", active = false
        })).Expect(HttpStatusCode.OK);

        (await admin.PutAsync($"screenings/{moving.GetProperty("id").GetString()}", new
        {
            version = moving.GetProperty("version").GetInt64(), roomId, date, startTime = "10:00", projection = "2d", language = "es", active = true
        })).Expect(HttpStatusCode.OK);
        Assert.Equal(0, await api.ScalarAsync<int>("select count(*) from funcion where funcion_id = @id", new { id = int.Parse(inactive.GetProperty("id").GetString()!) }));
    }

    [Fact]
    public async Task Una_cancelada_con_boletos_vendidos_sigue_ocupando_su_hora()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var roomId = (await admin.GetAsync("complexes/1/rooms")).Expect(HttpStatusCode.OK).Items[0].GetProperty("id").GetString();
        var date = TestData.Date(73);
        object Item(string time) => new { movieId, complexId = "1", roomId, date, startTime = time, projection = "2d", language = "es", isPresale = false };
        var id = int.Parse((await admin.PostAsync("screening-lists", new { items = new[] { Item("10:00") } }, Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items[0].GetProperty("id").GetString()!);
        // Un boleto vendido y luego la función cancelada.
        var sale = await api.ScalarAsync<int>(
            "insert into venta (importe_total, cargo_servicio, forma_pago, tipo_venta, complejo_id) values (80, 0, 'Tarjeta', 'Online', 1) returning venta_id");
        await api.ExecuteAsync(
            "with seat as (select asiento_id from asiento where funcion_id = @id order by asiento_id limit 1), " +
            "sold as (update asiento set estado = 'vendido' where asiento_id in (select asiento_id from seat)) " +
            "insert into detalle_venta_boleto (tipo_boleto_id, precio_unitario, venta_id, asiento_id) select 1, 80, @sale, asiento_id from seat", new { id, sale });
        (await admin.PostAsync("screenings/cancellations", new { ids = new[] { id.ToString() }, reason = "Falla" }, Guid.NewGuid().ToString())).Expect(HttpStatusCode.OK);

        var rows = (await admin.PostAsync("screening-lists/preview", new { items = new[] { Item("10:00") } })).Expect(HttpStatusCode.OK)
            .Body.GetProperty("rows").EnumerateArray().ToList();
        Assert.Contains("cancelada con boletos vendidos", rows[0].GetProperty("problem").GetString());
        Assert.Equal(1, await api.ScalarAsync<int>("select count(*) from funcion where funcion_id = @id", new { id }));
    }

    [Fact]
    public async Task Activar_o_desactivar_mas_de_14_dias_o_al_reves_se_rechaza()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        (await admin.PostAsync("screenings/status", new { complexId = "1", from = TestData.Date(1), to = TestData.Date(20), active = false, apply = false }))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        (await admin.PostAsync("screenings/status", new { complexId = "1", from = TestData.Date(5), to = TestData.Date(1), active = false, apply = false }))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }

    [Fact]
    public async Task Un_plano_con_filas_de_mas_o_columnas_repetidas_se_rechaza()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var tooMany = Enumerable.Range(0, 31).Select(i => new { label = i < 26 ? ((char)('A' + i)).ToString() : "A" + (char)('A' + i - 26), seats = new[] { new { column = 1, kind = "standard" } } });
        (await admin.PostAsync("complexes/2/rooms", new { number = 80, type = "traditional", projections = new[] { "2d" }, rows = tooMany }))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
        var repeated = new[] { new { label = "A", seats = new[] { new { column = 1, kind = "standard" }, new { column = 1, kind = "standard" } } } };
        (await admin.PostAsync("complexes/2/rooms", new { number = 81, type = "traditional", projections = new[] { "2d" }, rows = repeated }))
            .ExpectProblem(HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED");
    }

    /* Estadísticas */

    [Fact]
    public async Task Las_estadisticas_responden_con_todas_las_secciones_y_el_gerente_no_ve_el_ranking()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var chain = (await admin.GetAsync($"stats?from={TestData.Date(-6)}&to={TestData.Date(0)}")).Expect(HttpStatusCode.OK).Body;
        foreach (var section in new[] { "channels", "payments", "customers", "advance", "refunds", "complexes", "discounts", "roomTypes", "languages", "timing", "carts", "salesWithConcessions" })
            Assert.True(chain.TryGetProperty(section, out _), $"Falta {section}");
        Assert.True(chain.GetProperty("complexes").GetArrayLength() >= 2);
        Assert.Equal(24, chain.GetProperty("timing").GetProperty("hours").GetArrayLength());
        Assert.Equal(7, chain.GetProperty("timing").GetProperty("weekdays").GetArrayLength());

        var own = (await manager.GetAsync($"stats?from={TestData.Date(-6)}&to={TestData.Date(0)}")).Expect(HttpStatusCode.OK).Body;
        Assert.Equal(0, own.GetProperty("complexes").GetArrayLength());
    }
}
