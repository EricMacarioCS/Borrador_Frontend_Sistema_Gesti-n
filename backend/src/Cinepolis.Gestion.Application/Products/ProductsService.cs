using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Application.Products;

/// <summary>Conversión de productos al contrato, compartida por productos y catálogos.</summary>
public static class ProductMapper
{
    public static ProductDto ToDto(ProductRecord p) => new(
        p.Id.ToString(), p.Version, p.ApiId, p.Name, p.Description ?? "", p.ImageUrl,
        new CategoryDto(p.CategoryId.ToString(), p.CategoryName), Codes.ProductStructures.ToCode(p.Structure, "simple"),
        p.Rules.Select(r => new RuleDto(
            r.Id.ToString(), r.Title, Codes.ModifierKinds.ToCode(r.Kind, "choice"), r.Min, Math.Max(r.Max, 1),
            r.Options.Select(o => new OptionDto(o.Id.ToString(), o.ApiId, o.Name, MoneyDto.FromPesos(o.Extra), o.IsDefault)).ToList(),
            r.Group, r.GroupOrder)).ToList(),
        p.ComplexCount);
}

/// <summary>Productos de dulcería de toda la cadena, con sus reglas de personalización.</summary>
public sealed class ProductsService(
    IProductRepository products, ICatalogRepository catalogs, ICurrentUser user, IAuditLog audit, IUnitOfWork unitOfWork)
{
    private const string ChainOnly = "Solo el administrador define los productos y sus categorías.";

    public async Task<ListDto<CategoryDto>> ListCategoriesAsync(CancellationToken ct) => ListDto.Of(await products.CategoriesAsync(ct));

    public async Task<CategoryDto> CreateCategoryAsync(CategoryInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        var name = Input.Text(input.Name, "el nombre", "name", 100);
        var id = await unitOfWork.InTransactionAsync(async token =>
        {
            if (await products.CategoryNameTakenAsync(name, token)) throw Fail.Duplicate("Esa categoría ya existe.");
            var id = await products.InsertCategoryAsync(name, token);
            await audit.RecordAsync("Dulcería", $"Creó la categoría {name}.", "categoria_dulceria", id.ToString(), AuditAction.Insert, token);
            return id;
        }, ct);
        return new CategoryDto(id.ToString(), name);
    }

    public async Task<ListDto<ProductDto>> ListAsync(CancellationToken ct) =>
        ListDto.Of((await products.ProductsAsync(null, ct)).Select(ProductMapper.ToDto));

    public async Task<ProductDto> SaveAsync(string? routeId, ProductInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        int? id = routeId is null ? null : Input.RouteId(routeId);
        var name = Input.Text(input.Name, "el nombre", "name", 150);
        var categoryId = Input.BodyId(input.CategoryId, "La categoría", "categoryId");
        if (!Codes.ProductStructures.IsKnownCode(input.Structure)) throw Fail.Validation("Estructura desconocida.", "structure");
        var rules = ReadRules(Input.List(input.Rules, "rules"));
        if (input.Structure == "simple" && rules.Count > 0)
            throw Fail.Validation("Un producto simple no tiene opciones. Cámbialo a configurable o combo.", "structure");
        if (input.Structure != "simple" && rules.Count == 0) throw Fail.Validation("Agrega al menos una regla de personalización.", "rules");

        var savedId = await unitOfWork.InTransactionAsync(async token =>
        {
            ProductRecord? existing = null;
            if (id is { } existingId)
            {
                var version = Input.Version(input.Version);
                var current = await products.LockProductAsync(existingId, token) ?? throw Fail.NotFound();
                if (current != version) throw Fail.VersionConflict(current);
                existing = (await products.ProductsAsync(existingId, token)).Single();
            }
            // Hay nombres repetidos en los datos actuales: solo se revisa al crear o al cambiar el nombre.
            if ((existing is null || !string.Equals(existing.Name, name, StringComparison.OrdinalIgnoreCase)) &&
                await products.ProductNameTakenAsync(name, id, token))
                throw Fail.Duplicate("Ya existe un producto con ese nombre.");
            if (!await products.CategoryExistsAsync(categoryId, token)) throw Fail.Validation("La categoría no existe.", "categoryId");

            var apiId = await ApiIdAsync(input.ApiId, name, existing, token);
            var write = new ProductWrite(apiId, name, Input.NullableText(input.Description, "la descripción", "description", 2000),
                Input.NullableText(input.ImageUrl, "la imagen", "imageUrl", 500), categoryId,
                Codes.ProductStructures.ToDb(input.Structure, "structure", existing?.Structure));

            var productId = existing?.Id ?? await products.InsertProductAsync(write, token);
            if (existing is not null) await products.UpdateProductAsync(productId, write, token);
            await SaveRulesAsync(productId, input.Structure!, rules, existing, token);
            await audit.RecordAsync("Dulcería", $"{(existing is null ? "Creó" : "Actualizó")} el producto {name}.", "producto_dulceria",
                productId.ToString(), existing is null ? AuditAction.Insert : AuditAction.Update, token);
            if (existing is not null && input.SellNewInComplexes == true)
            {
                var (options, complexes) = await SellNewOptionsAsync(existing, productId, token);
                if (complexes > 0)
                    await audit.RecordAsync("Dulcería",
                        $"Puso a la venta {Count(options, "opción nueva", "opciones nuevas")} de {name} en {Count(complexes, "complejo", "complejos")}.",
                        "producto_dulceria", productId.ToString(), AuditAction.Update, token);
            }
            return productId;
        }, ct);

        return ProductMapper.ToDto((await products.ProductsAsync(savedId, ct)).Single());
    }

    private sealed record ParsedRule(int? Id, string Title, string Kind, int Min, int Max, IReadOnlyList<ParsedOption> Options, string? Group, int? GroupOrder);
    private sealed record ParsedOption(int? Id, string? ApiId, string Name, long ExtraCents, bool IsDefault);

    private static List<ParsedRule> ReadRules(IReadOnlyList<RuleInput> input) => input.Select(r =>
    {
        var title = Input.Text(r.Title, "el título de cada regla", "rules", 150);
        var min = Input.Integer(r.Min, $"{title}: mínimo", "rules", 0, 20);
        var max = Input.Integer(r.Max, $"{title}: máximo", "rules", 1, 20);
        if (min > max) throw Fail.Validation($"{title}: el mínimo no puede ser mayor que el máximo.", "rules");
        var options = Input.List(r.Options, "rules").Select(o => new ParsedOption(
            ExistingId(o.Id),
            Input.NullableText(o.ApiId, "el ID de Vista", "rules", 50),
            Input.Text(o.Name, "el nombre de cada opción", "rules", 100),
            MoneyInput.Read(o.Extra, $"{title}: precio adicional", "rules"),
            o.IsDefault == true)).ToList();
        if (options.Count == 0) throw Fail.Validation($"{title}: agrega al menos una opción.", "rules");
        if (min > options.Count) throw Fail.Validation($"{title}: pide más opciones de las que existen.", "rules");
        var kind = Codes.ModifierKinds.IsKnownCode(r.Kind) ? r.Kind! : "choice";
        var group = Input.NullableText(r.Group, $"{title}: el componente", "rules", 150);
        int? groupOrder = r.GroupOrder is null ? null : Input.Integer(r.GroupOrder, $"{title}: orden del componente", "rules", 0, 99);
        return new ParsedRule(ExistingId(r.Id), title, kind, min, Math.Min(max, options.Count), options, group, groupOrder);
    }).ToList();

    /// <summary>Los IDs que empiezan con <c>tmp-</c> son registros nuevos.</summary>
    private static int? ExistingId(string? id) => id is null || id.StartsWith("tmp-", StringComparison.Ordinal) ? null : Input.BodyId(id, "La regla u opción", "rules");

    private async Task SaveRulesAsync(int productId, string structure, List<ParsedRule> rules, ProductRecord? existing, CancellationToken ct)
    {
        var known = existing?.Rules.ToDictionary(r => r.Id) ?? [];
        var knownOptions = existing?.Rules.SelectMany(r => r.Options).Select(o => o.Id).ToHashSet() ?? [];
        if (rules.Any(r => r.Id is { } ruleId && !known.ContainsKey(ruleId)) ||
            rules.SelectMany(r => r.Options).Any(o => o.Id is { } optionId && !knownOptions.Contains(optionId)))
            throw Fail.Validation("Una regla u opción no pertenece a este producto.", "rules");

        // Si no viene el componente, se conserva el que ya tenía la regla (un cliente viejo no lo borra).
        var writes = rules.Select(rule =>
        {
            var current = rule.Id is { } existingId ? known[existingId] : null;
            return new RuleWrite(rule.Id, rule.Title, Codes.ModifierKinds.ToDb(rule.Kind, "rules", current?.Kind), rule.Min, rule.Max,
                rule.Group ?? current?.Group, rule.GroupOrder ?? current?.GroupOrder ?? (structure == "combo" ? 1 : 0));
        }).ToList();
        if (structure == "combo" && writes.Any(w => w.Group is null))
            throw Fail.Validation("En un combo cada regla va dentro de un componente con nombre (por ejemplo, «Selecciona tu bebida»).", "rules");
        // Misma llave que uq_regla_prod_grupo_titulo_tipo_orden: se revisa antes para dar un mensaje claro.
        var repeated = writes.GroupBy(w => (w.Group, w.GroupOrder, w.Title, w.Kind)).FirstOrDefault(g => g.Count() > 1);
        if (repeated is not null)
            throw Fail.Validation(repeated.Key.Group is { } g
                ? $"En «{g}» hay dos reglas «{repeated.Key.Title}» del mismo tipo. Cambia el título o el tipo de una."
                : $"Hay dos reglas «{repeated.Key.Title}» del mismo tipo. Cambia el título o el tipo de una.", "rules");

        await products.DeleteRulesExceptAsync(productId, rules.Where(r => r.Id is not null).Select(r => r.Id!.Value).ToList(), ct);
        foreach (var (rule, write) in rules.Zip(writes))
        {
            var ruleId = await products.UpsertRuleAsync(productId, write, ct);

            await products.DeleteOptionsExceptAsync(ruleId, rule.Options.Where(o => o.Id is not null).Select(o => o.Id!.Value).ToList(), ct);
            var currentOptions = rule.Id is { } id ? known[id].Options.ToDictionary(o => o.Id) : [];
            var usedApiIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var option in rule.Options)
            {
                // api_id_opcion es obligatorio y único por regla: si no viene, se conserva el actual o se genera uno.
                var apiId = option.ApiId
                    ?? (option.Id is { } optionId && currentOptions.TryGetValue(optionId, out var old) ? old.ApiId : null)
                    ?? Slug.From(option.Name, 40);
                var unique = apiId;
                for (var n = 2; !usedApiIds.Add(unique); n++) unique = $"{apiId}-{n}";
                await products.UpsertOptionAsync(ruleId, new OptionWrite(option.Id, unique, option.Name, Money.ToPesos(option.ExtraCents), option.IsDefault), ct);
            }
        }
    }

    /// <summary>
    /// Pone a la venta (renglón activo con el adicional de la cadena) las opciones nuevas en los menús que ya tienen el producto.
    /// Para no revivir lo que un complejo quitó a propósito: una opción nueva de una regla que ya existía solo entra donde esa
    /// regla está en el menú; una regla nueva, donde su componente lo está, o en todos si el componente también es nuevo.
    /// Devuelve cuántas opciones nuevas había y en cuántos complejos entró al menos una.
    /// </summary>
    private async Task<(int Options, int Complexes)> SellNewOptionsAsync(ProductRecord before, int productId, CancellationToken ct)
    {
        var after = (await products.ProductsAsync(productId, ct)).Single();
        var oldOptions = before.Rules.SelectMany(r => r.Options).Select(o => o.Id).ToHashSet();
        var oldRules = after.Rules.Where(r => before.Rules.Any(b => b.Id == r.Id)).ToList();
        var fresh = after.Rules.SelectMany(r => r.Options.Where(o => !oldOptions.Contains(o.Id)).Select(o => (Rule: r, Option: o))).ToList();
        if (fresh.Count == 0) return (0, 0);

        static (string, int) Component(RuleRecord r) => ((r.Group ?? "").Trim(), r.GroupOrder);
        var complexes = 0;
        foreach (var menu in await catalogs.ProductCatalogsAsync(productId, ct))
        {
            bool Listed(RuleRecord r) => r.Options.Any(o => menu.ListedOptionIds.Contains(o.Id));
            bool Sells(RuleRecord r)
            {
                if (oldRules.Contains(r)) return Listed(r);
                var siblings = oldRules.Where(o => Component(o) == Component(r)).ToList();
                return siblings.Count == 0 || siblings.Any(Listed);
            }
            var settings = fresh.Where(f => Sells(f.Rule)).Select(f => new OptionSettingRecord(f.Option.Id, true, f.Option.Extra)).ToList();
            if (settings.Count == 0) continue;
            await catalogs.UpsertOptionSettingsAsync(menu.CatalogId, settings, ct);
            complexes++;
        }
        return (fresh.Count, complexes);
    }

    private static string Count(int n, string one, string many) => $"{n} {(n == 1 ? one : many)}";

    private async Task<string> ApiIdAsync(string? requested, string name, ProductRecord? existing, CancellationToken ct)
    {
        var apiId = Input.NullableText(requested, "el ID de Vista", "apiId", 50) ?? existing?.ApiId ?? Slug.From(name, 40);
        if (apiId == existing?.ApiId) return apiId;
        if (requested is not null && await products.ApiIdTakenAsync(apiId, existing?.Id, ct))
            throw Fail.Duplicate("Otro producto ya usa ese ID de Vista.");
        var unique = apiId;
        for (var n = 2; await products.ApiIdTakenAsync(unique, existing?.Id, ct); n++) unique = $"{apiId}-{n}";
        return unique;
    }
}
