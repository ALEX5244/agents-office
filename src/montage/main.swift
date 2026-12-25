// Монтажная программа «Офиса агентов». Работает только со встроенными средствами macOS и только с файлами из плана.
//   montage probe <файл>   сведения о видео или музыке
//   montage make           план в формате JSON приходит через stdin, ход работы уходит в stdout
import AVFoundation
import CoreImage
import CoreImage.CIFilterBuiltins
import CoreText
import Foundation

struct Clip: Decodable { let path: String; let photo: Bool; let from: Double; let length: Double; let speed: Double; let mute: Bool }
struct Title: Decodable { let text: String; let from: Double; let to: Double; let place: String }
struct Music: Decodable { let path: String; let volume: Double }
struct Plan: Decodable { let out: String; let width: Int; let height: Int; let crop: Bool; let fade: Bool; let clips: [Clip]; let titles: [Title]; let music: Music? }

struct Problem: Error { let text: String }
func say(_ value: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: value) else { return }
  FileHandle.standardOutput.write(data + Data("\n".utf8))
}
func time(_ seconds: Double) -> CMTime { CMTime(seconds: seconds, preferredTimescale: 600_00) }
let FPS = 30

// MARK: сведения о файле
func probe(_ path: String) async throws {
  let asset = AVURLAsset(url: URL(fileURLWithPath: path))
  let video = try await asset.loadTracks(withMediaType: .video).first, sound = try await asset.loadTracks(withMediaType: .audio).first
  let seconds = try await asset.load(.duration).seconds
  guard video != nil || sound != nil, seconds.isFinite, seconds > 0 else { throw Problem(text: "нет ни видео, ни звука") }
  var info: [String: Any] = ["seconds": seconds, "sound": sound != nil, "video": video != nil]
  if let video {
    let (size, turn) = try await video.load(.naturalSize, .preferredTransform)
    let shown = CGRect(origin: .zero, size: size).applying(turn)
    info["width"] = Int(abs(shown.width).rounded()); info["height"] = Int(abs(shown.height).rounded())
    guard try await video.load(.isDecodable) else { throw Problem(text: "этот вид видео macOS не умеет читать") }
  }
  say(info)
}

// MARK: кадры
protocol Frames { func image(at seconds: Double) -> CIImage? }

final class Photo: Frames {
  let picture: CIImage
  init(_ path: String) throws {
    guard let image = CIImage(contentsOf: URL(fileURLWithPath: path), options: [.applyOrientationProperty: true]) else { throw Problem(text: "фото не открылось") }
    picture = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
  }
  func image(at seconds: Double) -> CIImage? { picture }
}

final class Film: Frames {
  private let reader: AVAssetReader, output: AVAssetReaderTrackOutput, size: CGSize, turn: CGAffineTransform, from: Double, speed: Double
  private var now: CIImage?, next: (Double, CIImage)?, ended = false
  init(_ clip: Clip) async throws {
    let asset = AVURLAsset(url: URL(fileURLWithPath: clip.path))
    guard let track = try await asset.loadTracks(withMediaType: .video).first else { throw Problem(text: "в файле нет видео") }
    (size, turn) = try await track.load(.naturalSize, .preferredTransform)
    reader = try AVAssetReader(asset: asset); from = clip.from; speed = clip.speed
    reader.timeRange = CMTimeRange(start: time(clip.from), duration: time(clip.length))
    // Съёмку iPhone в HDR переводим в обычный цвет, иначе ролик выйдет блёклым.
    output = AVAssetReaderTrackOutput(track: track, outputSettings: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
    ])
    output.alwaysCopiesSampleData = false
    guard reader.canAdd(output) else { throw Problem(text: "видео не читается") }
    reader.add(output)
    guard reader.startReading() else { throw Problem(text: reader.error?.localizedDescription ?? "видео не читается") }
  }
  private func pull() {
    while !ended && next == nil {
      guard let sample = output.copyNextSampleBuffer() else { ended = true; return }
      guard let buffer = CMSampleBufferGetImageBuffer(sample) else { continue }
      next = (CMSampleBufferGetPresentationTimeStamp(sample).seconds, upright(CIImage(cvPixelBuffer: buffer)))
    }
  }
  /// Поворачивает кадр так, как его показывает проигрыватель. У CoreImage ось вверх, у видео вниз.
  private func upright(_ raw: CIImage) -> CIImage {
    let fit = raw.transformed(by: CGAffineTransform(scaleX: size.width / raw.extent.width, y: size.height / raw.extent.height))
    let turned = fit.transformed(by: CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: size.height)).transformed(by: turn).transformed(by: CGAffineTransform(scaleX: 1, y: -1))
    return turned.transformed(by: CGAffineTransform(translationX: -turned.extent.minX, y: -turned.extent.minY))
  }
  func image(at seconds: Double) -> CIImage? {
    let wanted = from + seconds * speed + 0.001
    pull()
    while let (stamp, image) = next, stamp <= wanted || now == nil { now = image; next = nil; pull() }
    return now
  }
  func check() throws { if reader.status == .failed { throw Problem(text: reader.error?.localizedDescription ?? "видео повреждено") } }
}

