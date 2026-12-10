using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Domain.Errors;
using Npgsql;

namespace Cinepolis.Gestion.Infrastructure.Database;

/// <summary>
/// Convierte las restricciones de PostgreSQL en errores del contrato. Es la última defensa:
/// los casos de uso validan antes, pero la BD garantiza la integridad aunque dos personas guarden a la vez.
/// </summary>
public sealed class PostgresExceptionTranslator : IExceptionTranslator
{
    public AppException? Translate(Exception exception)
    {
        if (exception is not PostgresException pg) return null;
        return pg.SqlState switch
        {
            PostgresErrorCodes.UniqueViolation => Fail.Duplicate(UniqueMessage(pg.ConstraintName)),
            PostgresErrorCodes.ForeignKeyViolation => Fail.InUse(ForeignKeyMessage(pg.ConstraintName)),
            // ON DELETE RESTRICT avisa con otro código, pero es el mismo caso.
            PostgresErrorCodes.RestrictViolation => Fail.InUse(ForeignKeyMessage(pg.ConstraintName)),
            PostgresErrorCodes.CheckViolation => Fail.Validation("Un valor no cumple las reglas de la base de datos: " + pg.ConstraintName),
            PostgresErrorCodes.NotNullViolation => Fail.Validation($"Falta un dato obligatorio ({pg.ColumnName})."),
            PostgresErrorCodes.StringDataRightTruncation => Fail.Validation("Un texto es demasiado largo."),
            // Los disparadores (por ejemplo, trg_check_funcion_formato_sala) avisan con RAISE EXCEPTION.
            PostgresErrorCodes.RaiseException => Fail.Validation(pg.MessageText),
            PostgresErrorCodes.LockNotAvailable => Fail.InUse("Otro usuario está modificando el mismo registro. Inténtalo de nuevo."),
            // Dos cambios simultáneos se bloquearon entre sí (por ejemplo, editar una función mientras otro programa en esa sala):
            // Postgres cancela uno y no se guardó nada de él.
            PostgresErrorCodes.DeadlockDetected or PostgresErrorCodes.SerializationFailure =>
                Fail.InUse("Otro usuario estaba guardando cambios en lo mismo al mismo tiempo. No se guardó nada: inténtalo de nuevo."),
            _ => null
        };
    }

    private static string UniqueMessage(string? constraint) => constraint switch
    {
        "uq_funcion_logica" => "Ya hay una función en esa sala, fecha y hora.",
        "complejo_slug_key" => "Otro complejo ya usa esa URL amigable.",
        "pelicula_slug_key" => "Ya existe una película con esa URL amigable.",
        "uq_regla_prod_grupo_titulo_tipo_orden" => "Hay dos reglas con el mismo título y tipo.",
        "uq_opcion_regla_api" => "Hay dos opciones con el mismo ID de Vista en una regla.",
        "producto_dulceria_api_id_key" => "Otro producto ya usa ese ID de Vista.",
        "uq_tipo_boleto_nombre" => "Ya existe un tipo de boleto con ese nombre.",
        "uq_cat_nombre" => "Esa categoría ya existe.",
        "complejo_vista_id_key" => "Otro complejo ya usa ese ID de Vista.",
        _ => "Ya existe un registro con esos datos."
    };

    private static string ForeignKeyMessage(string? constraint) => constraint switch
    {
        "detalle_carrito_asiento_id_fkey" => "La función tiene asientos en un carrito de compra ya pagado. Desactívala para quitarla de la venta.",
        "detalle_venta_boleto_asiento_id_fkey" => "La función tiene boletos vendidos.",
        "detalle_personalizacion_opcion_id_fkey" or "personalizacion_venta_opcion_id_fkey" =>
            "Una opción que quitaste ya se usó en ventas o carritos: déjala y desactívala en el catálogo del complejo.",
        "detalle_venta_producto_detalle_catalogo_id_fkey" => "El producto ya tiene ventas en este complejo: márcalo como no disponible.",
        "garantia_reclamo_pelicula_id_fkey" => "La película tiene reclamaciones de garantía registradas.",
        _ => "El registro está relacionado con otros datos y no se puede cambiar así."
    };
}
