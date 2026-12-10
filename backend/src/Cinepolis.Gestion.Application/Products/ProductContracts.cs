using Cinepolis.Gestion.Application.Common;

namespace Cinepolis.Gestion.Application.Products;

public sealed record CategoryDto(string Id, string Name);
public sealed record CategoryInput(string? Name);

public sealed record OptionDto(string Id, string? ApiId, string Name, MoneyDto Extra, bool IsDefault);
/// <summary>Group y GroupOrder: componente del combo (<c>grupo_titulo</c>, <c>grupo_orden</c>), por ejemplo «Selecciona tu bebida».</summary>
public sealed record RuleDto(string Id, string Title, string Kind, int Min, int Max, IReadOnlyList<OptionDto> Options, string? Group, int GroupOrder);

public sealed record ProductDto(
    string Id, long Version, string? ApiId, string Name, string Description, string? ImageUrl, CategoryDto Category, string Structure,
    IReadOnlyList<RuleDto> Rules, int ComplexCount);

public sealed record OptionInput(string? Id, string? ApiId, string? Name, MoneyInput? Extra, bool? IsDefault);
public sealed record RuleInput(string? Id, string? Title, string? Kind, int? Min, int? Max, IReadOnlyList<OptionInput>? Options, string? Group = null, int? GroupOrder = null);

/// <param name="SellNewInComplexes">Al editar: pone a la venta las opciones nuevas en los complejos que ya tienen el producto en su menú.</param>
public sealed record ProductInput(
    long? Version, string? ApiId, string? Name, string? Description, string? ImageUrl, string? CategoryId, string? Structure,
    IReadOnlyList<RuleInput>? Rules, bool? SellNewInComplexes = null);

public sealed record OptionSettingDto(string OptionId, bool Active, MoneyDto Extra);
public sealed record CatalogEntryDto(string ComplexId, long Version, ProductDto Product, MoneyDto Price, bool Available, IReadOnlyList<OptionSettingDto> OptionSettings);

public sealed record OptionSettingInput(string? OptionId, bool? Active, MoneyInput? Extra);
public sealed record CatalogEntryInput(long? Version, MoneyInput? Price, bool? Available, IReadOnlyList<OptionSettingInput>? OptionSettings);
public sealed record AvailabilityInput(long? Version, bool? Available);

public sealed record PriceChangeDto(string Id, string ProductName, MoneyDto Previous, MoneyDto Current, string ChangedAt);

/* Registros de la base de datos */

public sealed record OptionRecord(int Id, string ApiId, string Name, decimal Extra, bool IsDefault);
public sealed record RuleRecord(int Id, string Title, string Kind, int Min, int Max, IReadOnlyList<OptionRecord> Options, string? Group = null, int GroupOrder = 0);
public sealed record ProductRecord(
    int Id, long Version, string ApiId, string Name, string? Description, string? ImageUrl, int CategoryId, string CategoryName,
    string Structure, int ComplexCount, IReadOnlyList<RuleRecord> Rules);

public sealed record ProductWrite(string ApiId, string Name, string? Description, string? ImageUrl, int CategoryId, string Structure);
public sealed record RuleWrite(int? Id, string Title, string Kind, int Min, int Max, string? Group, int GroupOrder);
public sealed record OptionWrite(int? Id, string ApiId, string Name, decimal Extra, bool IsDefault);

public sealed record OptionSettingRecord(int OptionId, bool Active, decimal Extra);
/// <summary>Menú de un complejo que tiene el producto, con las opciones que tienen renglón en él (activas o agotadas).</summary>
public sealed record ProductCatalogRecord(int CatalogId, IReadOnlySet<int> ListedOptionIds);
public sealed record CatalogEntryRecord(int DetailId, long Version, int ProductId, decimal Price, bool Available, IReadOnlyList<OptionSettingRecord> Settings);
public sealed record PriceChangeRecord(int Id, string ProductName, decimal Previous, decimal Current, DateTime ChangedAt);

public interface IProductRepository
{
    Task<IReadOnlyList<CategoryDto>> CategoriesAsync(CancellationToken ct);
    Task<bool> CategoryNameTakenAsync(string name, CancellationToken ct);
    Task<int> InsertCategoryAsync(string name, CancellationToken ct);
    Task<bool> CategoryExistsAsync(int categoryId, CancellationToken ct);

    Task<IReadOnlyList<ProductRecord>> ProductsAsync(int? productId, CancellationToken ct);
    Task<long?> LockProductAsync(int productId, CancellationToken ct);
    Task<bool> ProductNameTakenAsync(string name, int? exceptProductId, CancellationToken ct);
    Task<bool> ApiIdTakenAsync(string apiId, int? exceptProductId, CancellationToken ct);
    Task<int> InsertProductAsync(ProductWrite product, CancellationToken ct);
    Task UpdateProductAsync(int productId, ProductWrite product, CancellationToken ct);
    /// <summary>Borra las reglas del producto que ya no vienen (y sus opciones).</summary>
    Task DeleteRulesExceptAsync(int productId, IReadOnlyList<int> keepRuleIds, CancellationToken ct);
    Task<int> UpsertRuleAsync(int productId, RuleWrite rule, CancellationToken ct);
    Task DeleteOptionsExceptAsync(int ruleId, IReadOnlyList<int> keepOptionIds, CancellationToken ct);
    Task<int> UpsertOptionAsync(int ruleId, OptionWrite option, CancellationToken ct);
}

public interface ICatalogRepository
{
    Task<bool> ComplexExistsAsync(int complexId, CancellationToken ct);
    /// <summary>Catálogo vigente del complejo (el primero). Si no hay y se pide, se crea.</summary>
    Task<int?> CatalogIdAsync(int complexId, bool createIfMissing, CancellationToken ct);
    Task<IReadOnlyList<CatalogEntryRecord>> EntriesAsync(int catalogId, int? productId, CancellationToken ct);
    /// <summary>Todos los menús (de cualquier complejo) que tienen el producto.</summary>
    Task<IReadOnlyList<ProductCatalogRecord>> ProductCatalogsAsync(int productId, CancellationToken ct);
    Task<long?> LockEntryAsync(int detailId, CancellationToken ct);
    Task<int> InsertEntryAsync(int catalogId, int productId, decimal price, bool available, CancellationToken ct);
    Task UpdateEntryAsync(int detailId, decimal price, bool available, CancellationToken ct);
    Task SetAvailabilityAsync(int detailId, bool available, CancellationToken ct);
    Task UpsertOptionSettingsAsync(int catalogId, IReadOnlyList<OptionSettingRecord> settings, CancellationToken ct);
    /// <summary>Quita las opciones del menú del complejo: sin renglón, el sitio no las muestra.</summary>
    Task RemoveOptionSettingsAsync(int catalogId, IReadOnlyList<int> optionIds, CancellationToken ct);
    Task DeleteEntryAsync(int detailId, int catalogId, IReadOnlyList<int> optionIds, CancellationToken ct);
    Task<IReadOnlyList<PriceChangeRecord>> PriceHistoryAsync(int complexId, int limit, CancellationToken ct);
}
