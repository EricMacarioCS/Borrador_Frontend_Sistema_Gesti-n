using Cinepolis.Gestion.Application.Promotions;
using Cinepolis.Gestion.Domain.Errors;

namespace Cinepolis.Gestion.Tests;

/// <summary>Códigos de folio: legibles, únicos en la práctica y sin invadir los comprobantes WEB- de la página web.</summary>
public class FolioCodesTests
{
    [Fact]
    public void Los_codigos_generados_no_usan_caracteres_que_se_confunden()
    {
        var codes = Enumerable.Range(0, 500).Select(_ => FoliosService.NewCode("PROMO")).ToList();
        Assert.All(codes, c => Assert.Matches("^PROMO-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$", c));
        Assert.Equal(codes.Count, codes.Distinct().Count());
        Assert.Matches("^[A-Z0-9]{8}$", FoliosService.NewCode(null));
    }

    [Fact]
    public void Un_codigo_escrito_se_normaliza_y_WEB_queda_reservado()
    {
        Assert.Equal("NAVIDAD-2026", FoliosService.ReadCode("  navidad-2026 "));
        Assert.Throws<AppException>(() => FoliosService.ReadCode("WEB-1234"));
        Assert.Throws<AppException>(() => FoliosService.ReadCode("abc"));
        Assert.Throws<AppException>(() => FoliosService.ReadCode("con espacio"));
    }

    [Fact]
    public void Gestion_nunca_ofrece_el_tipo_Compra()
    {
        Assert.DoesNotContain(FoliosService.Kinds.Entries, e => e.DbValue == "Compra");
        Assert.Equal(["boletos", "alimentos", "ambos"], FoliosService.Uses.Entries.Select(e => e.DbValue));
    }
}
