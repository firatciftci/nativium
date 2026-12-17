// Generated from contacts.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

struct ContactAddressRecord: Sendable, Equatable {
  var city: String
  var country: String
  var dependentLocality: String
  var organization: String
  var phone: String
  var postalCode: String
  var recipient: String
  var region: String
  var sortingCode: String
  var addressLine: [String]

  init(city: String, country: String, dependentLocality: String, organization: String, phone: String, postalCode: String, recipient: String, region: String, sortingCode: String, addressLine: [String]) {
    self.city = city
    self.country = country
    self.dependentLocality = dependentLocality
    self.organization = organization
    self.phone = phone
    self.postalCode = postalCode
    self.recipient = recipient
    self.region = region
    self.sortingCode = sortingCode
    self.addressLine = addressLine
  }
}

extension ContactAddressRecord: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.city = try r.string()
    self.country = try r.string()
    self.dependentLocality = try r.string()
    self.organization = try r.string()
    self.phone = try r.string()
    self.postalCode = try r.string()
    self.recipient = try r.string()
    self.region = try r.string()
    self.sortingCode = try r.string()
    self.addressLine = try r.array { (r: inout NativeReader) throws in try r.string() }
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.city)
    w.string(self.country)
    w.string(self.dependentLocality)
    w.string(self.organization)
    w.string(self.phone)
    w.string(self.postalCode)
    w.string(self.recipient)
    w.string(self.region)
    w.string(self.sortingCode)
    try w.array(self.addressLine) { (w: inout NativeWriter, x) throws in w.string(x) }
  }
}

struct ContactRecord: Sendable, Equatable {
  var name: [String]
  var email: [String]
  var tel: [String]
  var address: [ContactAddressRecord]
  var icon: [BlobRef]

  init(name: [String], email: [String], tel: [String], address: [ContactAddressRecord], icon: [BlobRef]) {
    self.name = name
    self.email = email
    self.tel = tel
    self.address = address
    self.icon = icon
  }
}

extension ContactRecord: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.name = try r.array { (r: inout NativeReader) throws in try r.string() }
    self.email = try r.array { (r: inout NativeReader) throws in try r.string() }
    self.tel = try r.array { (r: inout NativeReader) throws in try r.string() }
    self.address = try r.array { (r: inout NativeReader) throws in try ContactAddressRecord(reading: &r) }
    self.icon = try r.array { (r: inout NativeReader) throws in try r.blob() }
  }

  func write(to w: inout NativeWriter) throws {
    try w.array(self.name) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.array(self.email) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.array(self.tel) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.array(self.address) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
    try w.array(self.icon) { (w: inout NativeWriter, x) throws in w.blob(x) }
  }
}

struct ContactsRequest: Sendable, Equatable {
  var isMultiple: Bool
  var hasNames: Bool
  var hasEmails: Bool
  var hasNumbers: Bool
  var hasAddresses: Bool
  var hasIcons: Bool

  init(isMultiple: Bool, hasNames: Bool, hasEmails: Bool, hasNumbers: Bool, hasAddresses: Bool, hasIcons: Bool) {
    self.isMultiple = isMultiple
    self.hasNames = hasNames
    self.hasEmails = hasEmails
    self.hasNumbers = hasNumbers
    self.hasAddresses = hasAddresses
    self.hasIcons = hasIcons
  }
}

extension ContactsRequest: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.isMultiple = try r.bool()
    self.hasNames = try r.bool()
    self.hasEmails = try r.bool()
    self.hasNumbers = try r.bool()
    self.hasAddresses = try r.bool()
    self.hasIcons = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.bool(self.isMultiple)
    w.bool(self.hasNames)
    w.bool(self.hasEmails)
    w.bool(self.hasNumbers)
    w.bool(self.hasAddresses)
    w.bool(self.hasIcons)
  }
}

@MainActor
protocol SnContactsSpec: NativeModule {
  @concurrent func select(request: ContactsRequest) async throws -> [ContactRecord]?
  func complete(contacts: [ContactRecord]?) throws -> Bool
}

extension SnContactsSpec {
  static var nativeName: String { "sn.contacts" }

  static var nativeHash: String { "fb9cb43373d0b277" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      var r = a.reader
      let p0 = try ContactsRequest(reading: &r)
      return {
        let value = try await self.select(request: p0)
        var w = self.nativeWriter()
        try w.optional(value) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in try x.write(to: &w) } }
        return .bytes(w.bytes)
      }
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.optional { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try ContactRecord(reading: &r) } }
      return .bool(try self.complete(contacts: p0))
    },
    ]
  }
}
