using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Content;

public sealed record HomeDto(long Version, IReadOnlyList<string> FeaturedMovieIds);
public sealed record HomeInput(long? Version, IReadOnlyList<string>? FeaturedMovieIds);

public sealed record FaqItemDto(string Question, string Answer);
public sealed record FaqDto(long Version, IReadOnlyList<FaqItemDto> Items);
public sealed record FaqItemInput(string? Question, string? Answer);
public sealed record FaqInput(long? Version, IReadOnlyList<FaqItemInput>? Items);

public sealed record PageDto(string Slug, long Version, string Title, string Body);
public sealed record PageInput(long? Version, string? Title, string? Body);

public sealed record PurchaseRulesDto(long Version, int MaxSeatsPerPurchase, int HoldMinutes, int CancelMinutesBefore, int ScheduleDays);
public sealed record PurchaseRulesInput(long? Version, int? MaxSeatsPerPurchase, int? HoldMinutes, int? CancelMinutesBefore, int? ScheduleDays);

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
    Task<int> CountExistingMoviesAsync(IReadOnlyList<int> movieIds, CancellationToken ct);
    Task<IReadOnlyList<BannerRecord>> BannersAsync(int? bannerId, CancellationToken ct);
    Task<long?> LockBannerAsync(int bannerId, CancellationToken ct);
    Task<int> InsertBannerAsync(BannerWrite banner, CancellationToken ct);
    Task UpdateBannerAsync(int bannerId, BannerWrite banner, CancellationToken ct);
    Task ReplaceBannerComplexesAsync(int bannerId, IReadOnlyList<int> complexIds, CancellationToken ct);
    Task DeleteBannerAsync(int bannerId, CancellationToken ct);
}

/// <summary>
/// Contenido del sitio y reglas de compra. Portada, preguntas, páginas y reglas no tienen tablas todavía
/// (<c>docs/pendientes-bd.md</c>, puntos 5 y 6) y viven en el almacén de documentos; los banners sí están en la BD.
/// </summary>
public sealed class ContentService(IContentRepository content, IDocumentStore documents, IAuditLog audit, IUnitOfWork unitOfWork)
{
    private const string HomeKey = "content-home";
    private const string FaqKey = "content-faq";
    private const string PagePrefix = "content-page:";
    private const string RulesKey = "settings-purchase-rules";

    private sealed record HomeDoc(IReadOnlyList<string> FeaturedMovieIds);
    private sealed record FaqDoc(IReadOnlyList<FaqItemDto> Items);
    private sealed record PageDoc(string Title, string Body);
    private sealed record RulesDoc(int MaxSeatsPerPurchase, int HoldMinutes, int CancelMinutesBefore, int ScheduleDays);

    /// <summary>Páginas que existen en el sitio. El texto inicial es un borrador.</summary>
    private static readonly IReadOnlyList<(string Slug, PageDoc Default)> Pages =
    [
        ("terminos", new PageDoc("Términos de uso", "Borrador. El texto definitivo lo proporcionará el área jurídica.")),
        ("privacidad", new PageDoc("Aviso de privacidad", "Borrador. El aviso definitivo debe cumplir la ley federal de protección de datos personales vigente.")),
        ("facturacion", new PageDoc("Facturación", "La facturación electrónica estará disponible cuando se integre el proveedor autorizado.")),
        ("contacto", new PageDoc("Contacto", "Los medios de contacto se publicarán antes del lanzamiento."))
    ];

    /// <summary>Valores iniciales: el apartado de 15 minutos es el del carrito del sitio web.</summary>
    private static readonly RulesDoc DefaultRules = new(10, 15, 60, 14);

    public async Task<HomeDto> GetHomeAsync(CancellationToken ct)
    {
        var doc = await documents.GetAsync<HomeDoc>(HomeKey, ct);
        return new HomeDto(doc?.Version ?? 0, doc?.Value.FeaturedMovieIds ?? []);
    }

    public async Task<HomeDto> SaveHomeAsync(HomeInput input, CancellationToken ct)
    {
        var version = Input.Version(input.Version);
        var ids = Input.List(input.FeaturedMovieIds, "featuredMovieIds").Distinct().ToList();
        if (ids.Count == 0) throw Fail.Validation("Elige al menos una película para la portada.", "featuredMovieIds");
        if (ids.Count > 8) throw Fail.Validation("La portada admite hasta 8 películas.", "featuredMovieIds");
        var movieIds = ids.Select(id => Input.BodyId(id, "Una de las películas", "featuredMovieIds")).ToList();
        if (await content.CountExistingMoviesAsync(movieIds, ct) != movieIds.Count)
            throw Fail.Validation("Una de las películas ya no existe.", "featuredMovieIds");

        var saved = await unitOfWork.InTransactionAsync(async token =>
        {
            var saved = await documents.SaveAsync(HomeKey, new HomeDoc(ids), version, token);
            await audit.RecordAsync("Contenido", "Actualizó la portada del sitio.", "contenido", HomeKey, AuditAction.Update, token);
            return saved;
        }, ct);
        return new HomeDto(saved.Version, saved.Value.FeaturedMovieIds);
    }

