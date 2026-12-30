// Independent check: decode every QR printed by qrdump with Apple's CoreImage detector
// and compare with the text that was encoded. Usage: swift decode.swift < dump.txt
import CoreImage
import Foundation

let ctx = CIContext()
let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: ctx,
                          options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
var ok = 0, bad = 0
while let line = readLine(strippingNewline: true) {
    let parts = line.split(separator: "\t", maxSplits: 2, omittingEmptySubsequences: false)
    guard parts.count == 3, let size = Int(parts[1]) else { continue }
    let text = String(parts[0]), bits = Array(parts[2].utf8)
    let scale = 8, quiet = 4, side = (size + quiet * 2) * scale
    var px = [UInt8](repeating: 255, count: side * side)
    for y in 0..<size { for x in 0..<size where bits[y * size + x] == UInt8(ascii: "1") {
        for dy in 0..<scale { for dx in 0..<scale {
            px[((y + quiet) * scale + dy) * side + (x + quiet) * scale + dx] = 0 } }
    } }
    let img = CIImage(bitmapData: Data(px), bytesPerRow: side, size: CGSize(width: side, height: side),
                      format: .L8, colorSpace: CGColorSpaceCreateDeviceGray())
    let found = (detector.features(in: img) as? [CIQRCodeFeature])?.first?.messageString
    let tag = "\(text.utf8.count) bytes, \(size)x\(size)"
    if found == text { ok += 1; print("PASS  \(tag)") }
    else { bad += 1; print("FAIL  \(tag)  decoded=\(found ?? "nil")") }
}
print("decoded \(ok) ok, \(bad) failed")
exit(bad == 0 && ok > 0 ? 0 : 1)
