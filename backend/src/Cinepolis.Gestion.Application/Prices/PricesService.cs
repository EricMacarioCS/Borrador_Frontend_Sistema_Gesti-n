using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Application.Reference;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Application.Prices;

public sealed record TicketTypeDto(string Id, long Version, string Name, string Description, bool IsPromotional, MoneyDto? FixedPrice);
public sealed record TicketTypeInput(long? Version, string? Name, string? Description, bool? IsPromotional, MoneyInput? FixedPrice);

public sealed record PriceDto(string RoomType, string Projection, string TicketTypeId, MoneyDto Price, MoneyDto OnlineFee);
public sealed record PriceSheetDto(string ComplexId, long Version, IReadOnlyList<PriceDto> Prices);
public sealed record PriceInput(string? RoomType, string? Projection, string? TicketTypeId, MoneyInput? Price, MoneyInput? OnlineFee);
public sealed record PriceSheetInput(long? Version, IReadOnlyList<PriceInput>? Prices);

public sealed record TicketTypeRecord(int Id, long Version, string Name, string? Description, bool IsPromotional, decimal? FixedPrice);
public sealed record TicketTypeWrite(string Name, string Description, bool IsPromotional, decimal? FixedPrice);
public sealed record PriceRow(string RoomType, int FormatId, int TicketTypeId, decimal Price, decimal OnlineFee);
public sealed record PriceSheetRecord(long Version, IReadOnlyList<PriceRow> Rows);

public interface IPriceRepository
{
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
}

/// <summary>Tipos de boleto y precios explícitos por complejo (regla 4 del contrato).</summary>
public sealed class PricesService(
    IPriceRepository prices, ProjectionCatalog projections, ICurrentUser user, IAuditLog audit, IUnitOfWork unitOfWork)
{
    public async Task<ListDto<TicketTypeDto>> ListTicketTypesAsync(CancellationToken ct) =>
        ListDto.Of((await prices.TicketTypesAsync(null, ct)).Select(ToDto));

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
        return ToDto((await prices.TicketTypesAsync(savedId, ct)).Single());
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
            rows.Add(new PriceRow(roomType, format.FormatId, typeId,
                Money.ToPesos(MoneyInput.Read(price.Price, "Un precio", "prices", 1)),
                Money.ToPesos(MoneyInput.Read(price.OnlineFee, "Un cargo por servicio", "prices"))));
        }

        var sheet = await unitOfWork.InTransactionAsync(async token =>
        {
            if (!await prices.LockComplexAsync(id, token)) throw Fail.NotFound();
            var current = await prices.SheetAsync(id, token);
            if (current.Version != version) throw Fail.VersionConflict(current.Version);
            await prices.ReplaceSheetAsync(id, rows, token);
            await audit.RecordAsync("Tarifas", $"Actualizó {rows.Count} precios del complejo.", "precio_boleto", id.ToString(), AuditAction.Update, token);
            return await prices.SheetAsync(id, token);
        }, ct);
        return await ToDtoAsync(id, sheet, ct);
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
        return new PriceSheetDto(complexId.ToString(), sheet.Version, items);
    }

    private static TicketTypeDto ToDto(TicketTypeRecord t) => new(
        t.Id.ToString(), t.Version, t.Name, t.Description ?? "", t.IsPromotional, t.FixedPrice is null ? null : MoneyDto.FromPesos(t.FixedPrice.Value));
}
