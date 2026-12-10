namespace Cinepolis.Gestion.Domain.Scheduling;

/// <param name="HasSeats">Tiene plano en <c>asiento_plantilla</c>. Sin plano, la función se crearía sin asientos y no se podría vender.</param>
public sealed record PlanRoom(int Id, int ComplexId, int Number, string Type, IReadOnlyList<string> Projections, bool HasSeats = true);
public sealed record PlanMovie(int Id, string Title, int DurationMinutes);
public sealed record PlanScreening(int MovieId, int RoomId, DateOnly Date, TimeOnly StartTime, string Projection, string Language, int DurationMinutes, string Title);
/// <summary>
/// Inicio de una función inactiva. No ocupa la sala, pero <c>uq_funcion_logica</c> (sala, fecha, hora de inicio) cuenta
/// también las inactivas. Si nunca vendió boletos (<paramref name="Replaceable"/>), la nueva función la reemplaza: se borra
/// al crear la nueva. Si vendió (cancelada con reembolso), es historial y esa hora queda tomada.
/// </summary>
public sealed record PlanTakenStart(int ScreeningId, int RoomId, DateOnly Date, TimeOnly StartTime, bool Replaceable = false);

/// <summary>Solicitud de programación por lote. Los tipos de sala, proyecciones e idiomas van en códigos del contrato.</summary>
public sealed record ScheduleRequest(
    IReadOnlyList<int> MovieIds,
    IReadOnlyList<string> Languages,
    IReadOnlyList<int> ComplexIds,
    IReadOnlyList<string> RoomTypes,
    IReadOnlyList<string> Projections,
    IReadOnlyList<int> RoomIds,
    IReadOnlyList<DateOnly> Dates,
    IReadOnlyList<TimeOnly> Times);

public sealed record PlannedRow(
    string Key,
    PlanMovie Movie,
    int ComplexId,
    string RoomType,
    string Projection,
    string Language,
    DateOnly Date,
    TimeOnly StartTime,
    TimeOnly EndTime,
    bool EndsNextDay,
    PlanRoom? Room,
    string? Problem,
    int? Replaces = null);

public sealed record PlanResult(IReadOnlyList<PlannedRow> Rows, bool TooMany);

public sealed record PlanContext(
    ScheduleRequest Request,
    IReadOnlyList<PlanMovie> Movies,
    IReadOnlyList<PlanRoom> Rooms,
    IReadOnlyList<PlanScreening> Existing,
    DateOnly Today,
    TimeOnly Now,
    int CleaningMinutes,
    int MaxBatch,
    IReadOnlySet<string>? Excluded,
    Func<string, string> RoomTypeName,
    Func<string, string> ProjectionName,
    IReadOnlyList<PlanTakenStart>? TakenStarts = null);

/// <summary>Orden en que se prueban las salas compatibles al asignar una automáticamente.</summary>
public interface IRoomSelectionStrategy
{
    IReadOnlyList<PlanRoom> Order(IEnumerable<PlanRoom> compatibleRooms);
}

/// <summary>Primero las salas que admiten menos proyecciones, para dejar libres las más versátiles.</summary>
public sealed class FewestProjectionsFirst : IRoomSelectionStrategy
{
    public IReadOnlyList<PlanRoom> Order(IEnumerable<PlanRoom> compatibleRooms) =>
        compatibleRooms.OrderBy(room => room.Projections.Count).ThenBy(room => room.Number).ToList();
}

/// <summary>
/// Planeación de un lote de funciones (regla 1 del contrato). Es pura: no toca la base de datos,
/// así que se usa igual en la vista previa y al crear, y se prueba sin infraestructura.
/// </summary>
public sealed class SchedulePlanner(IRoomSelectionStrategy strategy)
{
    private sealed record Busy(long Start, long End, string Title);

    private sealed record Target(int ComplexId, string RoomType, string Projection, IReadOnlyList<PlanRoom> Matching, PlanRoom? Fixed, int WithoutSeats);

    private sealed record Candidate(Target Target, PlanMovie Movie, DateOnly Date, TimeOnly Time, string Language, string Key);

