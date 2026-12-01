using System.Net;
using Cinepolis.Gestion.IntegrationTests.Infrastructure;

namespace Cinepolis.Gestion.IntegrationTests;

[Collection(ApiCollection.Name)]
public sealed class SessionTests(ApiFixture api)
{
    [Fact]
    public async Task Sin_sesion_la_consulta_es_anonima_y_lo_demas_pide_sesion()
    {
        using var client = api.CreateClient();

        var session = (await client.GetAsync("session")).Expect(HttpStatusCode.OK);
        Assert.True(session.IsNull("user"));
        Assert.Empty(session.Body.GetProperty("permissions").EnumerateArray());

        (await client.GetAsync("movies")).ExpectProblem(HttpStatusCode.Unauthorized, "SESSION_REQUIRED");
    }

    [Fact]
    public async Task El_administrador_entra_con_su_correo_y_administra_toda_la_cadena()
    {
        using var client = api.CreateClient();

        var session = await client.SignInAsync(ApiFixture.Admin);

        var user = session.Body.GetProperty("user");
        Assert.Equal("admin", user.GetProperty("username").GetString());
        Assert.Equal(ApiFixture.Admin, user.GetProperty("email").GetString());
        Assert.Equal("Administrador del sistema", user.GetProperty("roleName").GetString());
        Assert.True(session.IsNull("complexId"));
        Assert.Equal(10, session.Body.GetProperty("permissions").GetArrayLength());
        Assert.False(string.IsNullOrEmpty(client.CsrfToken));
    }

    [Fact]
    public async Task El_gerente_entra_con_su_usuario_sin_importar_mayusculas_y_queda_en_su_complejo()
    {
        using var client = api.CreateClient();

        var session = await client.SignInAsync("  GERENTE ");

        Assert.Equal("gerente", session.Body.GetProperty("user").GetProperty("username").GetString());
        Assert.Equal("1", session.Text("complexId"));
        var permissions = session.Body.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()).ToHashSet();
        Assert.Contains("screenings.manage", permissions);
        Assert.DoesNotContain("movies.manage", permissions);
    }

    [Fact]
    public async Task Acepta_el_campo_email_del_frontend_anterior()
    {
        using var client = api.CreateClient();

        var session = (await client.PostAsync("session", new { email = ApiFixture.Admin, password = ApiFixture.Password })).Expect(HttpStatusCode.OK);

        Assert.Equal("admin", session.Body.GetProperty("user").GetProperty("username").GetString());
    }

    [Fact]
    public async Task Contrasena_incorrecta_y_cuenta_inexistente_dan_el_mismo_error()
    {
        using var client = api.CreateClient();

        var wrongPassword = await client.PostAsync("session", new { login = ApiFixture.Admin, password = "otra-contrasena-mala" });
        var unknownAccount = await client.PostAsync("session", new { login = "nadie@prueba.test", password = "otra-contrasena-mala" });

        wrongPassword.ExpectProblem(HttpStatusCode.Unauthorized, "INVALID_CREDENTIALS");
        unknownAccount.ExpectProblem(HttpStatusCode.Unauthorized, "INVALID_CREDENTIALS");
        Assert.Equal(wrongPassword.Text("detail"), unknownAccount.Text("detail"));
    }

    [Fact]
    public async Task Cinco_fallos_bloquean_la_cuenta_aunque_despues_la_contrasena_sea_correcta()
    {
        using var client = api.CreateClient();

        for (var i = 0; i < 5; i++)
            (await client.PostAsync("session", new { login = ApiFixture.LockoutAccount, password = "contrasena-equivocada" }))
                .ExpectProblem(HttpStatusCode.Unauthorized, "INVALID_CREDENTIALS");

        var locked = await client.PostAsync("session", new { login = ApiFixture.LockoutAccount, password = ApiFixture.Password });

        locked.ExpectProblem((HttpStatusCode)423, "ACCOUNT_LOCKED");
        Assert.True(locked.Headers.RetryAfter?.Delta > TimeSpan.Zero, "Falta Retry-After.");
    }

    [Fact]
    public async Task Al_entrar_se_registra_el_ultimo_acceso()
    {
        await api.ExecuteAsync("update usuario_admin set ultimo_acceso = null where username = 'admin'");
        using var client = api.CreateClient();

        await client.SignInAsync(ApiFixture.Admin);

        Assert.True(await api.ScalarAsync<bool>("select ultimo_acceso is not null from usuario_admin where username = 'admin'"));
    }

    [Fact]
    public async Task Una_escritura_sin_token_CSRF_valido_se_rechaza()
    {
        using var client = await api.SignedInAsync(ApiFixture.Admin);
        client.CsrfToken = "token-falso";

        (await client.PostAsync("banners", new
        {
            title = TestData.Unique("Banner"),
            imageUrl = "https://example.test/banner.jpg",
            targetUrl = "/cartelera",
            startsOn = TestData.Date(0),
            endsOn = (string?)null,
            active = true,
            appliesToAll = true,
            complexIds = Array.Empty<string>()
        }))
            .ExpectProblem(HttpStatusCode.Forbidden, "CSRF_INVALID");
    }

    [Fact]
    public async Task Cerrar_sesion_invalida_la_cookie()
    {
        using var client = await api.SignedInAsync(ApiFixture.Admin);
        (await client.GetAsync("movies")).Expect(HttpStatusCode.OK);

        (await client.DeleteAsync("session")).Expect(HttpStatusCode.OK);

        (await client.GetAsync("movies")).ExpectProblem(HttpStatusCode.Unauthorized, "SESSION_REQUIRED");
    }

    [Fact]
    public async Task Desactivar_una_cuenta_corta_tambien_las_sesiones_que_ya_tenia_abiertas()
    {
        using var client = await api.SignedInAsync(ApiFixture.DeactivatedAccount);
        (await client.GetAsync("screenings?from=2026-01-01&to=2026-01-02")).Expect(HttpStatusCode.OK);

        await api.ExecuteAsync("update usuario_admin set activo = false where username = 'inactiva'");
        try
        {
            Assert.True((await client.GetAsync("session")).IsNull("user"));
            (await client.GetAsync("screenings?from=2026-01-01&to=2026-01-02")).Expect(HttpStatusCode.Unauthorized);
            (await api.CreateClient().PostAsync("session", new { login = ApiFixture.DeactivatedAccount, password = ApiFixture.Password }))
                .ExpectProblem(HttpStatusCode.Unauthorized, "INVALID_CREDENTIALS");
        }
        finally
        {
            await api.ExecuteAsync("update usuario_admin set activo = true where username = 'inactiva'");
        }
    }
}