// MARK: титры
func render(_ title: Title, _ width: CGFloat, _ height: CGFloat) -> CIImage? {
  let size = min(width, height) * 0.066, pad = size * 0.5
  guard let font = CTFontCreateUIFontForLanguage(.emphasizedSystem, size, "ru" as CFString) else { return nil }
  var align = CTTextAlignment.center
  let style = withUnsafeMutablePointer(to: &align) { p in
    [CTParagraphStyleSetting(spec: .alignment, valueSize: MemoryLayout<CTTextAlignment>.size, value: p)].withUnsafeBufferPointer { CTParagraphStyleCreate($0.baseAddress!, 1) }
  }
  let text = NSAttributedString(string: title.text, attributes: [
    NSAttributedString.Key(kCTFontAttributeName as String): font, NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: 1, green: 1, blue: 1, alpha: 1),
    NSAttributedString.Key(kCTParagraphStyleAttributeName as String): style])
  let setter = CTFramesetterCreateWithAttributedString(text)
  let need = CTFramesetterSuggestFrameSizeWithConstraints(setter, CFRange(), nil, CGSize(width: width * 0.84, height: height * 0.7), nil)
  let w = ceil(need.width + 2) + pad * 2, h = ceil(need.height + 2) + pad * 1.2
  guard let space = CGColorSpace(name: CGColorSpace.sRGB), let c = CGContext(data: nil, width: Int(w), height: Int(h), bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
  c.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 0.55))
  c.addPath(CGPath(roundedRect: CGRect(x: 0, y: 0, width: w, height: h), cornerWidth: min(size * 0.35, h / 2), cornerHeight: min(size * 0.35, h / 2), transform: nil)); c.fillPath()
  CTFrameDraw(CTFramesetterCreateFrame(setter, CFRange(), CGPath(rect: CGRect(x: pad - 1, y: pad * 0.6 - 1, width: w - pad * 2 + 2, height: h - pad * 1.2 + 2), transform: nil), nil), c)
  guard let picture = c.makeImage() else { return nil }
  // В вертикальном ролике низ закрывают кнопки Reels и Shorts, поэтому титр стоит выше.
  let edge = height * (height > width ? 0.17 : 0.08)
  let y = title.place == "top" ? height - h - edge * 0.75 : title.place == "center" ? (height - h) / 2 : edge
  return CIImage(cgImage: picture).transformed(by: CGAffineTransform(translationX: ((width - w) / 2).rounded(), y: y.rounded()))
}
func faded(_ image: CIImage, _ alpha: Double) -> CIImage {
  if alpha >= 1 { return image }
  let f = CIFilter.colorMatrix(); f.inputImage = image; f.aVector = CIVector(x: 0, y: 0, z: 0, w: max(0, alpha)); 
  // Цвет уже умножен на прозрачность, поэтому фильтр сам её учитывает.
  return f.outputImage ?? image
}

func place(_ image: CIImage, in frame: CGRect, crop: Bool, zoom: Double) -> CIImage {
  let sx = frame.width / image.extent.width, sy = frame.height / image.extent.height
  func put(_ scale: CGFloat) -> CIImage {
    let big = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale), highQualityDownsample: true)
    return big.transformed(by: CGAffineTransform(translationX: frame.midX - big.extent.midX, y: frame.midY - big.extent.midY))
  }
  // Почти то же соотношение сторон: лучше чуть обрезать, чем оставить тонкие полосы.
  if crop || max(sx, sy) / min(sx, sy) < 1.02 { return put(max(sx, sy) * zoom).cropped(to: frame) }
  let blur = CIFilter.gaussianBlur(); blur.inputImage = put(max(sx, sy)).clampedToExtent(); blur.radius = Float(frame.width / 32)
  let dark = CIFilter.exposureAdjust(); dark.inputImage = blur.outputImage; dark.ev = -1.2
  return put(min(sx, sy) * zoom).cropped(to: frame).composited(over: (dark.outputImage ?? CIImage.black).cropped(to: frame))
}

