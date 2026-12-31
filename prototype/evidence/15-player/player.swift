// macOS 15.2+. Pass a local clip and an exact overlay PID. No subtitle file is read.
import AppKit
import AVKit
import ScreenCaptureKit

func log(_ s: String) { FileHandle.standardError.write(Data((s + "\n").utf8)) }
func fail(_ s: String) -> Never { log(s); exit(1) }
let args = CommandLine.arguments
guard args.count == 6, let pid = Int32(args[1]), let offset = Double(args[3]),
      let seconds = Double(args[4]), offset >= 0, seconds > 0, seconds < 60 else {
    fail("player <overlay-pid> <movie> <start-s> <duration-s> <new-output.mp4>")
}
let output = URL(fileURLWithPath: args[5])
guard !FileManager.default.fileExists(atPath: output.path), CGPreflightScreenCaptureAccess()
else { fail("Output exists or recorder has no capture permission") }

final class Recorder: NSObject, SCRecordingOutputDelegate, SCStreamDelegate {
    var window: NSWindow!
    let backdrop = CGColor(srgbRed: 0.065, green: 0.075, blue: 0.09, alpha: 1)
    var player: AVPlayer!
    var video: SCStream!
    var recording: SCRecordingOutput!

    func recordingOutputDidStartRecording(_ output: SCRecordingOutput) { log("Recording started") }
    func recordingOutputDidFinishRecording(_ output: SCRecordingOutput) {
        log("Recording finished"); exit(0)
    }
    func recordingOutput(_ output: SCRecordingOutput, didFailWithError error: Error) {
        fail("Recording error: \(error)")
    }
    func stream(_ stream: SCStream, didStopWithError error: Error) { fail("Stream: \(error)") }

    @MainActor func run(pid: Int32, offset: Double, seconds: Double) async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first(where: { $0.displayID == CGMainDisplayID() }),
              let overlay = content.windows.first(where: {
                  $0.owningApplication?.processID == pid && $0.title == "Caption Overlay"
              }), let owner = overlay.owningApplication,
              owner.bundleIdentifier == "com.livesub.app" else { fail("Overlay missing") }
        let width: CGFloat = 816
        let height = width * 9 / 16
        let box = NSRect(x: overlay.frame.midX - width / 2,
                         y: display.frame.height - overlay.frame.midY - 62,
                         width: width, height: height).integral
        window = NSWindow(contentRect: box, styleMask: [.titled, .closable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.title = "NASA  ·  Tour from Space  —  Crew Dragon"
        window.appearance = NSAppearance(named: .darkAqua)
        let view = AVPlayerView(frame: NSRect(origin: .zero, size: box.size))
        view.controlsStyle = .inline
        view.showsFullScreenToggleButton = false
        player = AVPlayer(url: URL(fileURLWithPath: args[2]))
        player.volume = 0.55
        view.player = player
        window.contentView = view
        window.makeKeyAndOrderFront(nil)
        NSApplication.shared.activate(ignoringOtherApps: true)
        let time = CMTime(seconds: offset, preferredTimescale: 600)
        guard await player.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero)
        else { fail("Seek failed") }
        try await Task.sleep(for: .milliseconds(700))
        let ready = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let movie = ready.windows.first(where: { $0.windowID == window.windowNumber }),
              let me = movie.owningApplication, me.processID == getpid(),
              movie.frame.contains(overlay.frame), display.frame.contains(movie.frame)
        else { fail("Center the caption overlay near the bottom of the main display") }
        log("Video \(movie.windowID) \(movie.frame), overlay \(overlay.windowID) \(overlay.frame)")
        let filter = SCContentFilter(display: display, including: [movie, overlay])
        filter.includeMenuBar = false
        let config = SCStreamConfiguration()
        config.showsCursor = false
        config.includeChildWindows = false
        config.captureMicrophone = false
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = false
        config.backgroundColor = backdrop
        config.sourceRect = movie.frame.insetBy(dx: -12, dy: -12)
        config.width = Int(config.sourceRect.width) * 2
        config.height = Int(config.sourceRect.height) * 2
        config.minimumFrameInterval = CMTime(value: 1, timescale: 30)
        video = SCStream(filter: filter, configuration: config, delegate: self)
        let settings = SCRecordingOutputConfiguration()
        settings.outputURL = output
        recording = SCRecordingOutput(configuration: settings, delegate: self)
        try video.addRecordingOutput(recording)
        try await video.startCapture()
        try await Task.sleep(for: .milliseconds(350))
        log("Play \(player.currentTime().seconds)")
        player.play()
        while player.currentTime().seconds < offset + seconds {
            guard player.status != .failed else { fail("AVPlayer failed") }
            try await Task.sleep(for: .milliseconds(20))
        }
        player.pause()
        log("Pause \(player.currentTime().seconds)")
        try await Task.sleep(for: .milliseconds(3200))
        try await video.stopCapture()
    }
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let recorder = Recorder()
Task { @MainActor in
    do { try await recorder.run(pid: pid, offset: offset, seconds: seconds) } catch { fail("Error: \(error)") }
}
DispatchQueue.global().asyncAfter(deadline: .now() + seconds + 15) { fail("Timed out") }
app.run()
