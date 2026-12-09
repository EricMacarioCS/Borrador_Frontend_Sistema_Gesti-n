using Cinepolis.Gestion.Application.Content;
using Cinepolis.Gestion.Application.Employees;
using Cinepolis.Gestion.Application.Promotions;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

public sealed class PromotionRepository(DbSession db) : Repository(db), IPromotionRepository
{
    private sealed class PromotionRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string Name { get; set; } = "";
        public string Kind { get; set; } = "";
        public string? Description { get; set; }
        public string? Restrictions { get; set; }
        public DateOnly ValidFrom { get; set; }
        public DateOnly? ValidTo { get; set; }
        public bool AppliesToAll { get; set; }
        public int? ClubLevelId { get; set; }
        public int[] ComplexIds { get; set; } = [];
        public bool Active { get; set; }
        public string AppliesTo { get; set; } = "boletos";
        public string? Benefit { get; set; }
        public decimal? Value { get; set; }
        public int? GiftProductId { get; set; }
        public short[]? Weekdays { get; set; }
        public string[]? RoomTypes { get; set; }
        public int[] FormatIds { get; set; } = [];
        public TimeOnly? StartsFrom { get; set; }
        public TimeOnly? StartsUntil { get; set; }
        public short? MinTickets { get; set; }
        public short? MaxTickets { get; set; }
        public int? QuotaPerMember { get; set; }
        public string? QuotaPeriod { get; set; }
        public bool Stackable { get; set; }
        public bool Online { get; set; }
        public bool RequiresCode { get; set; }

