using System.Data;
using Dapper;

namespace Cinepolis.Gestion.Infrastructure.Database;

/// <summary>Base de los repositorios: consultas Dapper sobre la conexión y transacción de la petición.</summary>
public abstract class Repository(DbSession db)
{
    /// <summary>Conexión y transacción compartidas de la petición.</summary>
    protected DbSession Db { get; } = db;

    /// <summary>
    /// Versión para concurrencia optimista: el <c>xmin</c> de PostgreSQL cambia en cada <c>UPDATE</c> de la fila,
    /// así que no hace falta una columna <c>version</c> en las tablas.
    /// </summary>
    protected const string Version = "xmin::text::bigint";

    /// <summary>
    /// Versión de un conjunto de filas: cambia si cualquiera cambia, se agrega o se borra.
    /// Con alias (<c>p.precio_boleto_id</c>) también califica <c>xmin</c>, que en un join no se puede usar suelto.
    /// </summary>
    protected static string SetVersion(string key)
    {
        var dot = key.LastIndexOf('.');
        var xmin = dot < 0 ? "xmin" : $"{key[..dot]}.xmin";
        return $"(hashtext(coalesce(string_agg({key}::text || ':' || {xmin}::text, ',' order by {key}), ''))::bigint & 2147483647)";
    }

    protected async Task<IReadOnlyList<T>> QueryAsync<T>(string sql, object? args, CancellationToken ct)
    {
        var connection = await Db.ConnectionAsync(ct);
        return (await connection.QueryAsync<T>(Command(sql, args, ct))).AsList();
    }

    protected async Task<T?> SingleOrDefaultAsync<T>(string sql, object? args, CancellationToken ct)
    {
        var connection = await Db.ConnectionAsync(ct);
        return await connection.QuerySingleOrDefaultAsync<T>(Command(sql, args, ct));
    }

    protected async Task<T> ScalarAsync<T>(string sql, object? args, CancellationToken ct)
    {
        var connection = await Db.ConnectionAsync(ct);
        return (await connection.ExecuteScalarAsync<T>(Command(sql, args, ct)))!;
    }

    protected async Task<int> ExecuteAsync(string sql, object? args, CancellationToken ct)
    {
        var connection = await Db.ConnectionAsync(ct);
        return await connection.ExecuteAsync(Command(sql, args, ct));
    }

    /// <summary>Bloquea una fila (<c>FOR UPDATE</c>) y devuelve su versión, o <c>null</c> si no existe.</summary>
    protected Task<long?> LockRowAsync(string table, string key, int id, CancellationToken ct) =>
        SingleOrDefaultAsync<long?>($"select {Version} from {table} where {key} = @id for update", new { id }, ct);

    private CommandDefinition Command(string sql, object? args, CancellationToken ct) =>
        new(sql, args, Db.Transaction, commandType: CommandType.Text, cancellationToken: ct);
}
