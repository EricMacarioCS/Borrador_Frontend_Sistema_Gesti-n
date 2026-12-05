namespace Cinepolis.Gestion.Domain.Movies;

/// <summary>Fechas de cartelera de una película.</summary>
public sealed record MovieDates(DateOnly? ReleaseDate, DateOnly? PresaleFrom, DateOnly? LastDay)
{
    public static readonly MovieDates None = new(null, null, null);

    /// <summary>Igual que <c>movieDatesProblem</c> del frontend.</summary>
    public string? Problem()
    {
        if (ReleaseDate is null) return PresaleFrom is not null || LastDay is not null ? "Escribe la fecha de estreno." : null;
        if (PresaleFrom > ReleaseDate) return "La preventa debe empezar antes del estreno.";
        if (LastDay < ReleaseDate) return "El último día no puede ser anterior al estreno.";
        return null;
    }

    public bool Covers(DateOnly date) => (ReleaseDate is null || date >= ReleaseDate) && (LastDay is null || date <= LastDay);

    /// <summary>Una función es de preventa si es del estreno en adelante y hoy todavía no se estrena.</summary>
    public bool IsPresale(DateOnly screeningDate, DateOnly today) =>
        ReleaseDate is { } release && PresaleFrom is not null && screeningDate >= release && today < release;
}
