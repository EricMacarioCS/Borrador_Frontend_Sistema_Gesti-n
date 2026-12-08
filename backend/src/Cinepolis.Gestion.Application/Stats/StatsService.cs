using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Stats;

// ---- Contrato ----

/// <summary>Cifras de venta de un día o de un periodo. <c>Revenue</c> es lo cobrado menos lo reembolsado.</summary>
public sealed record SalesFiguresDto(int Sales, int Tickets, int ConcessionUnits, MoneyDto Revenue, MoneyDto TicketRevenue,
    MoneyDto Concessions, MoneyDto ServiceFees, MoneyDto Other);

public sealed record DailySalesDto(string Date, SalesFiguresDto Figures);

public sealed record TicketTypeStatDto(string TicketTypeId, string Name, int Tickets, MoneyDto Revenue);

public sealed record ProductStatDto(string ProductId, string Name, string Category, bool IsCombo, int Units, MoneyDto Revenue);

/// <summary>Asientos de las funciones y cuántos se vendieron (ocupación = Sold / Seats).</summary>
public sealed record OccupancyDto(int Screenings, int Seats, int Sold, MoneyDto Revenue);

public sealed record MovieStatDto(string MovieId, string Title, OccupancyDto Figures);

/// <summary>Funciones de un día de la semana (1 = lunes … 7 = domingo) a una hora de inicio.</summary>
public sealed record SlotStatDto(int Weekday, int Hour, OccupancyDto Figures);

public sealed record FormatStatDto(string FormatId, string Name, OccupancyDto Figures);

public sealed record StatsPeriodDto(string From, string To, string PreviousFrom, string PreviousTo, string? ScreeningsThrough);

public sealed record StatsDto(
    StatsPeriodDto Period,
    SalesFiguresDto Sales,
    SalesFiguresDto Previous,
    IReadOnlyList<DailySalesDto> Daily,
    IReadOnlyList<TicketTypeStatDto> TicketTypes,
    IReadOnlyList<ProductStatDto> Products,
    OccupancyDto Screenings,
    IReadOnlyList<MovieStatDto> Movies,
    IReadOnlyList<SlotStatDto> Slots,
    IReadOnlyList<FormatStatDto> Formats);

// ---- Puerto ----

public sealed record DailySalesRecord(DateOnly Date, int Sales, int Tickets, int ConcessionUnits, decimal Revenue, decimal TicketRevenue,
    decimal Concessions, decimal ServiceFees);

public sealed record TicketTypeStatRecord(int TicketTypeId, string Name, int Tickets, decimal Revenue);

public sealed record ProductStatRecord(int ProductId, string Name, string Category, string Structure, int Units, decimal Revenue);

public sealed record OccupancyRecord(int Screenings, int Seats, int Sold, decimal Revenue);

public sealed record GroupedOccupancyRecord(string Key, string Name, OccupancyRecord Figures);

public sealed record SlotRecord(int Weekday, int Hour, OccupancyRecord Figures);

/// <param name="ComplexIds"><c>null</c>: toda la cadena.</param>
public sealed record StatsQuery(DateOnly From, DateOnly To, IReadOnlyList<int>? ComplexIds);

public interface IStatsRepository
{
    /// <summary>Ventas pagadas por día de venta, con los días sin ventas en cero.</summary>
    Task<IReadOnlyList<DailySalesRecord>> DailySalesAsync(StatsQuery query, CancellationToken ct);
    Task<IReadOnlyList<TicketTypeStatRecord>> TicketTypesAsync(StatsQuery query, CancellationToken ct);
    Task<IReadOnlyList<ProductStatRecord>> ProductsAsync(StatsQuery query, CancellationToken ct);
    /// <summary>Ocupación de las funciones activas con fecha en el rango, agrupada por película.</summary>
    Task<IReadOnlyList<GroupedOccupancyRecord>> MoviesAsync(StatsQuery query, CancellationToken ct);
    Task<IReadOnlyList<GroupedOccupancyRecord>> FormatsAsync(StatsQuery query, CancellationToken ct);
    Task<IReadOnlyList<SlotRecord>> SlotsAsync(StatsQuery query, CancellationToken ct);
}

// ---- Caso de uso ----

/// <summary>
/// Estadísticas: ventas por fecha de venta (lo que entró a caja) y ocupación por fecha de función.
/// Solo cuentan las ventas pagadas; los reembolsos parciales se restan. La ocupación mide solo las funciones
/// que ya empezaron o son de hoy: las futuras siguen vendiendo y bajarían el promedio.
/// Una cuenta de complejo solo ve sus complejos.
/// </summary>
public sealed class StatsService(IStatsRepository stats, ICurrentUser user, IBusinessClock clock)
{
    public const int MaxRangeDays = 366;