        public PromotionRulesRecord Rules => new(AppliesTo, Benefit, Value, GiftProductId, Weekdays, RoomTypes, FormatIds, StartsFrom, StartsUntil,
            MinTickets, MaxTickets, QuotaPerMember, QuotaPeriod, Stackable, Online, RequiresCode);
    }

    private sealed class KindRow
    {
        public string Code { get; set; } = "";
        public string Name { get; set; } = "";
        public string? Description { get; set; }
        public bool Active { get; set; }
    }

    private sealed class LevelRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string Name { get; set; } = "";
        public int MinVisits { get; set; }
        public int? MaxVisits { get; set; }
        public decimal PointsPercent { get; set; }
        public string? Benefits { get; set; }
    }

    public async Task<IReadOnlyList<PromotionRecord>> ListAsync(int? promotionId, CancellationToken ct) =>
        (await QueryAsync<PromotionRow>($"""
            select p.promocion_id as Id, p.{Version} as Version, p.nombre_promocion as Name, p.tipo_promocion as Kind,
                   p.descripcion as Description, p.restricciones as Restrictions, p.fecha_inicio_vigencia as ValidFrom,
                   p.fecha_fin_vigencia as ValidTo, p.aplica_todos as AppliesToAll, p.nivel_id as ClubLevelId, p.activo as Active,
                   p.aplica_a as AppliesTo, p.tipo_beneficio as Benefit, p.valor as Value, p.producto_regalo_id as GiftProductId,
                   p.dias_semana as Weekdays, p.tipos_sala as RoomTypes, p.hora_inicio_min as StartsFrom, p.hora_inicio_max as StartsUntil,
                   p.boletos_min as MinTickets, p.boletos_max as MaxTickets, p.cupo_por_socio as QuotaPerMember, p.periodo_cupo as QuotaPeriod,
                   p.acumulable as Stackable, p.aplica_en_linea as Online, p.requiere_folio as RequiresCode,
                   coalesce((select array_agg(pc.complejo_id order by pc.complejo_id) from promocion_complejo pc
                             where pc.promocion_id = p.promocion_id), array[]::int[]) as ComplexIds,
                   coalesce((select array_agg(pf.formato_id order by pf.formato_id) from promocion_formato pf
                             where pf.promocion_id = p.promocion_id), array[]::int[]) as FormatIds
            from promocion p
            where @promotionId::int is null or p.promocion_id = @promotionId
            order by p.fecha_inicio_vigencia desc, p.promocion_id desc
            """, new { promotionId }, ct))
        .Select(p => new PromotionRecord(p.Id, p.Version, p.Name, p.Kind, p.Description, p.Restrictions, p.ValidFrom, p.ValidTo,
            p.AppliesToAll, p.ClubLevelId, p.ComplexIds, p.Active, p.Rules)).ToList();

    public async Task<IReadOnlyList<PromotionKindRecord>> KindsAsync(CancellationToken ct) =>
        (await QueryAsync<KindRow>(
            "select codigo as Code, nombre as Name, descripcion as Description, activo as Active from cat_tipo_promocion order by nombre",
            null, ct))
        .Select(k => new PromotionKindRecord(k.Code, k.Name, k.Description, k.Active)).ToList();

    /// <summary>Parámetros de las reglas; los arreglos y horas llevan su tipo para que un nulo llegue bien a la base.</summary>
    private static object Values(PromotionWrite p, int? promotionId = null) => new
    {
        promotionId, p.Name, p.Kind, p.Description, p.Restrictions, p.ValidFrom, p.ValidTo, p.AppliesToAll, p.ClubLevelId,
        p.Rules.AppliesTo, p.Rules.Benefit, p.Rules.Value, p.Rules.GiftProductId, p.Rules.Weekdays, p.Rules.RoomTypes,
        p.Rules.StartsFrom, p.Rules.StartsUntil, p.Rules.MinTickets, p.Rules.MaxTickets, p.Rules.QuotaPerMember, p.Rules.QuotaPeriod,
        p.Rules.Stackable, p.Rules.Online, p.Rules.RequiresCode
    };

    public Task<long?> LockAsync(int promotionId, CancellationToken ct) => LockRowAsync("promocion", "promocion_id", promotionId, ct);

    public Task<int> InsertAsync(PromotionWrite p, CancellationToken ct) =>
        ScalarAsync<int>("""
            insert into promocion (nombre_promocion, tipo_promocion, descripcion, restricciones, fecha_inicio_vigencia, fecha_fin_vigencia,
                                   aplica_todos, nivel_id, aplica_a, tipo_beneficio, valor, producto_regalo_id, dias_semana, tipos_sala,
                                   hora_inicio_min, hora_inicio_max, boletos_min, boletos_max, cupo_por_socio, periodo_cupo,
                                   acumulable, aplica_en_linea, requiere_folio)
            values (@Name, @Kind, @Description, @Restrictions, @ValidFrom, @ValidTo, @AppliesToAll, @ClubLevelId, @AppliesTo, @Benefit, @Value,
                    @GiftProductId, @Weekdays::smallint[], @RoomTypes::varchar[], @StartsFrom::time, @StartsUntil::time, @MinTickets, @MaxTickets,
                    @QuotaPerMember, @QuotaPeriod, @Stackable, @Online, @RequiresCode)
            returning promocion_id
            """, Values(p), ct);

    /// <summary>No toca <c>activo</c>: pausar y reanudar van aparte.</summary>
    public Task UpdateAsync(int promotionId, PromotionWrite p, CancellationToken ct) =>
        ExecuteAsync("""
            update promocion set nombre_promocion = @Name, tipo_promocion = @Kind, descripcion = @Description, restricciones = @Restrictions,
                   fecha_inicio_vigencia = @ValidFrom, fecha_fin_vigencia = @ValidTo, aplica_todos = @AppliesToAll, nivel_id = @ClubLevelId,
                   aplica_a = @AppliesTo, tipo_beneficio = @Benefit, valor = @Value, producto_regalo_id = @GiftProductId,
                   dias_semana = @Weekdays::smallint[], tipos_sala = @RoomTypes::varchar[], hora_inicio_min = @StartsFrom::time,
                   hora_inicio_max = @StartsUntil::time, boletos_min = @MinTickets, boletos_max = @MaxTickets,
                   cupo_por_socio = @QuotaPerMember, periodo_cupo = @QuotaPeriod, acumulable = @Stackable,
                   aplica_en_linea = @Online, requiere_folio = @RequiresCode
            where promocion_id = @promotionId
            """, Values(p, promotionId), ct);

    public async Task ReplaceFormatsAsync(int promotionId, IReadOnlyList<int> formatIds, CancellationToken ct)
    {
        await ExecuteAsync("delete from promocion_formato where promocion_id = @promotionId", new { promotionId }, ct);
        if (formatIds.Count > 0)
            await ExecuteAsync("insert into promocion_formato (promocion_id, formato_id) select @promotionId, unnest(@ids)",
                new { promotionId, ids = formatIds.ToArray() }, ct);
    }

    public Task SetActiveAsync(int promotionId, bool active, CancellationToken ct) =>
        ExecuteAsync("update promocion set activo = @active where promocion_id = @promotionId", new { promotionId, active }, ct);

    public Task<bool> ProductExistsAsync(int productId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from producto_dulceria where producto_id = @productId)", new { productId }, ct);

    public Task<bool> ProductRequiresChoicesAsync(int productId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from modificador_regla where producto_id = @productId and min_items > 0)", new { productId }, ct);

    public async Task ReplaceComplexesAsync(int promotionId, IReadOnlyList<int> complexIds, CancellationToken ct)
    {
        await ExecuteAsync("delete from promocion_complejo where promocion_id = @promotionId", new { promotionId }, ct);
        await ExecuteAsync("insert into promocion_complejo (promocion_id, complejo_id) select @promotionId, unnest(@ids)",
            new { promotionId, ids = complexIds.ToArray() }, ct);
    }

    public async Task<IReadOnlyList<ClubLevelRecord>> ClubLevelsAsync(int? levelId, CancellationToken ct) =>
        (await QueryAsync<LevelRow>($"""
            select nivel_id as Id, {Version} as Version, nombre_nivel as Name, visitas_min_semestre as MinVisits,
                   visitas_max_semestre as MaxVisits, porcentaje_acumulacion_puntos as PointsPercent, descripcion_beneficios as Benefits
            from nivel_club where @levelId::int is null or nivel_id = @levelId
            order by visitas_min_semestre
            """, new { levelId }, ct))
        .Select(l => new ClubLevelRecord(l.Id, l.Version, l.Name, l.MinVisits, l.MaxVisits, l.PointsPercent, l.Benefits)).ToList();

    public Task<long?> LockClubLevelAsync(int levelId, CancellationToken ct) => LockRowAsync("nivel_club", "nivel_id", levelId, ct);

    public Task UpdateClubLevelAsync(ClubLevelRecord l, CancellationToken ct) =>
        ExecuteAsync("""
            update nivel_club set nombre_nivel = @Name, visitas_min_semestre = @MinVisits, visitas_max_semestre = @MaxVisits,
                   porcentaje_acumulacion_puntos = @PointsPercent, descripcion_beneficios = @Benefits
            where nivel_id = @Id
            """, l, ct);
}

