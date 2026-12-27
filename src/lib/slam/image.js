import { serializeNav2Meta } from '../nav2meta'

// 0…255 are grayscale samples. A transparent cell in a scale map needs a separate value.
export const TRANSPARENT = 256
export const limits = meta => ({
  free: meta.freeThresh ?? .196, occupied: meta.occupiedThresh ?? .65,
})

export function cellValue(meta, kind) {
  if (meta.mode === 'raw') return { occupied:100, free:0, unknown:255 }[kind]
  const { free, occupied } = limits(meta)
  if (free >= occupied) throw Error('Free threshold must be lower than occupied threshold.')
  if (kind === 'unknown' && meta.mode === 'scale') return TRANSPARENT
  let gray = kind === 'occupied' ? 0 : 254
  if (kind === 'free' && free < 1 / 255) gray = 255
  if (kind === 'unknown') {
    // Prefer the usual 205 only when this map actually classifies it as unknown.
    gray = free < 50 / 255 && 50 / 255 < occupied ? 205 : Math.round(255 * (1 - (free + occupied) / 2))
    if ((255 - gray) / 255 <= free || (255 - gray) / 255 >= occupied)
      throw Error('These thresholds leave no gray level for unknown cells.')
  }
  return meta.negate ? 255 - gray : gray
}

export function occupiedTest(meta) {
  if (meta.mode === 'raw') return gray => gray === 100
  const { free, occupied } = limits(meta)
  if (free >= occupied) throw Error('Free threshold must be lower than occupied threshold.')
  return gray => gray !== TRANSPARENT && (meta.negate ? gray : 255 - gray) / 255 >= occupied
}

export function checkSize(width, height) {
  if (![width,height].every(n => Number.isInteger(n) && n > 0 && n <= 32767) || width * height > 32_000_000)
    throw Error('Image size exceeds the editor limit. Use up to 32 million pixels and 32767 per side.')
}

export async function readImage({ pgmDataUrl, width, height }) {
  if (!pgmDataUrl) throw Error('This map has no SLAM image.')
  checkSize(width,height)
  const image = new Image()
  image.src = pgmDataUrl
  try { await image.decode() } catch { throw Error('Cannot read this map image.') }
  if (image.naturalWidth !== width || image.naturalHeight !== height)
    throw Error('Image dimensions do not match this map. Original kept.')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image,0,0)
  const { data } = ctx.getImageData(0,0,width,height)
  const pixels = new Uint16Array(width * height)
  for (let i=0; i<pixels.length; i++) {
    const j=i*4, alpha=data[j+3]
    if (alpha && (alpha !== 255 || data[j] !== data[j+1] || data[j] !== data[j+2]))
      throw Error('Editing requires a grayscale map without partial transparency. Original kept.')
    pixels[i] = alpha ? data[j] : TRANSPARENT
  }
  return pixels
}

export function encodeImage(pixels, { width, height }) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  const image = ctx.createImageData(width,height)
  const data = image.data
  for (let i=0; i<pixels.length; i++) {
    const j=i*4, v=pixels[i]
    if (v === TRANSPARENT) continue
    data[j] = data[j+1] = data[j+2] = v
    data[j+3] = 255
  }
  ctx.putImageData(image,0,0)
  const url = canvas.toDataURL('image/png')
  if (!url.startsWith('data:image/png')) throw Error('Cannot encode the SLAM image.')
  return url
}

export function pgmBlob(pixels, { width, height }) {
  if (pixels.includes(TRANSPARENT)) throw Error('PGM cannot store transparency. Export PNG and YAML instead.')
  return new Blob(['P5\n'+width+' '+height+'\n255\n',new Uint8Array(pixels)],{ type:'image/x-portable-graymap' })
}

export function exportRaster(map, pixels, format) {
  const link = document.createElement('a')
  link.download = map.id + '.' + format
  if (format === 'png') link.href = encodeImage(pixels,map)
  else {
    const ext = pixels.includes(TRANSPARENT) ? 'png' : 'pgm'
    const yaml = () => serializeNav2Meta({ mode:'trinary',negate:0,freeThresh:.196,occupiedThresh:.65,
      ...map.meta, origin:[...map.meta.origin.slice(0,2),map.meta.origin[2] ?? 0],image:map.id+'.'+ext })
    const blob = format === 'pgm' ? pgmBlob(pixels,map) : new Blob([yaml()],{ type:'text/yaml' })
    link.href = URL.createObjectURL(blob)
  }
  link.click()
  if (format !== 'png') setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
