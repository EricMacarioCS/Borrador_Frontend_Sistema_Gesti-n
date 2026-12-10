using Cinepolis.Gestion.Application.Prices;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

/// <summary>
/// Tarifas. La hoja que edita la gestión son las filas del área estándar (<c>area_category_code = '0000000001'</c>,
/// el valor por defecto de <c>asiento</c>); las tarifas de otras áreas no se tocan.
/// </summary>
public sealed class PriceRepository(DbSession db) : Repository(db), IPriceRepository
{
    private const string StandardArea = "0000000001";

    private sealed class TicketTypeRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string Name { get; set; } = "";
        public string? Description { get; set; }
        public bool IsPromotional { get; set; }
        public decimal? FixedPrice { get; set; }
        public bool Active { get; set; } = true;
        public string[]? RoomTypes { get; set; }
        public int[]? FormatIds { get; set; }
        public string? Category { get; set; }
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
                   es_promocional as IsPromotional, precio_fijo as FixedPrice,
                   activo as Active, tipos_sala as RoomTypes, formatos_id as FormatIds, categoria_tarifa as Category
            from tipo_boleto
            where @ticketTypeId::int is null or tipo_boleto_id = @ticketTypeId
            order by tipo_boleto_id
            """, new { ticketTypeId }, ct))
        .Select(t => new TicketTypeRecord(t.Id, t.Version, t.Name, t.Description, t.IsPromotional, t.FixedPrice,
            t.Active, t.RoomTypes, t.FormatIds, t.Category)).ToList();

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

    private sealed class SheetHead
    {
        public long Version { get; set; }
        public decimal GlassesFee { get; set; }
    }

    public Task SetGlassesFeeAsync(int complexId, decimal fee, CancellationToken ct) =>
        ExecuteAsync("update complejo set cargo_lentes_3d = @fee where complejo_id = @complexId", new { complexId, fee }, ct);

    private sealed class GlassesFeeRow
    {
        public int ComplexId { get; set; }
        public string Name { get; set; } = "";
        public decimal GlassesFee { get; set; }
    }

    public async Task<IReadOnlyList<ComplexGlassesFee>> LockGlassesFeesAsync(IReadOnlyList<int>? complexIds, CancellationToken ct) =>
        (await QueryAsync<GlassesFeeRow>("""
            select complejo_id as ComplexId, nombre_comercial as Name, cargo_lentes_3d as GlassesFee
            from complejo
            where @all or complejo_id = any(@ids)
            order by complejo_id
            for update
            """, new { all = complexIds is null, ids = complexIds?.ToArray() ?? [] }, ct))
        .Select(r => new ComplexGlassesFee(r.ComplexId, r.Name, r.GlassesFee)).ToList();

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
        // La versión cubre las filas de la tarifa y el cargo por lentes 3D, sin depender de otros datos del complejo.
        var head = await SingleOrDefaultAsync<SheetHead>($"""
            select (hashtext(p.version::text || ':' || c.cargo_lentes_3d::text)::bigint & 2147483647) as Version, c.cargo_lentes_3d as GlassesFee
            from complejo c,
                 (select {SetVersion("precio_boleto_id")} as version from precio_boleto
                  where complejo_id = @complexId and area_category_code = @area) p
            where c.complejo_id = @complexId
            """, args, ct);
        var rows = await QueryAsync<PriceRowDb>("""
            select tipo_sala as RoomType, formato_id as FormatId, tipo_boleto_id as TicketTypeId, precio as Price,
                   cargo_servicio_online as OnlineFee
            from precio_boleto
            where complejo_id = @complexId and area_category_code = @area
            order by tipo_sala, formato_id, tipo_boleto_id
            """, args, ct);
        return new PriceSheetRecord(head?.Version ?? 0, rows.Select(r => new PriceRow(r.RoomType, r.FormatId, r.TicketTypeId, r.Price, r.OnlineFee)).ToList(),
            head?.GlassesFee ?? 0);
    }

    /// <summary>
    /// La hoja se guarda completa (regla 4): lo que ya se cobró en una venta no cambia.
    /// Solo se reemplazan las filas de boletos que usan la tarifa. Las de boletos con precio fijo se conservan
    /// porque el sitio web las necesita para el cargo en línea (<c>coalesce(precio_fijo, precio)</c>).
    /// </summary>
    public async Task ReplaceSheetAsync(int complexId, IReadOnlyList<PriceRow> rows, CancellationToken ct)
    {
        await ExecuteAsync("""
            delete from precio_boleto
            where complejo_id = @complexId and area_category_code = @area
              and tipo_boleto_id in (select tipo_boleto_id from tipo_boleto where precio_fijo is null)
            """,
            new { complexId, area = StandardArea }, ct);
        await ExecuteAsync("""
            insert into precio_boleto (complejo_id, tipo_sala, formato_id, tipo_boleto_id, precio, cargo_servicio_online, area_category_code)
            select @complexId, * , @area from unnest(@types, @formats, @ticketTypes, @prices, @fees)
            """,
            new
            {
                complexId,
                area = StandardArea,
                types = rows.Select(r => r.RoomType).ToArray(),
                formats = rows.Select(r => r.FormatId).ToArray(),
                ticketTypes = rows.Select(r => r.TicketTypeId).ToArray(),
                prices = rows.Select(r => r.Price).ToArray(),
                fees = rows.Select(r => r.OnlineFee).ToArray()
            }, ct);
    }
}
