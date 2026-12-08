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
