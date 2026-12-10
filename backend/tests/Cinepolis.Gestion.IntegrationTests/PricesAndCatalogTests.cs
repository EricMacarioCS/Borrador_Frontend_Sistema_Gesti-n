using System.Net;
using System.Text.Json;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

[Collection(ApiCollection.Name)]
public sealed class PricesAndCatalogTests(ApiFixture api)
{
    [Fact]
    public async Task La_hoja_de_tarifas_se_guarda_completa_y_detecta_ediciones_simultaneas()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var sheet = (await admin.GetAsync("complexes/2/ticket-prices")).Expect(HttpStatusCode.OK);
        var price = sheet.Body.GetProperty("prices").EnumerateArray().Single(p => p.GetProperty("ticketTypeId").GetString() == "1");

        var body = (long version, long cents) => new
        {
            version,
            prices = new[]
            {
                new
                {
                    roomType = price.GetProperty("roomType").GetString(),
                    projection = price.GetProperty("projection").GetString(),
                    ticketTypeId = "1",
                    price = TestData.Money(cents),
                    onlineFee = TestData.Money(0)
                }
            }
        };

        var saved = (await admin.PutAsync("complexes/2/ticket-prices", body(sheet.Version, 8_850))).Expect(HttpStatusCode.OK);
        Assert.Equal(88.50m, await api.ScalarAsync<decimal>("select precio from precio_boleto where complejo_id = 2 and tipo_boleto_id = 1"));
        Assert.NotEqual(sheet.Version, saved.Version);

