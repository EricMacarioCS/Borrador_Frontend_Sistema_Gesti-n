/**
 * Datos por defecto del simulador. Son ficticios y siguen la forma de la base de datos: complejos de Veracruz
 * (la versión VIP es otro complejo), salas con tipo fijo y proyecciones, precios explícitos por combinación,
 * productos de la cadena con reglas de personalización y catálogo propio por complejo.
 * Usan los mismos complejos y películas que el borrador del sitio web.
 */

import { dateInZone, DEFAULT_TIME_ZONE } from '@/shared/lib/datetime'
import type { Permission } from '@/domain/models'
import type { FolioRec } from './store'

export const TIME_ZONE = DEFAULT_TIME_ZONE
export const CLEANING_MINUTES = 20
export const MAX_BATCH = 1000
export const SERVICE_FEE_CENTS = 600
export const LOGIN_LOCK_ATTEMPTS = 5
export const LOGIN_LOCK_MINUTES = 15

export const today = () => dateInZone(new Date(), TIME_ZONE)

/* Usuarios de demostración. Solo existen en el simulador; el backend real usa su propio almacén de identidades. */

/** El administrador (cuenta sin complejo asignado) tiene todos los permisos sobre toda la cadena. */
export const ADMIN_PERMISSIONS: Permission[] = [
  'dashboard.view', 'movies.manage', 'screenings.manage', 'products.manage', 'content.manage', 'prices.manage',
  'promotions.manage', 'complexes.manage', 'employees.manage', 'settings.view'
]

/**
 * Una cuenta con complejo asignado solo modifica lo de ese complejo: funciones, catálogo de dulcería,
 * tarifas, salas y personal. Lo que es de toda la cadena (películas, contenido, promociones, productos,
 * tipos de boleto y puestos) queda para el administrador.
 */
export const COMPLEX_PERMISSIONS: Permission[] = [
  'dashboard.view', 'screenings.manage', 'products.manage', 'prices.manage', 'complexes.manage', 'employees.manage', 'settings.view'
]

/**
 * Cuentas de acceso (`usuario_admin`). `complexId` nulo: administrador.
 * La contraseña en claro solo existe en el simulador; la base de datos guarda `password_hash` (Argon2id o bcrypt).
 */
export const USER_SEEDS = [
  { id: 'u-1', employeeId: 'emp-admin', username: 'admin', email: 'admin@cinepolis.test', password: 'Demo-2026', roleId: 'rol-admin', complexId: null as string | null, active: true },
  { id: 'u-2', employeeId: 'emp-1', username: 'gerente.xalapa', email: 'gerente.xalapa@cinepolis.test', password: 'Demo-2026', roleId: 'rol-gerente', complexId: 'xal-centro' as string | null, active: true },
  // Cuenta desactivada: no puede entrar aunque la contraseña sea correcta.
  { id: 'u-3', employeeId: 'emp-14', username: 'supervisor.boulevard', email: 'supervisor.boulevard@cinepolis.test', password: 'Demo-2026', roleId: 'rol-supervisor', complexId: 'ver-boulevard' as string | null, active: false }
]

/** Empleada del corporativo ligada a la cuenta del administrador. */
export const ADMIN_EMPLOYEE = {
  id: 'emp-admin', firstName: 'Ana', lastName: 'Torres', secondLastName: 'Medina', email: 'ana.torres@cinepolis.test', phone: '2281000001',
  birthDate: '1984-03-12', hiredOn: '2015-01-05', salaryCents: 5_500_000, status: 'active', complexId: 'xal-centro', roleId: 'rol-admin'
}

/* Catálogos */

export const CITIES = [
  { id: 'city-xal', name: 'Xalapa' },
  { id: 'city-ver', name: 'Veracruz' },
  { id: 'city-boc', name: 'Boca del Río' },
  { id: 'city-coa', name: 'Coatzacoalcos' },
  { id: 'city-cor', name: 'Córdoba' }
]

