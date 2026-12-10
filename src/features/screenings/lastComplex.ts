/**
 * Complejo que se está viendo en Funciones y horarios. Las pestañas (lista, calendario, agregar, copiar) son pantallas
 * distintas: sin esto, cada una volvía al primer complejo. Vive en la pestaña del navegador (sessionStorage).
 */
const KEY = 'funciones.complejo'
/** La lista también puede estar en «Todos los complejos»: se recuerda aparte para no quitarle el complejo a las demás. */
const LIST_KEY = 'funciones.lista.complejo'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>
const session = (): Storage | undefined => { try { return globalThis.sessionStorage } catch { return undefined } }

function read(key: string, storage: Storage | undefined): string | null {
  try { return storage?.getItem(key) ?? null } catch { return null }
}

function write(key: string, value: string, storage: Storage | undefined) {
  try { storage?.setItem(key, value) } catch { /* sin almacenamiento (modo privado): solo no se recuerda */ }
}

/** El de la dirección si es válido; si no, el último visto; si no, el primero. */
export function initialComplex(param: string | null, ids: readonly string[], storage = session()): string {
  const remembered = read(KEY, storage)
  if (param && ids.includes(param)) return param
  if (remembered && ids.includes(remembered)) return remembered
  return ids[0] ?? ''
}

/** Al cambiar a otro complejo en cualquier pestaña, la lista también lo sigue (aunque estuviera en «Todos»). */
export function rememberComplex(id: string, storage = session()) {
  if (!id || id === read(KEY, storage)) return
  write(KEY, id, storage)
  write(LIST_KEY, id, storage)
}

/** Para la lista: '' es «Todos los complejos». Si nunca se eligió ahí, toma el último complejo visto. */
export function initialListComplex(ids: readonly string[], storage = session()): string {
  const own = read(LIST_KEY, storage)
  if (own !== null && (own === '' || ids.includes(own))) return own
  const remembered = read(KEY, storage)
  return remembered && ids.includes(remembered) ? remembered : ''
}

export function rememberListComplex(id: string, storage = session()) {
  write(LIST_KEY, id, storage)
  if (id) write(KEY, id, storage)
}
