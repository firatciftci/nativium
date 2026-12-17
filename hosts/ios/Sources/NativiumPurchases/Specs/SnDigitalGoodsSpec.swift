// Generated from digital-goods.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

enum ItemKind: String, NativeEnum {
  case product = "product"
  case subscription = "subscription"
  case unknown = "unknown"
}

struct ItemRecord: Sendable, Equatable {
  var itemId: String
  var title: String
  var description: String
  var kind: ItemKind
  var currency: String
  var value: String
  var subscriptionPeriod: String
  var freeTrialPeriod: String
  var introductoryCurrency: String
  var introductoryValue: String
  var introductoryPeriod: String
  var introductoryCycles: Double
  var iconURLs: [String]

  init(itemId: String, title: String, description: String, kind: ItemKind, currency: String, value: String, subscriptionPeriod: String, freeTrialPeriod: String, introductoryCurrency: String, introductoryValue: String, introductoryPeriod: String, introductoryCycles: Double, iconURLs: [String]) {
    self.itemId = itemId
    self.title = title
    self.description = description
    self.kind = kind
    self.currency = currency
    self.value = value
    self.subscriptionPeriod = subscriptionPeriod
    self.freeTrialPeriod = freeTrialPeriod
    self.introductoryCurrency = introductoryCurrency
    self.introductoryValue = introductoryValue
    self.introductoryPeriod = introductoryPeriod
    self.introductoryCycles = introductoryCycles
    self.iconURLs = iconURLs
  }
}

extension ItemRecord: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.itemId = try r.string()
    self.title = try r.string()
    self.description = try r.string()
    self.kind = try r.enumeration(ItemKind.self)
    self.currency = try r.string()
    self.value = try r.string()
    self.subscriptionPeriod = try r.string()
    self.freeTrialPeriod = try r.string()
    self.introductoryCurrency = try r.string()
    self.introductoryValue = try r.string()
    self.introductoryPeriod = try r.string()
    self.introductoryCycles = try r.f64()
    self.iconURLs = try r.array { (r: inout NativeReader) throws in try r.string() }
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.itemId)
    w.string(self.title)
    w.string(self.description)
    w.enumeration(self.kind)
    w.string(self.currency)
    w.string(self.value)
    w.string(self.subscriptionPeriod)
    w.string(self.freeTrialPeriod)
    w.string(self.introductoryCurrency)
    w.string(self.introductoryValue)
    w.string(self.introductoryPeriod)
    w.f64(self.introductoryCycles)
    try w.array(self.iconURLs) { (w: inout NativeWriter, x) throws in w.string(x) }
  }
}

struct PurchaseRecord: Sendable, Equatable {
  var itemId: String
  var purchaseToken: String

  init(itemId: String, purchaseToken: String) {
    self.itemId = itemId
    self.purchaseToken = purchaseToken
  }
}

extension PurchaseRecord: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.itemId = try r.string()
    self.purchaseToken = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.itemId)
    w.string(self.purchaseToken)
  }
}

struct PurchaseRequest: Sendable, Equatable {
  var itemId: String
  var oldItemId: String?
  var oldPurchaseToken: String?
  var replacementMode: String?
  var accountId: String?
  var profileId: String?

  init(itemId: String, oldItemId: String? = nil, oldPurchaseToken: String? = nil, replacementMode: String? = nil, accountId: String? = nil, profileId: String? = nil) {
    self.itemId = itemId
    self.oldItemId = oldItemId
    self.oldPurchaseToken = oldPurchaseToken
    self.replacementMode = replacementMode
    self.accountId = accountId
    self.profileId = profileId
  }
}

extension PurchaseRequest: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.itemId = try r.string()
    self.oldItemId = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.oldPurchaseToken = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.replacementMode = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.accountId = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.profileId = try r.optional { (r: inout NativeReader) throws in try r.string() }
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.itemId)
    try w.optional(self.oldItemId) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.oldPurchaseToken) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.replacementMode) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.accountId) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.profileId) { (w: inout NativeWriter, x) throws in w.string(x) }
  }
}

@MainActor
protocol SnDigitalGoodsSpec: NativeModule {
  func provider() throws -> String
  @concurrent func isAvailable() async throws -> Bool
  @concurrent func getDetails(itemIds: [String]) async throws -> [ItemRecord]
  @concurrent func listPurchases() async throws -> [PurchaseRecord]
  @concurrent func listPurchaseHistory() async throws -> [PurchaseRecord]
  @concurrent func consume(purchaseToken: String) async throws
  @concurrent func purchase(request: PurchaseRequest) async throws -> String
}

extension SnDigitalGoodsSpec {
  static var nativeName: String { "sn.digitalGoods" }

  static var nativeHash: String { "02bf4db079482740" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      return .string(try self.provider())
    },
    .async { a in
      return {
        return .bool(try await self.isAvailable())
      }
    },
    .async { a in
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try r.string() }
      return {
        let value = try await self.getDetails(itemIds: p0)
        var w = self.nativeWriter()
        try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
        return .bytes(w.bytes)
      }
    },
    .async { a in
      return {
        let value = try await self.listPurchases()
        var w = self.nativeWriter()
        try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
        return .bytes(w.bytes)
      }
    },
    .async { a in
      return {
        let value = try await self.listPurchaseHistory()
        var w = self.nativeWriter()
        try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
        return .bytes(w.bytes)
      }
    },
    .async { a in
      let p0 = try a.string(1)
      return {
        try await self.consume(purchaseToken: p0)
        return .void
      }
    },
    .async { a in
      var r = a.reader
      let p0 = try PurchaseRequest(reading: &r)
      return {
        return .string(try await self.purchase(request: p0))
      }
    },
    ]
  }
}