export const ROOM_TYPES = [
  { code: 'traditional', name: 'Tradicional', surchargeCents: 0 },
  { code: 'junior', name: 'Junior', surchargeCents: 1000 },
  { code: 'macro-xe', name: 'Macro XE', surchargeCents: 3000 },
  { code: 'imax', name: 'IMAX', surchargeCents: 4500 },
  { code: '4dx', name: '4DX', surchargeCents: 6000 },
  { code: 'vip', name: 'VIP', surchargeCents: 7000 }
]
export const PROJECTIONS = [
  { code: '2d', name: '2D', surchargeCents: 0 },
  { code: '3d', name: '3D', surchargeCents: 2500 }
]
export const LANGUAGES = [
  { code: 'es', name: 'Español' },
  { code: 'sub', name: 'Subtitulada' }
]
/** Los mismos valores que `pelicula_categoria_check`. */
export const MOVIE_CATEGORIES = [
  { code: 'cartelera', name: 'Cartelera' },
  { code: 'en-cartelera', name: 'En cartelera' },
  { code: 'estreno', name: 'Estreno' },
  { code: 'preventa', name: 'Preventa' },
  { code: 'garantia-cinepolis', name: 'Garantía Cinépolis' },
  { code: 'evento', name: 'Evento' },
  { code: 'contenido-alternativo', name: 'Contenido alternativo' },
  { code: 'festival', name: 'Festival' }
]
/** Los mismos tipos que `cat_tipo_promocion` (contrato de promociones v1). */
export const PROMOTION_KINDS = [
  { code: '2x1', name: '2x1', description: 'Dos boletos al precio de uno en funciones elegibles', active: true },
  { code: 'beneficio_nivel', name: 'Beneficio de nivel', description: 'Beneficio exclusivo por nivel de Club Cinépolis', active: true },
  { code: 'combo', name: 'Combo promocional', description: 'Beneficio aplicable a paquetes o productos de dulcería', active: true },
  { code: 'descuento', name: 'Descuento', description: 'Reducción porcentual o de monto fijo sobre el subtotal', active: true },
  { code: 'precio_especial', name: 'Precio especial', description: 'Tarifa fija preferencial por boleto o producto', active: true }
]

/** Reglas vacías: solo informativa, en boletos, sin restricciones; no acumulable, en línea y sin folio. */
export const emptyPromotionRules = () => ({
  appliesTo: 'tickets', benefit: null as string | null, percent: null as number | null, amount: null as { amount: number; currency: 'MXN' } | null,
  giftProductId: null as string | null, weekdays: null as number[] | null, roomTypes: null as string[] | null, projections: [] as string[],
  startsFrom: null as string | null, startsUntil: null as string | null, minTickets: null as number | null, maxTickets: null as number | null,
  quotaPerMember: null as number | null, quotaPeriod: null as string | null, stackable: false, online: true, requiresCode: false
})
export const RATINGS = [
  { code: 'AA', description: 'Para todo público, comprensible para menores de 7 años' },
  { code: 'A', description: 'Para todo público' },
  { code: 'B', description: 'Para adolescentes de 12 años en adelante' },
  { code: 'B15', description: 'No recomendada para menores de 15 años' },
  { code: 'C', description: 'Para adultos de 18 años en adelante' },
  { code: 'D', description: 'Exclusivamente para adultos' }
]
export const GENRES = ['Acción', 'Animación', 'Aventura', 'Ciencia ficción', 'Comedia', 'Documental', 'Drama', 'Música', 'Ópera', 'Suspenso', 'Terror']

/* Complejos y salas */

type RoomSeed = [type: string, threeD: boolean]
interface ComplexSeed {
  id: string; name: string; cityId: string; kind: 'traditional' | 'vip'; baseCents: number; address: string; postalCode: string
  openedOn: string; rooms: RoomSeed[]
}

