using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Domain.Movies;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Movies;

/// <summary>
/// Fechas de cartelera por película. La tabla <c>pelicula</c> todavía no tiene estas columnas
/// (<c>docs/pendientes-bd.md</c>, punto 1); mientras tanto viven en el almacén de documentos.
/// </summary>
public sealed class MovieDatesStore(IDocumentStore documents)
{
    private const string Key = "movie-dates";

    public sealed record Entry(string? ReleaseDate, string? PresaleFrom, string? LastDay);

    public async Task<IReadOnlyDictionary<int, MovieDates>> AllAsync(CancellationToken ct)
    {
        var document = await documents.GetAsync<Dictionary<string, Entry>>(Key, ct);
        return (document?.Value ?? []).ToDictionary(pair => int.Parse(pair.Key), pair => ToDates(pair.Value));
    }

    public async Task<MovieDates> GetAsync(int movieId, CancellationToken ct) =>
        (await AllAsync(ct)).GetValueOrDefault(movieId, MovieDates.None);

    public Task SetAsync(int movieId, MovieDates dates, CancellationToken ct) =>
        documents.MutateAsync<Dictionary<string, Entry>>(Key, current =>
        {
            var map = current ?? [];
            if (dates == MovieDates.None) map.Remove(movieId.ToString());
            else map[movieId.ToString()] = new Entry(Format(dates.ReleaseDate), Format(dates.PresaleFrom), Format(dates.LastDay));
            return map;
        }, ct);

    public Task RemoveAsync(int movieId, CancellationToken ct) => SetAsync(movieId, MovieDates.None, ct);

    private static MovieDates ToDates(Entry entry) => new(Parse(entry.ReleaseDate), Parse(entry.PresaleFrom), Parse(entry.LastDay));
    private static DateOnly? Parse(string? value) => value is null ? null : DateOnly.Parse(value, System.Globalization.CultureInfo.InvariantCulture);
    private static string? Format(DateOnly? value) => value is null ? null : ClockTime.FormatDate(value.Value);
}
