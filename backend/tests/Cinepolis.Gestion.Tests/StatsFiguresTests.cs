using Cinepolis.Gestion.Application.Stats;

namespace Cinepolis.Gestion.Tests;

public class StatsFiguresTests
{
    [Fact]
    public void Los_lentes_3d_van_en_su_columna_y_las_partes_suman_el_total()
    {
        // Dos boletos de $92 en 3D con $15 de lentes cada uno y $12 de cargo: se cobraron $226.
        var days = new[]
        {
            new DailySalesRecord(new DateOnly(2026, 12, 1), 1, 2, 0, 226.00m, 184.00m, 0m, 12.00m, ExtraCharges: 30.00m),
            new DailySalesRecord(new DateOnly(2026, 12, 2), 1, 1, 1, 120.50m, 78.00m, 42.50m, 0m)
        };
        var total = StatsService.Figures(days);

        Assert.Equal(2, total.Sales);
        Assert.Equal(34650, total.Revenue.Amount);
        Assert.Equal(3000, total.ExtraCharges.Amount);
        Assert.Equal(0, total.Other.Amount);
        Assert.Equal(total.Revenue.Amount, Parts(total));
    }

    [Fact]
    public void Lo_que_no_cuadra_con_el_detalle_queda_en_otros()
    {
        // Venta vieja: el importe trae $15 que no están en ningún renglón del detalle.
        var total = StatsService.Figures([new DailySalesRecord(new DateOnly(2026, 8, 1), 1, 2, 0, 211.00m, 184.00m, 0m, 12.00m)]);
        Assert.Equal(1500, total.Other.Amount);
        Assert.Equal(total.Revenue.Amount, Parts(total));
    }

    [Fact]
    public void Con_descuento_lentes_y_cancelacion_parcial_otros_queda_en_cero()
    {
        // Tres boletos de $100 en 3D ($20 de lentes c/u), 2x1 en dos de ellos ($100) y $12 de cargo: se cobraron $272.
        // Se cancela la función de un boleto sin promoción: se devuelven $100 + $20 + $4 de cargo = $124.
        var day = new DailySalesRecord(new DateOnly(2026, 12, 1), 1, 2, 0, 272m - 124m, 300m, 0m, 12m,
            Discount: 100m, ExtraCharges: 60m, Refunds: 124m);
        var total = StatsService.Figures([day]);

        Assert.Equal(0, total.Other.Amount);
        Assert.Equal(12400, total.Refunds.Amount);
        Assert.Equal(total.Revenue.Amount, Parts(total));
    }

    internal static long Parts(SalesFiguresDto f) =>
        f.TicketRevenue.Amount + f.ExtraCharges.Amount + f.Concessions.Amount + f.ServiceFees.Amount + f.Other.Amount - f.Discount.Amount - f.Refunds.Amount;
}

/// <summary>El ranking de complejos: se une con su ocupación y solo aparece cuando se ve más de un complejo.</summary>
public class StatsComplexRankingTests
{
    private sealed class User(IReadOnlyList<int>? complexes) : Application.Abstractions.ICurrentUser
    {
        public int UserId => 1;
        public string Name => "Prueba";
        public IReadOnlyCollection<string> Permissions => [];
        public IReadOnlyList<int>? ComplexIds => complexes;
    }

    private sealed class Clock : Application.Abstractions.IBusinessClock
    {
        public DateTimeOffset Now => new(2026, 12, 8, 12, 0, 0, TimeSpan.FromHours(-6));
        public DateOnly Today => new(2026, 12, 8);
        public TimeOnly TimeOfDay => new(12, 0);
        public string ToInstant(DateTime localWallClock) => localWallClock.ToString("O");
        public DateTime ToLocalWallClock(DateTimeOffset instant) => instant.DateTime;
    }