export const COMPLEX_SEEDS: ComplexSeed[] = [
  { id: 'xal-centro', name: 'Xalapa Centro', cityId: 'city-xal', kind: 'traditional', baseCents: 8500, address: 'Av. Lázaro Cárdenas 100', postalCode: '91000', openedOn: '2009-05-14',
    rooms: [['imax', true], ['macro-xe', true], ['4dx', true], ['traditional', true], ['traditional', false], ['traditional', false], ['junior', false]] },
  { id: 'xal-centro-vip', name: 'Xalapa Centro VIP', cityId: 'city-xal', kind: 'vip', baseCents: 9500, address: 'Av. Lázaro Cárdenas 100, nivel 2', postalCode: '91000', openedOn: '2012-11-30',
    rooms: [['vip', true], ['vip', false], ['vip', false]] },
  { id: 'xal-animas', name: 'Xalapa Ánimas', cityId: 'city-xal', kind: 'traditional', baseCents: 8200, address: 'Blvd. Culturas Veracruzanas 120', postalCode: '91190', openedOn: '2016-03-18',
    rooms: [['macro-xe', true], ['traditional', true], ['traditional', false], ['traditional', false], ['junior', false]] },
  { id: 'ver-boulevard', name: 'Veracruz Boulevard', cityId: 'city-ver', kind: 'traditional', baseCents: 9000, address: 'Blvd. Manuel Ávila Camacho 2500', postalCode: '91910', openedOn: '2005-08-26',
    rooms: [['macro-xe', true], ['traditional', true], ['traditional', false], ['traditional', false], ['traditional', true], ['junior', false]] },
  { id: 'ver-puerto', name: 'Veracruz Puerto', cityId: 'city-ver', kind: 'traditional', baseCents: 8800, address: 'Av. Independencia 1200', postalCode: '91700', openedOn: '2018-07-06',
    rooms: [['4dx', true], ['traditional', true], ['traditional', false], ['traditional', false]] },
  { id: 'boca-costa', name: 'Boca del Río Costa', cityId: 'city-boc', kind: 'traditional', baseCents: 9200, address: 'Blvd. Adolfo Ruiz Cortines 3500', postalCode: '94299', openedOn: '2011-12-15',
    rooms: [['imax', true], ['traditional', true], ['traditional', false], ['traditional', false], ['4dx', true]] },
  { id: 'coatza-malecon', name: 'Coatzacoalcos Malecón', cityId: 'city-coa', kind: 'traditional', baseCents: 7900, address: 'Av. Malecón Costero 400', postalCode: '96400', openedOn: '2008-04-11',
    rooms: [['traditional', true], ['traditional', false], ['traditional', false], ['macro-xe', false], ['traditional', false]] },
  { id: 'cordoba-parque', name: 'Córdoba Parque', cityId: 'city-cor', kind: 'traditional', baseCents: 7600, address: 'Av. 11 número 1500', postalCode: '94500', openedOn: '2014-10-03',
    rooms: [['traditional', true], ['traditional', false], ['traditional', false], ['junior', false]] }
]

/* Películas. Los desfases solo sirven para generar funciones de ejemplo; la base no guarda fechas de cartelera. */

export interface MovieSeed {
  id: string; title: string; slug: string; rating: string; genres: string[]; durationMinutes: number; synopsis: string
  category: string; isSpecialEvent: boolean; releaseOffset: number; presaleOffset: number | null; lastDayOffset: number | null
  cast: { name: string; role: string }[]
}

