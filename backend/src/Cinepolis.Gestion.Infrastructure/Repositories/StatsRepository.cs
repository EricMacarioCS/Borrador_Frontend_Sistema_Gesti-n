using Cinepolis.Gestion.Application.Stats;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

/// <summary>
/// Estadísticas de solo lectura sobre <c>venta</c>, sus detalles y <c>funcion</c>. Todo se agrega en SQL:
/// al cliente solo llegan totales.
/// </summary>
public sealed class StatsRepository(DbSession db) : Repository(db), IStatsRepository
{
    /// <summary>
    /// Ventas pagadas del rango (por <c>fecha_venta</c>) con su complejo. Muchas ventas en línea no guardan
    /// <c>complejo_id</c>: se toma el de la sala de sus boletos, el del catálogo de sus productos o el de la taquilla.
    /// </summary>
    private const string Sales = """
        with s as (
            select v.venta_id, v.fecha_venta::date as day, v.importe_total - v.monto_reembolsado as net, v.cargo_servicio as fee,
                   coalesce(v.complejo_id,
                       (select sa.complejo_id from detalle_venta_boleto d
                          join asiento a on a.asiento_id = d.asiento_id
                          join funcion f on f.funcion_id = a.funcion_id
                          join sala sa on sa.sala_id = f.sala_id
                        where d.venta_id = v.venta_id limit 1),
                       (select cc.complejo_id from detalle_venta_producto x
                          join detalle_catalogo dc on dc.detalle_id = x.detalle_catalogo_id
                          join catalogo_complejo cc on cc.catalogo_id = dc.catalogo_id
                        where x.venta_id = v.venta_id limit 1),
                       (select pv.complejo_id from sesion se
                          join punto_venta pv on pv.punto_venta_id = se.punto_venta_id
                        where se.sesion_id = v.sesion_id)) as complex_id
            from venta v
            where v.estado = 'pagada' and v.fecha_venta >= @From and v.fecha_venta < @Until
        ),
        scoped as (select * from s where @complexIds::int[] is null or complex_id = any(@complexIds))
        """;

    /// <summary>Funciones activas del rango (por <c>fecha_funcion</c>) con sus asientos y lo vendido en ventas pagadas.</summary>
    private const string Screenings = """
        with f as (
            select f.funcion_id, f.pelicula_id, f.formato_id, f.fecha_funcion, f.hora_inicio, s.capacidad_asientos as seats
            from funcion f
            join sala s on s.sala_id = f.sala_id
            where f.activa and f.fecha_funcion between @From and @To
              and (@complexIds::int[] is null or s.complejo_id = any(@complexIds))
        ),
        sold as (
            select a.funcion_id, count(*)::int as n, sum(d.precio_unitario) as amt
            from detalle_venta_boleto d
            join venta v on v.venta_id = d.venta_id
            join asiento a on a.asiento_id = d.asiento_id
            where d.estado = 'activo' and v.estado = 'pagada' and a.funcion_id in (select funcion_id from f)
            group by a.funcion_id
        ),
        x as (
            select f.*, coalesce(sold.n, 0) as n, coalesce(sold.amt, 0) as amt
            from f left join sold on sold.funcion_id = f.funcion_id
        )
        """;

    private const string OccupancyColumns =
        "count(*)::int as Screenings, coalesce(sum(x.seats), 0)::int as Seats, coalesce(sum(x.n), 0)::int as Sold, coalesce(sum(x.amt), 0) as Revenue";

    private static object Args(StatsQuery q) =>
        new { q.From, q.To, Until = q.To.AddDays(1), complexIds = q.ComplexIds?.ToArray() };

    private sealed class DayRow
    {
        public DateOnly Date { get; set; }
        public int Sales { get; set; }
        public int Tickets { get; set; }
        public int ConcessionUnits { get; set; }
        public decimal Revenue { get; set; }
        public decimal TicketRevenue { get; set; }
        public decimal Concessions { get; set; }
        public decimal ServiceFees { get; set; }
    }

