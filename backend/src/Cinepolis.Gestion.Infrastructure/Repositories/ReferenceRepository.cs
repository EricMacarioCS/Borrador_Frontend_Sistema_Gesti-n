using Cinepolis.Gestion.Application.Reference;
using Cinepolis.Gestion.Infrastructure.Database;

namespace Cinepolis.Gestion.Infrastructure.Repositories;

public sealed class ReferenceRepository(DbSession db) : Repository(db), IReferenceRepository
{
    private sealed class CityRow
    {
        public int Id { get; set; }
        public string Name { get; set; } = "";
    }

    private sealed class ComplexRow
    {
        public int Id { get; set; }
        public long Version { get; set; }
        public string Name { get; set; } = "";
        public string Slug { get; set; } = "";
        public string Kind { get; set; } = "";
        public int CityId { get; set; }
        public string CityName { get; set; } = "";
        public string Address { get; set; } = "";
        public string PostalCode { get; set; } = "";
        public DateOnly OpenedOn { get; set; }
        public string? ImageUrl { get; set; }
        public string? VistaId { get; set; }
        public int RoomCount { get; set; }
        public int SeatCount { get; set; }
    }

    private sealed class FormatRow
    {
        public int FormatId { get; set; }
        public string Name { get; set; } = "";
    }

    public async Task<IReadOnlyList<CityDto>> CitiesAsync(CancellationToken ct) =>
        (await QueryAsync<CityRow>("select ciudad_id as Id, nombre_ciudad as Name from ciudad order by nombre_ciudad", null, ct))
        .Select(c => new CityDto(c.Id.ToString(), c.Name)).ToList();

    public async Task<IReadOnlyList<ComplexRecord>> ComplexesAsync(int? complexId, CancellationToken ct) =>
        (await QueryAsync<ComplexRow>($"""
            select c.complejo_id as Id, c.{Version} as Version, c.nombre_comercial as Name, c.slug as Slug, c.tipo_complejo as Kind,
                   c.ciudad_id as CityId, ci.nombre_ciudad as CityName, c.direccion as Address, c.codigo_postal as PostalCode,
                   c.fecha_apertura as OpenedOn, c.imagen_url as ImageUrl, c.vista_id as VistaId,
                   count(s.sala_id)::int as RoomCount, coalesce(sum(s.capacidad_asientos), 0)::int as SeatCount
            from complejo c
            join ciudad ci on ci.ciudad_id = c.ciudad_id
            left join sala s on s.complejo_id = c.complejo_id
            where @complexId::int is null or c.complejo_id = @complexId
            group by c.complejo_id, ci.nombre_ciudad
            order by ci.nombre_ciudad, c.nombre_comercial
            """, new { complexId }, ct))
        .Select(c => new ComplexRecord(c.Id, c.Version, c.Name, c.Slug, c.Kind, c.CityId, c.CityName, c.Address, c.PostalCode,
            c.OpenedOn, c.ImageUrl, c.VistaId, c.RoomCount, c.SeatCount)).ToList();

    public async Task<IReadOnlyList<ProjectionFormat>> ProjectionFormatsAsync(CancellationToken ct) =>
        (await QueryAsync<FormatRow>(
            "select formato_id as FormatId, nombre_formato as Name from formato_sala where es_proyeccion order by formato_id", null, ct))
        .Select(f => new ProjectionFormat(f.FormatId, f.Name)).ToList();

    /// <summary><c>pelicula.genero</c> es texto con géneros separados por comas.</summary>
    public Task<IReadOnlyList<string>> GenresAsync(CancellationToken ct) =>
        QueryAsync<string>("""
            select distinct trim(g) as genre
            from pelicula, unnest(string_to_array(genero, ',')) as g
            where trim(g) <> ''
            order by 1
            """, null, ct);
}