        (await admin.PutAsync("complexes/2/ticket-prices", body(sheet.Version, 9_000))).ExpectProblem(HttpStatusCode.Conflict, "VERSION_CONFLICT");
    }

    [Fact]
    public async Task El_cargo_por_lentes_3D_se_guarda_con_la_tarifa_y_queda_en_el_historial()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var sheet = (await admin.GetAsync("complexes/1/ticket-prices")).Expect(HttpStatusCode.OK);
        Assert.Equal(0, sheet.Body.GetProperty("glassesFee").GetProperty("amount").GetInt64());
        var prices = sheet.Body.GetProperty("prices").EnumerateArray().Select(p => new
        {
            roomType = p.GetProperty("roomType").GetString(),
            projection = p.GetProperty("projection").GetString(),
            ticketTypeId = p.GetProperty("ticketTypeId").GetString(),
            price = TestData.Money(p.GetProperty("price").GetProperty("amount").GetInt64()),
            onlineFee = TestData.Money(p.GetProperty("onlineFee").GetProperty("amount").GetInt64())
        }).ToArray();

        (await admin.PutAsync("complexes/1/ticket-prices", new { version = sheet.Version, prices, glassesFee = TestData.Money(50_000) }))
            .ExpectProblem((HttpStatusCode)422, "VALIDATION_FAILED");

        var saved = (await admin.PutAsync("complexes/1/ticket-prices", new { version = sheet.Version, prices, glassesFee = TestData.Money(2_500) }))
            .Expect(HttpStatusCode.OK);
        Assert.Equal(2_500, saved.Body.GetProperty("glassesFee").GetProperty("amount").GetInt64());
        Assert.Equal(25m, await api.ScalarAsync<decimal>("select cargo_lentes_3d from complejo where complejo_id = 1"));
        Assert.NotEqual(sheet.Version, saved.Version);

        // Sin el campo, se conserva lo que ya tenía.
        (await admin.PutAsync("complexes/1/ticket-prices", new { version = saved.Version, prices })).Expect(HttpStatusCode.OK);
        Assert.Equal(25m, await api.ScalarAsync<decimal>("select cargo_lentes_3d from complejo where complejo_id = 1"));

        var history = (await admin.GetAsync("complexes/1/ticket-price-history")).Expect(HttpStatusCode.OK).Items;
        Assert.Contains(history, h => h.GetProperty("changes").EnumerateArray().Any(c => c.GetProperty("ticketType").GetString() == "Lentes 3D"));
    }

    [Fact]
    public async Task Aplicar_el_cargo_por_lentes_3D_a_todos_respeta_los_complejos_de_cada_cuenta()
    {
        var before1 = await api.ScalarAsync<decimal>("select cargo_lentes_3d from complejo where complejo_id = 1");
        var before2 = await api.ScalarAsync<decimal>("select cargo_lentes_3d from complejo where complejo_id = 2");
        try
        {
            await api.ExecuteAsync("update complejo set cargo_lentes_3d = 0");

            // El gerente solo administra el complejo 1: el 2 no cambia.
            using (var manager = await api.SignedInAsync(ApiFixture.Manager))
            {
                (await manager.PutAsync("glasses-fee", new { glassesFee = TestData.Money(50_000) })).ExpectProblem((HttpStatusCode)422, "VALIDATION_FAILED");
                var mine = (await manager.PutAsync("glasses-fee", new { glassesFee = TestData.Money(400) })).Expect(HttpStatusCode.OK);
                Assert.Equal(1, mine.Body.GetProperty("updated").GetInt32());
                Assert.Equal(4m, await api.ScalarAsync<decimal>("select cargo_lentes_3d from complejo where complejo_id = 1"));
                Assert.Equal(0m, await api.ScalarAsync<decimal>("select cargo_lentes_3d from complejo where complejo_id = 2"));
            }

            // El administrador alcanza toda la cadena; el complejo que ya tenía $4 no se vuelve a registrar.
            using var admin = await api.SignedInAsync(ApiFixture.Admin);
            var all = (await admin.PutAsync("glasses-fee", new { glassesFee = TestData.Money(400) })).Expect(HttpStatusCode.OK);
            Assert.Equal(1, all.Body.GetProperty("updated").GetInt32());
            Assert.Equal(1, all.Body.GetProperty("unchanged").GetInt32());
            Assert.Equal(0, await api.ScalarAsync<long>("select count(*) from complejo where cargo_lentes_3d <> 4"));

            var history = (await admin.GetAsync("complexes/2/ticket-price-history")).Expect(HttpStatusCode.OK).Items;
            Assert.Contains(history, h => h.GetProperty("changes").EnumerateArray()
                .Any(c => c.GetProperty("ticketType").GetString() == "Lentes 3D" && c.GetProperty("after").GetProperty("amount").GetInt64() == 400));
        }
        finally
        {
            await api.ExecuteAsync("update complejo set cargo_lentes_3d = @fee where complejo_id = 1", new { fee = before1 });
            await api.ExecuteAsync("update complejo set cargo_lentes_3d = @fee where complejo_id = 2", new { fee = before2 });
        }
    }

    [Fact]
    public async Task Cambiar_el_precio_en_el_catalogo_queda_en_el_historial()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var entry = Popcorn((await manager.GetAsync("complexes/1/catalog")).Expect(HttpStatusCode.OK));
        var before = entry.GetProperty("price").GetProperty("amount").GetInt64();
        var after = before + 100;

        (await manager.PutAsync("complexes/1/catalog/1", new
        {
            version = entry.GetProperty("version").GetInt64(),
            price = TestData.Money(after),
            available = true,
            optionSettings = Array.Empty<object>()
        })).Expect(HttpStatusCode.OK);

        // Lo registra el disparador trg_registrar_historial_precio.
        var history = (await manager.GetAsync("complexes/1/price-history")).Expect(HttpStatusCode.OK).Items;
        Assert.Contains(history, h =>
            h.GetProperty("previous").GetProperty("amount").GetInt64() == before &&
            h.GetProperty("current").GetProperty("amount").GetInt64() == after);
    }

    [Fact]
    public async Task La_disponibilidad_se_cambia_a_mano_sin_tocar_el_precio()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var entry = Popcorn((await manager.GetAsync("complexes/1/catalog")).Expect(HttpStatusCode.OK));
        var price = entry.GetProperty("price").GetProperty("amount").GetInt64();

        var off = (await manager.PutAsync("complexes/1/catalog/1/availability", new { version = entry.GetProperty("version").GetInt64(), available = false }))
            .Expect(HttpStatusCode.OK);
        Assert.False(off.Body.GetProperty("available").GetBoolean());
        Assert.Equal(price, off.Body.GetProperty("price").GetProperty("amount").GetInt64());

        (await manager.PutAsync("complexes/1/catalog/1/availability", new { version = off.Version, available = true })).Expect(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Las_opciones_de_un_producto_se_apagan_libremente_y_la_disponibilidad_se_marca_a_mano()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var product = (await admin.PostAsync("products", new
        {
            name = TestData.Unique("Combo sin palomitas"), description = "Prueba", categoryId = "1", structure = "compound",
            rules = new object[]
            {
                new { title = "Sabor", kind = "flavor", min = 1, max = 1, options = new[] {
                    new { name = "Caramelo", extra = TestData.Money(0), isDefault = true }, new { name = "Mantequilla", extra = TestData.Money(0), isDefault = false } } },
                new { title = "Adicionales", kind = "extra", min = 0, max = 1, options = new[] {
                    new { name = "Queso", extra = TestData.Money(1_500), isDefault = false } } }
            }
        })).Expect(HttpStatusCode.Created);
        var productId = product.Text("id");
        var rules = product.Body.GetProperty("rules").EnumerateArray().ToList();
        var flavors = rules[0].GetProperty("options").EnumerateArray().Select(o => o.GetProperty("id").GetString()!).ToList();
        var extra = rules[1].GetProperty("options")[0].GetProperty("id").GetString()!;
        object Settings(bool flavorsOn, bool extraOn) => flavors.Select(id => new { optionId = id, active = flavorsOn, extra = TestData.Money(0) })
            .Append(new { optionId = extra, active = extraOn, extra = TestData.Money(1_500) }).ToArray();
        try
        {
            // Se acabaron los sabores: se guarda tal cual, sin cambiar la disponibilidad por su cuenta.
            var saved = (await admin.PutAsync($"complexes/2/catalog/{productId}", new { price = TestData.Money(9_000), available = true, optionSettings = Settings(false, false) }))
                .Expect(HttpStatusCode.OK);
            Assert.True(saved.Body.GetProperty("available").GetBoolean());
            Assert.All(saved.Body.GetProperty("optionSettings").EnumerateArray(), s => Assert.False(s.GetProperty("active").GetBoolean()));
            // El gerente lo marca no disponible a mano, y lo vuelve a activar cuando quiera.
            var off = (await admin.PutAsync($"complexes/2/catalog/{productId}/availability", new { version = saved.Version, available = false })).Expect(HttpStatusCode.OK);
            Assert.False(off.Body.GetProperty("available").GetBoolean());
            var on = (await admin.PutAsync($"complexes/2/catalog/{productId}/availability", new { version = off.Version, available = true })).Expect(HttpStatusCode.OK);

            // Lo que nunca estuvo en el menú del complejo no se agrega apagado: el sitio no lo muestra.
            var ids = flavors.Append(extra).Select(int.Parse).ToArray();
            Task<long> Rows(bool active) => api.ScalarAsync<long>(
                "select count(*) from disponibilidad_modificador where opcion_id = any(@ids) and activo = @active", new { ids, active });
            Assert.Equal(0L, await Rows(true) + await Rows(false));
            var lit = (await admin.PutAsync($"complexes/2/catalog/{productId}", new { version = on.Version, price = TestData.Money(9_000), available = true, optionSettings = Settings(true, true) }))
                .Expect(HttpStatusCode.OK);
            Assert.Equal(3L, await Rows(true));

            // Un sabor que se acaba conserva su renglón apagado (el sitio lo muestra «Agotado»); una pregunta apagada
            // completa se quita del menú, para que el combo no salga agotado.
            var oneFlavor = flavors.Select((id, i) => new { optionId = id, active = i == 0, extra = TestData.Money(0) })
                .Append(new { optionId = extra, active = false, extra = TestData.Money(1_500) }).ToArray();
            (await admin.PutAsync($"complexes/2/catalog/{productId}", new { version = lit.Version, price = TestData.Money(9_000), available = true, optionSettings = oneFlavor }))
                .Expect(HttpStatusCode.OK);
            Assert.Equal(1L, await Rows(true));
            Assert.Equal(1L, await Rows(false));
            Assert.Equal(1L, await api.ScalarAsync<long>("select count(*) from disponibilidad_modificador where opcion_id = @id and not activo", new { id = int.Parse(flavors[1]) }));

            // Una opción sin renglón se lee apagada, con el precio adicional de la cadena.
            var listed = (await admin.GetAsync("complexes/2/catalog")).Expect(HttpStatusCode.OK).Items
                .Single(e => e.GetProperty("product").GetProperty("id").GetString() == productId);
            var missing = listed.GetProperty("optionSettings").EnumerateArray().Single(s => s.GetProperty("optionId").GetString() == extra);
            Assert.False(missing.GetProperty("active").GetBoolean());
            Assert.Equal(1_500, missing.GetProperty("extra").GetProperty("amount").GetInt64());
        }
        finally
        {
            var entry = (await admin.GetAsync("complexes/2/catalog")).Items.FirstOrDefault(e => e.GetProperty("product").GetProperty("id").GetString() == productId);
            if (entry.ValueKind != System.Text.Json.JsonValueKind.Undefined)
                await admin.DeleteAsync($"complexes/2/catalog/{productId}?version={entry.GetProperty("version").GetInt64()}");
        }
    }

    [Fact]
    public async Task Lo_nuevo_de_un_combo_se_pone_a_la_venta_solo_donde_su_pregunta_o_componente_sigue_en_el_menu()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        object Option(string name, string? id = null) => new { id, name, extra = TestData.Money(0), isDefault = false };
        object Rule(string group, int order, string title, object[] options, string? id = null) =>
            new { id, title, kind = "choice", min = 1, max = 1, group, groupOrder = order, options };
        var product = (await admin.PostAsync("products", new
        {
            name = TestData.Unique("Combo ampliable"), description = "Prueba", categoryId = "1", structure = "combo",
            rules = new[] { Rule("Bebida", 1, "Tamaño", [Option("Chico")]), Rule("Palomitas", 2, "Sabor", [Option("Caramelo")]) }
        })).Expect(HttpStatusCode.Created);
        var productId = product.Text("id");
        var rules = product.Body.GetProperty("rules").EnumerateArray().ToList();
        string Id(JsonElement e) => e.GetProperty("id").GetString()!;
        var (drink, popcorn) = (rules[0], rules[1]);
        var (small, caramel) = (Id(drink.GetProperty("options")[0]), Id(popcorn.GetProperty("options")[0]));
        try
        {
            // El complejo 2 vende todo; el 1 quitó las palomitas de su menú.
            (await admin.PutAsync($"complexes/2/catalog/{productId}", new { price = TestData.Money(15_000), available = true,
                optionSettings = new[] { new { optionId = small, active = true, extra = TestData.Money(0) }, new { optionId = caramel, active = true, extra = TestData.Money(0) } } }))
                .Expect(HttpStatusCode.OK);
            (await admin.PutAsync($"complexes/1/catalog/{productId}", new { price = TestData.Money(15_000), available = true,
                optionSettings = new[] { new { optionId = small, active = true, extra = TestData.Money(0) }, new { optionId = caramel, active = false, extra = TestData.Money(0) } } }))
                .Expect(HttpStatusCode.OK);

            var edited = (await admin.PutAsync($"products/{productId}", new
            {
                version = product.Version, name = product.Text("name"), description = "Prueba", categoryId = "1", structure = "combo", sellNewInComplexes = true,
                rules = new[]
                {
                    Rule("Bebida", 1, "Tamaño", [Option("Chico", small), Option("Grande")], Id(drink)),
                    Rule("Palomitas", 2, "Sabor", [Option("Caramelo", caramel), Option("Queso")], Id(popcorn)),
                    Rule("Palomitas", 2, "Topping", [Option("Chile")]),
                    Rule("Postre", 3, "Postre", [Option("Brownie")])
                }
            })).Expect(HttpStatusCode.OK);
            var options = edited.Body.GetProperty("rules").EnumerateArray().SelectMany(r => r.GetProperty("options").EnumerateArray())
                .ToDictionary(o => o.GetProperty("name").GetString()!, o => int.Parse(Id(o)));
            Task<long> Active(int complex, string option) => api.ScalarAsync<long>("""
                select count(*) from disponibilidad_modificador dm join catalogo_complejo c on c.catalogo_id = dm.catalogo_id
                where c.complejo_id = @complex and dm.opcion_id = @option and dm.activo
                """, new { complex, option = options[option] });

            // Regla existente: donde está en el menú. Componente existente: donde sigue. Componente nuevo: en todos.
            Assert.Equal(1L, await Active(2, "Grande"));
            Assert.Equal(1L, await Active(1, "Grande"));
            Assert.Equal(1L, await Active(2, "Queso"));
            Assert.Equal(0L, await Active(1, "Queso"));
            Assert.Equal(1L, await Active(2, "Chile"));
            Assert.Equal(0L, await Active(1, "Chile"));
            Assert.Equal(1L, await Active(2, "Brownie"));
            Assert.Equal(1L, await Active(1, "Brownie"));

            // Sin la casilla, lo nuevo queda fuera de los menús.
            var again = (await admin.PutAsync($"products/{productId}", new
            {
                version = edited.Version, name = product.Text("name"), description = "Prueba", categoryId = "1", structure = "combo",
                rules = edited.Body.GetProperty("rules").EnumerateArray().Select((r, i) => Rule(r.GetProperty("group").GetString()!, r.GetProperty("groupOrder").GetInt32(),
                    r.GetProperty("title").GetString()!, r.GetProperty("options").EnumerateArray().Select(o => Option(o.GetProperty("name").GetString()!, Id(o)))
                        .Concat(i == 0 ? [Option("Mediano")] : []).ToArray(), Id(r))).ToArray()
            })).Expect(HttpStatusCode.OK);
            var medium = int.Parse(Id(again.Body.GetProperty("rules")[0].GetProperty("options").EnumerateArray().Single(o => o.GetProperty("name").GetString() == "Mediano")));
            Assert.Equal(0L, await api.ScalarAsync<long>("select count(*) from disponibilidad_modificador where opcion_id = @medium", new { medium }));
        }
        finally
        {
            foreach (var complex in new[] { 1, 2 })
            {
                var entry = (await admin.GetAsync($"complexes/{complex}/catalog")).Items.FirstOrDefault(e => e.GetProperty("product").GetProperty("id").GetString() == productId);
                if (entry.ValueKind != JsonValueKind.Undefined)
                    await admin.DeleteAsync($"complexes/{complex}/catalog/{productId}?version={entry.GetProperty("version").GetInt64()}");
            }
        }
    }

    [Fact]
    public async Task El_administrador_crea_un_producto_y_lo_agrega_al_catalogo_de_un_complejo()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var name = TestData.Unique("Nachos");

        var product = (await admin.PostAsync("products", new
        {
            name,
            description = "Nachos con queso",
            categoryId = "1",
            structure = "simple",
            rules = Array.Empty<object>()
        })).Expect(HttpStatusCode.Created);
        var productId = product.Text("id");

        (await admin.PutAsync($"complexes/2/catalog/{productId}", new { price = TestData.Money(7_500), available = true, optionSettings = Array.Empty<object>() }))
            .Expect(HttpStatusCode.OK);

        var catalog = (await admin.GetAsync("complexes/2/catalog")).Expect(HttpStatusCode.OK).Items;
        var added = Assert.Single(catalog, e => e.GetProperty("product").GetProperty("id").GetString() == productId);

        (await admin.DeleteAsync($"complexes/2/catalog/{productId}?version={added.GetProperty("version").GetInt64()}")).Expect(HttpStatusCode.NoContent);
        Assert.DoesNotContain((await admin.GetAsync("complexes/2/catalog")).Items, e => e.GetProperty("product").GetProperty("id").GetString() == productId);
    }

    private static JsonElement Popcorn(ApiResponse catalog) =>
        catalog.Items.Single(e => e.GetProperty("product").GetProperty("id").GetString() == "1");
}
