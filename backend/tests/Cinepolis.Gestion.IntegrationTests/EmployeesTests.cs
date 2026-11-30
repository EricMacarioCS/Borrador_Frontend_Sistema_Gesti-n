using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

[Collection(ApiCollection.Name)]
public sealed class EmployeesTests(ApiFixture api)
{
    public static object Employee(string firstName, string complexId = "1", long? version = null, string status = "active") => new
    {
        version,
        firstName,
        lastName = "Prueba",
        secondLastName = (string?)null,
        email = $"{Guid.NewGuid():N}@prueba.test",
        phone = "5512345678",
        birthDate = "1995-05-05",
        hiredOn = TestData.Date(0),
        salary = TestData.Money(1_200_000),
        status,
        complexId,
        roleId = "3"
    };

    [Fact]
    public async Task El_gerente_da_de_alta_y_de_baja_personal_de_su_complejo()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var name = TestData.Unique("Carla");

        var created = (await manager.PostAsync("employees", Employee(name))).Expect(HttpStatusCode.Created);
        Assert.Equal(12_000.00m, await api.ScalarAsync<decimal>("select salario from empleado where nombre = @name", new { name }));

        var dismissed = (await manager.PutAsync($"employees/{created.Text("id")}", Employee(name, version: created.Version, status: "inactive")))
            .Expect(HttpStatusCode.OK);

        Assert.Equal("inactive", dismissed.Text("status"));
        Assert.Equal("baja", await api.ScalarAsync<string>("select estatus from empleado where nombre = @name", new { name }));
    }

    [Fact]
    public async Task Una_persona_menor_de_edad_no_se_contrata()
    {
        using var manager = await api.SignedInAsync(ApiFixture.Manager);
        var minor = new Dictionary<string, object?>
        {
            ["firstName"] = TestData.Unique("Menor"), ["lastName"] = "Prueba", ["birthDate"] = TestData.Date(-365 * 10),
            ["hiredOn"] = TestData.Date(0), ["salary"] = TestData.Money(1_000_000), ["status"] = "active", ["complexId"] = "1", ["roleId"] = "3"
        };

        (await manager.PostAsync("employees", minor)).ExpectProblem((HttpStatusCode)422, "VALIDATION_FAILED");
    }
}
