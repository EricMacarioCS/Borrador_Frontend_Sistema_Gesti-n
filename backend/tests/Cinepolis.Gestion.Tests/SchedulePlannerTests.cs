using Cinepolis.Gestion.Domain.Scheduling;

namespace Cinepolis.Gestion.Tests;

/// <summary>Regla 1 del contrato: planeación del lote sin traslapes. Mismos casos que <c>src/mocks/planner.test.ts</c> del frontend.</summary>
public sealed class SchedulePlannerTests
{
    private static readonly DateOnly Today = new(2026, 12, 1);
    private static readonly DateOnly Tomorrow = Today.AddDays(1);
    private static readonly SchedulePlanner Planner = new(new FewestProjectionsFirst());

    private static readonly PlanMovie Movie = new(1, "Horizonte", 120);
    private static readonly PlanRoom Room2D = new(10, 1, 1, "traditional", ["2d"]);
    private static readonly PlanRoom Room3D = new(11, 1, 2, "traditional", ["2d", "3d"]);

    private static PlanContext Context(
        IReadOnlyList<string>? times = null, IReadOnlyList<PlanRoom>? rooms = null, IReadOnlyList<PlanScreening>? existing = null,
        IReadOnlyList<int>? roomIds = null, PlanMovie? movie = null, DateOnly? date = null, int maxBatch = 1000, TimeOnly? now = null) =>
        new(new ScheduleRequest([1], ["es"], [1], ["traditional"], ["2d"], roomIds ?? [], [date ?? Tomorrow],
                (times ?? ["18:00"]).Select(t => TimeOnly.Parse(t)).ToList()),
            [movie ?? Movie], rooms ?? [Room2D, Room3D], existing ?? [], Today, now ?? new TimeOnly(12, 0), 20, maxBatch, null,
            code => code, code => code);

    [Fact]
    public void Una_desactivada_sin_ventas_no_estorba_y_la_nueva_la_reemplaza()
    {
        var inactive = new PlanTakenStart(99, Room2D.Id, Tomorrow, new TimeOnly(18, 0), Replaceable: true);
        var row = Planner.Plan(Context(roomIds: [Room2D.Id]) with { TakenStarts = [inactive] }).Rows.Single();
        Assert.Null(row.Problem);
        Assert.Equal(Room2D.Id, row.Room!.Id);
        Assert.Equal(99, row.Replaces);

        // En otra sala o a otra hora no reemplaza nada.
        Assert.Null(Planner.Plan(Context(roomIds: [Room3D.Id]) with { TakenStarts = [inactive] }).Rows.Single().Replaces);
        Assert.Null(Planner.Plan(Context(times: ["18:05"], roomIds: [Room2D.Id]) with { TakenStarts = [inactive] }).Rows.Single().Replaces);
    }

    [Fact]
    public void Una_cancelada_con_boletos_no_ocupa_la_sala_pero_su_hora_de_inicio_si()
    {
        // uq_funcion_logica (sala, fecha, hora) cuenta también las inactivas, y una con ventas es historial: no se borra.
        var taken = new PlanTakenStart(99, Room2D.Id, Tomorrow, new TimeOnly(18, 0));
        var row = Planner.Plan(Context() with { TakenStarts = [taken] }).Rows.Single();
        Assert.Null(row.Problem);
        Assert.Equal(Room3D.Id, row.Room!.Id);

        var later = Planner.Plan(Context(times: ["18:05"]) with { TakenStarts = [taken] }).Rows.Single();
        Assert.Equal(Room2D.Id, later.Room!.Id);
    }

    [Fact]
    public void Elegir_a_mano_la_hora_de_una_cancelada_con_boletos_da_problema()
    {
        var taken = new PlanTakenStart(99, Room2D.Id, Tomorrow, new TimeOnly(18, 0));
        var row = Planner.Plan(Context(roomIds: [Room2D.Id]) with { TakenStarts = [taken] }).Rows.Single();
        Assert.Contains("cancelada con boletos vendidos", row.Problem);
        Assert.Contains("Libres: 2", row.Problem);
    }

    [Fact]
    public void Una_sala_sin_plano_de_asientos_no_se_asigna_sola()
    {
        var noSeats = Room2D with { HasSeats = false };
        var row = Planner.Plan(Context(rooms: [noSeats, Room3D])).Rows.Single();
        Assert.Null(row.Problem);
        Assert.Equal(Room3D.Id, row.Room!.Id);
    }

