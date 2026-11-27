// design-canvas: the words a phone's screenshot shows, read with macOS's own text recognition (Vision), so a frame can be checked
// against what is really on the screen and not only against the app's tree: a system surface outside the app (a photo picker,
// a share sheet, a permission alert, an "Open in" prompt) is drawn over the app without ever being in its tree.
//
//   screen-words <picture> [<picture> ...]
//
// Prints one JSON object per picture, one per line: { "file", "width", "height", "words": [{ "text", "x", "y", "w", "h",
// "confidence" }] } with boxes in the picture's pixels from its top left, or { "file", "error" }. Built once per Xcode by
// tool/device/screen-words.mjs into the canvas's cache folder; it reads files and prints, nothing else.
//
// DELETE WITH: the design-canvas/ folder.

import Foundation
import ImageIO
import Vision

func line(_ object: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: object), let text = String(data: data, encoding: .utf8) {
        print(text)
    }
}

for file in CommandLine.arguments.dropFirst() {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: file) as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        line(["file": file, "error": "the picture could not be read"])
        continue
    }
    let width = image.width
    let height = image.height
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    do {
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    } catch {
        line(["file": file, "error": "text recognition failed: \(error.localizedDescription)"])
        continue
    }
    var words: [[String: Any]] = []
    for observation in request.results ?? [] {
        guard let best = observation.topCandidates(1).first else { continue }
        // Vision's boxes are normalized from the bottom left; the canvas's are pixels from the top left.
        let box = observation.boundingBox
        words.append([
            "text": best.string,
            "x": Int((box.minX * Double(width)).rounded()),
            "y": Int(((1 - box.maxY) * Double(height)).rounded()),
            "w": Int((box.width * Double(width)).rounded()),
            "h": Int((box.height * Double(height)).rounded()),
            "confidence": Double(best.confidence),
        ])
    }
    line(["file": file, "width": width, "height": height, "words": words])
}