    public async Task<IReadOnlyList<DailySalesRecord>> DailySalesAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<DayRow>($"""
            {Sales},
            t as (
                select d.venta_id, count(*)::int as n, sum(d.precio_unitario) as amt
                from detalle_venta_boleto d
                where d.estado = 'activo' and d.venta_id in (select venta_id from scoped)
                group by d.venta_id
            ),
            p as (
                select x.venta_id, sum(x.cantidad)::int as n, sum(x.cantidad * x.precio_unitario) as amt
                from detalle_venta_producto x
                where x.venta_id in (select venta_id from scoped)
                group by x.venta_id
            )
            select g.day::date as Date, count(sc.venta_id)::int as Sales,
                   coalesce(sum(t.n), 0)::int as Tickets, coalesce(sum(p.n), 0)::int as ConcessionUnits,
                   coalesce(sum(sc.net), 0) as Revenue, coalesce(sum(t.amt), 0) as TicketRevenue,
                   coalesce(sum(p.amt), 0) as Concessions, coalesce(sum(sc.fee), 0) as ServiceFees
            from generate_series(@From::date, @To::date, interval '1 day') as g(day)
            left join scoped sc on sc.day = g.day::date
            left join t on t.venta_id = sc.venta_id
            left join p on p.venta_id = sc.venta_id
            group by g.day
            order by g.day
            """, Args(query), ct))
        .Select(r => new DailySalesRecord(r.Date, r.Sales, r.Tickets, r.ConcessionUnits, r.Revenue, r.TicketRevenue, r.Concessions, r.ServiceFees))
        .ToList();

    private sealed class TicketTypeRow
    {
        public int Id { get; set; }
        public string Name { get; set; } = "";
        public int Tickets { get; set; }
        public decimal Revenue { get; set; }
    }

    public async Task<IReadOnlyList<TicketTypeStatRecord>> TicketTypesAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<TicketTypeRow>($"""
            {Sales}
            select tb.tipo_boleto_id as Id, tb.nombre as Name, count(*)::int as Tickets, sum(d.precio_unitario) as Revenue
            from detalle_venta_boleto d
            join scoped sc on sc.venta_id = d.venta_id
            join tipo_boleto tb on tb.tipo_boleto_id = d.tipo_boleto_id
            where d.estado = 'activo'
            group by tb.tipo_boleto_id, tb.nombre
            order by Tickets desc, Name
            """, Args(query), ct))
        .Select(r => new TicketTypeStatRecord(r.Id, r.Name, r.Tickets, r.Revenue)).ToList();

    private sealed class ProductRow
    {
        public int Id { get; set; }
        public string Name { get; set; } = "";
        public string Category { get; set; } = "";
        public string Structure { get; set; } = "";
        public int Units { get; set; }
        public decimal Revenue { get; set; }
    }

    public async Task<IReadOnlyList<ProductStatRecord>> ProductsAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<ProductRow>($"""
            {Sales}
            select pd.producto_id as Id, pd.nombre_producto as Name, coalesce(c.nombre_categoria, '') as Category,
                   coalesce(pd.estructura, '') as Structure,
                   sum(x.cantidad)::int as Units, sum(x.cantidad * x.precio_unitario) as Revenue
            from detalle_venta_producto x
            join scoped sc on sc.venta_id = x.venta_id
            join producto_dulceria pd on pd.producto_id = x.producto_id
            left join categoria_dulceria c on c.categoria_id = pd.categoria_id
            group by pd.producto_id, pd.nombre_producto, c.nombre_categoria, pd.estructura
            order by Units desc, Revenue desc, Name
            """, Args(query), ct))
        .Select(r => new ProductStatRecord(r.Id, r.Name, r.Category, r.Structure, r.Units, r.Revenue)).ToList();

    private sealed class GroupRow
    {
        public string Key { get; set; } = "";
        public string Name { get; set; } = "";
        public int Weekday { get; set; }
        public int Hour { get; set; }
        public int Screenings { get; set; }
        public int Seats { get; set; }
        public int Sold { get; set; }
        public decimal Revenue { get; set; }

        public OccupancyRecord Figures => new(Screenings, Seats, Sold, Revenue);
    }

    public async Task<IReadOnlyList<GroupedOccupancyRecord>> MoviesAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<GroupRow>($"""
            {Screenings}
            select p.pelicula_id::text as Key, p.titulo as Name, {OccupancyColumns}
            from x join pelicula p on p.pelicula_id = x.pelicula_id
            group by p.pelicula_id, p.titulo
            order by Sold desc, Screenings desc, Name
            """, Args(query), ct))
        .Select(r => new GroupedOccupancyRecord(r.Key, r.Name, r.Figures)).ToList();

    public async Task<IReadOnlyList<GroupedOccupancyRecord>> FormatsAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<GroupRow>($"""
            {Screenings}
            select fs.formato_id::text as Key, fs.nombre_formato as Name, {OccupancyColumns}
            from x join formato_sala fs on fs.formato_id = x.formato_id
            group by fs.formato_id, fs.nombre_formato
            order by Sold desc, Screenings desc, Name
            """, Args(query), ct))
        .Select(r => new GroupedOccupancyRecord(r.Key, r.Name, r.Figures)).ToList();

    public async Task<IReadOnlyList<SlotRecord>> SlotsAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<GroupRow>($"""
            {Screenings}
            select extract(isodow from x.fecha_funcion)::int as Weekday, extract(hour from x.hora_inicio)::int as Hour, {OccupancyColumns}
            from x
            group by 1, 2
            order by 1, 2
            """, Args(query), ct))
        .Select(r => new SlotRecord(r.Weekday, r.Hour, r.Figures)).ToList();
}
