using System.Text.Json;
using Cinepolis.Gestion.Application.Movies;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

public sealed class MovieRepository(DbSession db) : Repository(db), IMovieRepository
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private sealed class Row
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string Title { get; set; } = "";
        public string Slug { get; set; } = "";
        public string Rating { get; set; } = "";
        public string Genre { get; set; } = "";
        public int DurationMinutes { get; set; }
        public string Synopsis { get; set; } = "";
        public string Category { get; set; } = "";
        public bool IsSpecialEvent { get; set; }
        public string? PosterUrl { get; set; }
        public string? BannerUrl { get; set; }
        public string? TrailerUrl { get; set; }
        public string? VistaId { get; set; }
        public string CastJson { get; set; } = "[]";
        public int UpcomingScreenings { get; set; }
        public DateOnly? LastScreening { get; set; }
        public DateOnly? AddedOn { get; set; }
    }

    public async Task<IReadOnlyList<MovieRecord>> ListAsync(DateOnly today, TimeOnly now, int? movieId, CancellationToken ct) =>
        (await QueryAsync<Row>($"""
            select p.pelicula_id as Id, p.{Version} as Version, p.titulo as Title, p.slug as Slug, p.clasificacion as Rating,
                   p.genero as Genre, p.duracion_min as DurationMinutes, p.sinopsis as Synopsis, p.categoria as Category,
                   p.es_especial as IsSpecialEvent, p.poster_url as PosterUrl, p.banner_url as BannerUrl, p.trailer_url as TrailerUrl,
                   p.vista_id as VistaId,
                   coalesce((select json_agg(json_build_object('name', pe.nombre, 'role', pp.rol) order by pp.rol desc, pe.nombre)
                             from pelicula_persona pp join persona pe on pe.persona_id = pp.persona_id
                             where pp.pelicula_id = p.pelicula_id), '[]')::text as CastJson,
                   coalesce(u.total, 0) as UpcomingScreenings,
                   l.last as LastScreening,
                   -- La fecha de alta sale de la bitácora: pelicula no guarda cuándo se registró.
                   (select max(a.fecha_evento)::date from auditoria_cambio a
                    where a.tabla_afectada = 'pelicula' and a.accion = 'INSERT' and a.registro_id = p.pelicula_id::text) as AddedOn
            from pelicula p
            left join (
                select pelicula_id, count(*)::int as total
                from funcion
                -- Solo las activas: una desactivada no se vende ni ocupa la sala.
                where activa and (fecha_funcion > @today or (fecha_funcion = @today and hora_inicio > @now))
                  and (@movieId::int is null or pelicula_id = @movieId)
                group by pelicula_id
            ) u on u.pelicula_id = p.pelicula_id
            -- Agrupado una sola vez: como subconsulta por película recorría todas las funciones por fecha (~2 s con 390 películas).
            left join (
                select pelicula_id, max(fecha_funcion) as last
                from funcion
                where activa and (@movieId::int is null or pelicula_id = @movieId)
                group by pelicula_id
            ) l on l.pelicula_id = p.pelicula_id
            where @movieId::int is null or p.pelicula_id = @movieId
            order by p.titulo
            """, new { today, now, movieId }, ct))
        .Select(r => new MovieRecord(r.Id, r.Version, r.Title, r.Slug, r.Rating, r.Genre, r.DurationMinutes, r.Synopsis, r.Category,
            r.IsSpecialEvent, r.PosterUrl, r.BannerUrl, r.TrailerUrl, r.VistaId,
            JsonSerializer.Deserialize<List<CastDto>>(r.CastJson, Json) ?? [], r.UpcomingScreenings, r.LastScreening, r.AddedOn))
        .ToList();

    public Task<long?> LockAsync(int movieId, CancellationToken ct) => LockRowAsync("pelicula", "pelicula_id", movieId, ct);

    public Task<bool> SlugTakenAsync(string slug, int? exceptMovieId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from pelicula where slug = @slug and pelicula_id is distinct from @exceptMovieId)",
            new { slug, exceptMovieId }, ct);

    public Task<int> InsertAsync(MovieWrite m, CancellationToken ct) =>
        ScalarAsync<int>("""
            insert into pelicula (titulo, slug, clasificacion, genero, duracion_min, sinopsis, categoria, es_especial,
                                  poster_url, banner_url, trailer_url, vista_id)
            values (@Title, @Slug, @Rating, @Genre, @DurationMinutes, @Synopsis, @Category, @IsSpecialEvent,
                    @PosterUrl, @BannerUrl, @TrailerUrl, @VistaId)
            returning pelicula_id
            """, m, ct);

    public Task UpdateAsync(int movieId, MovieWrite m, CancellationToken ct) =>
        ExecuteAsync("""
            update pelicula set titulo = @Title, slug = @Slug, clasificacion = @Rating, genero = @Genre, duracion_min = @DurationMinutes,
                   sinopsis = @Synopsis, categoria = @Category, es_especial = @IsSpecialEvent, poster_url = @PosterUrl,
                   banner_url = @BannerUrl, trailer_url = @TrailerUrl, vista_id = @VistaId
            where pelicula_id = @movieId
            """, new { movieId, m.Title, m.Slug, m.Rating, m.Genre, m.DurationMinutes, m.Synopsis, m.Category, m.IsSpecialEvent,
                m.PosterUrl, m.BannerUrl, m.TrailerUrl, m.VistaId }, ct);

    public async Task ReplaceCastAsync(int movieId, IReadOnlyList<CastDto> cast, CancellationToken ct)
    {
        var names = cast.Select(c => c.Name).ToArray();
        var roles = cast.Select(c => c.Role).ToArray();
        await ExecuteAsync("delete from pelicula_persona where pelicula_id = @movieId", new { movieId }, ct);
        if (names.Length == 0) return;
        await ExecuteAsync("insert into persona (nombre) select distinct unnest(@names) on conflict (nombre) do nothing", new { names }, ct);
        await ExecuteAsync("""
            insert into pelicula_persona (pelicula_id, persona_id, rol)
            select @movieId, pe.persona_id, c.rol
            from unnest(@names, @roles) as c(nombre, rol)
            join persona pe on pe.nombre = c.nombre
            on conflict do nothing
            """, new { movieId, names, roles }, ct);
    }

    public Task<IReadOnlyList<DateOnly>> UpcomingScreeningDatesAsync(int movieId, DateOnly today, TimeOnly now, CancellationToken ct) =>
        QueryAsync<DateOnly>("""
            select fecha_funcion from funcion
            where pelicula_id = @movieId and activa and (fecha_funcion > @today or (fecha_funcion = @today and hora_inicio > @now))
            """, new { movieId, today, now }, ct);

    public Task<bool> HasScreeningsAsync(int movieId, CancellationToken ct) =>
        ScalarAsync<bool>("select exists(select 1 from funcion where pelicula_id = @movieId)", new { movieId }, ct);

    public Task DeleteAsync(int movieId, CancellationToken ct) =>
        ExecuteAsync("delete from pelicula where pelicula_id = @movieId", new { movieId }, ct);
}
