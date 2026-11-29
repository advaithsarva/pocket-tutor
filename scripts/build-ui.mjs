// npm run build: bundles the popup (src/ui/app.jsx + Astryx + the lens theme) into src/ui/dist/.
// `npm start` runs this first.
import * as esbuild from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

await esbuild.build({
  absWorkingDir: root,
  entryPoints: { popup: 'src/ui/app.jsx' },
  outdir: 'src/ui/dist',
  bundle: true,
  minify: true,
  sourcemap: false,
  format: 'iife',
  platform: 'browser',
  target: 'chrome130',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.otf': 'file', '.svg': 'file', '.png': 'file' },
  assetNames: 'assets/[name]-[hash]',
  logLevel: 'warning',
})
console.log('built src/ui/dist/popup.js and popup.css')
