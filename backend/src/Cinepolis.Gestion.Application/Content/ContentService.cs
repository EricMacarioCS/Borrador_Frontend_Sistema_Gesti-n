using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Content;

/// <param name="PromotionId">Promoción a la que lleva (<c>banner_promo.promocion_id</c>); su enlace es <c>/promociones#promo-{id}</c>.</param>
public sealed record BannerDto(
    string Id, long Version, string Title, string ImageUrl, string TargetUrl, DateOnly StartsOn, DateOnly? EndsOn, bool Active,
    bool AppliesToAll, IReadOnlyList<string> ComplexIds, string? PromotionId);

public sealed record BannerInput(
    long? Version, string? Title, string? ImageUrl, string? TargetUrl, string? StartsOn, string? EndsOn, bool? Active, bool? AppliesToAll,
    IReadOnlyList<string>? ComplexIds, string? PromotionId = null);

/// <summary>Pasa los banners de una promoción a otra (por ejemplo, a la copia al duplicar).</summary>
public sealed record BannerRelinkInput(string? FromPromotionId, string? ToPromotionId);
public sealed record BannerRelinkResult(int Moved);

public sealed record BannerRecord(
    int Id, long Version, string Title, string ImageUrl, string TargetUrl, DateOnly StartsOn, DateOnly? EndsOn, bool Active,
    bool AppliesToAll, IReadOnlyList<int> ComplexIds, int? PromotionId);

public sealed record BannerWrite(
    string Title, string ImageUrl, string TargetUrl, DateOnly StartsOn, DateOnly? EndsOn, bool Active, bool AppliesToAll, int? PromotionId);

/// <summary>Lo que hace falta de una promoción para ligarle un banner.</summary>
public sealed record LinkedPromotion(int Id, string Name, DateOnly? ValidTo);

public interface IContentRepository
{
    Task<IReadOnlyList<BannerRecord>> BannersAsync(int? bannerId, CancellationToken ct);
    Task<long?> LockBannerAsync(int bannerId, CancellationToken ct);
    Task<int> InsertBannerAsync(BannerWrite banner, CancellationToken ct);
    Task UpdateBannerAsync(int bannerId, BannerWrite banner, CancellationToken ct);
    Task ReplaceBannerComplexesAsync(int bannerId, IReadOnlyList<int> complexIds, CancellationToken ct);
    Task DeleteBannerAsync(int bannerId, CancellationToken ct);
    Task<LinkedPromotion?> PromotionAsync(int promotionId, CancellationToken ct);
    /// <summary>Cambia la promoción y el enlace de todos los banners de <paramref name="fromId"/>; devuelve cuántos.</summary>
    Task<IReadOnlyList<int>> RelinkBannersAsync(int fromId, int toId, string targetUrl, CancellationToken ct);
}

/// <summary>Banners del sitio (<c>banner_promo</c> y <c>banner_promo_complejo</c>).</summary>
public sealed class ContentService(IContentRepository content, ICurrentUser user, IBusinessClock clock, IAuditLog audit, IUnitOfWork unitOfWork)
{
    private const string ChainOnly = "Los banners son de toda la cadena: solo el administrador los modifica.";

    /// <summary>El enlace que usa la página web para bajar a la tarjeta de la promoción.</summary>
    public static string PromotionUrl(int promotionId) => $"/promociones#promo-{promotionId}";

    /// <summary>Solo rutas del sitio (/algo) o direcciones https://. Evita enlaces <c>javascript:</c> o <c>http://</c> sin cifrar.</summary>
    private static string SafeUrl(string? value, string label, string field, string display)
    {
        var url = Input.Text(value, label, field, 500);
        var ok = (url.StartsWith('/') && !url.StartsWith("//", StringComparison.Ordinal))
            || (url.StartsWith("https://", StringComparison.Ordinal) && Uri.TryCreate(url, UriKind.Absolute, out _));
        if (!ok || url.Any(char.IsWhiteSpace)) throw Fail.Validation($"{display} debe empezar con / o https:// y no llevar espacios.", field);
        return url;
    }

    public async Task<ListDto<BannerDto>> ListBannersAsync(CancellationToken ct) => ListDto.Of((await content.BannersAsync(null, ct)).Select(ToDto));

