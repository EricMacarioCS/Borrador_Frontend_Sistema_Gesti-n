using System.Text.RegularExpressions;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Employees;

/// <summary>Cuenta de acceso del empleado (<c>usuario_admin</c>). Nula: el empleado no entra al sistema.</summary>
public sealed record EmployeeAccountDto(string Username, bool Active, bool ChainWide, string? LastAccess);

public sealed record EmployeeDto(
    string Id, long Version, string FirstName, string LastName, string? SecondLastName, string? Email, string? Phone, DateOnly BirthDate,
    DateOnly HiredOn, MoneyDto Salary, string Status, string ComplexId, string RoleId, EmployeeAccountDto? Account);

/// <summary>La contraseña temporal se muestra una sola vez; en la base solo queda su huella.</summary>
public sealed record AccountIssuedDto(EmployeeDto Employee, string TemporaryPassword);
public sealed record AccountStateInput(bool? Active);

public sealed record EmployeeInput(
    long? Version, string? FirstName, string? LastName, string? SecondLastName, string? Email, string? Phone, string? BirthDate,
    string? HiredOn, MoneyInput? Salary, string? Status, string? ComplexId, string? RoleId);

public sealed record RoleDto(string Id, long Version, string Name, bool IsManager, string Responsibilities, string Area, IReadOnlyList<string> Permissions);
/// <summary><c>Permissions</c> nulo deja los permisos del puesto como están.</summary>
public sealed record RoleInput(long? Version, string? Name, bool? IsManager, string? Responsibilities, string? Area, IReadOnlyList<string>? Permissions);

public sealed record EmployeeRecord(
    int Id, long Version, string FirstName, string LastName, string? SecondLastName, string? Email, string? Phone, DateOnly BirthDate,
    DateOnly HiredOn, decimal Salary, string Status, int ComplexId, int RoleId);

public sealed record RoleRecord(int Id, long Version, string Name, bool IsManager, string? Responsibilities, string? Area, IReadOnlyList<string> Permissions);

/// <summary>Cuenta ligada a un empleado. <c>ComplexId</c> nulo: administra toda la cadena.</summary>
public sealed record AccountRecord(int Id, int EmployeeId, string Username, bool Active, int? ComplexId, DateTime? LastAccess);

public interface IEmployeeRepository
{
    Task<IReadOnlyList<EmployeeRecord>> ListAsync(IReadOnlyList<int>? complexIds, int? employeeId, CancellationToken ct);
    Task<long?> LockAsync(int employeeId, CancellationToken ct);
    Task<bool> EmailTakenAsync(string email, int? exceptEmployeeId, CancellationToken ct);
    Task<bool> ComplexExistsAsync(int complexId, CancellationToken ct);
    Task<int> InsertAsync(EmployeeRecord employee, CancellationToken ct);
    Task UpdateAsync(EmployeeRecord employee, CancellationToken ct);
    Task<IReadOnlyList<RoleRecord>> RolesAsync(int? roleId, CancellationToken ct);
    Task<long?> LockRoleAsync(int roleId, CancellationToken ct);
    Task<bool> RoleNameTakenAsync(string name, int? exceptRoleId, CancellationToken ct);
    Task<int> InsertRoleAsync(RoleRecord role, CancellationToken ct);
    Task UpdateRoleAsync(RoleRecord role, CancellationToken ct);
    Task ReplaceRolePermissionsAsync(int roleId, IReadOnlyList<string> codes, CancellationToken ct);
    Task<int> ActiveAccountsWithRoleAsync(int roleId, CancellationToken ct);

    Task<IReadOnlyList<AccountRecord>> AccountsAsync(int? employeeId, CancellationToken ct);
    /// <summary>Empleado y puesto de la cuenta que hace la petición.</summary>
    Task<(int? EmployeeId, int RoleId)> UserLinkAsync(int userId, CancellationToken ct);
    Task<bool> LoginTakenAsync(string username, string email, CancellationToken ct);
    Task InsertAccountAsync(int employeeId, string username, string email, string passwordHash, int roleId, int complexId, CancellationToken ct);
    /// <summary>La cuenta sigue al empleado: mismo puesto y, si no es de toda la cadena, mismo complejo. Con <c>deactivate</c> se desactiva.</summary>
    Task SyncAccountAsync(int employeeId, int roleId, int complexId, bool deactivate, CancellationToken ct);
    Task SetAccountActiveAsync(int employeeId, bool active, CancellationToken ct);
    Task SetAccountPasswordAsync(int employeeId, string passwordHash, CancellationToken ct);
    /// <summary>Cierra todas las sesiones abiertas de la cuenta del empleado.</summary>
    Task RevokeSessionsAsync(int employeeId, CancellationToken ct);
}

