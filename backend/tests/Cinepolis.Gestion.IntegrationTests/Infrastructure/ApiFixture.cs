using System.Security.Cryptography;
using Cinepolis.Gestion.Infrastructure.Seeding;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Testcontainers.PostgreSql;

namespace Cinepolis.Gestion.IntegrationTests.Infrastructure;

/// <summary>
/// Levanta una vez por corrida un PostgreSQL desechable en Docker con el esquema real de <c>cinepolis_vision</c>
/// y datos ficticios (<c>Database/seed.sql</c>), y el API completo en memoria apuntando a esa base.
/// </summary>
public sealed class ApiFixture : IAsyncLifetime
{
    public const string Password = "Prueba-Integracion-2026";

    /// <summary>Cuentas sembradas. El gerente y las cuentas auxiliares administran el complejo 1.</summary>
    public const string Admin = "admin@prueba.test";
    public const string Manager = "gerente@prueba.test";
    public const string LockoutAccount = "bloqueo@prueba.test";
    public const string DeactivatedAccount = "inactiva@prueba.test";

    private readonly PostgreSqlContainer database = new PostgreSqlBuilder("postgres:18-alpine")
        .WithDatabase("cinepolis_vision")
        .Build();

    private readonly string documentsDirectory = Path.Combine(Path.GetTempPath(), $"cinepolis-pruebas-{Guid.NewGuid():N}");
    private WebApplicationFactory<Program>? factory;
    private NpgsqlDataSource? dataSource;

    public WebApplicationFactory<Program> Factory => factory ?? throw new InvalidOperationException("El fixture no ha arrancado.");

    public async Task InitializeAsync()
    {
        await database.StartAsync();
        await RunScriptAsync("schema.sql");
        await RunScriptAsync("seed.sql");
        Directory.CreateDirectory(documentsDirectory);

        factory = new WebApplicationFactory<Program>().WithWebHostBuilder(host =>
        {
            // Un ambiente propio: no se leen los user-secrets ni appsettings.Development.json del desarrollador.
            host.UseEnvironment("Testing");
            host.UseSetting("ConnectionStrings:CinepolisDb", database.GetConnectionString());
            host.UseSetting("Security:CsrfKey", Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
            host.UseSetting("Security:SecureCookie", "false");
            // Todas las pruebas entran desde la misma "IP": con el límite normal de 10 por minuto se bloquearían entre sí.
            host.UseSetting("Security:LoginAttemptsPerMinute", "10000");
            host.UseSetting("Documents:Provider", "File");
            host.UseSetting("Documents:FilePath", Path.Combine(documentsDirectory, "documentos.json"));
        });

        await SeedAccountAsync(Admin, "admin", roleId: 1, complexId: null);
        await SeedAccountAsync(Manager, "gerente", roleId: 2, complexId: 1);
        await SeedAccountAsync(LockoutAccount, "bloqueo", roleId: 2, complexId: 1);
        await SeedAccountAsync(DeactivatedAccount, "inactiva", roleId: 2, complexId: 1);
    }

    public async Task DisposeAsync()
    {
        if (factory is not null) await factory.DisposeAsync();
        if (dataSource is not null) await dataSource.DisposeAsync();
        await database.DisposeAsync();
        try { Directory.Delete(documentsDirectory, recursive: true); } catch (IOException) { }
    }

    /// <summary>Cliente nuevo, con su propio frasco de cookies (sesión independiente).</summary>
    public ApiClient CreateClient() => new(Factory.CreateClient(new WebApplicationFactoryClientOptions
    {
        BaseAddress = new Uri("http://localhost/api/admin/v1/"),
        HandleCookies = true,
        AllowAutoRedirect = false
    }));

    /// <summary>Cliente que ya inició sesión.</summary>
    public async Task<ApiClient> SignedInAsync(string login)
    {
        var client = CreateClient();
        await client.SignInAsync(login);
        return client;
    }

    public async Task<T> ScalarAsync<T>(string sql, object? parameters = null)
    {
        await using var command = Command(sql, parameters);
        return (T)Convert.ChangeType((await command.ExecuteScalarAsync())!, typeof(T));
    }

    public async Task ExecuteAsync(string sql, object? parameters = null)
    {
        await using var command = Command(sql, parameters);
        await command.ExecuteNonQueryAsync();
    }

    /// <summary>Comando sobre la base de pruebas; abre y cierra su propia conexión.</summary>
    private NpgsqlCommand Command(string sql, object? parameters)
    {
        dataSource ??= NpgsqlDataSource.Create(database.GetConnectionString());
        var command = dataSource.CreateCommand(sql);
        foreach (var property in parameters?.GetType().GetProperties() ?? [])
            command.Parameters.AddWithValue(property.Name, property.GetValue(parameters) ?? DBNull.Value);
        return command;
    }

    private async Task SeedAccountAsync(string email, string username, int roleId, int? complexId)
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        var seeder = ActivatorUtilities.CreateInstance<AdminSeeder>(scope.ServiceProvider);
        await seeder.RunAsync(new SeedAdminRequest(email, Password, roleId, complexId, username), CancellationToken.None);
    }

    private async Task RunScriptAsync(string file)
    {
        var script = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "Database", file));
        var result = await database.ExecScriptAsync("\\set ON_ERROR_STOP on\n" + script);
        if (result.ExitCode != 0) throw new InvalidOperationException($"Falló {file}: {result.Stderr}");
    }
}

[CollectionDefinition(Name)]
public sealed class ApiCollection : ICollectionFixture<ApiFixture>
{
    public const string Name = "API con PostgreSQL";
}
