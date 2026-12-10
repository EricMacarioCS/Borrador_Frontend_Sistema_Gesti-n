using System.Text.Json;
using Cinepolis.Gestion.Application.Products;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

public sealed class ProductRepository(DbSession db) : Repository(db), IProductRepository
{
    private sealed class CategoryRow
    {
        public int Id { get; set; }
        public string Name { get; set; } = "";
    }

    private sealed class ProductRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string ApiId { get; set; } = "";
        public string Name { get; set; } = "";
        public string? Description { get; set; }
        public string? ImageUrl { get; set; }
        public int CategoryId { get; set; }
        public string CategoryName { get; set; } = "";
        public string Structure { get; set; } = "";
        public int ComplexCount { get; set; }
    }

    private sealed class RuleRow
    {
        public int Id { get; set; }
        public int ProductId { get; set; }
        public string Title { get; set; } = "";
        public string Kind { get; set; } = "";
        public int Min { get; set; }
        public int Max { get; set; }
        public string? Group { get; set; }
        public int GroupOrder { get; set; }
    }

    private sealed class OptionRow
    {
        public int Id { get; set; }
        public int RuleId { get; set; }
        public string ApiId { get; set; } = "";
        public string Name { get; set; } = "";
        public decimal Extra { get; set; }
        public bool IsDefault { get; set; }
    }

    public async Task<IReadOnlyList<CategoryDto>> CategoriesAsync(CancellationToken ct) =>
        (await QueryAsync<CategoryRow>("select categoria_id as Id, nombre_categoria as Name from categoria_dulceria order by nombre_categoria", null, ct))
        .Select(c => new CategoryDto(c.Id.ToString(), c.Name)).ToList();

    public Task<bool> CategoryNameTakenAsync(string name, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from categoria_dulceria where lower(nombre_categoria) = lower(@name))", new { name }, ct);

    public Task<int> InsertCategoryAsync(string name, CancellationToken ct) =>
        ScalarAsync<int>("insert into categoria_dulceria (nombre_categoria) values (@name) returning categoria_id", new { name }, ct);

    public Task<bool> CategoryExistsAsync(int categoryId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from categoria_dulceria where categoria_id = @categoryId)", new { categoryId }, ct);

    public async Task<IReadOnlyList<ProductRecord>> ProductsAsync(int? productId, CancellationToken ct)
    {
        var args = new { productId };
        var products = await QueryAsync<ProductRow>($"""
            select p.producto_id as Id, p.{Version} as Version, p.api_id as ApiId, p.nombre_producto as Name, p.descripcion as Description,
                   p.imagen_url as ImageUrl, p.categoria_id as CategoryId, c.nombre_categoria as CategoryName, p.estructura as Structure,
                   (select count(distinct cc.complejo_id)::int from detalle_catalogo d
                    join catalogo_complejo cc on cc.catalogo_id = d.catalogo_id where d.producto_id = p.producto_id) as ComplexCount
            from producto_dulceria p
            join categoria_dulceria c on c.categoria_id = p.categoria_id
            where @productId::int is null or p.producto_id = @productId
            order by c.nombre_categoria, p.nombre_producto, p.producto_id
            """, args, ct);
        var rules = await QueryAsync<RuleRow>("""
            select regla_id as Id, producto_id as ProductId, titulo_regla as Title, tipo_modificador as Kind, min_items as Min, max_items as Max,
                   grupo_titulo as "Group", coalesce(grupo_orden, 0) as GroupOrder
            from modificador_regla where @productId::int is null or producto_id = @productId
            order by producto_id, grupo_orden nulls last, regla_id
            """, args, ct);
        var options = await QueryAsync<OptionRow>("""
            select o.opcion_id as Id, o.regla_id as RuleId, o.api_id_opcion as ApiId, o.nombre_opcion as Name,
                   o.precio_adicional as Extra, coalesce(o.es_default, false) as IsDefault
            from modificador_opcion o
            join modificador_regla r on r.regla_id = o.regla_id
            where @productId::int is null or r.producto_id = @productId
            order by o.regla_id, o.opcion_id
            """, args, ct);

        var optionsByRule = options.ToLookup(o => o.RuleId);
        var rulesByProduct = rules.ToLookup(r => r.ProductId);
        return products.Select(p => new ProductRecord(
            p.Id, p.Version, p.ApiId, p.Name, p.Description, p.ImageUrl, p.CategoryId, p.CategoryName, p.Structure, p.ComplexCount,
            rulesByProduct[p.Id].Select(r => new RuleRecord(r.Id, r.Title, r.Kind, r.Min, r.Max,
                optionsByRule[r.Id].Select(o => new OptionRecord(o.Id, o.ApiId, o.Name, o.Extra, o.IsDefault)).ToList(), r.Group, r.GroupOrder)).ToList()))
            .ToList();
    }

    public Task<long?> LockProductAsync(int productId, CancellationToken ct) => LockRowAsync("producto_dulceria", "producto_id", productId, ct);

    public Task<bool> ProductNameTakenAsync(string name, int? exceptProductId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from producto_dulceria where lower(nombre_producto) = lower(@name) and producto_id is distinct from @exceptProductId)",
            new { name, exceptProductId }, ct);

    public Task<bool> ApiIdTakenAsync(string apiId, int? exceptProductId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from producto_dulceria where api_id = @apiId and producto_id is distinct from @exceptProductId)",
            new { apiId, exceptProductId }, ct);

    public Task<int> InsertProductAsync(ProductWrite p, CancellationToken ct) =>
        ScalarAsync<int>("""
            insert into producto_dulceria (api_id, nombre_producto, descripcion, imagen_url, categoria_id, estructura)
            values (@ApiId, @Name, @Description, @ImageUrl, @CategoryId, @Structure) returning producto_id
            """, p, ct);

    public Task UpdateProductAsync(int productId, ProductWrite p, CancellationToken ct) =>
        ExecuteAsync("""
            update producto_dulceria set api_id = @ApiId, nombre_producto = @Name, descripcion = @Description, imagen_url = @ImageUrl,
                   categoria_id = @CategoryId, estructura = @Structure
            where producto_id = @productId
            """, new { productId, p.ApiId, p.Name, p.Description, p.ImageUrl, p.CategoryId, p.Structure }, ct);

    public Task DeleteRulesExceptAsync(int productId, IReadOnlyList<int> keepRuleIds, CancellationToken ct) =>
        ExecuteAsync("delete from modificador_regla where producto_id = @productId and regla_id <> all(@keep)",
            new { productId, keep = keepRuleIds.ToArray() }, ct);

    public Task<int> UpsertRuleAsync(int productId, RuleWrite r, CancellationToken ct) => r.Id is { } ruleId
        ? ScalarAsync<int>("""
            update modificador_regla set titulo_regla = @Title, tipo_modificador = @Kind, min_items = @Min, max_items = @Max,
                   grupo_titulo = @Group, grupo_orden = @GroupOrder
            where regla_id = @ruleId and producto_id = @productId returning regla_id
            """, new { ruleId, productId, r.Title, r.Kind, r.Min, r.Max, r.Group, r.GroupOrder }, ct)
        : ScalarAsync<int>("""
            insert into modificador_regla (producto_id, titulo_regla, tipo_modificador, min_items, max_items, grupo_titulo, grupo_orden)
            values (@productId, @Title, @Kind, @Min, @Max, @Group, @GroupOrder) returning regla_id
            """, new { productId, r.Title, r.Kind, r.Min, r.Max, r.Group, r.GroupOrder }, ct);

    public Task DeleteOptionsExceptAsync(int ruleId, IReadOnlyList<int> keepOptionIds, CancellationToken ct) =>
        ExecuteAsync("delete from modificador_opcion where regla_id = @ruleId and opcion_id <> all(@keep)",
            new { ruleId, keep = keepOptionIds.ToArray() }, ct);

    public Task<int> UpsertOptionAsync(int ruleId, OptionWrite o, CancellationToken ct) => o.Id is { } optionId
        ? ScalarAsync<int>("""
            update modificador_opcion set api_id_opcion = @ApiId, nombre_opcion = @Name, precio_adicional = @Extra, es_default = @IsDefault
            where opcion_id = @optionId and regla_id = @ruleId returning opcion_id
            """, new { optionId, ruleId, o.ApiId, o.Name, o.Extra, o.IsDefault }, ct)
        : ScalarAsync<int>("""
            insert into modificador_opcion (regla_id, api_id_opcion, nombre_opcion, precio_adicional, es_default)
            values (@ruleId, @ApiId, @Name, @Extra, @IsDefault) returning opcion_id
            """, new { ruleId, o.ApiId, o.Name, o.Extra, o.IsDefault }, ct);
}

