using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Promotions;

public sealed record PromotionRulesDto(IReadOnlyList<int> Weekdays, IReadOnlyList<string> RoomTypes, IReadOnlyList<string> Projections, decimal? Percent)
{
    public static readonly PromotionRulesDto Empty = new([], [], [], null);
}

public sealed record PromotionDto(
    string Id, long Version, string Name, string Kind, string Description, string Restrictions, DateOnly ValidFrom, DateOnly? ValidTo,
    bool AppliesToAll, IReadOnlyList<string> ComplexIds, string? ClubLevelId, PromotionRulesDto Rules);

public sealed record PromotionRulesInput(IReadOnlyList<int>? Weekdays, IReadOnlyList<string>? RoomTypes, IReadOnlyList<string>? Projections, decimal? Percent);

public sealed record PromotionInput(
    long? Version, string? Name, string? Kind, string? Description, string? Restrictions, string? ValidFrom, string? ValidTo,
    bool? AppliesToAll, IReadOnlyList<string>? ComplexIds, string? ClubLevelId, PromotionRulesInput? Rules);

public sealed record ClubLevelDto(string Id, long Version, string Name, int MinVisits, int? MaxVisits, decimal PointsPercent, string Benefits);
public sealed record ClubLevelInput(long? Version, string? Name, int? MinVisits, int? MaxVisits, decimal? PointsPercent, string? Benefits);

public sealed record PromotionRecord(
    int Id, long Version, string Name, string Kind, string? Description, string? Restrictions, DateOnly ValidFrom, DateOnly? ValidTo,
    bool AppliesToAll, int? ClubLevelId, IReadOnlyList<int> ComplexIds);

public sealed record PromotionWrite(
    string Name, string Kind, string Description, string Restrictions, DateOnly ValidFrom, DateOnly? ValidTo, bool AppliesToAll, int? ClubLevelId);

public sealed record ClubLevelRecord(int Id, long Version, string Name, int MinVisits, int? MaxVisits, decimal PointsPercent, string? Benefits);

public interface IPromotionRepository
{
    Task<IReadOnlyList<PromotionRecord>> ListAsync(int? promotionId, CancellationToken ct);
    Task<long?> LockAsync(int promotionId, CancellationToken ct);
    Task<int> InsertAsync(PromotionWrite promotion, CancellationToken ct);
    Task UpdateAsync(int promotionId, PromotionWrite promotion, CancellationToken ct);
    Task ReplaceComplexesAsync(int promotionId, IReadOnlyList<int> complexIds, CancellationToken ct);
    Task<IReadOnlyList<ClubLevelRecord>> ClubLevelsAsync(int? levelId, CancellationToken ct);
    Task<long?> LockClubLevelAsync(int levelId, CancellationToken ct);
    Task UpdateClubLevelAsync(ClubLevelRecord level, CancellationToken ct);
}

/// <summary>
/// Reglas automáticas de promoción (días, salas, proyecciones, porcentaje). La BD solo guarda <c>restricciones</c>
/// como texto (<c>docs/pendientes-bd.md</c>, punto 2); las reglas viven en el almacén de documentos.
/// </summary>
public sealed class PromotionRulesStore(IDocumentStore documents)
{
    private const string Key = "promotion-rules";

    public async Task<IReadOnlyDictionary<int, PromotionRulesDto>> AllAsync(CancellationToken ct) =>
        ((await documents.GetAsync<Dictionary<string, PromotionRulesDto>>(Key, ct))?.Value ?? [])
            .ToDictionary(pair => int.Parse(pair.Key), pair => pair.Value);

    public Task SetAsync(int promotionId, PromotionRulesDto rules, CancellationToken ct) =>
        documents.MutateAsync<Dictionary<string, PromotionRulesDto>>(Key, current =>
        {
            var map = current ?? [];
            map[promotionId.ToString()] = rules;
            return map;
        }, ct);
}