    public PlanResult Plan(PlanContext context)
    {
        var request = context.Request;
        var movies = context.Movies.Where(movie => request.MovieIds.Contains(movie.Id)).ToList();

        var targets = (
            from complexId in request.ComplexIds
            from roomType in request.RoomTypes
            from projection in request.Projections
            let compatible = strategy.Order(context.Rooms.Where(room =>
                room.ComplexId == complexId && room.Type == roomType && room.Projections.Contains(projection)))
            // Solo las salas con plano se asignan; una sin plano elegida a mano da problema.
            let matching = compatible.Where(room => room.HasSeats).ToList()
            let chosen = compatible.Where(room => request.RoomIds.Contains(room.Id)).ToList()
            from fixedRoom in chosen.Count > 0 ? chosen.Cast<PlanRoom?>() : [null]
            select new Target(complexId, roomType, projection, matching, fixedRoom, compatible.Count - matching.Count)).ToList();

        long total = (long)movies.Count * request.Languages.Count * request.Dates.Count * request.Times.Count * targets.Count;
        if (total > context.MaxBatch) return new PlanResult([], TooMany: true);

        var roomsById = context.Rooms.ToDictionary(room => room.Id);
        var busy = new Dictionary<int, List<Busy>>();
        void Occupy(int roomId, long start, int duration, string title)
        {
            if (!busy.TryGetValue(roomId, out var list)) busy[roomId] = list = [];
            list.Add(new Busy(start, start + duration + context.CleaningMinutes, title));
        }

        var takenStarts = (context.TakenStarts ?? []).Where(t => !t.Replaceable).Select(t => (t.RoomId, t.Date, t.StartTime)).ToHashSet();
        var replaceable = (context.TakenStarts ?? []).Where(t => t.Replaceable)
            .GroupBy(t => (t.RoomId, t.Date, t.StartTime)).ToDictionary(g => g.Key, g => g.First().ScreeningId);
        var scheduled = new HashSet<string>();
        foreach (var screening in context.Existing)
        {
            if (!roomsById.TryGetValue(screening.RoomId, out var room)) continue;
            scheduled.Add(DuplicateKey(screening.MovieId, room.ComplexId, screening.Date, screening.StartTime, room.Type, screening.Projection, screening.Language));
            Occupy(room.Id, ClockTime.AbsoluteMinutes(screening.Date, screening.StartTime), screening.DurationMinutes, screening.Title);
        }

        var candidates = (
            from date in request.Dates.Order()
            from time in request.Times.Order()
            from movie in movies
            from language in request.Languages
            from target in targets
            select new Candidate(target, movie, date, time, language, string.Join('|',
                movie.Id, target.ComplexId, ClockTime.FormatDate(date), ClockTime.Format(time), target.RoomType, target.Projection,
                language, target.Fixed?.Id.ToString() ?? "auto"))).ToList();

        // Primero las salas elegidas a mano y luego los formatos con menos salas compatibles.
        var order = candidates.Where(c => c.Target.Fixed is not null)
            .Concat(candidates.Where(c => c.Target.Fixed is null).OrderBy(c => c.Target.Matching.Count));

        var planned = new Dictionary<string, PlannedRow>();
        foreach (var c in order)
        {
            var (endTime, nextDay) = ClockTime.EndOf(c.Time, c.Movie.DurationMinutes);
            var row = new PlannedRow(c.Key, c.Movie, c.Target.ComplexId, c.Target.RoomType, c.Target.Projection, c.Language,
                c.Date, c.Time, endTime, nextDay, c.Target.Fixed, null);
            planned[c.Key] = row;
            if (context.Excluded?.Contains(c.Key) == true) continue;

            var label = $"{context.RoomTypeName(c.Target.RoomType)} {context.ProjectionName(c.Target.Projection)}";
            var problem = BasicProblem(c, context, scheduled, label);
            if (problem is not null)
            {
                planned[c.Key] = row with { Problem = problem };
                continue;
            }

            var start = ClockTime.AbsoluteMinutes(c.Date, c.Time);
            var finish = start + c.Movie.DurationMinutes + context.CleaningMinutes;
            Busy? Clash(PlanRoom room) =>
                takenStarts.Contains((room.Id, c.Date, c.Time)) ? new Busy(start, start, $"una función cancelada con boletos vendidos que empezaba a las {ClockTime.Format(c.Time)}")
                : busy.TryGetValue(room.Id, out var list) ? list.FirstOrDefault(b => start < b.End && b.Start < finish) : null;

            var free = c.Target.Matching.Where(room => Clash(room) is null).ToList();
            var assigned = c.Target.Fixed ?? free.FirstOrDefault();
            if (assigned is null)
            {
                var detail = c.Target.Matching.Count <= 2
                    ? ": " + string.Join(", ", c.Target.Matching.Select(r => $"sala {r.Number} ocupada por {Clash(r)!.Title}"))
                    : "";
                planned[c.Key] = row with { Problem = $"No quedan salas {label} libres{detail}" };
                continue;
            }

            var conflict = Clash(assigned);
            if (conflict is not null)
            {
                var others = free.Count > 0 ? ". Libres: " + string.Join(", ", free.Select(r => r.Number).Order()) : "";
                planned[c.Key] = row with { Problem = $"Sala {assigned.Number} ocupada por {conflict.Title}{others}" };
                continue;
            }

            planned[c.Key] = row with { Room = assigned, Replaces = replaceable.TryGetValue((assigned.Id, c.Date, c.Time), out var old) ? old : null };
            Occupy(assigned.Id, start, c.Movie.DurationMinutes, c.Movie.Title);
        }

        return new PlanResult(candidates.Select(c => planned[c.Key]).ToList(), TooMany: false);
    }

    private static string? BasicProblem(Candidate c, PlanContext context, HashSet<string> scheduled, string label)
    {
        if (c.Date < context.Today || (c.Date == context.Today && c.Time <= context.Now)) return "El horario ya pasó";
        if (scheduled.Contains(DuplicateKey(c.Movie.Id, c.Target.ComplexId, c.Date, c.Time, c.Target.RoomType, c.Target.Projection, c.Language)))
            return "Esta función ya está programada";
        if (c.Target.Fixed is { HasSeats: false } room) return $"La sala {room.Number} no tiene plano de asientos: no se puede programar en ella";
        if (c.Target.Matching.Count == 0)
            return c.Target.WithoutSeats > 0 ? $"Las salas {label} del complejo no tienen plano de asientos" : $"El complejo no tiene salas {label}";
        return null;
    }

    private static string DuplicateKey(int movieId, int complexId, DateOnly date, TimeOnly time, string roomType, string projection, string language) =>
        string.Join('|', movieId, complexId, ClockTime.FormatDate(date), ClockTime.Format(time), roomType, projection, language);
}