public sealed class CatalogRepository(DbSession db) : Repository(db), ICatalogRepository
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private sealed class EntryRow
    {
        public int DetailId { get; set; }
        public long Version { get; set; }
        public int ProductId { get; set; }
        public decimal Price { get; set; }
        public bool Available { get; set; }
        public string SettingsJson { get; set; } = "[]";
    }

    private sealed record SettingJson(int OptionId, bool Active, decimal Extra);

    private sealed class ProductCatalogRow
    {
        public int CatalogId { get; set; }
        public int[] Listed { get; set; } = [];
    }

    private sealed class HistoryRow
    {
        public int Id { get; set; }
        public string ProductName { get; set; } = "";
        public decimal Previous { get; set; }
        public decimal Current { get; set; }
        public DateTime ChangedAt { get; set; }
    }

    public Task<bool> ComplexExistsAsync(int complexId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from complejo where complejo_id = @complexId)", new { complexId }, ct);

    public async Task<int?> CatalogIdAsync(int complexId, bool createIfMissing, CancellationToken ct)
    {
        var id = await SingleOrDefaultAsync<int?>("select min(catalogo_id) from catalogo_complejo where complejo_id = @complexId", new { complexId }, ct);
        if (id is not null || !createIfMissing) return id;
        return await ScalarAsync<int>(
            "insert into catalogo_complejo (catalogo_nombre, complejo_id) values ('Catálogo general', @complexId) returning catalogo_id", new { complexId }, ct);
    }

    public async Task<IReadOnlyList<CatalogEntryRecord>> EntriesAsync(int catalogId, int? productId, CancellationToken ct) =>
        (await QueryAsync<EntryRow>($"""
            select d.detalle_id as DetailId, d.{Version} as Version, d.producto_id as ProductId, d.precio_actual as Price,
                   d.disponibilidad as Available,
                   coalesce((select json_agg(json_build_object('optionId', dm.opcion_id, 'active', dm.activo, 'extra', dm.precio_extra))
                             from disponibilidad_modificador dm
                             join modificador_opcion o on o.opcion_id = dm.opcion_id
                             join modificador_regla r on r.regla_id = o.regla_id
                             where dm.catalogo_id = d.catalogo_id and r.producto_id = d.producto_id), '[]')::text as SettingsJson
            from detalle_catalogo d
            where d.catalogo_id = @catalogId and (@productId::int is null or d.producto_id = @productId)
            order by d.detalle_id
            """, new { catalogId, productId }, ct))
        .Select(e => new CatalogEntryRecord(e.DetailId, e.Version, e.ProductId, e.Price, e.Available,
            (JsonSerializer.Deserialize<List<SettingJson>>(e.SettingsJson, Json) ?? [])
                .Select(s => new OptionSettingRecord(s.OptionId, s.Active, s.Extra)).ToList()))
        .ToList();

    public async Task<IReadOnlyList<ProductCatalogRecord>> ProductCatalogsAsync(int productId, CancellationToken ct) =>
        (await QueryAsync<ProductCatalogRow>("""
            select d.catalogo_id as CatalogId,
                   coalesce(array_agg(dm.opcion_id) filter (where dm.opcion_id is not null), '{}') as Listed
            from detalle_catalogo d
            left join disponibilidad_modificador dm on dm.catalogo_id = d.catalogo_id and dm.opcion_id in (
                select o.opcion_id from modificador_opcion o join modificador_regla r on r.regla_id = o.regla_id where r.producto_id = @productId)
            where d.producto_id = @productId
            group by d.catalogo_id
            order by d.catalogo_id
            """, new { productId }, ct))
        .Select(r => new ProductCatalogRecord(r.CatalogId, r.Listed.ToHashSet())).ToList();

    public Task<long?> LockEntryAsync(int detailId, CancellationToken ct) => LockRowAsync("detalle_catalogo", "detalle_id", detailId, ct);

    public Task<int> InsertEntryAsync(int catalogId, int productId, decimal price, bool available, CancellationToken ct) =>
        ScalarAsync<int>("""
            insert into detalle_catalogo (catalogo_id, producto_id, precio_actual, disponibilidad)
            values (@catalogId, @productId, @price, @available) returning detalle_id
            """, new { catalogId, productId, price, available }, ct);

    public Task UpdateEntryAsync(int detailId, decimal price, bool available, CancellationToken ct) =>
        ExecuteAsync("update detalle_catalogo set precio_actual = @price, disponibilidad = @available where detalle_id = @detailId",
            new { detailId, price, available }, ct);

    public Task SetAvailabilityAsync(int detailId, bool available, CancellationToken ct) =>
        ExecuteAsync("update detalle_catalogo set disponibilidad = @available where detalle_id = @detailId", new { detailId, available }, ct);

    public Task UpsertOptionSettingsAsync(int catalogId, IReadOnlyList<OptionSettingRecord> settings, CancellationToken ct) =>
        settings.Count == 0 ? Task.CompletedTask : ExecuteAsync("""
            insert into disponibilidad_modificador (opcion_id, catalogo_id, activo, precio_extra, actualizado_en)
            select opcion, @catalogId, activo, extra, now() from unnest(@options, @actives, @extras) as t(opcion, activo, extra)
            on conflict (opcion_id, catalogo_id) do update
                set activo = excluded.activo, precio_extra = excluded.precio_extra, actualizado_en = now()
            """,
            new
            {
                catalogId,
                options = settings.Select(s => s.OptionId).ToArray(),
                actives = settings.Select(s => s.Active).ToArray(),
                extras = settings.Select(s => s.Extra).ToArray()
            }, ct);

    public Task RemoveOptionSettingsAsync(int catalogId, IReadOnlyList<int> optionIds, CancellationToken ct) =>
        optionIds.Count == 0 ? Task.CompletedTask : ExecuteAsync(
            "delete from disponibilidad_modificador where catalogo_id = @catalogId and opcion_id = any(@optionIds)",
            new { catalogId, optionIds = optionIds.ToArray() }, ct);

    public async Task DeleteEntryAsync(int detailId, int catalogId, IReadOnlyList<int> optionIds, CancellationToken ct)
    {
        await RemoveOptionSettingsAsync(catalogId, optionIds, ct);
        await ExecuteAsync("delete from detalle_catalogo where detalle_id = @detailId", new { detailId }, ct);
    }

    public async Task<IReadOnlyList<PriceChangeRecord>> PriceHistoryAsync(int complexId, int limit, CancellationToken ct) =>
        (await QueryAsync<HistoryRow>("""
            select h.historial_id as Id, p.nombre_producto as ProductName, h.precio_anterior as Previous, h.precio_nuevo as Current,
                   h.fecha_cambio as ChangedAt
            from historial_producto h
            join detalle_catalogo d on d.detalle_id = h.detalle_id
            join catalogo_complejo c on c.catalogo_id = d.catalogo_id
            join producto_dulceria p on p.producto_id = d.producto_id
            where c.complejo_id = @complexId
            order by h.fecha_cambio desc, h.historial_id desc
            limit @limit
            """, new { complexId, limit }, ct))
        .Select(h => new PriceChangeRecord(h.Id, h.ProductName, h.Previous, h.Current, h.ChangedAt)).ToList();
}
