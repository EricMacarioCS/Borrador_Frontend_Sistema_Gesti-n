namespace Cinepolis.Gestion.Domain.Common;

/// <summary>Permisos del sistema de gestión (tabla <c>permiso</c>, columna <c>codigo</c>).</summary>
public static class Permissions
{
    public const string DashboardView = "dashboard.view";
    public const string MoviesManage = "movies.manage";
    public const string ScreeningsManage = "screenings.manage";
    public const string ProductsManage = "products.manage";
    public const string ContentManage = "content.manage";
    public const string PricesManage = "prices.manage";
    public const string PromotionsManage = "promotions.manage";
    public const string ComplexesManage = "complexes.manage";
    public const string EmployeesManage = "employees.manage";
    public const string SettingsView = "settings.view";

    /// <summary>Código, módulo y descripción para sembrar la tabla <c>permiso</c>.</summary>
    public static readonly IReadOnlyList<(string Code, string Module, string Description)> All =
    [
        (DashboardView, "Panel", "Ver el panel principal"),
        (MoviesManage, "Películas", "Administrar el catálogo de películas"),
        (ScreeningsManage, "Funciones", "Programar y modificar funciones"),
        (ProductsManage, "Dulcería", "Administrar productos y catálogos de dulcería"),
        (ContentManage, "Contenido", "Administrar el contenido del sitio y las reglas de compra"),
        (PricesManage, "Tarifas", "Administrar tipos de boleto y precios"),
        (PromotionsManage, "Promociones", "Administrar promociones y niveles del Club"),
        (ComplexesManage, "Complejos", "Administrar complejos, salas y planos"),
        (EmployeesManage, "Empleados", "Administrar empleados y puestos"),
        (SettingsView, "Configuración", "Ver la configuración del sistema")
    ];
}
