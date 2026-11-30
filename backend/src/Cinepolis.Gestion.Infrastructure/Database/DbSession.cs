using System.Data;
using Cinepolis.Gestion.Application.Abstractions;
using Npgsql;

namespace Cinepolis.Gestion.Infrastructure.Database;

/// <summary>
/// Conexión y transacción de la petición actual. Implementa la unidad de trabajo: los repositorios
/// usan la misma conexión y, si hay una transacción abierta, participan en ella.
/// </summary>
public sealed class DbSession(NpgsqlDataSource dataSource) : IUnitOfWork, IAsyncDisposable
{
    private NpgsqlConnection? connection;

    public NpgsqlTransaction? Transaction { get; private set; }

    public async Task<NpgsqlConnection> ConnectionAsync(CancellationToken ct)
    {
        if (connection is null)
        {
            connection = dataSource.CreateConnection();
        }
        if (connection.State != ConnectionState.Open) await connection.OpenAsync(ct);
        return connection;
    }

    public async Task<T> InTransactionAsync<T>(Func<CancellationToken, Task<T>> work, CancellationToken cancellationToken)
    {
        // Una transacción anidada se une a la que ya está abierta.
        if (Transaction is not null) return await work(cancellationToken);

        var open = await ConnectionAsync(cancellationToken);
        Transaction = await open.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
        try
        {
            var result = await work(cancellationToken);
            await Transaction.CommitAsync(cancellationToken);
            return result;
        }
        catch
        {
            await Transaction.RollbackAsync(CancellationToken.None);
            throw;
        }
        finally
        {
            await Transaction.DisposeAsync();
            Transaction = null;
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (Transaction is not null) await Transaction.DisposeAsync();
        if (connection is not null) await connection.DisposeAsync();
    }
}
