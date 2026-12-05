using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace Cinepolis.Gestion.IntegrationTests.Infrastructure;

/// <summary>Respuesta del API: estado, cuerpo JSON y encabezados.</summary>
public sealed record ApiResponse(HttpStatusCode Status, JsonElement Body, HttpResponseHeaders Headers)
{
    /// <summary><c>code</c> del Problem Details, si la respuesta es un error.</summary>
    public string? Code => Body.ValueKind == JsonValueKind.Object && Body.TryGetProperty("code", out var code) ? code.GetString() : null;

    public string Text(string property) => Body.GetProperty(property).ToString();
    public bool IsNull(string property) => Body.GetProperty(property).ValueKind == JsonValueKind.Null;
    public long Version => Body.GetProperty("version").GetInt64();
    public IReadOnlyList<JsonElement> Items => [.. Body.GetProperty("items").EnumerateArray()];

    public ApiResponse Expect(HttpStatusCode status)
    {
        Assert.True(Status == status, $"Se esperaba {(int)status} y llegó {(int)Status}: {Body}");
        return this;
    }

    public void ExpectProblem(HttpStatusCode status, string code)
    {
        Expect(status);
        Assert.Equal(code, Code);
    }
}

/// <summary>
/// Cliente del API como lo usa el frontend: cookie de sesión y token CSRF en cada escritura.
/// </summary>
public sealed class ApiClient(HttpClient http) : IDisposable
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>Token CSRF de la sesión actual. Se puede reemplazar para probar el rechazo.</summary>
    public string? CsrfToken { get; set; }

    public async Task<ApiResponse> SignInAsync(string login, string password = ApiFixture.Password, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var response = await PostAsync("session", new { login, password });
        response.Expect(expected);
        if (expected == HttpStatusCode.OK) CsrfToken = response.Text("csrfToken");
        return response;
    }

    public Task<ApiResponse> GetAsync(string path) => SendAsync(HttpMethod.Get, path);
    public Task<ApiResponse> PostAsync(string path, object body, string? idempotencyKey = null) => SendAsync(HttpMethod.Post, path, body, idempotencyKey);
    public Task<ApiResponse> PutAsync(string path, object body) => SendAsync(HttpMethod.Put, path, body);
    public Task<ApiResponse> DeleteAsync(string path) => SendAsync(HttpMethod.Delete, path);

    private async Task<ApiResponse> SendAsync(HttpMethod method, string path, object? body = null, string? idempotencyKey = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (body is not null) request.Content = JsonContent.Create(body, options: Json);
        if (CsrfToken is not null) request.Headers.Add("X-CSRF-Token", CsrfToken);
        if (idempotencyKey is not null) request.Headers.Add("Idempotency-Key", idempotencyKey);

        using var response = await http.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        var json = text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone();
        return new ApiResponse(response.StatusCode, json, response.Headers);
    }

    public void Dispose() => http.Dispose();
}
