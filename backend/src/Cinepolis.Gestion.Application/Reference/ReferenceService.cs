using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Errors;
using Microsoft.Extensions.Options;

namespace Cinepolis.Gestion.Application.Reference;

public sealed record CityDto(string Id, string Name);
public sealed record RatingDto(string Code, string Description);
public sealed record LimitsDto(int MaxScreeningsPerBatch, int CleaningMinutes);

public sealed record ComplexDto(
    string Id, long Version, string Name, string Slug, string Kind, string CityId, string CityName, string Address, string PostalCode,
    DateOnly OpenedOn, string? ImageUrl, string? VistaId, string TimeZone, int RoomCount, int SeatCount);

public sealed record ReferenceDto(
    string ServerNow, IReadOnlyList<CityDto> Cities, IReadOnlyList<ComplexDto> Complexes, IReadOnlyList<LabeledDto> RoomTypes,
    IReadOnlyList<LabeledDto> Projections, IReadOnlyList<LabeledDto> Languages, IReadOnlyList<RatingDto> Ratings,
    IReadOnlyList<LabeledDto> MovieCategories, IReadOnlyList<LabeledDto> PromotionKinds,
    IReadOnlyList<string> Genres, LimitsDto Limits);

public sealed record ComplexRecord(
    int Id, long Version, string Name, string Slug, string Kind, int CityId, string CityName, string Address, string PostalCode,
    DateOnly OpenedOn, string? ImageUrl, string? VistaId, int RoomCount, int SeatCount);

public sealed record ProjectionFormat(int FormatId, string Name)
{
    public string Code => Codes.ProjectionCode(Name);
}

public interface IReferenceRepository
{
    Task<IReadOnlyList<CityDto>> CitiesAsync(CancellationToken cancellationToken);
    Task<IReadOnlyList<ComplexRecord>> ComplexesAsync(int? complexId, CancellationToken cancellationToken);
    Task<IReadOnlyList<ProjectionFormat>> ProjectionFormatsAsync(CancellationToken cancellationToken);
    Task<IReadOnlyList<string>> GenresAsync(CancellationToken cancellationToken);
}

/// <summary>Proyecciones (<c>formato_sala</c> con <c>es_proyeccion</c>): traduce entre código del contrato y <c>formato_id</c>.</summary>
public sealed class ProjectionCatalog(IReferenceRepository repository)
{
    private IReadOnlyList<ProjectionFormat>? formats;

    public async Task<IReadOnlyList<ProjectionFormat>> AllAsync(CancellationToken ct) =>
        formats ??= await repository.ProjectionFormatsAsync(ct);

    public async Task<ProjectionFormat?> ByIdAsync(int formatId, CancellationToken ct) =>
        (await AllAsync(ct)).FirstOrDefault(f => f.FormatId == formatId);

    public async Task<ProjectionFormat> ByCodeAsync(string? code, string field, CancellationToken ct) =>
        (await AllAsync(ct)).FirstOrDefault(f => f.Code == code) ?? throw Fail.Validation("Proyección desconocida.", field);

    public async Task<LabeledDto> LabelAsync(int formatId, CancellationToken ct)
    {
        var format = await ByIdAsync(formatId, ct);
        return format is null ? new LabeledDto($"formato-{formatId}", $"Formato {formatId}") : new LabeledDto(format.Code, format.Name);
    }

    public async Task<string> NameOfCodeAsync(string code, CancellationToken ct) =>
        (await AllAsync(ct)).FirstOrDefault(f => f.Code == code)?.Name ?? code;
}

public sealed class ReferenceService(
    IReferenceRepository repository, ProjectionCatalog projections, IBusinessClock clock, IOptions<SchedulingOptions> scheduling)
{
    public const string TimeZone = "America/Mexico_City";

    public async Task<ReferenceDto> GetAsync(CancellationToken ct)
    {
        var complexes = await repository.ComplexesAsync(null, ct);
        return new ReferenceDto(
            clock.Now.ToString("yyyy-MM-ddTHH:mm:ss.fffzzz"),
            await repository.CitiesAsync(ct),
            complexes.Select(ToDto).ToList(),
            Labels(Codes.RoomTypes),
            (await projections.AllAsync(ct)).Select(f => new LabeledDto(f.Code, f.Name)).ToList(),
            Labels(Codes.Languages),
            Codes.Ratings.Select(r => new RatingDto(r.Code, r.Description)).ToList(),
            Labels(Codes.MovieCategories),
            Labels(Codes.PromotionKinds),
            await repository.GenresAsync(ct),
            new LimitsDto(scheduling.Value.MaxScreeningsPerBatch, scheduling.Value.CleaningMinutes));
    }

    public static ComplexDto ToDto(ComplexRecord c) => new(
        c.Id.ToString(), c.Version, c.Name, c.Slug, Codes.ComplexKinds.ToCode(c.Kind, "traditional"), c.CityId.ToString(), c.CityName,
        c.Address, c.PostalCode, c.OpenedOn, c.ImageUrl, c.VistaId, TimeZone, c.RoomCount, c.SeatCount);

    private static List<LabeledDto> Labels(CodeMap map) => map.Entries.Select(e => new LabeledDto(e.Code, e.Name)).ToList();
}