/// <summary>Personal por complejo y puestos. Los empleados no se borran: se dan de baja.</summary>
public sealed partial class EmployeesService(
    IEmployeeRepository employees, ICurrentUser user, IAuditLog audit, IUnitOfWork unitOfWork, IPasswordHasher passwords, IBusinessClock clock)
{
    private const string ChainAccount = "Esta persona administra toda la cadena: solo el administrador la modifica.";

    /// <summary>Política interna de ejemplo: al menos 16 años al contratarse.</summary>
    private const int MinimumAge = 16;

    public async Task<ListDto<EmployeeDto>> ListAsync(CancellationToken ct)
    {
        var accounts = (await employees.AccountsAsync(null, ct)).ToDictionary(a => a.EmployeeId);
        return ListDto.Of((await employees.ListAsync(user.ComplexIds, null, ct)).Select(e => ToDto(e, accounts.GetValueOrDefault(e.Id))));
    }

    private async Task<EmployeeDto> GetAsync(int employeeId, CancellationToken ct) =>
        ToDto((await employees.ListAsync(null, employeeId, ct)).Single(), (await employees.AccountsAsync(employeeId, ct)).SingleOrDefault());

    public async Task<EmployeeDto> SaveAsync(string? routeId, EmployeeInput input, CancellationToken ct)
    {
        int? id = routeId is null ? null : Input.RouteId(routeId);
        var email = Input.NullableText(input.Email, "el correo", "email", 150)?.ToLowerInvariant();
        if (email is not null && !Input.IsEmail(email)) throw Fail.Validation("Escribe un correo válido.", "email");
        var phone = Input.NullableText(input.Phone, "el teléfono", "phone", 20);
        if (phone is not null && !PhonePattern().IsMatch(phone)) throw Fail.Validation("El teléfono tiene 10 dígitos.", "phone");
        var birthDate = ClockTime.ParseDate(input.BirthDate, "birthDate", "Fecha de nacimiento");
        var hiredOn = ClockTime.ParseDate(input.HiredOn, "hiredOn", "Fecha de contratación");
        if (birthDate > hiredOn.AddYears(-MinimumAge)) throw Fail.Validation($"La persona debe tener al menos {MinimumAge} años al contratarse.", "birthDate");
        var complexId = Input.BodyId(input.ComplexId, "El complejo", "complexId");
        user.RequireScope(complexId);
        var roleId = Input.BodyId(input.RoleId, "El puesto", "roleId");
        if (!Codes.EmployeeStatuses.IsKnownCode(input.Status)) throw Fail.Validation("Estado desconocido.", "status");
        var salary = Money.ToPesos(MoneyInput.Read(input.Salary, "El salario", "salary", 1));

        var savedId = await unitOfWork.InTransactionAsync(async token =>
        {
            EmployeeRecord? existing = null;
            if (id is { } existingId)
            {
                var version = Input.Version(input.Version);
                var current = await employees.LockAsync(existingId, token) ?? throw Fail.NotFound();
                if (current != version) throw Fail.VersionConflict(current);
                existing = (await employees.ListAsync(null, existingId, token)).Single();
                user.RequireScope(existing.ComplexId);
            }
            var account = id is { } accountOf ? (await employees.AccountsAsync(accountOf, token)).SingleOrDefault() : null;
            if (account is { ComplexId: null }) user.RequireChain(ChainAccount);
            if (email is not null && await employees.EmailTakenAsync(email, id, token)) throw Fail.Duplicate("Otro empleado ya usa ese correo.");
            if (!await employees.ComplexExistsAsync(complexId, token)) throw Fail.Validation("El complejo no existe.", "complexId");
            if ((await employees.RolesAsync(roleId, token)).Count == 0) throw Fail.Validation("El puesto no existe.", "roleId");

            var record = new EmployeeRecord(id ?? 0, 0,
                Input.Text(input.FirstName, "el nombre", "firstName", 100), Input.Text(input.LastName, "el apellido paterno", "lastName", 100),
                Input.NullableText(input.SecondLastName, "el apellido materno", "secondLastName", 100), email, phone, birthDate, hiredOn, salary,
                Codes.EmployeeStatuses.ToDb(input.Status, "status", existing?.Status), complexId, roleId);
            var employeeId = existing?.Id ?? await employees.InsertAsync(record, token);
            if (existing is not null) await employees.UpdateAsync(record, token);
            if (account is not null)
            {
                var (selfEmployeeId, _) = await employees.UserLinkAsync(user.UserId, token);
                var role = (await employees.RolesAsync(roleId, token)).Single();
                var changesAccess = record.Status != existing!.Status || roleId != existing.RoleId || complexId != existing.ComplexId;
                if (changesAccess && selfEmployeeId == account.EmployeeId)
                    throw Fail.Forbidden("No puedes cambiar tu propio puesto, complejo o estado: pídeselo a otro administrador.");
                // Quien cambia el puesto no puede dar más permisos de los que tiene.
                if (roleId != existing.RoleId && account.Active) RequireGrantable(role.Permissions);
                var deactivate = Codes.EmployeeStatuses.ToCode(record.Status) != "active" || !role.IsManager;
                await employees.SyncAccountAsync(employeeId, roleId, complexId, deactivate, token);
                if (deactivate && account.Active) await employees.RevokeSessionsAsync(employeeId, token);
                if (changesAccess) await employees.RevokeSessionsAsync(employeeId, token);
            }
            await audit.RecordAsync("Empleados", $"{(existing is null ? "Registró" : "Actualizó")} a {record.FirstName} {record.LastName}.", "empleado",
                employeeId.ToString(), existing is null ? AuditAction.Insert : AuditAction.Update, token);
            return employeeId;
        }, ct);
        return await GetAsync(savedId, ct);
    }

    /* Cuenta de acceso: solo para puestos de mando (es_mando) con el empleado activo. */

    public async Task<AccountIssuedDto> CreateAccountAsync(string routeId, CancellationToken ct)
    {
        var employeeId = Input.RouteId(routeId);
        var temporary = TemporaryPassword.New();
        await unitOfWork.InTransactionAsync(async token =>
        {
            if (await employees.LockAsync(employeeId, token) is null) throw Fail.NotFound();
            var employee = (await employees.ListAsync(null, employeeId, token)).Single();
            user.RequireScope(employee.ComplexId);
            if ((await employees.AccountsAsync(employeeId, token)).Count > 0) throw Fail.Duplicate("Esta persona ya tiene cuenta.");
            if (Codes.EmployeeStatuses.ToCode(employee.Status) != "active") throw Fail.Validation("Solo el personal activo puede tener cuenta.", "status");
            var role = (await employees.RolesAsync(employee.RoleId, token)).Single();
            if (!role.IsManager) throw Fail.Validation($"El puesto {role.Name} no es de mando: no lleva cuenta de acceso.", "roleId");
            if (role.Permissions.Count == 0) throw Fail.Validation($"El puesto {role.Name} no tiene permisos: pide al administrador que se los asigne.", "roleId");
            RequireGrantable(role.Permissions);
            var email = employee.Email ?? throw Fail.Validation("Registra el correo de la persona antes de darle cuenta.", "email");

            var username = await FreeUsernameAsync(email, token);
            await employees.InsertAccountAsync(employeeId, username, email, passwords.Hash(temporary), employee.RoleId, employee.ComplexId, token);
            await audit.RecordAsync("Acceso", $"Dio cuenta de acceso a {employee.FirstName} {employee.LastName} ({username}).", "usuario_admin",
                employeeId.ToString(), AuditAction.Insert, token, details: new { empleadoId = employeeId, username, puesto = role.Name });
            return true;
        }, ct);
        return new AccountIssuedDto(await GetAsync(employeeId, ct), temporary);
    }

    public async Task<EmployeeDto> SetAccountActiveAsync(string routeId, AccountStateInput input, CancellationToken ct)
    {
        var employeeId = Input.RouteId(routeId);
        var active = input.Active ?? throw Fail.Validation("Indica si la cuenta queda activa.", "active");
        await unitOfWork.InTransactionAsync(async token =>
        {
            var (employee, account) = await LoadAccountAsync(employeeId, token);
            if (active)
            {
                if (Codes.EmployeeStatuses.ToCode(employee.Status) != "active") throw Fail.Validation("Solo el personal activo puede tener cuenta.", "status");
                var role = (await employees.RolesAsync(employee.RoleId, token)).Single();
                if (!role.IsManager) throw Fail.Validation($"El puesto {role.Name} no es de mando: no lleva cuenta de acceso.", "roleId");
                RequireGrantable(role.Permissions);
            }
            await employees.SetAccountActiveAsync(employeeId, active, token);
            if (!active) await employees.RevokeSessionsAsync(employeeId, token);
            await audit.RecordAsync("Acceso", $"{(active ? "Reactivó" : "Desactivó")} la cuenta de {employee.FirstName} {employee.LastName} ({account.Username}).",
                "usuario_admin", account.Id.ToString(), AuditAction.Update, token);
            return true;
        }, ct);
        return await GetAsync(employeeId, ct);
    }

    public async Task<AccountIssuedDto> ResetPasswordAsync(string routeId, CancellationToken ct)
    {
        var employeeId = Input.RouteId(routeId);
        var temporary = TemporaryPassword.New();
        await unitOfWork.InTransactionAsync(async token =>
        {
            var (employee, account) = await LoadAccountAsync(employeeId, token);
            if (!account.Active) throw Fail.Validation("La cuenta está desactivada: actívala primero.", "active");
            await employees.SetAccountPasswordAsync(employeeId, passwords.Hash(temporary), token);
            await employees.RevokeSessionsAsync(employeeId, token);
            await audit.RecordAsync("Acceso", $"Generó una contraseña temporal para {employee.FirstName} {employee.LastName} ({account.Username}).",
                "usuario_admin", account.Id.ToString(), AuditAction.Update, token);
            return true;
        }, ct);
        return new AccountIssuedDto(await GetAsync(employeeId, ct), temporary);
    }

    /// <summary>Carga el empleado con su cuenta y aplica las reglas comunes: alcance, cuenta de cadena y no tocar la propia.</summary>
    private async Task<(EmployeeRecord Employee, AccountRecord Account)> LoadAccountAsync(int employeeId, CancellationToken token)
    {
        if (await employees.LockAsync(employeeId, token) is null) throw Fail.NotFound();
        var employee = (await employees.ListAsync(null, employeeId, token)).Single();
        user.RequireScope(employee.ComplexId);
        var account = (await employees.AccountsAsync(employeeId, token)).SingleOrDefault() ?? throw Fail.NotFound("Esta persona no tiene cuenta.");
        if (account.ComplexId is null) user.RequireChain(ChainAccount);
        var (selfEmployeeId, _) = await employees.UserLinkAsync(user.UserId, token);
        if (selfEmployeeId == employeeId) throw Fail.Forbidden("Tu propia cuenta se administra desde «Cambiar contraseña».");
        return (employee, account);
    }

    /// <summary>Nadie puede dar acceso con permisos que él mismo no tiene.</summary>
    private void RequireGrantable(IReadOnlyList<string> permissions)
    {
        var missing = permissions.Where(p => !user.Permissions.Contains(p)).ToList();
        if (missing.Count > 0) throw Fail.Forbidden("Ese puesto tiene permisos que tú no tienes: solo el administrador puede darle cuenta.");
    }

    /// <summary>Usuario a partir del correo (antes de la @), sin acentos ni símbolos; si ya existe se le agrega un número.</summary>
    private async Task<string> FreeUsernameAsync(string email, CancellationToken token)
    {
        var local = email.Split('@')[0].ToLowerInvariant();
        var basis = new string(local.Normalize(System.Text.NormalizationForm.FormD)
            .Where(c => c is >= 'a' and <= 'z' or >= '0' and <= '9' or '.' or '_' or '-').ToArray());
        if (basis.Length < 3) basis = "usuario";
        basis = basis[..Math.Min(basis.Length, 70)];
        for (var n = 1; n < 100; n++)
        {
            var candidate = n == 1 ? basis : $"{basis}{n}";
            if (!await employees.LoginTakenAsync(candidate, email, token)) return candidate;
        }
        throw Fail.Duplicate("No se pudo generar un usuario libre: revisa el correo.");
    }

    public async Task<ListDto<RoleDto>> ListRolesAsync(CancellationToken ct) => ListDto.Of((await employees.RolesAsync(null, ct)).Select(ToDto));

    public async Task<RoleDto> SaveRoleAsync(string? routeId, RoleInput input, CancellationToken ct)
    {
        user.RequireChain("Solo el administrador define los puestos.");
        int? id = routeId is null ? null : Input.RouteId(routeId);
        var isManager = input.IsManager == true;
        var codes = input.Permissions?.Distinct().ToList();
        if (codes is not null)
        {
            var known = Permissions.All.Select(p => p.Code).ToHashSet();
            if (codes.Any(c => !known.Contains(c))) throw Fail.Validation("Hay un permiso desconocido.", "permissions");
            if (!isManager && codes.Count > 0) throw Fail.Validation("Solo los puestos de mando tienen permisos: los demás no entran al sistema.", "permissions");
        }
        var role = new RoleRecord(id ?? 0, 0, Input.Text(input.Name, "el nombre del puesto", "name", 100), isManager,
            Input.OptionalText(input.Responsibilities, "las responsabilidades", "responsibilities", 2000),
            Input.OptionalText(input.Area, "el área", "area", 100), codes ?? new List<string>());

        var savedId = await unitOfWork.InTransactionAsync(async token =>
        {
            RoleRecord? before = null;
            if (id is { } existingId)
            {
                var version = Input.Version(input.Version);
                var current = await employees.LockRoleAsync(existingId, token) ?? throw Fail.NotFound();
                if (current != version) throw Fail.VersionConflict(current);
                before = (await employees.RolesAsync(existingId, token)).Single();
                var (_, selfRoleId) = await employees.UserLinkAsync(user.UserId, token);
                var permissionsChange = codes is not null && !codes.Order().SequenceEqual(before.Permissions.Order());
                // Evita quedarse sin acceso por error: los permisos del puesto propio los cambia otro administrador.
                if (existingId == selfRoleId && (permissionsChange || !isManager))
                    throw Fail.Forbidden("No puedes cambiar los permisos de tu propio puesto.");
                if (before.IsManager && !isManager && await employees.ActiveAccountsWithRoleAsync(existingId, token) > 0)
                    throw Fail.InUse("Hay cuentas activas con este puesto: desactívalas antes de quitarle el mando.");
            }
            if (await employees.RoleNameTakenAsync(role.Name, id, token)) throw Fail.Duplicate("Ese puesto ya existe.");
            var roleId = id ?? await employees.InsertRoleAsync(role, token);
            if (id is not null) await employees.UpdateRoleAsync(role, token);
            if (codes is not null) await employees.ReplaceRolePermissionsAsync(roleId, codes, token);
            await audit.RecordAsync("Empleados", $"{(id is null ? "Creó" : "Actualizó")} el puesto {role.Name}.", "rol", roleId.ToString(),
                id is null ? AuditAction.Insert : AuditAction.Update, token,
                details: codes is null ? null : new { permisosAntes = before?.Permissions ?? Array.Empty<string>(), permisosDespues = codes });
            return roleId;
        }, ct);
        return ToDto((await employees.RolesAsync(savedId, ct)).Single());
    }

    private EmployeeDto ToDto(EmployeeRecord e, AccountRecord? a) => new(
        e.Id.ToString(), e.Version, e.FirstName, e.LastName, e.SecondLastName, e.Email, e.Phone, e.BirthDate, e.HiredOn,
        MoneyDto.FromPesos(e.Salary), Codes.EmployeeStatuses.ToCode(e.Status, "active"), e.ComplexId.ToString(), e.RoleId.ToString(),
        a is null ? null : new EmployeeAccountDto(a.Username, a.Active, a.ComplexId is null, a.LastAccess is { } at ? clock.ToInstant(at) : null));

    private static RoleDto ToDto(RoleRecord r) =>
        new(r.Id.ToString(), r.Version, r.Name, r.IsManager, r.Responsibilities ?? "", r.Area ?? "", r.Permissions);

    [GeneratedRegex(@"^\d{10}$")]
    private static partial Regex PhonePattern();
}
