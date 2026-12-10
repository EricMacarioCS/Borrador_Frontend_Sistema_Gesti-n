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

    /// <summary>Revisa una lista exacta de funciones, en orden: cada una cuenta las anteriores como ocupadas.</summary>
    public async Task<SchedulePlanDto> PreviewListAsync(ScreeningListInput input, CancellationToken ct)
    {
        var items = await ReadItemsAsync(input, ct);
        var rows = await PlanListAsync(items.Select(i => i.Request).ToList(), lockRooms: false, ct);
        return new SchedulePlanDto(false, await ToDtoAsync(rows, ct));
    }

    /// <summary>Crea las funciones válidas de la lista. Vuelve a revisar todo dentro de la transacción.</summary>
    public async Task<ListDto<ScreeningDto>> CreateListAsync(ScreeningListInput input, string? idempotencyKey, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(idempotencyKey)) throw Fail.Malformed("Falta Idempotency-Key.");
        var fingerprint = JsonSerializer.Serialize(input);

        return await idempotency.RunAsync($"{user.UserId}|screening-list", idempotencyKey, fingerprint, async () =>
        {
            var items = await ReadItemsAsync(input, ct);
            var ids = await unitOfWork.InTransactionAsync(async token =>
            {
                // Un renglón por elemento y en el mismo orden: así cada función conserva su marca de preventa.
                var planned = await PlanListAsync(items.Select(i => i.Request).ToList(), lockRooms: true, token);
                var rows = planned.Select((row, index) => (Row: row, items[index].Presale))
                    .Where(x => x.Row.Problem is null && x.Row.Room is not null).ToList();
                if (rows.Count == 0) throw Fail.Validation("No hay funciones válidas para crear.");
                return await InsertRowsAsync(rows, token);
            }, ct);
            return await ToListAsync(ids, ct);
        }, ct);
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
                return await InsertRowsAsync(rows.Select(r => (r, false)).ToList(), token);
            }, ct);
            return await ToListAsync(ids, ct);
        }, ct);
    }

    /// <param name="rows">Cada función con su marca de preventa (<c>funcion.es_preventa</c>).</param>
    private async Task<IReadOnlyList<int>> InsertRowsAsync(IReadOnlyList<(PlannedRow Row, bool Presale)> rows, CancellationToken ct)
    {
        // Las funciones desactivadas que nunca vendieron y empiezan a la misma hora en la misma sala se reemplazan.
        var replaced = rows.Where(r => r.Row.Replaces is not null).Select(r => r.Row.Replaces!.Value).Distinct().ToList();
        if (replaced.Count > 0) await ReplaceInactiveAsync(replaced, ct);
        var created = new List<NewScreening>();
        foreach (var (row, presale) in rows)
        {
            var format = await projections.ByCodeAsync(row.Projection, "projections", ct);
            created.Add(new NewScreening(row.Movie.Id, row.Room!.Id, row.Date, row.StartTime, row.EndTime, format.FormatId,
                Codes.Languages.ToDb(row.Language, "languages"), presale));
        }
        var ids = await screenings.InsertManyAsync(created, ct);
        var titles = string.Join(", ", rows.Select(r => r.Row.Movie.Title).Distinct());
        await audit.RecordAsync("Funciones", $"Programó {ids.Count} {(ids.Count == 1 ? "función" : "funciones")} de {titles}.",
            "funcion", string.Join(",", ids.Take(20)), AuditAction.Insert, ct);
        return ids;
    }

    private async Task<ListDto<ScreeningDto>> ToListAsync(IReadOnlyList<int> ids, CancellationToken ct)
    {
        var records = await screenings.GetManyAsync(ids, ct);
        var items = new List<ScreeningDto>(records.Count);
        foreach (var record in records) items.Add(await ToDtoAsync(record, ct));
        return new ListDto<ScreeningDto>(items);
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
            // Igual que al desactivar por día o semana: alguien a medio pago no debe quedarse con una función que ya no se vende.
            if (moves && screening.Active &&
                (await screenings.InLiveCartIdsAsync([id], clock.Today.ToDateTime(clock.TimeOfDay), token)).Count > 0)
                throw Fail.InUse("Alguien está comprando boletos de esta función en este momento: inténtalo cuando termine o expire su carrito.");
            // Quien ya compró pagó esa proyección (2D, 3D, con o sin lentes) y ese idioma: no se le cambian.
            var changesWhatWasSold = format.FormatId != screening.FormatId || !string.Equals(language, screening.Language, StringComparison.OrdinalIgnoreCase);
            if (changesWhatWasSold && (screening.HasTicketsSold || screening.HasReservedSeats))
                throw Fail.InUse("La función ya tiene boletos vendidos o apartados: no se puede cambiar la proyección ni el idioma.");
            if (!room.FormatIds.Contains(format.FormatId))
                throw Fail.Validation($"La sala {room.Number} no proyecta en {format.Name}.", "projection");
            if (roomId != screening.RoomId && !room.HasSeatTemplate)
                throw Fail.Validation($"La sala {room.Number} no tiene plano de asientos: no se puede programar en ella.", "roomId");
            if (moves && active && !IsUpcoming(date, start)) throw Fail.Validation("El horario ya pasó.", "startTime");

            var (end, _) = ClockTime.EndOf(start, screening.MovieDuration);
            if (active) await EnsureRoomIsFreeAsync(id, room, date, start, screening.MovieDuration, token);
            if (roomId != screening.RoomId || date != screening.Date || start != screening.StartTime)
            {
                var inTheWay = (await screenings.InactiveStartsAsync([roomId], date, date, token))
                    .Where(t => t.StartTime == start && t.ScreeningId != id && t.Replaceable).Select(t => t.ScreeningId).ToList();
                if (inTheWay.Count > 0) await ReplaceInactiveAsync(inTheWay, token);
            }

            await screenings.UpdateAsync(id, new NewScreening(screening.MovieId, roomId, date, start, end, format.FormatId, language,
                screening.IsPresale), active, token);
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
                if (!IsUpcoming(screening.Date, screening.StartTime)) throw Fail.InUse("Una de las funciones ya empezó: se conserva como historial.");
            }
            var released = await DeleteScreeningsAsync(ids, token);
            var detail = released > 0 ? $" Se quitaron {released} {(released == 1 ? "asiento" : "asientos")} de carritos vencidos." : "";
            await audit.RecordAsync("Funciones", $"Retiró {ids.Count} {(ids.Count == 1 ? "función" : "funciones")}.{detail}",
                "funcion", string.Join(",", ids.Take(20)), AuditAction.Delete, token);
            return true;
        }, ct);
    }

    /// <summary>
    /// Activa o desactiva todas las funciones de un complejo en un rango (un día o una semana). Desactivar no borra:
    /// la función deja de venderse y se puede volver a activar. Se salta lo que no se puede cambiar y dice por qué.
    /// </summary>
    public async Task<StatusSummaryDto> SetStatusAsync(StatusInput input, CancellationToken ct)
    {
        var complexId = Input.BodyId(input.ComplexId, "El complejo", "complexId");
        user.RequireScope(complexId);
        var from = ClockTime.ParseDate(input.From, "from", "Desde");
        var to = ClockTime.ParseDate(input.To, "to", "Hasta");
        if (to < from || to.DayNumber - from.DayNumber > 13) throw Fail.Validation("El rango debe ser de 1 a 14 días.", "to");
        var active = input.Active ?? throw Fail.Validation("Indica si se activan o se desactivan.", "active");
        var apply = input.Apply == true;
        var cleaning = options.Value.CleaningMinutes;

        return await unitOfWork.InTransactionAsync(async token =>
        {
            // Solo las que no han empezado y están en el otro estado.
            var listed = (await screenings.ListAsync(new ScreeningQuery(from, to, [complexId], null), token))
                .Where(s => s.Active != active && IsUpcoming(s.Date, s.StartTime)).Select(s => s.Id).ToList();
            if (apply && listed.Count > 0) await screenings.LockManyAsync(listed, token);
            var targets = listed.Count == 0 ? [] : (await screenings.GetManyAsync(listed, token))
                .Where(s => s.Active != active).OrderBy(s => s.Date).ThenBy(s => s.StartTime).ToList();

            var skipped = new Dictionary<string, int>();
            void Skip(string reason) => skipped[reason] = skipped.GetValueOrDefault(reason) + 1;
            var changing = new List<ScreeningRecord>();

            if (!active)
            {
                var now = clock.Today.ToDateTime(clock.TimeOfDay);
                var inCart = targets.Count == 0 ? [] : (await screenings.InLiveCartIdsAsync(targets.Select(s => s.Id).ToList(), now, token)).ToHashSet();
                foreach (var s in targets)
                {
                    if (s.HasTicketsSold || s.HasReservedSeats) Skip("Tienen boletos vendidos o apartados: para quitarlas usa Cancelar.");
                    else if (inCart.Contains(s.Id)) Skip("Alguien está comprando boletos en este momento.");
                    else changing.Add(s);
                }
            }
            else if (targets.Count > 0)
            {
                var rooms = (await screenings.RoomsAsync([complexId], token)).ToDictionary(r => r.Id);
                if (apply) await screenings.LockRoomsAsync(rooms.Keys.ToList(), token);
                var busy = (await screenings.ActiveInRoomsAsync(rooms.Keys.ToList(), from.AddDays(-1), to.AddDays(1), token))
                    .Select(b => (b.RoomId, Start: ClockTime.AbsoluteMinutes(b.Date, b.StartTime),
                        End: ClockTime.AbsoluteMinutes(b.Date, b.StartTime) + ClockTime.DurationBetween(b.StartTime, b.EndTime) + cleaning))
                    .ToList();
                foreach (var s in targets)
                {
                    var start = ClockTime.AbsoluteMinutes(s.Date, s.StartTime);
                    var end = start + ClockTime.DurationBetween(s.StartTime, s.EndTime) + cleaning;
                    if (s.IsCancelled) Skip("Se cancelaron con reembolso: para volver a venderlas prográmalas de nuevo.");
                    else if (!rooms.TryGetValue(s.RoomId, out var room) || !room.HasSeatTemplate) Skip("Su sala no tiene plano de asientos.");
                    else if (busy.Any(b => b.RoomId == s.RoomId && start < b.End && b.Start < end)) Skip("Su sala ya está ocupada por otra función a esa hora.");
                    else
                    {
                        changing.Add(s);
                        busy.Add((s.RoomId, start, end));
                    }
                }
            }

            if (apply && changing.Count > 0)
            {
                var ids = changing.Select(s => s.Id).ToList();
                await screenings.SetActiveAsync(ids, active, token);
                var days = from == to ? $"del {ClockTime.FormatDate(from)}" : $"del {ClockTime.FormatDate(from)} al {ClockTime.FormatDate(to)}";
                await audit.RecordAsync("Funciones", $"{(active ? "Activó" : "Desactivó")} {ids.Count} {(ids.Count == 1 ? "función" : "funciones")} {days}.",
                    "funcion", string.Join(",", ids.Take(20)), AuditAction.Update, token);
            }
            return new StatusSummaryDto(active, apply, changing.Count, skipped.Select(x => new StatusSkipDto(x.Key, x.Value)).ToList());
        }, ct);
    }

    /// <summary>
    /// Borra funciones sin boletos. Un carrito activo que no ha vencido es alguien comprando ahora: no se toca. Los vencidos
    /// o abandonados dejan amarrados los asientos; se liberan antes de borrar. Devuelve cuántos asientos se liberaron.
    /// </summary>
    private async Task<int> DeleteScreeningsAsync(IReadOnlyList<int> ids, CancellationToken ct)
    {
        var now = clock.Today.ToDateTime(clock.TimeOfDay);
        if (await screenings.InLiveCartAsync(ids, now, ct))
            throw Fail.InUse("Una de las funciones tiene asientos en un carrito activo: alguien está comprando. Inténtalo cuando expire.");
        var released = await screenings.ReleaseStaleCartsAsync(ids, now, ct);
        await screenings.DeleteManyAsync(ids, ct);
        return released;
    }

    /// <summary>
    /// Borra las funciones desactivadas, sin boletos, que ocupan la hora de inicio de una nueva (<c>uq_funcion_logica</c>
    /// no deja dos en la misma sala, fecha y hora). Se vuelve a revisar con la fila bloqueada: pudo venderse o activarse.
    /// </summary>
    private async Task ReplaceInactiveAsync(IReadOnlyList<int> ids, CancellationToken ct)
    {
        await screenings.LockManyAsync(ids, ct);
        var targets = await screenings.GetManyAsync(ids, ct);
        if (targets.Count != ids.Count || targets.Any(t => t.Active || t.HasTicketsSold))
            throw Fail.ScheduleConflict("Una función que estaba desactivada a esa hora cambió mientras programabas. Revisa de nuevo.");
        await DeleteScreeningsAsync(ids, ct);
        var detail = string.Join(", ", targets.Select(t => $"{t.MovieTitle} del {ClockTime.FormatDate(t.Date)} a las {ClockTime.Format(t.StartTime)}"));
        await audit.RecordAsync("Funciones", $"Reemplazó {(ids.Count == 1 ? "la función desactivada" : $"{ids.Count} funciones desactivadas")}: {detail}.",
            "funcion", string.Join(",", ids.Take(20)), AuditAction.Delete, ct);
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
        // uq_funcion_logica cuenta también las inactivas: dos funciones no empiezan a la misma hora en la misma sala.
        // Las desactivadas sin ventas se reemplazan; una cancelada con boletos vendidos es historial y se queda.
        var taken = await screenings.InactiveStartsAsync([room.Id], date, date, ct);
        if (taken.Any(t => t.StartTime == start && t.ScreeningId != screeningId && !t.Replaceable))
            throw Fail.ScheduleConflict($"En la sala {room.Number} hay una función cancelada con boletos vendidos que empezaba a las {ClockTime.Format(start)}. Elige otra hora u otra sala.");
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

    /// <summary>Cada función de la lista como una solicitud de una sola combinación, con su sala fija, y si es de preventa.</summary>
    private async Task<IReadOnlyList<(ScheduleRequest Request, bool Presale)>> ReadItemsAsync(ScreeningListInput input, CancellationToken ct)
    {
        var items = Input.List(input.Items, "items");
        if (items.Count == 0) throw Fail.Validation("Agrega al menos una función.", "items");
        if (items.Count > options.Value.MaxScreeningsPerBatch)
            throw Fail.Validation($"La lista supera {options.Value.MaxScreeningsPerBatch} funciones.", "items");

        var complexIds = items.Select(i => Input.BodyId(i.ComplexId, "El complejo", "items")).Distinct().ToList();
        foreach (var complexId in complexIds) user.RequireScope(complexId);
        var rooms = (await screenings.RoomsAsync(complexIds, ct)).ToDictionary(r => r.Id);

        var requests = new List<(ScheduleRequest, bool)>(items.Count);
        foreach (var item in items)
        {
            var complexId = Input.BodyId(item.ComplexId, "El complejo", "items");
            var roomId = Input.BodyId(item.RoomId, "La sala", "items");
            if (!rooms.TryGetValue(roomId, out var room) || room.ComplexId != complexId)
                throw Fail.Validation("La sala no existe en ese complejo.", "items");
            if (!ClockTime.IsValid(item.StartTime)) throw Fail.Validation("Hay un horario inválido.", "items");
            if (!Codes.Languages.IsKnownCode(item.Language)) throw Fail.Validation("Idioma desconocido.", "items");
            var projection = await projections.ByCodeAsync(item.Projection, "items", ct);
            requests.Add((new ScheduleRequest(
                [Input.BodyId(item.MovieId, "La película", "items")], [item.Language!], [complexId], [Codes.RoomTypes.ToCode(room.Type)],
                [projection.Code], [roomId], [ClockTime.ParseDate(item.Date, "items", "Hay una fecha inválida")],
                [ClockTime.Parse(item.StartTime, "items")]), item.IsPresale ?? false));
        }
        return requests;
    }

    /// <summary>Planea en orden: lo que ya pasó la revisión ocupa su sala para las siguientes.</summary>
    private async Task<IReadOnlyList<PlannedRow>> PlanListAsync(IReadOnlyList<ScheduleRequest> requests, bool lockRooms, CancellationToken ct)
    {
        if (lockRooms) await screenings.LockRoomsAsync(requests.SelectMany(r => r.RoomIds).Distinct().Order().ToList(), ct);
        // Una sola carga para toda la lista: antes eran tres consultas por función.
        var data = await LoadPlanDataAsync(
            requests.SelectMany(r => r.ComplexIds).Distinct().ToList(), requests.SelectMany(r => r.MovieIds).Distinct().ToList(),
            requests.SelectMany(r => r.Dates).Distinct().ToList(), lockRooms: false, ct);
        var accepted = new List<PlanScreening>();
        var rows = new List<PlannedRow>(requests.Count);
        foreach (var request in requests)
        {
            var row = Plan(request, data, excluded: null, accepted).Rows.Single();
            rows.Add(row);
            if (row.Problem is null && row.Room is not null)
                accepted.Add(new PlanScreening(row.Movie.Id, row.Room.Id, row.Date, row.StartTime, row.Projection, row.Language,
                    row.Movie.DurationMinutes, row.Movie.Title));
        }
        return rows;
    }

    /// <summary>Lo que necesita el planificador: salas, películas y funciones ya programadas. Se carga una sola vez.</summary>
    private sealed record PlanData(
        IReadOnlyList<PlanRoom> Rooms, IReadOnlyList<PlanMovie> Movies, IReadOnlyList<PlanScreening> Existing, IReadOnlyList<ProjectionFormat> Formats,
        IReadOnlyList<PlanTakenStart> TakenStarts);

    private async Task<PlanData> LoadPlanDataAsync(
        IReadOnlyList<int> complexIds, IReadOnlyList<int> movieIds, IReadOnlyList<DateOnly> dates, bool lockRooms, CancellationToken ct)
    {
        var formats = await projections.AllAsync(ct);
        string CodeOf(int formatId) => formats.FirstOrDefault(f => f.FormatId == formatId)?.Code ?? $"formato-{formatId}";

        var rooms = (await screenings.RoomsAsync(complexIds, ct))
            .Select(r => new PlanRoom(r.Id, r.ComplexId, r.Number, Codes.RoomTypes.ToCode(r.Type), r.FormatIds.Select(CodeOf).ToList(), r.HasSeatTemplate))
            .ToList();
        if (lockRooms) await screenings.LockRoomsAsync(rooms.Select(r => r.Id).ToList(), ct);

        var movies = (await screenings.MoviesAsync(movieIds, ct))
            .Select(m => new PlanMovie(m.Id, m.Title, m.DurationMinutes)).ToList();

        var existing = dates.Count == 0 ? [] : await screenings.ActiveInRoomsAsync(
            rooms.Select(r => r.Id).ToList(), dates.Min().AddDays(-1), dates.Max().AddDays(1), ct);
        var takenStarts = dates.Count == 0 ? [] : await screenings.InactiveStartsAsync(rooms.Select(r => r.Id).ToList(), dates.Min(), dates.Max(), ct);

        return new PlanData(rooms, movies,
            existing.Select(s => new PlanScreening(s.MovieId, s.RoomId, s.Date, s.StartTime, CodeOf(s.FormatId),
                Codes.Languages.ToCode(s.Language), ClockTime.DurationBetween(s.StartTime, s.EndTime), s.Title)).ToList(),
            formats, takenStarts);
    }

    private PlanResult Plan(ScheduleRequest request, PlanData data, IReadOnlySet<string>? excluded, IReadOnlyList<PlanScreening>? alsoPlanned = null) =>
        planner.Plan(new PlanContext(
            request, data.Movies, data.Rooms, alsoPlanned is null ? data.Existing : [.. data.Existing, .. alsoPlanned],
            clock.Today, clock.TimeOfDay, options.Value.CleaningMinutes, options.Value.MaxScreeningsPerBatch, excluded,
            Codes.RoomTypes.NameOf,
            code => data.Formats.FirstOrDefault(f => f.Code == code)?.Name ?? code, data.TakenStarts));

    private async Task<PlanResult> PlanAsync(ScheduleRequest request, IReadOnlySet<string>? excluded, bool lockRooms, CancellationToken ct) =>
        Plan(request, await LoadPlanDataAsync(request.ComplexIds, request.MovieIds, request.Dates, lockRooms, ct), excluded);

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
                row.Date, ClockTime.Format(row.StartTime), ClockTime.Format(row.EndTime), row.EndsNextDay, row.Problem,
                row.Problem is null && row.Replaces is not null));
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
            s.IsPresale, s.Active, s.HasTicketsSold, s.IsCancelled);
    }
}
