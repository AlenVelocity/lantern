#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import { basename, join, resolve } from 'node:path'

const usage = 'Usage: npx @nyaughh/lantern my-world\nFrom a checkout: npm run create -- ../my-world'

function packageName(dir) {
  const name = basename(dir)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 214)
    .replace(/^-|-$/g, '')
  return !name ||
    isBuiltin(name) ||
    ['node-modules', 'favicon-ico', 'vite', 'typescript', 'three'].includes(name)
    ? 'lantern-world'
    : name
}

function shellPath(path) {
  if (/^[a-zA-Z0-9_./:-]+$/.test(path)) return path
  const escaped = process.platform === 'win32' ? path.replaceAll("'", "''") : path.replaceAll("'", "'\\''")
  return "'" + escaped + "'"
}

async function create(output) {
  const dir = resolve(output)
  const root = new URL('../', import.meta.url)
  const [metadata, html, starter, tsconfig, license] = await Promise.all(
    ['package.json', 'starter.html', 'examples/starter.ts', 'tsconfig.json', 'LICENSE'].map((file) =>
      readFile(new URL(file, root), 'utf8'),
    ),
  )
  const meta = JSON.parse(metadata)
  const config = JSON.parse(tsconfig)
  config.include = ['examples']
  const source = starter.replace("from '../src/index.js'", `from '${meta.name}'`)
  if (source === starter) throw Error('Cannot find the engine import in examples/starter.ts')

  const pkg = {
    name: packageName(dir),
    private: true,
    type: 'module',
    scripts: {
      dev: 'vite --host 127.0.0.1',
      check: 'tsc --noEmit',
      build: 'tsc --noEmit && vite build --base=./',
    },
    dependencies: { [meta.name]: meta.version, three: meta.peerDependencies.three },
    devDependencies: Object.fromEntries(
      ['@types/node', '@types/three', '@webgpu/types', 'typescript', 'vite'].map((key) => [
        key,
        meta.devDependencies[key],
      ]),
    ),
  }

  // Claim a new directory atomically. Even an empty existing directory is left alone.
  await mkdir(dir)
  await mkdir(join(dir, 'examples'))
  const write = (file, content) => writeFile(join(dir, file), content, { flag: 'wx' })
  await Promise.all([
    write('index.html', html),
    write('examples/starter.ts', source),
    write('package.json', JSON.stringify(pkg, null, 2) + '\n'),
    write('tsconfig.json', JSON.stringify(config, null, 2) + '\n'),
    write('.gitignore', 'node_modules/\ndist/\n*.log\n'),
    write('LICENSE', license),
  ])
  console.log(
    `Created ${dir}\n\ncd ${shellPath(output)}\nnpm install\nnpm run dev\n\nEdit examples/starter.ts to start building.`,
  )
}

const [output, ...extra] = process.argv.slice(2)
if (output === '--help' || output === '-h') {
  console.log(usage)
} else if (!output?.trim() || output.startsWith('-') || /[\r\n]/.test(output) || extra.length) {
  console.error(usage)
  process.exitCode = 1
} else {
  try {
    await create(output)
  } catch (error) {
    console.error(
      error.code === 'EEXIST' ? `Already exists: ${error.path}. Choose a new directory.` : error.message,
    )
    process.exitCode = 1
  }
}
