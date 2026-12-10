using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Application.Movies;

public sealed record MediaDto(string? PosterUrl, string? BannerUrl, string? TrailerUrl);
public sealed record CastDto(string Name, string Role);

public sealed record MovieDto(
    string Id, long Version, string Title, string Slug, string Rating, IReadOnlyList<string> Genres, int DurationMinutes, string Synopsis,
    string Category, bool IsSpecialEvent, MediaDto Media, string? VistaId, IReadOnlyList<CastDto> Cast, int UpcomingScreenings,
    bool InShowing, string? LastScreeningDate);

public sealed record MovieInput(
    long? Version, string? Title, string? Slug, string? Rating, IReadOnlyList<string>? Genres, int? DurationMinutes, string? Synopsis,
    string? Category, bool? IsSpecialEvent, MediaDto? Media, string? VistaId, IReadOnlyList<CastInput>? Cast);

public sealed record CastInput(string? Name, string? Role);

public sealed record MovieRecord(
    int Id, long Version, string Title, string Slug, string Rating, string Genre, int DurationMinutes, string Synopsis, string Category,
    bool IsSpecialEvent, string? PosterUrl, string? BannerUrl, string? TrailerUrl, string? VistaId, IReadOnlyList<CastDto> Cast, int UpcomingScreenings,
    DateOnly? LastScreening = null, DateOnly? AddedOn = null);

public sealed record MovieWrite(
    string Title, string Slug, string Rating, string Genre, int DurationMinutes, string Synopsis, string Category, bool IsSpecialEvent,
    string? PosterUrl, string? BannerUrl, string? TrailerUrl, string? VistaId);

public interface IMovieRepository
{
    Task<IReadOnlyList<MovieRecord>> ListAsync(DateOnly today, TimeOnly now, int? movieId, CancellationToken ct);
    Task<long?> LockAsync(int movieId, CancellationToken ct);
    Task<bool> SlugTakenAsync(string slug, int? exceptMovieId, CancellationToken ct);
    Task<int> InsertAsync(MovieWrite movie, CancellationToken ct);
    Task UpdateAsync(int movieId, MovieWrite movie, CancellationToken ct);
    Task ReplaceCastAsync(int movieId, IReadOnlyList<CastDto> cast, CancellationToken ct);
    /// <summary>Fechas de las funciones activas que todavía no empiezan.</summary>
    Task<IReadOnlyList<DateOnly>> UpcomingScreeningDatesAsync(int movieId, DateOnly today, TimeOnly now, CancellationToken ct);
    Task<bool> HasScreeningsAsync(int movieId, CancellationToken ct);
    Task DeleteAsync(int movieId, CancellationToken ct);
}

