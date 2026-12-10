using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Stats;

// ---- Contrato ----

/// <summary>
/// Cifras de venta de un día o de un periodo. <c>Revenue</c> es lo cobrado menos lo reembolsado. Boletos y dulcería van a
/// precio de lista y el descuento aparte (contrato de promociones v1); los boletos cuentan todos los vendidos en ventas
/// pagadas y lo devuelto por cancelaciones parciales va en <c>Refunds</c>:
/// Revenue = TicketRevenue + ExtraCharges + Concessions + ServiceFees + Other − Discount − Refunds.
/// <c>ExtraCharges</c> son los cargos por boleto (lentes 3D, <c>detalle_venta_boleto.cargo_extra</c>). <c>Other</c> es lo que
/// no cuadra con el detalle de la venta (ventas viejas incompletas); normalmente es 0.
/// </summary>
public sealed record SalesFiguresDto(int Sales, int Tickets, int ConcessionUnits, MoneyDto Revenue, MoneyDto TicketRevenue,
    MoneyDto Concessions, MoneyDto ServiceFees, MoneyDto Other, MoneyDto Discount, MoneyDto ExtraCharges, MoneyDto Refunds);

public sealed record DailySalesDto(string Date, SalesFiguresDto Figures);

public sealed record TicketTypeStatDto(string TicketTypeId, string Name, int Tickets, MoneyDto Revenue);

public sealed record ProductStatDto(string ProductId, string Name, string Category, bool IsCombo, int Units, MoneyDto Revenue);

/// <summary>Asientos de las funciones y cuántos se vendieron (ocupación = Sold / Seats). <c>Empty</c>: funciones sin ningún boleto.</summary>
public sealed record OccupancyDto(int Screenings, int Seats, int Sold, MoneyDto Revenue, int Empty);

public sealed record MovieStatDto(string MovieId, string Title, OccupancyDto Figures);

/// <summary>Funciones de un día de la semana (1 = lunes … 7 = domingo) a una hora de inicio.</summary>
public sealed record SlotStatDto(int Weekday, int Hour, OccupancyDto Figures);

public sealed record FormatStatDto(string FormatId, string Name, OccupancyDto Figures);

/// <summary>Ventas de un canal (Online, Taquilla, Kiosco) o de una forma de pago.</summary>
public sealed record ShareStatDto(string Name, int Sales, MoneyDto Revenue);

/// <summary>
/// Compradores identificados (socio del Club o correo): cuántas personas distintas, lo que gastaron y cuántas compraron
/// más de una vez. Las ventas de taquilla sin correo no se pueden atribuir a nadie y quedan fuera de estas cifras.
/// </summary>
public sealed record CustomersDto(int Buyers, MoneyDto BuyersRevenue, int ReturningBuyers, int MemberSales, MoneyDto MemberRevenue);

/// <summary>Boletos según cuántos días antes de la función se compraron.</summary>
public sealed record AdvanceDto(int SameDay, int UpToTwoDays, int UpToSixDays, int WeekOrMore);

/// <summary>Ventas con reembolso registrado en el periodo (por fecha de cancelación) y cuánto se devolvió.</summary>
public sealed record RefundsDto(int Sales, MoneyDto Amount);

/// <summary>Una promoción aplicada al cobro: en cuántas ventas y cuánto se descontó (<c>detalle_venta_promocion</c>).</summary>
public sealed record PromotionStatDto(string PromotionId, string Name, int Sales, MoneyDto Discount);

/// <summary>
/// Descuentos del periodo (<c>venta.descuento_total</c>) y folios de gestión. Los folios no tienen fecha de alta:
/// sus cifras son del total, no del periodo.
/// </summary>
public sealed record DiscountsDto(MoneyDto Total, int SalesWithDiscount, IReadOnlyList<PromotionStatDto> Promotions,
    int FoliosIssued, int FoliosUsed, int FolioRedemptions);