    public async Task<StatsDto> GetAsync(string? from, string? to, string? complexId, CancellationToken ct)
    {
        if (from is null || to is null) throw Fail.Malformed("Faltan las fechas from y to.");
        var start = ClockTime.ParseDate(from, "from", "Desde");
        var end = ClockTime.ParseDate(to, "to", "Hasta");
        if (end < start) throw Fail.Validation("La fecha final es anterior a la inicial.", "to");
        var days = end.DayNumber - start.DayNumber + 1;
        if (days > MaxRangeDays) throw Fail.Validation($"El rango puede ser de hasta {MaxRangeDays} días.", "to");

        IReadOnlyList<int>? complexes = user.ComplexIds;
        if (!string.IsNullOrEmpty(complexId))
        {
            var requested = Input.BodyId(complexId, "El complejo", "complexId");
            user.RequireScope(requested);
            complexes = [requested];
        }

        var previousEnd = start.AddDays(-1);
        var previousStart = start.AddDays(-days);
        var current = new StatsQuery(start, end, complexes);

        // Una sola conexión por petición: las consultas van una tras otra.
        var daily = await stats.DailySalesAsync(current, ct);
        var previous = await stats.DailySalesAsync(new StatsQuery(previousStart, previousEnd, complexes), ct);
        var ticketTypes = await stats.TicketTypesAsync(current, ct);
        var products = await stats.ProductsAsync(current, ct);

        var through = end < clock.Today ? end : clock.Today;
        IReadOnlyList<GroupedOccupancyRecord> movies = [], formats = [];
        IReadOnlyList<SlotRecord> slots = [];
        if (through >= start)
        {
            var held = new StatsQuery(start, through, complexes);
            movies = await stats.MoviesAsync(held, ct);
            formats = await stats.FormatsAsync(held, ct);
            slots = await stats.SlotsAsync(held, ct);
        }

        return new StatsDto(
            new StatsPeriodDto(ClockTime.FormatDate(start), ClockTime.FormatDate(end), ClockTime.FormatDate(previousStart),
                ClockTime.FormatDate(previousEnd), through >= start ? ClockTime.FormatDate(through) : null),
            Figures(daily),
            Figures(previous),
            daily.Select(d => new DailySalesDto(ClockTime.FormatDate(d.Date), Figures([d]))).ToList(),
            ticketTypes.Select(t => new TicketTypeStatDto(t.TicketTypeId.ToString(), t.Name, t.Tickets, MoneyDto.FromPesos(t.Revenue))).ToList(),
            products.Select(p => new ProductStatDto(p.ProductId.ToString(), p.Name, p.Category, p.Structure == "combo", p.Units, MoneyDto.FromPesos(p.Revenue))).ToList(),
            Occupancy(movies.Select(m => m.Figures)),
            movies.Select(m => new MovieStatDto(m.Key, m.Name, Occupancy([m.Figures]))).ToList(),
            slots.Select(s => new SlotStatDto(s.Weekday, s.Hour, Occupancy([s.Figures]))).ToList(),
            formats.Select(f => new FormatStatDto(f.Key, f.Name, Occupancy([f.Figures]))).ToList());
    }

    /// <summary>
    /// Suma días. Lo que no es boleto, dulcería ni cargo por servicio queda en <c>Other</c> (por ejemplo, lentes 3D
    /// cobrados dentro del importe). Se calcula en centavos para que las partes sumen exactamente el total.
    /// </summary>
    public static SalesFiguresDto Figures(IEnumerable<DailySalesRecord> days)
    {
        var list = days.ToList();
        long Cents(Func<DailySalesRecord, decimal> pick) => list.Sum(d => Domain.Common.Money.ToCents(pick(d)));
        var revenue = Cents(d => d.Revenue);
        var tickets = Cents(d => d.TicketRevenue);
        var concessions = Cents(d => d.Concessions);
        var fees = Cents(d => d.ServiceFees);
        return new SalesFiguresDto(list.Sum(d => d.Sales), list.Sum(d => d.Tickets), list.Sum(d => d.ConcessionUnits),
            MoneyDto.FromCents(revenue), MoneyDto.FromCents(tickets), MoneyDto.FromCents(concessions), MoneyDto.FromCents(fees),
            MoneyDto.FromCents(revenue - tickets - concessions - fees));
    }

    private static OccupancyDto Occupancy(IEnumerable<OccupancyRecord> rows)
    {
        var list = rows.ToList();
        return new OccupancyDto(list.Sum(r => r.Screenings), list.Sum(r => r.Seats), list.Sum(r => r.Sold),
            MoneyDto.FromCents(list.Sum(r => Domain.Common.Money.ToCents(r.Revenue))));
    }
}
