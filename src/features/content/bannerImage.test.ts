import { describe, expect, it } from 'vitest'
import { pageInsteadOfImage } from './bannerImage'

describe('pageInsteadOfImage', () => {
  it('avisa cuando se pega la página de un banco de imágenes', () => {
    expect(pageInsteadOfImage('https://www.istockphoto.com/photos/family-holiday')).not.toBeNull()
    expect(pageInsteadOfImage('https://unsplash.com/photos/abc123')).not.toBeNull()
    expect(pageInsteadOfImage('https://mx.pinterest.com/pin/12345/')).not.toBeNull()
  })

  it('acepta archivos de imagen y servidores de imágenes', () => {
    expect(pageInsteadOfImage('https://media.istockphoto.com/id/1/photo/foto.jpg')).toBeNull()
    expect(pageInsteadOfImage('https://images.unsplash.com/photo-123?w=1200')).toBeNull()
    expect(pageInsteadOfImage('https://images.pexels.com/photos/1/pexels-photo-1.jpeg')).toBeNull()
    expect(pageInsteadOfImage('https://cdn.ejemplo.mx/banners/navidad')).toBeNull()
    expect(pageInsteadOfImage('/banners/navidad.jpg')).toBeNull()
  })
})