export const MOVIE_SEEDS: MovieSeed[] = [
  { id: 'm-101', title: 'Horizonte infinito', slug: 'horizonte-infinito', rating: 'B', genres: ['Ciencia ficción', 'Aventura'], durationMinutes: 138, category: 'garantia-cinepolis', isSpecialEvent: false, releaseOffset: -3, presaleOffset: null, lastDayOffset: null,
    synopsis: 'Una tripulación cruza los límites del sistema solar para encontrar un nuevo hogar para la humanidad.',
    cast: [{ name: 'Lucía Arreola', role: 'director' }, { name: 'Tomás Rivera', role: 'actor' }, { name: 'Ana Belmonte', role: 'actor' }] },
  { id: 'm-102', title: 'Ciudad de sombras', slug: 'ciudad-de-sombras', rating: 'B15', genres: ['Suspenso'], durationMinutes: 114, category: 'preventa', isSpecialEvent: false, releaseOffset: 9, presaleOffset: -2, lastDayOffset: null,
    synopsis: 'Una detective sigue una pista imposible a través de una ciudad que nunca duerme.',
    cast: [{ name: 'Mateo Llorente', role: 'director' }, { name: 'Sofía Durán', role: 'actor' }] },
  { id: 'm-103', title: 'El último verano', slug: 'el-ultimo-verano', rating: 'A', genres: ['Drama'], durationMinutes: 107, category: 'cartelera', isSpecialEvent: false, releaseOffset: -25, presaleOffset: null, lastDayOffset: 10,
    synopsis: 'Cuatro amigos vuelven al lugar donde crecieron para cumplir una promesa pendiente.', cast: [] },
  { id: 'm-104', title: 'Fuego del norte', slug: 'fuego-del-norte', rating: 'B', genres: ['Aventura', 'Acción'], durationMinutes: 126, category: 'cartelera', isSpecialEvent: false, releaseOffset: -6, presaleOffset: null, lastDayOffset: null,
    synopsis: 'Una exploradora debe atravesar territorio desconocido para recuperar un antiguo mapa.',
    cast: [{ name: 'Iván Castañeda', role: 'director' }, { name: 'Regina Paz', role: 'actor' }] },
  { id: 'm-105', title: 'La gran travesía', slug: 'la-gran-travesia', rating: 'AA', genres: ['Animación', 'Comedia'], durationMinutes: 98, category: 'garantia-cinepolis', isSpecialEvent: false, releaseOffset: -12, presaleOffset: null, lastDayOffset: null,
    synopsis: 'Un grupo de animales del bosque emprende un viaje para salvar el río que les da hogar.', cast: [] },
  { id: 'm-106', title: 'Ecos del abismo', slug: 'ecos-del-abismo', rating: 'C', genres: ['Terror'], durationMinutes: 101, category: 'cartelera', isSpecialEvent: false, releaseOffset: -2, presaleOffset: null, lastDayOffset: null,
    synopsis: 'Una expedición submarina descubre que algo responde a sus señales desde el fondo del océano.', cast: [] },
  { id: 'm-107', title: 'Risas en la carretera', slug: 'risas-en-la-carretera', rating: 'B', genres: ['Comedia'], durationMinutes: 112, category: 'estreno', isSpecialEvent: false, releaseOffset: 16, presaleOffset: null, lastDayOffset: null,
    synopsis: 'Dos hermanos que no se hablan desde hace años comparten un viaje de tres días hacia la boda de su madre.', cast: [] },
  { id: 'm-108', title: 'Guardianes del arrecife', slug: 'guardianes-del-arrecife', rating: 'AA', genres: ['Animación', 'Aventura'], durationMinutes: 92, category: 'cartelera', isSpecialEvent: false, releaseOffset: -4, presaleOffset: null, lastDayOffset: null,
    synopsis: 'Una tortuga marina y un pez payaso unen fuerzas para proteger su arrecife de una tormenta.', cast: [] },
  { id: 'm-109', title: 'La Traviata en vivo', slug: 'la-traviata-en-vivo', rating: 'A', genres: ['Música', 'Ópera'], durationMinutes: 160, category: 'evento', isSpecialEvent: true, releaseOffset: 5, presaleOffset: -7, lastDayOffset: 5,
    synopsis: 'Transmisión de ópera desde un teatro europeo. Programación de demostración.', cast: [] },
  { id: 'm-110', title: 'Sinfonía bajo las estrellas', slug: 'sinfonia-bajo-las-estrellas', rating: 'AA', genres: ['Música'], durationMinutes: 110, category: 'evento', isSpecialEvent: true, releaseOffset: 2, presaleOffset: -7, lastDayOffset: 2,
    synopsis: 'Una experiencia audiovisual con orquesta en vivo, por una sola noche.', cast: [] }
]


/* Boletos */

export const TICKET_TYPE_SEEDS = [
  { id: 'tt-general', name: 'General', description: 'Admisión general', isPromotional: false, fixedPriceCents: null, percent: 100 },
  { id: 'tt-child', name: 'Niño', description: 'De 3 a 11 años', isPromotional: false, fixedPriceCents: null, percent: 75 },
  { id: 'tt-senior', name: 'Adulto mayor', description: '60 años o más, con credencial INAPAM', isPromotional: false, fixedPriceCents: null, percent: 80 },
  { id: 'tt-fiesta', name: 'Fiesta Cinépolis', description: 'Precio especial de temporada', isPromotional: true, fixedPriceCents: 3500, percent: 0 }
]

/* Dulcería */

export const CATEGORY_SEEDS = [
  { id: 'cat-combos', name: 'Combos' },
  { id: 'cat-palomitas', name: 'Palomitas' },
  { id: 'cat-bebidas', name: 'Bebidas' },
  { id: 'cat-alimentos', name: 'Alimentos' },
  { id: 'cat-dulces', name: 'Dulces' },
  { id: 'cat-promocionales', name: 'Promocionales' }
]

interface OptionSeed { name: string; extraCents?: number; isDefault?: boolean }
interface RuleSeed { title: string; kind: string; min: number; max: number; options: OptionSeed[]; group?: string; groupOrder?: number }
export interface ProductSeed {
  id: string; apiId: string; name: string; description: string; categoryId: string; structure: string; baseCents: number
  rules: RuleSeed[]
}

