// Cuts the subject out of a photo with Apple's Vision framework, offline. Used by lib/cutout.mjs.
// People and objects that run off the top, or off the side above the bottom quarter, are dropped when something complete remains.
import CoreImage
import Foundation
import Vision
func stop(_ message: String, _ code: Int32) -> Never { FileHandle.standardError.write(Data((message + "\n").utf8)); exit(code) }
let a = CommandLine.arguments
guard a.count == 3, let input = CIImage(contentsOf: URL(fileURLWithPath: a[1]), options: [.applyOrientationProperty: true]) else { stop("That photo can't be read.", 2) }
let request = VNGenerateForegroundInstanceMaskRequest(), handler = VNImageRequestHandler(ciImage: input)
do { try handler.perform([request]) } catch { stop("This Mac can't cut out photos: \(error.localizedDescription)", 4) }
guard let found = request.results?.first, !found.allInstances.isEmpty else { stop("No clear subject to cut out.", 3) }
// Every pixel of the small mask holds the number of the subject it belongs to.
let mask = found.instanceMask
CVPixelBufferLockBaseAddress(mask, .readOnly)
let w = CVPixelBufferGetWidth(mask), h = CVPixelBufferGetHeight(mask), stride = CVPixelBufferGetBytesPerRow(mask), px = CVPixelBufferGetBaseAddress(mask)!.assumingMemoryBound(to: UInt8.self)
var size = [Int: Int](), side = [Int: Int](), top = [Int: Int]()
for y in 0..<h { for x in 0..<w { let n = Int(px[y * stride + x]); if n > 0 { size[n, default: 0] += 1; if y < h * 3 / 4 && (x < 2 || x >= w - 2) { side[n, default: 0] += 1 }; if y < 2 { top[n, default: 0] += 1 } } } }
CVPixelBufferUnlockBaseAddress(mask, .readOnly)
let off = { (n: Int) in Double(side[n, default: 0]) / Double(2 * h) > 0.05 || Double(top[n, default: 0]) / Double(2 * w) > 0.02 }
let biggest = size.values.max() ?? 0
let main = found.allInstances.filter { size[$0, default: 0] * 8 > biggest }
let whole = main.filter { !off($0) && size[$0, default: 0] * 3 > biggest }
let keep = whole.isEmpty ? main : whole
var cut = CIImage(cvPixelBuffer: try found.generateMaskedImage(ofInstances: IndexSet(keep), from: handler, croppedToInstancesExtent: true))
let scale = min(1, 1300 / max(cut.extent.width, cut.extent.height))
cut = cut.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
try CIContext().writePNGRepresentation(of: cut, to: URL(fileURLWithPath: a[2]), format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
print("{\"width\":\(Int(cut.extent.width)),\"height\":\(Int(cut.extent.height)),\"subjects\":\(keep.count),\"clipped\":\(whole.isEmpty)}")
