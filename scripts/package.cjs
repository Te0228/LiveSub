// Keep the generic package command on the same Mac path as package:mac.
if (process.platform === 'darwin') {
  require('./mac-builder.cjs')
} else {
  const { execFileSync } = require('node:child_process')
  const { join } = require('node:path')
  const bin = (name) => join(__dirname, '..', 'node_modules', name)
  execFileSync(process.execPath, [bin('electron-vite/bin/electron-vite.js'), 'build'], {
    stdio: 'inherit'
  })
  execFileSync(
    process.execPath,
    [bin('electron-builder/cli.js'), '--config', 'electron-builder.yml'],
    { stdio: 'inherit' }
  )
}
