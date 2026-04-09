import { useCaptionStore } from '../stores/captionStore'

export function AudioDeviceSelector() {
  const { audioDevices, settings } = useCaptionStore()

  const handleChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const deviceId = parseInt(e.target.value, 10)
    await window.api.setSettings({ audioDeviceId: deviceId })
    useCaptionStore.getState().setSettings({ ...settings!, audioDeviceId: deviceId })
  }

  const refreshDevices = async () => {
    const devices = await window.api.listAudioDevices()
    useCaptionStore.getState().setAudioDevices(devices as AudioDevice[])
  }

  return (
    <div className="bg-[var(--bg-card)] rounded-lg p-4">
      <div className="flex items-center justify-between mb-2">
        <label className="text-sm font-medium text-[var(--text-secondary)]">
          音频设备
        </label>
        <button
          onClick={refreshDevices}
          className="text-xs text-[var(--accent)] hover:text-[var(--accent-hover)] transition-colors"
        >
          刷新
        </button>
      </div>
      <select
        value={settings?.audioDeviceId ?? -1}
        onChange={handleChange}
        className="w-full bg-[var(--bg-secondary)] text-[var(--text-primary)] rounded-md px-3 py-2 text-sm border border-gray-700/50 focus:outline-none focus:border-[var(--accent)]"
      >
        <option value={-1}>请选择音频设备</option>
        {audioDevices.map((device) => (
          <option key={device.id} value={device.id}>
            {device.name}
            {device.isLoopback ? ' (Loopback)' : ''}
            {device.isDefault ? ' (Default)' : ''}
          </option>
        ))}
      </select>
      {audioDevices.length === 0 && (
        <p className="text-xs text-[var(--text-secondary)] mt-2">
          未检测到音频设备。macOS 用户请先安装 BlackHole 虚拟音频驱动。
        </p>
      )}
    </div>
  )
}