    private sealed class Repo : IStatsRepository
    {
        public int ComplexCalls { get; private set; }
        public Task<IReadOnlyList<DailySalesRecord>> DailySalesAsync(StatsQuery q, CancellationToken ct) => Task.FromResult<IReadOnlyList<DailySalesRecord>>([]);
        public Task<IReadOnlyList<TicketTypeStatRecord>> TicketTypesAsync(StatsQuery q, CancellationToken ct) => Task.FromResult<IReadOnlyList<TicketTypeStatRecord>>([]);
        public Task<IReadOnlyList<ProductStatRecord>> ProductsAsync(StatsQuery q, CancellationToken ct) => Task.FromResult<IReadOnlyList<ProductStatRecord>>([]);
        public Task<IReadOnlyList<GroupedOccupancyRecord>> MoviesAsync(StatsQuery q, CancellationToken ct) => Task.FromResult<IReadOnlyList<GroupedOccupancyRecord>>([]);
        public Task<IReadOnlyList<GroupedOccupancyRecord>> FormatsAsync(StatsQuery q, CancellationToken ct) => Task.FromResult<IReadOnlyList<GroupedOccupancyRecord>>([]);
        public Task<IReadOnlyList<GroupedOccupancyRecord>> RoomTypesAsync(StatsQuery q, CancellationToken ct) => Task.FromResult<IReadOnlyList<GroupedOccupancyRecord>>([]);
        public Task<IReadOnlyList<GroupedOccupancyRecord>> LanguagesAsync(StatsQuery q, CancellationToken ct) => Task.FromResult<IReadOnlyList<GroupedOccupancyRecord>>([]);
        public Task<ClubRecord> ClubAsync(DateOnly from, DateOnly to, DateOnly today, CancellationToken ct) => throw new NotSupportedException();
        public Task<IReadOnlyList<SlotRecord>> SlotsAsync(StatsQuery q, CancellationToken ct) => Task.FromResult<IReadOnlyList<SlotRecord>>([]);
        public Task<SalesExtrasRecord> SalesExtrasAsync(StatsQuery q, CancellationToken ct) =>
            Task.FromResult(new SalesExtrasRecord([new ShareRecord("Online", 3, 300m)], [], 2, 250m, 1, 1, 100m, new Dictionary<int, int> { [0] = 4, [3] = 1 }, 1, 50m));
        public Task<IReadOnlyList<ComplexSalesRecord>> ComplexSalesAsync(StatsQuery q, CancellationToken ct)
        {
            ComplexCalls++;
            return Task.FromResult<IReadOnlyList<ComplexSalesRecord>>([new(1, "Norte", 1, 2, 100m), new(2, "Sur", 2, 3, 400m), new(3, "Centro", 0, 0, 0m)]);
        }
        public Task<IReadOnlyList<GroupedOccupancyRecord>> ComplexOccupancyAsync(StatsQuery q, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<GroupedOccupancyRecord>>([new("2", "", new OccupancyRecord(4, 100, 25, 400m, 1))]);
    }

    [Fact]
    public async Task Ordena_por_ingresos_y_une_la_ocupacion_de_cada_complejo()
    {
        var repo = new Repo();
        var stats = await new StatsService(repo, new User(null), new Clock()).GetAsync("2026-12-01", "2026-12-07", null, CancellationToken.None);

        Assert.Equal(["Sur", "Norte", "Centro"], stats.Complexes.Select(c => c.Name));
        Assert.Equal(25, stats.Complexes[0].Occupancy.Sold);
        Assert.Equal(1, stats.Complexes[0].Occupancy.Empty);
        Assert.Equal(0, stats.Complexes[1].Occupancy.Screenings);
        Assert.Equal(new AdvanceDto(4, 0, 0, 1), stats.Advance);
        Assert.Equal(25000, stats.Customers.BuyersRevenue.Amount);
        Assert.Equal(5000, stats.Refunds.Amount.Amount);
    }

    [Fact]
    public async Task Con_un_solo_complejo_no_hay_ranking()
    {
        var repo = new Repo();
        var stats = await new StatsService(repo, new User([1]), new Clock()).GetAsync("2026-12-01", "2026-12-07", null, CancellationToken.None);

        Assert.Empty(stats.Complexes);
        Assert.Equal(0, repo.ComplexCalls);
    }
}

/// <summary>Con promociones, boletos y dulcería van a precio de lista y el descuento aparte: las partes siguen cuadrando.</summary>
public class StatsDiscountFiguresTests
{
    [Fact]
    public void El_descuento_se_resta_aparte_y_otros_no_sale_negativo()
    {
        // Dos boletos de lista $100 con 2×1: se cobran $100 más $12 de cargo.
        var day = new DailySalesRecord(new DateOnly(2026, 12, 1), 1, 2, 0, 112m, 200m, 0m, 12m, 100m);
        var total = StatsService.Figures([day]);

        Assert.Equal(11200, total.Revenue.Amount);
        Assert.Equal(10000, total.Discount.Amount);
        Assert.Equal(0, total.Other.Amount);
        Assert.Equal(total.Revenue.Amount, StatsFiguresTests.Parts(total));
    }
}
