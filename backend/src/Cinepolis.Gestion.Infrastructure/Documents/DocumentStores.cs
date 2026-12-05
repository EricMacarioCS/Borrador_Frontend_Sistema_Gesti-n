using System.Text.Json;
using System.Text.Json.Nodes;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Documents;

public sealed class DocumentStoreOptions
{
    public const string Section = "Documents";
    /// <summary><c>File</c> (por defecto, sin tocar la BD) o <c>Postgres</c> (tabla <c>gestion_documento</c>).</summary>
    public string Provider { get; set; } = "File";
    public string FilePath { get; set; } = "data/documentos-gestion.json";
}

/// <summary>
/// Documentos en un archivo JSON. Sirve mientras no exista la tabla <c>gestion_documento</c>;
/// es para una sola instancia del servidor y no participa en la transacción de la BD.
/// </summary>
public sealed class FileDocumentStore : IDocumentStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly string path;
    private Dictionary<string, Entry>? cache;

    private sealed record Entry(long Version, JsonNode? Value);

    public FileDocumentStore(string path)
    {
        this.path = Path.GetFullPath(path);
        Directory.CreateDirectory(Path.GetDirectoryName(this.path)!);
    }

    public async Task<VersionedDocument<T>?> GetAsync<T>(string key, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            var entries = await LoadAsync(ct);
            return entries.TryGetValue(key, out var entry) ? new VersionedDocument<T>(entry.Value.Deserialize<T>(Json)!, entry.Version) : null;
        }
        finally { gate.Release(); }
    }

    public async Task<VersionedDocument<T>> SaveAsync<T>(string key, T value, long expectedVersion, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            var entries = await LoadAsync(ct);
            var current = entries.TryGetValue(key, out var entry) ? entry.Version : 0;
            if (current != expectedVersion) throw Fail.VersionConflict(current);
            entries[key] = new Entry(current + 1, JsonSerializer.SerializeToNode(value, Json));
            await PersistAsync(entries, ct);
            return new VersionedDocument<T>(value, current + 1);
        }
        finally { gate.Release(); }
    }

    public async Task MutateAsync<T>(string key, Func<T?, T> mutate, CancellationToken ct) where T : class
    {
        await gate.WaitAsync(ct);
        try
        {
            var entries = await LoadAsync(ct);
            entries.TryGetValue(key, out var entry);
            var next = mutate(entry?.Value.Deserialize<T>(Json));
            entries[key] = new Entry((entry?.Version ?? 0) + 1, JsonSerializer.SerializeToNode(next, Json));
            await PersistAsync(entries, ct);
        }
        finally { gate.Release(); }
    }

    private async Task<Dictionary<string, Entry>> LoadAsync(CancellationToken ct)
    {
        if (cache is not null) return cache;
        if (!File.Exists(path)) return cache = [];
        await using var stream = File.OpenRead(path);
        return cache = await JsonSerializer.DeserializeAsync<Dictionary<string, Entry>>(stream, Json, ct) ?? [];
    }

    /// <summary>Escribe en un archivo temporal y lo reemplaza: un corte a medias no deja el archivo dañado.</summary>
    private async Task PersistAsync(Dictionary<string, Entry> entries, CancellationToken ct)
    {
        var temp = path + ".tmp";
        await File.WriteAllTextAsync(temp, JsonSerializer.Serialize(entries, Json), ct);
        File.Move(temp, path, overwrite: true);
    }
}

/// <summary>
/// Documentos en la tabla <c>gestion_documento</c> (ver <c>database/001_gestion_documento.sql</c>).
/// Participa en la transacción de la petición, así que se confirma o revierte junto con lo demás.
/// </summary>
public sealed class PostgresDocumentStore(DbSession db) : Repository(db), IDocumentStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private sealed class Row
    {
        public string Content { get; set; } = "";
        public long Version { get; set; }
    }

    public async Task<VersionedDocument<T>?> GetAsync<T>(string key, CancellationToken ct)
    {
        var row = await SingleOrDefaultAsync<Row>("select contenido::text as Content, version as Version from gestion_documento where clave = @key", new { key }, ct);
        return row is null ? null : new VersionedDocument<T>(JsonSerializer.Deserialize<T>(row.Content, Json)!, row.Version);
    }

    public async Task<VersionedDocument<T>> SaveAsync<T>(string key, T value, long expectedVersion, CancellationToken ct)
    {
        var content = JsonSerializer.Serialize(value, Json);
        var saved = expectedVersion == 0
            ? await SingleOrDefaultAsync<long?>("""
                insert into gestion_documento (clave, contenido, version) values (@key, @content::jsonb, 1)
                on conflict (clave) do nothing returning version
                """, new { key, content }, ct)
            : await SingleOrDefaultAsync<long?>("""
                update gestion_documento set contenido = @content::jsonb, version = version + 1, actualizado_en = now()
                where clave = @key and version = @expectedVersion returning version
                """, new { key, content, expectedVersion }, ct);
        if (saved is null)
        {
            var current = await SingleOrDefaultAsync<long?>("select version from gestion_documento where clave = @key", new { key }, ct) ?? 0;
            throw Fail.VersionConflict(current);
        }
        return new VersionedDocument<T>(value, saved.Value);
    }

    public async Task MutateAsync<T>(string key, Func<T?, T> mutate, CancellationToken ct) where T : class
    {
        var row = await SingleOrDefaultAsync<Row>("select contenido::text as Content, version as Version from gestion_documento where clave = @key for update", new { key }, ct);
        var next = mutate(row is null ? null : JsonSerializer.Deserialize<T>(row.Content, Json));
        await ExecuteAsync("""
            insert into gestion_documento (clave, contenido, version) values (@key, @content::jsonb, 1)
            on conflict (clave) do update set contenido = excluded.contenido, version = gestion_documento.version + 1, actualizado_en = now()
            """, new { key, content = JsonSerializer.Serialize(next, Json) }, ct);
    }
}
