using Cinepolis.Gestion.Application.Screenings;
using Cinepolis.Gestion.Domain.Sales;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

/// <summary>Cancelación de funciones sobre <c>venta</c>, <c>detalle_venta_boleto</c>, <c>pago</c> y <c>funcion</c>.</summary>
public sealed class CancellationRepository(DbSession db) : Repository(db), ICancellationRepository
{
    private sealed class SaleRow
    {
        public int SaleId { get; set; }
        public string State { get; set; } = "";
        public decimal Total { get; set; }
        public decimal ServiceFee { get; set; }
        public decimal AlreadyRefunded { get; set; }
        public int TicketsTotal { get; set; }
        public int TicketsActive { get; set; }
        public int CancelledTickets { get; set; }
        public decimal CancelledAmount { get; set; }
    }

    public async Task<IReadOnlyList<AffectedSale>> AffectedSalesAsync(IReadOnlyList<int> screeningIds, CancellationToken ct) =>
        (await QueryAsync<SaleRow>("""
            select v.venta_id as SaleId, v.estado as State, v.importe_total as Total, v.cargo_servicio as ServiceFee,
                   v.monto_reembolsado as AlreadyRefunded,
                   count(*)::int as TicketsTotal,
                   (count(*) filter (where d.estado = 'activo'))::int as TicketsActive,
                   (count(*) filter (where d.estado = 'activo' and a.funcion_id = any(@ids)))::int as CancelledTickets,
                   coalesce(sum(d.precio_unitario) filter (where d.estado = 'activo' and a.funcion_id = any(@ids)), 0) as CancelledAmount
            from venta v
            join detalle_venta_boleto d on d.venta_id = v.venta_id
            join asiento a on a.asiento_id = d.asiento_id
            where v.venta_id in (
                select d2.venta_id from detalle_venta_boleto d2 join asiento a2 on a2.asiento_id = d2.asiento_id
                where a2.funcion_id = any(@ids) and d2.estado = 'activo')
            group by v.venta_id
            order by v.venta_id
            """, new { ids = screeningIds.ToArray() }, ct))
        .Select(r => new AffectedSale(r.SaleId, r.State, r.Total, r.ServiceFee, r.AlreadyRefunded,
            r.TicketsTotal, r.TicketsActive, r.CancelledTickets, r.CancelledAmount))
        .ToList();

    public async Task CancelAsync(IReadOnlyList<int> screeningIds, IReadOnlyList<SaleRefund> refunds, string reason, int? adminId, DateTime now, CancellationToken ct)
    {
        var ids = screeningIds.ToArray();
        await ExecuteAsync("update funcion set activa = false where funcion_id = any(@ids)", new { ids }, ct);
        await ExecuteAsync("""
            update detalle_venta_boleto d set estado = 'cancelado'
            from asiento a
            where a.asiento_id = d.asiento_id and a.funcion_id = any(@ids) and d.estado = 'activo'
            """, new { ids }, ct);
        if (refunds.Count == 0) return;

        // Completa: la venta pasa a reembolsada. Parcial: sigue pagada con lo devuelto sumado.
        await ExecuteAsync("""
            update venta v set
                monto_reembolsado = least(v.importe_total, v.monto_reembolsado + r.amount),
                estado = case when not r.full_refund then v.estado when v.estado = 'pagada' then 'reembolsada' when v.estado = 'pendiente' then 'cancelada' else v.estado end,
                fecha_cancelacion = @now,
                motivo_cancelacion = @reason,
                cancelado_por_admin_id = @adminId
            from unnest(@sales, @amounts, @fulls) as r(sale_id, amount, full_refund)
            where v.venta_id = r.sale_id
            """,
            new
            {
                sales = refunds.Select(r => r.SaleId).ToArray(),
                amounts = refunds.Select(r => r.Amount).ToArray(),
                fulls = refunds.Select(r => r.Full).ToArray(),
                now, reason, adminId
            }, ct);
        // Académico: no hay proveedor de pagos; el pago de una venta reembolsada completa se marca reembolsado.
        await ExecuteAsync("""
            update pago set estado = 'reembolsado'
            where venta_id = any(@sales) and estado in ('aprobado', 'autorizado')
            """, new { sales = refunds.Where(r => r.Full && r.Amount > 0).Select(r => r.SaleId).ToArray() }, ct);
    }
}
