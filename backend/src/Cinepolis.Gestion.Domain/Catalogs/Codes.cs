namespace Cinepolis.Gestion.Domain.Catalogs;

/// <summary>
/// Catálogos del sistema. Los valores de la BD salen de sus restricciones <c>CHECK</c>; los códigos son los del frontend.
/// </summary>
public static class Codes
{
    public static readonly CodeMap RoomTypes = new("Tipo de sala",
    [
        new("traditional", "Tradicional", "Tradicional"),
        new("junior", "Junior", "Junior"),
        new("macro-xe", "MACRO XE", "Macro XE"),
        new("imax", "IMAX", "IMAX"),
        new("4dx", "4DX", "4DX"),
        new("vip", "VIP", "VIP")
    ]);

    public static readonly CodeMap Languages = new("Idioma",
    [
        new("es", "Español", "Español"),
        // La base también acepta "Doblada" (funcion_idioma_check), pero el equipo solo maneja estos dos.
        new("sub", "Subtitulada", "Subtitulada")
    ]);

    public static readonly CodeMap ComplexKinds = new("Tipo de complejo",
    [
        new("traditional", "Tradicional", "Tradicional"),
        new("vip", "VIP", "VIP")
    ]);

    /// <summary>
    /// Tipos de asiento. La BD distingue el asiento preferente según la sala (VIP, MACRO XE, IMAX);
    /// el frontend los muestra todos como "premium".
    /// </summary>
    public static readonly CodeMap SeatKinds = new("Tipo de asiento",
    [
        new("standard", "Tradicional", "Estándar"),
        new("accessible", "Silla de ruedas", "Silla de ruedas"),
        new("companion", "Especial", "Acompañante"),
        new("premium", "VIP", "Preferente", "MACRO XE", "IMAX")
    ]);

    /// <summary>Asiento preferente según el tipo de sala (código del contrato).</summary>
    public static string PremiumSeatFor(string roomTypeCode) => roomTypeCode switch
    {
        "macro-xe" => "MACRO XE",
        "imax" => "IMAX",
        _ => "VIP"
    };

    public static readonly CodeMap EmployeeStatuses = new("Estado",
    [
        new("active", "activo", "Activo"),
        new("leave", "inactivo", "Con permiso"),
        new("inactive", "baja", "Baja")
    ]);

    public static readonly CodeMap ProductStructures = new("Estructura",
    [
        new("simple", "simple", "Simple"),
        new("compound", "compound", "Configurable"),
        new("combo", "combo", "Combo")
    ]);

    /// <summary>Reglas de personalización: "choice" agrupa ingredientes, palomitas y compuestos.</summary>
    public static readonly CodeMap ModifierKinds = new("Tipo de regla",
    [
        new("size", "size", "Tamaño"),
        new("flavor", "flavor", "Sabor"),
        new("extra", "extra", "Adicional"),
        new("choice", "compound", "Elección", "ingredient", "popcorn")
    ]);

    // Los tipos de promoción ya no son fijos: se leen de cat_tipo_promocion (contrato de promociones v1).

    /// <summary>A qué se aplica una promoción: <c>promocion_aplica_a_check</c>.</summary>
    public static readonly CodeMap PromotionTargets = new("A qué aplica",
    [
        new("tickets", "boletos", "Boletos"),
        new("concessions", "dulceria", "Dulcería"),
        new("both", "ambos", "Boletos y dulcería")
    ]);

    /// <summary>Cómo descuenta: <c>promocion_tipo_beneficio_check</c>. Sin beneficio, la promoción es solo informativa.</summary>
    public static readonly CodeMap PromotionBenefits = new("Beneficio",
    [
        new("2x1", "2x1", "2×1"),
        new("percent", "porcentaje", "Porcentaje de descuento"),
        new("fixed-price", "precio_fijo", "Precio fijo"),
        new("fixed-amount", "monto_fijo", "Descuento en pesos"),
        new("free-product", "producto_gratis", "Producto gratis")
    ]);

    /// <summary>Ventana del cupo por socio: <c>promocion_cupo_socio_check</c>.</summary>
    public static readonly CodeMap QuotaPeriods = new("Periodo del cupo",
    [
        new("day", "dia", "Por día"),
        new("week", "semana", "Por semana"),
        new("month", "mes", "Por mes"),
        new("semester", "semestre", "Por semestre"),
        new("validity", "vigencia", "En toda la vigencia")
    ]);

    /// <summary>Categorías de película: los mismos valores que acepta <c>pelicula_categoria_check</c>.</summary>
    public static readonly CodeMap MovieCategories = new("Categoría",
    [
        new("cartelera", "Cartelera", "Cartelera"),
        new("en-cartelera", "En Cartelera", "En cartelera"),
        new("estreno", "Estreno", "Estreno"),
        new("preventa", "Preventa", "Preventa"),
        new("garantia-cinepolis", "Garantia Cinepolis", "Garantía Cinépolis"),
        new("evento", "Evento", "Evento"),
        new("contenido-alternativo", "Contenido Alternativo", "Contenido alternativo"),
        new("festival", "Festival", "Festival")
    ]);

    public static readonly IReadOnlyList<(string Code, string Description)> Ratings =
    [
        ("AA", "Para todo público, comprensible para menores de 7 años"),
        ("A", "Para todo público"),
        ("B", "Para adolescentes de 12 años en adelante"),
        ("B15", "No recomendada para menores de 15 años"),
        ("C", "Para adultos de 18 años en adelante"),
        ("D", "Exclusivamente para adultos"),
        ("TBC", "Por clasificar"),
        ("S/C", "Sin clasificación")
    ];

    /// <summary>Código de una proyección a partir del nombre en <c>formato_sala</c>: "IMAX 3D" → "imax-3d".</summary>
    public static string ProjectionCode(string formatName) => Common.Slug.From(formatName);
}
