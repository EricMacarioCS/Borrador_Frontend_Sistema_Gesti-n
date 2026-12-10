using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Application.Products;

/// <summary>
/// Catálogo de dulcería de cada complejo: precio local, opciones activas y disponibilidad manual.
/// No hay inventario: el personal marca a mano si un producto se vende.
/// </summary>
public sealed class CatalogService(
    ICatalogRepository catalogs, IProductRepository products, ICurrentUser user, IBusinessClock clock,
    IAuditLog audit, IUnitOfWork unitOfWork)
{
    public async Task<ListDto<CatalogEntryDto>> ListAsync(string complexId, CancellationToken ct)
    {
        var id = Input.RouteId(complexId);
        user.RequireScope(id);
        if (!await catalogs.ComplexExistsAsync(id, ct)) throw Fail.NotFound();
        var catalogId = await catalogs.CatalogIdAsync(id, createIfMissing: false, ct);
        if (catalogId is null) return ListDto.Of<CatalogEntryDto>([]);
        return ListDto.Of(await ToDtoAsync(id, await catalogs.EntriesAsync(catalogId.Value, null, ct), ct));
    }

    public async Task<CatalogEntryDto> SaveAsync(string complexId, string productId, CatalogEntryInput input, CancellationToken ct)
    {
        var (complex, productKey) = (Input.RouteId(complexId), Input.RouteId(productId));
        user.RequireScope(complex);
        var priceCents = MoneyInput.Read(input.Price, "El precio", "price", 1);

        var detailId = await unitOfWork.InTransactionAsync(async token =>
        {
            if (!await catalogs.ComplexExistsAsync(complex, token)) throw Fail.NotFound();
            var product = (await products.ProductsAsync(productKey, token)).SingleOrDefault() ?? throw Fail.NotFound();
            var options = product.Rules.SelectMany(r => r.Options).ToDictionary(o => o.Id);
            var settings = Input.List(input.OptionSettings, "optionSettings").Select(s =>
            {
                var optionId = int.TryParse(s.OptionId, out var parsed) && options.ContainsKey(parsed)
                    ? parsed : throw Fail.Validation("Opción desconocida.", "optionSettings");
                return new OptionSettingRecord(optionId, s.Active != false, Money.ToPesos(MoneyInput.Read(s.Extra, "Un precio adicional", "optionSettings")));
            }).DistinctBy(s => s.OptionId).ToList();

            // Qué opciones se venden lo decide el personal; si el producto ya no se puede armar, lo marca no disponible a mano.

            var catalogId = (await catalogs.CatalogIdAsync(complex, createIfMissing: true, token))!.Value;
            var entry = (await catalogs.EntriesAsync(catalogId, productKey, token)).SingleOrDefault();
            var price = Money.ToPesos(priceCents);
            var available = input.Available != false;
            int detailId;
            if (entry is not null)
            {
                var version = Input.Version(input.Version);
                var current = await catalogs.LockEntryAsync(entry.DetailId, token) ?? throw Fail.NotFound();
                if (current != version) throw Fail.VersionConflict(current);
                // El disparador trg_registrar_historial_precio guarda el cambio en historial_producto.
                await catalogs.UpdateEntryAsync(entry.DetailId, price, available, token);
                detailId = entry.DetailId;
                if (entry.Price != price)
                    await audit.RecordAsync("Dulcería", $"Cambió el precio de {product.Name} de ${entry.Price:0.00} a ${price:0.00}.", "detalle_catalogo", detailId.ToString(), AuditAction.Update, token);
                else
                    await audit.RecordAsync("Dulcería", $"Actualizó {product.Name} en el catálogo.", "detalle_catalogo", detailId.ToString(), AuditAction.Update, token);
            }
            else
            {
                detailId = await catalogs.InsertEntryAsync(catalogId, productKey, price, available, token);
                await audit.RecordAsync("Dulcería", $"Agregó {product.Name} al catálogo del complejo.", "detalle_catalogo", detailId.ToString(), AuditAction.Insert, token);
            }
            // El sitio no muestra una opción sin renglón en disponibilidad_modificador y muestra «Agotado» la de renglón
            // apagado; si toda una pregunta obligatoria queda así, el combo sale agotado. Por eso lo apagado en una
            // pregunta que sigue a la venta conserva su renglón (sale «Agotado»), y una pregunta apagada completa se
            // quita del menú (desaparece). Una opción que nunca estuvo en el menú del complejo sigue sin renglón.
            var ruleOf = product.Rules.SelectMany(r => r.Options.Select(o => (Option: o.Id, Rule: r.Id))).ToDictionary(x => x.Option, x => x.Rule);
            var selling = settings.Where(s => s.Active).Select(s => ruleOf[s.OptionId]).ToHashSet();
            var listed = (entry?.Settings ?? []).Select(s => s.OptionId).ToHashSet();
            bool Keep(OptionSettingRecord s) => s.Active || (selling.Contains(ruleOf[s.OptionId]) && listed.Contains(s.OptionId));
            await catalogs.UpsertOptionSettingsAsync(catalogId, settings.Where(Keep).ToList(), token);
            await catalogs.RemoveOptionSettingsAsync(catalogId, settings.Where(s => !Keep(s)).Select(s => s.OptionId).ToList(), token);
            return detailId;
        }, ct);
        return await GetAsync(complex, productKey, ct);
    }

    public async Task DeleteAsync(string complexId, string productId, long? version, CancellationToken ct)
    {
        var (complex, productKey) = (Input.RouteId(complexId), Input.RouteId(productId));
        user.RequireScope(complex);
        var expected = Input.Version(version);
        await unitOfWork.InTransactionAsync(async token =>
        {
            var catalogId = await catalogs.CatalogIdAsync(complex, createIfMissing: false, token) ?? throw Fail.NotFound();
            var entry = (await catalogs.EntriesAsync(catalogId, productKey, token)).SingleOrDefault() ?? throw Fail.NotFound();
            var current = await catalogs.LockEntryAsync(entry.DetailId, token) ?? throw Fail.NotFound();
            if (current != expected) throw Fail.VersionConflict(current);
            var product = (await products.ProductsAsync(productKey, token)).Single();
            await catalogs.DeleteEntryAsync(entry.DetailId, catalogId, product.Rules.SelectMany(r => r.Options).Select(o => o.Id).ToList(), token);
            await audit.RecordAsync("Dulcería", $"Quitó {product.Name} del catálogo del complejo.", "detalle_catalogo", entry.DetailId.ToString(), AuditAction.Delete, token);
            return true;
        }, ct);
    }

    public async Task<CatalogEntryDto> SetAvailabilityAsync(string complexId, string productId, AvailabilityInput input, CancellationToken ct)
    {
        var (complex, productKey) = (Input.RouteId(complexId), Input.RouteId(productId));
        user.RequireScope(complex);
        var version = Input.Version(input.Version);
        if (input.Available is not { } available) throw Fail.Validation("Indica si el producto está disponible.", "available");
        await unitOfWork.InTransactionAsync(async token =>
        {
            var catalogId = await catalogs.CatalogIdAsync(complex, createIfMissing: false, token) ?? throw Fail.NotFound();
            var entry = (await catalogs.EntriesAsync(catalogId, productKey, token)).SingleOrDefault() ?? throw Fail.NotFound();
            var current = await catalogs.LockEntryAsync(entry.DetailId, token) ?? throw Fail.NotFound();
            if (current != version) throw Fail.VersionConflict(current);
            var product = (await products.ProductsAsync(productKey, token)).Single();
            await catalogs.SetAvailabilityAsync(entry.DetailId, available, token);
            var name = product.Name;
            await audit.RecordAsync("Dulcería", $"Marcó {name} como {(available ? "disponible" : "no disponible")}.", "detalle_catalogo",
                entry.DetailId.ToString(), AuditAction.Update, token);
            return true;
        }, ct);
        return await GetAsync(complex, productKey, ct);
    }

    public async Task<ListDto<PriceChangeDto>> PriceHistoryAsync(string complexId, CancellationToken ct)
    {
        var id = Input.RouteId(complexId);
        user.RequireScope(id);
        var changes = await catalogs.PriceHistoryAsync(id, 200, ct);
        return ListDto.Of(changes.Select(c => new PriceChangeDto(c.Id.ToString(), c.ProductName,
            MoneyDto.FromPesos(c.Previous), MoneyDto.FromPesos(c.Current), clock.ToInstant(c.ChangedAt))));
    }

    private async Task<CatalogEntryDto> GetAsync(int complexId, int productId, CancellationToken ct)
    {
        var catalogId = await catalogs.CatalogIdAsync(complexId, createIfMissing: false, ct) ?? throw Fail.NotFound();
        var entries = await catalogs.EntriesAsync(catalogId, productId, ct);
        return (await ToDtoAsync(complexId, entries, ct)).Single();
    }

    private async Task<List<CatalogEntryDto>> ToDtoAsync(int complexId, IReadOnlyList<CatalogEntryRecord> entries, CancellationToken ct)
    {
        var all = (await products.ProductsAsync(entries.Count == 1 ? entries[0].ProductId : null, ct)).ToDictionary(p => p.Id);
        return entries.Where(e => all.ContainsKey(e.ProductId)).Select(entry =>
        {
            var product = all[entry.ProductId];
            var settings = entry.Settings.ToDictionary(s => s.OptionId);
            // Una opción sin renglón en disponibilidad_modificador no sale en el sitio. Su precio adicional es el de la
            // cadena, que se copia si alguien la activa. Un renglón apagado (de la importación) también cuenta como no vendida.
            var optionSettings = product.Rules.SelectMany(r => r.Options).Select(o => settings.TryGetValue(o.Id, out var s)
                ? new OptionSettingDto(o.Id.ToString(), s.Active, MoneyDto.FromPesos(s.Extra))
                : new OptionSettingDto(o.Id.ToString(), false, MoneyDto.FromPesos(o.Extra))).ToList();
            return new CatalogEntryDto(complexId.ToString(), entry.Version,
                ProductMapper.ToDto(product),
                MoneyDto.FromPesos(entry.Price), entry.Available, optionSettings);
        }).ToList();
    }
}
