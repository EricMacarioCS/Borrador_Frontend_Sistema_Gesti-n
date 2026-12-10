using Cinepolis.Gestion.Api.Security;
using Cinepolis.Gestion.Application.Activity;
using Cinepolis.Gestion.Application.Complexes;
using Cinepolis.Gestion.Application.Content;
using Cinepolis.Gestion.Application.Employees;
using Cinepolis.Gestion.Application.Movies;
using Cinepolis.Gestion.Application.Prices;
using Cinepolis.Gestion.Application.Products;
using Cinepolis.Gestion.Application.Promotions;
using Cinepolis.Gestion.Application.Reference;
using Cinepolis.Gestion.Application.Screenings;
using Cinepolis.Gestion.Application.Stats;
using Microsoft.AspNetCore.Mvc;
using P = Cinepolis.Gestion.Domain.Common.Permissions;

namespace Cinepolis.Gestion.Api.Endpoints;

/// <summary>
/// Rutas del API de gestión (<c>docs/contrato-api.md</c>). Cada una solo traduce HTTP al caso de uso;
/// las reglas viven en la capa de aplicación.
/// </summary>
public static class ManagementEndpoints
{
    private static RouteHandlerBuilder Need(this RouteHandlerBuilder route, string permission) => route.RequireAuthorization(Policies.For(permission));

    public static void MapManagement(this RouteGroupBuilder root)
    {
        // Todo lo de aquí exige sesión y, en escrituras, token CSRF.
        var api = root.MapGroup("").RequireAuthorization(Policies.Session).AddEndpointFilter<CsrfFilter>();

        api.MapGet("/reference-data", (ReferenceService s, CancellationToken ct) => s.GetAsync(ct));

        MapComplexes(api);
        MapMovies(api);
        MapScreenings(api);
        MapPrices(api);
        MapProducts(api);
        MapPromotions(api);
        MapContent(api);
        MapEmployees(api);

        api.MapGet("/activity", (int? limit, string? area, ActivityService s, CancellationToken ct) => s.ListAsync(limit, area, ct));
        api.MapGet("/stats", (string? from, string? to, string? complexId, StatsService s, CancellationToken ct) => s.GetAsync(from, to, complexId, ct))
            .Need(P.DashboardView); // De momento, quien ve el panel ve las estadísticas (no hay permiso propio en la BD).
    }

    private static void MapComplexes(RouteGroupBuilder api)
    {
        api.MapPut("/complexes/{id}", (string id, ComplexInput input, ComplexesService s, CancellationToken ct) => s.UpdateComplexAsync(id, input, ct))
            .Need(P.ComplexesManage);
        api.MapGet("/complexes/{id}/rooms", (string id, ComplexesService s, CancellationToken ct) => s.ListRoomsAsync(id, ct));
        api.MapPost("/complexes/{id}/rooms", async (string id, NewRoomInput input, ComplexesService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.CreateRoomAsync(id, input, ct))).Need(P.ComplexesManage);
        api.MapPut("/rooms/{id}", (string id, RoomInput input, ComplexesService s, CancellationToken ct) => s.UpdateRoomAsync(id, input, ct))
            .Need(P.ComplexesManage);
        api.MapGet("/rooms/{id}/seat-template", (string id, ComplexesService s, CancellationToken ct) => s.GetSeatTemplateAsync(id, ct));
        api.MapPut("/rooms/{id}/seat-template", (string id, SeatTemplateInput input, ComplexesService s, CancellationToken ct) =>
            s.SaveSeatTemplateAsync(id, input, ct)).Need(P.ComplexesManage);
    }

    private static void MapMovies(RouteGroupBuilder api)
    {
        api.MapGet("/movies", (MoviesService s, CancellationToken ct) => s.ListAsync(ct));
        api.MapPost("/movies", async (MovieInput input, MoviesService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.CreateAsync(input, ct))).Need(P.MoviesManage);
        api.MapPut("/movies/{id}", (string id, MovieInput input, MoviesService s, CancellationToken ct) => s.UpdateAsync(id, input, ct))
            .Need(P.MoviesManage);
        api.MapDelete("/movies/{id}", async (string id, long? version, MoviesService s, CancellationToken ct) =>
        {
            await s.DeleteAsync(id, version, ct);
            return TypedResults.NoContent();
        }).Need(P.MoviesManage);
    }

