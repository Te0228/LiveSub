// Hidden window: captures system audio via getDisplayMedia (macOS picker)
// Sends Float32 PCM chunks (16kHz mono) to main process via IPC

interface CaptureAPI {
  sendAudioChunk: (chunk: Float32Array) => void
  onStartCapture: (cb: () => void) => void
  onStopCapture: (cb: () => void) => void
  showStartDialog: (cb: () => Promise<boolean>) => void
}

declare global {
  interface Window { api: CaptureAPI }
}

const TARGET_SAMPLE_RATE = 16000

let audioContext: AudioContext | null = null
let sourceNode: MediaStreamAudioSourceNode | null = null
let processorNode: ScriptProcessorNode | null = null
let stream: MediaStream | null = null

async function startCapture() {
  try {
    console.log('[capture] Requesting display media via getDisplayMedia...')

    // In Electron, getDisplayMedia() is handled by session.setDisplayMediaRequestHandler
    // in the main process, which provides audio:'loopback' for system audio capture.
    // We request audio only — no video needed, avoids requiring a video source.
    stream = await (navigator.mediaDevices as MediaDevices & {
      getDisplayMedia: (c?: object) => Promise<MediaStream>
    }).getDisplayMedia({
      audio: true,
      video: false
    })

    let audioTracks = stream.getAudioTracks()
    const videoTracks = stream.getVideoTracks()
    console.log(`[capture] Got stream: ${audioTracks.length} audio, ${videoTracks.length} video tracks`)

    if (audioTracks.length === 0) {
      console.warn('[capture] No system audio track from picker — falling back to microphone')
      videoTracks.forEach(t => t.stop())
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
        console.log('[capture] Microphone fallback: mic tracks:', micStream.getAudioTracks().length)
        stream = micStream
        audioTracks = micStream.getAudioTracks()
      } catch (micErr) {
        console.error('[capture] Microphone fallback also failed:', micErr)
        return
      }
    } else {
      // Stop video — we only need audio
      videoTracks.forEach(t => t.stop())
    }

    const audioSettings = audioTracks[0]?.getSettings() ?? {}
    console.log('[capture] Audio settings:', JSON.stringify(audioSettings))

    const nativeSampleRate = (audioSettings.sampleRate as number) ?? 48000
    audioContext = new AudioContext({ sampleRate: nativeSampleRate })
    sourceNode = audioContext.createMediaStreamSource(stream)

    const bufferSize = 4096
    processorNode = audioContext.createScriptProcessor(bufferSize, 1, 1)

    const ratio = nativeSampleRate / TARGET_SAMPLE_RATE
    let chunksSent = 0
    let lastSignalLog = 0

    processorNode.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0)

      // Downsample to 16kHz
      const outputLength = Math.floor(input.length / ratio)
      const output = new Float32Array(outputLength)
      for (let i = 0; i < outputLength; i++) {
        output[i] = input[Math.floor(i * ratio)]
      }
      window.api.sendAudioChunk(output)

      chunksSent++
      if (chunksSent === 1) console.log(`[capture] First chunk: ${output.length} samples @ ${TARGET_SAMPLE_RATE}Hz`)
      if (chunksSent % 200 === 0) {
        // Compute RMS for signal check
        let rms = 0
        for (let i = 0; i < output.length; i++) rms += output[i] * output[i]
        rms = Math.sqrt(rms / output.length)
        const now = Date.now()
        if (now - lastSignalLog > 5000) {
          console.log(`[capture] chunks=${chunksSent} RMS=${rms.toFixed(5)}`)
          lastSignalLog = now
        }
      }
    }

    sourceNode.connect(processorNode)
    processorNode.connect(audioContext.destination)

    console.log(`[capture] Capture started: ${nativeSampleRate}Hz → ${TARGET_SAMPLE_RATE}Hz`)
  } catch (err: unknown) {
    if (err instanceof DOMException) {
      console.error(`[capture] DOMException: name=${err.name} message=${err.message} code=${err.code}`)
    } else if (err instanceof Error) {
      console.error(`[capture] Error: ${err.name}: ${err.message}`)
    } else {
      console.error('[capture] Capture failed:', err)
    }
    // getDisplayMedia failed entirely — fall back to microphone
    console.warn('[capture] getDisplayMedia failed — falling back to microphone')
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      console.log('[capture] Microphone fallback active')
      stream = micStream
      const audioTracks = micStream.getAudioTracks()
      const audioSettings = audioTracks[0]?.getSettings() ?? {}
      const nativeSampleRate = (audioSettings.sampleRate as number) ?? 48000
      audioContext = new AudioContext({ sampleRate: nativeSampleRate })
      sourceNode = audioContext.createMediaStreamSource(micStream)
      const bufferSize = 4096
      processorNode = audioContext.createScriptProcessor(bufferSize, 1, 1)
      const ratio = nativeSampleRate / TARGET_SAMPLE_RATE
      processorNode.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0)
        const outputLength = Math.floor(input.length / ratio)
        const output = new Float32Array(outputLength)
        for (let i = 0; i < outputLength; i++) output[i] = input[Math.floor(i * ratio)]
        window.api.sendAudioChunk(output)
      }
      sourceNode.connect(processorNode)
      processorNode.connect(audioContext.destination)
      console.log(`[capture] Mic fallback capture started: ${nativeSampleRate}Hz → ${TARGET_SAMPLE_RATE}Hz`)
    } catch (micErr) {
      console.error('[capture] Microphone fallback also failed:', micErr)
    }
  }
}

function stopCapture() {
  console.log('[capture] Stopping capture')
  processorNode?.disconnect()
  sourceNode?.disconnect()
  audioContext?.close()
  stream?.getTracks().forEach(t => t.stop())
  audioContext = null
  sourceNode = null
  processorNode = null
  stream = null
}

window.api.onStartCapture(() => {
  console.log('[capture] Received capture:start — launching display picker')
  startCapture()
})
window.api.onStopCapture(() => stopCapture())
