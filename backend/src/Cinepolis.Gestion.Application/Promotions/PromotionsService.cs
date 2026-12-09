using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Application.Reference;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Promotions;

/// <param name="Active">Falso: pausada. Sigue con su vigencia, pero ni se muestra ni se aplica hasta reanudarla.</param>
public sealed record PromotionDto(
    string Id, long Version, string Name, string Kind, string Description, string Restrictions, DateOnly ValidFrom, DateOnly? ValidTo,
    bool AppliesToAll, IReadOnlyList<string> ComplexIds, string? ClubLevelId, bool Active, PromotionRulesDto Rules);

public sealed record PromotionInput(
    long? Version, string? Name, string? Kind, string? Description, string? Restrictions, string? ValidFrom, string? ValidTo,
    bool? AppliesToAll, IReadOnlyList<string>? ComplexIds, string? ClubLevelId, PromotionRulesInput? Rules = null);

public sealed record PromotionStatusInput(long? Version, bool? Active);

/// <summary>Un tipo de <c>cat_tipo_promocion</c>. Los inactivos no se ofrecen para promociones nuevas, pero se siguen mostrando.</summary>
public sealed record PromotionKindDto(string Code, string Name, string Description, bool Active);

public sealed record ClubLevelDto(string Id, long Version, string Name, int MinVisits, int? MaxVisits, decimal PointsPercent, string Benefits);
public sealed record ClubLevelInput(long? Version, string? Name, int? MinVisits, int? MaxVisits, decimal? PointsPercent, string? Benefits, string? Id = null);
/// <summary>Todos los niveles a la vez: así se revisa que los rangos de visitas no se encimen ni dejen huecos.</summary>
public sealed record ClubLevelsInput(IReadOnlyList<ClubLevelInput>? Levels);

public sealed record PromotionRecord(
    int Id, long Version, string Name, string Kind, string? Description, string? Restrictions, DateOnly ValidFrom, DateOnly? ValidTo,
    bool AppliesToAll, int? ClubLevelId, IReadOnlyList<int> ComplexIds, bool Active, PromotionRulesRecord Rules);

public sealed record PromotionWrite(
    string Name, string Kind, string Description, string Restrictions, DateOnly ValidFrom, DateOnly? ValidTo, bool AppliesToAll, int? ClubLevelId,
    PromotionRulesRecord Rules);

public sealed record PromotionKindRecord(string Code, string Name, string? Description, bool Active);

public sealed record ClubLevelRecord(int Id, long Version, string Name, int MinVisits, int? MaxVisits, decimal PointsPercent, string? Benefits);

public interface IPromotionRepository
{
    Task<IReadOnlyList<PromotionRecord>> ListAsync(int? promotionId, CancellationToken ct);
    Task<IReadOnlyList<PromotionKindRecord>> KindsAsync(CancellationToken ct);
    Task<long?> LockAsync(int promotionId, CancellationToken ct);
    Task<int> InsertAsync(PromotionWrite promotion, CancellationToken ct);
    Task UpdateAsync(int promotionId, PromotionWrite promotion, CancellationToken ct);
    Task ReplaceComplexesAsync(int promotionId, IReadOnlyList<int> complexIds, CancellationToken ct);
    /// <summary>Reemplaza los formatos de <c>promocion_formato</c>. Sin filas: aplica en todos los formatos.</summary>
    Task ReplaceFormatsAsync(int promotionId, IReadOnlyList<int> formatIds, CancellationToken ct);
    Task SetActiveAsync(int promotionId, bool active, CancellationToken ct);
    Task<bool> ProductExistsAsync(int productId, CancellationToken ct);
    /// <summary>El producto pide elegir opciones (alguna regla con mínimo mayor que cero).</summary>
    Task<bool> ProductRequiresChoicesAsync(int productId, CancellationToken ct);
    Task<IReadOnlyList<ClubLevelRecord>> ClubLevelsAsync(int? levelId, CancellationToken ct);
    Task<long?> LockClubLevelAsync(int levelId, CancellationToken ct);
    Task UpdateClubLevelAsync(ClubLevelRecord level, CancellationToken ct);
}

