using System.Text.Json;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Sales;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Screenings;

public sealed record CancellationInput(IReadOnlyList<string>? Ids, string? Reason);

/// <param name="FullSales">Ventas que quedan sin boletos activos: pasan a reembolsadas.</param>
/// <param name="PartialSales">Ventas con boletos de otras funciones: se reembolsa solo la parte cancelada.</param>
public sealed record CancellationSummaryDto(int Screenings, int Tickets, int Sales, int FullSales, int PartialSales, MoneyDto Refund);

/// <summary>Ventas y boletos de las funciones que se cancelan (tablas <c>venta</c>, <c>detalle_venta_boleto</c>, <c>pago</c>).</summary>
public interface ICancellationRepository
{
    Task<IReadOnlyList<AffectedSale>> AffectedSalesAsync(IReadOnlyList<int> screeningIds, CancellationToken ct);
    /// <summary>Desactiva las funciones, cancela sus boletos activos y registra el reembolso de cada venta.</summary>
    Task CancelAsync(IReadOnlyList<int> screeningIds, IReadOnlyList<SaleRefund> refunds, string reason, int? adminId, DateTime now, CancellationToken ct);
}

/// <summary>
/// Cancelar funciones (corte de luz, falla técnica…). Académico: el reembolso no mueve dinero, solo se registra
/// en <c>venta</c> y <c>pago</c>. Cualquiera con permiso de funciones dentro de su complejo puede cancelar.
/// </summary>
public sealed class CancellationsService(
    IScreeningRepository screenings,
    ICancellationRepository cancellations,
    ICurrentUser user,
    IBusinessClock clock,
    IAuditLog audit,
    IUnitOfWork unitOfWork,
    IIdempotencyStore idempotency)
{
    public async Task<CancellationSummaryDto> PreviewAsync(CancellationInput input, CancellationToken ct)
    {
        var ids = ReadIds(input);
        var targets = await screenings.GetManyAsync(ids, ct);
        Check(ids, targets);
        return Summary(ids.Count, await cancellations.AffectedSalesAsync(ids, ct));
    }

    public async Task<CancellationSummaryDto> CancelAsync(CancellationInput input, string? idempotencyKey, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(idempotencyKey)) throw Fail.Malformed("Falta Idempotency-Key.");
        var ids = ReadIds(input);
        var reason = Input.Text(input.Reason, "El motivo", "reason", 500);

        return await idempotency.RunAsync($"{user.UserId}|screening-cancellation", idempotencyKey, JsonSerializer.Serialize(input), () =>
            unitOfWork.InTransactionAsync(async token =>
            {
                foreach (var id in ids) _ = await screenings.LockAsync(id, token) ?? throw Fail.NotFound();
                var targets = await screenings.GetManyAsync(ids, token);
                Check(ids, targets);

                var sales = await cancellations.AffectedSalesAsync(ids, token);
                var refunds = sales.Select(Refunds.For).ToList();
                var now = clock.Today.ToDateTime(clock.TimeOfDay);
                await cancellations.CancelAsync(ids, refunds, reason, user.UserId > 0 ? user.UserId : null, now, token);

                var summary = Summary(ids.Count, sales);
                var titles = string.Join(", ", targets.Select(t => t.MovieTitle).Distinct());
                await audit.RecordAsync("Funciones",
                    $"Canceló {ids.Count} {(ids.Count == 1 ? "función" : "funciones")} de {titles} ({summary.Tickets} boletos). Motivo: {reason}",
                    "funcion", string.Join(",", ids.Take(20)), AuditAction.Cancelacion, token);
                if (refunds.Any(r => r.Amount > 0))
                    await audit.RecordAsync("Funciones",
                        $"Reembolsó ${summary.Refund.Amount / 100m:N2} de {refunds.Count(r => r.Amount > 0)} ventas por la cancelación.",
                        "venta", string.Join(",", refunds.Where(r => r.Amount > 0).Select(r => r.SaleId).Take(20)), AuditAction.Reembolso, token);
                return summary;
            }, ct), ct);
    }

    private static List<int> ReadIds(CancellationInput input)
    {
        var ids = Input.List(input.Ids, "ids").Select(id => Input.BodyId(id, "La función", "ids")).Distinct().ToList();
        if (ids.Count == 0) throw Fail.Validation("Elige al menos una función.", "ids");
        return ids;
    }

    /// <summary>Del complejo del usuario y que no haya terminado: un corte puede pasar a media función.</summary>
    private void Check(IReadOnlyList<int> ids, IReadOnlyList<ScreeningRecord> targets)
    {
        if (targets.Count != ids.Count) throw Fail.NotFound();
        var now = ClockTime.AbsoluteMinutes(clock.Today, clock.TimeOfDay);
        foreach (var s in targets)
        {
            user.RequireScope(s.ComplexId);
            var end = ClockTime.AbsoluteMinutes(s.Date, s.StartTime) + ClockTime.DurationBetween(s.StartTime, s.EndTime);
            if (end <= now) throw Fail.InUse($"La función de {s.MovieTitle} de las {ClockTime.Format(s.StartTime)} ya terminó: no se puede cancelar.");
        }
    }

    private static CancellationSummaryDto Summary(int screeningCount, IReadOnlyList<AffectedSale> sales)
    {
        var refunds = sales.Select(Refunds.For).ToList();
        return new CancellationSummaryDto(
            screeningCount,
            sales.Sum(s => s.CancelledTickets),
            sales.Count,
            refunds.Count(r => r.Full),
            refunds.Count(r => !r.Full),
            MoneyDto.FromPesos(refunds.Sum(r => r.Amount)));
    }
}
