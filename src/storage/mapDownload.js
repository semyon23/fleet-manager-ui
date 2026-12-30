import { backup } from '../lib/mapFiles'

export function downloadMap(map) {
  downloadJson(`${map.id}-v${map.version}${map.dirty ? '-draft' : ''}.compass.json`, backup(map))
}

export function downloadJson(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
