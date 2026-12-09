using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>Cancelar funciones con boletos vendidos. Académico: el reembolso solo se registra en venta y pago.</summary>
[Collection(ApiCollection.Name)]
public sealed class CancellationsTests(ApiFixture api)
{
    /// <summary>Una venta en línea pagada con boletos en las funciones dadas (80 cada uno) y su pago aprobado.</summary>
    private async Task<int> SellAsync(decimal serviceFee, params int[] screeningIds)
    {
        var total = screeningIds.Length * 80m + serviceFee;
        var sale = await api.ScalarAsync<int>(
            "insert into venta (importe_total, cargo_servicio, forma_pago, tipo_venta, complejo_id) values (@total, @serviceFee, 'Tarjeta', 'Online', 1) returning venta_id",
            new { total, serviceFee });
        foreach (var screening in screeningIds)
        {
            await api.ExecuteAsync(
                "with seat as (select asiento_id from asiento where funcion_id = @screening and estado = 'disponible' order by asiento_id limit 1), " +
                "sold as (update asiento set estado = 'vendido' where asiento_id in (select asiento_id from seat)) " +
                "insert into detalle_venta_boleto (tipo_boleto_id, precio_unitario, venta_id, asiento_id) select 1, 80, @sale, asiento_id from seat",
                new { screening, sale });
        }
        await api.ExecuteAsync("insert into pago (venta_id, proveedor, monto, estado) values (@sale, 'prueba', @total, 'aprobado')", new { sale, total });
        return sale;
    }

    [Fact]
    public async Task El_gerente_cancela_una_funcion_y_se_registra_el_reembolso()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var created = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", TestData.Date(37), "10:00", "18:00"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items;
        var (cancelled, kept) = (int.Parse(created[0].GetProperty("id").GetString()!), int.Parse(created[1].GetProperty("id").GetString()!));

        var full = await SellAsync(20m, cancelled, cancelled);   // 2 boletos de la función cancelada: 180
        var partial = await SellAsync(30m, cancelled, kept);     // 1 y 1: se devuelven 80 + 15
        var body = new { ids = new[] { cancelled.ToString() }, reason = "Corte de luz" };

        var preview = (await manager.PostAsync("screenings/cancellations/preview", body)).Expect(HttpStatusCode.OK).Body;
        Assert.Equal(1, preview.GetProperty("screenings").GetInt32());
        Assert.Equal(3, preview.GetProperty("tickets").GetInt32());
        Assert.Equal(2, preview.GetProperty("sales").GetInt32());
        Assert.Equal(1, preview.GetProperty("fullSales").GetInt32());
        Assert.Equal(27500, preview.GetProperty("refund").GetProperty("amount").GetInt64());

        var key = Guid.NewGuid().ToString();
        var result = (await manager.PostAsync("screenings/cancellations", body, key)).Expect(HttpStatusCode.OK).Body;
        Assert.Equal(27500, result.GetProperty("refund").GetProperty("amount").GetInt64());
        // La misma clave no cancela dos veces.
        var again = (await manager.PostAsync("screenings/cancellations", body, key)).Expect(HttpStatusCode.OK).Body;
        Assert.Equal(27500, again.GetProperty("refund").GetProperty("amount").GetInt64());

        Assert.False(await api.ScalarAsync<bool>("select activa from funcion where funcion_id = @cancelled", new { cancelled }));
        Assert.Equal(0L, await api.ScalarAsync<long>(
            "select count(*) from detalle_venta_boleto d join asiento a on a.asiento_id = d.asiento_id where a.funcion_id = @cancelled and d.estado = 'activo'", new { cancelled }));
        Assert.Equal(1L, await api.ScalarAsync<long>(
            "select count(*) from detalle_venta_boleto d join asiento a on a.asiento_id = d.asiento_id where a.funcion_id = @kept and d.estado = 'activo'", new { kept }));

