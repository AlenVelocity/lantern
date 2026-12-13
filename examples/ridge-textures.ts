import { CanvasTexture, SRGBColorSpace } from 'three'
import { seeded } from '../src/index.js'

function paper(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas.getContext('2d')!
}
function cutout(g: CanvasRenderingContext2D) {
  const map = new CanvasTexture(g.canvas)
  map.colorSpace = SRGBColorSpace
  map.anisotropy = 4
  return map
}

// Generate a few different pine silhouettes once. The fixed camera lets us
// put thousands of fine twigs on each tree without modelling them individually.
export function pine(seed: number) {
  const g = paper(512, 1024)
  const r = seeded(seed)
  function twig(x: number, y: number, angle: number, len: number, depth: number) {
    const dx = Math.cos(angle) * len,
      dy = Math.sin(angle) * len
    g.lineWidth = depth ? len * 0.024 + 1 : 1.8
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + dx, y + dy)
    g.stroke()
    if (!depth) return
    for (let j = 0; j < 12; j++) {
      const t = 0.18 + j * 0.067
      const turn = (j % 2 ? 1 : -1) * (0.28 + r() * 0.9)
      twig(
        x + t * dx,
        y + t * dy,
        angle * 0.73 + turn,
        len * (0.24 + r() * 0.37) * (1 - 0.56 * t),
        depth - 1,
      )
    }
  }
  g.fillStyle = '#eee3cc'
  g.beginPath()
  g.moveTo(246, 1024)
  g.lineTo(256, 6)
  g.lineTo(266, 1024)
  g.fill()
  for (let j = 0; j < 168; j++) {
    const t = (j + r()) / 168
    const h = 20 + t * 836
    const shade = 55 + Math.floor(128 * r())
    g.strokeStyle = 'rgb(' + shade + ',' + (shade + 23) + ',' + (shade + 16) + ')'
    const a = 0.52 * t - 0.29 + (r() - 0.5) * 0.68
    twig(256, h, j % 2 ? a : Math.PI - a, (14 + 156 * t ** 0.84) * (0.35 + 0.65 * r()), 2)
  }
  return cutout(g)
}

// White seed heads take their warm tint from the same shader as the grass.
export function oats() {
  const g = paper(192, 512)
  const r = seeded(74)
  for (let j = 0; j < 8; j++) {
    const x = 25 + r() * 142,
      y = 44 + r() * 151
    g.strokeStyle = '#e0cfaa'
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(96, 512)
    g.quadraticCurveTo(60 + x * 0.4, 195, x, y)
    g.stroke()
    g.fillStyle = '#ffe9bf'
    for (let i = 0; i < 21; i++) {
      const side = i % 2 ? 1 : -1
      g.beginPath()
      g.ellipse(
        x + side * (3 + r() * 6),
        y - 30 + i * 4,
        2 + r() * 2,
        9 + r() * 5,
        side * 0.48,
        0,
        Math.PI * 2,
      )
      g.fill()
    }
  }
  return cutout(g)
}

// A slim card with petals, a curved stem and leaves for the foreground.
export function poppy() {
  const g = paper(128, 512)
  g.strokeStyle = '#62744b'
  g.lineWidth = 5
  g.beginPath()
  g.moveTo(64, 512)
  g.bezierCurveTo(18, 276, 99, 242, 64, 62)
  g.stroke()
  for (let i = 0; i < 5; i++) {
    const a = (i * 2 * Math.PI) / 5
    g.fillStyle = i % 2 ? '#db310f' : '#ff5318'
    g.beginPath()
    g.ellipse(64 + 23 * Math.cos(a), 57 + 17 * Math.sin(a), 31, 20, a, 0, 2 * Math.PI)
    g.fill()
    g.fillStyle = '#9c9957'
    g.beginPath()
    g.ellipse(62 + (i % 2 ? 1 : -1) * 16, 229 + i * 36, 7, 41, i % 2 ? 0.52 : -0.52, 0, 2 * Math.PI)
    g.fill()
  }
  g.fillStyle = '#451c12'
  g.beginPath()
  g.ellipse(64, 58, 12, 8, 0, 0, 2 * Math.PI)
  g.fill()
  return cutout(g)
}
