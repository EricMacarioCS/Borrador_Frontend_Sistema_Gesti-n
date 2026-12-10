namespace Cinepolis.Gestion.Domain.Sales;

/// <summary>
/// Una venta con boletos de funciones que se cancelan. Los montos van en pesos, como en <c>venta</c>.
/// </summary>
/// <param name="TicketsTotal">Todos los boletos de la venta, también los ya cancelados antes.</param>
/// <param name="TicketsActive">Boletos que siguen activos antes de esta cancelación.</param>
/// <param name="CancelledTickets">Boletos activos de las funciones que se cancelan ahora.</param>
/// <param name="CancelledAmount">Suma de <c>precio_unitario</c> de esos boletos (precio de lista, como dice el contrato de promociones).</param>
/// <param name="CancelledDiscount">Parte del descuento de la venta que corresponde a esos boletos: lo que no se cobró, no se devuelve.</param>
/// <param name="CancelledExtra">Cargos extra de esos boletos (lentes 3D, <c>detalle_venta_boleto.cargo_extra</c>): se devuelven completos.</param>
public sealed record AffectedSale(
    int SaleId, string State, decimal Total, decimal ServiceFee, decimal AlreadyRefunded,
    int TicketsTotal, int TicketsActive, int CancelledTickets, decimal CancelledAmount, decimal CancelledDiscount = 0m,
    decimal CancelledExtra = 0m);

public sealed record SaleRefund(int SaleId, decimal Amount, bool Full);

/// <summary>
/// Reembolso por cancelación de funciones. Académico: no hay pagos reales, solo se registra.
/// Se devuelve lo que se pagó por los boletos cancelados (su precio de lista menos su parte del descuento, más sus lentes 3D) más la parte
/// proporcional del cargo por servicio. La dulcería de la venta no se reembolsa.
/// </summary>
public static class Refunds
{
    public static SaleRefund For(AffectedSale sale)
    {
        // Solo las ventas pagadas tienen algo que devolver.
        var amount = 0m;
        if (sale.State == "pagada" && sale.CancelledTickets > 0)
        {
            var fee = sale.TicketsTotal > 0 ? sale.ServiceFee * sale.CancelledTickets / sale.TicketsTotal : 0m;
            var paid = Math.Max(0m, sale.CancelledAmount - sale.CancelledDiscount) + sale.CancelledExtra;
            amount = decimal.Round(paid + fee, 2, MidpointRounding.AwayFromZero);
            // Nunca más de lo que queda por devolver (ck_venta_monto_reembolsado).
            amount = Math.Min(amount, Math.Max(0m, sale.Total - sale.AlreadyRefunded));
        }
        // Completa: ya no le quedan boletos activos.
        return new SaleRefund(sale.SaleId, amount, sale.CancelledTickets >= sale.TicketsActive);
    }
}
