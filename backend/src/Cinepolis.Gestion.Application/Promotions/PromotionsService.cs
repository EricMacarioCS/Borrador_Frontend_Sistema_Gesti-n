using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Promotions;

public sealed record PromotionDto(
    string Id, long Version, string Name, string Kind, string Description, string Restrictions, DateOnly ValidFrom, DateOnly? ValidTo,
    bool AppliesToAll, IReadOnlyList<string> ComplexIds, string? ClubLevelId);

public sealed record PromotionInput(
    long? Version, string? Name, string? Kind, string? Description, string? Restrictions, string? ValidFrom, string? ValidTo,
    bool? AppliesToAll, IReadOnlyList<string>? ComplexIds, string? ClubLevelId);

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

/// <summary>Promociones con vigencia, alcance por complejo y nivel del Club; niveles del Club.</summary>
public sealed class PromotionsService(
    IPromotionRepository promotions, IAuditLog audit, IUnitOfWork unitOfWork)
{
    public async Task<ListDto<PromotionDto>> ListAsync(CancellationToken ct) =>
        ListDto.Of((await promotions.ListAsync(null, ct)).Select(ToDto));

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
            await audit.RecordAsync("Promociones", $"{(existing is null ? "Creó" : "Actualizó")} la promoción {name}.", "promocion",
                promotionId.ToString(), existing is null ? AuditAction.Insert : AuditAction.Update, token);
            return promotionId;
        }, ct);

        return ToDto((await promotions.ListAsync(savedId, ct)).Single());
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

    private static PromotionDto ToDto(PromotionRecord p) => new(
        p.Id.ToString(), p.Version, p.Name, Codes.PromotionKinds.ToCode(p.Kind), p.Description ?? "", p.Restrictions ?? "",
        p.ValidFrom, p.ValidTo, p.AppliesToAll, p.ComplexIds.Select(id => id.ToString()).ToList(), p.ClubLevelId?.ToString());

    private static ClubLevelDto ToDto(ClubLevelRecord l) =>
        new(l.Id.ToString(), l.Version, l.Name, l.MinVisits, l.MaxVisits, l.PointsPercent, l.Benefits ?? "");
}
