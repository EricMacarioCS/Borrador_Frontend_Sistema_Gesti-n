using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Activity;
using Cinepolis.Gestion.Application.Auth;
using Cinepolis.Gestion.Application.Complexes;
using Cinepolis.Gestion.Application.Content;
using Cinepolis.Gestion.Application.Employees;
using Cinepolis.Gestion.Application.Movies;
using Cinepolis.Gestion.Application.Prices;
using Cinepolis.Gestion.Application.Products;
using Cinepolis.Gestion.Application.Promotions;
using Cinepolis.Gestion.Application.Reference;
using Cinepolis.Gestion.Application.Screenings;
using Cinepolis.Gestion.Infrastructure.Database;
using Cinepolis.Gestion.Infrastructure.Documents;
using Cinepolis.Gestion.Infrastructure.Repositories;
using Cinepolis.Gestion.Infrastructure.Security;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Cinepolis.Gestion.Infrastructure;

public static class DependencyInjection
{
    /// <summary>Implementaciones de los puertos: PostgreSQL con Dapper, seguridad, reloj y documentos.</summary>
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration configuration)
    {
        DapperTypeHandlers.Register();

        var connectionString = configuration.GetConnectionString("CinepolisDb");
        if (string.IsNullOrWhiteSpace(connectionString))
            throw new InvalidOperationException(
                "Falta ConnectionStrings:CinepolisDb. En desarrollo: dotnet user-secrets set \"ConnectionStrings:CinepolisDb\" \"Host=...\". " +
                "En otros ambientes: variable de entorno ConnectionStrings__CinepolisDb.");
        var builder = new NpgsqlConnectionStringBuilder(connectionString)
        {
            // Las columnas timestamp sin zona guardan la hora local de los complejos.
            Timezone = "America/Mexico_City",
            ApplicationName = "cinepolis-gestion-api"
        };
        services.AddSingleton(_ => new NpgsqlDataSourceBuilder(builder.ConnectionString).Build());

        services.AddScoped<DbSession>();
        services.AddScoped<IUnitOfWork>(sp => sp.GetRequiredService<DbSession>());

        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<IBusinessClock, BusinessClock>();
        services.AddSingleton<IPasswordHasher, Pbkdf2PasswordHasher>();
        services.AddSingleton<ILoginThrottle, MemoryLoginThrottle>();
        services.AddSingleton<ISessionTokens, SessionTokens>();
        services.AddSingleton<IIdempotencyStore, MemoryIdempotencyStore>();
        services.AddSingleton<IExceptionTranslator, PostgresExceptionTranslator>();

        var documents = configuration.GetSection(DocumentStoreOptions.Section).Get<DocumentStoreOptions>() ?? new DocumentStoreOptions();
        if (string.Equals(documents.Provider, "Postgres", StringComparison.OrdinalIgnoreCase))
            services.AddScoped<IDocumentStore, PostgresDocumentStore>();
        else
            services.AddSingleton<IDocumentStore>(_ => new FileDocumentStore(documents.FilePath));

        services.AddScoped<IAdminAccountRepository, AdminAccountRepository>();
        services.AddScoped<IAdminSessionRepository, AdminSessionRepository>();
        services.AddScoped<IAuditLog, AuditLog>();
        services.AddScoped<IActivityRepository, ActivityRepository>();
        services.AddScoped<IReferenceRepository, ReferenceRepository>();
        services.AddScoped<IComplexRepository, ComplexRepository>();
        services.AddScoped<IMovieRepository, MovieRepository>();
        services.AddScoped<IScreeningRepository, ScreeningRepository>();
        services.AddScoped<ICancellationRepository, CancellationRepository>();
        services.AddScoped<IPriceRepository, PriceRepository>();
        services.AddScoped<IProductRepository, ProductRepository>();
        services.AddScoped<ICatalogRepository, CatalogRepository>();
        services.AddScoped<IPromotionRepository, PromotionRepository>();
        services.AddScoped<IContentRepository, ContentRepository>();
        services.AddScoped<IEmployeeRepository, EmployeeRepository>();
        return services;
    }
}