        Assert.Equal("reembolsada", await api.ScalarAsync<string>("select estado from venta where venta_id = @full", new { full }));
        Assert.Equal(180m, await api.ScalarAsync<decimal>("select monto_reembolsado from venta where venta_id = @full", new { full }));
        Assert.Equal("Corte de luz", await api.ScalarAsync<string>("select motivo_cancelacion from venta where venta_id = @full", new { full }));
        Assert.True(await api.ScalarAsync<bool>("select cancelado_por_admin_id is not null and fecha_cancelacion is not null from venta where venta_id = @full", new { full }));
        Assert.Equal("reembolsado", await api.ScalarAsync<string>("select estado from pago where venta_id = @full", new { full }));

        Assert.Equal("pagada", await api.ScalarAsync<string>("select estado from venta where venta_id = @partial", new { partial }));
        Assert.Equal(95m, await api.ScalarAsync<decimal>("select monto_reembolsado from venta where venta_id = @partial", new { partial }));
        Assert.Equal("aprobado", await api.ScalarAsync<string>("select estado from pago where venta_id = @partial", new { partial }));

        Assert.Equal(1L, await api.ScalarAsync<long>(
            "select count(*) from auditoria_cambio where accion = 'CANCELACION' and tabla_afectada = 'funcion' and registro_id = @id", new { id = cancelled.ToString() }));
        Assert.True(await api.ScalarAsync<long>("select count(*) from auditoria_cambio where accion = 'REEMBOLSO'") >= 1);

