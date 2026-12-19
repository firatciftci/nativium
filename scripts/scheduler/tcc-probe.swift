import AVFoundation
import Darwin

typealias Responsible = @convention(c) (pid_t) -> pid_t
let lookup = unsafeBitCast(
  dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid"),
  to: Responsible.self
)
let responsible = lookup(getpid())
var path = [CChar](repeating: 0, count: 4096)
proc_pidpath(responsible, &path, 4096)
print("pid \(getpid()) responsible \(responsible) \(String(cString: path))")
if CommandLine.arguments.dropFirst().first == "request" {
  let start = DispatchTime.now()
  let done = DispatchSemaphore(value: 0)
  var granted = false
  AVCaptureDevice.requestAccess(for: .audio) { answer in
    granted = answer
    done.signal()
  }
  let isAnswered = done.wait(timeout: .now() + 3) == .success
  let elapsed = (DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000
  print(isAnswered ? "microphone \(granted ? "granted" : "denied") in \(elapsed) ms" : "microphone unanswered after \(elapsed) ms")
}
