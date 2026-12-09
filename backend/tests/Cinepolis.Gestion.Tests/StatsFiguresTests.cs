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
