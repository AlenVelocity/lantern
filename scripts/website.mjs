import { readFile, writeFile, copyFile, cp, mkdir, rm } from 'node:fs/promises'
import { websiteHead } from './social.mjs'
import { marked } from 'marked'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Serve the small starter here. Both full worlds are hosted separately.
const out = 'web-dist'
if (resolve(out) !== fileURLToPath(new URL('../web-dist', import.meta.url)))
  throw Error('Run in the Lantern source directory')
// Replace only the generated static build so previously hashed assets never ship.
await rm(out, { recursive: true, force: true })
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const fonts = { anton: 400, oswald: 500, manrope: 600 }
const fontPreloads = Object.keys(fonts)
  .map(
    (family) => `<link rel="preload" as="font" type="font/woff2" href="fonts/${family}.woff2" crossorigin>`,
  )
  .join('')
await mkdir(out + '/fonts', { recursive: true })
await mkdir(out + '/gallery', { recursive: true })
await Promise.all([
  cp('gallery', out + '/gallery', { recursive: true }),
  cp('web', out, { recursive: true }),
  ...Object.entries(fonts).flatMap(([family, weight]) => {
    const dir = 'node_modules/@fontsource/' + family
    return [
      copyFile(`${dir}/files/${family}-latin-${weight}-normal.woff2`, `${out}/fonts/${family}.woff2`),
      copyFile(`${dir}/LICENSE`, `${out}/fonts/${family}-license.txt`),
    ]
  }),
  copyFile('LICENSE', out + '/license.txt'),
  copyFile('node_modules/three/LICENSE', out + '/gallery/three-license.txt'),
])
const page = await readFile('web/index.html', 'utf8')
const home = websiteHead(
  '',
  'Lantern | Open-source engine for Three.js',
  'Build first-person worlds in TypeScript and Three.js. Walk through Akane Shrine and Low Water, inspect the geometry and try the open-source engine.',
)
await writeFile(
  out + '/index.html',
  page.replace('<!--head-->', home).replace('<!--version-->', pkg.version),
)

const starter = out + '/gallery/starter.html'
const gallery = await readFile(starter, 'utf8')
const galleryHead = websiteHead(
  'gallery/starter.html',
  'Meridian | Lantern',
  'Walk through a small sculpture pavilion in your browser. Meridian is the starter scene included with Lantern.',
)
await writeFile(starter, gallery.replace(/<title>.*?<\/title>/, galleryHead))

const descriptions = {
  engine:
    'Set up a first-person scene in Three.js with Lantern. Learn how movement, lighting, audio and interactions fit together.',
  performance:
    'Explore frame times, GPU results and rendering settings for Lantern, then run the same benchmarks on your hardware.',
  hdr: 'Learn how Lantern renders high dynamic range scenes and handles display capabilities in the browser.',
  credits:
    'Explore the software, textures, skies and typefaces used in Lantern and its two playable worlds.',
}
const manuals = {
  engine: 'Engine guide',
  performance: 'Benchmarks',
  hdr: 'HDR',
  credits: 'Credits',
}
const linked = new Set()
for (const [name, title] of Object.entries(manuals)) {
  const md = await readFile('docs/' + name + '.md', 'utf8')
  const article = marked.parse(md).replace(/href="([^"]+)"/g, (original, path) => {
    if (path.startsWith('https:') || path.startsWith('#')) return original
    if (path.endsWith('.md')) return 'href="' + path.slice(0, -3) + '.html"'
    const file = path.startsWith('../') ? path.slice(3) : 'docs/' + path
    if (!/^(src|scripts|examples|docs|test)\/[\w./-]+$/.test(file) || file.includes('..'))
      throw Error('Invalid reference in ' + name + ' to ' + file)
    linked.add(file)
    return 'href="source/' + file + (/\.(ts|mjs)$/.test(file) ? '.txt' : '') + '"'
  })
  const links = Object.entries(manuals)
    .map(
      ([id, caption]) =>
        '<a ' + (id === name ? 'aria-current="page" ' : '') + 'href="' + id + '.html">' + caption + '</a>',
    )
    .join('')
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    websiteHead(name + '.html', title + ' | Lantern', descriptions[name]) +
    '<link rel="icon" href="data:,">' +
    fontPreloads +
    '<link rel="stylesheet" href="style.css"></head><body class="manual" id="top"><header><a href="./">Lantern</a><a href="https://github.com/Nyaughh/lantern">GitHub ↗</a></header><main><nav aria-label="Documentation">' +
    links +
    '</nav><article>' +
    article.replaceAll('<table>', '<div class="table"><table>').replaceAll('</table>', '</table></div>') +
    '</article></main><footer><a href="./">Lantern</a><a href="#top">Back to top ↑</a></footer></body></html>'
  await writeFile(out + '/' + name + '.html', html)
}
await Promise.all(
  [...linked].map(async (file) => {
    const dest = out + '/source/' + file + (/\.(ts|mjs)$/.test(file) ? '.txt' : '')
    await mkdir(dirname(dest), { recursive: true })
    await copyFile(file, dest)
  }),
)
console.log('Engine website and gallery ready.')
