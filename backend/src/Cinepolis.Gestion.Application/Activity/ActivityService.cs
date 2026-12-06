using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;

namespace Cinepolis.Gestion.Application.Activity;

public sealed record ActivityDto(string Id, string At, string Actor, string Area, string Summary);
public sealed record ActivityRecord(long Id, DateTime At, string Actor, string Area, string Summary);

public interface IActivityRepository
{
    /// <param name="complexIds"><c>null</c>: toda la cadena. Con valor: solo lo que hicieron cuentas de esos complejos.</param>
    /// <param name="area">Solo esa área (por ejemplo, «Tarifas» o «Acceso»); <c>null</c>, todas.</param>
    Task<IReadOnlyList<ActivityRecord>> LatestAsync(int limit, IReadOnlyList<int>? complexIds, string? area, CancellationToken ct);
}

/// <summary>
/// Bitácora: quién cambió qué y cuándo (regla 5 del contrato). El administrador ve toda la cadena; una cuenta de complejo
/// solo ve lo que hizo el personal de su complejo, para no exponer cambios ni nombres de otros complejos.
/// </summary>
public sealed class ActivityService(IActivityRepository activity, IBusinessClock clock, ICurrentUser user)
{
    public async Task<ListDto<ActivityDto>> ListAsync(int? limit, string? area, CancellationToken ct)
    {
        var filter = string.IsNullOrWhiteSpace(area) ? null : area.Trim()[..Math.Min(area.Trim().Length, 50)];
        var records = await activity.LatestAsync(Math.Clamp(limit ?? 20, 1, 100), user.ComplexIds, filter, ct);
        return ListDto.Of(records.Select(r => new ActivityDto(r.Id.ToString(), clock.ToInstant(r.At), r.Actor, r.Area, r.Summary)));
    }
}
