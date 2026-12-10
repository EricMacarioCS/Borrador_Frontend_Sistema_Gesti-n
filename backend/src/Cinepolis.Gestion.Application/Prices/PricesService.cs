using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Application.Reference;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Application.Prices;

/// <summary>
/// Tipo de boleto. <c>RoomTypes</c> y <c>Projections</c> dicen en qué tarjetas de la tarifa aplica (null = en todas);
/// un tipo inactivo o que no aplica solo se muestra donde ya tiene precio.
/// </summary>
public sealed record TicketTypeDto(string Id, long Version, string Name, string Description, bool IsPromotional, MoneyDto? FixedPrice,
    bool Active, IReadOnlyList<string>? RoomTypes, IReadOnlyList<string>? Projections, string? Category);
public sealed record TicketTypeInput(long? Version, string? Name, string? Description, bool? IsPromotional, MoneyInput? FixedPrice);

public sealed record PriceDto(string RoomType, string Projection, string TicketTypeId, MoneyDto Price, MoneyDto OnlineFee);
/// <param name="GlassesFee">Cargo por lentes 3D: se suma a cada boleto de una función en 3D y va como concepto aparte en el ticket.</param>
public sealed record PriceSheetDto(string ComplexId, long Version, IReadOnlyList<PriceDto> Prices, MoneyDto GlassesFee);
public sealed record PriceInput(string? RoomType, string? Projection, string? TicketTypeId, MoneyInput? Price, MoneyInput? OnlineFee);
/// <param name="GlassesFee">Omitido: se conserva el cargo por lentes 3D que ya tenga el complejo.</param>
public sealed record PriceSheetInput(long? Version, IReadOnlyList<PriceInput>? Prices, MoneyInput? GlassesFee = null);
/// <summary>Cargo por lentes 3D para todos los complejos que administra quien lo aplica.</summary>
public sealed record GlassesFeeInput(MoneyInput? GlassesFee);
/// <param name="Updated">Complejos cuyo cargo cambió.</param>
/// <param name="Unchanged">Complejos que ya tenían ese cargo.</param>
public sealed record GlassesFeeResultDto(MoneyDto GlassesFee, int Updated, int Unchanged);

/// <summary>Fila de <c>tipo_boleto</c>; <c>activo</c>, <c>tipos_sala</c>, <c>formatos_id</c> y <c>categoria_tarifa</c> limitan dónde aplica.</summary>
public sealed record TicketTypeRecord(int Id, long Version, string Name, string? Description, bool IsPromotional, decimal? FixedPrice,
    bool Active = true, IReadOnlyList<string>? RoomTypes = null, IReadOnlyList<int>? FormatIds = null, string? Category = null);
public sealed record TicketTypeWrite(string Name, string Description, bool IsPromotional, decimal? FixedPrice);
public sealed record PriceRow(string RoomType, int FormatId, int TicketTypeId, decimal Price, decimal OnlineFee);
public sealed record PriceSheetRecord(long Version, IReadOnlyList<PriceRow> Rows, decimal GlassesFee);
public sealed record ComplexGlassesFee(int ComplexId, string Name, decimal GlassesFee);

/// <summary>Un precio que cambió al guardar la tarifa. <c>null</c> en antes o después: no había o se quitó.</summary>
public sealed record TicketPriceChangeDto(string RoomType, string Projection, string TicketType, MoneyDto? Before, MoneyDto? After);
public sealed record TicketPriceHistoryDto(string Id, string At, string Actor, string Summary, IReadOnlyList<TicketPriceChangeDto> Changes);
/// <summary>Cambio como se guarda en <c>auditoria_cambio.datos_nuevos.cambios</c> (pesos, nombres legibles).</summary>
public sealed record TicketPriceChangeJson(string Sala, string Proyeccion, string Boleto, decimal? Antes, decimal? Despues);
public sealed record TicketPriceHistoryRecord(long Id, DateTime At, string Actor, string Summary, string ChangesJson);

