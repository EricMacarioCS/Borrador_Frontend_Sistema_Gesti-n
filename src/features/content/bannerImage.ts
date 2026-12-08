/**
 * Direcciones que son una página con fotos, no el archivo de la imagen. Es el error más común al llenar un banner:
 * se copia la barra de direcciones en lugar de «Copiar dirección de imagen».
 */
const PAGE_HOSTS: { host: RegExp; path?: RegExp }[] = [
  { host: /(^|\.)istockphoto\.com$/ },
  { host: /(^|\.)gettyimages\.[a-z.]+$/ },
  { host: /(^|\.)shutterstock\.com$/ },
  { host: /(^|\.)freepik\.(com|es)$/ },
  { host: /(^|\.)pinterest\.[a-z.]+$/ },
  { host: /(^|\.)google\.[a-z.]+$/ },
  { host: /(^|\.)bing\.com$/ },
  { host: /(^|\.)facebook\.com$/ },
  { host: /(^|\.)instagram\.com$/ },
  // Las fotos de Unsplash y Pexels sí sirven, pero desde su servidor de imágenes (images.unsplash.com, images.pexels.com).
  { host: /^(www\.)?unsplash\.com$/ },
  { host: /^(www\.)?pexels\.com$/ }
]

const IMAGE_FILE = /\.(jpe?g|png|webp|gif|avif|svg)$/i

/** Aviso si la dirección parece una página en lugar de una imagen; `null` si no hay motivo para dudar. */
export function pageInsteadOfImage(value: string): string | null {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (IMAGE_FILE.test(url.pathname)) return null
  const host = url.hostname.toLowerCase()
  if (!PAGE_HOSTS.some(rule => rule.host.test(host))) return null
  return 'Esa dirección parece una página con fotos, no una imagen. Abre la foto, dale clic derecho → «Copiar dirección de imagen» y pégala aquí.'
}