    public async Task<BannerDto> SaveBannerAsync(string? routeId, BannerInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        int? id = routeId is null ? null : Input.RouteId(routeId);
        var startsOn = ClockTime.ParseDate(input.StartsOn, "startsOn", "Inicio");
        var endsOn = ClockTime.ParseOptionalDate(input.EndsOn, "endsOn", "Fin");
        if (endsOn < startsOn) throw Fail.Validation("El banner termina antes de empezar.", "endsOn");
        var appliesToAll = input.AppliesToAll == true;
        var complexIds = appliesToAll ? [] : Input.List(input.ComplexIds, "complexIds").Select(c => Input.BodyId(c, "El complejo", "complexIds")).Distinct().ToList();
        if (!appliesToAll && complexIds.Count == 0) throw Fail.Validation("Elige los complejos o márcalo para toda la cadena.", "complexIds");
        int? promotionId = string.IsNullOrEmpty(input.PromotionId) ? null : Input.BodyId(input.PromotionId, "La promoción", "promotionId");
        // Ligado a una promoción, el enlace es siempre el de su tarjeta: la columna sigue siendo obligatoria y la web lo usa.
        var targetUrl = promotionId is { } linked ? PromotionUrl(linked) : SafeUrl(input.TargetUrl, "el enlace", "targetUrl", "El enlace");
        var write = new BannerWrite(Input.Text(input.Title, "el título", "title", 150), SafeUrl(input.ImageUrl, "la imagen", "imageUrl", "La imagen"),
            targetUrl, startsOn, endsOn, input.Active != false, appliesToAll, promotionId);

        var savedId = await unitOfWork.InTransactionAsync(async token =>
        {
            BannerRecord? existing = null;
            if (id is { } existingId)
            {
                var version = Input.Version(input.Version);
                var current = await content.LockBannerAsync(existingId, token) ?? throw Fail.NotFound();
                if (current != version) throw Fail.VersionConflict(current);
                existing = (await content.BannersAsync(existingId, token)).Single();
            }
            if (promotionId is { } pid)
            {
                var promotion = await content.PromotionAsync(pid, token) ?? throw Fail.Validation("La promoción no existe.", "promotionId");
                // Solo se exige vigente al ligarla: un banner que ya apuntaba a ella se puede seguir editando.
                if (existing?.PromotionId != pid && promotion.ValidTo < clock.Today)
                    throw Fail.Validation($"La promoción {promotion.Name} ya terminó: elige una vigente.", "promotionId");
            }
            if (existing is not null) await content.UpdateBannerAsync(existing.Id, write, token);
            var bannerId = id ?? await content.InsertBannerAsync(write, token);
            await content.ReplaceBannerComplexesAsync(bannerId, complexIds, token);
            await audit.RecordAsync("Contenido", $"{(id is null ? "Creó" : "Actualizó")} el banner {write.Title}.", "banner_promo",
                bannerId.ToString(), id is null ? AuditAction.Insert : AuditAction.Update, token);
            return bannerId;
        }, ct);
        return ToDto((await content.BannersAsync(savedId, ct)).Single());
    }

    public async Task DeleteBannerAsync(string routeId, long? version, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        var id = Input.RouteId(routeId);
        var expected = Input.Version(version);
        await unitOfWork.InTransactionAsync(async token =>
        {
            var current = await content.LockBannerAsync(id, token) ?? throw Fail.NotFound();
            if (current != expected) throw Fail.VersionConflict(current);
            var old = (await content.BannersAsync(id, token)).Single();
            await content.DeleteBannerAsync(id, token);
            // Se guarda lo que tenía, porque al borrar ya no queda en la base.
            await audit.RecordAsync("Contenido", $"Eliminó el banner {old.Title}.", "banner_promo", id.ToString(), AuditAction.Delete, token,
                details: new { antes = ToDto(old) });
            return true;
        }, ct);
    }

    /// <summary>Al duplicar una promoción: sus banners pasan a la copia en el mismo paso, con el enlace nuevo.</summary>
    public async Task<BannerRelinkResult> RelinkBannersAsync(BannerRelinkInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        var from = Input.BodyId(input.FromPromotionId, "La promoción original", "fromPromotionId");
        var to = Input.BodyId(input.ToPromotionId, "La promoción nueva", "toPromotionId");
        if (from == to) throw Fail.Validation("Las dos promociones son la misma.", "toPromotionId");
        var moved = await unitOfWork.InTransactionAsync(async token =>
        {
            _ = await content.PromotionAsync(from, token) ?? throw Fail.Validation("La promoción original no existe.", "fromPromotionId");
            var target = await content.PromotionAsync(to, token) ?? throw Fail.Validation("La promoción nueva no existe.", "toPromotionId");
            var ids = await content.RelinkBannersAsync(from, to, PromotionUrl(to), token);
            if (ids.Count > 0)
                await audit.RecordAsync("Contenido", $"Pasó {ids.Count} {(ids.Count == 1 ? "banner" : "banners")} a la promoción {target.Name}.", "banner_promo",
                    string.Join(",", ids.Take(20)), AuditAction.Update, token, details: new { de = from, a = to });
            return ids.Count;
        }, ct);
        return new BannerRelinkResult(moved);
    }

    private static BannerDto ToDto(BannerRecord b) => new(
        b.Id.ToString(), b.Version, b.Title, b.ImageUrl, b.TargetUrl, b.StartsOn, b.EndsOn, b.Active, b.AppliesToAll,
        b.ComplexIds.Select(id => id.ToString()).ToList(), b.PromotionId?.ToString());
}
