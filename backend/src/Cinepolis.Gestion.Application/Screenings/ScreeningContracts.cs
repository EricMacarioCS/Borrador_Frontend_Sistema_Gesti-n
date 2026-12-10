using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Screenings;

public sealed record ScreeningRoomDto(string Id, int Number, LabeledDto Type);

public sealed record ScreeningDto(
    string Id, long Version, string MovieId, string MovieTitle, string ComplexId, ScreeningRoomDto Room, LabeledDto Projection,
    LabeledDto Language, DateOnly Date, string StartTime, string EndTime, bool EndsNextDay, bool IsPresale, bool Active, bool HasTicketsSold,
    bool IsCancelled);

public sealed record PlanRoomDto(string Id, int Number);

public sealed record PlanRowDto(
    string Key, string MovieId, string MovieTitle, string ComplexId, PlanRoomDto? Room, LabeledDto RoomType, LabeledDto Projection,
    LabeledDto Language, DateOnly Date, string StartTime, string EndTime, bool EndsNextDay, string? Problem, bool ReplacesInactive = false);

public sealed record SchedulePlanDto(bool TooMany, IReadOnlyList<PlanRowDto> Rows);

public sealed record ScheduleInput(
    IReadOnlyList<string>? MovieIds, IReadOnlyList<string>? Languages, IReadOnlyList<string>? ComplexIds, IReadOnlyList<string>? RoomTypes,
    IReadOnlyList<string>? Projections, IReadOnlyList<string>? RoomIds, IReadOnlyList<string>? Dates, IReadOnlyList<string>? Times,
    IReadOnlyList<string>? ExcludedKeys);

/// <summary>Una función exacta: película, sala, fecha, hora, proyección e idioma. <c>IsPresale</c> va a <c>funcion.es_preventa</c>.</summary>
public sealed record ScreeningItemInput(
    string? MovieId, string? ComplexId, string? RoomId, string? Date, string? StartTime, string? Projection, string? Language,
    bool? IsPresale = null);

public sealed record ScreeningListInput(IReadOnlyList<ScreeningItemInput>? Items);

public sealed record ScreeningUpdateInput(
    long? Version, string? RoomId, string? Date, string? StartTime, string? Projection, string? Language, bool? Active);

public sealed record RemovalInput(IReadOnlyList<string>? Ids);

/// <summary>Activar o desactivar las funciones de un complejo en un rango de días. Sin <c>Apply</c> solo dice qué pasaría.</summary>
public sealed record StatusInput(string? ComplexId, string? From, string? To, bool? Active, bool? Apply);
public sealed record StatusSkipDto(string Reason, int Count);
public sealed record StatusSummaryDto(bool Active, bool Applied, int Changed, IReadOnlyList<StatusSkipDto> Skipped);

public sealed record ScreeningRecord(
    int Id, long Version, int MovieId, string MovieTitle, int MovieDuration, int ComplexId, int RoomId, int RoomNumber, string RoomType,
    int FormatId, string Language, DateOnly Date, TimeOnly StartTime, TimeOnly EndTime, bool IsPresale, bool Active,
    bool HasTicketsSold, bool HasReservedSeats, bool IsCancelled = false);

public sealed record RoomForPlanning(int Id, int ComplexId, int Number, string Type, IReadOnlyList<int> FormatIds, bool HasSeatTemplate = true);

public sealed record BookedScreening(int Id, int MovieId, string Title, int RoomId, DateOnly Date, TimeOnly StartTime, TimeOnly EndTime, int FormatId, string Language);

public sealed record MovieForPlanning(int Id, string Title, int DurationMinutes);

public sealed record NewScreening(int MovieId, int RoomId, DateOnly Date, TimeOnly StartTime, TimeOnly EndTime, int FormatId, string Language, bool IsPresale);

public sealed record ScreeningQuery(DateOnly From, DateOnly To, IReadOnlyList<int>? ComplexIds, int? MovieId);

public interface IScreeningRepository
{
    Task<IReadOnlyList<ScreeningRecord>> ListAsync(ScreeningQuery query, CancellationToken ct);
    Task<IReadOnlyList<ScreeningRecord>> GetManyAsync(IReadOnlyList<int> ids, CancellationToken ct);
    Task<long?> LockAsync(int screeningId, CancellationToken ct);
    Task<IReadOnlyList<RoomForPlanning>> RoomsAsync(IReadOnlyList<int> complexIds, CancellationToken ct);
    /// <summary>Bloquea las salas para que dos lotes simultáneos no se traslapen.</summary>
    Task LockRoomsAsync(IReadOnlyList<int> roomIds, CancellationToken ct);
    Task<IReadOnlyList<BookedScreening>> ActiveInRoomsAsync(IReadOnlyList<int> roomIds, DateOnly from, DateOnly to, CancellationToken ct);
    /// <summary>
    /// Inicios de las funciones inactivas: por <c>uq_funcion_logica</c> no admiten otra función a la misma hora en la misma sala.
    /// Las que nunca vendieron boletos se marcan <c>Replaceable</c>: una función nueva a esa hora las reemplaza.
    /// </summary>
    Task<IReadOnlyList<PlanTakenStart>> InactiveStartsAsync(IReadOnlyList<int> roomIds, DateOnly from, DateOnly to, CancellationToken ct);
    Task<IReadOnlyList<MovieForPlanning>> MoviesAsync(IReadOnlyList<int> movieIds, CancellationToken ct);
    Task<IReadOnlyList<int>> InsertManyAsync(IReadOnlyList<NewScreening> screenings, CancellationToken ct);
    Task UpdateAsync(int screeningId, NewScreening values, bool active, CancellationToken ct);
    /// <summary>Vuelve a copiar el plano de la sala, como hace <c>trg_generar_asientos</c> al crear la función.</summary>
    Task RegenerateSeatsAsync(int screeningId, int roomId, CancellationToken ct);
    Task DeleteManyAsync(IReadOnlyList<int> screeningIds, CancellationToken ct);
    /// <summary>Bloquea varias funciones en una sola consulta.</summary>
    Task LockManyAsync(IReadOnlyList<int> screeningIds, CancellationToken ct);
    Task SetActiveAsync(IReadOnlyList<int> screeningIds, bool active, CancellationToken ct);
    /// <summary>Funciones con asientos en un carrito activo que todavía no vence: alguien está comprando.</summary>
    Task<IReadOnlyList<int>> InLiveCartIdsAsync(IReadOnlyList<int> screeningIds, DateTime now, CancellationToken ct);
    /// <summary>Hay algún asiento de estas funciones en un carrito activo que todavía no vence.</summary>
    Task<bool> InLiveCartAsync(IReadOnlyList<int> screeningIds, DateTime now, CancellationToken ct);
    /// <summary>
    /// Quita de <c>detalle_carrito</c> los asientos de estas funciones que están en carritos abandonados o vencidos,
    /// y borra esos carritos si quedan vacíos. El sitio web no los borra y la llave RESTRICT impide borrar los asientos.
    /// Devuelve cuántos renglones quitó.
    /// </summary>
    Task<int> ReleaseStaleCartsAsync(IReadOnlyList<int> screeningIds, DateTime now, CancellationToken ct);
}
