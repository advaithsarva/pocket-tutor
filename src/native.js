// Talks to helper.ps1: one command line out, one JSON line back, in order.
const { spawn } = require('child_process')
const path = require('path')
const readline = require('readline')

class Native {
  constructor(log = console.error) {
    this.log = log
    this.waiting = []
    this.ready = new Promise((resolve) => { this._ready = resolve })
    this._start()
  }

  _start() {
    this.ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'helper.ps1')],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    readline.createInterface({ input: this.ps.stdout }).on('line', (line) => {
      let msg
      try { msg = JSON.parse(line) } catch { return }
      if (msg.ready) return this._ready()
      const w = this.waiting.shift()
      if (w) { clearTimeout(w.timer); msg.error ? w.reject(new Error(msg.error)) : w.resolve(msg) }
    })
    this.ps.stderr.on('data', (d) => this.log(`[helper] ${d.toString().trim()}`))
    this.ps.on('exit', () => {
      for (const w of this.waiting.splice(0)) { clearTimeout(w.timer); w.reject(new Error('helper stopped')) }
      if (!this.stopped) { this.ready = new Promise((resolve) => { this._ready = resolve }); setTimeout(() => this._start(), 1000) }
    })
  }

  async call(cmd, timeoutMs = 4000) {
    await this.ready
    return new Promise((resolve, reject) => {
      // a late answer would be handed to the next caller, so a timeout restarts the helper instead
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((w) => w.timer !== timer)
        reject(new Error(`helper timeout: ${cmd}`))
        this.ps.kill()
      }, timeoutMs)
      this.waiting.push({ resolve, reject, timer })
      this.ps.stdin.write(cmd + '\n')
    })
  }

  foreground() { return this.call('fg') }
  copy(terminal = false) { return this.call(terminal ? 'copyterminal' : 'copy') }
  stop() { this.stopped = true; if (this.ps) this.ps.kill() }
}

module.exports = { Native }
