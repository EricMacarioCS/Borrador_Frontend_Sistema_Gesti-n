using System.Net;

namespace Cinepolis.Gestion.IntegrationTests.Infrastructure;

/// <summary>Datos para las peticiones. Cada prueba crea lo suyo con nombres únicos para no chocar con las demás.</summary>
public static class TestData
{
    private static readonly TimeZoneInfo Business = TimeZoneInfo.FindSystemTimeZoneById("America/Mexico_City");

    /// <summary>Fecha de hoy en los complejos.</summary>
    public static DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, Business).DateTime);

    public static string Date(int daysFromToday) => Today.AddDays(daysFromToday).ToString("yyyy-MM-dd");

    public static string Unique(string prefix) => $"{prefix} {Guid.NewGuid().ToString("N")[..8]}";

    public static object Money(long cents) => new { amount = cents, currency = "MXN" };

    /// <summary>Película en cartelera de hoy a 60 días.</summary>
    public static object Movie(string title, int durationMinutes = 95, long? version = null) => new
    {
        version,
        title,
        rating = "B",
        genres = new[] { "DRAMA" },
        durationMinutes,
        synopsis = "Sinopsis de prueba.",
        category = "cartelera",
        isSpecialEvent = false,
        media = new { },
        cast = new[] { new { name = "Persona de Prueba", role = "director" } },
        releaseDate = Date(0),
        presaleFrom = (string?)null,
        lastDay = Date(60)
    };

    public static async Task<ApiResponse> CreateMovieAsync(ApiClient admin, string? title = null) =>
        (await admin.PostAsync("movies", Movie(title ?? Unique("Película")))).Expect(HttpStatusCode.Created);

    /// <summary>Lote de funciones en salas tradicionales 2D.</summary>
    public static object Schedule(string movieId, string complexId, string date, params string[] times) => new
    {
        movieIds = new[] { movieId },
        languages = new[] { "es" },
        complexIds = new[] { complexId },
        roomTypes = new[] { "traditional" },
        projections = new[] { "2d" },
        roomIds = Array.Empty<string>(),
        dates = new[] { date },
        times,
        excludedKeys = Array.Empty<string>()
    };
}