public interface IPriceRepository
{
    /// <summary>Guardados de la tarifa de un complejo, del más reciente al más viejo (de la bitácora).</summary>
    Task<IReadOnlyList<TicketPriceHistoryRecord>> HistoryAsync(int complexId, int limit, CancellationToken ct);
    Task<IReadOnlyList<TicketTypeRecord>> TicketTypesAsync(int? ticketTypeId, CancellationToken ct);
    Task<long?> LockTicketTypeAsync(int ticketTypeId, CancellationToken ct);
    Task<bool> TicketTypeNameTakenAsync(string name, int? exceptId, CancellationToken ct);
    Task<int> InsertTicketTypeAsync(TicketTypeWrite values, CancellationToken ct);
    Task UpdateTicketTypeAsync(int ticketTypeId, TicketTypeWrite values, CancellationToken ct);
    Task<bool> ComplexExistsAsync(int complexId, CancellationToken ct);
    /// <summary>Bloquea el complejo para serializar cambios a su hoja; <c>false</c> si no existe.</summary>
    Task<bool> LockComplexAsync(int complexId, CancellationToken ct);
    Task<PriceSheetRecord> SheetAsync(int complexId, CancellationToken ct);
    Task ReplaceSheetAsync(int complexId, IReadOnlyList<PriceRow> rows, CancellationToken ct);
    /// <summary>Guarda <c>complejo.cargo_lentes_3d</c>.</summary>
    Task SetGlassesFeeAsync(int complexId, decimal fee, CancellationToken ct);
    /// <summary>Bloquea y lee el cargo por lentes 3D de los complejos indicados (<c>null</c>: todos), en orden de id.</summary>
    Task<IReadOnlyList<ComplexGlassesFee>> LockGlassesFeesAsync(IReadOnlyList<int>? complexIds, CancellationToken ct);
}

