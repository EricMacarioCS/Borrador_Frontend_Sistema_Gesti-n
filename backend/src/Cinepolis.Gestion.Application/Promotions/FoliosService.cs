using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Promotions;

/// <param name="Status"><c>active</c>, <c>used</c> o <c>expired</c>. Un folio activo con la fecha ya pasada se informa como vencido.</param>
/// <param name="MaxUses">Nulo: usos ilimitados.</param>
public sealed record FolioDto(
    string Id, long Version, string Code, string Kind, string Use, string Status, string? PromotionId, string? PromotionName,
    DateOnly? ExpiresOn, int? MaxUses, int Uses);

public sealed record FolioListDto(IReadOnlyList<FolioDto> Items, int Total, int Shown);

/// <param name="Code">Opcional: sin código se genera uno.</param>
public sealed record FolioInput(
    string? Code, string? Kind, string? Use, string? PromotionId, string? ExpiresOn, int? MaxUses, bool? Unlimited);

/// <summary>Varios folios iguales con códigos generados: <c>PREFIJO-XXXXXXXX</c>.</summary>
public sealed record FolioBatchInput(
    int? Count, string? Prefix, string? Kind, string? Use, string? PromotionId, string? ExpiresOn, int? MaxUses, bool? Unlimited);

public sealed record FolioUpdateInput(long? Version, string? ExpiresOn, int? MaxUses, bool? Unlimited);
public sealed record FolioCancelInput(long? Version);

public sealed record FolioRecord(
    int Id, long Version, string Code, string Kind, string Use, string Status, int? PromotionId, string? PromotionName,
    DateOnly? ExpiresOn, int? MaxUses, int Uses);

public sealed record FolioQuery(int? PromotionId, string? Status, string? Search, DateOnly Today, int Limit);
public sealed record FolioWrite(string Kind, string Use, int PromotionId, DateOnly? ExpiresOn, int? MaxUses);

public interface IFolioRepository
{
    /// <summary>Folios de gestión: nunca los <c>Compra</c> ni los comprobantes <c>WEB-%</c> de la página web.</summary>
    Task<(IReadOnlyList<FolioRecord> Items, int Total)> ListAsync(FolioQuery query, CancellationToken ct);
    Task<FolioRecord?> GetAsync(int folioId, DateOnly today, CancellationToken ct);
    Task<long?> LockAsync(int folioId, CancellationToken ct);
    /// <summary>Inserta los que no existan; devuelve los códigos que sí entraron.</summary>
    Task<IReadOnlyList<string>> InsertAsync(IReadOnlyList<string> codes, FolioWrite folio, CancellationToken ct);
    Task UpdateAsync(int folioId, DateOnly? expiresOn, int? maxUses, CancellationToken ct);
    Task CancelAsync(int folioId, CancellationToken ct);
    Task<(string Name, DateOnly? ValidTo)?> PromotionAsync(int promotionId, CancellationToken ct);
}

/// <summary>
/// Folios (cupones) de las promociones que piden uno (contrato de promociones v1). Gestión los da de alta, los consulta,
/// cambia su vencimiento o los cancela. <c>usos</c> y el paso a «usado» los mueve la página web al cobrar.
/// La base solo admite los estados activo, usado y vencido: cancelar deja el folio vencido, y el motor ya no lo acepta.
/// </summary>
public sealed partial class FoliosService(IFolioRepository folios, ICurrentUser user, IBusinessClock clock, IAuditLog audit, IUnitOfWork unitOfWork)
{
    private const string ChainOnly = "Los folios son de las promociones de toda la cadena: solo el administrador los modifica.";
    public const int MaxBatch = 1000;
    private const int MaxListed = 300;

    /// <summary>Tipos que puede dar de alta gestión: nunca <c>Compra</c>, que son los comprobantes de la página web.</summary>
    public static readonly CodeMap Kinds = new("Tipo de folio",
    [
        new("promotional", "Promocional", "Promocional"),
        new("corporate", "Corporativo", "Corporativo"),
        new("cinepass", "Cinepass", "Cinepass"),
        new("mastercard-2x1", "Mastercard2x1", "2×1 Mastercard")
    ]);

    public static readonly CodeMap Uses = new("Uso del folio",
    [
        new("tickets", "boletos", "Boletos"),
        new("concessions", "alimentos", "Dulcería"),
        new("both", "ambos", "Boletos y dulcería")
    ]);

