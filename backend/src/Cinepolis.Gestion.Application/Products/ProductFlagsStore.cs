using Cinepolis.Gestion.Application.Abstractions;

namespace Cinepolis.Gestion.Application.Products;

/// <summary>
/// Datos de producto que la BD todavía no tiene (<c>docs/pendientes-bd.md</c>, puntos 3 y 4):
/// si exige folio de boleto (<c>producto_dulceria.requiere_folio</c>) y qué reglas permiten mitades
/// (<c>modificador_regla.permite_mitades</c>).
/// </summary>
public sealed class ProductFlagsStore(IDocumentStore documents)
{
    private const string Key = "product-flags";

    public sealed record Flags(bool RequiresTicketCode, IReadOnlyList<int> SplitRuleIds)
    {
        public static readonly Flags Default = new(false, []);
    }

    public async Task<IReadOnlyDictionary<int, Flags>> AllAsync(CancellationToken ct)
    {
        var document = await documents.GetAsync<Dictionary<string, Flags>>(Key, ct);
        return (document?.Value ?? []).ToDictionary(pair => int.Parse(pair.Key), pair => pair.Value);
    }

    public Task SetAsync(int productId, Flags flags, CancellationToken ct) =>
        documents.MutateAsync<Dictionary<string, Flags>>(Key, current =>
        {
            var map = current ?? [];
            map[productId.ToString()] = flags;
            return map;
        }, ct);
}