/// <summary>Un complejo: ventas del periodo y ocupación de sus funciones.</summary>
public sealed record ComplexStatDto(string ComplexId, string Name, int Sales, int Tickets, MoneyDto Revenue, OccupancyDto Occupancy);

public sealed record StatsPeriodDto(string From, string To, string PreviousFrom, string PreviousTo, string? ScreeningsThrough);

/// <summary>Cuándo se compra: ventas por hora del día (0–23) y por día de la semana (índice 0 = lunes … 6 = domingo).</summary>
public sealed record PurchaseTimingDto(IReadOnlyList<int> Hours, IReadOnlyList<int> Weekdays);

/// <summary>Carritos de la página creados en el periodo: los que terminaron en compra, los abandonados y los que siguen abiertos.</summary>
public sealed record CartsDto(int Created, int Converted, int Abandoned, int Open);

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
    IReadOnlyList<FormatStatDto> Formats,
    IReadOnlyList<ShareStatDto> Channels,
    IReadOnlyList<ShareStatDto> Payments,
    CustomersDto Customers,
    AdvanceDto Advance,
    RefundsDto Refunds,
    IReadOnlyList<ComplexStatDto> Complexes,
    DiscountsDto Discounts,
    IReadOnlyList<FormatStatDto> RoomTypes,
    IReadOnlyList<FormatStatDto> Languages,
    PurchaseTimingDto Timing,
    CartsDto Carts,
    int SalesWithConcessions);

// ---- Club Cinépolis ----

/// <summary>Un nivel del Club con sus socios y cuántos están a una o dos visitas de subir al siguiente.</summary>
public sealed record ClubLevelStatDto(string LevelId, string Name, int MinVisits, int? MaxVisits, int Members, int NearNext);

/// <summary>Puntos: saldo en las cuentas, lo ganado y canjeado en el periodo, y lo que vence en los próximos 30 días.</summary>
public sealed record ClubPointsDto(decimal Balance, decimal Earned, decimal Redeemed, decimal Expiring, int ExpiringMembers);

/// <summary>Ventas pagadas del periodo de socios contra las de no socios.</summary>
public sealed record ClubSalesDto(int MemberSales, MoneyDto MemberRevenue, int MemberTickets, int OtherSales, MoneyDto OtherRevenue, int OtherTickets);

public sealed record CountStatDto(string Name, int Count);

/// <summary>
/// Estadísticas del Club Cinépolis (toda la cadena). Socios y niveles son la foto de hoy; altas, compras y movimientos de
/// puntos son del periodo.
/// </summary>
public sealed record ClubStatsDto(
    string From, string To, int Members, int NewMembers, int ActiveMembers, decimal AverageVisits,
    IReadOnlyList<ClubLevelStatDto> Levels, ClubPointsDto Points, ClubSalesDto Sales,
    IReadOnlyList<CountStatDto> Ages, IReadOnlyList<CountStatDto> Genders);

// ---- Puerto ----

public sealed record DailySalesRecord(DateOnly Date, int Sales, int Tickets, int ConcessionUnits, decimal Revenue, decimal TicketRevenue,
    decimal Concessions, decimal ServiceFees, decimal Discount = 0m, decimal ExtraCharges = 0m, decimal Refunds = 0m);

public sealed record TicketTypeStatRecord(int TicketTypeId, string Name, int Tickets, decimal Revenue);

public sealed record ProductStatRecord(int ProductId, string Name, string Category, string Structure, int Units, decimal Revenue);

public sealed record OccupancyRecord(int Screenings, int Seats, int Sold, decimal Revenue, int Empty = 0);

public sealed record ShareRecord(string Name, int Sales, decimal Revenue);