    public async Task<FolioListDto> ListAsync(string? promotionId, string? status, string? search, CancellationToken ct)
    {
        int? promotion = string.IsNullOrEmpty(promotionId) ? null : Input.BodyId(promotionId, "La promoción", "promotionId");
        if (status is not (null or "" or "active" or "used" or "expired")) throw Fail.Validation("Estado desconocido.", "status");
        var (items, total) = await folios.ListAsync(
            new FolioQuery(promotion, string.IsNullOrEmpty(status) ? null : status, search?.Trim().ToUpperInvariant(), clock.Today, MaxListed), ct);
        return new FolioListDto(items.Select(ToDto).ToList(), total, items.Count);
    }

    public async Task<FolioDto> CreateAsync(FolioInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        var code = string.IsNullOrWhiteSpace(input.Code) ? NewCode(null) : ReadCode(input.Code);
        var write = ReadWrite(input.Kind, input.Use, input.PromotionId, input.ExpiresOn, input.MaxUses, input.Unlimited);
        var id = await unitOfWork.InTransactionAsync(async token =>
        {
            var promotion = await CheckPromotionAsync(write.PromotionId, token);
            var inserted = await folios.InsertAsync([code], write, token);
            if (inserted.Count == 0) throw Fail.Duplicate($"Ya existe un folio con el código {code}.");
            await audit.RecordAsync("Promociones", $"Dio de alta el folio {code} de {promotion}.", "folio", code, AuditAction.Insert, token);
            return code;
        }, ct);
        var (items, _) = await folios.ListAsync(new FolioQuery(null, null, id, clock.Today, 1), ct);
        return ToDto(items.Single());
    }

    /// <summary>Genera <paramref name="input"/>.Count códigos únicos; si alguno choca con uno existente, se genera otro.</summary>
    public async Task<IReadOnlyList<string>> CreateBatchAsync(FolioBatchInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        var count = Input.Integer(input.Count, "La cantidad de folios", "count", 1, MaxBatch);
        var prefix = ReadPrefix(input.Prefix);
        var write = ReadWrite(input.Kind, input.Use, input.PromotionId, input.ExpiresOn, input.MaxUses, input.Unlimited);
        return await unitOfWork.InTransactionAsync(async token =>
        {
            var promotion = await CheckPromotionAsync(write.PromotionId, token);
            var created = new List<string>();
            for (var attempt = 0; created.Count < count && attempt < 5; attempt++)
            {
                var codes = Enumerable.Range(0, count - created.Count).Select(_ => NewCode(prefix)).Distinct().ToList();
                created.AddRange(await folios.InsertAsync(codes, write, token));
            }
            if (created.Count < count) throw Fail.Duplicate("No se pudieron generar códigos únicos; prueba con otro prefijo.");
            await audit.RecordAsync("Promociones", $"Dio de alta {count} {(count == 1 ? "folio" : "folios")} de {promotion}.", "folio",
                string.Join(",", created.Take(20)), AuditAction.Insert, token);
            return (IReadOnlyList<string>)created;
        }, ct);
    }

    /// <summary>
    /// Cambia el vencimiento o los usos máximos (nunca por debajo de los usos que ya tiene). Un folio usado al que se le
    /// suben los usos vuelve a activo; uno vencido o cancelado ya no se cambia.
    /// </summary>
    public async Task<FolioDto> UpdateAsync(string routeId, FolioUpdateInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        var id = Input.RouteId(routeId);
        var version = Input.Version(input.Version);
        var expiresOn = ClockTime.ParseOptionalDate(input.ExpiresOn, "expiresOn", "Vencimiento");
        var maxUses = ReadMaxUses(input.MaxUses, input.Unlimited);
        if (expiresOn < clock.Today) throw Fail.Validation("El vencimiento ya pasó.", "expiresOn");
        await unitOfWork.InTransactionAsync(async token =>
        {
            var folio = await LockEditableAsync(id, version, token);
            if (folio.Status == "vencido") throw Fail.InUse("El folio está vencido o cancelado: ya no se cambia.");
            if (maxUses < folio.Uses) throw Fail.Validation($"Ya se usó {folio.Uses} {(folio.Uses == 1 ? "vez" : "veces")}: el máximo no puede ser menor.", "maxUses");
            await folios.UpdateAsync(id, expiresOn, maxUses, token);
            await audit.RecordAsync("Promociones", $"Cambió el folio {folio.Code}.", "folio", id.ToString(), AuditAction.Update, token,
                details: new { antes = new { folio.ExpiresOn, folio.MaxUses }, despues = new { expiresOn, maxUses } });
            return true;
        }, ct);
        return ToDto((await folios.GetAsync(id, clock.Today, ct))!);
    }

