// pocket-tutor setup-visuals: once, for the math clips. Makes a Python venv in the settings folder with ManimGL
// (https://github.com/3b1b/manim) and a bundled ffmpeg.
// Uses uv when it's installed (fast), else python -m venv + pip. No LaTeX needed: matplotlib's mathtext typesets the formulas.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const VENV = path.join(require('../src/config').HOME, 'venv')
const PY = path.join(VENV, 'Scripts', 'python.exe')
// manimgl still imports pkg_resources, which setuptools 80+ no longer ships
const PACKAGES = ['manimgl', 'matplotlib', 'imageio-ffmpeg', 'setuptools<80']   // matplotlib typesets the formula (mathtext)

const run = (cmd, args) => { console.log(`> ${cmd} ${args.join(' ')}`); execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT }) }
const has = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true } catch { return false } }

if (has('uv')) {
  if (!fs.existsSync(PY)) run('uv', ['venv', VENV, '--python', '3.12'])
  run('uv', ['pip', 'install', '--python', PY, ...PACKAGES])
} else {
  if (!fs.existsSync(PY)) run('python', ['-m', 'venv', VENV])
  run(PY, ['-m', 'pip', 'install', ...PACKAGES])
}
// manimgl calls "ffmpeg" from PATH; visual.js puts the venv's Scripts folder first, so a copy there is enough
const ffmpeg = execFileSync(PY, ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).trim()
fs.copyFileSync(ffmpeg, path.join(VENV, 'Scripts', 'ffmpeg.exe'))
console.log('ManimGL is ready. Run pocket-tutor doctor to check.')
