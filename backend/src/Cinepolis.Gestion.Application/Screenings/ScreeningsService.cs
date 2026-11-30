using System.Text.Json;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Application.Movies;
using Cinepolis.Gestion.Application.Reference;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;
using Microsoft.Extensions.Options;

namespace Cinepolis.Gestion.Application.Screenings;

/// <summary>Funciones: consulta, programación por lote, edición y retiro (reglas 1 a 3 del contrato).</summary>
public sealed class ScreeningsService(
    IScreeningRepository screenings,
    MovieDatesStore movieDates,
    ProjectionCatalog projections,
    SchedulePlanner planner,
    ICurrentUser user,
    IBusinessClock clock,
    IAuditLog audit,
    IUnitOfWork unitOfWork,
    IIdempotencyStore idempotency,
    IOptions<SchedulingOptions> options)
{
    private const int MaxRangeDays = 120;

    public async Task<ListDto<ScreeningDto>> ListAsync(string? from, string? to, string? complexId, string? movieId, CancellationToken ct)
    {
        if (from is null || to is null) throw Fail.Malformed("Faltan las fechas from y to.");
        var start = ClockTime.ParseDate(from, "from", "Desde");
        var end = ClockTime.ParseDate(to, "to", "Hasta");
        if (end < start || end.DayNumber - start.DayNumber > MaxRangeDays)
            throw Fail.Validation($"El rango de fechas debe ser de hasta {MaxRangeDays} días.", "to");

        IReadOnlyList<int>? complexes = user.ComplexIds;
        if (!string.IsNullOrEmpty(complexId))
        {
            var requested = Input.BodyId(complexId, "El complejo", "complexId");
            complexes = user.InScope(requested) ? [requested] : [];
        }
        int? movie = string.IsNullOrEmpty(movieId) ? null : Input.BodyId(movieId, "La película", "movieId");

        var records = await screenings.ListAsync(new ScreeningQuery(start, end, complexes, movie), ct);
        var items = new List<ScreeningDto>(records.Count);
        foreach (var record in records) items.Add(await ToDtoAsync(record, ct));
        return new ListDto<ScreeningDto>(items);
    }

    public async Task<SchedulePlanDto> PreviewAsync(ScheduleInput input, CancellationToken ct)
    {
        var request = await ReadRequestAsync(input, ct);
        var result = await PlanAsync(request, excluded: null, lockRooms: false, ct);
        return new SchedulePlanDto(result.TooMany, await ToDtoAsync(result.Rows, ct));
    }

    public async Task<ListDto<ScreeningDto>> CreateBatchAsync(ScheduleInput input, string? idempotencyKey, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(idempotencyKey)) throw Fail.Malformed("Falta Idempotency-Key.");
        var fingerprint = JsonSerializer.Serialize(input);

        return await idempotency.RunAsync($"{user.UserId}|screening-batch", idempotencyKey, fingerprint, async () =>
        {
            var request = await ReadRequestAsync(input, ct);
            var excluded = (input.ExcludedKeys ?? []).ToHashSet();
            var ids = await unitOfWork.InTransactionAsync(async token =>
            {
                // Se vuelve a planear: pudo pasar la hora o alguien más pudo programar en esas salas.
                var result = await PlanAsync(request, excluded, lockRooms: true, token);
                if (result.TooMany) throw Fail.Validation($"El lote supera {options.Value.MaxScreeningsPerBatch} funciones.");
                var rows = result.Rows.Where(r => r.Problem is null && r.Room is not null && !excluded.Contains(r.Key)).ToList();
                if (rows.Count == 0) throw Fail.Validation("No hay funciones válidas para crear.");

                var allDates = await movieDates.AllAsync(token);
                var created = new List<NewScreening>();
                foreach (var row in rows)
                {
                    var format = await projections.ByCodeAsync(row.Projection, "projections", token);
                    var isPresale = allDates.TryGetValue(row.Movie.Id, out var d) && d.IsPresale(row.Date, clock.Today);
                    created.Add(new NewScreening(row.Movie.Id, row.Room!.Id, row.Date, row.StartTime, row.EndTime, format.FormatId,
                        Codes.Languages.ToDb(row.Language, "languages"), isPresale));
                }
                var ids = await screenings.InsertManyAsync(created, token);
                var titles = string.Join(", ", rows.Select(r => r.Movie.Title).Distinct());
                await audit.RecordAsync("Funciones", $"Programó {ids.Count} {(ids.Count == 1 ? "función" : "funciones")} de {titles}.",
                    "funcion", string.Join(",", ids.Take(20)), AuditAction.Insert, token);
                return ids;
            }, ct);

            var records = await screenings.GetManyAsync(ids, ct);
            var items = new List<ScreeningDto>(records.Count);
            foreach (var record in records) items.Add(await ToDtoAsync(record, ct));
            return new ListDto<ScreeningDto>(items);
        }, ct);
    }

    public async Task<ScreeningDto> UpdateAsync(string routeId, ScreeningUpdateInput input, CancellationToken ct)
    {
        var id = Input.RouteId(routeId);
        var version = Input.Version(input.Version);
        var roomId = Input.BodyId(input.RoomId, "La sala", "roomId");
        var date = ClockTime.ParseDate(input.Date, "date", "Fecha");
        var start = ClockTime.Parse(input.StartTime, "startTime");
        var format = await projections.ByCodeAsync(input.Projection, "projection", ct);
        var language = Codes.Languages.ToDb(input.Language, "language");
        var active = input.Active != false;

        await unitOfWork.InTransactionAsync(async token =>
        {
            var current = await screenings.LockAsync(id, token) ?? throw Fail.NotFound();
            if (current != version) throw Fail.VersionConflict(current);
            var screening = (await screenings.GetManyAsync([id], token)).Single();
            user.RequireScope(screening.ComplexId);
            var room = (await screenings.RoomsAsync([screening.ComplexId], token)).FirstOrDefault(r => r.Id == roomId)
                ?? throw Fail.Validation("La sala no existe en este complejo.", "roomId");
            await screenings.LockRoomsAsync([roomId], token);

            if (!IsUpcoming(screening.Date, screening.StartTime)) throw Fail.InUse("La función ya empezó: no se puede modificar.");
            var moves = roomId != screening.RoomId || date != screening.Date || start != screening.StartTime || !active;
            if (moves && (screening.HasTicketsSold || screening.HasReservedSeats))
                throw Fail.InUse("La función ya tiene boletos vendidos o apartados: no se puede mover ni desactivar.");
            if (!room.FormatIds.Contains(format.FormatId))
                throw Fail.Validation($"La sala {room.Number} no proyecta en {format.Name}.", "projection");
            var dates = await movieDates.GetAsync(screening.MovieId, token);
            if (!dates.Covers(date)) throw Fail.Validation("La fecha está fuera de la exhibición de la película.", "date");
            if (moves && active && !IsUpcoming(date, start)) throw Fail.Validation("El horario ya pasó.", "startTime");

            var (end, _) = ClockTime.EndOf(start, screening.MovieDuration);
            if (active) await EnsureRoomIsFreeAsync(id, room, date, start, screening.MovieDuration, token);

            await screenings.UpdateAsync(id, new NewScreening(screening.MovieId, roomId, date, start, end, format.FormatId, language,
                dates.IsPresale(date, clock.Today)), active, token);
            if (roomId != screening.RoomId) await screenings.RegenerateSeatsAsync(id, roomId, token);
            await audit.RecordAsync("Funciones", $"Modificó {screening.MovieTitle} del {ClockTime.FormatDate(screening.Date)} a las {ClockTime.Format(screening.StartTime)}.",
                "funcion", id.ToString(), AuditAction.Update, token);
            return true;
        }, ct);
        return await ToDtoAsync((await screenings.GetManyAsync([id], ct)).Single(), ct);
    }

    public async Task RemoveAsync(RemovalInput input, CancellationToken ct)
    {
        var ids = Input.List(input.Ids, "ids").Select(id => Input.BodyId(id, "La función", "ids")).Distinct().ToList();
        if (ids.Count == 0) throw Fail.Validation("Elige al menos una función.", "ids");
        await unitOfWork.InTransactionAsync(async token =>
        {
            foreach (var id in ids) _ = await screenings.LockAsync(id, token) ?? throw Fail.NotFound();
            var targets = await screenings.GetManyAsync(ids, token);
            foreach (var screening in targets)
            {
                user.RequireScope(screening.ComplexId);
                if (screening.HasTicketsSold) throw Fail.InUse("Una de las funciones ya tiene boletos vendidos: no se puede retirar.");
                if (screening.HasReservedSeats) throw Fail.InUse("Una de las funciones tiene asientos apartados en un carrito: inténtalo cuando expire.");
                if (!IsUpcoming(screening.Date, screening.StartTime)) throw Fail.InUse("Una de las funciones ya empezó: se conserva como historial.");
            }
            await screenings.DeleteManyAsync(ids, token);
            await audit.RecordAsync("Funciones", $"Retiró {ids.Count} {(ids.Count == 1 ? "función" : "funciones")}.",
                "funcion", string.Join(",", ids.Take(20)), AuditAction.Delete, token);
            return true;
        }, ct);
    }

    private bool IsUpcoming(DateOnly date, TimeOnly start) =>
        date > clock.Today || (date == clock.Today && start > clock.TimeOfDay);

    private async Task EnsureRoomIsFreeAsync(int screeningId, RoomForPlanning room, DateOnly date, TimeOnly start, int duration, CancellationToken ct)
    {
        var cleaning = options.Value.CleaningMinutes;
        var begin = ClockTime.AbsoluteMinutes(date, start);
        var finish = begin + duration + cleaning;
        var others = await screenings.ActiveInRoomsAsync([room.Id], date.AddDays(-1), date.AddDays(1), ct);
        var clash = others.FirstOrDefault(other =>
        {
            if (other.Id == screeningId) return false;
            var otherStart = ClockTime.AbsoluteMinutes(other.Date, other.StartTime);
            var otherEnd = otherStart + ClockTime.DurationBetween(other.StartTime, other.EndTime) + cleaning;
            return begin < otherEnd && otherStart < finish;
        });
        if (clash is not null)
            throw Fail.ScheduleConflict($"La sala {room.Number} está ocupada por {clash.Title} a las {ClockTime.Format(clash.StartTime)}.");
    }

    private async Task<ScheduleRequest> ReadRequestAsync(ScheduleInput input, CancellationToken ct)
    {
        var movieIds = Input.List(input.MovieIds, "movieIds").Select(id => Input.BodyId(id, "La película", "movieIds")).Distinct().ToList();
        var languages = Input.List(input.Languages, "languages").Distinct().ToList();
        var complexIds = Input.List(input.ComplexIds, "complexIds").Select(id => Input.BodyId(id, "El complejo", "complexIds")).Distinct().ToList();
        var roomTypes = Input.List(input.RoomTypes, "roomTypes").Distinct().ToList();
        var projectionCodes = Input.List(input.Projections, "projections").Distinct().ToList();
        var roomIds = Input.List(input.RoomIds ?? [], "roomIds").Select(id => Input.BodyId(id, "La sala", "roomIds")).Distinct().ToList();
        var rawDates = Input.List(input.Dates, "dates");
        var rawTimes = Input.List(input.Times, "times");

        if (movieIds.Count == 0 || languages.Count == 0 || complexIds.Count == 0 || roomTypes.Count == 0 ||
            projectionCodes.Count == 0 || rawDates.Count == 0 || rawTimes.Count == 0)
            throw Fail.Validation("Completa los cuatro pasos.");
        if (rawTimes.Any(t => !ClockTime.IsValid(t))) throw Fail.Validation("Hay un horario inválido.", "times");
        var dates = rawDates.Select(d => ClockTime.ParseDate(d, "dates", "Hay una fecha inválida")).Distinct().ToList();
        var times = rawTimes.Select(t => ClockTime.Parse(t, "times")).Distinct().ToList();
        if (languages.Any(l => !Codes.Languages.IsKnownCode(l))) throw Fail.Validation("Idioma desconocido.", "languages");
        if (roomTypes.Any(t => !Codes.RoomTypes.IsKnownCode(t))) throw Fail.Validation("Tipo de sala desconocido.", "roomTypes");
        foreach (var code in projectionCodes) await projections.ByCodeAsync(code, "projections", ct);
        foreach (var complexId in complexIds) user.RequireScope(complexId);

        return new ScheduleRequest(movieIds, languages, complexIds, roomTypes, projectionCodes, roomIds, dates, times);
    }

    private async Task<PlanResult> PlanAsync(ScheduleRequest request, IReadOnlySet<string>? excluded, bool lockRooms, CancellationToken ct)
    {
        var formats = await projections.AllAsync(ct);
        string CodeOf(int formatId) => formats.FirstOrDefault(f => f.FormatId == formatId)?.Code ?? $"formato-{formatId}";

        var rooms = (await screenings.RoomsAsync(request.ComplexIds, ct))
            .Select(r => new PlanRoom(r.Id, r.ComplexId, r.Number, Codes.RoomTypes.ToCode(r.Type), r.FormatIds.Select(CodeOf).ToList()))
            .ToList();
        if (lockRooms) await screenings.LockRoomsAsync(rooms.Select(r => r.Id).ToList(), ct);

        var allDates = await movieDates.AllAsync(ct);
        var movies = (await screenings.MoviesAsync(request.MovieIds, ct)).Select(m =>
        {
            var d = allDates.GetValueOrDefault(m.Id);
            return new PlanMovie(m.Id, m.Title, m.DurationMinutes, d?.ReleaseDate, d?.LastDay);
        }).ToList();

        var existing = request.Dates.Count == 0 ? [] : await screenings.ActiveInRoomsAsync(
            rooms.Select(r => r.Id).ToList(), request.Dates.Min().AddDays(-1), request.Dates.Max().AddDays(1), ct);

        var context = new PlanContext(
            request, movies, rooms,
            existing.Select(s => new PlanScreening(s.MovieId, s.RoomId, s.Date, s.StartTime, CodeOf(s.FormatId),
                Codes.Languages.ToCode(s.Language), ClockTime.DurationBetween(s.StartTime, s.EndTime), s.Title)).ToList(),
            clock.Today, clock.TimeOfDay, options.Value.CleaningMinutes, options.Value.MaxScreeningsPerBatch, excluded,
            Codes.RoomTypes.NameOf,
            code => formats.FirstOrDefault(f => f.Code == code)?.Name ?? code);
        return planner.Plan(context);
    }

    private async Task<IReadOnlyList<PlanRowDto>> ToDtoAsync(IReadOnlyList<PlannedRow> rows, CancellationToken ct)
    {
        var result = new List<PlanRowDto>(rows.Count);
        foreach (var row in rows)
        {
            result.Add(new PlanRowDto(
                row.Key, row.Movie.Id.ToString(), row.Movie.Title, row.ComplexId.ToString(),
                row.Room is null ? null : new PlanRoomDto(row.Room.Id.ToString(), row.Room.Number),
                new LabeledDto(row.RoomType, Codes.RoomTypes.NameOf(row.RoomType)),
                new LabeledDto(row.Projection, await projections.NameOfCodeAsync(row.Projection, ct)),
                new LabeledDto(row.Language, Codes.Languages.NameOf(row.Language)),
                row.Date, ClockTime.Format(row.StartTime), ClockTime.Format(row.EndTime), row.EndsNextDay, row.Problem));
        }
        return result;
    }

    private async Task<ScreeningDto> ToDtoAsync(ScreeningRecord s, CancellationToken ct)
    {
        var roomType = Codes.RoomTypes.ToCode(s.RoomType, "traditional");
        var language = Codes.Languages.ToCode(s.Language);
        return new ScreeningDto(
            s.Id.ToString(), s.Version, s.MovieId.ToString(), s.MovieTitle, s.ComplexId.ToString(),
            new ScreeningRoomDto(s.RoomId.ToString(), s.RoomNumber, new LabeledDto(roomType, Codes.RoomTypes.NameOf(roomType))),
            await projections.LabelAsync(s.FormatId, ct),
            new LabeledDto(language, Codes.Languages.NameOf(language)),
            s.Date, ClockTime.Format(s.StartTime), ClockTime.Format(s.EndTime), s.EndTime < s.StartTime || s.EndTime == s.StartTime,
            s.IsPresale, s.Active, s.HasTicketsSold);
    }
}
