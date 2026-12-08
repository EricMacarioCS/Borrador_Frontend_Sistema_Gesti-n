using System.Text.RegularExpressions;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Application.Reference;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Complexes;

public sealed record ComplexInput(
    long? Version, string? Name, string? Slug, string? Kind, string? CityId, string? Address, string? PostalCode,
    string? OpenedOn, string? ImageUrl, string? VistaId);

/// <param name="HasSeatTemplate">Tiene plano en <c>asiento_plantilla</c>. Sin plano no se puede programar: las funciones quedarían sin asientos.</param>
public sealed record RoomDto(string Id, long Version, string ComplexId, int Number, string Name, LabeledDto Type, IReadOnlyList<LabeledDto> Projections, int Capacity, bool HasSeatTemplate);
public sealed record RoomInput(long? Version, string? Name, string? Type, IReadOnlyList<string>? Projections);
/// <summary>Sala nueva. Lleva su plano: la BD exige capacidad mayor que cero y sin plano no se podría programar.</summary>
public sealed record NewRoomInput(int? Number, string? Name, string? Type, IReadOnlyList<string>? Projections, IReadOnlyList<SeatRowInput>? Rows);

public sealed record SeatDto(int Column, string Kind);
public sealed record SeatRowDto(string Label, IReadOnlyList<SeatDto> Seats);
public sealed record SeatTemplateDto(string RoomId, long Version, IReadOnlyList<SeatRowDto> Rows);
public sealed record SeatTemplateInput(long? Version, IReadOnlyList<SeatRowInput>? Rows);
public sealed record SeatRowInput(string? Label, IReadOnlyList<SeatInput>? Seats);
public sealed record SeatInput(int? Column, string? Kind);

public sealed record ComplexWrite(string Name, string Slug, string Kind, int CityId, string Address, string PostalCode, DateOnly OpenedOn, string? ImageUrl, string? VistaId);
public sealed record RoomRecord(int Id, long Version, int ComplexId, int Number, string Name, string Type, int Capacity, IReadOnlyList<int> FormatIds, bool HasSeatTemplate = true);
public sealed record TemplateSeat(string Row, int Column, string Kind, string? ApiId = null, string? AreaCategoryCode = null);
public sealed record SeatTemplateRecord(long Version, IReadOnlyList<TemplateSeat> Seats);
public sealed record FutureScreening(DateOnly Date, TimeOnly StartTime, int FormatId);

public interface IComplexRepository
{
    /// <summary>Bloquea el complejo y devuelve su versión, o <c>null</c> si no existe.</summary>
    Task<long?> LockComplexAsync(int complexId, CancellationToken ct);
    Task<bool> SlugTakenAsync(string slug, int exceptComplexId, CancellationToken ct);
    Task<bool> CityExistsAsync(int cityId, CancellationToken ct);
    Task UpdateComplexAsync(int complexId, ComplexWrite values, CancellationToken ct);
    Task<IReadOnlyList<RoomRecord>> RoomsAsync(int complexId, CancellationToken ct);
    Task<RoomRecord?> RoomAsync(int roomId, CancellationToken ct);
    Task<long?> LockRoomAsync(int roomId, CancellationToken ct);
    Task<IReadOnlyList<FutureScreening>> FutureScreeningsAsync(int roomId, DateOnly today, TimeOnly now, CancellationToken ct);
    Task UpdateRoomAsync(int roomId, string name, string type, IReadOnlyList<int> formatIds, CancellationToken ct);
    Task<bool> RoomNumberTakenAsync(int complexId, int number, CancellationToken ct);
    /// <summary>Inserta la sala con sus proyecciones y devuelve su id. El plano se guarda aparte.</summary>
    Task<int> CreateRoomAsync(int complexId, int number, string name, string type, int capacity, IReadOnlyList<int> formatIds, CancellationToken ct);
    Task<SeatTemplateRecord> SeatTemplateAsync(int roomId, CancellationToken ct);
    Task ReplaceSeatTemplateAsync(int roomId, IReadOnlyList<TemplateSeat> seats, CancellationToken ct);
}