    public async Task<FaqDto> GetFaqAsync(CancellationToken ct)
    {
        var doc = await documents.GetAsync<FaqDoc>(FaqKey, ct);
        return new FaqDto(doc?.Version ?? 0, doc?.Value.Items ?? []);
    }

    public async Task<FaqDto> SaveFaqAsync(FaqInput input, CancellationToken ct)
    {
        var version = Input.Version(input.Version);
        var items = Input.List(input.Items, "items").Select(item => new FaqItemDto(
            Input.Text(item.Question, "cada pregunta", "items", 300),
            Input.Text(item.Answer, "cada respuesta", "items", 2000))).ToList();
        var saved = await unitOfWork.InTransactionAsync(async token =>
        {
            var saved = await documents.SaveAsync(FaqKey, new FaqDoc(items), version, token);
            await audit.RecordAsync("Contenido", "Actualizó las preguntas frecuentes.", "contenido", FaqKey, AuditAction.Update, token);
            return saved;
        }, ct);
        return new FaqDto(saved.Version, saved.Value.Items);
    }

    public async Task<ListDto<PageDto>> ListPagesAsync(CancellationToken ct)
    {
        var pages = new List<PageDto>();
        foreach (var (slug, fallback) in Pages)
        {
            var doc = await documents.GetAsync<PageDoc>(PagePrefix + slug, ct);
            var page = doc?.Value ?? fallback;
            pages.Add(new PageDto(slug, doc?.Version ?? 0, page.Title, page.Body));
        }
        return new ListDto<PageDto>(pages);
    }

    public async Task<PageDto> SavePageAsync(string slug, PageInput input, CancellationToken ct)
    {
        if (Pages.All(p => p.Slug != slug)) throw Fail.NotFound();
        var version = Input.Version(input.Version);
        var page = new PageDoc(Input.Text(input.Title, "el título", "title", 120), Input.Text(input.Body, "el texto", "body", 20000));
        var saved = await unitOfWork.InTransactionAsync(async token =>
        {
            var saved = await documents.SaveAsync(PagePrefix + slug, page, version, token);
            await audit.RecordAsync("Contenido", $"Actualizó la página {page.Title}.", "contenido", PagePrefix + slug, AuditAction.Update, token);
            return saved;
        }, ct);
        return new PageDto(slug, saved.Version, saved.Value.Title, saved.Value.Body);
    }

    public async Task<PurchaseRulesDto> GetPurchaseRulesAsync(CancellationToken ct)
    {
        var doc = await documents.GetAsync<RulesDoc>(RulesKey, ct);
        return ToDto(doc?.Value ?? DefaultRules, doc?.Version ?? 0);
    }

    public async Task<PurchaseRulesDto> SavePurchaseRulesAsync(PurchaseRulesInput input, CancellationToken ct)
    {
        var version = Input.Version(input.Version);
        var rules = new RulesDoc(
            Input.Integer(input.MaxSeatsPerPurchase, "Asientos por compra", "maxSeatsPerPurchase", 1, 30),
            Input.Integer(input.HoldMinutes, "Minutos de apartado", "holdMinutes", 5, 30),
            Input.Integer(input.CancelMinutesBefore, "Minutos para cancelar", "cancelMinutesBefore", 0, 1440),
            Input.Integer(input.ScheduleDays, "Días de cartelera", "scheduleDays", 1, 60));
        var saved = await unitOfWork.InTransactionAsync(async token =>
        {
            var saved = await documents.SaveAsync(RulesKey, rules, version, token);
            await audit.RecordAsync("Contenido", "Actualizó las reglas de compra.", "configuracion", RulesKey, AuditAction.Update, token);
            return saved;
        }, ct);
        return ToDto(saved.Value, saved.Version);
    }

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

    private static PurchaseRulesDto ToDto(RulesDoc rules, long version) =>
        new(version, rules.MaxSeatsPerPurchase, rules.HoldMinutes, rules.CancelMinutesBefore, rules.ScheduleDays);

    private static BannerDto ToDto(BannerRecord b) => new(
        b.Id.ToString(), b.Version, b.Title, b.ImageUrl, b.TargetUrl, b.StartsOn, b.EndsOn, b.Active, b.AppliesToAll,
        b.ComplexIds.Select(id => id.ToString()).ToList());
}
