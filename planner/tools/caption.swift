import AppKit

let args = CommandLine.arguments
guard args.count == 4, let width = Int(args[2]), width > 0 else {
    FileHandle.standardError.write("usage: caption.swift <text> <video-width> <out.png>\n".data(using: .utf8)!)
    exit(2)
}
let text = args[1] as NSString
let fontSize = CGFloat(width) / 15
let paragraph = NSMutableParagraphStyle()
paragraph.alignment = .center
let attrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: fontSize, weight: .heavy),
    .foregroundColor: NSColor.white,
    .paragraphStyle: paragraph,
]
let bounds = text.boundingRect(with: NSSize(width: CGFloat(width) * 0.8, height: 10_000), options: [.usesLineFragmentOrigin], attributes: attrs)
let pad = fontSize * 0.55
let boxW = Int(ceil(bounds.width + pad * 2))
let boxH = Int(ceil(bounds.height + pad * 2))
let ctx = CGContext(data: nil, width: boxW, height: boxH, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
NSColor(white: 0, alpha: 0.5).setFill()
NSBezierPath(roundedRect: NSRect(x: 0, y: 0, width: boxW, height: boxH), xRadius: fontSize * 0.45, yRadius: fontSize * 0.45).fill()
text.draw(with: NSRect(x: pad, y: pad, width: bounds.width, height: bounds.height), options: [.usesLineFragmentOrigin], attributes: attrs)
let png = NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
try png.write(to: URL(fileURLWithPath: args[3]))
