# Prepara el sistema de gestión en esta computadora para usar la base real (cinepolis_vision) por Tailscale.
# Nada de lo que escribes aquí se guarda en el repositorio:
#   - la cadena de conexión y la llave CSRF van a user-secrets (tu perfil de Windows, fuera del repo);
#   - .env.local del frontend no tiene secretos y Git lo ignora.
# Uso, desde la raíz de Borrador_Frontend_Sistema_Gesti-n:
#   powershell -ExecutionPolicy Bypass -File .\backend\configurar-local.ps1

$ErrorActionPreference = 'Stop'
$DbHost = '100.114.16.47'
$DbPort = 5432
$DbName = 'cinepolis_vision'
$DbUserDefault = 'app_cinepolis'

$raiz = Split-Path -Parent $PSScriptRoot
$api  = Join-Path $PSScriptRoot 'src\Cinepolis.Gestion.Api'

function Plano([Security.SecureString] $s) {
    $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }
}

Write-Host "`n1/5 Revisando .NET 10..." -ForegroundColor Cyan
$sdks = (& dotnet --list-sdks) -join "`n"
if ($sdks -notmatch '(?m)^10\.') { throw "No encontré el SDK de .NET 10. Instálalo desde https://dotnet.microsoft.com/download/dotnet/10.0 y vuelve a correr este script." }
Write-Host "   OK"

Write-Host "`n2/5 Probando el servidor $DbHost`:$DbPort por Tailscale..." -ForegroundColor Cyan
$ok = (Test-NetConnection -ComputerName $DbHost -Port $DbPort -WarningAction SilentlyContinue).TcpTestSucceeded
if (-not $ok) { throw "No hay conexión con $DbHost`:$DbPort. Abre Tailscale, inicia sesión con la cuenta del equipo y revisa que el servidor aparezca en línea." }
Write-Host "   OK"

Write-Host "`n3/5 Guardando la conexión en user-secrets..." -ForegroundColor Cyan
$DbUser = Read-Host "   Usuario de PostgreSQL (Enter = $DbUserDefault)"
if (-not $DbUser) { $DbUser = $DbUserDefault }
$pass = Plano (Read-Host "   Contraseña de PostgreSQL para $DbUser" -AsSecureString)
if (-not $pass) { throw 'La contraseña está vacía.' }
$conn = "Host=$DbHost;Port=$DbPort;Database=$DbName;Username=$DbUser;Password=`"$($pass.Replace('"', '""'))`";Timeout=15"
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$secretos = @{ 'ConnectionStrings:CinepolisDb' = $conn; 'Security:CsrfKey' = [Convert]::ToBase64String($bytes) } | ConvertTo-Json -Compress
# Se pasan por la entrada estándar para que la contraseña no quede en la línea de comandos ni en el historial.
$secretos | dotnet user-secrets set --project $api | Out-Null
$pass = $null; $conn = $null; $secretos = $null
Write-Host "   OK. Para revisar: dotnet user-secrets list --project `"$api`""

Write-Host "`n4/5 Cuenta de administrador del panel" -ForegroundColor Cyan
$crear = Read-Host "   ¿Crear o actualizar una cuenta de administrador ahora? (s/n)"
if ($crear -match '^[sS]') {
    $correo = Read-Host "   Correo de la cuenta"
    $rol = Read-Host "   Id del puesto en la tabla rol (Enter = 1, administrador)"
    if (-not $rol) { $rol = '1' }
    $env:SEED_ADMIN_PASSWORD = Plano (Read-Host "   Contraseña para entrar al panel (12 caracteres o más)" -AsSecureString)
    try {
        & dotnet run --project $api -- seed-admin --email $correo --role-id $rol
        if ($LASTEXITCODE -ne 0) { throw "seed-admin falló (revisa el mensaje de arriba)." }
    } finally { Remove-Item Env:SEED_ADMIN_PASSWORD -ErrorAction SilentlyContinue }
}

Write-Host "`n5/5 Apuntando el frontend al backend real (.env.local)..." -ForegroundColor Cyan
@"
VITE_API_MODE=http
VITE_API_BASE_URL=/api/admin/v1
VITE_PROXY_TARGET=http://localhost:5080
"@ | Set-Content -Path (Join-Path $raiz '.env.local') -Encoding ascii
Write-Host "   OK"

Write-Host "`nListo. Ahora abre dos terminales:" -ForegroundColor Green
Write-Host "   A) cd `"$api`"; dotnet run"
Write-Host "   B) cd `"$raiz`"; npm install; npm run dev"
Write-Host "   y entra a http://localhost:5174"
