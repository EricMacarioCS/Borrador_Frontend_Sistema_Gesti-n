using System.Globalization;
using System.Text.RegularExpressions;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Domain.Scheduling;

/// <summary>Horas locales "HH:MM" y minutos absolutos para comparar horarios que cruzan la medianoche.</summary>
public static partial class ClockTime
{
    public const int MinutesPerDay = 1440;

    public static bool IsValid(string? value) => value is not null && TimePattern().IsMatch(value);

    public static TimeOnly Parse(string? value, string field, string label = "Hora")
    {
        if (!IsValid(value)) throw Fail.Validation($"{label} inválida.", field);
        return TimeOnly.ParseExact(value!, "HH:mm", CultureInfo.InvariantCulture);
    }

    public static string Format(TimeOnly time) => time.ToString("HH:mm", CultureInfo.InvariantCulture);

    public static DateOnly ParseDate(string? value, string field, string label)
    {
        if (value is null || !DatePattern().IsMatch(value) ||
            !DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date))
            throw Fail.Validation($"{label}: fecha inválida.", field);
        return date;
    }

    public static DateOnly? ParseOptionalDate(string? value, string field, string label) =>
        string.IsNullOrWhiteSpace(value) ? null : ParseDate(value, field, label);

    public static string FormatDate(DateOnly date) => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>Minutos desde una época fija: permite restar horarios de días distintos.</summary>
    public static long AbsoluteMinutes(DateOnly date, TimeOnly time) =>
        (long)date.DayNumber * MinutesPerDay + time.Hour * 60 + time.Minute;

    /// <summary>Hora de término y si cae al día siguiente.</summary>
    public static (TimeOnly End, bool NextDay) EndOf(TimeOnly start, int durationMinutes)
    {
        var total = start.Hour * 60 + start.Minute + durationMinutes;
        var minutes = total % MinutesPerDay;
        return (new TimeOnly(minutes / 60, minutes % 60), total >= MinutesPerDay);
    }

    /// <summary>Duración en minutos entre inicio y término guardados en la BD (el término puede ser del día siguiente).</summary>
    public static int DurationBetween(TimeOnly start, TimeOnly end)
    {
        var minutes = (end.Hour * 60 + end.Minute) - (start.Hour * 60 + start.Minute);
        return minutes <= 0 ? minutes + MinutesPerDay : minutes;
    }

    [GeneratedRegex(@"^([01]\d|2[0-3]):[0-5]\d$")]
    private static partial Regex TimePattern();

    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}$")]
    private static partial Regex DatePattern();
}