    private static void MapScreenings(RouteGroupBuilder api)
    {
        api.MapGet("/screenings", (string? from, string? to, string? complexId, string? movieId, ScreeningsService s, CancellationToken ct) =>
            s.ListAsync(from, to, complexId, movieId, ct));
        api.MapPost("/screening-batches/preview", (ScheduleInput input, ScreeningsService s, CancellationToken ct) => s.PreviewAsync(input, ct))
            .Need(P.ScreeningsManage);
        api.MapPost("/screening-batches", async (ScheduleInput input, [FromHeader(Name = "Idempotency-Key")] string? key, ScreeningsService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.CreateBatchAsync(input, key, ct))).Need(P.ScreeningsManage);
        api.MapPost("/screening-lists/preview", (ScreeningListInput input, ScreeningsService s, CancellationToken ct) => s.PreviewListAsync(input, ct))
            .Need(P.ScreeningsManage);
        api.MapPost("/screening-lists", async (ScreeningListInput input, [FromHeader(Name = "Idempotency-Key")] string? key, ScreeningsService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.CreateListAsync(input, key, ct))).Need(P.ScreeningsManage);
        api.MapPut("/screenings/{id}", (string id, ScreeningUpdateInput input, ScreeningsService s, CancellationToken ct) => s.UpdateAsync(id, input, ct))
            .Need(P.ScreeningsManage);
        // Cancelar funciones con boletos vendidos (corte de luz, falla técnica). El reembolso solo se registra.
        api.MapPost("/screenings/cancellations/preview", (CancellationInput input, CancellationsService s, CancellationToken ct) => s.PreviewAsync(input, ct))
            .Need(P.ScreeningsManage);
        api.MapPost("/screenings/cancellations", (CancellationInput input, [FromHeader(Name = "Idempotency-Key")] string? key, CancellationsService s, CancellationToken ct) =>
            s.CancelAsync(input, key, ct)).Need(P.ScreeningsManage);
        api.MapPost("/screenings/status", (StatusInput input, ScreeningsService s, CancellationToken ct) => s.SetStatusAsync(input, ct))
            .Need(P.ScreeningsManage);
        api.MapPost("/screenings/removals", async (RemovalInput input, ScreeningsService s, CancellationToken ct) =>
        {
            await s.RemoveAsync(input, ct);
            return TypedResults.NoContent();
        }).Need(P.ScreeningsManage);
    }

    private static void MapPrices(RouteGroupBuilder api)
    {
        api.MapGet("/ticket-types", (PricesService s, CancellationToken ct) => s.ListTicketTypesAsync(ct));
        api.MapPost("/ticket-types", async (TicketTypeInput input, PricesService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.SaveTicketTypeAsync(null, input, ct))).Need(P.PricesManage);
        api.MapPut("/ticket-types/{id}", (string id, TicketTypeInput input, PricesService s, CancellationToken ct) => s.SaveTicketTypeAsync(id, input, ct))
            .Need(P.PricesManage);
        api.MapGet("/complexes/{id}/ticket-prices", (string id, PricesService s, CancellationToken ct) => s.GetSheetAsync(id, ct));
        api.MapPut("/complexes/{id}/ticket-prices", (string id, PriceSheetInput input, PricesService s, CancellationToken ct) =>
            s.SaveSheetAsync(id, input, ct)).Need(P.PricesManage);
        api.MapPut("/glasses-fee", (GlassesFeeInput input, PricesService s, CancellationToken ct) => s.ApplyGlassesFeeAsync(input, ct))
            .Need(P.PricesManage);
        api.MapGet("/complexes/{id}/ticket-price-history", (string id, PricesService s, CancellationToken ct) => s.HistoryAsync(id, ct))
            .Need(P.PricesManage);
    }

    private static void MapProducts(RouteGroupBuilder api)
    {
        api.MapGet("/product-categories", (ProductsService s, CancellationToken ct) => s.ListCategoriesAsync(ct));
        api.MapPost("/product-categories", async (CategoryInput input, ProductsService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.CreateCategoryAsync(input, ct))).Need(P.ProductsManage);
        api.MapGet("/products", (ProductsService s, CancellationToken ct) => s.ListAsync(ct));
        api.MapPost("/products", async (ProductInput input, ProductsService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.SaveAsync(null, input, ct))).Need(P.ProductsManage);
        api.MapPut("/products/{id}", (string id, ProductInput input, ProductsService s, CancellationToken ct) => s.SaveAsync(id, input, ct))
            .Need(P.ProductsManage);

        api.MapGet("/complexes/{id}/catalog", (string id, CatalogService s, CancellationToken ct) => s.ListAsync(id, ct));
        api.MapPut("/complexes/{id}/catalog/{productId}", (string id, string productId, CatalogEntryInput input, CatalogService s, CancellationToken ct) =>
            s.SaveAsync(id, productId, input, ct)).Need(P.ProductsManage);
        api.MapDelete("/complexes/{id}/catalog/{productId}", async (string id, string productId, long? version, CatalogService s, CancellationToken ct) =>
        {
            await s.DeleteAsync(id, productId, version, ct);
            return TypedResults.NoContent();
        }).Need(P.ProductsManage);
        api.MapPut("/complexes/{id}/catalog/{productId}/availability", (string id, string productId, AvailabilityInput input, CatalogService s, CancellationToken ct) =>
            s.SetAvailabilityAsync(id, productId, input, ct)).Need(P.ProductsManage);
        api.MapGet("/complexes/{id}/price-history", (string id, CatalogService s, CancellationToken ct) => s.PriceHistoryAsync(id, ct));
    }