/// <summary>
/// Promociones con vigencia, alcance por complejo, nivel del Club y reglas estructuradas que el motor de la página web
/// aplica al cobro (contrato de promociones v1); niveles del Club. Gestión captura y valida, no aplica descuentos.
/// </summary>
public sealed class PromotionsService(
    IPromotionRepository promotions, ProjectionCatalog projections, ICurrentUser user, IAuditLog audit, IUnitOfWork unitOfWork)
{
    private const string ChainOnly = "Las promociones y el Club son de toda la cadena: solo el administrador los modifica.";

    public async Task<ListDto<PromotionDto>> ListAsync(CancellationToken ct)
    {
        var list = await promotions.ListAsync(null, ct);
        var formats = await projections.AllAsync(ct);
        return ListDto.Of(list.Select(p => ToDto(p, formats)));
    }

    public async Task<ListDto<PromotionKindDto>> ListKindsAsync(CancellationToken ct) =>
        ListDto.Of((await promotions.KindsAsync(ct)).Select(k => new PromotionKindDto(k.Code, k.Name, k.Description ?? "", k.Active)));

    public async Task<PromotionDto> SaveAsync(string? routeId, PromotionInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        int? id = routeId is null ? null : Input.RouteId(routeId);
        var kind = Input.Text(input.Kind, "el tipo de promoción", "kind", 50);
        var validFrom = ClockTime.ParseDate(input.ValidFrom, "validFrom", "Inicio de vigencia");
        var validTo = ClockTime.ParseOptionalDate(input.ValidTo, "validTo", "Fin de vigencia");
        if (validTo < validFrom) throw Fail.Validation("La vigencia termina antes de empezar.", "validTo");
        var appliesToAll = input.AppliesToAll == true;
        var complexIds = appliesToAll ? [] : Input.List(input.ComplexIds, "complexIds").Select(c => Input.BodyId(c, "El complejo", "complexIds")).Distinct().ToList();
        if (!appliesToAll && complexIds.Count == 0) throw Fail.Validation("Elige los complejos o márcala para toda la cadena.", "complexIds");
        int? clubLevelId = string.IsNullOrEmpty(input.ClubLevelId) ? null : Input.BodyId(input.ClubLevelId, "El nivel del Club", "clubLevelId");
        var name = Input.Text(input.Name, "el nombre", "name", 150);
        var parsed = PromotionRules.Read(input.Rules);
        var formats = new List<ProjectionFormat>();
        foreach (var code in parsed.ProjectionCodes) formats.Add(await projections.ByCodeAsync(code, "rules.projections", ct));
        var rules = parsed.WithFormats(formats.Select(f => f.FormatId).Distinct().Order().ToList());
        var allFormats = await projections.AllAsync(ct);

        var savedId = await unitOfWork.InTransactionAsync(async token =>
        {
            PromotionRecord? existing = null;
            if (id is { } existingId)
            {
                var version = Input.Version(input.Version);
                var current = await promotions.LockAsync(existingId, token) ?? throw Fail.NotFound();
                if (current != version) throw Fail.VersionConflict(current);
                existing = (await promotions.ListAsync(existingId, token)).Single();
            }

            // Tipos del catálogo: uno inactivo no se ofrece para promociones nuevas, pero la que ya lo tiene lo conserva.
            var catalog = (await promotions.KindsAsync(token)).FirstOrDefault(k => k.Code == kind)
                ?? throw Fail.Validation("Tipo de promoción desconocido.", "kind");
            if (!catalog.Active && existing?.Kind != kind)
                throw Fail.Validation($"El tipo «{catalog.Name}» ya no está disponible para promociones nuevas.", "kind");
            if (clubLevelId is { } level && (await promotions.ClubLevelsAsync(level, token)).Count == 0)
                throw Fail.Validation("Nivel del Club desconocido.", "clubLevelId");
            if (rules.GiftProductId is { } gift)
            {
                if (!await promotions.ProductExistsAsync(gift, token)) throw Fail.Validation("El producto de regalo no existe.", "rules.giftProductId");
                // Un regalo que pide elegir (refresco, sabor…) no se puede entregar sin preguntarle al cliente: no se acepta.
                if (await promotions.ProductRequiresChoicesAsync(gift, token))
                    throw Fail.Validation("El producto de regalo pide elegir opciones (como el sabor o el refresco). Elige uno que no las pida.", "rules.giftProductId");
            }

            var write = new PromotionWrite(name, kind,
                Input.Text(input.Description, "la descripción", "description", 2000),
                Input.Text(input.Restrictions, "las restricciones", "restrictions", 2000),
                validFrom, validTo, appliesToAll, clubLevelId, rules);
            var promotionId = existing?.Id ?? await promotions.InsertAsync(write, token);
            if (existing is not null) await promotions.UpdateAsync(promotionId, write, token);
            await promotions.ReplaceComplexesAsync(promotionId, complexIds, token);
            await promotions.ReplaceFormatsAsync(promotionId, rules.FormatIds, token);
            var after = (await promotions.ListAsync(promotionId, token)).Single();
            await audit.RecordAsync("Promociones", $"{(existing is null ? "Creó" : "Actualizó")} la promoción {name}.", "promocion",
                promotionId.ToString(), existing is null ? AuditAction.Insert : AuditAction.Update, token,
                details: new { antes = existing is null ? null : ToDto(existing, allFormats), despues = ToDto(after, allFormats) });
            return promotionId;
        }, ct);

        return ToDto((await promotions.ListAsync(savedId, ct)).Single(), allFormats);
    }

    /// <summary>Pausa o reanuda sin tocar la vigencia (<c>promocion.activo</c>).</summary>
    public async Task<PromotionDto> SetActiveAsync(string routeId, PromotionStatusInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        var id = Input.RouteId(routeId);
        var version = Input.Version(input.Version);
        var active = input.Active ?? throw Fail.Validation("Indica si se pausa o se reanuda.", "active");

        await unitOfWork.InTransactionAsync(async token =>
        {
            var current = await promotions.LockAsync(id, token) ?? throw Fail.NotFound();
            if (current != version) throw Fail.VersionConflict(current);
            var promotion = (await promotions.ListAsync(id, token)).Single();
            if (promotion.Active == active) return true;
            await promotions.SetActiveAsync(id, active, token);
            await audit.RecordAsync("Promociones", $"{(active ? "Reanudó" : "Pausó")} la promoción {promotion.Name}.", "promocion",
                id.ToString(), AuditAction.Update, token, details: new { antes = new { activo = promotion.Active }, despues = new { activo = active } });
            return true;
        }, ct);
        return ToDto((await promotions.ListAsync(id, ct)).Single(), await projections.AllAsync(ct));
    }

    public async Task<ListDto<ClubLevelDto>> ListClubLevelsAsync(CancellationToken ct) =>
        ListDto.Of((await promotions.ClubLevelsAsync(null, ct)).Select(ToDto));

    private static ClubLevelRecord ReadLevel(int id, ClubLevelInput input)
    {
        var version = Input.Version(input.Version);
        var minVisits = Input.Integer(input.MinVisits, "Visitas mínimas", "minVisits", 0, 365);
        int? maxVisits = input.MaxVisits is null ? null : Input.Integer(input.MaxVisits, "Visitas máximas", "maxVisits", 0, 365);
        if (maxVisits < minVisits) throw Fail.Validation("Las visitas máximas no pueden ser menores que las mínimas.", "maxVisits");
        if (input.PointsPercent is not (> 0 and <= 100)) throw Fail.Validation("El porcentaje de puntos va de más de 0 a 100.", "pointsPercent");
        return new ClubLevelRecord(id, version, Input.Text(input.Name, "el nombre", "name", 50), minVisits, maxVisits,
            decimal.Round(input.PointsPercent.Value, 2), Input.OptionalText(input.Benefits, "los beneficios", "benefits", 2000));
    }

    /// <summary>
    /// Los niveles forman una escalera: el primero empieza en 0 visitas, cada uno empieza justo después del anterior
    /// y solo el último queda sin límite. Así cada socio cae en un solo nivel.
    /// </summary>
    public static void CheckLadder(IReadOnlyList<ClubLevelRecord> levels)
    {
        var sorted = levels.OrderBy(l => l.MinVisits).ToList();
        if (sorted.Select(l => l.Name.Trim().ToLowerInvariant()).Distinct().Count() != sorted.Count)
            throw Fail.Validation("Dos niveles tienen el mismo nombre.", "levels");
        if (sorted.Count > 0 && sorted[0].MinVisits != 0)
            throw Fail.Validation($"El primer nivel ({sorted[0].Name}) debe empezar en 0 visitas.", "levels");
        for (var i = 0; i < sorted.Count; i++)
        {
            var level = sorted[i];
            var last = i == sorted.Count - 1;
            if (last && level.MaxVisits is not null) throw Fail.Validation($"El último nivel ({level.Name}) debe quedar sin límite de visitas.", "levels");
            if (!last && level.MaxVisits is null) throw Fail.Validation($"Solo el último nivel puede quedar sin límite; {level.Name} no lo es.", "levels");
            if (!last && sorted[i + 1].MinVisits != level.MaxVisits + 1)
                throw Fail.Validation($"{sorted[i + 1].Name} debe empezar en {level.MaxVisits + 1} visitas, justo después de {level.Name}.", "levels");
        }
    }

    public async Task<ListDto<ClubLevelDto>> SaveClubLevelsAsync(ClubLevelsInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        var levels = Input.List(input.Levels, "levels").Select(l => ReadLevel(Input.BodyId(l.Id, "El nivel", "levels"), l)).ToList();
        if (levels.Select(l => l.Id).Distinct().Count() != levels.Count) throw Fail.Validation("Hay niveles repetidos.", "levels");
        CheckLadder(levels);

        await unitOfWork.InTransactionAsync(async token =>
        {
            var current = await promotions.ClubLevelsAsync(null, token);
            if (current.Count != levels.Count || current.Any(c => levels.All(l => l.Id != c.Id)))
                throw Fail.Validation("Envía todos los niveles del Club, ni más ni menos.", "levels");
            foreach (var level in levels)
            {
                var version = await promotions.LockClubLevelAsync(level.Id, token) ?? throw Fail.NotFound();
                if (version != level.Version) throw Fail.VersionConflict(version);
            }
            foreach (var level in levels)
            {
                var before = current.Single(c => c.Id == level.Id);
                if (before with { Version = level.Version } == level) continue;
                await promotions.UpdateClubLevelAsync(level, token);
                await audit.RecordAsync("Club", $"Actualizó el nivel {level.Name}.", "nivel_club", level.Id.ToString(), AuditAction.Update, token,
                    details: new { antes = ToDto(before), despues = ToDto(level) });
            }
            return true;
        }, ct);
        return ListDto.Of((await promotions.ClubLevelsAsync(null, ct)).Select(ToDto));
    }

    public async Task<ClubLevelDto> SaveClubLevelAsync(string routeId, ClubLevelInput input, CancellationToken ct)
    {
        user.RequireChain(ChainOnly);
        var id = Input.RouteId(routeId);
        var version = Input.Version(input.Version);
        var level = ReadLevel(id, input);

        await unitOfWork.InTransactionAsync(async token =>
        {
            var current = await promotions.LockClubLevelAsync(id, token) ?? throw Fail.NotFound();
            if (current != version) throw Fail.VersionConflict(current);
            await promotions.UpdateClubLevelAsync(level, token);
            await audit.RecordAsync("Club", $"Actualizó el nivel {level.Name}.", "nivel_club", id.ToString(), AuditAction.Update, token);
            return true;
        }, ct);
        return ToDto((await promotions.ClubLevelsAsync(id, ct)).Single());
    }

    private static PromotionDto ToDto(PromotionRecord p, IReadOnlyList<ProjectionFormat> formats) => new(
        p.Id.ToString(), p.Version, p.Name, p.Kind, p.Description ?? "", p.Restrictions ?? "",
        p.ValidFrom, p.ValidTo, p.AppliesToAll, p.ComplexIds.Select(id => id.ToString()).ToList(), p.ClubLevelId?.ToString(), p.Active,
        PromotionRules.ToDto(p.Rules, formatId => formats.FirstOrDefault(f => f.FormatId == formatId)?.Code ?? $"formato-{formatId}"));

    private static ClubLevelDto ToDto(ClubLevelRecord l) =>
        new(l.Id.ToString(), l.Version, l.Name, l.MinVisits, l.MaxVisits, l.PointsPercent, l.Benefits ?? "");
}
