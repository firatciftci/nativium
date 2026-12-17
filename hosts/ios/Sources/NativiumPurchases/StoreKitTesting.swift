import Foundation
import ObjectiveC

enum StoreKitTesting {
  static func start() {
    #if targetEnvironment(simulator)
      guard let path = UserDefaults.standard.string(forKey: "nativiumStoreKit"),
            dlopen("/Developer/Library/Frameworks/StoreKitTest.framework/StoreKitTest", RTLD_NOW) != nil,
            let type = NSClassFromString("SKTestSession") as? NSObject.Type else { return }
      let bundle: @convention(block) (AnyObject) -> NSString = { _ in (Bundle.main.bundleIdentifier ?? "") as NSString }
      class_replaceMethod(type, NSSelectorFromString("bundleID"), imp_implementationWithBlock(bundle), "@@:")
      guard let allocated = type.perform(NSSelectorFromString("alloc"))?.takeUnretainedValue() as? NSObject else { return }
      typealias Create = @convention(c) (NSObject, Selector, NSURL, UnsafeMutablePointer<NSError?>?) -> NSObject?
      let selector = NSSelectorFromString("initWithContentsOfURL:error:")
      let create = unsafeBitCast(allocated.method(for: selector), to: Create.self)
      guard let session = create(allocated, selector, URL(fileURLWithPath: path) as NSURL, nil) else { return }
      if UserDefaults.standard.bool(forKey: "nativiumStoreKitTest") {
        session.setValue(true, forKey: "disableDialogs")
        session.perform(NSSelectorFromString("clearTransactions"))
      }
      self.session = session
    #endif
  }

  nonisolated(unsafe) private static var session: NSObject?
}
