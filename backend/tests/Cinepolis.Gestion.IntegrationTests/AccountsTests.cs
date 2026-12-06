using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>Cuentas de acceso: solo para puestos de mando, con contraseña temporal y sin dar más permisos de los que uno tiene.</summary>
[Collection(ApiCollection.Name)]
public sealed class AccountsTests(ApiFixture api)
{
    /// <summary>Puestos del seed: 1 administrador, 2 gerente de complejo (mando), 3 taquillero (sin cuenta).</summary>
    private static object Employee(string firstName, string email, string roleId, long? version = null, string status = "active") => new
    {
        version, firstName, lastName = "Cuenta", secondLastName = (string?)null, email, phone = "5512345678", birthDate = "1990-05-05",
        hiredOn = TestData.Date(0), salary = TestData.Money(2_000_000), status, complexId = "1", roleId
    };

    [Fact]
    public async Task El_gerente_da_cuenta_a_un_mando_y_al_darlo_de_baja_ya_no_entra()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var email = $"{Guid.NewGuid():N}@prueba.test";
        var created = (await manager.PostAsync("employees", Employee(TestData.Unique("Sub"), email, "2"))).Expect(HttpStatusCode.Created);
        Assert.True(created.IsNull("account"));

        var issued = (await manager.PostAsync($"employees/{created.Text("id")}/account", new { })).Expect(HttpStatusCode.Created);
        var temporary = issued.Text("temporaryPassword");
        Assert.Equal(17, temporary.Length);
        Assert.NotEqual(temporary, await api.ScalarAsync<string>("select password_hash from usuario_admin where correo = @email", new { email }));

        using (var newcomer = api.CreateClient()) await newcomer.SignInAsync(email, temporary);

        var employee = issued.Body.GetProperty("employee");
        var version = employee.GetProperty("version").GetInt64();
        (await manager.PutAsync($"employees/{created.Text("id")}", Employee("Sub", email, "2", version, status: "inactive"))).Expect(HttpStatusCode.OK);
        Assert.False(await api.ScalarAsync<bool>("select activo from usuario_admin where correo = @email", new { email }));
        (await api.CreateClient().PostAsync("session", new { login = email, password = temporary }))
            .ExpectProblem(HttpStatusCode.Unauthorized, "INVALID_CREDENTIALS");
    }

    [Fact]
    public async Task Un_puesto_que_no_es_de_mando_no_lleva_cuenta()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var created = (await manager.PostAsync("employees", Employee(TestData.Unique("Taq"), $"{Guid.NewGuid():N}@prueba.test", "3")))
            .Expect(HttpStatusCode.Created);

        (await manager.PostAsync($"employees/{created.Text("id")}/account", new { })).ExpectProblem((HttpStatusCode)422, "VALIDATION_FAILED");
    }

    [Fact]
    public async Task El_gerente_no_puede_dar_una_cuenta_con_mas_permisos_que_los_suyos()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var created = (await manager.PostAsync("employees", Employee(TestData.Unique("Adm"), $"{Guid.NewGuid():N}@prueba.test", "1")))
            .Expect(HttpStatusCode.Created);

        (await manager.PostAsync($"employees/{created.Text("id")}/account", new { })).ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Fact]
    public async Task Restablecer_la_contrasena_cierra_las_sesiones_abiertas()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var email = $"{Guid.NewGuid():N}@prueba.test";
        var created = (await admin.PostAsync("employees", Employee(TestData.Unique("Rst"), email, "2"))).Expect(HttpStatusCode.Created);
        var first = (await admin.PostAsync($"employees/{created.Text("id")}/account", new { })).Expect(HttpStatusCode.Created).Text("temporaryPassword");
        using var person = api.CreateClient();
        await person.SignInAsync(email, first);

        var second = (await admin.PostAsync($"employees/{created.Text("id")}/account/password", new { })).Expect(HttpStatusCode.OK).Text("temporaryPassword");

        Assert.NotEqual(first, second);
        Assert.True((await person.GetAsync("session")).IsNull("user"));
    }

    [Fact]
    public async Task Los_permisos_del_puesto_propio_no_se_pueden_quitar()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var role = (await admin.GetAsync("roles")).Expect(HttpStatusCode.OK).Items.Single(r => r.GetProperty("id").GetString() == "1");

        (await admin.PutAsync("roles/1", new
        {
            version = role.GetProperty("version").GetInt64(), name = role.GetProperty("name").GetString(), isManager = true,
            responsibilities = "", area = "", permissions = new[] { "dashboard.view" }
        })).ExpectProblem(HttpStatusCode.Forbidden, "FORBIDDEN");
    }
}
