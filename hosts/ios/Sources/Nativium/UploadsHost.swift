import Foundation

private final class Upload: @unchecked Sendable {
  private let stream: OutputStream
  private let queue = DispatchQueue(label: "dev.nativium.upload")

  init(stream: OutputStream) {
    self.stream = stream
    queue.async { self.stream.open() }
  }

  func write(_ data: Data) {
    queue.async {
      data.withUnsafeBytes { buffer in
        guard let base = buffer.bindMemory(to: UInt8.self).baseAddress else { return }
        var offset = 0
        while offset < buffer.count {
          let written = self.stream.write(base + offset, maxLength: buffer.count - offset)
          if written <= 0 { return }
          offset += written
        }
      }
    }
  }

  func finish() {
    queue.async { self.stream.close() }
  }
}

final class UploadsHost: SnUploadsSpec {
  private var uploads: Dictionary<Double, Upload> = [:]

  isolated deinit {
    for upload in uploads.values { upload.finish() }
  }

  func start(id: Double, method: String, url: String, headers: [[String]], hasCredentials: Bool) {
    guard
      let stream = nativeView?.transport.startStream(
        UInt32(id), method: method, url: url, headers: headers, credentials: hasCredentials)
    else { return }
    uploads[id] = Upload(stream: stream)
  }

  func write(id: Double, data: RawSpan) {
    uploads[id]?.write(data.withUnsafeBytes { Data($0) })
  }

  func end(id: Double) {
    uploads.removeValue(forKey: id)?.finish()
  }
}
