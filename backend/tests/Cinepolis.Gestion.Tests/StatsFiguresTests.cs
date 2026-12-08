using Cinepolis.Gestion.Application.Stats;

namespace Cinepolis.Gestion.Tests;

public class StatsFiguresTests
{
    [Fact]
    public void Lo_que_no_es_boleto_dulceria_ni_cargo_queda_en_otros_y_las_partes_suman_el_total()
    {
        // 15 pesos de lentes 3D van dentro del importe y no tienen columna propia en la venta.
        var days = new[]
        {
            new DailySalesRecord(new DateOnly(2026, 12, 1), 1, 2, 0, 211.00m, 184.00m, 0m, 12.00m),
            new DailySalesRecord(new DateOnly(2026, 12, 2), 1, 1, 1, 120.50m, 78.00m, 42.50m, 0m)
        };
        var total = StatsService.Figures(days);

        Assert.Equal(2, total.Sales);
        Assert.Equal(33150, total.Revenue.Amount);
        Assert.Equal(1500, total.Other.Amount);
        Assert.Equal(total.Revenue.Amount, total.TicketRevenue.Amount + total.Concessions.Amount + total.ServiceFees.Amount + total.Other.Amount);
    }
}