/// <param name="Advance">Boletos por anticipación: 0 = el mismo día, 1 = 1–2 días, 2 = 3–6 días, 3 = 7 o más.</param>
public sealed record SalesExtrasRecord(
    IReadOnlyList<ShareRecord> Channels, IReadOnlyList<ShareRecord> Payments,
    int Buyers, decimal BuyersRevenue, int ReturningBuyers, int MemberSales, decimal MemberRevenue,
    IReadOnlyDictionary<int, int> Advance, int RefundSales, decimal Refunded,
    decimal Discount = 0, int DiscountSales = 0, IReadOnlyList<PromotionStatRecord>? Promotions = null,
    int FoliosIssued = 0, int FoliosUsed = 0, int FolioRedemptions = 0,
    IReadOnlyList<int>? Hours = null, IReadOnlyList<int>? Weekdays = null, int SalesWithConcessions = 0,
    int CartsCreated = 0, int CartsConverted = 0, int CartsAbandoned = 0, int CartsOpen = 0);

public sealed record ClubLevelRecord(int LevelId, string Name, int MinVisits, int? MaxVisits, int Members, int NearNext);

public sealed record ClubRecord(
    int Members, int NewMembers, int ActiveMembers, decimal AverageVisits, IReadOnlyList<ClubLevelRecord> Levels,
    decimal PointsBalance, decimal PointsEarned, decimal PointsRedeemed, decimal PointsExpiring, int ExpiringMembers,
    int MemberSales, decimal MemberRevenue, int MemberTickets, int OtherSales, decimal OtherRevenue, int OtherTickets,
    IReadOnlyList<CountStatDto> Ages, IReadOnlyList<CountStatDto> Genders);

public sealed record PromotionStatRecord(int PromotionId, string Name, int Sales, decimal Discount);

public sealed record ComplexSalesRecord(int ComplexId, string Name, int Sales, int Tickets, decimal Revenue);

public sealed record GroupedOccupancyRecord(string Key, string Name, OccupancyRecord Figures);

public sealed record SlotRecord(int Weekday, int Hour, OccupancyRecord Figures);

/// <param name="ComplexIds"><c>null</c>: toda la cadena.</param>
/// <param name="StartedBy">Si se indica, del último día (<c>To</c>) solo cuentan las funciones que empezaron a esa hora o antes:
/// las de más tarde todavía pueden venderse y bajarían la ocupación.</param>
public sealed record StatsQuery(DateOnly From, DateOnly To, IReadOnlyList<int>? ComplexIds, TimeOnly? StartedBy = null);

public interface IStatsRepository
{
    /// <summary>Ventas pagadas por día de venta, con los días sin ventas en cero.</summary>
    Task<IReadOnlyList<DailySalesRecord>> DailySalesAsync(StatsQuery query, CancellationToken ct);
    Task<IReadOnlyList<TicketTypeStatRecord>> TicketTypesAsync(StatsQuery query, CancellationToken ct);
    Task<IReadOnlyList<ProductStatRecord>> ProductsAsync(StatsQuery query, CancellationToken ct);
    /// <summary>Ocupación de las funciones activas con fecha en el rango, agrupada por película.</summary>
    Task<IReadOnlyList<GroupedOccupancyRecord>> MoviesAsync(StatsQuery query, CancellationToken ct);
    Task<IReadOnlyList<GroupedOccupancyRecord>> FormatsAsync(StatsQuery query, CancellationToken ct);
    /// <summary>Ocupación por tipo de sala (<c>sala.tipo_sala</c>).</summary>
    Task<IReadOnlyList<GroupedOccupancyRecord>> RoomTypesAsync(StatsQuery query, CancellationToken ct);
    /// <summary>Ocupación por idioma (<c>funcion.idioma</c>).</summary>
    Task<IReadOnlyList<GroupedOccupancyRecord>> LanguagesAsync(StatsQuery query, CancellationToken ct);
    /// <summary>Club Cinépolis de toda la cadena; <paramref name="today"/> sirve para la edad y los puntos por vencer.</summary>
    Task<ClubRecord> ClubAsync(DateOnly from, DateOnly to, DateOnly today, CancellationToken ct);
    Task<IReadOnlyList<SlotRecord>> SlotsAsync(StatsQuery query, CancellationToken ct);
    /// <summary>Canales, formas de pago, compradores, anticipación y reembolsos, en una sola consulta.</summary>
    Task<SalesExtrasRecord> SalesExtrasAsync(StatsQuery query, CancellationToken ct);
    /// <summary>Ventas por complejo (todos los del alcance, aunque no hayan vendido).</summary>
    Task<IReadOnlyList<ComplexSalesRecord>> ComplexSalesAsync(StatsQuery query, CancellationToken ct);
    /// <summary>Ocupación por complejo; <c>Key</c> es el id del complejo.</summary>
    Task<IReadOnlyList<GroupedOccupancyRecord>> ComplexOccupancyAsync(StatsQuery query, CancellationToken ct);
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
        var extras = await stats.SalesExtrasAsync(current, ct);
        // El ranking de complejos solo tiene sentido si se ve más de uno.
        var compare = complexes is null || complexes.Count > 1;
        var complexSales = compare ? await stats.ComplexSalesAsync(current, ct) : [];