const SIZES: OptionSeed[] = [{ name: 'Mediano', isDefault: true }, { name: 'Grande', extraCents: 1500 }, { name: 'Jumbo', extraCents: 3000 }]
const POPCORN: OptionSeed[] = [{ name: 'Mantequilla', isDefault: true }, { name: 'Caramelo', extraCents: 1000 }, { name: 'Queso', extraCents: 1000 }, { name: 'Chile', extraCents: 500 }]
const SODAS: OptionSeed[] = [{ name: 'Cola', isDefault: true }, { name: 'Cola sin azúcar' }, { name: 'Naranja' }, { name: 'Limón' }]

export const PRODUCT_SEEDS: ProductSeed[] = [
  { id: 'p-1', apiId: '14301', name: 'Combo pareja', description: 'Palomitas grandes y dos refrescos grandes', categoryId: 'cat-combos', structure: 'combo', baseCents: 18900,
    rules: [
      { title: 'Tamaño', kind: 'size', min: 1, max: 1, options: [{ name: 'Grande', isDefault: true }], group: 'Selecciona tus palomitas', groupOrder: 1 },
      { title: 'Elige de 1 a 2 sabores', kind: 'flavor', min: 1, max: 2, options: POPCORN, group: 'Selecciona tus palomitas', groupOrder: 1 },
      { title: 'Elige el sabor', kind: 'flavor', min: 1, max: 1, options: SODAS, group: 'Selecciona tu refresco', groupOrder: 2 },
      { title: 'Elige el sabor', kind: 'flavor', min: 1, max: 1, options: SODAS, group: 'Selecciona tu refresco', groupOrder: 3 }
    ] },
  { id: 'p-2', apiId: '14302', name: 'Combo individual', description: 'Palomitas medianas y un refresco mediano', categoryId: 'cat-combos', structure: 'combo', baseCents: 12900,
    rules: [
      { title: 'Elige el sabor', kind: 'flavor', min: 1, max: 1, options: POPCORN, group: 'Selecciona tus palomitas', groupOrder: 1 },
      { title: 'Elige el sabor', kind: 'flavor', min: 1, max: 1, options: SODAS, group: 'Selecciona tu refresco', groupOrder: 2 }
    ] },
  { id: 'p-3', apiId: '16101', name: 'Palomitas', description: 'Recién hechas, con tu sabor favorito', categoryId: 'cat-palomitas', structure: 'compound', baseCents: 7400,
    rules: [
      { title: 'Tamaño', kind: 'size', min: 1, max: 1, options: SIZES },
      { title: 'Sabor', kind: 'flavor', min: 1, max: 2, options: POPCORN }
    ] },
  { id: 'p-4', apiId: '16201', name: 'Refresco', description: 'Bien frío, en el sabor que elijas', categoryId: 'cat-bebidas', structure: 'compound', baseCents: 5400,
    rules: [
      { title: 'Tamaño', kind: 'size', min: 1, max: 1, options: SIZES },
      { title: 'Sabor', kind: 'flavor', min: 1, max: 1, options: SODAS }
    ] },
  { id: 'p-5', apiId: '16301', name: 'Agua natural', description: 'Botella de 600 ml', categoryId: 'cat-bebidas', structure: 'simple', baseCents: 3500, rules: [] },
  { id: 'p-6', apiId: '17101', name: 'Nachos con queso', description: 'Totopos con queso caliente', categoryId: 'cat-alimentos', structure: 'compound', baseCents: 7900,
    rules: [{ title: 'Adicionales', kind: 'extra', min: 0, max: 3, options: [{ name: 'Jalapeños', extraCents: 1200 }, { name: 'Queso extra', extraCents: 1800 }, { name: 'Salsa picante', extraCents: 500 }] }] },
  { id: 'p-7', apiId: '17201', name: 'Hot dog clásico', description: 'Con papas y aderezos', categoryId: 'cat-alimentos', structure: 'simple', baseCents: 8900, rules: [] },
  { id: 'p-8', apiId: '18101', name: 'Gomitas', description: 'Bolsa de 150 g', categoryId: 'cat-dulces', structure: 'simple', baseCents: 4500, rules: [] },
  { id: 'p-9', apiId: '18201', name: 'Chocolate', description: 'Barra de 100 g', categoryId: 'cat-dulces', structure: 'simple', baseCents: 4200, rules: [] },
  { id: 'p-10', apiId: '19101', name: 'Vaso coleccionable', description: 'Edición limitada de 800 ml', categoryId: 'cat-promocionales', structure: 'simple', baseCents: 32900, rules: [] }
]