/// <summary>Promociones con vigencia, alcance por complejo y nivel del Club; niveles del Club.</summary>
public sealed class PromotionsService(
    IPromotionRepository promotions, PromotionRulesStore rulesStore, IAuditLog audit, IUnitOfWork unitOfWork)
{
    public async Task<ListDto<PromotionDto>> ListAsync(CancellationToken ct)
    {
        var rules = await rulesStore.AllAsync(ct);
        return ListDto.Of((await promotions.ListAsync(null, ct)).Select(p => ToDto(p, rules.GetValueOrDefault(p.Id, PromotionRulesDto.Empty))));
    }

    public async Task<PromotionDto> SaveAsync(string? routeId, PromotionInput input, CancellationToken ct)
    {
        int? id = routeId is null ? null : Input.RouteId(routeId);
        if (!Codes.PromotionKinds.IsKnownCode(input.Kind)) throw Fail.Validation("Tipo de promoción desconocido.", "kind");
        var validFrom = ClockTime.ParseDate(input.ValidFrom, "validFrom", "Inicio de vigencia");
        var validTo = ClockTime.ParseOptionalDate(input.ValidTo, "validTo", "Fin de vigencia");
        if (validTo < validFrom) throw Fail.Validation("La vigencia termina antes de empezar.", "validTo");
        var appliesToAll = input.AppliesToAll == true;
        var complexIds = appliesToAll ? [] : Input.List(input.ComplexIds, "complexIds").Select(c => Input.BodyId(c, "El complejo", "complexIds")).Distinct().ToList();
        if (!appliesToAll && complexIds.Count == 0) throw Fail.Validation("Elige los complejos o márcala para toda la cadena.", "complexIds");
        int? clubLevelId = string.IsNullOrEmpty(input.ClubLevelId) ? null : Input.BodyId(input.ClubLevelId, "El nivel del Club", "clubLevelId");
        var rules = ReadRules(input.Kind!, input.Rules);
        var name = Input.Text(input.Name, "el nombre", "name", 150);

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
            if (clubLevelId is { } level && (await promotions.ClubLevelsAsync(level, token)).Count == 0)
                throw Fail.Validation("Nivel del Club desconocido.", "clubLevelId");

            var write = new PromotionWrite(name, Codes.PromotionKinds.ToDb(input.Kind, "kind", existing?.Kind),
                Input.Text(input.Description, "la descripción", "description", 2000),
                Input.Text(input.Restrictions, "las restricciones", "restrictions", 2000),
                validFrom, validTo, appliesToAll, clubLevelId);
            var promotionId = existing?.Id ?? await promotions.InsertAsync(write, token);
            if (existing is not null) await promotions.UpdateAsync(promotionId, write, token);
            await promotions.ReplaceComplexesAsync(promotionId, complexIds, token);
            await rulesStore.SetAsync(promotionId, rules, token);
            await audit.RecordAsync("Promociones", $"{(existing is null ? "Creó" : "Actualizó")} la promoción {name}.", "promocion",
                promotionId.ToString(), existing is null ? AuditAction.Insert : AuditAction.Update, token);
            return promotionId;
        }, ct);

        var saved = (await promotions.ListAsync(savedId, ct)).Single();
        return ToDto(saved, (await rulesStore.AllAsync(ct)).GetValueOrDefault(savedId, PromotionRulesDto.Empty));
    }

    public async Task<ListDto<ClubLevelDto>> ListClubLevelsAsync(CancellationToken ct) =>
        ListDto.Of((await promotions.ClubLevelsAsync(null, ct)).Select(ToDto));

    public async Task<ClubLevelDto> SaveClubLevelAsync(string routeId, ClubLevelInput input, CancellationToken ct)
    {
        var id = Input.RouteId(routeId);
        var version = Input.Version(input.Version);
        var minVisits = Input.Integer(input.MinVisits, "Visitas mínimas", "minVisits", 0, 365);
        int? maxVisits = input.MaxVisits is null ? null : Input.Integer(input.MaxVisits, "Visitas máximas", "maxVisits", 0, 365);
        if (maxVisits < minVisits) throw Fail.Validation("Las visitas máximas no pueden ser menores que las mínimas.", "maxVisits");
        if (input.PointsPercent is not (> 0 and <= 100)) throw Fail.Validation("El porcentaje de puntos va de más de 0 a 100.", "pointsPercent");
        var level = new ClubLevelRecord(id, version, Input.Text(input.Name, "el nombre", "name", 50), minVisits, maxVisits,
            decimal.Round(input.PointsPercent.Value, 2), Input.OptionalText(input.Benefits, "los beneficios", "benefits", 2000));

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

    private static PromotionRulesDto ReadRules(string kind, PromotionRulesInput? input)
    {
        var weekdays = (input?.Weekdays ?? []).Distinct().Order().ToList();
        if (weekdays.Any(day => day is < 0 or > 6)) throw Fail.Validation("Día de la semana inválido.", "rules");
        var roomTypes = (input?.RoomTypes ?? []).Distinct().ToList();
        if (roomTypes.Any(t => !Codes.RoomTypes.IsKnownCode(t))) throw Fail.Validation("Tipo de sala desconocido.", "rules");
        var percent = input?.Percent;
        if (kind == "percent" && percent is not (> 0 and <= 100)) throw Fail.Validation("El porcentaje va de 1 a 100.", "rules");
        return new PromotionRulesDto(weekdays, roomTypes, (input?.Projections ?? []).Distinct().ToList(), kind == "percent" ? percent : null);
    }

    private static PromotionDto ToDto(PromotionRecord p, PromotionRulesDto rules) => new(
        p.Id.ToString(), p.Version, p.Name, Codes.PromotionKinds.ToCode(p.Kind, "informative"), p.Description ?? "", p.Restrictions ?? "",
        p.ValidFrom, p.ValidTo, p.AppliesToAll, p.ComplexIds.Select(id => id.ToString()).ToList(), p.ClubLevelId?.ToString(), rules);

    private static ClubLevelDto ToDto(ClubLevelRecord l) =>
        new(l.Id.ToString(), l.Version, l.Name, l.MinVisits, l.MaxVisits, l.PointsPercent, l.Benefits ?? "");
}
