using System.Security.Cryptography;

namespace Cinepolis.Gestion.Application.Common;

/// <summary>
/// Contraseña temporal al azar (criptográficamente segura) para una cuenta nueva o restablecida. Se muestra una sola vez
/// a quien la generó y en la base solo se guarda su huella. Sin letras que se confundan (0/O, 1/l/I).
/// </summary>
public static class TemporaryPassword
{
    private const string Alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    /// <summary>Tres grupos de cinco caracteres, por ejemplo <c>Hk7pz-Q2wmB-r9TxE</c> (unos 87 bits).</summary>
    public static string New() =>
        string.Join('-', Enumerable.Range(0, 3).Select(_ => RandomNumberGenerator.GetString(Alphabet, 5)));
}
