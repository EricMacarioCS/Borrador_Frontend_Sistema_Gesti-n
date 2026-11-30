using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Seeding;

public sealed record SeedAdminRequest(string Email, string Password, int RoleId, int? ComplexId, string? Username);

/// <summary>
/// Prepara el acceso al sistema: registra los permisos en <c>permiso</c>, da permisos al puesto si aún no tiene
/// y crea (o actualiza) la cuenta en <c>usuario_admin</c>. Se puede correr varias veces sin duplicar nada.
/// </summary>
public sealed class AdminSeeder(DbSession session, IPasswordHasher passwords) : Repository(session)
{
    /// <summary>Permisos de un gerente de complejo: funciones y dulcería de su complejo.</summary>
    private static readonly string[] ComplexManager =
        [Permissions.DashboardView, Permissions.ScreeningsManage, Permissions.ProductsManage, Permissions.PricesManage,
         Permissions.ComplexesManage, Permissions.EmployeesManage, Permissions.SettingsView];

    public async Task<string> RunAsync(SeedAdminRequest request, CancellationToken ct)
    {
        if (request.Password.Length < 12) throw new ArgumentException("La contraseña debe tener al menos 12 caracteres.");
        var email = request.Email.Trim().ToLowerInvariant();

        return await Db.InTransactionAsync(async token =>
        {
            foreach (var (code, module, description) in Permissions.All)
            {
                await ExecuteAsync("""
                    insert into permiso (codigo, modulo, descripcion) values (@code, @module, @description)
                    on conflict (codigo) do update set modulo = excluded.modulo, descripcion = excluded.descripcion
                    """, new { code, module, description }, token);
            }

            var role = await SingleOrDefaultAsync<string>("select nombre_rol from rol where rol_id = @RoleId", request, token)
                ?? throw new ArgumentException($"No existe el puesto (rol) {request.RoleId}.");
            var granted = await ScalarAsync<int>("select count(*)::int from rol_permiso where rol_id = @RoleId", request, token);
            if (granted == 0)
            {
                var codes = request.ComplexId is null ? Permissions.All.Select(p => p.Code).ToArray() : ComplexManager;
                await ExecuteAsync("""
                    insert into rol_permiso (rol_id, permiso_id)
                    select @roleId, permiso_id from permiso where codigo = any(@codes) on conflict do nothing
                    """, new { roleId = request.RoleId, codes }, token);
            }

            await ExecuteAsync("""
                insert into usuario_admin (username, correo, password_hash, rol_id, complejo_id, activo)
                values (@username, @email, @hash, @RoleId, @ComplexId, true)
                on conflict (correo) do update
                    set password_hash = excluded.password_hash, rol_id = excluded.rol_id, complejo_id = excluded.complejo_id, activo = true
                """,
                new { username = request.Username ?? email.Split('@')[0], email, hash = passwords.Hash(request.Password), request.RoleId, request.ComplexId },
                token);

            var permissions = await QueryAsync<string>("""
                select p.codigo from rol_permiso rp join permiso p on p.permiso_id = rp.permiso_id where rp.rol_id = @RoleId order by 1
                """, request, token);
            return $"Cuenta {email} lista con el puesto \"{role}\" ({(request.ComplexId is null ? "toda la cadena" : $"complejo {request.ComplexId}")}). " +
                   $"Permisos del puesto: {string.Join(", ", permissions)}.";
        }, ct);
    }
}