    public async Task<FolioDto> CancelAsync(string routeId, FolioCancelInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        var id = Input.RouteId(routeId);
        var version = Input.Version(input.Version);
        await unitOfWork.InTransactionAsync(async token =>
        {
            var folio = await LockEditableAsync(id, version, token);
            if (folio.Status != "activo") throw Fail.InUse("Solo se cancela un folio activo.");
            await folios.CancelAsync(id, token);
            await audit.RecordAsync("Promociones", $"Canceló el folio {folio.Code}.", "folio", id.ToString(), AuditAction.Update, token);
            return true;
        }, ct);
        return ToDto((await folios.GetAsync(id, clock.Today, ct))!);
    }

    private async Task<FolioRecord> LockEditableAsync(int id, long version, CancellationToken token)
    {
        var current = await folios.LockAsync(id, token) ?? throw Fail.NotFound();
        if (current != version) throw Fail.VersionConflict(current);
        return await folios.GetAsync(id, clock.Today, token) ?? throw Fail.NotFound();
    }

    private async Task<string> CheckPromotionAsync(int promotionId, CancellationToken token)
    {
        var promotion = await folios.PromotionAsync(promotionId, token) ?? throw Fail.Validation("La promoción no existe.", "promotionId");
        if (promotion.ValidTo < clock.Today) throw Fail.Validation($"La promoción {promotion.Name} ya terminó.", "promotionId");
        return promotion.Name;
    }

    private FolioWrite ReadWrite(string? kind, string? use, string? promotionId, string? expiresOn, int? maxUses, bool? unlimited)
    {
        var expires = ClockTime.ParseOptionalDate(expiresOn, "expiresOn", "Vencimiento");
        if (expires < clock.Today) throw Fail.Validation("El vencimiento ya pasó.", "expiresOn");
        return new FolioWrite(Kinds.ToDb(kind, "kind"), Uses.ToDb(use ?? "tickets", "use"),
            Input.BodyId(promotionId, "La promoción", "promotionId"), expires, ReadMaxUses(maxUses, unlimited));
    }

    private static int? ReadMaxUses(int? maxUses, bool? unlimited) =>
        unlimited == true ? null : Input.Integer(maxUses ?? 1, "Los usos por folio", "maxUses", 1, 100_000);

    /// <summary>Letras, números y guiones; <c>WEB-</c> queda reservado a los comprobantes de compra de la página web.</summary>
    public static string ReadCode(string? value)
    {
        var code = (value ?? "").Trim().ToUpperInvariant();
        if (!CodePattern().IsMatch(code)) throw Fail.Validation("El código lleva de 4 a 30 letras, números o guiones.", "code");
        if (code.StartsWith("WEB-", StringComparison.Ordinal)) throw Fail.Validation("Los códigos WEB- son de las compras de la página web.", "code");
        return code;
    }

    private static string? ReadPrefix(string? value)
    {
        var prefix = (value ?? "").Trim().ToUpperInvariant().TrimEnd('-');
        if (prefix.Length == 0) return null;
        if (!PrefixPattern().IsMatch(prefix)) throw Fail.Validation("El prefijo lleva de 1 a 12 letras o números.", "prefix");
        if (prefix == "WEB") throw Fail.Validation("El prefijo WEB es de las compras de la página web.", "prefix");
        return prefix;
    }

    /// <summary>Ocho caracteres de un alfabeto sin letras que se confunden (0/O, 1/I/L).</summary>
    private const string Alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    public static string NewCode(string? prefix)
    {
        var body = string.Create(8, 0, (span, _) => { for (var i = 0; i < span.Length; i++) span[i] = Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)]; });
        return prefix is null ? body : $"{prefix}-{body}";
    }

    private static FolioDto ToDto(FolioRecord f) => new(
        f.Id.ToString(), f.Version, f.Code, Kinds.ToCode(f.Kind, f.Kind), Uses.ToCode(f.Use, "tickets"),
        f.Status switch { "usado" => "used", "vencido" => "expired", _ => "active" },
        f.PromotionId?.ToString(), f.PromotionName, f.ExpiresOn, f.MaxUses, f.Uses);

    [GeneratedRegex("^[A-Z0-9-]{4,30}$")]
    private static partial Regex CodePattern();

    [GeneratedRegex("^[A-Z0-9]{1,12}$")]
    private static partial Regex PrefixPattern();
}
