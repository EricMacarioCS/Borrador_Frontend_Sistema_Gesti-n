using Cinepolis.Gestion.Application.Screenings;
using Cinepolis.Gestion.Domain.Scheduling;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

public sealed class ScreeningRepository(DbSession db) : Repository(db), IScreeningRepository
{
    private sealed class Row
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public int MovieId { get; set; }
        public string MovieTitle { get; set; } = "";
        public int MovieDuration { get; set; }
        public int ComplexId { get; set; }
        public int RoomId { get; set; }
        public int RoomNumber { get; set; }
        public string RoomType { get; set; } = "";
        public int FormatId { get; set; }
        public string Language { get; set; } = "";
        public DateOnly Date { get; set; }
        public TimeOnly StartTime { get; set; }
        public TimeOnly EndTime { get; set; }
        public bool IsPresale { get; set; }
        public bool Active { get; set; }
        public bool HasTicketsSold { get; set; }
        public bool HasReservedSeats { get; set; }
        public bool IsCancelled { get; set; }
    }

    private sealed class RoomRow
    {
        public int Id { get; set; }
        public int ComplexId { get; set; }
        public int Number { get; set; }
        public string Type { get; set; } = "";
        public int[] FormatIds { get; set; } = [];
        public bool HasSeatTemplate { get; set; }
    }

    private sealed class TakenStartRow
    {
        public int Id { get; set; }
        public int RoomId { get; set; }
        public DateOnly Date { get; set; }
        public TimeOnly StartTime { get; set; }
        public bool Replaceable { get; set; }
    }

    private sealed class BookedRow
    {
        public int Id { get; set; }
        public int MovieId { get; set; }
        public string Title { get; set; } = "";
        public int RoomId { get; set; }
        public DateOnly Date { get; set; }
        public TimeOnly StartTime { get; set; }
        public TimeOnly EndTime { get; set; }
        public int FormatId { get; set; }
        public string Language { get; set; } = "";
    }

    private sealed class MovieRow
    {
        public int Id { get; set; }
        public string Title { get; set; } = "";
        public int DurationMinutes { get; set; }
    }

    /// <summary>
    /// Término de la función: inicio + duración de la película, como lo muestra la página web. No se usa
    /// <c>funcion.hora_termino</c> porque la carga inicial guardó casi todas a 2 horas fijas. La base no se toca.
    /// </summary>
    private const string RealEnd =
        "case when p.duracion_min > 0 then (f.hora_inicio + make_interval(mins => p.duracion_min))::time else f.hora_termino end";

    /// <summary>Solo se informa si hay boletos (sí o no): la gestión no muestra cantidades ni importes.</summary>
    private static readonly string Select = $"""
        select f.funcion_id as Id, f.{Version} as Version, f.pelicula_id as MovieId, p.titulo as MovieTitle,
               p.duracion_min as MovieDuration, s.complejo_id as ComplexId, s.sala_id as RoomId, s.numero_sala as RoomNumber,
               s.tipo_sala as RoomType, f.formato_id as FormatId, f.idioma as Language, f.fecha_funcion as Date,
               f.hora_inicio as StartTime, {RealEnd} as EndTime, f.es_preventa as IsPresale, f.activa as Active,
               (exists(select 1 from asiento a where a.funcion_id = f.funcion_id and a.estado = 'vendido')
                or exists(select 1 from detalle_venta_boleto v join asiento a on a.asiento_id = v.asiento_id where a.funcion_id = f.funcion_id)) as HasTicketsSold,
               exists(select 1 from asiento a where a.funcion_id = f.funcion_id and a.estado = 'reservado') as HasReservedSeats,
               (not f.activa and exists(select 1 from detalle_venta_boleto v join asiento a on a.asiento_id = v.asiento_id
                                        where a.funcion_id = f.funcion_id and v.estado = 'cancelado')) as IsCancelled
        from funcion f
        join sala s on s.sala_id = f.sala_id
        join pelicula p on p.pelicula_id = f.pelicula_id
        """;

    public async Task<IReadOnlyList<ScreeningRecord>> ListAsync(ScreeningQuery query, CancellationToken ct) =>
        (await QueryAsync<Row>($"""
            {Select}
            where f.fecha_funcion between @From and @To
              and (@complexIds::int[] is null or s.complejo_id = any(@complexIds))
              and (@MovieId::int is null or f.pelicula_id = @MovieId)
            order by f.fecha_funcion, f.hora_inicio, s.numero_sala
            """, new { query.From, query.To, complexIds = query.ComplexIds?.ToArray(), query.MovieId }, ct))
        .Select(ToRecord).ToList();

    public async Task<IReadOnlyList<ScreeningRecord>> GetManyAsync(IReadOnlyList<int> ids, CancellationToken ct) =>
        (await QueryAsync<Row>($"{Select} where f.funcion_id = any(@ids) order by f.fecha_funcion, f.hora_inicio, s.numero_sala",
            new { ids = ids.ToArray() }, ct)).Select(ToRecord).ToList();

    public Task<long?> LockAsync(int screeningId, CancellationToken ct) => LockRowAsync("funcion", "funcion_id", screeningId, ct);

    public async Task<IReadOnlyList<RoomForPlanning>> RoomsAsync(IReadOnlyList<int> complexIds, CancellationToken ct) =>
        (await QueryAsync<RoomRow>("""
            select s.sala_id as Id, s.complejo_id as ComplexId, s.numero_sala as Number, s.tipo_sala as Type,
                   coalesce(array_agg(sf.formato_id order by sf.formato_id) filter (where sf.formato_id is not null), '{}') as FormatIds,
                   exists(select 1 from asiento_plantilla ap where ap.sala_id = s.sala_id) as HasSeatTemplate
            from sala s
            left join sala_formato_sala sf on sf.sala_id = s.sala_id
            where s.complejo_id = any(@complexIds)
            group by s.sala_id
            order by s.complejo_id, s.numero_sala
            """, new { complexIds = complexIds.ToArray() }, ct))
        .Select(r => new RoomForPlanning(r.Id, r.ComplexId, r.Number, r.Type, r.FormatIds, r.HasSeatTemplate)).ToList();

    public Task LockRoomsAsync(IReadOnlyList<int> roomIds, CancellationToken ct) =>
        ExecuteAsync("select 1 from sala where sala_id = any(@roomIds) order by sala_id for update", new { roomIds = roomIds.ToArray() }, ct);

    public async Task<IReadOnlyList<BookedScreening>> ActiveInRoomsAsync(IReadOnlyList<int> roomIds, DateOnly from, DateOnly to, CancellationToken ct) =>
        (await QueryAsync<BookedRow>($"""
            select f.funcion_id as Id, f.pelicula_id as MovieId, p.titulo as Title, f.sala_id as RoomId, f.fecha_funcion as Date,
                   f.hora_inicio as StartTime, {RealEnd} as EndTime, f.formato_id as FormatId, f.idioma as Language
            from funcion f
            join pelicula p on p.pelicula_id = f.pelicula_id
            where f.activa and f.sala_id = any(@roomIds) and f.fecha_funcion between @from and @to
            """, new { roomIds = roomIds.ToArray(), from, to }, ct))
        .Select(r => new BookedScreening(r.Id, r.MovieId, r.Title, r.RoomId, r.Date, r.StartTime, r.EndTime, r.FormatId, r.Language)).ToList();

    public async Task<IReadOnlyList<PlanTakenStart>> InactiveStartsAsync(IReadOnlyList<int> roomIds, DateOnly from, DateOnly to, CancellationToken ct) =>
        (await QueryAsync<TakenStartRow>("""
            select f.funcion_id as Id, f.sala_id as RoomId, f.fecha_funcion as Date, f.hora_inicio as StartTime,
                   not exists (select 1 from detalle_venta_boleto d join asiento a on a.asiento_id = d.asiento_id
                               where a.funcion_id = f.funcion_id) as Replaceable
            from funcion f
            where not f.activa and f.sala_id = any(@roomIds) and f.fecha_funcion between @from and @to
            """, new { roomIds = roomIds.ToArray(), from, to }, ct))
        .Select(r => new PlanTakenStart(r.Id, r.RoomId, r.Date, r.StartTime, r.Replaceable)).ToList();

    public async Task<IReadOnlyList<MovieForPlanning>> MoviesAsync(IReadOnlyList<int> movieIds, CancellationToken ct) =>
        (await QueryAsync<MovieRow>(
            "select pelicula_id as Id, titulo as Title, duracion_min as DurationMinutes from pelicula where pelicula_id = any(@movieIds)",
            new { movieIds = movieIds.ToArray() }, ct))
        .Select(m => new MovieForPlanning(m.Id, m.Title, m.DurationMinutes)).ToList();

    /// <summary>Inserta el lote en una sola sentencia; <c>trg_generar_asientos</c> copia el plano de cada sala.</summary>
    public Task<IReadOnlyList<int>> InsertManyAsync(IReadOnlyList<NewScreening> s, CancellationToken ct) =>
        QueryAsync<int>("""
            insert into funcion (pelicula_id, sala_id, fecha_funcion, hora_inicio, hora_termino, formato_id, idioma, es_preventa, activa)
            select movie, room, day, start_time, end_time, format, language, presale, true
            from unnest(@movies, @rooms, @days, @starts, @ends, @formats, @languages, @presales)
                 as t(movie, room, day, start_time, end_time, format, language, presale)
            returning funcion_id
            """,
            new
            {
                movies = s.Select(x => x.MovieId).ToArray(),
                rooms = s.Select(x => x.RoomId).ToArray(),
                days = s.Select(x => x.Date).ToArray(),
                starts = s.Select(x => x.StartTime).ToArray(),
                ends = s.Select(x => x.EndTime).ToArray(),
                formats = s.Select(x => x.FormatId).ToArray(),
                languages = s.Select(x => x.Language).ToArray(),
                presales = s.Select(x => x.IsPresale).ToArray()
            }, ct);

    public Task UpdateAsync(int screeningId, NewScreening v, bool active, CancellationToken ct) =>
        ExecuteAsync("""
            update funcion set sala_id = @RoomId, fecha_funcion = @Date, hora_inicio = @StartTime, hora_termino = @EndTime,
                   formato_id = @FormatId, idioma = @Language, es_preventa = @IsPresale, activa = @active
            where funcion_id = @screeningId
            """, new { screeningId, v.RoomId, v.Date, v.StartTime, v.EndTime, v.FormatId, v.Language, v.IsPresale, active }, ct);

    public async Task RegenerateSeatsAsync(int screeningId, int roomId, CancellationToken ct)
    {
        await ExecuteAsync("delete from asiento where funcion_id = @screeningId", new { screeningId }, ct);
        await ExecuteAsync("""
            insert into asiento (asiento_api_id, fila, columna, tipo_asiento, area_category_code, estado, funcion_id)
            select asiento_api_id, fila, columna, tipo_asiento, coalesce(area_category_code, '0000000001'), 'disponible', @screeningId
            from asiento_plantilla where sala_id = @roomId
            """, new { screeningId, roomId }, ct);
    }

    /// <summary>Los asientos de la función se borran en cascada.</summary>
    public Task DeleteManyAsync(IReadOnlyList<int> screeningIds, CancellationToken ct) =>
        ExecuteAsync("delete from funcion where funcion_id = any(@ids)", new { ids = screeningIds.ToArray() }, ct);

    // carrito.fecha_expiracion es timestamp sin zona en hora local: se compara con la hora local del negocio.
    public Task LockManyAsync(IReadOnlyList<int> screeningIds, CancellationToken ct) =>
        ExecuteAsync("select 1 from funcion where funcion_id = any(@ids) order by funcion_id for update", new { ids = screeningIds.ToArray() }, ct);

    public Task SetActiveAsync(IReadOnlyList<int> screeningIds, bool active, CancellationToken ct) =>
        ExecuteAsync("update funcion set activa = @active where funcion_id = any(@ids)", new { ids = screeningIds.ToArray(), active }, ct);

    public Task<IReadOnlyList<int>> InLiveCartIdsAsync(IReadOnlyList<int> screeningIds, DateTime now, CancellationToken ct) =>
        QueryAsync<int>("""
            select distinct a.funcion_id from detalle_carrito d
            join asiento a on a.asiento_id = d.asiento_id
            join carrito c on c.carrito_id = d.carrito_id
            where a.funcion_id = any(@ids) and c.estado = 'activo' and c.fecha_expiracion > @now
            """, new { ids = screeningIds.ToArray(), now }, ct);

    public Task<bool> InLiveCartAsync(IReadOnlyList<int> screeningIds, DateTime now, CancellationToken ct) =>
        ScalarAsync<bool>("""
            select exists(
                select 1 from detalle_carrito d
                join asiento a on a.asiento_id = d.asiento_id
                join carrito c on c.carrito_id = d.carrito_id
                where a.funcion_id = any(@ids) and c.estado = 'activo' and c.fecha_expiracion > @now)
            """, new { ids = screeningIds.ToArray(), now }, ct);

    public async Task<int> ReleaseStaleCartsAsync(IReadOnlyList<int> screeningIds, DateTime now, CancellationToken ct)
    {
        var carts = (await QueryAsync<int>("""
            delete from detalle_carrito d
            using asiento a, carrito c
            where d.asiento_id = a.asiento_id and c.carrito_id = d.carrito_id
              and a.funcion_id = any(@ids)
              and (c.estado = 'abandonado' or (c.estado = 'activo' and c.fecha_expiracion <= @now))
            returning d.carrito_id
            """, new { ids = screeningIds.ToArray(), now }, ct)).ToList();
        if (carts.Count == 0) return 0;
        // Solo los carritos que se tocaron, y solo si quedaron vacíos.
        await ExecuteAsync("""
            delete from carrito c
            where c.carrito_id = any(@carts) and c.estado <> 'convertido'
              and not exists (select 1 from detalle_carrito d where d.carrito_id = c.carrito_id)
            """, new { carts = carts.Distinct().ToArray() }, ct);
        return carts.Count;
    }

    private static ScreeningRecord ToRecord(Row r) => new(
        r.Id, r.Version, r.MovieId, r.MovieTitle, r.MovieDuration, r.ComplexId, r.RoomId, r.RoomNumber, r.RoomType, r.FormatId,
        r.Language, r.Date, r.StartTime, r.EndTime, r.IsPresale, r.Active, r.HasTicketsSold, r.HasReservedSeats, r.IsCancelled);
}