/** Diferencia de precio por complejo, en centavos, sobre el precio base de la cadena. */
export const CATALOG_MARKUP: Record<string, number> = {
  'xal-centro': 0, 'xal-centro-vip': 2000, 'xal-animas': -400, 'ver-boulevard': 600, 'ver-puerto': 400,
  'boca-costa': 800, 'coatza-malecon': -600, 'cordoba-parque': -800
}

/* Promociones y Club */

export const PROMOTION_SEEDS = [
  { id: 'promo-martes', name: '2×1 todos los martes', kind: '2x1', description: 'Dos boletos al precio de uno en salas tradicionales 2D.', restrictions: 'En cada par no se cobra el boleto de menor precio. No es acumulable.',
    validFrom: -30, validTo: 120, appliesToAll: true, complexIds: [] as string[], clubLevelId: null as string | null, active: true,
    rules: { ...emptyPromotionRules(), benefit: '2x1', weekdays: [2], roomTypes: ['traditional'], projections: ['2d'], minTickets: 2 } },
  { id: 'promo-imax', name: 'Jueves IMAX', kind: 'descuento', description: '20 % menos en boletos IMAX con tu código.', restrictions: 'Solo funciones de jueves. Necesitas un folio. No es acumulable.',
    validFrom: -30, validTo: 60, appliesToAll: true, complexIds: [], clubLevelId: null, active: true,
    rules: { ...emptyPromotionRules(), benefit: 'percent', percent: 20, weekdays: [4], roomTypes: ['imax'], maxTickets: 4, requiresCode: true } },
  { id: 'promo-puntos', name: 'Puntos dobles', kind: 'beneficio_nivel', description: 'El doble de puntos de viernes a domingo.', restrictions: 'Solo socios del Club. Solo cuenta para boletos.',
    validFrom: -30, validTo: 90, appliesToAll: false, complexIds: ['xal-centro', 'ver-boulevard', 'boca-costa'], clubLevelId: 'lvl-fanatico', active: true,
    rules: emptyPromotionRules() },
  { id: 'promo-msi', name: 'Meses sin intereses', kind: 'precio_especial', description: 'Campaña bancaria para compras desde $600.', restrictions: 'Informativa: no se aplica en línea.',
    validFrom: -10, validTo: null as number | null, appliesToAll: true, complexIds: [], clubLevelId: null, active: false, rules: emptyPromotionRules() }
]

export const CLUB_LEVEL_SEEDS = [
  { id: 'lvl-fan', name: 'Fan', minVisits: 0, maxVisits: 3 as number | null, pointsPercent: 5, benefits: 'Acumula puntos en boletos y dulcería.' },
  { id: 'lvl-fanatico', name: 'Fanático', minVisits: 4, maxVisits: 9, pointsPercent: 7, benefits: 'Promociones exclusivas y preventas anticipadas.' },
  { id: 'lvl-super', name: 'Súper Fanático', minVisits: 10, maxVisits: null, pointsPercent: 10, benefits: 'Funciones privadas y regalos de temporada.' }
]

/* Contenido */

export const BANNER_SEEDS = [
  { id: 'ban-1', title: '2×1 los martes', imageUrl: '/banners/martes-2x1.jpg', targetUrl: '/promociones#promo-promo-martes', startsOn: -10, endsOn: 60 as number | null, active: true, appliesToAll: true, complexIds: [] as string[], promotionId: 'promo-martes' as string | null },
  { id: 'ban-2', title: 'Pide tu dulcería en línea', imageUrl: '/banners/dulceria.jpg', targetUrl: '/dulceria', startsOn: -30, endsOn: null, active: true, appliesToAll: true, complexIds: [], promotionId: null },
  { id: 'ban-3', title: 'Preventa Ciudad de sombras', imageUrl: '/banners/ciudad-de-sombras.jpg', targetUrl: '/peliculas/ciudad-de-sombras', startsOn: -2, endsOn: 9, active: true, appliesToAll: false, complexIds: ['xal-centro', 'boca-costa'], promotionId: null }
]

