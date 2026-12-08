using Cinepolis.Gestion.Application.Movies;

namespace Cinepolis.Gestion.Tests;

public sealed class MovieShowingTests
{
    private static readonly DateOnly Today = new(2026, 12, 6);

    private static MovieRecord Movie(int upcoming = 0, DateOnly? last = null, DateOnly? added = null, string category = "Cartelera") =>
        new(1, 1, "Película", "pelicula", "A", "DRAMA", 90, "", category, false, null, null, null, null, [], upcoming, last, added);

    [Fact]
    public void Con_funciones_por_venir_sigue_en_cartelera() =>
        Assert.True(MoviesService.IsInShowing(Movie(upcoming: 3, last: new(2025, 1, 1)), Today));

    [Fact]
    public void Con_una_funcion_en_los_ultimos_10_dias_sigue_en_cartelera() =>
        Assert.True(MoviesService.IsInShowing(Movie(last: Today.AddDays(-MoviesService.ShowingWindowDays)), Today));

    [Fact]
    public void Sin_funciones_en_mas_de_10_dias_queda_fuera_de_cartelera() =>
        Assert.False(MoviesService.IsInShowing(Movie(last: Today.AddDays(-MoviesService.ShowingWindowDays - 1)), Today));

    [Fact]
    public void Recien_registrada_sin_funciones_sigue_visible_y_sin_fecha_de_alta_no() =>
        Assert.True(MoviesService.IsInShowing(Movie(added: Today.AddDays(-3)), Today) && !MoviesService.IsInShowing(Movie(), Today));

    [Fact]
    public void En_preventa_nunca_se_archiva_aunque_no_tenga_funciones() =>
        Assert.True(MoviesService.IsInShowing(Movie(category: "Preventa"), Today));
}
