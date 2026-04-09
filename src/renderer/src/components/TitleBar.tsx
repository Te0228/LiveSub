export function TitleBar() {
  return (
    <div className="titlebar flex items-center justify-between h-10 px-4 bg-[var(--bg-secondary)] border-b border-gray-700/50">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold text-[var(--text-primary)]">
          RealTimeCaption
        </span>
        <span className="text-xs text-[var(--text-secondary)]">v1.0.0</span>
      </div>

      <div className="flex items-center gap-1">
        <button
          onClick={() => window.api.minimizeWindow()}
          className="w-8 h-8 flex items-center justify-center rounded hover:bg-gray-700/50 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
        >
          <svg width="12" height="12" viewBox="0 0 12 12">
            <rect fill="currentColor" y="5" width="12" height="2" />
          </svg>
        </button>
        <button
          onClick={() => window.api.maximizeWindow()}
          className="w-8 h-8 flex items-center justify-center rounded hover:bg-gray-700/50 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
        >
          <svg width="12" height="12" viewBox="0 0 12 12">
            <rect fill="currentColor" x="1" y="1" width="10" height="10" rx="1" stroke="currentColor" strokeWidth="1" fillOpacity="0" />
          </svg>
        </button>
        <button
          onClick={() => window.api.closeWindow()}
          className="w-8 h-8 flex items-center justify-center rounded hover:bg-red-600 text-[var(--text-secondary)] hover:text-white transition-colors"
        >
          <svg width="12" height="12" viewBox="0 0 12 12">
            <line x1="1" y1="1" x2="11" y2="11" stroke="currentColor" strokeWidth="2" />
            <line x1="11" y1="1" x2="1" y2="11" stroke="currentColor" strokeWidth="2" />
          </svg>
        </button>
      </div>
    </div>
  )
}
