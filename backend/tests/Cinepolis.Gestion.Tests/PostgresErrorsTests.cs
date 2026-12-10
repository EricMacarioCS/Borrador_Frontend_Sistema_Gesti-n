using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Infrastructure.Database;
using Npgsql;

namespace Cinepolis.Gestion.Tests;

public sealed class PostgresErrorsTests
{
    [Theory]
    [InlineData(PostgresErrorCodes.DeadlockDetected)]
    [InlineData(PostgresErrorCodes.SerializationFailure)]
    public void Dos_cambios_que_chocan_piden_intentar_de_nuevo_en_vez_de_un_error_500(string sqlState)
    {
        var translated = new PostgresExceptionTranslator().Translate(new PostgresException("deadlock detected", "ERROR", "ERROR", sqlState));

        Assert.NotNull(translated);
        Assert.Equal(ErrorKind.InUse, translated.Kind);
        Assert.Contains("inténtalo de nuevo", translated.Detail);
    }
}