        var through = end < clock.Today ? end : clock.Today;
        IReadOnlyList<GroupedOccupancyRecord> movies = [], formats = [], roomTypes = [], languages = [];
        IReadOnlyList<SlotRecord> slots = [];
        IReadOnlyList<GroupedOccupancyRecord> complexOccupancy = [];
        if (through >= start)
        {
            // Hoy solo cuentan las funciones que ya empezaron.
            var held = new StatsQuery(start, through, complexes, through == clock.Today ? clock.TimeOfDay : null);
            movies = await stats.MoviesAsync(held, ct);
            formats = await stats.FormatsAsync(held, ct);
            roomTypes = await stats.RoomTypesAsync(held, ct);
            languages = await stats.LanguagesAsync(held, ct);
            slots = await stats.SlotsAsync(held, ct);
            if (compare) complexOccupancy = await stats.ComplexOccupancyAsync(held, ct);
        }
        var occupancyByComplex = complexOccupancy.ToDictionary(o => o.Key, o => o.Figures);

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
            formats.Select(f => new FormatStatDto(f.Key, f.Name, Occupancy([f.Figures]))).ToList(),
            extras.Channels.Select(Share).ToList(),
            extras.Payments.Select(Share).ToList(),
            new CustomersDto(extras.Buyers, MoneyDto.FromPesos(extras.BuyersRevenue), extras.ReturningBuyers, extras.MemberSales, MoneyDto.FromPesos(extras.MemberRevenue)),
            new AdvanceDto(extras.Advance.GetValueOrDefault(0), extras.Advance.GetValueOrDefault(1), extras.Advance.GetValueOrDefault(2), extras.Advance.GetValueOrDefault(3)),
            new RefundsDto(extras.RefundSales, MoneyDto.FromPesos(extras.Refunded)),
            complexSales
                .Select(c => new ComplexStatDto(c.ComplexId.ToString(), c.Name, c.Sales, c.Tickets, MoneyDto.FromPesos(c.Revenue),
                    Occupancy(occupancyByComplex.TryGetValue(c.ComplexId.ToString(), out var o) ? [o] : [])))
                .OrderByDescending(c => c.Revenue.Amount).ThenBy(c => c.Name, StringComparer.Create(new System.Globalization.CultureInfo("es-MX"), true))
                .ToList(),
            new DiscountsDto(MoneyDto.FromPesos(extras.Discount), extras.DiscountSales,
                (extras.Promotions ?? []).Select(p => new PromotionStatDto(p.PromotionId.ToString(), p.Name, p.Sales, MoneyDto.FromPesos(p.Discount))).ToList(),
                extras.FoliosIssued, extras.FoliosUsed, extras.FolioRedemptions),
            roomTypes.Select(f => new FormatStatDto(f.Key, f.Name, Occupancy([f.Figures]))).ToList(),
            languages.Select(f => new FormatStatDto(f.Key, f.Name, Occupancy([f.Figures]))).ToList(),
            new PurchaseTimingDto(Pad(extras.Hours, 24), Pad(extras.Weekdays, 7)),
            new CartsDto(extras.CartsCreated, extras.CartsConverted, extras.CartsAbandoned, extras.CartsOpen),
            extras.SalesWithConcessions);
    }

    private static IReadOnlyList<int> Pad(IReadOnlyList<int>? values, int length) =>
        Enumerable.Range(0, length).Select(i => values is not null && i < values.Count ? values[i] : 0).ToList();

    /// <summary>Club Cinépolis: es de toda la cadena, no se filtra por complejo.</summary>
    public async Task<ClubStatsDto> GetClubAsync(string? from, string? to, CancellationToken ct)
    {
        user.RequireChain("Las estadísticas del Club son de toda la cadena: solo las ve el administrador.");
        if (from is null || to is null) throw Fail.Malformed("Faltan las fechas from y to.");
        var start = ClockTime.ParseDate(from, "from", "Desde");
        var end = ClockTime.ParseDate(to, "to", "Hasta");
        if (end < start) throw Fail.Validation("La fecha final es anterior a la inicial.", "to");
        if (end.DayNumber - start.DayNumber + 1 > MaxRangeDays) throw Fail.Validation($"El rango puede ser de hasta {MaxRangeDays} días.", "to");

        var club = await stats.ClubAsync(start, end, clock.Today, ct);
        return new ClubStatsDto(ClockTime.FormatDate(start), ClockTime.FormatDate(end), club.Members, club.NewMembers, club.ActiveMembers,
            decimal.Round(club.AverageVisits, 1),
            club.Levels.Select(l => new ClubLevelStatDto(l.LevelId.ToString(), l.Name, l.MinVisits, l.MaxVisits, l.Members, l.NearNext)).ToList(),
            new ClubPointsDto(club.PointsBalance, club.PointsEarned, club.PointsRedeemed, club.PointsExpiring, club.ExpiringMembers),
            new ClubSalesDto(club.MemberSales, MoneyDto.FromPesos(club.MemberRevenue), club.MemberTickets,
                club.OtherSales, MoneyDto.FromPesos(club.OtherRevenue), club.OtherTickets),
            club.Ages, club.Genders);
    }

    private static ShareStatDto Share(ShareRecord r) => new(r.Name, r.Sales, MoneyDto.FromPesos(r.Revenue));

    /// <summary>
    /// Suma días. Lo que no es boleto, cargo extra, dulcería, cargo por servicio, descuento ni reembolso queda en <c>Other</c>.
    /// Se calcula en centavos para que las partes sumen exactamente el total.
    /// </summary>
    public static SalesFiguresDto Figures(IEnumerable<DailySalesRecord> days)
    {
        var list = days.ToList();
        long Cents(Func<DailySalesRecord, decimal> pick) => list.Sum(d => Domain.Common.Money.ToCents(pick(d)));
        var revenue = Cents(d => d.Revenue);
        var tickets = Cents(d => d.TicketRevenue);
        var concessions = Cents(d => d.Concessions);
        var fees = Cents(d => d.ServiceFees);
        var discount = Cents(d => d.Discount);
        var extras = Cents(d => d.ExtraCharges);
        var refunds = Cents(d => d.Refunds);
        return new SalesFiguresDto(list.Sum(d => d.Sales), list.Sum(d => d.Tickets), list.Sum(d => d.ConcessionUnits),
            MoneyDto.FromCents(revenue), MoneyDto.FromCents(tickets), MoneyDto.FromCents(concessions), MoneyDto.FromCents(fees),
            MoneyDto.FromCents(revenue - tickets - extras - concessions - fees + discount + refunds), MoneyDto.FromCents(discount),
            MoneyDto.FromCents(extras), MoneyDto.FromCents(refunds));
    }

    private static OccupancyDto Occupancy(IEnumerable<OccupancyRecord> rows)
    {
        var list = rows.ToList();
        return new OccupancyDto(list.Sum(r => r.Screenings), list.Sum(r => r.Seats), list.Sum(r => r.Sold),
            MoneyDto.FromCents(list.Sum(r => Domain.Common.Money.ToCents(r.Revenue))), list.Sum(r => r.Empty));
    }
}
