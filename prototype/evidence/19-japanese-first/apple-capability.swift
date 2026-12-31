// Capability only. Does not request authorization, open audio or start a recognition task.
import Foundation
import Speech
for id in ["ja-JP", "en-US"] {
    let locale = Locale(identifier: id)
    let recognizer = SFSpeechRecognizer(locale: locale)
    let supported = SFSpeechRecognizer.supportedLocales().contains { $0.identifier.replacingOccurrences(of: "_", with: "-") == id }
    let offline = recognizer?.supportsOnDeviceRecognition
    print(id, "listed", supported, "onDevice", offline.map(String.init) ?? "unavailable")
}