public sealed class ContentRepository(DbSession db) : Repository(db), IContentRepository
{
    private sealed class BannerRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string Title { get; set; } = "";
        public string ImageUrl { get; set; } = "";
        public string TargetUrl { get; set; } = "";
        public DateOnly StartsOn { get; set; }
        public DateOnly? EndsOn { get; set; }
        public bool Active { get; set; }
        public bool AppliesToAll { get; set; }
        public int[] ComplexIds { get; set; } = [];
        public int? PromotionId { get; set; }
    }

    private sealed class LinkedRow
    {
        public int Id { get; set; }
        public string Name { get; set; } = "";
        public DateOnly? ValidTo { get; set; }
    }

    public async Task<IReadOnlyList<BannerRecord>> BannersAsync(int? bannerId, CancellationToken ct) =>
        (await QueryAsync<BannerRow>($"""
            select b.banner_id as Id, b.{Version} as Version, b.titulo as Title, b.imagen_url as ImageUrl, b.url_destino as TargetUrl,
                   b.fecha_inicio as StartsOn, b.fecha_fin as EndsOn, b.activo as Active, b.aplica_todos as AppliesToAll, b.promocion_id as PromotionId,
                   coalesce(array_agg(bc.complejo_id order by bc.complejo_id) filter (where bc.complejo_id is not null), array[]::int[]) as ComplexIds
            from banner_promo b
            left join banner_promo_complejo bc on bc.banner_id = b.banner_id
            where @bannerId::int is null or b.banner_id = @bannerId
            group by b.banner_id
            order by b.fecha_inicio desc, b.banner_id desc
            """, new { bannerId }, ct))
        .Select(b => new BannerRecord(b.Id, b.Version, b.Title, b.ImageUrl, b.TargetUrl, b.StartsOn, b.EndsOn, b.Active, b.AppliesToAll, b.ComplexIds, b.PromotionId))
        .ToList();

    public Task<long?> LockBannerAsync(int bannerId, CancellationToken ct) => LockRowAsync("banner_promo", "banner_id", bannerId, ct);

    public Task<int> InsertBannerAsync(BannerWrite b, CancellationToken ct) =>
        ScalarAsync<int>("""
            insert into banner_promo (titulo, imagen_url, url_destino, fecha_inicio, fecha_fin, activo, aplica_todos, promocion_id)
            values (@Title, @ImageUrl, @TargetUrl, @StartsOn, @EndsOn, @Active, @AppliesToAll, @PromotionId) returning banner_id
            """, b, ct);

    public Task UpdateBannerAsync(int bannerId, BannerWrite b, CancellationToken ct) =>
        ExecuteAsync("""
            update banner_promo set titulo = @Title, imagen_url = @ImageUrl, url_destino = @TargetUrl, fecha_inicio = @StartsOn,
                   fecha_fin = @EndsOn, activo = @Active, aplica_todos = @AppliesToAll, promocion_id = @PromotionId
            where banner_id = @bannerId
            """, new { bannerId, b.Title, b.ImageUrl, b.TargetUrl, b.StartsOn, b.EndsOn, b.Active, b.AppliesToAll, b.PromotionId }, ct);

    public async Task ReplaceBannerComplexesAsync(int bannerId, IReadOnlyList<int> complexIds, CancellationToken ct)
    {
        await ExecuteAsync("delete from banner_promo_complejo where banner_id = @bannerId", new { bannerId }, ct);
        await ExecuteAsync("insert into banner_promo_complejo (banner_id, complejo_id) select @bannerId, unnest(@ids)",
            new { bannerId, ids = complexIds.ToArray() }, ct);
    }

    public Task DeleteBannerAsync(int bannerId, CancellationToken ct) =>
        ExecuteAsync("delete from banner_promo where banner_id = @bannerId", new { bannerId }, ct);

    public async Task<LinkedPromotion?> PromotionAsync(int promotionId, CancellationToken ct)
    {
        var row = await SingleOrDefaultAsync<LinkedRow>("""
            select promocion_id as Id, nombre_promocion as Name, fecha_fin_vigencia as ValidTo from promocion where promocion_id = @promotionId
            """, new { promotionId }, ct);
        return row is null ? null : new LinkedPromotion(row.Id, row.Name, row.ValidTo);
    }

    public async Task<IReadOnlyList<int>> RelinkBannersAsync(int fromId, int toId, string targetUrl, CancellationToken ct) =>
        await QueryAsync<int>("""
            update banner_promo set promocion_id = @toId, url_destino = @targetUrl
            where promocion_id = @fromId
            returning banner_id
            """, new { fromId, toId, targetUrl }, ct);
}

