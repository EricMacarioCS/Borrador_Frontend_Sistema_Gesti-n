using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Cinepolis.Gestion.Domain.Common;

/// <summary>URL amigable: sin acentos, minúsculas y guiones. Igual que <c>slugify</c> del frontend.</summary>
public static partial class Slug
{
    public static string From(string value, int maxLength = 80)
    {
        var decomposed = value.Normalize(NormalizationForm.FormD);
        var builder = new StringBuilder(decomposed.Length);
        foreach (var ch in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) != UnicodeCategory.NonSpacingMark) builder.Append(ch);
        }
        var slug = NonAlphanumeric().Replace(builder.ToString().ToLowerInvariant(), "-").Trim('-');
        return slug.Length > maxLength ? slug[..maxLength].TrimEnd('-') : slug;
    }

    [GeneratedRegex("[^a-z0-9]+")]
    private static partial Regex NonAlphanumeric();
}
