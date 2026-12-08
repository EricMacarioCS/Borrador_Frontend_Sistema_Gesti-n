using Cinepolis.Gestion.Application.Complexes;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

public sealed class ComplexRepository(DbSession db) : Repository(db), IComplexRepository
{
    private sealed class RoomRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public int ComplexId { get; set; }
        public int Number { get; set; }
        public string Name { get; set; } = "";
        public string Type { get; set; } = "";
        public int Capacity { get; set; }
        public int[] FormatIds { get; set; } = [];
        public bool HasSeatTemplate { get; set; }
    }

    private sealed class SeatRow
    {
        public string Row { get; set; } = "";
        public int Column { get; set; }
        public string Kind { get; set; } = "";
        public string? ApiId { get; set; }
        public string? AreaCategoryCode { get; set; }
    }

    private sealed class ScreeningRow
    {
        public DateOnly Date { get; set; }
        public TimeOnly StartTime { get; set; }
        public int FormatId { get; set; }
    }

    private static readonly string RoomSelect = $"""
        select s.sala_id as Id, s.{Version} as Version, s.complejo_id as ComplexId, s.numero_sala as Number, s.nombre_sala as Name,
               s.tipo_sala as Type, s.capacidad_asientos as Capacity,
               coalesce(array_agg(sf.formato_id order by sf.formato_id) filter (where sf.formato_id is not null), array[]::int[]) as FormatIds,
               exists(select 1 from asiento_plantilla ap where ap.sala_id = s.sala_id) as HasSeatTemplate
        from sala s
        left join sala_formato_sala sf on sf.sala_id = s.sala_id
        """;

    public Task<long?> LockComplexAsync(int complexId, CancellationToken ct) => LockRowAsync("complejo", "complejo_id", complexId, ct);

    public Task<bool> SlugTakenAsync(string slug, int exceptComplexId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from complejo where slug = @slug and complejo_id <> @exceptComplexId)", new { slug, exceptComplexId }, ct);

    public Task<bool> CityExistsAsync(int cityId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from ciudad where ciudad_id = @cityId)", new { cityId }, ct);

    public Task UpdateComplexAsync(int complexId, ComplexWrite v, CancellationToken ct) =>
        ExecuteAsync("""
            update complejo set nombre_comercial = @Name, slug = @Slug, tipo_complejo = @Kind, ciudad_id = @CityId, direccion = @Address,
                   codigo_postal = @PostalCode, fecha_apertura = @OpenedOn, imagen_url = @ImageUrl, vista_id = @VistaId
            where complejo_id = @complexId
            """, new { complexId, v.Name, v.Slug, v.Kind, v.CityId, v.Address, v.PostalCode, v.OpenedOn, v.ImageUrl, v.VistaId }, ct);

    public async Task<IReadOnlyList<RoomRecord>> RoomsAsync(int complexId, CancellationToken ct) =>
        (await QueryAsync<RoomRow>($"{RoomSelect} where s.complejo_id = @complexId group by s.sala_id order by s.numero_sala", new { complexId }, ct))
        .Select(ToRecord).ToList();

    public async Task<RoomRecord?> RoomAsync(int roomId, CancellationToken ct)
    {
        var row = await SingleOrDefaultAsync<RoomRow>($"{RoomSelect} where s.sala_id = @roomId group by s.sala_id", new { roomId }, ct);
        return row is null ? null : ToRecord(row);
    }

    public Task<long?> LockRoomAsync(int roomId, CancellationToken ct) => LockRowAsync("sala", "sala_id", roomId, ct);

    public async Task<IReadOnlyList<FutureScreening>> FutureScreeningsAsync(int roomId, DateOnly today, TimeOnly now, CancellationToken ct) =>
        (await QueryAsync<ScreeningRow>("""
            select fecha_funcion as Date, hora_inicio as StartTime, formato_id as FormatId
            from funcion
            where sala_id = @roomId and (fecha_funcion > @today or (fecha_funcion = @today and hora_inicio > @now))
            order by fecha_funcion, hora_inicio
            """, new { roomId, today, now }, ct))
        .Select(r => new FutureScreening(r.Date, r.StartTime, r.FormatId)).ToList();

    public async Task UpdateRoomAsync(int roomId, string name, string type, IReadOnlyList<int> formatIds, CancellationToken ct)
    {
        var ids = formatIds.ToArray();
        await ExecuteAsync("update sala set nombre_sala = @name, tipo_sala = @type where sala_id = @roomId", new { roomId, name, type }, ct);
        await ExecuteAsync("delete from sala_formato_sala where sala_id = @roomId and formato_id <> all(@ids)", new { roomId, ids }, ct);
        await ExecuteAsync("""
            insert into sala_formato_sala (sala_id, formato_id)
            select @roomId, unnest(@ids) on conflict do nothing
            """, new { roomId, ids }, ct);
    }

    public Task<bool> RoomNumberTakenAsync(int complexId, int number, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from sala where complejo_id = @complexId and numero_sala = @number)", new { complexId, number }, ct);

    public async Task<int> CreateRoomAsync(int complexId, int number, string name, string type, int capacity, IReadOnlyList<int> formatIds, CancellationToken ct)
    {
        var roomId = await ScalarAsync<int>("""
            insert into sala (numero_sala, nombre_sala, capacidad_asientos, tipo_sala, complejo_id)
            values (@number, @name, @capacity, @type, @complexId) returning sala_id
            """, new { complexId, number, name, type, capacity }, ct);
        await ExecuteAsync("insert into sala_formato_sala (sala_id, formato_id) select @roomId, unnest(@ids)", new { roomId, ids = formatIds.ToArray() }, ct);
        return roomId;
    }

    public async Task<SeatTemplateRecord> SeatTemplateAsync(int roomId, CancellationToken ct)
    {
        var version = await ScalarAsync<long>($"select {SetVersion("plantilla_id")} from asiento_plantilla where sala_id = @roomId", new { roomId }, ct);
        var seats = await QueryAsync<SeatRow>("""
            select fila as Row, columna as Column, tipo_asiento as Kind, asiento_api_id as ApiId, area_category_code as AreaCategoryCode
            from asiento_plantilla where sala_id = @roomId order by length(fila), fila, columna
            """, new { roomId }, ct);
        return new SeatTemplateRecord(version, seats.Select(s => new TemplateSeat(s.Row, s.Column, s.Kind, s.ApiId, s.AreaCategoryCode)).ToList());
    }

    public async Task ReplaceSeatTemplateAsync(int roomId, IReadOnlyList<TemplateSeat> seats, CancellationToken ct)
    {
        await ExecuteAsync("delete from asiento_plantilla where sala_id = @roomId", new { roomId }, ct);
        await ExecuteAsync("""
            insert into asiento_plantilla (sala_id, fila, columna, tipo_asiento, asiento_api_id, area_category_code)
            select @roomId, * from unnest(@rows, @columns, @kinds, @apiIds, @areas)
            """,
            new
            {
                roomId,
                rows = seats.Select(s => s.Row).ToArray(),
                columns = seats.Select(s => s.Column).ToArray(),
                kinds = seats.Select(s => s.Kind).ToArray(),
                apiIds = seats.Select(s => s.ApiId).ToArray(),
                areas = seats.Select(s => s.AreaCategoryCode).ToArray()
            }, ct);
        // La capacidad de la sala siempre coincide con su plano.
        await ExecuteAsync("update sala set capacidad_asientos = @count where sala_id = @roomId", new { roomId, count = seats.Count }, ct);
    }

    private static RoomRecord ToRecord(RoomRow r) => new(r.Id, r.Version, r.ComplexId, r.Number, r.Name, r.Type, r.Capacity, r.FormatIds, r.HasSeatTemplate);
}