/// <summary>Catálogo de películas: datos de <c>pelicula</c> y su reparto.</summary>
public sealed class MoviesService(
    IMovieRepository movies, IBusinessClock clock, IAuditLog audit, IUnitOfWork unitOfWork)
{
    /// <summary>
    /// Una película sigue en cartelera si tiene funciones por venir, si tuvo alguna en este periodo o si se registró hace
    /// menos de este periodo (todavía no la programan). Las demás se ocultan del catálogo, sin tocar la base.
    /// </summary>
    public const int ShowingWindowDays = 10;

    public async Task<ListDto<MovieDto>> ListAsync(CancellationToken ct)
    {
        var records = await movies.ListAsync(clock.Today, clock.TimeOfDay, null, ct);
        return ListDto.Of(records.Select(m => ToDto(m, clock.Today)));
    }

    public async Task<MovieDto> CreateAsync(MovieInput input, CancellationToken ct)
    {
        var (write, cast) = Read(input, null);
        var id = await unitOfWork.InTransactionAsync(async token =>
        {
            if (await movies.SlugTakenAsync(write.Slug, null, token)) throw Fail.Duplicate($"Ya existe una película con la URL \"{write.Slug}\".");
            var id = await movies.InsertAsync(write, token);
            await movies.ReplaceCastAsync(id, cast, token);
            await audit.RecordAsync("Películas", $"Registró {write.Title}.", "pelicula", id.ToString(), AuditAction.Insert, token);
            return id;
        }, ct);
        return await GetAsync(id, ct);
    }

    public async Task<MovieDto> UpdateAsync(string routeId, MovieInput input, CancellationToken ct)
    {
        var id = Input.RouteId(routeId);
        var version = Input.Version(input.Version);
        await unitOfWork.InTransactionAsync(async token =>
        {
            var current = await movies.LockAsync(id, token) ?? throw Fail.NotFound();
            if (current != version) throw Fail.VersionConflict(current);
            var existing = (await movies.ListAsync(clock.Today, clock.TimeOfDay, id, token)).Single();
            var (write, cast) = Read(input, existing);
            if (await movies.SlugTakenAsync(write.Slug, id, token)) throw Fail.Duplicate($"Ya existe una película con la URL \"{write.Slug}\".");

            var scheduled = await movies.UpcomingScreeningDatesAsync(id, clock.Today, clock.TimeOfDay, token);
            if (scheduled.Count > 0 && write.DurationMinutes != existing.DurationMinutes)
                throw Fail.InUse($"Tiene {scheduled.Count} funciones programadas. Retíralas para cambiar la duración.");

            await movies.UpdateAsync(id, write, token);
            await movies.ReplaceCastAsync(id, cast, token);
            await audit.RecordAsync("Películas", $"Actualizó {write.Title}.", "pelicula", id.ToString(), AuditAction.Update, token);
            return true;
        }, ct);
        return await GetAsync(id, ct);
    }

    public async Task DeleteAsync(string routeId, long? version, CancellationToken ct)
    {
        var id = Input.RouteId(routeId);
        var expected = Input.Version(version);
        await unitOfWork.InTransactionAsync(async token =>
        {
            var current = await movies.LockAsync(id, token) ?? throw Fail.NotFound();
            if (current != expected) throw Fail.VersionConflict(current);
            var title = (await movies.ListAsync(clock.Today, clock.TimeOfDay, id, token)).Single().Title;
            var scheduled = await movies.UpcomingScreeningDatesAsync(id, clock.Today, clock.TimeOfDay, token);
            if (scheduled.Count > 0) throw Fail.InUse($"Tiene {scheduled.Count} funciones programadas. Retíralas primero en Funciones y horarios.");
            if (await movies.HasScreeningsAsync(id, token))
                throw Fail.InUse("Tiene funciones pasadas o desactivadas: se conserva como historial. Las desactivadas sin ventas se pueden retirar en Funciones y horarios.");
            await movies.DeleteAsync(id, token);
            await audit.RecordAsync("Películas", $"Retiró {title} del catálogo.", "pelicula", id.ToString(), AuditAction.Delete, token);
            return true;
        }, ct);
    }

    private async Task<MovieDto> GetAsync(int id, CancellationToken ct)
    {
        return ToDto((await movies.ListAsync(clock.Today, clock.TimeOfDay, id, ct)).Single(), clock.Today);
    }

    private static (MovieWrite Write, IReadOnlyList<CastDto> Cast) Read(MovieInput input, MovieRecord? current)
    {
        var title = Input.Text(input.Title, "el título", "title", 200);
        var slug = Slug.From(Input.OptionalText(input.Slug, "la URL amigable", "slug", 200) is { Length: > 0 } s ? s : title, 200);
        if (slug.Length == 0) throw Fail.Validation("La URL amigable no es válida.", "slug");
        var rating = Input.Text(input.Rating, "la clasificación", "rating", 5);
        if (Codes.Ratings.All(r => r.Code != rating)) throw Fail.Validation("Clasificación desconocida.", "rating");

        var genres = Input.List(input.Genres, "genres").Select(g => g.Trim()).Where(g => g.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (genres.Count == 0) throw Fail.Validation("Elige al menos un género.", "genres");
        var genre = string.Join(", ", genres);
        if (genre.Length > 100) throw Fail.Validation("Demasiados géneros: el texto no puede pasar de 100 caracteres.", "genres");

        var cast = Input.List(input.Cast, "cast").Select(person =>
        {
            var name = person.Name?.Trim();
            if (string.IsNullOrEmpty(name)) throw Fail.Validation("Cada persona del reparto necesita nombre.", "cast");
            if (name.Length > 150) throw Fail.Validation("Un nombre del reparto es demasiado largo.", "cast");
            return new CastDto(name, person.Role == "director" ? "director" : "actor");
        }).DistinctBy(p => (p.Name.ToLowerInvariant(), p.Role)).ToList();

        var media = input.Media ?? new MediaDto(null, null, null);
        var write = new MovieWrite(
            title, slug, rating, genre,
            Input.Integer(input.DurationMinutes, "La duración", "durationMinutes", 1, 600),
            Input.Text(input.Synopsis, "la sinopsis", "synopsis", 2000),
            Codes.MovieCategories.ToDb(input.Category, "category", current?.Category),
            input.IsSpecialEvent == true,
            Input.NullableText(media.PosterUrl, "el póster", "media", 500),
            Input.NullableText(media.BannerUrl, "la imagen horizontal", "media", 500),
            Input.NullableText(media.TrailerUrl, "el tráiler", "media", 500),
            Input.NullableText(input.VistaId, "el ID de Vista", "vistaId", 50));
        return (write, cast);
    }

    public static bool IsInShowing(MovieRecord m, DateOnly today)
    {
        // Una película en preventa nunca se archiva: si no tiene funciones, el gerente debe verla para programarlas.
        if (m.Category == "Preventa") return true;
        var since = today.AddDays(-ShowingWindowDays);
        return m.UpcomingScreenings > 0 || m.LastScreening >= since || m.AddedOn >= since;
    }

    private static MovieDto ToDto(MovieRecord m, DateOnly today) => new(
        m.Id.ToString(), m.Version, m.Title, m.Slug, m.Rating,
        m.Genre.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
        m.DurationMinutes, m.Synopsis, Codes.MovieCategories.ToCode(m.Category), m.IsSpecialEvent,
        new MediaDto(m.PosterUrl, m.BannerUrl, m.TrailerUrl), m.VistaId, m.Cast, m.UpcomingScreenings,
        IsInShowing(m, today), m.LastScreening?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture));
}