/// <summary>Tipos de boleto y precios explícitos por complejo (regla 4 del contrato).</summary>
public sealed class PricesService(
    IPriceRepository prices, ProjectionCatalog projections, ICurrentUser user, IAuditLog audit, IUnitOfWork unitOfWork, IBusinessClock clock)
{
    /// <summary>Tope de un precio de boleto: frena errores de captura (un cero de más) aunque se use el API directo.</summary>
    public const long MaxTicketPriceCents = 200_000;
    /// <summary>Tope del cargo en línea por boleto.</summary>
    public const long MaxOnlineFeeCents = 20_000;
    /// <summary>Tope del cargo por lentes 3D.</summary>
    public const long MaxGlassesFeeCents = 10_000;

    /// <summary>Nombre del concepto en la bitácora, el historial y el ticket.</summary>
    public const string GlassesLabel = "Lentes 3D";

    private static readonly System.Text.Json.JsonSerializerOptions HistoryJson = new() { PropertyNameCaseInsensitive = true };

    public async Task<ListDto<TicketTypeDto>> ListTicketTypesAsync(CancellationToken ct) =>
        ListDto.Of(await ToDtosAsync(await prices.TicketTypesAsync(null, ct), ct));

    public async Task<TicketTypeDto> SaveTicketTypeAsync(string? routeId, TicketTypeInput input, CancellationToken ct)
    {
        user.RequireChain("Solo el administrador define los tipos de boleto.");
        int? id = routeId is null ? null : Input.RouteId(routeId);
        var name = Input.Text(input.Name, "el nombre", "name", 100);
        long? fixedCents = input.FixedPrice is null ? null : MoneyInput.Read(input.FixedPrice, "El precio fijo", "fixedPrice", 1);
        var values = new TicketTypeWrite(name, Input.OptionalText(input.Description, "la descripción", "description", 500),
            input.IsPromotional == true, fixedCents is null ? null : Money.ToPesos(fixedCents.Value));

        var savedId = await unitOfWork.InTransactionAsync(async token =>
        {
            if (id is { } existingId)
            {
                var version = Input.Version(input.Version);
                var current = await prices.LockTicketTypeAsync(existingId, token) ?? throw Fail.NotFound();
                if (current != version) throw Fail.VersionConflict(current);
            }
            if (await prices.TicketTypeNameTakenAsync(name, id, token)) throw Fail.Duplicate("Ya existe un tipo de boleto con ese nombre.");
            if (id is { } updateId)
            {
                await prices.UpdateTicketTypeAsync(updateId, values, token);
                await audit.RecordAsync("Tarifas", $"Actualizó el tipo de boleto {name}.", "tipo_boleto", updateId.ToString(), AuditAction.Update, token);
                return updateId;
            }
            var newId = await prices.InsertTicketTypeAsync(values, token);
            await audit.RecordAsync("Tarifas", $"Creó el tipo de boleto {name}.", "tipo_boleto", newId.ToString(), AuditAction.Insert, token);
            return newId;
        }, ct);
        return (await ToDtosAsync(await prices.TicketTypesAsync(savedId, ct), ct)).Single();
    }

    public async Task<PriceSheetDto> GetSheetAsync(string complexId, CancellationToken ct)
    {
        var id = Input.RouteId(complexId);
        user.RequireScope(id);
        if (!await prices.ComplexExistsAsync(id, ct)) throw Fail.NotFound();
        return await ToDtoAsync(id, await prices.SheetAsync(id, ct), ct);
    }

    public async Task<PriceSheetDto> SaveSheetAsync(string complexId, PriceSheetInput input, CancellationToken ct)
    {
        var id = Input.RouteId(complexId);
        user.RequireScope(id);
        var version = Input.Version(input.Version);
        var ticketTypes = (await prices.TicketTypesAsync(null, ct)).ToDictionary(t => t.Id);
        var seen = new HashSet<(string, int, int)>();
        var rows = new List<PriceRow>();
        foreach (var price in Input.List(input.Prices, "prices"))
        {
            if (!Codes.RoomTypes.IsKnownCode(price.RoomType)) throw Fail.Validation("Combinación de sala o proyección desconocida.", "prices");
            var format = await projections.ByCodeAsync(price.Projection, "prices", ct);
            var typeId = Input.BodyId(price.TicketTypeId, "El tipo de boleto", "prices");
            if (!ticketTypes.TryGetValue(typeId, out var type)) throw Fail.Validation("Tipo de boleto desconocido.", "prices");
            if (type.FixedPrice is not null) throw Fail.Validation($"{type.Name} tiene precio fijo: no lleva tarifa por complejo.", "prices");
            var roomType = Codes.RoomTypes.ToDb(price.RoomType, "prices");
            if (!seen.Add((roomType, format.FormatId, typeId))) throw Fail.Validation("Hay precios repetidos.", "prices");
            var priceCents = MoneyInput.Read(price.Price, "Un precio", "prices", 1);
            if (priceCents > MaxTicketPriceCents)
                throw Fail.Validation($"Un precio pasa del tope de {Money.ToPesos(MaxTicketPriceCents):N0} pesos. Revisa que no tenga un cero de más.", "prices");
            var feeCents = MoneyInput.Read(price.OnlineFee, "Un cargo por servicio", "prices");
            if (feeCents > MaxOnlineFeeCents)
                throw Fail.Validation($"Un cargo en línea pasa del tope de {Money.ToPesos(MaxOnlineFeeCents):N0} pesos.", "prices");
            rows.Add(new PriceRow(roomType, format.FormatId, typeId, Money.ToPesos(priceCents), Money.ToPesos(feeCents)));
        }
        decimal? glassesFee = input.GlassesFee is null ? null : ReadGlassesFee(input.GlassesFee);
        var formatNames = (await projections.AllAsync(ct)).ToDictionary(f => f.FormatId, f => f.Name);
        var typeNames = ticketTypes.ToDictionary(t => t.Key, t => t.Value.Name);

        var sheet = await unitOfWork.InTransactionAsync(async token =>
        {
            if (!await prices.LockComplexAsync(id, token)) throw Fail.NotFound();
            var current = await prices.SheetAsync(id, token);
            if (current.Version != version) throw Fail.VersionConflict(current.Version);
            await prices.ReplaceSheetAsync(id, rows, token);
            // Las filas de boletos con precio fijo no se editan aquí: no cuentan como quitadas.
            var rateRows = current.Rows.Where(r => ticketTypes.TryGetValue(r.TicketTypeId, out var t) && t.FixedPrice is null).ToList();
            var (summary, changes) = Diff(rateRows, rows, formatNames, typeNames);
            if (glassesFee is { } fee && fee != current.GlassesFee)
            {
                await prices.SetGlassesFeeAsync(id, fee, token);
                var glassesSummary = $"Lentes 3D: de ${current.GlassesFee:N2} a ${fee:N2}.";
                summary = changes.Count == 0 ? $"Cambió el cargo por lentes 3D. {glassesSummary}" : $"{summary} {glassesSummary}";
                changes.Add(new("Todas", "3D", GlassesLabel, current.GlassesFee, fee));
            }
            // Cada precio que cambió queda en la bitácora: es el historial de la tarifa, sin tablas nuevas.
            await audit.RecordAsync("Tarifas", summary, "precio_boleto", id.ToString(), AuditAction.Update, token, details: new { cambios = changes });
            return await prices.SheetAsync(id, token);
        }, ct);
        return await ToDtoAsync(id, sheet, ct);
    }

    /// <summary>
    /// Pone el mismo cargo por lentes 3D en todos los complejos que administra quien lo aplica
    /// (toda la cadena para el administrador). Cada complejo que cambia queda en su historial y en la bitácora.
    /// </summary>
    public async Task<GlassesFeeResultDto> ApplyGlassesFeeAsync(GlassesFeeInput input, CancellationToken ct)
    {
        if (input.GlassesFee is null) throw Fail.Validation("Escribe el cargo por lentes 3D (0 si no se cobra).", "glassesFee");
        var fee = ReadGlassesFee(input.GlassesFee);
        var (updated, unchanged) = await unitOfWork.InTransactionAsync(async token =>
        {
            var complexes = await prices.LockGlassesFeesAsync(user.ComplexIds, token);
            var changed = 0;
            foreach (var complex in complexes.Where(c => c.GlassesFee != fee))
            {
                await prices.SetGlassesFeeAsync(complex.ComplexId, fee, token);
                var summary = $"Aplicó el cargo por lentes 3D a todos los complejos. Lentes 3D: de ${complex.GlassesFee:N2} a ${fee:N2}.";
                var change = new TicketPriceChangeJson("Todas", "3D", GlassesLabel, complex.GlassesFee, fee);
                await audit.RecordAsync("Tarifas", summary, "precio_boleto", complex.ComplexId.ToString(), AuditAction.Update, token, details: new { cambios = new[] { change } });
                changed++;
            }
            return (changed, complexes.Count - changed);
        }, ct);
        return new GlassesFeeResultDto(MoneyDto.FromPesos(fee), updated, unchanged);
    }

    private static decimal ReadGlassesFee(MoneyInput input)
    {
        var cents = MoneyInput.Read(input, "El cargo por lentes 3D", "glassesFee");
        if (cents > MaxGlassesFeeCents)
            throw Fail.Validation($"El cargo por lentes 3D pasa del tope de {Money.ToPesos(MaxGlassesFeeCents):N0} pesos.", "glassesFee");
        return Money.ToPesos(cents);
    }

    /// <summary>Historial de la tarifa de un complejo: cada guardado con quién, cuándo y qué precios cambiaron.</summary>
    public async Task<ListDto<TicketPriceHistoryDto>> HistoryAsync(string complexId, CancellationToken ct)
    {
        var id = Input.RouteId(complexId);
        user.RequireScope(id);
        var records = await prices.HistoryAsync(id, 50, ct);
        return ListDto.Of(records.Select(r => new TicketPriceHistoryDto(r.Id.ToString(), clock.ToInstant(r.At), r.Actor, r.Summary, ReadChanges(r.ChangesJson))));
    }

    private static IReadOnlyList<TicketPriceChangeDto> ReadChanges(string json)
    {
        try
        {
            var items = System.Text.Json.JsonSerializer.Deserialize<List<TicketPriceChangeJson>>(json, HistoryJson) ?? [];
            return items.Select(c => new TicketPriceChangeDto(c.Sala, c.Proyeccion, c.Boleto,
                c.Antes is null ? null : MoneyDto.FromPesos(c.Antes.Value), c.Despues is null ? null : MoneyDto.FromPesos(c.Despues.Value))).ToList();
        }
        catch (System.Text.Json.JsonException)
        {
            return []; // Registros viejos o escritos por otro sistema: se muestra solo el resumen.
        }
    }

    /// <summary>Compara la tarifa guardada con la nueva: resumen para la bitácora y la lista de precios que cambiaron.</summary>
    internal static (string Summary, List<TicketPriceChangeJson> Changes) Diff(IReadOnlyList<PriceRow> before, IReadOnlyList<PriceRow> after,
        IReadOnlyDictionary<int, string> formatNames, IReadOnlyDictionary<int, string> typeNames)
    {
        string FormatName(int formatId) => formatNames.TryGetValue(formatId, out var name) ? name : $"Formato {formatId}";
        string TypeName(int typeId) => typeNames.TryGetValue(typeId, out var name) ? name : $"Boleto {typeId}";
        var previous = before.ToDictionary(r => (r.RoomType, r.FormatId, r.TicketTypeId));
        var changes = new List<TicketPriceChangeJson>();
        var feeRows = new HashSet<(string, int)>();
        int up = 0, down = 0, added = 0;
        foreach (var row in after)
        {
            if (!previous.Remove((row.RoomType, row.FormatId, row.TicketTypeId), out var old))
            {
                added++;
                changes.Add(new(row.RoomType, FormatName(row.FormatId), TypeName(row.TicketTypeId), null, row.Price));
                continue;
            }
            if (row.Price != old.Price)
            {
                if (row.Price > old.Price) up++; else down++;
                changes.Add(new(row.RoomType, FormatName(row.FormatId), TypeName(row.TicketTypeId), old.Price, row.Price));
            }
            if (row.OnlineFee != old.OnlineFee && feeRows.Add((row.RoomType, row.FormatId)))
                changes.Add(new(row.RoomType, FormatName(row.FormatId), "Cargo en línea", old.OnlineFee, row.OnlineFee));
        }
        foreach (var gone in previous.Values)
            changes.Add(new(gone.RoomType, FormatName(gone.FormatId), TypeName(gone.TicketTypeId), gone.Price, null));
        var summary = $"Guardó la tarifa del complejo: {up} precios suben, {down} bajan, {added} nuevos y {previous.Count} quitados ({after.Count} en total).";
        return (summary, changes);
    }

    private async Task<PriceSheetDto> ToDtoAsync(int complexId, PriceSheetRecord sheet, CancellationToken ct)
    {
        var items = new List<PriceDto>();
        foreach (var row in sheet.Rows)
        {
            var format = await projections.ByIdAsync(row.FormatId, ct);
            if (format is null) continue;
            items.Add(new PriceDto(Codes.RoomTypes.ToCode(row.RoomType), format.Code, row.TicketTypeId.ToString(),
                MoneyDto.FromPesos(row.Price), MoneyDto.FromPesos(row.OnlineFee)));
        }
        return new PriceSheetDto(complexId.ToString(), sheet.Version, items, MoneyDto.FromPesos(sheet.GlassesFee));
    }

    private async Task<IReadOnlyList<TicketTypeDto>> ToDtosAsync(IEnumerable<TicketTypeRecord> types, CancellationToken ct)
    {
        var formats = await projections.AllAsync(ct);
        return types.Select(t => new TicketTypeDto(
            t.Id.ToString(), t.Version, t.Name, t.Description ?? "", t.IsPromotional, t.FixedPrice is null ? null : MoneyDto.FromPesos(t.FixedPrice.Value),
            t.Active,
            t.RoomTypes?.Select(r => Codes.RoomTypes.ToCode(r)).Distinct().ToList(),
            t.FormatIds?.Select(id => formats.FirstOrDefault(f => f.FormatId == id)?.Code).OfType<string>().Distinct().ToList(),
            t.Category)).ToList();
    }
}
