using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Content;

public sealed record BannerDto(
    string Id, long Version, string Title, string ImageUrl, string TargetUrl, DateOnly StartsOn, DateOnly? EndsOn, bool Active,
    bool AppliesToAll, IReadOnlyList<string> ComplexIds);

public sealed record BannerInput(
    long? Version, string? Title, string? ImageUrl, string? TargetUrl, string? StartsOn, string? EndsOn, bool? Active, bool? AppliesToAll,
    IReadOnlyList<string>? ComplexIds);

public sealed record BannerRecord(
    int Id, long Version, string Title, string ImageUrl, string TargetUrl, DateOnly StartsOn, DateOnly? EndsOn, bool Active,
    bool AppliesToAll, IReadOnlyList<int> ComplexIds);

public sealed record BannerWrite(string Title, string ImageUrl, string TargetUrl, DateOnly StartsOn, DateOnly? EndsOn, bool Active, bool AppliesToAll);

public interface IContentRepository
{
    Task<IReadOnlyList<BannerRecord>> BannersAsync(int? bannerId, CancellationToken ct);
    Task<long?> LockBannerAsync(int bannerId, CancellationToken ct);
    Task<int> InsertBannerAsync(BannerWrite banner, CancellationToken ct);
    Task UpdateBannerAsync(int bannerId, BannerWrite banner, CancellationToken ct);
    Task ReplaceBannerComplexesAsync(int bannerId, IReadOnlyList<int> complexIds, CancellationToken ct);
    Task DeleteBannerAsync(int bannerId, CancellationToken ct);
}

/// <summary>Banners del sitio (<c>banner_promo</c> y <c>banner_promo_complejo</c>).</summary>
public sealed class ContentService(IContentRepository content, IAuditLog audit, IUnitOfWork unitOfWork)
{
    public async Task<ListDto<BannerDto>> ListBannersAsync(CancellationToken ct) => ListDto.Of((await content.BannersAsync(null, ct)).Select(ToDto));

    public async Task<BannerDto> SaveBannerAsync(string? routeId, BannerInput input, CancellationToken ct)
    {
        int? id = routeId is null ? null : Input.RouteId(routeId);
        var startsOn = ClockTime.ParseDate(input.StartsOn, "startsOn", "Inicio");
        var endsOn = ClockTime.ParseOptionalDate(input.EndsOn, "endsOn", "Fin");
        if (endsOn < startsOn) throw Fail.Validation("El banner termina antes de empezar.", "endsOn");
        var appliesToAll = input.AppliesToAll == true;
        var complexIds = appliesToAll ? [] : Input.List(input.ComplexIds, "complexIds").Select(c => Input.BodyId(c, "El complejo", "complexIds")).Distinct().ToList();
        if (!appliesToAll && complexIds.Count == 0) throw Fail.Validation("Elige los complejos o márcalo para toda la cadena.", "complexIds");
        var targetUrl = Input.Text(input.TargetUrl, "el enlace", "targetUrl", 500);
        if (!targetUrl.StartsWith('/') && !targetUrl.StartsWith("https://", StringComparison.Ordinal))
            throw Fail.Validation("El enlace debe empezar con / o https://", "targetUrl");
        var write = new BannerWrite(Input.Text(input.Title, "el título", "title", 150), Input.Text(input.ImageUrl, "la imagen", "imageUrl", 500),
            targetUrl, startsOn, endsOn, input.Active != false, appliesToAll);

        var savedId = await unitOfWork.InTransactionAsync(async token =>
        {
            if (id is { } existingId)
            {
                var version = Input.Version(input.Version);
                var current = await content.LockBannerAsync(existingId, token) ?? throw Fail.NotFound();
                if (current != version) throw Fail.VersionConflict(current);
                await content.UpdateBannerAsync(existingId, write, token);
            }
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
        var id = Input.RouteId(routeId);
        var expected = Input.Version(version);
        await unitOfWork.InTransactionAsync(async token =>
        {
            var current = await content.LockBannerAsync(id, token) ?? throw Fail.NotFound();
            if (current != expected) throw Fail.VersionConflict(current);
            var title = (await content.BannersAsync(id, token)).Single().Title;
            await content.DeleteBannerAsync(id, token);
            await audit.RecordAsync("Contenido", $"Eliminó el banner {title}.", "banner_promo", id.ToString(), AuditAction.Delete, token);
            return true;
        }, ct);
    }

    private static BannerDto ToDto(BannerRecord b) => new(
        b.Id.ToString(), b.Version, b.Title, b.ImageUrl, b.TargetUrl, b.StartsOn, b.EndsOn, b.Active, b.AppliesToAll,
        b.ComplexIds.Select(id => id.ToString()).ToList());
}
