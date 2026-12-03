using Cinepolis.Gestion.Domain.Sales;

namespace Cinepolis.Gestion.Tests;

public sealed class RefundsTests
{
    [Fact]
    public void Venta_completa_devuelve_boletos_y_todo_el_cargo_por_servicio()
    {
        // 2 boletos de 80 + 20 de cargo = 180, los dos en la función cancelada.
        var refund = Refunds.For(new AffectedSale(1, "pagada", 180m, 20m, 0m, 2, 2, 2, 160m));
        Assert.Equal(180m, refund.Amount);
        Assert.True(refund.Full);
    }

    [Fact]
    public void Venta_con_boletos_de_otra_funcion_devuelve_solo_su_parte_y_el_cargo_proporcional()
    {
        // 3 boletos (2 de la función cancelada), 30 de cargo: 160 + 20.
        var refund = Refunds.For(new AffectedSale(2, "pagada", 270m, 30m, 0m, 3, 3, 2, 160m));
        Assert.Equal(180m, refund.Amount);
        Assert.False(refund.Full);
    }

    [Fact]
    public void Nunca_devuelve_mas_de_lo_que_queda_por_devolver()
    {
        var refund = Refunds.For(new AffectedSale(3, "pagada", 180m, 20m, 100m, 2, 2, 2, 160m));
        Assert.Equal(80m, refund.Amount);
    }

    [Fact]
    public void Una_venta_que_no_esta_pagada_no_tiene_reembolso_pero_se_cancela()
    {
        var refund = Refunds.For(new AffectedSale(4, "pendiente", 90m, 10m, 0m, 1, 1, 1, 80m));
        Assert.Equal(0m, refund.Amount);
        Assert.True(refund.Full);
    }

    [Fact]
    public void Redondea_el_cargo_a_centavos()
    {
        // 1 de 3 boletos con 10 de cargo: 3.333… → 3.33.
        var refund = Refunds.For(new AffectedSale(5, "pagada", 250m, 10m, 0m, 3, 3, 1, 80m));
        Assert.Equal(83.33m, refund.Amount);
    }
}
