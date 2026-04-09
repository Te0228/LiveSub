// Fix @kutalia/whisper-node-addon after npm install:
// 1. Create darwin-arm64 / darwin-x64 symlinks (package ships as mac-arm64 / mac-x64)
// 2. Patch rpath in whisper.node so dylibs are found at @loader_path (macOS only)

const { symlinkSync, existsSync, unlinkSync } = require('fs')
const { join } = require('path')
const { execSync } = require('child_process')

const distDir = join(__dirname, '..', 'node_modules', '@kutalia', 'whisper-node-addon', 'dist')

if (!existsSync(distDir)) {
  console.log('whisper-fix: addon not installed, skipping')
  process.exit(0)
}

// Step 1: symlinks
const links = [
  { src: 'mac-arm64', dest: 'darwin-arm64' },
  { src: 'mac-x64',   dest: 'darwin-x64'   },
]
for (const { src, dest } of links) {
  const destPath = join(distDir, dest)
  const srcPath  = join(distDir, src)
  if (existsSync(srcPath)) {
    if (existsSync(destPath)) unlinkSync(destPath)
    symlinkSync(src, destPath)
    console.log(`whisper-fix: linked ${dest} -> ${src}`)
  }
}

// Step 2: rpath patch (macOS only)
if (process.platform === 'darwin') {
  const arch = process.arch  // 'arm64' or 'x64'
  const dirName = arch === 'arm64' ? 'mac-arm64' : 'mac-x64'
  const nodePath = join(distDir, dirName, 'whisper.node')

  if (!existsSync(nodePath)) {
    console.log(`whisper-fix: ${nodePath} not found, skipping rpath patch`)
    process.exit(0)
  }

  try {
    // Check if @loader_path already in rpaths
    const rpaths = execSync(`otool -l "${nodePath}" 2>/dev/null`).toString()
    if (rpaths.includes('@loader_path')) {
      console.log('whisper-fix: @loader_path rpath already present')
    } else {
      execSync(`install_name_tool -add_rpath "@loader_path" "${nodePath}"`)
      console.log('whisper-fix: added @loader_path rpath to whisper.node')
    }
  } catch (e) {
    console.warn('whisper-fix: rpath patch failed (non-fatal):', e.message)
  }
}
