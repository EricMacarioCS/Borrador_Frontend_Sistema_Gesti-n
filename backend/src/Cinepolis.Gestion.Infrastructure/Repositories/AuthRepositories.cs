using System.Text.Json;
using Cinepolis.Gestion.Application.Activity;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Auth;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

internal static class AccountSql
{
    /// <summary>Cuenta con nombre (del empleado ligado o el usuario), puesto y permisos de su rol.</summary>
    public const string Select = """
        select u.usuario_admin_id as Id,
               coalesce(nullif(trim(concat_ws(' ', e.nombre, e.apellido_paterno)), ''), u.username) as Name,
               u.username as Username, u.correo as Email, u.password_hash as PasswordHash, u.activo as Active, r.nombre_rol as RoleName,
               u.complejo_id as ComplexId,
               coalesce(array_agg(p.codigo order by p.codigo) filter (where p.codigo is not null), '{}') as Permissions
        """;

    public const string From = """
        from usuario_admin u
        join rol r on r.rol_id = u.rol_id
        left join empleado e on e.empleado_id = u.empleado_id
        left join rol_permiso rp on rp.rol_id = u.rol_id
        left join permiso p on p.permiso_id = rp.permiso_id
        """;

    public const string GroupBy = "group by u.usuario_admin_id, e.nombre, e.apellido_paterno, r.nombre_rol";

    public sealed class Row
    {
        public int Id { get; set; }
        public string Name { get; set; } = "";
        public string Username { get; set; } = "";
        public string Email { get; set; } = "";
        public string PasswordHash { get; set; } = "";
        public bool Active { get; set; }
        public string RoleName { get; set; } = "";
        public int? ComplexId { get; set; }
        public string[] Permissions { get; set; } = [];
        public DateTime ExpiresAt { get; set; }
        public bool Revoked { get; set; }

        public AdminAccount ToAccount() => new(Id, Name, Username, Email, PasswordHash, Active, RoleName, ComplexId, Permissions);
    }
}

public sealed class AdminAccountRepository(DbSession db) : Repository(db), IAdminAccountRepository
{
    /// <summary>Si un correo coincide con el usuario de otra cuenta, gana la coincidencia por correo.</summary>
    public async Task<AdminAccount?> FindByLoginAsync(string login, CancellationToken ct) =>
        (await SingleOrDefaultAsync<AccountSql.Row>($"""
            {AccountSql.Select} {AccountSql.From}
            where lower(u.correo) = @login or lower(u.username) = @login
            {AccountSql.GroupBy}
            order by (lower(u.correo) = @login) desc
            limit 1
            """, new { login }, ct))?.ToAccount();

    public Task TouchLastAccessAsync(int userId, DateTime at, CancellationToken ct) =>
        ExecuteAsync("update usuario_admin set ultimo_acceso = @at where usuario_admin_id = @userId", new { userId, at }, ct);

    public Task SetPasswordAsync(int userId, string passwordHash, CancellationToken ct) =>
        ExecuteAsync("update usuario_admin set password_hash = @passwordHash where usuario_admin_id = @userId", new { userId, passwordHash }, ct);
}

public sealed class AdminSessionRepository(DbSession db) : Repository(db), IAdminSessionRepository
{
    public Task CreateAsync(int userId, string tokenHash, string? ip, string? userAgent, DateTime startedAt, DateTime expiresAt, CancellationToken ct) =>
        ExecuteAsync("""
            insert into sesion_admin (usuario_admin_id, token_hash, ip_origen, user_agent, fecha_inicio, fecha_expiracion)
            values (@userId, @tokenHash, @ip::inet, @userAgent, @startedAt, @expiresAt)
            """, new { userId, tokenHash, ip, userAgent = userAgent?[..Math.Min(userAgent.Length, 500)], startedAt, expiresAt }, ct);