// MARK: звук
func sound(_ plan: Plan, _ total: Double) async throws -> (AVAssetReader, AVAssetReaderAudioMixOutput)? {
  let all = AVMutableComposition()
  var knobs: [AVMutableAudioMixInputParameters] = [], start = 0.0
  for clip in plan.clips {
    let long = clip.length / clip.speed
    defer { start += long }
    if clip.photo || clip.mute { continue }
    let asset = AVURLAsset(url: URL(fileURLWithPath: clip.path))
    guard let track = try await asset.loadTracks(withMediaType: .audio).first else { continue }
    let part = CMTimeRange(start: time(clip.from), duration: time(clip.length)).intersection(try await track.load(.timeRange))
    guard part.duration.seconds > 0.02, let line = all.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
    let at = time(start + (part.start.seconds - clip.from) / clip.speed)
    try line.insertTimeRange(part, of: track, at: .zero)
    if clip.speed != 1 { line.scaleTimeRange(CMTimeRange(start: .zero, duration: part.duration), toDuration: time(part.duration.seconds / clip.speed)) }
    if at.seconds > 0 { line.insertEmptyTimeRange(CMTimeRange(start: .zero, duration: at)) }
    let knob = AVMutableAudioMixInputParameters(track: line); knob.audioTimePitchAlgorithm = .spectral
    knobs.append(knob)
  }
  if let music = plan.music {
    let asset = AVURLAsset(url: URL(fileURLWithPath: music.path))
    if let track = try await asset.loadTracks(withMediaType: .audio).first, let line = all.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
      let whole = try await track.load(.timeRange)
      var at = 0.0
      while at < total && whole.duration.seconds > 0.1 { // короткая музыка повторяется
        let piece = min(whole.duration.seconds, total - at)
        try line.insertTimeRange(CMTimeRange(start: whole.start, duration: time(piece)), of: track, at: time(at)); at += piece
      }
      let knob = AVMutableAudioMixInputParameters(track: line), tail = min(1.5, total / 3), volume = Float(music.volume)
      knob.setVolume(volume, at: .zero)
      knob.setVolumeRamp(fromStartVolume: volume, toEndVolume: 0, timeRange: CMTimeRange(start: time(total - tail), duration: time(tail)))
      knobs.append(knob)
    }
  }
  let tracks = try await all.loadTracks(withMediaType: .audio)
  if tracks.isEmpty { return nil }
  let mix = AVMutableAudioMix(); mix.inputParameters = knobs
  let reader = try AVAssetReader(asset: all)
  let output = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
  output.audioMix = mix
  reader.timeRange = CMTimeRange(start: .zero, duration: time(total))
  guard reader.canAdd(output) else { throw Problem(text: "звук не читается") }
  reader.add(output)
  guard reader.startReading() else { throw Problem(text: reader.error?.localizedDescription ?? "звук не читается") }
  return (reader, output)
}

