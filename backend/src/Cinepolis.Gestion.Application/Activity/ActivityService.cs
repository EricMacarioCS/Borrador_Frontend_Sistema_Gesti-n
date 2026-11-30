using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;

namespace Cinepolis.Gestion.Application.Activity;

public sealed record ActivityDto(string Id, string At, string Actor, string Area, string Summary);
public sealed record ActivityRecord(long Id, DateTime At, string Actor, string Area, string Summary);

public interface IActivityRepository
{
    Task<IReadOnlyList<ActivityRecord>> LatestAsync(int limit, CancellationToken ct);
}

/// <summary>Bitácora: quién cambió qué y cuándo (regla 5 del contrato).</summary>
public sealed class ActivityService(IActivityRepository activity, IBusinessClock clock)
{
    public async Task<ListDto<ActivityDto>> ListAsync(int? limit, CancellationToken ct)
    {
        var records = await activity.LatestAsync(Math.Clamp(limit ?? 20, 1, 100), ct);
        return ListDto.Of(records.Select(r => new ActivityDto(r.Id.ToString(), clock.ToInstant(r.At), r.Actor, r.Area, r.Summary)));
    }
}
