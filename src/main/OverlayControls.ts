import {
  BrowserWindow,
  ipcMain,
  screen,
  type MenuItemConstructorOptions,
  type Point,
  type Rectangle
} from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'

export type SourceLanguage = 'en' | 'ja'

interface Preferences {
  position?: Point
  english?: boolean
  sourceLanguage?: SourceLanguage
}

function point(p: Point | undefined): p is Point {
  return !!p && Number.isSafeInteger(p.x) && Number.isSafeInteger(p.y)
}

export function home(): Rectangle {
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.min(area.width, 556)
  const height = Math.min(area.height, 122)
  return {
    width,
    height,
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.max(0, area.height - height - 68)
  }
}

export function fit(position: Point): Rectangle {
  const { width, height } = home()
  const center = { x: position.x + Math.round(width / 2), y: position.y + Math.round(height / 2) }
  const area = screen.getDisplayNearestPoint(center).workArea
  return {
    x: Math.max(area.x, Math.min(position.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(position.y, area.y + area.height - height)),
    width: Math.min(width, area.width),
    height: Math.min(height, area.height)
  }
}

export function attachOverlay(win: BrowserWindow, file: string) {
  const wc = win.webContents
  let prefs: Preferences = {}
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    prefs = {
      english: saved.english === true,
      position: point(saved.position) ? saved.position : undefined,
      sourceLanguage: saved.sourceLanguage === 'ja' ? 'ja' : 'en'
    }
  } catch {
    /* First launch or an invalid preference file. */
  }
  const restore = () => win.setBounds(prefs.position ? fit(prefs.position) : home())
  const save = () => {
    try {
      writeFileSync(file, JSON.stringify(prefs), { mode: 0o600 })
    } catch {
      console.warn('Unable to save subtitle preferences')
    }
  }
  let drag: { start: Point; origin: Rectangle } | undefined
  const ignore = (value: boolean) => win.setIgnoreMouseEvents(value, value ? { forward: true } : undefined)
  function control(event: Electron.IpcMainEvent, action: string, cursor?: Point) {
    if (event.sender !== wc || event.senderFrame !== wc.mainFrame) return
    switch (action) {
      case 'enter':
        ignore(false)
        break
      case 'leave':
        if (!drag) ignore(true)
        break
      case 'start':
        if (point(cursor)) {
          drag = { start: cursor, origin: win.getBounds() }
          ignore(false)
        }
        break
      case 'move':
        if (drag && point(cursor)) {
          win.setBounds(
            fit({ x: drag.origin.x + cursor.x - drag.start.x, y: drag.origin.y + cursor.y - drag.start.y })
          )
        }
        break
      case 'end':
        if (drag) {
          const { x, y } = win.getBounds()
          prefs.position = { x, y }
          save()
          drag = undefined
          ignore(true)
        }
        break
      case 'ready':
        drag = undefined
        ignore(true)
        wc.send('overlay:english', !!prefs.english)
    }
  }
  restore()
  ignore(true)
  ipcMain.on('overlay:control', control)
  screen.on('display-removed', restore)
  screen.on('display-metrics-changed', restore)
  win.once('closed', () => {
    ipcMain.removeListener('overlay:control', control)
    screen.removeListener('display-removed', restore)
    screen.removeListener('display-metrics-changed', restore)
  })
  return {
    get sourceLanguage(): SourceLanguage {
      return prefs.sourceLanguage ?? 'en'
    },
    setSourceLanguage(language: SourceLanguage) {
      prefs.sourceLanguage = language
      save()
    },
    menu(writing: string): MenuItemConstructorOptions[] {
      return [
        {
          label: `显示${writing}原文`,
          type: 'checkbox',
          checked: !!prefs.english,
          click: (item) => {
            prefs.english = item.checked
            save()
            wc.send('overlay:english', item.checked)
          }
        },
        {
          label: '恢复字幕位置',
          click: () => {
            drag = undefined
            prefs.position = undefined
            save()
            restore()
            ignore(true)
          }
        }
      ]
    }
  }
}
