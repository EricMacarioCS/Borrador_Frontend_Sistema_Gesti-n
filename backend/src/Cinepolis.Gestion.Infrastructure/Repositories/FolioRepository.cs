using Cinepolis.Gestion.Application.Promotions;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

/// <summary>
/// Folios de gestión. Los <c>Compra</c> y los códigos <c>WEB-%</c> son comprobantes de las ventas de la página web:
/// ninguna consulta de aquí los lee ni los modifica (mientras la web siga guardando los nuevos como Cinepass, el
/// filtro por código evita mezclarlos).
/// </summary>
public sealed class FolioRepository(DbSession db) : Repository(db), IFolioRepository
{
    private const string Managed = "f.tipo_folio <> 'Compra' and f.codigo not like 'WEB-%'";

    private sealed class FolioRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string Code { get; set; } = "";
        public string Kind { get; set; } = "";
        public string Use { get; set; } = "";
        public string Status { get; set; } = "";
        public int? PromotionId { get; set; }
        public string? PromotionName { get; set; }
        public DateOnly? ExpiresOn { get; set; }
        public int? MaxUses { get; set; }
        public int Uses { get; set; }
        public int Total { get; set; }
    }

    /// <summary>Un folio activo con la fecha ya pasada se informa como vencido: el motor ya no lo acepta.</summary>
    private static readonly string Select = $"""
        select f.folio_id as Id, f.{Version} as Version, f.codigo as Code, f.tipo_folio as Kind, f.tipo_uso as Use,
               case when f.estado = 'activo' and f.fecha_vencimiento < @today then 'vencido' else f.estado end as Status,
               f.promocion_id as PromotionId, p.nombre_promocion as PromotionName, f.fecha_vencimiento as ExpiresOn,
               f.usos_max as MaxUses, f.usos as Uses
        from folio f
        left join promocion p on p.promocion_id = f.promocion_id
        """;

    private static FolioRecord ToRecord(FolioRow r) =>
        new(r.Id, r.Version, r.Code, r.Kind, r.Use, r.Status, r.PromotionId, r.PromotionName, r.ExpiresOn, r.MaxUses, r.Uses);

    public async Task<(IReadOnlyList<FolioRecord> Items, int Total)> ListAsync(FolioQuery q, CancellationToken ct)
    {
        var rows = await QueryAsync<FolioRow>($"""
            with listed as (
                {Select}
                where {Managed}
                  and (@promotionId::int is null or f.promocion_id = @promotionId)
                  and (@search::text is null or f.codigo like '%' || @search || '%')
            )
            select *, count(*) over ()::int as Total
            from listed
            where @status::text is null
               or (@status = 'active' and Status = 'activo')
               or (@status = 'used' and Status = 'usado')
               or (@status = 'expired' and Status = 'vencido')
            order by Id desc
            limit @limit
            """, new { promotionId = q.PromotionId, search = q.Search, status = q.Status, today = q.Today, limit = q.Limit }, ct);
        return (rows.Select(ToRecord).ToList(), rows.FirstOrDefault()?.Total ?? 0);
    }

    public async Task<FolioRecord?> GetAsync(int folioId, DateOnly today, CancellationToken ct)
    {
        var row = await SingleOrDefaultAsync<FolioRow>($"{Select} where {Managed} and f.folio_id = @folioId", new { folioId, today }, ct);
        return row is null ? null : ToRecord(row);
    }

    /// <summary>Solo los folios de gestión: un comprobante de compra no se bloquea ni se edita aquí.</summary>
    public async Task<long?> LockAsync(int folioId, CancellationToken ct) =>
        await SingleOrDefaultAsync<long?>($"select f.{Version} from folio f where f.folio_id = @folioId and {Managed} for update", new { folioId }, ct);

    public async Task<IReadOnlyList<string>> InsertAsync(IReadOnlyList<string> codes, FolioWrite f, CancellationToken ct) =>
        await QueryAsync<string>("""
            insert into folio (codigo, tipo_folio, tipo_uso, estado, promocion_id, fecha_vencimiento, usos_max, usos)
            select code, @Kind, @Use, 'activo', @PromotionId, @ExpiresOn, @MaxUses, 0 from unnest(@codes) as code
            on conflict (codigo) do nothing
            returning codigo
            """, new { codes = codes.ToArray(), f.Kind, f.Use, f.PromotionId, f.ExpiresOn, f.MaxUses }, ct);

    public Task UpdateAsync(int folioId, DateOnly? expiresOn, int? maxUses, CancellationToken ct) =>
        ExecuteAsync($"""
            update folio f set fecha_vencimiento = @expiresOn, usos_max = @maxUses,
                   -- Con el nuevo máximo, un activo que ya lo alcanzó queda usado y un usado con usos libres vuelve a activo.
                   estado = case when f.estado in ('activo', 'usado')
                                 then case when @maxUses::int is not null and f.usos >= @maxUses then 'usado' else 'activo' end
                                 else f.estado end
            where f.folio_id = @folioId and {Managed}
            """, new { folioId, expiresOn, maxUses }, ct);

    /// <summary>La base no tiene estado «cancelado»: se deja vencido, que el motor ya no acepta.</summary>
    public Task CancelAsync(int folioId, CancellationToken ct) =>
        ExecuteAsync($"update folio f set estado = 'vencido' where f.folio_id = @folioId and {Managed}", new { folioId }, ct);

    private sealed class PromotionRow
    {
        public string Name { get; set; } = "";
        public DateOnly? ValidTo { get; set; }
    }

    public async Task<(string Name, DateOnly? ValidTo)?> PromotionAsync(int promotionId, CancellationToken ct)
    {
        var row = await SingleOrDefaultAsync<PromotionRow>(
            "select nombre_promocion as Name, fecha_fin_vigencia as ValidTo from promocion where promocion_id = @promotionId", new { promotionId }, ct);
        return row is null ? null : (row.Name, row.ValidTo);
    }
}
