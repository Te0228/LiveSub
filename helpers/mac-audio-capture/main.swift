import Foundation
import ScreenCaptureKit
import CoreMedia

// Captures system audio using ScreenCaptureKit (macOS 12.3+)
// Outputs raw PCM: Float32 LE, 16kHz, mono to stdout
// stderr line "capturing\n" signals ready state to parent process.

class AudioCapture: NSObject, SCStreamDelegate, SCStreamOutput {
    private var stream: SCStream?
    private let outputHandle = FileHandle.standardOutput

    func startCapture(completion: @escaping (Error?) -> Void) {
        Task {
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(
                    false, onScreenWindowsOnly: false
                )

                guard let display = content.displays.first else {
                    completion(NSError(domain: "AudioCapture", code: 1,
                        userInfo: [NSLocalizedDescriptionKey: "No display found"]))
                    return
                }

                let config = SCStreamConfiguration()
                config.capturesAudio = true
                config.sampleRate = 16000
                config.channelCount = 1
                config.excludesCurrentProcessAudio = false
                // Minimal video (required by SCStream but we discard it)
                config.width = 2
                config.height = 2
                config.minimumFrameInterval = CMTime(value: 1, timescale: 1)

                let filter = SCContentFilter(display: display, excludingWindows: [])
                stream = SCStream(filter: filter, configuration: config, delegate: self)

                try stream?.addStreamOutput(
                    self, type: .audio,
                    sampleHandlerQueue: DispatchQueue(label: "audio.queue")
                )

                try await stream?.startCapture()
                fputs("capturing\n", stderr)
                completion(nil)
            } catch {
                completion(error)
            }
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer,
                of type: SCStreamOutputType) {
        guard type == .audio else { return }
        guard let blockBuffer = CMSampleBufferGetDataBuffer(sampleBuffer) else { return }

        var length = 0
        var dataPointer: UnsafeMutablePointer<Int8>?
        CMBlockBufferGetDataPointer(
            blockBuffer,
            atOffset: 0,
            lengthAtOffsetOut: nil,
            totalLengthOut: &length,
            dataPointerOut: &dataPointer
        )

        guard let ptr = dataPointer, length > 0 else { return }
        let data = Data(bytes: ptr, count: length)
        outputHandle.write(data)
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        fputs("Stream stopped: \(error.localizedDescription)\n", stderr)
        exit(1)
    }
}

signal(SIGTERM) { _ in exit(0) }
signal(SIGINT)  { _ in exit(0) }

let capture = AudioCapture()
capture.startCapture { error in
    if let error = error {
        fputs("Error: \(error.localizedDescription)\n", stderr)
        exit(1)
    }
}

RunLoop.main.run()
