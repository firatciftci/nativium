import UIKit

final class HapticsHost: SnHapticsSpec {
  func impact(style: HapticImpactStyle) throws {
    guard let view = nativeView else { return }
    let feedback: UIImpactFeedbackGenerator.FeedbackStyle =
      switch style {
      case .light: .light
      case .medium: .medium
      case .heavy: .heavy
      case .soft: .soft
      case .rigid: .rigid
      }
    UIImpactFeedbackGenerator(style: feedback, view: view).impactOccurred(at: CGPoint(x: view.bounds.midX, y: view.bounds.midY))
  }

  func notification(type: HapticNotificationType) throws {
    guard let view = nativeView else { return }
    let feedback: UINotificationFeedbackGenerator.FeedbackType =
      switch type {
      case .success: .success
      case .warning: .warning
      case .error: .error
      }
    UINotificationFeedbackGenerator(view: view).notificationOccurred(feedback, at: CGPoint(x: view.bounds.midX, y: view.bounds.midY))
  }

  func selection() throws {
    guard let view = nativeView else { return }
    UISelectionFeedbackGenerator(view: view).selectionChanged(at: CGPoint(x: view.bounds.midX, y: view.bounds.midY))
  }
}
