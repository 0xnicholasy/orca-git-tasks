// Bundles src/panel into the panel/ files Orca loads. They are committed, unminified, because Orca
// installs a plugin straight from its repo and has no build step.
//   node scripts/build.mjs             write panel/panel.js and panel/panel.css
//   node scripts/build.mjs --check     fail when the committed files are not what src/ builds
//   node scripts/build.mjs --preview   also write .preview/, the panel on invented data in a browser
import { build } from 'esbuild'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const args = new Set(process.argv.slice(2))

const options = {
  absWorkingDir: root,
  bundle: true,
  format: 'iife',
  target: 'chrome130',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  tsconfig: 'tsconfig.panel.json',
  legalComments: 'inline',
  charset: 'utf8',
  logLevel: 'warning'
}

const { outputFiles } = await build({ ...options, entryPoints: { panel: 'src/panel/main.tsx' }, outdir: 'panel', write: false })
const stale = outputFiles.filter((file) => !existsSync(file.path) || readFileSync(file.path, 'utf8') !== file.text)

if (args.has('--check')) {
  if (stale.length > 0) {
    console.error(`Out of date: ${stale.map((file) => file.path.slice(root.length)).join(', ')}. Run npm run build.`)
    process.exit(1)
  }
} else {
  for (const file of stale) writeFileSync(file.path, file.contents)
}

if (args.has('--preview')) {
  const out = join(root, '.preview')
  mkdirSync(out, { recursive: true })
  await build({ ...options, entryPoints: { preview: 'src/preview.ts' }, outdir: out })
  for (const name of ['panel.js', 'panel.css']) copyFileSync(join(root, 'panel', name), join(out, name))
  const page = readFileSync(join(root, 'panel/index.html'), 'utf8')
  writeFileSync(join(out, 'index.html'), page.replace('<script defer src="panel.js">', '<script defer src="preview.js"></script>\n    <script defer src="panel.js">'))
  console.log(`Open ${join(out, 'index.html')}`)
}