/// <summary>Complejos, salas y planos de asientos.</summary>
public sealed partial class ComplexesService(
    IComplexRepository complexes,
    IReferenceRepository reference,
    ProjectionCatalog projections,
    ICurrentUser user,
    IBusinessClock clock,
    IAuditLog audit,
    IUnitOfWork unitOfWork)
{
    public async Task<ComplexDto> UpdateComplexAsync(string routeId, ComplexInput input, CancellationToken ct)
    {
        var id = Input.RouteId(routeId);
        user.RequireScope(id);
        var version = Input.Version(input.Version);
        var slug = Slug.From(Input.Text(input.Slug, "la URL amigable", "slug", 100));
        if (slug.Length == 0) throw Fail.Validation("La URL amigable no es válida.", "slug");
        var postalCode = Input.Text(input.PostalCode, "el código postal", "postalCode", 5);
        if (!PostalCodePattern().IsMatch(postalCode)) throw Fail.Validation("El código postal tiene 5 dígitos.", "postalCode");
        var cityId = Input.BodyId(input.CityId, "La ciudad", "cityId");

        var values = new ComplexWrite(
            Input.Text(input.Name, "el nombre comercial", "name", 150), slug, "", cityId,
            Input.Text(input.Address, "la dirección", "address", 255), postalCode,
            ClockTime.ParseDate(input.OpenedOn, "openedOn", "Fecha de apertura"),
            Input.NullableText(input.ImageUrl, "la imagen", "imageUrl", 500),
            Input.NullableText(input.VistaId, "el ID de Vista", "vistaId", 50));

        await unitOfWork.InTransactionAsync(async token =>
        {
            var current = await complexes.LockComplexAsync(id, token) ?? throw Fail.NotFound();
            if (current != version) throw Fail.VersionConflict(current);
            var existing = (await reference.ComplexesAsync(id, token)).Single();
            if (await complexes.SlugTakenAsync(slug, id, token)) throw Fail.Duplicate("Otro complejo ya usa esa URL amigable.");
            if (!await complexes.CityExistsAsync(cityId, token)) throw Fail.Validation("La ciudad no existe.", "cityId");
            await complexes.UpdateComplexAsync(id, values with { Kind = Codes.ComplexKinds.ToDb(input.Kind, "kind", existing.Kind) }, token);
            await audit.RecordAsync("Complejos", $"Actualizó los datos de {values.Name}.", "complejo", id.ToString(), AuditAction.Update, token);
            return true;
        }, ct);
        return ReferenceService.ToDto((await reference.ComplexesAsync(id, ct)).Single());
    }

    public async Task<ListDto<RoomDto>> ListRoomsAsync(string complexId, CancellationToken ct)
    {
        var id = Input.RouteId(complexId);
        user.RequireScope(id);
        var rooms = await complexes.RoomsAsync(id, ct);
        var items = new List<RoomDto>();
        foreach (var room in rooms) items.Add(await ToDtoAsync(room, ct));
        return new ListDto<RoomDto>(items);
    }

    public async Task<RoomDto> UpdateRoomAsync(string routeId, RoomInput input, CancellationToken ct)
    {
        var id = Input.RouteId(routeId);
        var version = Input.Version(input.Version);
        var name = Input.Text(input.Name, "el nombre", "name", 50);
        var formats = await ReadRoomShapeAsync(input.Type, input.Projections, ct);

        var room = await unitOfWork.InTransactionAsync(async token =>
        {
            var current = await complexes.LockRoomAsync(id, token) ?? throw Fail.NotFound();
            if (current != version) throw Fail.VersionConflict(current);
            var room = (await complexes.RoomAsync(id, token))!;
            user.RequireScope(room.ComplexId);
            var typeDb = Codes.RoomTypes.ToDb(input.Type, "type", room.Type);

            var future = await complexes.FutureScreeningsAsync(id, clock.Today, clock.TimeOfDay, token);
            if (typeDb != room.Type && future.Count > 0)
                throw Fail.InUse($"La sala tiene {future.Count} funciones programadas. Retíralas antes de cambiar su tipo.");
            var lost = future.FirstOrDefault(s => formats.All(f => f.FormatId != s.FormatId));
            if (lost is not null)
            {
                var label = await projections.LabelAsync(lost.FormatId, token);
                throw Fail.InUse($"Hay funciones en {label.Name} programadas en esta sala, por ejemplo el {ClockTime.FormatDate(lost.Date)} a las {ClockTime.Format(lost.StartTime)}.");
            }

            await complexes.UpdateRoomAsync(id, name, typeDb, formats.Select(f => f.FormatId).ToList(), token);
            await audit.RecordAsync("Complejos", $"Actualizó la sala {room.Number}.", "sala", id.ToString(), AuditAction.Update, token);
            return (await complexes.RoomAsync(id, token))!;
        }, ct);
        return await ToDtoAsync(room, ct);
    }

    public async Task<RoomDto> CreateRoomAsync(string complexId, NewRoomInput input, CancellationToken ct)
    {
        var id = Input.RouteId(complexId);
        user.RequireScope(id);
        var number = Input.Integer(input.Number, "El número de sala", "number", 1, 999);
        var name = Input.OptionalText(input.Name, "el nombre", "name", 50);
        if (name.Length == 0) name = $"Sala {number}";
        var formats = await ReadRoomShapeAsync(input.Type, input.Projections, ct);
        var rows = ReadRows(Input.List(input.Rows, "rows"));
        var typeDb = Codes.RoomTypes.ToDb(input.Type, "type", null);
        var seats = ToSeats(rows, Codes.RoomTypes.ToCode(typeDb, "traditional"), new Dictionary<(string, int), TemplateSeat>());

        var room = await unitOfWork.InTransactionAsync(async token =>
        {
            // El bloqueo del complejo ordena dos altas simultáneas con el mismo número.
            _ = await complexes.LockComplexAsync(id, token) ?? throw Fail.NotFound();
            if (await complexes.RoomNumberTakenAsync(id, number, token)) throw Fail.Duplicate($"El complejo ya tiene una sala {number}.");
            var roomId = await complexes.CreateRoomAsync(id, number, name, typeDb, seats.Count, formats.Select(f => f.FormatId).ToList(), token);
            await complexes.ReplaceSeatTemplateAsync(roomId, seats, token);
            await audit.RecordAsync("Complejos", $"Agregó la sala {number} ({seats.Count} asientos).", "sala", roomId.ToString(), AuditAction.Insert, token);
            return (await complexes.RoomAsync(roomId, token))!;
        }, ct);
        return await ToDtoAsync(room, ct);
    }

    public async Task<SeatTemplateDto> GetSeatTemplateAsync(string routeId, CancellationToken ct)
    {
        var id = Input.RouteId(routeId);
        var room = await complexes.RoomAsync(id, ct) ?? throw Fail.NotFound();
        user.RequireScope(room.ComplexId);
        return ToDto(room, await complexes.SeatTemplateAsync(id, ct));
    }

    public async Task<SeatTemplateDto> SaveSeatTemplateAsync(string routeId, SeatTemplateInput input, CancellationToken ct)
    {
        var id = Input.RouteId(routeId);
        var version = Input.Version(input.Version);
        var rows = ReadRows(Input.List(input.Rows, "rows"));

        return await unitOfWork.InTransactionAsync(async token =>
        {
            _ = await complexes.LockRoomAsync(id, token) ?? throw Fail.NotFound();
            var room = (await complexes.RoomAsync(id, token))!;
            user.RequireScope(room.ComplexId);
            var current = await complexes.SeatTemplateAsync(id, token);
            if (current.Version != version) throw Fail.VersionConflict(current.Version);

            // Se conservan el ID de Vista y el área de cada asiento que sigue en el mismo lugar.
            var previous = current.Seats.ToDictionary(s => (s.Row, s.Column));
            var seats = ToSeats(rows, Codes.RoomTypes.ToCode(room.Type, "traditional"), previous);

            // Igual que trg_generar_asientos: el plano solo afecta a las funciones que se creen después.
            await complexes.ReplaceSeatTemplateAsync(id, seats, token);
            await audit.RecordAsync("Complejos", $"Actualizó el plano de la sala {room.Number}: {seats.Count} asientos.", "asiento_plantilla", id.ToString(), AuditAction.Update, token);
            return ToDto(room, await complexes.SeatTemplateAsync(id, token));
        }, ct);
    }

    /// <summary>Valida el tipo y las proyecciones que admite la sala.</summary>
    private async Task<List<ProjectionFormat>> ReadRoomShapeAsync(string? type, IReadOnlyList<string>? projectionCodes, CancellationToken ct)
    {
        if (!Codes.RoomTypes.IsKnownCode(type)) throw Fail.Validation("Tipo de sala desconocido.", "type");
        var codes = Input.List(projectionCodes, "projections");
        if (codes.Count == 0) throw Fail.Validation("Una sala debe admitir al menos una proyección.", "projections");
        var formats = new List<ProjectionFormat>();
        foreach (var code in codes.Distinct()) formats.Add(await projections.ByCodeAsync(code, "projections", ct));
        return formats;
    }

    private static List<TemplateSeat> ToSeats(List<SeatRowDto> rows, string roomType, IReadOnlyDictionary<(string, int), TemplateSeat> previous) =>
        rows.SelectMany(row => row.Seats.Select(seat =>
        {
            previous.TryGetValue((row.Label, seat.Column), out var old);
            var kindDb = seat.Kind == "premium" ? Codes.PremiumSeatFor(roomType) : Codes.SeatKinds.ToDb(seat.Kind, "rows", old?.Kind);
            return new TemplateSeat(row.Label, seat.Column, kindDb, old?.ApiId, old?.AreaCategoryCode);
        })).ToList();

    private static List<SeatRowDto> ReadRows(IReadOnlyList<SeatRowInput> input)
    {
        if (input.Count is 0 or > 30) throw Fail.Validation("La sala debe tener de 1 a 30 filas.", "rows");
        var labels = new HashSet<string>();
        return input.Select(row =>
        {
            var label = row.Label?.Trim().ToUpperInvariant() ?? "";
            if (!RowLabelPattern().IsMatch(label)) throw Fail.Validation("Cada fila necesita una letra (A, B… AA).", "rows");
            if (!labels.Add(label)) throw Fail.Validation($"La fila {label} está repetida.", "rows");
            if (row.Seats is not { Count: > 0 }) throw Fail.Validation($"La fila {label} no tiene asientos.", "rows");
            var columns = new HashSet<int>();
            var seats = row.Seats.Select(seat =>
            {
                if (seat.Column is not (>= 1 and <= 40)) throw Fail.Validation($"Fila {label}: columna inválida.", "rows");
                if (!columns.Add(seat.Column.Value)) throw Fail.Validation($"Fila {label}: la columna {seat.Column} está repetida.", "rows");
                return new SeatDto(seat.Column.Value, Codes.SeatKinds.IsKnownCode(seat.Kind) ? seat.Kind! : "standard");
            }).OrderBy(s => s.Column).ToList();
            return new SeatRowDto(label, seats);
        }).ToList();
    }

    private async Task<RoomDto> ToDtoAsync(RoomRecord room, CancellationToken ct)
    {
        var labels = new List<LabeledDto>();
        foreach (var formatId in room.FormatIds) labels.Add(await projections.LabelAsync(formatId, ct));
        var type = Codes.RoomTypes.ToCode(room.Type, "traditional");
        return new RoomDto(room.Id.ToString(), room.Version, room.ComplexId.ToString(), room.Number, room.Name,
            new LabeledDto(type, Codes.RoomTypes.NameOf(type)), labels, room.Capacity, room.HasSeatTemplate);
    }

    private static SeatTemplateDto ToDto(RoomRecord room, SeatTemplateRecord template) => new(
        room.Id.ToString(),
        template.Version,
        template.Seats
            .GroupBy(s => s.Row)
            .OrderBy(g => g.Key.Length).ThenBy(g => g.Key, StringComparer.Ordinal)
            .Select(g => new SeatRowDto(g.Key, g.OrderBy(s => s.Column).Select(s => new SeatDto(s.Column, Codes.SeatKinds.ToCode(s.Kind, "standard"))).ToList()))
            .ToList());

    [GeneratedRegex(@"^\d{5}$")]
    private static partial Regex PostalCodePattern();

    [GeneratedRegex("^[A-Z]{1,2}$")]
    private static partial Regex RowLabelPattern();
}