    public async Task<AdminSessionRecord?> FindAsync(string tokenHash, CancellationToken ct)
    {
        var row = await SingleOrDefaultAsync<AccountSql.Row>($"""
            {AccountSql.Select}, s.fecha_expiracion as ExpiresAt, s.revocada as Revoked
            {AccountSql.From}
            join sesion_admin s on s.usuario_admin_id = u.usuario_admin_id
            where s.token_hash = @tokenHash
            {AccountSql.GroupBy}, s.sesion_admin_id
            """, new { tokenHash }, ct);
        return row is null ? null : new AdminSessionRecord(row.ExpiresAt, row.Revoked, row.ToAccount());
    }

    public Task RevokeAsync(string tokenHash, CancellationToken ct) =>
        ExecuteAsync("update sesion_admin set revocada = true where token_hash = @tokenHash", new { tokenHash }, ct);

    public Task RevokeOthersAsync(int userId, string keepTokenHash, CancellationToken ct) =>
        ExecuteAsync("""
            update sesion_admin set revocada = true
            where usuario_admin_id = @userId and token_hash <> @keepTokenHash and revocada = false
            """, new { userId, keepTokenHash }, ct);
}

/// <summary>Bitácora en <c>auditoria_cambio</c>: el área y el resumen van en <c>datos_nuevos</c>.</summary>
public sealed class AuditLog(DbSession db, ICurrentUser user) : Repository(db), IAuditLog
{
    public Task RecordAsync(string area, string summary, string table, string recordId, AuditAction action, CancellationToken ct,
        int? actorUserId = null, object? details = null) =>
        ExecuteAsync("""
            insert into auditoria_cambio (usuario_admin_id, tabla_afectada, registro_id, accion, datos_nuevos)
            values (@actor, @table, @recordId, @action,
                    jsonb_build_object('area', @area::text, 'resumen', @summary::text, 'origen', 'gestion') || coalesce(@details::jsonb, '{}'::jsonb))
            """,
            new
            {
                actor = actorUserId ?? (user.UserId > 0 ? user.UserId : (int?)null),
                table,
                recordId = recordId.Length > 100 ? recordId[..100] : recordId,
                action = action.ToString().ToUpperInvariant(),
                area,
                summary,
                details = details is null ? null : JsonSerializer.Serialize(details, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            }, ct);
}

public sealed class ActivityRepository(DbSession db) : Repository(db), IActivityRepository
{
    private sealed class Row
    {
        public long Id { get; set; }
        public DateTime At { get; set; }
        public string Actor { get; set; } = "";
        public string Area { get; set; } = "";
        public string Summary { get; set; } = "";
    }

    public async Task<IReadOnlyList<ActivityRecord>> LatestAsync(int limit, IReadOnlyList<int>? complexIds, string? area, CancellationToken ct) =>
        (await QueryAsync<Row>("""
            select a.auditoria_id as Id, a.fecha_evento as At,
                   coalesce(nullif(trim(concat_ws(' ', e.nombre, e.apellido_paterno)), ''), u.username, 'Sistema') as Actor,
                   coalesce(a.datos_nuevos->>'area', a.tabla_afectada) as Area,
                   coalesce(a.datos_nuevos->>'resumen', initcap(lower(a.accion)) || ' en ' || a.tabla_afectada) as Summary
            from auditoria_cambio a
            left join usuario_admin u on u.usuario_admin_id = a.usuario_admin_id
            left join empleado e on e.empleado_id = u.empleado_id
            where (@complexIds::int[] is null or u.complejo_id = any(@complexIds))
              and (@area::text is null or coalesce(a.datos_nuevos->>'area', a.tabla_afectada) = @area)
            order by a.fecha_evento desc, a.auditoria_id desc
            limit @limit
            """, new { limit, complexIds = complexIds?.ToArray(), area }, ct))
        .Select(r => new ActivityRecord(r.Id, r.At, r.Actor, r.Area, r.Summary)).ToList();
}