// MARK: сборка
func make(_ plan: Plan) async throws {
  let url = URL(fileURLWithPath: plan.out), total = plan.clips.reduce(0) { $0 + $1.length / $1.speed }
  let frame = CGRect(x: 0, y: 0, width: plan.width, height: plan.height)
  let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
  writer.shouldOptimizeForNetworkUse = true
  let picture = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: plan.width, AVVideoHeightKey: plan.height,
    AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: max(2_000_000, plan.width * plan.height * 5), AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel, AVVideoExpectedSourceFrameRateKey: FPS],
  ])
  let paper = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: picture, sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: plan.width, kCVPixelBufferHeightKey as String: plan.height, kCVPixelBufferIOSurfacePropertiesKey as String: [:] as [String: Any]])
  picture.expectsMediaDataInRealTime = false
  writer.add(picture)
  let audio = try await sound(plan, total)
  let voice = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 160_000])
  if audio != nil { writer.add(voice) }
  guard writer.startWriting() else { throw Problem(text: writer.error?.localizedDescription ?? "ролик не записывается") }
  writer.startSession(atSourceTime: .zero)

  // Звук и картинка пишутся одновременно: по очереди запись остановилась бы, дожидаясь второй дорожки.
  let heard = DispatchSemaphore(value: 0)
  if let (_, output) = audio {
    Thread.detachNewThread {
      while writer.status == .writing {
        if !voice.isReadyForMoreMediaData { usleep(2000); continue }
        guard let sample = output.copyNextSampleBuffer(), voice.append(sample) else { break }
      }
      voice.markAsFinished(); heard.signal()
    }
  }
  let context = CIContext(options: [.cacheIntermediates: false])
  let titles = plan.titles.compactMap { t in render(t, frame.width, frame.height).map { (t, $0) } }
  let count = max(1, Int((total * Double(FPS)).rounded()))
  var clip = -1, begins = 0.0, ends = 0.0, frames: Frames?
  for n in 0..<count {
    let t = Double(n) / Double(FPS)
    while clip < 0 || (t >= ends - 1e-6 && clip + 1 < plan.clips.count) {
      if let film = frames as? Film { try film.check() }
      clip += 1; begins = ends; ends += plan.clips[clip].length / plan.clips[clip].speed
      frames = plan.clips[clip].photo ? try Photo(plan.clips[clip].path) : try await Film(plan.clips[clip])
    }
    while !picture.isReadyForMoreMediaData { if writer.status != .writing { throw Problem(text: writer.error?.localizedDescription ?? "запись прервалась") }; usleep(1000) }
    try autoreleasepool {
      let inside = t - begins, long = ends - begins
      guard let raw = frames?.image(at: inside) else { throw Problem(text: "в куске \(clip + 1) нет кадров") }
      var image = place(raw, in: frame, crop: plan.crop, zoom: plan.clips[clip].photo ? 1 + 0.05 * inside / long : 1)
      if plan.fade { let edge = min(0.35, long / 4); image = faded(image, min(1, inside / edge, (long - inside) / edge)) }
      image = image.composited(over: CIImage.black.cropped(to: frame))
      for (title, text) in titles where t >= title.from && t < title.to {
        let edge = min(0.25, (title.to - title.from) / 4)
        image = faded(text, min(1, (t - title.from) / edge + 0.1, (title.to - t) / edge)).composited(over: image)
      }
      guard let pool = paper.pixelBufferPool else { throw Problem(text: "запись не началась") }
      var made: CVPixelBuffer?
      CVPixelBufferPoolCreatePixelBuffer(nil, pool, &made)
      guard let buffer = made else { throw Problem(text: "не хватило памяти") }
      // Цвет считаем по тем же меткам, что останутся в файле: иначе ролик светлеет при каждой пересборке.
      for (key, value) in [(kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2), (kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_ITU_R_709_2), (kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_709_2)] { CVBufferSetAttachment(buffer, key, value, .shouldPropagate) }
      let space = CVBufferCopyAttachments(buffer, .shouldPropagate).flatMap { CVImageBufferCreateColorSpaceFromAttachments($0)?.takeRetainedValue() }
      context.render(image, to: buffer, bounds: frame, colorSpace: space ?? CGColorSpace(name: CGColorSpace.itur_709)!)
      guard paper.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(n), timescale: CMTimeScale(FPS))) else { throw Problem(text: writer.error?.localizedDescription ?? "кадр не записался") }
    }
    if n % 15 == 0 { say(["progress": Double(n) / Double(count)]) }
  }
  if let film = frames as? Film { try film.check() }
  picture.markAsFinished()
  if let (reader, _) = audio { await withCheckedContinuation { (go: CheckedContinuation<Void, Never>) in DispatchQueue.global().async { heard.wait(); go.resume() } }; if reader.status == .failed { throw Problem(text: "звук повреждён") } }
  writer.endSession(atSourceTime: CMTime(value: CMTimeValue(count), timescale: CMTimeScale(FPS)))
  await writer.finishWriting()
  guard writer.status == .completed else { throw Problem(text: writer.error?.localizedDescription ?? "ролик не записался") }
  say(["done": true, "seconds": total])
}

do {
  let args = CommandLine.arguments
  if args.count == 3, args[1] == "probe" { try await probe(args[2]) }
  else if args.count == 2, args[1] == "make" { try await make(try JSONDecoder().decode(Plan.self, from: FileHandle.standardInput.readDataToEndOfFile())) }
  else { throw Problem(text: "неизвестная команда") }
} catch {
  FileHandle.standardError.write(Data(((error as? Problem)?.text ?? error.localizedDescription).utf8))
  exit(1)
}