public sealed class EmployeeRepository(DbSession db) : Repository(db), IEmployeeRepository
{
    private sealed class EmployeeRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string FirstName { get; set; } = "";
        public string LastName { get; set; } = "";
        public string? SecondLastName { get; set; }
        public string? Email { get; set; }
        public string? Phone { get; set; }
        public DateOnly BirthDate { get; set; }
        public DateOnly HiredOn { get; set; }
        public decimal Salary { get; set; }
        public string Status { get; set; } = "";
        public int ComplexId { get; set; }
        public int RoleId { get; set; }
    }

    private sealed class RoleRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string Name { get; set; } = "";
        public bool IsManager { get; set; }
        public string? Responsibilities { get; set; }
        public string? Area { get; set; }
        public string[] Permissions { get; set; } = [];
    }

    private sealed class AccountRow
    {
        public int Id { get; set; }
        public int EmployeeId { get; set; }
        public string Username { get; set; } = "";
        public bool Active { get; set; }
        public int? ComplexId { get; set; }
        public DateTime? LastAccess { get; set; }
    }

    private sealed class LinkRow
    {
        public int? EmployeeId { get; set; }
        public int RoleId { get; set; }
    }

    public async Task<IReadOnlyList<EmployeeRecord>> ListAsync(IReadOnlyList<int>? complexIds, int? employeeId, CancellationToken ct) =>
        (await QueryAsync<EmployeeRow>($"""
            select empleado_id as Id, {Version} as Version, nombre as FirstName, apellido_paterno as LastName,
                   apellido_materno as SecondLastName, correo as Email, telefono as Phone, fecha_nacimiento as BirthDate,
                   fecha_contratacion as HiredOn, salario as Salary, estatus as Status, complejo_id as ComplexId, rol_id as RoleId
            from empleado
            where (@complexIds::int[] is null or complejo_id = any(@complexIds))
              and (@employeeId::int is null or empleado_id = @employeeId)
            order by apellido_paterno, nombre, empleado_id
            """, new { complexIds = complexIds?.ToArray(), employeeId }, ct))
        .Select(e => new EmployeeRecord(e.Id, e.Version, e.FirstName, e.LastName, e.SecondLastName, e.Email, e.Phone, e.BirthDate,
            e.HiredOn, e.Salary, e.Status, e.ComplexId, e.RoleId)).ToList();

    public Task<long?> LockAsync(int employeeId, CancellationToken ct) => LockRowAsync("empleado", "empleado_id", employeeId, ct);

    public Task<bool> EmailTakenAsync(string email, int? exceptEmployeeId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from empleado where lower(correo) = @email and empleado_id is distinct from @exceptEmployeeId)",
            new { email, exceptEmployeeId }, ct);

    public Task<bool> ComplexExistsAsync(int complexId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from complejo where complejo_id = @complexId)", new { complexId }, ct);

    public Task<int> InsertAsync(EmployeeRecord e, CancellationToken ct) =>
        ScalarAsync<int>("""
            insert into empleado (nombre, apellido_paterno, apellido_materno, correo, telefono, fecha_nacimiento, fecha_contratacion,
                                  salario, estatus, complejo_id, rol_id)
            values (@FirstName, @LastName, @SecondLastName, @Email, @Phone, @BirthDate, @HiredOn, @Salary, @Status, @ComplexId, @RoleId)
            returning empleado_id
            """, e, ct);

    public Task UpdateAsync(EmployeeRecord e, CancellationToken ct) =>
        ExecuteAsync("""
            update empleado set nombre = @FirstName, apellido_paterno = @LastName, apellido_materno = @SecondLastName, correo = @Email,
                   telefono = @Phone, fecha_nacimiento = @BirthDate, fecha_contratacion = @HiredOn, salario = @Salary, estatus = @Status,
                   complejo_id = @ComplexId, rol_id = @RoleId
            where empleado_id = @Id
            """, e, ct);

    public async Task<IReadOnlyList<RoleRecord>> RolesAsync(int? roleId, CancellationToken ct) =>
        (await QueryAsync<RoleRow>($"""
            select r.rol_id as Id, r.{Version} as Version, r.nombre_rol as Name, r.es_mando as IsManager,
                   r.descripcion_responsabilidades as Responsibilities, r.area_trabajo as Area,
                   coalesce(array_agg(p.codigo::text order by p.codigo) filter (where p.codigo is not null), array[]::text[]) as Permissions
            from rol r
            left join rol_permiso rp on rp.rol_id = r.rol_id
            left join permiso p on p.permiso_id = rp.permiso_id
            where @roleId::int is null or r.rol_id = @roleId
            group by r.rol_id
            order by r.nombre_rol
            """, new { roleId }, ct))
        .Select(r => new RoleRecord(r.Id, r.Version, r.Name, r.IsManager, r.Responsibilities, r.Area, r.Permissions)).ToList();

    public Task<long?> LockRoleAsync(int roleId, CancellationToken ct) => LockRowAsync("rol", "rol_id", roleId, ct);

    public Task<bool> RoleNameTakenAsync(string name, int? exceptRoleId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from rol where lower(nombre_rol) = lower(@name) and rol_id is distinct from @exceptRoleId)",
            new { name, exceptRoleId }, ct);

    public Task<int> InsertRoleAsync(RoleRecord r, CancellationToken ct) =>
        ScalarAsync<int>("""
            insert into rol (nombre_rol, es_mando, descripcion_responsabilidades, area_trabajo)
            values (@Name, @IsManager, @Responsibilities, @Area) returning rol_id
            """, r, ct);

    public Task UpdateRoleAsync(RoleRecord r, CancellationToken ct) =>
        ExecuteAsync("""
            update rol set nombre_rol = @Name, es_mando = @IsManager, descripcion_responsabilidades = @Responsibilities, area_trabajo = @Area
            where rol_id = @Id
            """, r, ct);

    /// <summary>Reemplaza los permisos del puesto. Un código que aún no está en <c>permiso</c> se ignora (lo siembra AdminSeeder).</summary>
    public async Task ReplaceRolePermissionsAsync(int roleId, IReadOnlyList<string> codes, CancellationToken ct)
    {
        await ExecuteAsync("delete from rol_permiso where rol_id = @roleId", new { roleId }, ct);
        await ExecuteAsync("""
            insert into rol_permiso (rol_id, permiso_id)
            select @roleId, permiso_id from permiso where codigo = any(@codes) on conflict do nothing
            """, new { roleId, codes = codes.ToArray() }, ct);
    }

    public Task<int> ActiveAccountsWithRoleAsync(int roleId, CancellationToken ct) =>
        ScalarAsync<int>("select count(*)::int from usuario_admin where rol_id = @roleId and activo", new { roleId }, ct);

    public async Task<IReadOnlyList<AccountRecord>> AccountsAsync(int? employeeId, CancellationToken ct) =>
        (await QueryAsync<AccountRow>("""
            select usuario_admin_id as Id, empleado_id as EmployeeId, username as Username, activo as Active,
                   complejo_id as ComplexId, ultimo_acceso as LastAccess
            from usuario_admin
            where empleado_id is not null and (@employeeId::int is null or empleado_id = @employeeId)
            """, new { employeeId }, ct))
        .Select(a => new AccountRecord(a.Id, a.EmployeeId, a.Username, a.Active, a.ComplexId, a.LastAccess)).ToList();

    public async Task<(int? EmployeeId, int RoleId)> UserLinkAsync(int userId, CancellationToken ct)
    {
        var row = await SingleOrDefaultAsync<LinkRow>(
            "select empleado_id as EmployeeId, rol_id as RoleId from usuario_admin where usuario_admin_id = @userId", new { userId }, ct);
        return row is null ? (null, 0) : (row.EmployeeId, row.RoleId);
    }

    public Task<bool> LoginTakenAsync(string username, string email, CancellationToken ct) =>
        ScalarAsync<bool>(
            "select exists(select 1 from usuario_admin where lower(username) = lower(@username) or lower(correo) = lower(@email) or lower(username) = lower(@email))",
            new { username, email }, ct);

    public Task InsertAccountAsync(int employeeId, string username, string email, string passwordHash, int roleId, int complexId, CancellationToken ct) =>
        ExecuteAsync("""
            insert into usuario_admin (empleado_id, username, correo, password_hash, rol_id, complejo_id, activo)
            values (@employeeId, @username, @email, @passwordHash, @roleId, @complexId, true)
            """, new { employeeId, username, email, passwordHash, roleId, complexId }, ct);

    public Task SyncAccountAsync(int employeeId, int roleId, int complexId, bool deactivate, CancellationToken ct) =>
        ExecuteAsync("""
            update usuario_admin
            set rol_id = @roleId,
                complejo_id = case when complejo_id is null then null else @complexId end,
                activo = activo and not @deactivate
            where empleado_id = @employeeId
            """, new { employeeId, roleId, complexId, deactivate }, ct);

    public Task SetAccountActiveAsync(int employeeId, bool active, CancellationToken ct) =>
        ExecuteAsync("update usuario_admin set activo = @active where empleado_id = @employeeId", new { employeeId, active }, ct);

    public Task SetAccountPasswordAsync(int employeeId, string passwordHash, CancellationToken ct) =>
        ExecuteAsync("update usuario_admin set password_hash = @passwordHash where empleado_id = @employeeId", new { employeeId, passwordHash }, ct);

    public Task RevokeSessionsAsync(int employeeId, CancellationToken ct) =>
        ExecuteAsync("""
            update sesion_admin set revocada = true
            where revocada = false and usuario_admin_id in (select usuario_admin_id from usuario_admin where empleado_id = @employeeId)
            """, new { employeeId }, ct);
}