    [Fact]
    public void Elegir_a_mano_una_sala_sin_plano_da_problema()
    {
        var noSeats = Room2D with { HasSeats = false };
        var row = Planner.Plan(Context(rooms: [noSeats, Room3D], roomIds: [noSeats.Id])).Rows.Single();
        // Conserva la sala pedida para mostrarla, pero con problema: no se crea.
        Assert.Equal(noSeats.Id, row.Room!.Id);
        Assert.Contains("no tiene plano de asientos", row.Problem);
    }

    [Fact]
    public void Si_ninguna_sala_compatible_tiene_plano_lo_dice()
    {
        var row = Planner.Plan(Context(rooms: [Room2D with { HasSeats = false }])).Rows.Single();
        Assert.Contains("no tienen plano de asientos", row.Problem);
    }

    [Fact]
    public void Asigna_primero_la_sala_con_menos_proyecciones()
    {
        var row = Planner.Plan(Context()).Rows.Single();
        Assert.Null(row.Problem);
        Assert.Equal(Room2D.Id, row.Room!.Id);
    }

    [Fact]
    public void Reserva_minutos_de_limpieza_entre_funciones_de_la_misma_sala()
    {
        // 18:00 + 120 min + 20 de limpieza = 20:20. A las 20:10 la sala 2D sigue ocupada: va a la otra.
        var rows = Planner.Plan(Context(times: ["18:00", "20:10"])).Rows;
        Assert.Equal(Room2D.Id, rows[0].Room!.Id);
        Assert.Equal(Room3D.Id, rows[1].Room!.Id);
    }

    [Fact]
    public void Detecta_traslapes_que_cruzan_la_medianoche()
    {
        var lateShow = new PlanScreening(2, Room2D.Id, Today.AddDays(1), new TimeOnly(23, 30), "2d", "es", 150, "Función nocturna");
        var context = Context(times: ["01:00"], rooms: [Room2D], date: Tomorrow.AddDays(1), existing: [lateShow]);
        var row = Planner.Plan(context).Rows.Single();
        Assert.StartsWith("No quedan salas", row.Problem);
    }

    [Fact]
    public void La_hora_de_termino_puede_caer_al_dia_siguiente()
    {
        var row = Planner.Plan(Context(times: ["23:00"])).Rows.Single();
        Assert.Equal(new TimeOnly(1, 0), row.EndTime);
        Assert.True(row.EndsNextDay);
    }

    [Fact]
    public void Rechaza_horarios_que_ya_pasaron()
    {
        var row = Planner.Plan(Context(times: ["11:00"], date: Today)).Rows.Single();
        Assert.Equal("El horario ya pasó", row.Problem);
    }

    [Fact]
    public void No_duplica_una_funcion_identica()
    {
        var same = new PlanScreening(1, Room3D.Id, Tomorrow, new TimeOnly(18, 0), "2d", "es", 120, "Horizonte");
        var row = Planner.Plan(Context(existing: [same])).Rows.Single();
        Assert.Equal("Esta función ya está programada", row.Problem);
    }

    [Fact]
    public void Respeta_la_sala_elegida_a_mano_y_avisa_si_esta_ocupada()
    {
        var busy = new PlanScreening(2, Room3D.Id, Tomorrow, new TimeOnly(17, 0), "2d", "es", 120, "Otra");
        var row = Planner.Plan(Context(roomIds: [Room3D.Id], existing: [busy])).Rows.Single();
        Assert.Equal(Room3D.Id, row.Room!.Id);
        Assert.Equal("Sala 2 ocupada por Otra. Libres: 1", row.Problem);
    }

    [Fact]
    public void Avisa_cuando_el_complejo_no_tiene_salas_compatibles()
    {
        var row = Planner.Plan(Context(rooms: [Room2D with { Type = "vip" }])).Rows.Single();
        Assert.Equal("El complejo no tiene salas traditional 2d", row.Problem);
    }

    [Fact]
    public void Limita_el_tamano_del_lote()
    {
        Assert.True(Planner.Plan(Context(times: ["18:00", "18:30"], maxBatch: 1)).TooMany);
    }

    [Fact]
    public void Las_claves_excluidas_no_ocupan_sala()
    {
        var first = Planner.Plan(Context(times: ["18:00", "18:30"]));
        var excluded = new HashSet<string> { first.Rows[0].Key };
        var context = Context(times: ["18:00", "18:30"]) with { Excluded = excluded };
        var rows = Planner.Plan(context).Rows;
        Assert.Null(rows[0].Room);
        Assert.Equal(Room2D.Id, rows[1].Room!.Id);
    }
}