        // En la programación aparece como cancelada.
        var listed = (await manager.GetAsync($"screenings?from={TestData.Date(37)}&to={TestData.Date(37)}&complexId=1")).Expect(HttpStatusCode.OK).Items;
        Assert.True(listed.Single(s => s.GetProperty("id").GetString() == cancelled.ToString()).GetProperty("isCancelled").GetBoolean());
        Assert.False(listed.Single(s => s.GetProperty("id").GetString() == kept.ToString()).GetProperty("isCancelled").GetBoolean());
    }

    /// <summary>Como la cobra la página web con una promoción: boletos a precio de lista y el descuento aparte.</summary>
    private async Task<int> SellWithDiscountAsync(decimal serviceFee, decimal discount, int promotionId, int? folioId, params int[] screeningIds)
    {
        var sale = await SellAsync(serviceFee, screeningIds);
        await api.ExecuteAsync("update venta set importe_total = importe_total - @discount, descuento_total = @discount where venta_id = @sale", new { sale, discount });
        await api.ExecuteAsync("update pago set monto = monto - @discount where venta_id = @sale", new { sale, discount });
        await api.ExecuteAsync(
            "insert into detalle_venta_promocion (cantidad, promocion_id, venta_id, monto_descuento, folio_id) values (1, @promotionId, @sale, @discount, @folioId)",
            new { promotionId, sale, discount, folioId });
        return sale;
    }

    [Fact]
    public async Task Con_descuento_se_devuelve_lo_pagado_y_al_cancelar_toda_la_venta_vuelve_el_folio()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var created = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", TestData.Date(39), "10:00", "18:00"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items;
        var (cancelled, kept) = (int.Parse(created[0].GetProperty("id").GetString()!), int.Parse(created[1].GetProperty("id").GetString()!));
        var promotion = (await admin.PostAsync("promotions", new
        {
            name = TestData.Unique("20 % con folio"), kind = "descuento", description = "20 % menos.", restrictions = "Con folio.", validFrom = TestData.Date(0),
            validTo = TestData.Date(60), appliesToAll = true, complexIds = Array.Empty<string>(), rules = new { benefit = "percent", percent = 20, requiresCode = true }
        })).Expect(HttpStatusCode.Created);
        var promotionId = int.Parse(promotion.Text("id"));
        var folio = (await admin.PostAsync("folios", new { kind = "promotional", use = "tickets", promotionId = promotion.Text("id"), maxUses = 1 })).Expect(HttpStatusCode.Created);
        var folioId = int.Parse(folio.Text("id"));
        // La página web lo usó al cobrar.
        await api.ExecuteAsync("update folio set usos = 1, estado = 'usado' where folio_id = @folioId", new { folioId });

        // Parcial: dos boletos de $80 con 20 % ($32), $10 de cargo; se cancela uno. Se devuelven $64 del boleto + $5 de cargo.
        var partial = await SellWithDiscountAsync(10m, 32m, promotionId, null, cancelled, kept);
        // Completa: los dos boletos en la función cancelada, con el folio. Se devuelve todo lo cobrado: $138.
        var full = await SellWithDiscountAsync(10m, 32m, promotionId, folioId, cancelled, cancelled);

        var result = (await admin.PostAsync("screenings/cancellations", new { ids = new[] { cancelled.ToString() }, reason = "Falla del proyector" }, Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.OK).Body;
        Assert.Equal(6900 + 13800, result.GetProperty("refund").GetProperty("amount").GetInt64());
        Assert.Equal(69m, await api.ScalarAsync<decimal>("select monto_reembolsado from venta where venta_id = @partial", new { partial }));
        Assert.Equal(138m, await api.ScalarAsync<decimal>("select monto_reembolsado from venta where venta_id = @full", new { full }));

        // El folio de la venta cancelada vuelve a poder usarse.
        Assert.Equal(0, await api.ScalarAsync<int>("select usos from folio where folio_id = @folioId", new { folioId }));
        Assert.Equal("activo", await api.ScalarAsync<string>("select estado from folio where folio_id = @folioId", new { folioId }));
    }

    [Fact]
    public async Task Al_cancelar_tambien_se_devuelven_los_lentes_3d()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var created = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", TestData.Date(40), "10:00", "18:00"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items;
        var (cancelled, kept) = (int.Parse(created[0].GetProperty("id").GetString()!), int.Parse(created[1].GetProperty("id").GetString()!));

        // Dos boletos de $80 con $20 de lentes cada uno y $10 de cargo: se cobraron $210. Se cancela uno.
        var sale = await SellAsync(10m, cancelled, kept);
        await api.ExecuteAsync("update detalle_venta_boleto set cargo_extra = 20, concepto_extra = 'Lentes 3D' where venta_id = @sale", new { sale });
        await api.ExecuteAsync("update venta set importe_total = importe_total + 40, cargo_extra_total = 40 where venta_id = @sale", new { sale });
        await api.ExecuteAsync("update pago set monto = monto + 40 where venta_id = @sale", new { sale });

        var result = (await admin.PostAsync("screenings/cancellations", new { ids = new[] { cancelled.ToString() }, reason = "Falla del proyector" }, Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.OK).Body;
        Assert.Equal(10500, result.GetProperty("refund").GetProperty("amount").GetInt64()); // $80 + $20 de lentes + $5 de cargo.
        Assert.Equal(105m, await api.ScalarAsync<decimal>("select monto_reembolsado from venta where venta_id = @sale", new { sale }));
    }

    [Fact]
    public async Task Sin_motivo_o_fuera_de_su_complejo_no_se_cancela()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var movieId = (await TestData.CreateMovieAsync(admin)).Text("id");
        var id = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "1", TestData.Date(38), "10:00"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items[0].GetProperty("id").GetString()!;

        (await manager.PostAsync("screenings/cancellations", new { ids = new[] { id }, reason = " " }, Guid.NewGuid().ToString()))
            .ExpectProblem((HttpStatusCode)422, "VALIDATION_FAILED");
        Assert.True(await api.ScalarAsync<bool>("select activa from funcion where funcion_id = @id", new { id = int.Parse(id) }));

        // Una función de otro complejo.
        var other = (await admin.PostAsync("screening-batches", TestData.Schedule(movieId, "2", TestData.Date(38), "12:00"), Guid.NewGuid().ToString()))
            .Expect(HttpStatusCode.Created).Items[0].GetProperty("id").GetString()!;
        (await manager.PostAsync("screenings/cancellations/preview", new { ids = new[] { other }, reason = "x" }))
            .ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
    }
}
