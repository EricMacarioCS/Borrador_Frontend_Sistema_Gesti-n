using System.Text.Json;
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
    private const string ComplexOfSale = """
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
             where se.sesion_id = v.sesion_id))
        """;

    private const string Sales = $"""
        with s as (
            select v.venta_id, v.fecha_venta::date as day, v.importe_total - v.monto_reembolsado as net, v.cargo_servicio as fee,
                   v.tipo_venta as channel, v.forma_pago as payment, v.socio_id as member_id, v.descuento_total as discount,
                   v.monto_reembolsado as refunded, v.fecha_venta as sold_at,
                   lower(nullif(trim(v.correo_comprador), '')) as email,
                   {ComplexOfSale} as complex_id
            from venta v
            where v.estado = 'pagada' and v.fecha_venta >= @From and v.fecha_venta < @Until
        ),
        scoped as (select * from s where @complexIds::int[] is null or complex_id = any(@complexIds))
        """;

    /// <summary>
    /// Funciones activas del rango (por <c>fecha_funcion</c>) con sus asientos y lo vendido en ventas pagadas.
    /// Los asientos son los de cada función (<c>asiento</c>, sin los bloqueados), no la capacidad actual de la sala:
    /// si el plano de la sala cambió después de programarla, la función conserva el suyo y ahí se vendió. Solo si la
    /// función no tiene asientos generados se usa <c>sala.capacidad_asientos</c>.
    /// </summary>
    private const string Screenings = """
        with base as (
            select f.funcion_id, f.pelicula_id, f.formato_id, f.fecha_funcion, f.hora_inicio, f.idioma, s.tipo_sala, s.complejo_id,
                   s.capacidad_asientos as capacity
            from funcion f
            join sala s on s.sala_id = f.sala_id
            where f.activa and f.fecha_funcion between @From and @To
              and (@StartedBy::time is null or f.fecha_funcion < @To or f.hora_inicio <= @StartedBy)
              and (@complexIds::int[] is null or s.complejo_id = any(@complexIds))
        ),
        own_seats as (
            select a.funcion_id, (count(*) filter (where a.estado <> 'bloqueado'))::int as n
            from asiento a
            where a.funcion_id in (select funcion_id from base)
            group by a.funcion_id
        ),
        f as (
            select base.*, coalesce(nullif(own_seats.n, 0), base.capacity) as seats
            from base left join own_seats on own_seats.funcion_id = base.funcion_id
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
        "count(*)::int as Screenings, coalesce(sum(x.seats), 0)::int as Seats, coalesce(sum(x.n), 0)::int as Sold, coalesce(sum(x.amt), 0) as Revenue, " +
        "count(*) filter (where x.n = 0)::int as Empty";

    private static object Args(StatsQuery q) =>
        new { q.From, q.To, Until = q.To.AddDays(1), complexIds = q.ComplexIds?.ToArray(), q.StartedBy };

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
        public decimal Discount { get; set; }
        public decimal ExtraCharges { get; set; }
        public decimal Refunds { get; set; }
    }

    public async Task<IReadOnlyList<DailySalesRecord>> DailySalesAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<DayRow>($"""
            {Sales},
            -- Boletos que siguen activos; el importe de todos los vendidos (lo devuelto de los cancelados va en Refunds).
            t as (
                select d.venta_id, (count(*) filter (where d.estado = 'activo'))::int as n, sum(d.precio_unitario) as amt,
                       sum(coalesce(d.cargo_extra, 0)) as extra
                from detalle_venta_boleto d
                where d.venta_id in (select venta_id from scoped)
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
                   coalesce(sum(p.amt), 0) as Concessions, coalesce(sum(sc.fee), 0) as ServiceFees, coalesce(sum(sc.discount), 0) as Discount,
                   coalesce(sum(t.extra), 0) as ExtraCharges, coalesce(sum(sc.refunded), 0) as Refunds
            from generate_series(@From::date, @To::date, interval '1 day') as g(day)
            left join scoped sc on sc.day = g.day::date
            left join t on t.venta_id = sc.venta_id
            left join p on p.venta_id = sc.venta_id
            group by g.day
            order by g.day
            """, Args(query), ct))
        .Select(r => new DailySalesRecord(r.Date, r.Sales, r.Tickets, r.ConcessionUnits, r.Revenue, r.TicketRevenue, r.Concessions, r.ServiceFees, r.Discount, r.ExtraCharges, r.Refunds))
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
        public int Empty { get; set; }

        public OccupancyRecord Figures => new(Screenings, Seats, Sold, Revenue, Empty);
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

    public async Task<IReadOnlyList<GroupedOccupancyRecord>> RoomTypesAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<GroupRow>($"""
            {Screenings}
            select x.tipo_sala as Key, x.tipo_sala as Name, {OccupancyColumns}
            from x
            group by x.tipo_sala
            order by Sold desc, Screenings desc, Name
            """, Args(query), ct))
        .Select(r => new GroupedOccupancyRecord(r.Key, r.Name, r.Figures)).ToList();

    public async Task<IReadOnlyList<GroupedOccupancyRecord>> LanguagesAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<GroupRow>($"""
            {Screenings}
            select x.idioma as Key, x.idioma as Name, {OccupancyColumns}
            from x
            group by x.idioma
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
    private sealed class ExtrasRow
    {
        public string Channels { get; set; } = "[]";
        public string Payments { get; set; } = "[]";
        public string Advance { get; set; } = "[]";
        public int Buyers { get; set; }
        public decimal BuyersRevenue { get; set; }
        public int ReturningBuyers { get; set; }
        public int MemberSales { get; set; }
        public decimal MemberRevenue { get; set; }
        public int RefundSales { get; set; }
        public decimal Refunded { get; set; }
        public decimal Discount { get; set; }
        public int DiscountSales { get; set; }
        public string Promotions { get; set; } = "[]";
        public int FoliosIssued { get; set; }
        public int FoliosUsed { get; set; }
        public int FolioRedemptions { get; set; }
        public string Hours { get; set; } = "[]";
        public string Weekdays { get; set; } = "[]";
        public int SalesWithConcessions { get; set; }
        public int CartsCreated { get; set; }
        public int CartsConverted { get; set; }
        public int CartsAbandoned { get; set; }
        public int CartsOpen { get; set; }
    }

    private sealed record PromotionJson(int Id, string Name, int Sales, decimal Discount);

    private sealed record ShareJson(string Name, int Sales, decimal Revenue);
    private sealed record AdvanceJson(int Bucket, int Tickets);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>
    /// Todo lo que sale de las mismas ventas en una sola ida a la base (la red es lo lento, no la consulta).
    /// Un comprador es su número de socio o, si no, su correo; las ventas sin ninguno de los dos no se atribuyen.
    /// Los reembolsos van por fecha de cancelación: son lo que se devolvió en el periodo.
    /// </summary>
    public async Task<SalesExtrasRecord> SalesExtrasAsync(StatsQuery query, CancellationToken ct)
    {
        var row = (await QueryAsync<ExtrasRow>($"""
            {Sales},
            named as (
                select sc.*, case when sc.member_id is not null then 'm' || sc.member_id when sc.email is not null then 'e' || sc.email end as who
                from scoped sc
            ),
            adv as (
                select case when f.fecha_funcion <= sc.day then 0 when f.fecha_funcion - sc.day <= 2 then 1
                            when f.fecha_funcion - sc.day <= 6 then 2 else 3 end as bucket,
                       count(*)::int as tickets
                from scoped sc
                join detalle_venta_boleto d on d.venta_id = sc.venta_id and d.estado = 'activo'
                join asiento a on a.asiento_id = d.asiento_id
                join funcion f on f.funcion_id = a.funcion_id
                group by 1
            ),
            -- Carritos creados en el periodo; con un complejo elegido, los que tienen un boleto de ese complejo.
            carts as (
                select c.estado
                from carrito c
                where c.fecha_creacion >= @From and c.fecha_creacion < @Until
                  and (@complexIds::int[] is null or exists (
                      select 1 from detalle_carrito dc
                      join asiento a on a.asiento_id = dc.asiento_id
                      join funcion f on f.funcion_id = a.funcion_id
                      join sala sa on sa.sala_id = f.sala_id
                      where dc.carrito_id = c.carrito_id and sa.complejo_id = any(@complexIds)))
            ),
            refunds as (
                select v.monto_reembolsado as amount, {ComplexOfSale} as complex_id
                from venta v
                where v.monto_reembolsado > 0 and v.fecha_cancelacion >= @From and v.fecha_cancelacion < @Until
            )
            select
                coalesce((select json_agg(json_build_object('name', c.name, 'sales', c.n, 'revenue', c.amt) order by c.amt desc, c.name)
                          from (select coalesce(nullif(trim(channel), ''), 'Sin dato') as name, count(*)::int as n, sum(net) as amt
                                from scoped group by 1) c), '[]')::text as Channels,
                coalesce((select json_agg(json_build_object('name', c.name, 'sales', c.n, 'revenue', c.amt) order by c.amt desc, c.name)
                          from (select coalesce(nullif(trim(payment), ''), 'Sin dato') as name, count(*)::int as n, sum(net) as amt
                                from scoped group by 1) c), '[]')::text as Payments,
                coalesce((select json_agg(json_build_object('bucket', bucket, 'tickets', tickets)) from adv), '[]')::text as Advance,
                (select count(distinct who) from named where who is not null)::int as Buyers,
                (select coalesce(sum(net), 0) from named where who is not null) as BuyersRevenue,
                (select count(*) from (select who from named where who is not null group by who having count(*) > 1) r)::int as ReturningBuyers,
                (select count(*) from scoped where member_id is not null)::int as MemberSales,
                (select coalesce(sum(net), 0) from scoped where member_id is not null) as MemberRevenue,
                (select count(*) from refunds where @complexIds::int[] is null or complex_id = any(@complexIds))::int as RefundSales,
                (select coalesce(sum(amount), 0) from refunds where @complexIds::int[] is null or complex_id = any(@complexIds)) as Refunded,
                (select coalesce(sum(discount), 0) from scoped) as Discount,
                (select count(*) from scoped where discount > 0)::int as DiscountSales,
                coalesce((select json_agg(json_build_object('id', x.id, 'name', x.name, 'sales', x.n, 'discount', x.amt) order by x.amt desc, x.name)
                          from (select p.promocion_id as id, p.nombre_promocion as name, count(distinct d.venta_id)::int as n, sum(d.monto_descuento) as amt
                                from detalle_venta_promocion d
                                join scoped sc on sc.venta_id = d.venta_id
                                join promocion p on p.promocion_id = d.promocion_id
                                group by p.promocion_id, p.nombre_promocion) x), '[]')::text as Promotions,
                -- Folios de gestión (sin comprobantes de compra de la web); no tienen fecha de alta: son del total.
                (select count(*) from folio where tipo_folio <> 'Compra' and codigo not like 'WEB-%')::int as FoliosIssued,
                (select count(*) from folio where tipo_folio <> 'Compra' and codigo not like 'WEB-%' and usos > 0)::int as FoliosUsed,
                (select coalesce(sum(usos), 0) from folio where tipo_folio <> 'Compra' and codigo not like 'WEB-%')::int as FolioRedemptions,
                (select json_agg(coalesce(h.n, 0) order by g.i)::text
                   from generate_series(0, 23) g(i)
                   left join (select extract(hour from sold_at)::int as i, count(*)::int as n from scoped group by 1) h on h.i = g.i) as Hours,
                (select json_agg(coalesce(w.n, 0) order by g.i)::text
                   from generate_series(0, 6) g(i)
                   left join (select extract(isodow from sold_at)::int - 1 as i, count(*)::int as n from scoped group by 1) w on w.i = g.i) as Weekdays,
                (select count(*) from scoped sc where exists (select 1 from detalle_venta_producto x where x.venta_id = sc.venta_id))::int as SalesWithConcessions,
                (select count(*) from carts)::int as CartsCreated,
                (select count(*) from carts where estado = 'convertido')::int as CartsConverted,
                (select count(*) from carts where estado = 'abandonado')::int as CartsAbandoned,
                (select count(*) from carts where estado = 'activo')::int as CartsOpen
            """, Args(query), ct)).Single();

        var shares = (string json) => (JsonSerializer.Deserialize<List<ShareJson>>(json, Json) ?? [])
            .Select(x => new ShareRecord(x.Name, x.Sales, x.Revenue)).ToList();
        var advance = (JsonSerializer.Deserialize<List<AdvanceJson>>(row.Advance, Json) ?? []).ToDictionary(a => a.Bucket, a => a.Tickets);
        var promotions = (JsonSerializer.Deserialize<List<PromotionJson>>(row.Promotions, Json) ?? [])
            .Select(p => new PromotionStatRecord(p.Id, p.Name, p.Sales, p.Discount)).ToList();
        return new SalesExtrasRecord(shares(row.Channels), shares(row.Payments), row.Buyers, row.BuyersRevenue, row.ReturningBuyers,
            row.MemberSales, row.MemberRevenue, advance, row.RefundSales, row.Refunded, row.Discount, row.DiscountSales, promotions,
            row.FoliosIssued, row.FoliosUsed, row.FolioRedemptions,
            JsonSerializer.Deserialize<List<int>>(row.Hours, Json), JsonSerializer.Deserialize<List<int>>(row.Weekdays, Json),
            row.SalesWithConcessions, row.CartsCreated, row.CartsConverted, row.CartsAbandoned, row.CartsOpen);
    }

    private sealed class ClubRow
    {
        public int Members { get; set; }
        public int NewMembers { get; set; }
        public int ActiveMembers { get; set; }
        public decimal AverageVisits { get; set; }
        public string Levels { get; set; } = "[]";
        public decimal PointsBalance { get; set; }
        public decimal PointsEarned { get; set; }
        public decimal PointsRedeemed { get; set; }
        public decimal PointsExpiring { get; set; }
        public int ExpiringMembers { get; set; }
        public int MemberSales { get; set; }
        public decimal MemberRevenue { get; set; }
        public int MemberTickets { get; set; }
        public int OtherSales { get; set; }
        public decimal OtherRevenue { get; set; }
        public int OtherTickets { get; set; }
        public string Ages { get; set; } = "[]";
        public string Genders { get; set; } = "[]";
    }

    private sealed record LevelJson(int Id, string Name, int Min, int? Max, int Members, int NearNext);
    private sealed record CountJson(string Name, int Count);

    /// <summary>
    /// Club Cinépolis de toda la cadena en una sola consulta. "Cerca de subir": le faltan 1 o 2 visitas del semestre
    /// para el mínimo del siguiente nivel. Las edades se cuentan a <paramref name="today"/>.
    /// </summary>
    public async Task<ClubRecord> ClubAsync(DateOnly from, DateOnly to, DateOnly today, CancellationToken ct)
    {
        var row = (await QueryAsync<ClubRow>("""
            with lv as (
                select n.nivel_id, n.nombre_nivel, n.visitas_min_semestre as min, n.visitas_max_semestre as max,
                       (select min(m.visitas_min_semestre) from nivel_club m where m.visitas_min_semestre > n.visitas_min_semestre) as next_min
                from nivel_club n
            ),
            v as (
                select v.venta_id, v.socio_id, v.importe_total - v.monto_reembolsado as net,
                       (select count(*) from detalle_venta_boleto d where d.venta_id = v.venta_id and d.estado = 'activo')::int as tickets
                from venta v
                where v.estado = 'pagada' and v.fecha_venta >= @From and v.fecha_venta < @Until
            ),
            ages as (
                select case when a < 18 then 'Menores de 18' when a < 25 then '18 a 24' when a < 35 then '25 a 34'
                            when a < 45 then '35 a 44' when a < 55 then '45 a 54' else '55 o más' end as name,
                       case when a < 18 then 0 when a < 25 then 1 when a < 35 then 2 when a < 45 then 3 when a < 55 then 4 else 5 end as ord
                from (select extract(year from age(@Today, c.fecha_nacimiento))::int as a from cuenta_club c) e
            )
            select
                (select count(*) from cuenta_club)::int as Members,
                (select count(*) from cuenta_club where fecha_registro between @From and @To)::int as NewMembers,
                (select count(distinct socio_id) from v where socio_id is not null)::int as ActiveMembers,
                (select coalesce(avg(visitas_semestre_actual), 0) from cuenta_club) as AverageVisits,
                coalesce((select json_agg(json_build_object('id', lv.nivel_id, 'name', lv.nombre_nivel, 'min', lv.min, 'max', lv.max,
                                  'members', (select count(*) from cuenta_club c where c.nivel_id = lv.nivel_id),
                                  'nearNext', case when lv.next_min is null then 0 else
                                      (select count(*) from cuenta_club c where c.nivel_id = lv.nivel_id
                                         and c.visitas_semestre_actual >= lv.next_min - 2 and c.visitas_semestre_actual < lv.next_min) end)
                                  order by lv.min, lv.nivel_id) from lv), '[]')::text as Levels,
                (select coalesce(sum(puntos_acumulados), 0) from cuenta_club) as PointsBalance,
                (select coalesce(sum(cantidad_puntos), 0) from detalle_puntos
                  where tipo_movimiento = 'acumulacion' and fecha_movimiento >= @From and fecha_movimiento < @Until) as PointsEarned,
                (select coalesce(sum(abs(cantidad_puntos)), 0) from detalle_puntos
                  where tipo_movimiento = 'canje' and fecha_movimiento >= @From and fecha_movimiento < @Until) as PointsRedeemed,
                (select coalesce(sum(puntos_acumulados), 0) from cuenta_club
                  where puntos_acumulados > 0 and puntos_vencen_fecha between @Today and @Soon) as PointsExpiring,
                (select count(*) from cuenta_club
                  where puntos_acumulados > 0 and puntos_vencen_fecha between @Today and @Soon)::int as ExpiringMembers,
                (select count(*) from v where socio_id is not null)::int as MemberSales,
                (select coalesce(sum(net), 0) from v where socio_id is not null) as MemberRevenue,
                (select coalesce(sum(tickets), 0) from v where socio_id is not null)::int as MemberTickets,
                (select count(*) from v where socio_id is null)::int as OtherSales,
                (select coalesce(sum(net), 0) from v where socio_id is null) as OtherRevenue,
                (select coalesce(sum(tickets), 0) from v where socio_id is null)::int as OtherTickets,
                coalesce((select json_agg(json_build_object('name', name, 'count', n) order by ord)
                          from (select name, ord, count(*)::int as n from ages group by name, ord) a), '[]')::text as Ages,
                coalesce((select json_agg(json_build_object('name', name, 'count', n) order by n desc, name)
                          from (select coalesce(nullif(trim(genero), ''), 'Sin dato') as name, count(*)::int as n
                                from cuenta_club group by 1) g), '[]')::text as Genders
            """, new { From = from, To = to, Until = to.AddDays(1), Today = today, Soon = today.AddDays(30) }, ct)).Single();

        var counts = (string json) => (JsonSerializer.Deserialize<List<CountJson>>(json, Json) ?? [])
            .Select(c => new CountStatDto(c.Name, c.Count)).ToList();
        var levels = (JsonSerializer.Deserialize<List<LevelJson>>(row.Levels, Json) ?? [])
            .Select(l => new ClubLevelRecord(l.Id, l.Name, l.Min, l.Max, l.Members, l.NearNext)).ToList();
        return new ClubRecord(row.Members, row.NewMembers, row.ActiveMembers, row.AverageVisits, levels,
            row.PointsBalance, row.PointsEarned, row.PointsRedeemed, row.PointsExpiring, row.ExpiringMembers,
            row.MemberSales, row.MemberRevenue, row.MemberTickets, row.OtherSales, row.OtherRevenue, row.OtherTickets,
            counts(row.Ages), counts(row.Genders));
    }

    private sealed class ComplexRow
    {
        public int Id { get; set; }
        public string Name { get; set; } = "";
        public int Sales { get; set; }
        public int Tickets { get; set; }
        public decimal Revenue { get; set; }
    }

    public async Task<IReadOnlyList<ComplexSalesRecord>> ComplexSalesAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<ComplexRow>($"""
            {Sales},
            t as (
                select d.venta_id, count(*)::int as n
                from detalle_venta_boleto d
                where d.estado = 'activo' and d.venta_id in (select venta_id from scoped)
                group by d.venta_id
            )
            select c.complejo_id as Id, c.nombre_comercial as Name, count(sc.venta_id)::int as Sales,
                   coalesce(sum(t.n), 0)::int as Tickets, coalesce(sum(sc.net), 0) as Revenue
            from complejo c
            left join scoped sc on sc.complex_id = c.complejo_id
            left join t on t.venta_id = sc.venta_id
            where @complexIds::int[] is null or c.complejo_id = any(@complexIds)
            group by c.complejo_id, c.nombre_comercial
            """, Args(query), ct))
        .Select(r => new ComplexSalesRecord(r.Id, r.Name, r.Sales, r.Tickets, r.Revenue)).ToList();

    public async Task<IReadOnlyList<GroupedOccupancyRecord>> ComplexOccupancyAsync(StatsQuery query, CancellationToken ct) =>
        (await QueryAsync<GroupRow>($"""
            {Screenings}
            select x.complejo_id::text as Key, '' as Name, {OccupancyColumns}
            from x
            group by x.complejo_id
            """, Args(query), ct))
        .Select(r => new GroupedOccupancyRecord(r.Key, r.Name, r.Figures)).ToList();
}
