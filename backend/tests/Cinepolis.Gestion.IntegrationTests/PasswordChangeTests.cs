using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

/// <summary>La persona cambia su propia contraseña: confirma la actual, la nueva cumple las reglas y sus otras sesiones se cierran.</summary>
[Collection(ApiCollection.Name)]
public sealed class PasswordChangeTests(ApiFixture api)
{
    private async Task<(string Email, string Temporary)> NewManagerAccountAsync()
    {
        using var admin = await api.SignedInAsync(ApiFixture.Admin);
        var email = $"{Guid.NewGuid():N}@prueba.test";
        var created = (await admin.PostAsync("employees", new
        {
            firstName = TestData.Unique("Clave"), lastName = "Prueba", email, phone = "5512345678", birthDate = "1990-05-05", hiredOn = TestData.Date(0),
            salary = TestData.Money(2_000_000), status = "active", complexId = "1", roleId = "2"
        })).Expect(HttpStatusCode.Created);
        var temporary = (await admin.PostAsync($"employees/{created.Text("id")}/account", new { })).Expect(HttpStatusCode.Created).Text("temporaryPassword");
        return (email, temporary);
    }

    [Fact]
    public async Task Cambiar_la_contrasena_cierra_las_otras_sesiones_y_la_anterior_deja_de_servir()
    {
        var (email, temporary) = await NewManagerAccountAsync();
        using var laptop = api.CreateClient();
        await laptop.SignInAsync(email, temporary);
        using var phone = api.CreateClient();
        await phone.SignInAsync(email, temporary);

        (await laptop.PutAsync("session/password", new { currentPassword = temporary, newPassword = "faro-luna-verde-27" })).Expect(HttpStatusCode.NoContent);

        Assert.False((await laptop.GetAsync("session")).IsNull("user"));
        Assert.True((await phone.GetAsync("session")).IsNull("user"));
        (await api.CreateClient().PostAsync("session", new { login = email, password = temporary })).ExpectProblem(HttpStatusCode.Unauthorized, "INVALID_CREDENTIALS");
        using var again = api.CreateClient();
        await again.SignInAsync(email, "faro-luna-verde-27");
    }

    [Fact]
    public async Task Una_contrasena_corta_obvia_o_con_la_actual_equivocada_se_rechaza_sin_cerrar_la_sesion()
    {
        var (email, temporary) = await NewManagerAccountAsync();
        using var client = api.CreateClient();
        await client.SignInAsync(email, temporary);

        (await client.PutAsync("session/password", new { currentPassword = temporary, newPassword = "corta" })).ExpectProblem((HttpStatusCode)422, "VALIDATION_FAILED");
        (await client.PutAsync("session/password", new { currentPassword = temporary, newPassword = "Cinepolis-2026!" })).ExpectProblem((HttpStatusCode)422, "VALIDATION_FAILED");
        (await client.PutAsync("session/password", new { currentPassword = "no-es-esta", newPassword = "faro-luna-verde-27" })).ExpectProblem((HttpStatusCode)422, "VALIDATION_FAILED");
        Assert.False((await client.GetAsync("session")).IsNull("user"));
    }

    [Fact]
    public async Task Las_respuestas_del_api_no_se_guardan_en_cache()
    {
        using var client = api.CreateClient();
        var response = await client.GetAsync("session");
        Assert.Contains("no-store", response.Headers.CacheControl?.ToString() ?? "");
    }
}
