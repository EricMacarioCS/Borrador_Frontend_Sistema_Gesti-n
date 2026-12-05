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
using Cinepolis.Gestion.Domain.Scheduling;
using Microsoft.Extensions.DependencyInjection;

namespace Cinepolis.Gestion.Application;

public static class DependencyInjection
{
    /// <summary>Casos de uso. No dependen de la base de datos ni de HTTP: solo de los puertos.</summary>
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddSingleton<IRoomSelectionStrategy, FewestProjectionsFirst>();
        services.AddSingleton<SchedulePlanner>();

        services.AddScoped<ProjectionCatalog>();
        services.AddScoped<MovieDatesStore>();
        services.AddScoped<ProductFlagsStore>();
        services.AddScoped<PromotionRulesStore>();

        services.AddScoped<AuthService>();
        services.AddScoped<ReferenceService>();
        services.AddScoped<ComplexesService>();
        services.AddScoped<MoviesService>();
        services.AddScoped<ScreeningsService>();
        services.AddScoped<CancellationsService>();
        services.AddScoped<PricesService>();
        services.AddScoped<ProductsService>();
        services.AddScoped<CatalogService>();
        services.AddScoped<PromotionsService>();
        services.AddScoped<ContentService>();
        services.AddScoped<EmployeesService>();
        services.AddScoped<ActivityService>();
        return services;
    }
}
