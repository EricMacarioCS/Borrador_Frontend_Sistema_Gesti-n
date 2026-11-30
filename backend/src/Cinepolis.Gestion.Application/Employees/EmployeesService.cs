using System.Text.RegularExpressions;
using Cinepolis.Gestion.Application.Abstractions;
using Cinepolis.Gestion.Application.Common;
using Cinepolis.Gestion.Domain.Catalogs;
using Cinepolis.Gestion.Domain.Common;
using Cinepolis.Gestion.Domain.Errors;
using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Application.Employees;

public sealed record EmployeeDto(
    string Id, long Version, string FirstName, string LastName, string? SecondLastName, string? Email, string? Phone, DateOnly BirthDate,
    DateOnly HiredOn, MoneyDto Salary, string Status, string ComplexId, string RoleId);

public sealed record EmployeeInput(
    long? Version, string? FirstName, string? LastName, string? SecondLastName, string? Email, string? Phone, string? BirthDate,
    string? HiredOn, MoneyInput? Salary, string? Status, string? ComplexId, string? RoleId);

public sealed record RoleDto(string Id, long Version, string Name, bool IsManager, string Responsibilities, string Area);
public sealed record RoleInput(long? Version, string? Name, bool? IsManager, string? Responsibilities, string? Area);

public sealed record EmployeeRecord(
    int Id, long Version, string FirstName, string LastName, string? SecondLastName, string? Email, string? Phone, DateOnly BirthDate,
    DateOnly HiredOn, decimal Salary, string Status, int ComplexId, int RoleId);

public sealed record RoleRecord(int Id, long Version, string Name, bool IsManager, string? Responsibilities, string? Area);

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
}

/// <summary>Personal por complejo y puestos. Los empleados no se borran: se dan de baja.</summary>
public sealed partial class EmployeesService(
    IEmployeeRepository employees, ICurrentUser user, IAuditLog audit, IUnitOfWork unitOfWork)
{
    /// <summary>Política interna de ejemplo: al menos 16 años al contratarse.</summary>
    private const int MinimumAge = 16;

    public async Task<ListDto<EmployeeDto>> ListAsync(CancellationToken ct) =>
        ListDto.Of((await employees.ListAsync(user.ComplexIds, null, ct)).Select(ToDto));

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
            if (email is not null && await employees.EmailTakenAsync(email, id, token)) throw Fail.Duplicate("Otro empleado ya usa ese correo.");
            if (!await employees.ComplexExistsAsync(complexId, token)) throw Fail.Validation("El complejo no existe.", "complexId");
            if ((await employees.RolesAsync(roleId, token)).Count == 0) throw Fail.Validation("El puesto no existe.", "roleId");

            var record = new EmployeeRecord(id ?? 0, 0,
                Input.Text(input.FirstName, "el nombre", "firstName", 100), Input.Text(input.LastName, "el apellido paterno", "lastName", 100),
                Input.NullableText(input.SecondLastName, "el apellido materno", "secondLastName", 100), email, phone, birthDate, hiredOn, salary,
                Codes.EmployeeStatuses.ToDb(input.Status, "status", existing?.Status), complexId, roleId);
            var employeeId = existing?.Id ?? await employees.InsertAsync(record, token);
            if (existing is not null) await employees.UpdateAsync(record, token);
            await audit.RecordAsync("Empleados", $"{(existing is null ? "Registró" : "Actualizó")} a {record.FirstName} {record.LastName}.", "empleado",
                employeeId.ToString(), existing is null ? AuditAction.Insert : AuditAction.Update, token);
            return employeeId;
        }, ct);
        return ToDto((await employees.ListAsync(null, savedId, ct)).Single());
    }

    public async Task<ListDto<RoleDto>> ListRolesAsync(CancellationToken ct) => ListDto.Of((await employees.RolesAsync(null, ct)).Select(ToDto));

    public async Task<RoleDto> SaveRoleAsync(string? routeId, RoleInput input, CancellationToken ct)
    {
        user.RequireChain("Solo el administrador define los puestos.");
        int? id = routeId is null ? null : Input.RouteId(routeId);
        var role = new RoleRecord(id ?? 0, 0, Input.Text(input.Name, "el nombre del puesto", "name", 100), input.IsManager == true,
            Input.OptionalText(input.Responsibilities, "las responsabilidades", "responsibilities", 2000),
            Input.OptionalText(input.Area, "el área", "area", 100));

        var savedId = await unitOfWork.InTransactionAsync(async token =>
        {
            if (id is { } existingId)
            {
                var version = Input.Version(input.Version);
                var current = await employees.LockRoleAsync(existingId, token) ?? throw Fail.NotFound();
                if (current != version) throw Fail.VersionConflict(current);
            }
            if (await employees.RoleNameTakenAsync(role.Name, id, token)) throw Fail.Duplicate("Ese puesto ya existe.");
            var roleId = id ?? await employees.InsertRoleAsync(role, token);
            if (id is not null) await employees.UpdateRoleAsync(role, token);
            await audit.RecordAsync("Empleados", $"{(id is null ? "Creó" : "Actualizó")} el puesto {role.Name}.", "rol", roleId.ToString(),
                id is null ? AuditAction.Insert : AuditAction.Update, token);
            return roleId;
        }, ct);
        return ToDto((await employees.RolesAsync(savedId, ct)).Single());
    }

    private static EmployeeDto ToDto(EmployeeRecord e) => new(
        e.Id.ToString(), e.Version, e.FirstName, e.LastName, e.SecondLastName, e.Email, e.Phone, e.BirthDate, e.HiredOn,
        MoneyDto.FromPesos(e.Salary), Codes.EmployeeStatuses.ToCode(e.Status, "active"), e.ComplexId.ToString(), e.RoleId.ToString());

    private static RoleDto ToDto(RoleRecord r) => new(r.Id.ToString(), r.Version, r.Name, r.IsManager, r.Responsibilities ?? "", r.Area ?? "");

    [GeneratedRegex(@"^\d{10}$")]
    private static partial Regex PhonePattern();
}
