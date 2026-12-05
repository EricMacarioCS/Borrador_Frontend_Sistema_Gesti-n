using Cinepolis.Gestion.Application.Promotions;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Tests;

public sealed class ClubLadderTests
{
    private static ClubLevelRecord Level(int id, string name, int min, int? max) => new(id, 1, name, min, max, 5m, null);

    [Fact]
    public void Acepta_una_escalera_continua()
    {
        PromotionsService.CheckLadder([Level(1, "Fan", 0, 3), Level(2, "Fanático", 4, 9), Level(3, "Súper", 10, null)]);
    }

    [Theory]
    [InlineData(0, 3, 5, 9)]   // hueco: 4 visitas sin nivel
    [InlineData(0, 3, 3, 9)]   // se enciman en 3 visitas
    public void Rechaza_huecos_y_niveles_encimados(int firstMin, int firstMax, int secondMin, int secondMax)
    {
        Assert.Throws<AppException>(() => PromotionsService.CheckLadder(
            [Level(1, "Fan", firstMin, firstMax), Level(2, "Fanático", secondMin, secondMax), Level(3, "Súper", secondMax + 1, null)]));
    }

    [Fact]
    public void Solo_el_ultimo_nivel_queda_sin_limite()
    {
        Assert.Throws<AppException>(() => PromotionsService.CheckLadder([Level(1, "Fan", 0, null), Level(2, "Súper", 10, null)]));
        Assert.Throws<AppException>(() => PromotionsService.CheckLadder([Level(1, "Fan", 0, 3), Level(2, "Súper", 4, 20)]));
    }
}