    private static void MapPromotions(RouteGroupBuilder api)
    {
        api.MapGet("/promotions", (PromotionsService s, CancellationToken ct) => s.ListAsync(ct));
        api.MapPost("/promotions", async (PromotionInput input, PromotionsService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.SaveAsync(null, input, ct))).Need(P.PromotionsManage);
        api.MapPut("/promotions/{id}", (string id, PromotionInput input, PromotionsService s, CancellationToken ct) => s.SaveAsync(id, input, ct))
            .Need(P.PromotionsManage);
        api.MapPut("/promotions/{id}/active", (string id, PromotionStatusInput input, PromotionsService s, CancellationToken ct) =>
            s.SetActiveAsync(id, input, ct)).Need(P.PromotionsManage);
        api.MapGet("/promotion-kinds", (PromotionsService s, CancellationToken ct) => s.ListKindsAsync(ct));
        // Folios (cupones) de las promociones que piden uno.
        api.MapGet("/folios", (string? promotionId, string? status, string? search, FoliosService s, CancellationToken ct) =>
            s.ListAsync(promotionId, status, search, ct)).Need(P.PromotionsManage);
        api.MapPost("/folios", async (FolioInput input, FoliosService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.CreateAsync(input, ct))).Need(P.PromotionsManage);
        api.MapPost("/folios/batch", async (FolioBatchInput input, FoliosService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, new { codes = await s.CreateBatchAsync(input, ct) })).Need(P.PromotionsManage);
        api.MapPut("/folios/{id}", (string id, FolioUpdateInput input, FoliosService s, CancellationToken ct) => s.UpdateAsync(id, input, ct))
            .Need(P.PromotionsManage);
        api.MapPut("/folios/{id}/cancel", (string id, FolioCancelInput input, FoliosService s, CancellationToken ct) => s.CancelAsync(id, input, ct))
            .Need(P.PromotionsManage);
        api.MapGet("/club-levels", (PromotionsService s, CancellationToken ct) => s.ListClubLevelsAsync(ct));
        api.MapGet("/club/stats", (string? from, string? to, StatsService s, CancellationToken ct) => s.GetClubAsync(from, to, ct))
            .Need(P.PromotionsManage);
        api.MapPut("/club-levels", (ClubLevelsInput input, PromotionsService s, CancellationToken ct) => s.SaveClubLevelsAsync(input, ct))
            .Need(P.PromotionsManage);
        api.MapPut("/club-levels/{id}", (string id, ClubLevelInput input, PromotionsService s, CancellationToken ct) => s.SaveClubLevelAsync(id, input, ct))
            .Need(P.PromotionsManage);
    }

    private static void MapContent(RouteGroupBuilder api)
    {
        api.MapGet("/banners", (ContentService s, CancellationToken ct) => s.ListBannersAsync(ct));
        api.MapPost("/banners", async (BannerInput input, ContentService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.SaveBannerAsync(null, input, ct))).Need(P.ContentManage);
        api.MapPut("/banners/{id}", (string id, BannerInput input, ContentService s, CancellationToken ct) => s.SaveBannerAsync(id, input, ct))
            .Need(P.ContentManage);
        api.MapPost("/banners/relink", (BannerRelinkInput input, ContentService s, CancellationToken ct) => s.RelinkBannersAsync(input, ct))
            .Need(P.ContentManage);
        api.MapDelete("/banners/{id}", async (string id, long? version, ContentService s, CancellationToken ct) =>
        {
            await s.DeleteBannerAsync(id, version, ct);
            return TypedResults.NoContent();
        }).Need(P.ContentManage);
    }

    private static void MapEmployees(RouteGroupBuilder api)
    {
        api.MapGet("/employees", (EmployeesService s, CancellationToken ct) => s.ListAsync(ct)).Need(P.EmployeesManage);
        api.MapPost("/employees", async (EmployeeInput input, EmployeesService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.SaveAsync(null, input, ct))).Need(P.EmployeesManage);
        api.MapPut("/employees/{id}", (string id, EmployeeInput input, EmployeesService s, CancellationToken ct) => s.SaveAsync(id, input, ct))
            .Need(P.EmployeesManage);
        // Cuenta de acceso del empleado: crear (con contraseña temporal), activar o desactivar y restablecer la contraseña.
        api.MapPost("/employees/{id}/account", async (string id, EmployeesService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.CreateAccountAsync(id, ct))).Need(P.EmployeesManage);
        api.MapPut("/employees/{id}/account", (string id, AccountStateInput input, EmployeesService s, CancellationToken ct) =>
            s.SetAccountActiveAsync(id, input, ct)).Need(P.EmployeesManage);
        api.MapPost("/employees/{id}/account/password", (string id, EmployeesService s, CancellationToken ct) =>
            s.ResetPasswordAsync(id, ct)).Need(P.EmployeesManage);
        api.MapGet("/roles", (EmployeesService s, CancellationToken ct) => s.ListRolesAsync(ct)).Need(P.EmployeesManage);
        api.MapPost("/roles", async (RoleInput input, EmployeesService s, CancellationToken ct) =>
            TypedResults.Created((string?)null, await s.SaveRoleAsync(null, input, ct))).Need(P.EmployeesManage);
        api.MapPut("/roles/{id}", (string id, RoleInput input, EmployeesService s, CancellationToken ct) => s.SaveRoleAsync(id, input, ct))
            .Need(P.EmployeesManage);
    }
}
