import MediaPlayer
import UIKit

final class MediaSessionHost: SnMediasessionSpec {
  private static var owner = Owner()

  private var state: MediaSessionState?
  private var artworkSource = ""
  private var artwork: MPMediaItemArtwork?
  private var targets: [(MPRemoteCommand, Any)] = []

  isolated deinit {
    for (command, target) in targets { command.removeTarget(target) }
    withdraw()
  }

  func update(state: MediaSessionState) throws {
    self.state = state
    attachCommands()
    let center = MPRemoteCommandCenter.shared()
    let actions = Set(state.isActive ? state.actions : [])
    center.playCommand.isEnabled = actions.contains("play")
    center.pauseCommand.isEnabled = actions.contains("pause")
    center.togglePlayPauseCommand.isEnabled = actions.contains("play") || actions.contains("pause")
    center.stopCommand.isEnabled = actions.contains("stop")
    center.nextTrackCommand.isEnabled = actions.contains("nexttrack")
    center.previousTrackCommand.isEnabled = actions.contains("previoustrack")
    center.skipForwardCommand.isEnabled = actions.contains("seekforward")
    center.skipBackwardCommand.isEnabled = actions.contains("seekbackward")
    center.changePlaybackPositionCommand.isEnabled = actions.contains("seekto")
    guard state.isActive else { return withdraw() }
    Self.owner.take(self)
    let info = MPNowPlayingInfoCenter.default()
    info.nowPlayingInfo = nowPlaying(state)
    info.playbackState = state.isPlaying ? .playing : .paused
    loadArtwork(state.artwork)
  }

  private func withdraw() {
    guard Self.owner.leave(self) else { return }
    let info = MPNowPlayingInfoCenter.default()
    info.nowPlayingInfo = nil
    info.playbackState = .stopped
  }

  private func nowPlaying(_ state: MediaSessionState) -> [String: Any] {
    var entries: [String: Any] = [
      MPMediaItemPropertyTitle: state.title,
      MPMediaItemPropertyArtist: state.artist,
      MPMediaItemPropertyAlbumTitle: state.album,
      MPNowPlayingInfoPropertyPlaybackRate: state.isPlaying ? state.rate : 0,
      MPNowPlayingInfoPropertyDefaultPlaybackRate: state.rate,
    ]
    if state.duration >= 0 {
      entries[MPNowPlayingInfoPropertyIsLiveStream] = state.duration.isInfinite
      if state.duration.isFinite { entries[MPMediaItemPropertyPlaybackDuration] = state.duration }
      entries[MPNowPlayingInfoPropertyElapsedPlaybackTime] = state.position
    }
    if let artwork { entries[MPMediaItemPropertyArtwork] = artwork }
    return entries
  }

  private func loadArtwork(_ images: [MediaSessionImage]) {
    let source = largest(images)?.src ?? ""
    guard source != artworkSource else { return }
    artworkSource = source
    artwork = nil
    guard let url = URL(string: source) else { return }
    Task { [weak self] in
      guard let (data, _) = try? await URLSession.shared.data(from: url), let image = UIImage(data: data) else {
        return
      }
      await MainActor.run {
        guard let self, self.artworkSource == source else { return }
        self.artwork = Self.artwork(for: image)
        if let state = self.state, state.isActive {
          MPNowPlayingInfoCenter.default().nowPlayingInfo = self.nowPlaying(state)
        }
      }
    }
  }

  private nonisolated static func artwork(for image: UIImage) -> MPMediaItemArtwork {
    MPMediaItemArtwork(boundsSize: image.size) { @Sendable _ in image }
  }

  private func largest(_ images: [MediaSessionImage]) -> MediaSessionImage? {
    func area(_ image: MediaSessionImage) -> Int {
      var best = 0
      for size in image.sizes.lowercased().split(separator: " ") {
        let parts = size.split(separator: "x")
        guard parts.count == 2, let width = Int(parts[0]), let height = Int(parts[1]) else { continue }
        best = max(best, width * height)
      }
      return best
    }
    return images.max { area($0) < area($1) } ?? images.first
  }

  private func attachCommands() {
    guard targets.isEmpty else { return }
    let center = MPRemoteCommandCenter.shared()
    center.skipForwardCommand.preferredIntervals = [10]
    center.skipBackwardCommand.preferredIntervals = [10]
    let simple: [(MPRemoteCommand, String)] = [
      (center.playCommand, "play"), (center.pauseCommand, "pause"), (center.stopCommand, "stop"),
      (center.nextTrackCommand, "nexttrack"), (center.previousTrackCommand, "previoustrack"),
    ]
    for (command, action) in simple {
      attach(command) { host, _ in host.send(action) }
    }
    attach(center.togglePlayPauseCommand) { host, _ in
      host.send(host.state?.isPlaying == true ? "pause" : "play")
    }
    for (command, action) in [(center.skipForwardCommand, "seekforward"), (center.skipBackwardCommand, "seekbackward")] {
      attach(command) { host, event in
        host.send(action, seekOffset: (event as? MPSkipIntervalCommandEvent)?.interval ?? 0)
      }
    }
    attach(center.changePlaybackPositionCommand) { host, event in
      host.send("seekto", seekTime: (event as? MPChangePlaybackPositionCommandEvent)?.positionTime ?? 0)
    }
  }

  private func attach(
    _ command: MPRemoteCommand,
    _ body: @escaping @MainActor (MediaSessionHost, MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus
  ) {
    let target = command.addTarget { [weak self] event in
      MainActor.assumeIsolated {
        guard let self else { return .commandFailed }
        return body(self, event)
      }
    }
    targets.append((command, target))
  }

  private func send(_ action: String, seekTime: Double = 0, seekOffset: Double = 0) -> MPRemoteCommandHandlerStatus {
    guard state?.isActive == true else { return .noActionableNowPlayingItem }
    emitAction(MediaSessionCommand(action: action, seekTime: seekTime, seekOffset: seekOffset))
    return .success
  }
}
