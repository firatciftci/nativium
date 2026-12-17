import Foundation
import Nativium
import StoreKit
import UIKit

@MainActor
public func registerNativiumPurchases() {
  registerNativeModules(DigitalGoodsHost.self)
}

final class DigitalGoodsHost: SnDigitalGoodsSpec {
  private let updates: Task<Void, Never>

  init() {
    StoreKitTesting.start()
    updates = Task.detached {
      for await result in Transaction.updates {
        if case .verified(let transaction) = result, transaction.productType != .consumable {
          await transaction.finish()
        }
      }
    }
  }

  deinit {
    updates.cancel()
  }

  func provider() throws -> String { "https://apps.apple.com/billing" }

  @concurrent func isAvailable() async throws -> Bool { AppStore.canMakePayments }

  @concurrent func getDetails(itemIds: [String]) async throws -> [ItemRecord] {
    let products: [Product]
    do {
      products = try await Product.products(for: itemIds)
    } catch {
      throw DOMError.operation("error")
    }
    var records: [ItemRecord] = []
    for id in itemIds {
      guard let product = products.first(where: { $0.id == id }) else { continue }
      records.append(await record(product))
    }
    return records
  }

  @concurrent func listPurchases() async throws -> [PurchaseRecord] {
    var records: [PurchaseRecord] = []
    var seen = Set<UInt64>()
    for await result in Transaction.currentEntitlements {
      guard case .verified(let transaction) = result, seen.insert(transaction.id).inserted else { continue }
      records.append(PurchaseRecord(itemId: transaction.productID, purchaseToken: result.jwsRepresentation))
    }
    for await result in Transaction.unfinished {
      guard case .verified(let transaction) = result, transaction.productType == .consumable,
            transaction.revocationDate == nil, seen.insert(transaction.id).inserted else { continue }
      records.append(PurchaseRecord(itemId: transaction.productID, purchaseToken: result.jwsRepresentation))
    }
    return records
  }

  @concurrent func listPurchaseHistory() async throws -> [PurchaseRecord] {
    var latest: [String: (date: Date, record: PurchaseRecord)] = [:]
    var order: [String] = []
    for await result in Transaction.all {
      guard case .verified(let transaction) = result else { continue }
      if let known = latest[transaction.productID], known.date >= transaction.purchaseDate { continue }
      if latest[transaction.productID] == nil { order.append(transaction.productID) }
      latest[transaction.productID] = (
        transaction.purchaseDate,
        PurchaseRecord(itemId: transaction.productID, purchaseToken: result.jwsRepresentation)
      )
    }
    return order.compactMap { latest[$0]?.record }
  }

  @concurrent func consume(purchaseToken: String) async throws {
    guard let id = Self.transactionID(purchaseToken) else { throw DOMError.operation("itemNotOwned") }
    for await result in Transaction.unfinished {
      guard case .verified(let transaction) = result, transaction.id == id else { continue }
      await transaction.finish()
      return
    }
    throw DOMError.operation("itemNotOwned")
  }

  @concurrent func purchase(request: PurchaseRequest) async throws -> String {
    let products = (try? await Product.products(for: [request.itemId])) ?? []
    guard let product = products.first else { throw DOMError.abort("The App Store didn't find the item") }
    var options: Set<Product.PurchaseOption> = []
    if let account = request.accountId.flatMap(UUID.init(uuidString:)) {
      options.insert(.appAccountToken(account))
    }
    let result: Product.PurchaseResult
    do {
      result = try await buy(product, options: options)
    } catch StoreKitError.userCancelled {
      throw DOMError.abort("Request cancelled")
    } catch let error as DOMError {
      throw error
    } catch {
      throw DOMError.abort(error.localizedDescription)
    }
    switch result {
    case .success(let verification):
      guard case .verified(let transaction) = verification else {
        throw DOMError.abort("The App Store couldn't verify the purchase")
      }
      if transaction.productType != .consumable { await transaction.finish() }
      return verification.jwsRepresentation
    case .userCancelled:
      throw DOMError.abort("Request cancelled")
    case .pending:
      throw DOMError.abort("The purchase is waiting for approval")
    @unknown default:
      throw DOMError.abort("The App Store returned an unknown result")
    }
  }

  @MainActor private func buy(_ product: Product, options: Set<Product.PurchaseOption>) async throws -> Product.PurchaseResult {
    guard let scene = nativeWindow?.windowScene else { throw DOMError.invalidState("The app is not in front") }
    return try await product.purchase(confirmIn: scene, options: options)
  }

  nonisolated private func record(_ product: Product) async -> ItemRecord {
    var item = ItemRecord(
      itemId: product.id,
      title: product.displayName,
      description: product.description,
      kind: product.type == .autoRenewable ? .subscription : .product,
      currency: product.priceFormatStyle.currencyCode,
      value: "\(product.price)",
      subscriptionPeriod: "",
      freeTrialPeriod: "",
      introductoryCurrency: "",
      introductoryValue: "",
      introductoryPeriod: "",
      introductoryCycles: 0,
      iconURLs: []
    )
    guard let subscription = product.subscription else { return item }
    item.subscriptionPeriod = Self.duration(subscription.subscriptionPeriod)
    guard let offer = subscription.introductoryOffer, await subscription.isEligibleForIntroOffer else { return item }
    if offer.paymentMode == .freeTrial {
      item.freeTrialPeriod = Self.duration(offer.period, times: offer.periodCount)
    } else {
      item.introductoryCurrency = item.currency
      item.introductoryValue = "\(offer.price)"
      item.introductoryPeriod = Self.duration(offer.period)
      item.introductoryCycles = Double(offer.periodCount)
    }
    return item
  }

  nonisolated private static func duration(_ period: Product.SubscriptionPeriod, times: Int = 1) -> String {
    let unit = switch period.unit {
    case .day: "D"
    case .week: "W"
    case .month: "M"
    case .year: "Y"
    @unknown default: "D"
    }
    return "P\(period.value * times)\(unit)"
  }

  nonisolated private static func transactionID(_ token: String) -> UInt64? {
    let parts = token.split(separator: ".")
    guard parts.count == 3 else { return nil }
    var payload = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    payload += String(repeating: "=", count: (4 - payload.count % 4) % 4)
    guard let data = Data(base64Encoded: payload),
          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let id = object["transactionId"] as? String else { return nil }
    return UInt64(id)
  }
}
