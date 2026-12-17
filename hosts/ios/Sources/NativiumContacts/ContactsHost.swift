import Contacts
import ContactsUI
import Nativium
import UIKit

@MainActor
public func registerNativiumContacts() {
  registerNativeModules(ContactsHost.self)
}

final class ContactsHost: SnContactsSpec {
  private var active: (controller: CNContactPickerViewController, delegate: ContactsPickerDelegate, finish: ([ContactRecord]?) -> Void)?

  @MainActor func select(request: ContactsRequest) async throws -> [ContactRecord]? {
    guard let presenter = nativePresenter else { return nil }
    let controller = CNContactPickerViewController()
    controller.displayedPropertyKeys = [
      request.hasEmails ? CNContactEmailAddressesKey : nil,
      request.hasNumbers ? CNContactPhoneNumbersKey : nil,
      request.hasAddresses ? CNContactPostalAddressesKey : nil,
    ].compactMap { $0 }
    return await withCheckedContinuation { continuation in
      let finish: ([ContactRecord]?) -> Void = { [weak self, weak controller] records in
        guard let self, let active = self.active, active.controller === controller else { return }
        self.active = nil
        continuation.resume(returning: records)
      }
      let delegate =
        request.isMultiple
        ? MultipleContactsPicker { finish($0.map { Self.record($0, request) }) }
        : SingleContactPicker { finish($0.map { [Self.record($0, request)] } ?? []) }
      controller.delegate = delegate
      active = (controller, delegate, finish)
      presenter.present(controller, animated: !UIAccessibility.isReduceMotionEnabled)
    }
  }

  @MainActor func complete(contacts: [ContactRecord]?) throws -> Bool {
    guard let (controller, _, finish) = active else { return false }
    controller.dismiss(animated: false) { finish(contacts ?? []) }
    return true
  }

  private static func record(_ contact: CNContact, _ request: ContactsRequest) -> ContactRecord {
    var name: [String] = []
    if request.hasNames {
      let keys = [CNContactFormatter.descriptorForRequiredKeys(for: .fullName)]
      let formatted = contact.areKeysAvailable(keys) ? CNContactFormatter.string(from: contact, style: .fullName) : nil
      let organization = contact.isKeyAvailable(CNContactOrganizationNameKey) ? contact.organizationName : ""
      name = [formatted ?? organization]
    }
    let emails =
      request.hasEmails && contact.isKeyAvailable(CNContactEmailAddressesKey)
      ? contact.emailAddresses.map { String($0.value) } : []
    let numbers =
      request.hasNumbers && contact.isKeyAvailable(CNContactPhoneNumbersKey)
      ? contact.phoneNumbers.map(\.value.stringValue) : []
    let addresses =
      request.hasAddresses && contact.isKeyAvailable(CNContactPostalAddressesKey)
      ? contact.postalAddresses.map { address(of: $0.value) } : []
    var icons: [BlobRef] = []
    if request.hasIcons, contact.isKeyAvailable(CNContactThumbnailImageDataKey),
      let data = contact.thumbnailImageData, let png = UIImage(data: data)?.pngData()
    {
      icons = [BlobRef(type: "image/png", data: png)]
    }
    return ContactRecord(name: name, email: emails, tel: numbers, address: addresses, icon: icons)
  }

  private static func address(of postal: CNPostalAddress) -> ContactAddressRecord {
    ContactAddressRecord(
      city: postal.city, country: postal.isoCountryCode.isEmpty ? postal.country : postal.isoCountryCode.uppercased(),
      dependentLocality: postal.subLocality, organization: "", phone: "", postalCode: postal.postalCode, recipient: "",
      region: postal.state, sortingCode: "",
      addressLine: postal.street.split(whereSeparator: \.isNewline).map(String.init))
  }
}

class ContactsPickerDelegate: NSObject, CNContactPickerDelegate {
  let cancel: () -> Void

  init(cancel: @escaping () -> Void) {
    self.cancel = cancel
  }

  func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
    cancel()
  }
}

final class SingleContactPicker: ContactsPickerDelegate {
  private let done: (CNContact?) -> Void

  init(done: @escaping (CNContact?) -> Void) {
    self.done = done
    super.init { done(nil) }
  }

  func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
    done(contact)
  }
}

final class MultipleContactsPicker: ContactsPickerDelegate {
  private let done: ([CNContact]) -> Void

  init(done: @escaping ([CNContact]) -> Void) {
    self.done = done
    super.init { done([]) }
  }

  func contactPicker(_ picker: CNContactPickerViewController, didSelect contacts: [CNContact]) {
    done(contacts)
  }
}