/* Empleados */

/** Puestos (`rol`) con sus permisos (`rol_permiso`). Solo los de mando tienen permisos: los demás no entran al sistema. */
export const ROLE_SEEDS: { id: string; name: string; isManager: boolean; responsibilities: string; area: string; permissions: Permission[] }[] = [
  { id: 'rol-admin', name: 'Administrador del sistema', isManager: true, responsibilities: 'Administra la cartelera, los precios y el personal de toda la cadena.', area: 'Corporativo', permissions: ADMIN_PERMISSIONS },
  { id: 'rol-gerente', name: 'Gerente', isManager: true, responsibilities: 'Responsable de la operación y resultados del complejo.', area: 'Dirección', permissions: COMPLEX_PERMISSIONS },
  { id: 'rol-sub-admin', name: 'Subgerente administrativo', isManager: true, responsibilities: 'Caja, cortes, inventario y personal.', area: 'Administración', permissions: ['dashboard.view', 'screenings.manage', 'products.manage'] },
  { id: 'rol-supervisor', name: 'Supervisor', isManager: true, responsibilities: 'Coordina turnos de taquilla y dulcería.', area: 'Operación', permissions: ['dashboard.view', 'screenings.manage'] },
  { id: 'rol-taquilla', name: 'Taquillero', isManager: false, responsibilities: 'Venta de boletos en taquilla.', area: 'Taquilla', permissions: [] },
  { id: 'rol-dulceria', name: 'Dulcería', isManager: false, responsibilities: 'Preparación y entrega de alimentos.', area: 'Dulcería', permissions: [] },
  { id: 'rol-proyeccion', name: 'Técnico de proyección', isManager: false, responsibilities: 'Operación de proyectores y sonido.', area: 'Proyección', permissions: [] }
]

const FIRST = ['Mariana', 'Carlos', 'Fernanda', 'Jorge', 'Daniela', 'Ricardo', 'Valeria', 'Emilio', 'Paola', 'Héctor', 'Lucía', 'Andrés']
const LAST = ['López', 'Méndez', 'Ruiz', 'Sánchez', 'Hernández', 'Martínez', 'García', 'Ortega', 'Domínguez', 'Vázquez', 'Castillo', 'Rojas']

export function employeeSeeds() {
  return COMPLEX_SEEDS.flatMap((complex, ci) => ['rol-gerente', 'rol-supervisor', 'rol-taquilla', 'rol-dulceria'].map((roleId, ri) => {
    const n = ci * 4 + ri
    const first = FIRST[n % FIRST.length]!
    const last = LAST[(n * 5) % LAST.length]!
    const second = LAST[(n * 7 + 3) % LAST.length]!
    return {
      id: `emp-${n + 1}`, firstName: first, lastName: last, secondLastName: second,
      email: `${first.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')}.${last.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')}${n + 1}@cinepolis.test`,
      phone: `228${String(1000000 + n * 7919).slice(0, 7)}`,
      birthDate: `${1975 + (n % 25)}-${String((n % 12) + 1).padStart(2, '0')}-${String((n % 27) + 1).padStart(2, '0')}`,
      hiredOn: `${2012 + (n % 12)}-${String(((n * 3) % 12) + 1).padStart(2, '0')}-01`,
      salaryCents: [3_200_000, 1_850_000, 980_000, 920_000][ri]!,
      status: n % 11 === 10 ? 'inactive' : n % 13 === 7 ? 'leave' : 'active',
      complexId: complex.id, roleId
    }
  }))
}

/** Folios de ejemplo para «Jueves IMAX», que pide uno; algunos ya se usaron. Los WEB- son comprobantes de compra y no se listan. */
export const FOLIO_SEEDS = ['IMAX-3KQ7MZ2P', 'IMAX-8WXR4T6N', 'IMAX-C5HJ9VQ2', 'IMAX-G2MN7XKD', 'IMAX-P9TR3WYB', 'IMAX-V4DZ8HQM'].map((code, i): Omit<FolioRec, 'version'> => ({
  id: `fol-${i + 1}`, code, kind: 'promotional', use: 'tickets', status: i < 2 ? 'used' : 'active',
  promotionId: 'promo-imax', promotionName: 'Jueves IMAX', expiresOn: null, maxUses: 1, uses: i < 2 ? 1 : 0
}))
