using Cinepolis.Gestion.Application.Prices;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

/// <summary>
/// Tarifas. La hoja que edita la gestión son las filas del área estándar (<c>area_category_code = '0000000001'</c>,
/// el valor por defecto de <c>asiento</c>) más las de los asientos especiales: boletos que solo tienen precio en una
/// zona (puffs y camastros de las salas Junior), que se guardan en esa zona.
/// </summary>
public sealed class PriceRepository(DbSession db) : Repository(db), IPriceRepository
{
    private const string StandardArea = "0000000001";

    /// <summary>Zona de cada boleto de asiento especial: nunca tiene precio en el área estándar.</summary>
    private const string ZonesCte = """
        zona as (
            select tipo_boleto_id, min(area_category_code) as area
            from precio_boleto group by tipo_boleto_id
            having bool_and(area_category_code <> @area))
        """;

    /// <summary>Filas que forman la hoja del complejo: área estándar, o el asiento especial en su zona.</summary>
    private const string SheetRows = """
        precio_boleto p left join zona z on z.tipo_boleto_id = p.tipo_boleto_id
        where p.complejo_id = @complexId and p.area_category_code = coalesce(z.area, @area)
        """;

    private sealed class TicketTypeRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string Name { get; set; } = "";
        public string? Description { get; set; }
        public bool IsPromotional { get; set; }
        public decimal? FixedPrice { get; set; }
    }

    private sealed class PriceRowDb
    {
        public string RoomType { get; set; } = "";
        public int FormatId { get; set; }
        public int TicketTypeId { get; set; }
        public decimal Price { get; set; }
        public decimal OnlineFee { get; set; }
    }

    public async Task<IReadOnlyList<TicketTypeRecord>> TicketTypesAsync(int? ticketTypeId, CancellationToken ct) =>
        (await QueryAsync<TicketTypeRow>($"""
            select tipo_boleto_id as Id, {Version} as Version, nombre as Name, descripcion as Description,
                   es_promocional as IsPromotional, precio_fijo as FixedPrice
            from tipo_boleto
            where @ticketTypeId::int is null or tipo_boleto_id = @ticketTypeId
            order by tipo_boleto_id
            """, new { ticketTypeId }, ct))
        .Select(t => new TicketTypeRecord(t.Id, t.Version, t.Name, t.Description, t.IsPromotional, t.FixedPrice)).ToList();

    public Task<long?> LockTicketTypeAsync(int ticketTypeId, CancellationToken ct) => LockRowAsync("tipo_boleto", "tipo_boleto_id", ticketTypeId, ct);

    public Task<bool> TicketTypeNameTakenAsync(string name, int? exceptId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from tipo_boleto where lower(nombre) = lower(@name) and tipo_boleto_id is distinct from @exceptId)",
            new { name, exceptId }, ct);

    public Task<int> InsertTicketTypeAsync(TicketTypeWrite v, CancellationToken ct) =>
        ScalarAsync<int>("""
            insert into tipo_boleto (nombre, descripcion, es_promocional, precio_fijo)
            values (@Name, @Description, @IsPromotional, @FixedPrice) returning tipo_boleto_id
            """, v, ct);

    public Task UpdateTicketTypeAsync(int ticketTypeId, TicketTypeWrite v, CancellationToken ct) =>
        ExecuteAsync("""
            update tipo_boleto set nombre = @Name, descripcion = @Description, es_promocional = @IsPromotional, precio_fijo = @FixedPrice
            where tipo_boleto_id = @ticketTypeId
            """, new { ticketTypeId, v.Name, v.Description, v.IsPromotional, v.FixedPrice }, ct);

    private sealed class HistoryRow
    {
        public long Id { get; set; }
        public DateTime At { get; set; }
        public string Actor { get; set; } = "";
        public string Summary { get; set; } = "";
        public string ChangesJson { get; set; } = "[]";
    }

    /// <summary>El historial sale de la bitácora (<c>auditoria_cambio</c>): no hace falta otra tabla.</summary>
    public async Task<IReadOnlyList<TicketPriceHistoryRecord>> HistoryAsync(int complexId, int limit, CancellationToken ct) =>
        (await QueryAsync<HistoryRow>("""
            select a.auditoria_id as Id, a.fecha_evento as At,
                   coalesce(nullif(trim(concat_ws(' ', e.nombre, e.apellido_paterno)), ''), u.username, 'Sistema') as Actor,
                   coalesce(a.datos_nuevos->>'resumen', 'Guardó la tarifa del complejo.') as Summary,
                   coalesce(a.datos_nuevos->'cambios', '[]'::jsonb)::text as ChangesJson
            from auditoria_cambio a
            left join usuario_admin u on u.usuario_admin_id = a.usuario_admin_id
            left join empleado e on e.empleado_id = u.empleado_id
            where a.tabla_afectada = 'precio_boleto' and a.registro_id = @recordId
            order by a.fecha_evento desc, a.auditoria_id desc
            limit @limit
            """, new { recordId = complexId.ToString(), limit }, ct))
        .Select(r => new TicketPriceHistoryRecord(r.Id, r.At, r.Actor, r.Summary, r.ChangesJson)).ToList();

    public Task<bool> ComplexExistsAsync(int complexId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from complejo where complejo_id = @complexId)", new { complexId }, ct);

    public async Task<bool> LockComplexAsync(int complexId, CancellationToken ct) =>
        await LockRowAsync("complejo", "complejo_id", complexId, ct) is not null;

    public async Task<PriceSheetRecord> SheetAsync(int complexId, CancellationToken ct)
    {
        var args = new { complexId, area = StandardArea };
        var version = await ScalarAsync<long>(
            $"with {ZonesCte} select {SetVersion("p.precio_boleto_id")} from {SheetRows}", args, ct);
        var rows = await QueryAsync<PriceRowDb>($"""
            with {ZonesCte}
            select p.tipo_sala as RoomType, p.formato_id as FormatId, p.tipo_boleto_id as TicketTypeId, p.precio as Price,
                   p.cargo_servicio_online as OnlineFee
            from {SheetRows}
            order by p.tipo_sala, p.formato_id, p.tipo_boleto_id
            """, args, ct);
        return new PriceSheetRecord(version, rows.Select(r => new PriceRow(r.RoomType, r.FormatId, r.TicketTypeId, r.Price, r.OnlineFee)).ToList());
    }

    private sealed class UseRow
    {
        public string RoomType { get; set; } = "";
        public int FormatId { get; set; }
        public int TicketTypeId { get; set; }
    }

    /// <summary>Qué boletos se cobran en cada tipo de sala y proyección en toda la cadena, incluidos los asientos especiales.</summary>
    public async Task<IReadOnlyList<TicketTypeUse>> TicketTypeUsageAsync(CancellationToken ct) =>
        (await QueryAsync<UseRow>("""
            select distinct tipo_sala as RoomType, formato_id as FormatId, tipo_boleto_id as TicketTypeId
            from precio_boleto
            """, null, ct))
        .Select(r => new TicketTypeUse(r.RoomType, r.FormatId, r.TicketTypeId)).ToList();

    private sealed class ZoneRow
    {
        public int TicketTypeId { get; set; }
        public string Area { get; set; } = "";
    }

    public async Task<IReadOnlyDictionary<int, string>> ZoneAreasAsync(CancellationToken ct) =>
        (await QueryAsync<ZoneRow>($"with {ZonesCte} select tipo_boleto_id as TicketTypeId, area as Area from zona", new { area = StandardArea }, ct))
        .ToDictionary(z => z.TicketTypeId, z => z.Area);

    /// <summary>
    /// La hoja se guarda completa (regla 4): lo que ya se cobró en una venta no cambia.
    /// Solo se reemplazan las filas de boletos que usan la tarifa. Las de boletos con precio fijo se conservan
    /// porque el sitio web las necesita para el cargo en línea (<c>coalesce(precio_fijo, precio)</c>).
    /// </summary>
    public async Task ReplaceSheetAsync(int complexId, IReadOnlyList<PriceRow> rows, IReadOnlyDictionary<int, string> zoneAreas, CancellationToken ct)
    {
        await ExecuteAsync("""
            delete from precio_boleto
            where complejo_id = @complexId
              and (area_category_code = @area or tipo_boleto_id = any(@zoneTypes))
              and tipo_boleto_id in (select tipo_boleto_id from tipo_boleto where precio_fijo is null)
            """,
            new { complexId, area = StandardArea, zoneTypes = zoneAreas.Keys.ToArray() }, ct);
        await ExecuteAsync("""
            insert into precio_boleto (complejo_id, tipo_sala, formato_id, tipo_boleto_id, precio, cargo_servicio_online, area_category_code)
            select @complexId, * from unnest(@types, @formats, @ticketTypes, @prices, @fees, @areas)
            """,
            new
            {
                complexId,
                areas = rows.Select(r => zoneAreas.TryGetValue(r.TicketTypeId, out var zone) ? zone : StandardArea).ToArray(),
                types = rows.Select(r => r.RoomType).ToArray(),
                formats = rows.Select(r => r.FormatId).ToArray(),
                ticketTypes = rows.Select(r => r.TicketTypeId).ToArray(),
                prices = rows.Select(r => r.Price).ToArray(),
                fees = rows.Select(r => r.OnlineFee).ToArray()
            }, ct);
    }
}
