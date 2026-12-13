import CommonCrypto
import CryptoKit
import Foundation
import Security

struct SubtleFailure: Error {
  let name: String
}

private let operationError = SubtleFailure(name: "OperationError")

@_cdecl("sn_ios_subtle")
public func snIosSubtle(
  _ op: UnsafePointer<CChar>, _ input: UnsafePointer<UInt8>?, _ length: Int,
  _ output: UnsafeMutablePointer<UnsafeMutablePointer<UInt8>?>
) -> Int {
  let args = decode(input.map { Array(UnsafeBufferPointer(start: $0, count: length)) } ?? [])
  var out: [UInt8]
  do {
    out = [0] + encode(try run(String(cString: op), args))
  } catch let failure as SubtleFailure {
    out = [1] + Array(failure.name.utf8)
  } catch {
    out = [1] + Array(operationError.name.utf8)
  }
  let buffer = malloc(out.count)!.assumingMemoryBound(to: UInt8.self)
  buffer.initialize(from: out, count: out.count)
  out.withUnsafeMutableBufferPointer { $0.update(repeating: 0) }
  output.pointee = buffer
  return out.count
}

private func decode(_ bytes: [UInt8]) -> [[UInt8]] {
  var index = 0
  func word() -> Int {
    guard index + 4 <= bytes.count else { return 0 }
    defer { index += 4 }
    return bytes[index..<index + 4].reversed().reduce(0) { $0 << 8 | Int($1) }
  }
  var out: [[UInt8]] = []
  for _ in 0..<word() {
    let size = word()
    guard index + size <= bytes.count else { break }
    out.append(Array(bytes[index..<index + size]))
    index += size
  }
  return out
}

private func encode(_ parts: [[UInt8]]) -> [UInt8] {
  func word(_ value: Int) -> [UInt8] { (0..<4).map { UInt8(truncatingIfNeeded: value >> ($0 * 8)) } }
  var out = word(parts.count)
  for part in parts { out += word(part.count) + part }
  return out
}

private func text(_ bytes: [UInt8]) -> String { String(decoding: bytes, as: UTF8.self) }

private func number(_ bytes: [UInt8]) throws -> Int {
  guard let value = Int(text(bytes)) else { throw operationError }
  return value
}

private func arg(_ args: [[UInt8]], _ index: Int) throws -> [UInt8] {
  guard index < args.count else { throw operationError }
  return args[index]
}

private enum Hash: String {
  case sha1 = "SHA-1", sha256 = "SHA-256", sha384 = "SHA-384", sha512 = "SHA-512"

  var size: Int {
    switch self {
    case .sha1: 20
    case .sha256: 32
    case .sha384: 48
    case .sha512: 64
    }
  }

  var prf: CCPseudoRandomAlgorithm {
    switch self {
    case .sha1: CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA1)
    case .sha256: CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256)
    case .sha384: CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA384)
    case .sha512: CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA512)
    }
  }

  func digest(_ data: [UInt8]) -> any Digest {
    switch self {
    case .sha1: Insecure.SHA1.hash(data: data)
    case .sha256: SHA256.hash(data: data)
    case .sha384: SHA384.hash(data: data)
    case .sha512: SHA512.hash(data: data)
    }
  }

  func hash(_ data: [UInt8]) -> [UInt8] { Array(digest(data)) }

  func hmac(_ key: [UInt8], _ data: [UInt8]) -> [UInt8] {
    let secret = SymmetricKey(data: key)
    switch self {
    case .sha1: return Array(HMAC<Insecure.SHA1>.authenticationCode(for: data, using: secret))
    case .sha256: return Array(HMAC<SHA256>.authenticationCode(for: data, using: secret))
    case .sha384: return Array(HMAC<SHA384>.authenticationCode(for: data, using: secret))
    case .sha512: return Array(HMAC<SHA512>.authenticationCode(for: data, using: secret))
    }
  }

  func hkdf(_ key: [UInt8], _ salt: [UInt8], _ info: [UInt8], _ length: Int) -> [UInt8] {
    let secret = SymmetricKey(data: key)
    let derived: SymmetricKey
    switch self {
    case .sha1:
      derived = HKDF<Insecure.SHA1>.deriveKey(inputKeyMaterial: secret, salt: salt, info: info, outputByteCount: length)
    case .sha256:
      derived = HKDF<SHA256>.deriveKey(inputKeyMaterial: secret, salt: salt, info: info, outputByteCount: length)
    case .sha384:
      derived = HKDF<SHA384>.deriveKey(inputKeyMaterial: secret, salt: salt, info: info, outputByteCount: length)
    case .sha512:
      derived = HKDF<SHA512>.deriveKey(inputKeyMaterial: secret, salt: salt, info: info, outputByteCount: length)
    }
    return derived.withUnsafeBytes { Array($0) }
  }

  var pkcs1: SecKeyAlgorithm {
    switch self {
    case .sha1: .rsaSignatureMessagePKCS1v15SHA1
    case .sha256: .rsaSignatureMessagePKCS1v15SHA256
    case .sha384: .rsaSignatureMessagePKCS1v15SHA384
    case .sha512: .rsaSignatureMessagePKCS1v15SHA512
    }
  }

  func mgf1(_ seed: [UInt8], _ length: Int) -> [UInt8] {
    var out: [UInt8] = []
    var counter: UInt32 = 0
    while out.count < length {
      out += hash(seed + withUnsafeBytes(of: counter.bigEndian, Array.init))
      counter += 1
    }
    return Array(out.prefix(length))
  }
}

private func hashArg(_ args: [[UInt8]], _ index: Int) throws -> Hash {
  guard let hash = Hash(rawValue: text(try arg(args, index))) else { throw SubtleFailure(name: "NotSupportedError") }
  return hash
}

private struct Curve: Sendable {
  let generate: @Sendable () -> [[UInt8]]
  let sign: @Sendable ([UInt8], any Digest) throws -> [UInt8]
  let verify: @Sendable ([UInt8], any Digest, [UInt8]) throws -> Bool
  let derive: @Sendable ([UInt8], [UInt8]) throws -> [UInt8]
}

private let curves: [String: Curve] = [
  "P-256": Curve(
    generate: {
      let key = P256.Signing.PrivateKey()
      return [Array(key.derRepresentation), Array(key.publicKey.derRepresentation)]
    },
    sign: { Array(try P256.Signing.PrivateKey(derRepresentation: $0).signature(for: $1).rawRepresentation) },
    verify: {
      try P256.Signing.PublicKey(derRepresentation: $0).isValidSignature(.init(rawRepresentation: $2), for: $1)
    },
    derive: { key, peer in
      try P256.KeyAgreement.PrivateKey(derRepresentation: key)
        .sharedSecretFromKeyAgreement(with: .init(derRepresentation: peer)).withUnsafeBytes { Array($0) }
    }),
  "P-384": Curve(
    generate: {
      let key = P384.Signing.PrivateKey()
      return [Array(key.derRepresentation), Array(key.publicKey.derRepresentation)]
    },
    sign: { Array(try P384.Signing.PrivateKey(derRepresentation: $0).signature(for: $1).rawRepresentation) },
    verify: {
      try P384.Signing.PublicKey(derRepresentation: $0).isValidSignature(.init(rawRepresentation: $2), for: $1)
    },
    derive: { key, peer in
      try P384.KeyAgreement.PrivateKey(derRepresentation: key)
        .sharedSecretFromKeyAgreement(with: .init(derRepresentation: peer)).withUnsafeBytes { Array($0) }
    }),
  "P-521": Curve(
    generate: {
      let key = P521.Signing.PrivateKey()
      return [Array(key.derRepresentation), Array(key.publicKey.derRepresentation)]
    },
    sign: { Array(try P521.Signing.PrivateKey(derRepresentation: $0).signature(for: $1).rawRepresentation) },
    verify: {
      try P521.Signing.PublicKey(derRepresentation: $0).isValidSignature(.init(rawRepresentation: $2), for: $1)
    },
    derive: { key, peer in
      try P521.KeyAgreement.PrivateKey(derRepresentation: key)
        .sharedSecretFromKeyAgreement(with: .init(derRepresentation: peer)).withUnsafeBytes { Array($0) }
    }),
]

private func curve(_ args: [[UInt8]], _ index: Int) throws -> Curve {
  guard let found = curves[text(try arg(args, index))] else { throw SubtleFailure(name: "NotSupportedError") }
  return found
}

private let curveOids: [[UInt8]: String] = [
  [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07]: "P-256",
  [0x2b, 0x81, 0x04, 0x00, 0x22]: "P-384",
  [0x2b, 0x81, 0x04, 0x00, 0x23]: "P-521",
]

private func curveOf(_ der: [UInt8]) throws -> Curve {
  let outer = try Der.children(try Der.read(der[...]).body)
  guard let algorithm = outer.first(where: { $0.tag == 0x30 }) else { throw operationError }
  let parts = try Der.children(algorithm.body)
  guard parts.count == 2, let name = curveOids[Array(parts[1].body)], let found = curves[name] else {
    throw operationError
  }
  return found
}

private func cbc(_ operation: Int, _ key: [UInt8], _ iv: [UInt8], _ data: [UInt8]) throws -> [UInt8] {
  let block = kCCBlockSizeAES128
  guard iv.count == block, operation == kCCEncrypt || (!data.isEmpty && data.count % block == 0) else {
    throw operationError
  }
  let input = operation == kCCEncrypt ? data + [UInt8](repeating: UInt8(block - data.count % block), count: block - data.count % block) : data
  var out = [UInt8](repeating: 0, count: input.count)
  var moved = 0
  let status = CCCrypt(
    CCOperation(operation), CCAlgorithm(kCCAlgorithmAES), CCOptions(0), key, key.count, iv, input, input.count, &out,
    out.count, &moved)
  guard status == kCCSuccess, moved == input.count else { throw operationError }
  if operation == kCCEncrypt { return out }
  let pad = Int(out[out.count - 1])
  var bad = pad == 0 || pad > block ? 1 : 0
  for index in 0..<block {
    let isPadding = index < pad ? 1 : 0
    bad |= isPadding & (out[out.count - 1 - index] != UInt8(truncatingIfNeeded: pad) ? 1 : 0)
  }
  guard bad == 0 else { throw operationError }
  return Array(out.prefix(out.count - pad))
}

private func ctr(_ key: [UInt8], _ counter: [UInt8], _ data: [UInt8]) throws -> [UInt8] {
  guard counter.count == kCCBlockSizeAES128 else { throw operationError }
  var cryptor: CCCryptorRef?
  guard
    CCCryptorCreateWithMode(
      CCOperation(kCCEncrypt), CCMode(kCCModeCTR), CCAlgorithm(kCCAlgorithmAES), CCPadding(ccNoPadding), counter, key,
      key.count, nil, 0, 0, CCModeOptions(kCCModeOptionCTR_BE), &cryptor) == kCCSuccess, let cryptor
  else { throw operationError }
  defer { CCCryptorRelease(cryptor) }
  var out = [UInt8](repeating: 0, count: data.count)
  var moved = 0
  guard CCCryptorUpdate(cryptor, data, data.count, &out, out.count, &moved) == kCCSuccess else { throw operationError }
  return out
}

private func gcmSeal(_ key: [UInt8], _ iv: [UInt8], _ ad: [UInt8], _ data: [UInt8]) throws -> [UInt8] {
  let box = try AES.GCM.seal(data, using: SymmetricKey(data: key), nonce: AES.GCM.Nonce(data: iv), authenticating: ad)
  return Array(box.ciphertext) + Array(box.tag)
}

private func gcmOpen(_ key: [UInt8], _ iv: [UInt8], _ ad: [UInt8], _ data: [UInt8]) throws -> [UInt8] {
  guard data.count >= 16 else { throw operationError }
  let box = try AES.GCM.SealedBox(
    nonce: AES.GCM.Nonce(data: iv), ciphertext: data.prefix(data.count - 16), tag: data.suffix(16))
  return Array(try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: ad))
}

private func wrap(_ key: [UInt8], _ data: [UInt8]) throws -> [UInt8] {
  let algorithm = CCWrappingAlgorithm(kCCWRAPAES)
  var length = CCSymmetricWrappedSize(algorithm, data.count)
  var out = [UInt8](repeating: 0, count: length)
  guard
    CCSymmetricKeyWrap(algorithm, CCrfc3394_iv, CCrfc3394_ivLen, key, key.count, data, data.count, &out, &length)
      == kCCSuccess
  else { throw operationError }
  return Array(out.prefix(length))
}

private func unwrap(_ key: [UInt8], _ data: [UInt8]) throws -> [UInt8] {
  let algorithm = CCWrappingAlgorithm(kCCWRAPAES)
  guard data.count >= 24, data.count % 8 == 0 else { throw operationError }
  var length = CCSymmetricUnwrappedSize(algorithm, data.count)
  var out = [UInt8](repeating: 0, count: length)
  guard
    CCSymmetricKeyUnwrap(algorithm, CCrfc3394_iv, CCrfc3394_ivLen, key, key.count, data, data.count, &out, &length)
      == kCCSuccess
  else { throw operationError }
  return Array(out.prefix(length))
}

private func pbkdf2(_ hash: Hash, _ password: [UInt8], _ salt: [UInt8], _ iterations: Int, _ length: Int) throws
  -> [UInt8]
{
  guard length > 0 else { return [] }
  guard iterations > 0, iterations <= Int(UInt32.max) else { throw operationError }
  var out = [UInt8](repeating: 0, count: length)
  let secret = password.map { CChar(bitPattern: $0) } + [0]
  let status = CCKeyDerivationPBKDF(
    CCPBKDFAlgorithm(kCCPBKDF2), secret, password.count, salt + [0], salt.count, hash.prf, UInt32(iterations), &out,
    out.count)
  guard status == kCCSuccess else { throw operationError }
  return out
}

private struct Der {
  let tag: UInt8
  let body: ArraySlice<UInt8>
  let end: Int

  static func read(_ bytes: ArraySlice<UInt8>) throws -> Der {
    var index = bytes.startIndex
    guard index + 2 <= bytes.endIndex else { throw operationError }
    let tag = bytes[index]
    var length = Int(bytes[index + 1])
    index += 2
    if length & 0x80 != 0 {
      let count = length & 0x7f
      guard count > 0, count <= 4, index + count <= bytes.endIndex else { throw operationError }
      length = bytes[index..<index + count].reduce(0) { $0 << 8 | Int($1) }
      index += count
    }
    guard index + length <= bytes.endIndex else { throw operationError }
    return Der(tag: tag, body: bytes[index..<index + length], end: index + length)
  }

  static func children(_ bytes: ArraySlice<UInt8>) throws -> [Der] {
    var out: [Der] = []
    var rest = bytes
    while !rest.isEmpty {
      let child = try read(rest)
      out.append(child)
      rest = bytes[child.end...]
    }
    return out
  }

  static func encode(_ tag: UInt8, _ body: [UInt8]) -> [UInt8] {
    if body.count < 0x80 { return [tag, UInt8(body.count)] + body }
    var size: [UInt8] = []
    var length = body.count
    while length > 0 {
      size.insert(UInt8(length & 0xff), at: 0)
      length >>= 8
    }
    return [tag, 0x80 | UInt8(size.count)] + size + body
  }
}

private let rsaAlgorithm: [UInt8] = Der.encode(
  0x30, [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00])

private func rsaKey(_ der: [UInt8], isPrivate: Bool) throws -> (key: SecKey, bits: Int) {
  let outer = try Der.children(try Der.read(der[...]).body)
  let pkcs1: [UInt8]
  if isPrivate {
    guard outer.count >= 3, outer[2].tag == 0x04 else { throw operationError }
    pkcs1 = Array(outer[2].body)
  } else {
    guard outer.count == 2, outer[1].tag == 0x03, !outer[1].body.isEmpty else { throw operationError }
    pkcs1 = Array(outer[1].body.dropFirst())
  }
  let fields = try Der.children(try Der.read(pkcs1[...]).body)
  guard fields.count >= (isPrivate ? 2 : 1) else { throw operationError }
  let modulus = fields[isPrivate ? 1 : 0].body.drop { $0 == 0 }
  guard let first = modulus.first else { throw operationError }
  let bits = (modulus.count - 1) * 8 + (8 - first.leadingZeroBitCount)
  let attributes: [CFString: Any] = [
    kSecAttrKeyType: kSecAttrKeyTypeRSA,
    kSecAttrKeyClass: isPrivate ? kSecAttrKeyClassPrivate : kSecAttrKeyClassPublic,
  ]
  guard let key = SecKeyCreateWithData(Data(pkcs1) as CFData, attributes as CFDictionary, nil) else {
    throw SubtleFailure(name: "DataError")
  }
  return (key, bits)
}

private func external(_ key: SecKey) throws -> [UInt8] {
  guard let data = SecKeyCopyExternalRepresentation(key, nil) as Data? else { throw operationError }
  return Array(data)
}

private func rsaGenerate(_ bits: Int, _ exponent: [UInt8]) throws -> [[UInt8]] {
  guard exponent.drop(while: { $0 == 0 }) == [1, 0, 1] else { throw operationError }
  let attributes: [CFString: Any] = [kSecAttrKeyType: kSecAttrKeyTypeRSA, kSecAttrKeySizeInBits: bits]
  guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, nil), let pub = SecKeyCopyPublicKey(key) else {
    throw operationError
  }
  let pkcs8 = Der.encode(0x30, [0x02, 0x01, 0x00] + rsaAlgorithm + Der.encode(0x04, try external(key)))
  let spki = Der.encode(0x30, rsaAlgorithm + Der.encode(0x03, [0] + (try external(pub))))
  return [pkcs8, spki]
}

private func raw(_ key: SecKey, _ data: [UInt8], isPrivate: Bool) throws -> [UInt8] {
  let result =
    isPrivate
    ? SecKeyCreateSignature(key, .rsaSignatureRaw, Data(data) as CFData, nil)
    : SecKeyCreateEncryptedData(key, .rsaEncryptionRaw, Data(data) as CFData, nil)
  guard let out = result as Data? else { throw operationError }
  return Array(out)
}

private func bytesFor(_ bits: Int) -> Int { (bits + 7) / 8 }

private func padded(_ data: [UInt8], _ size: Int) -> [UInt8] {
  data.count >= size ? data : [UInt8](repeating: 0, count: size - data.count) + data
}

private func pssEncode(_ hash: Hash, _ message: [UInt8], _ saltLength: Int, _ emBits: Int) throws -> [UInt8] {
  let emLength = bytesFor(emBits)
  guard emLength >= hash.size + saltLength + 2 else { throw operationError }
  var salt = [UInt8](repeating: 0, count: saltLength)
  guard SecRandomCopyBytes(kSecRandomDefault, saltLength, &salt) == errSecSuccess else { throw operationError }
  let h = hash.hash([UInt8](repeating: 0, count: 8) + hash.hash(message) + salt)
  let db = [UInt8](repeating: 0, count: emLength - saltLength - hash.size - 2) + [1] + salt
  var masked = zip(db, hash.mgf1(h, db.count)).map { $0 ^ $1 }
  masked[0] &= UInt8(0xff >> (8 * emLength - emBits))
  return masked + h + [0xbc]
}

private func pssVerify(_ hash: Hash, _ message: [UInt8], _ saltLength: Int, _ em: [UInt8], _ emBits: Int) -> Bool {
  let emLength = bytesFor(emBits)
  guard em.count == emLength, emLength >= hash.size + saltLength + 2, em.last == 0xbc else { return false }
  let masked = Array(em.prefix(emLength - hash.size - 1))
  let h = Array(em[masked.count..<emLength - 1])
  let topBits = 8 * emLength - emBits
  guard topBits == 0 || masked[0] >> (8 - topBits) == 0 else { return false }
  var db = zip(masked, hash.mgf1(h, masked.count)).map { $0 ^ $1 }
  db[0] &= UInt8(0xff >> topBits)
  let zeros = emLength - hash.size - saltLength - 2
  guard db.prefix(zeros).allSatisfy({ $0 == 0 }), db[zeros] == 1 else { return false }
  let salt = Array(db.suffix(saltLength))
  return hash.hash([UInt8](repeating: 0, count: 8) + hash.hash(message) + salt) == h
}

private func pssSign(_ hash: Hash, _ der: [UInt8], _ saltLength: Int, _ data: [UInt8]) throws -> [UInt8] {
  let (key, bits) = try rsaKey(der, isPrivate: true)
  let em = try pssEncode(hash, data, saltLength, bits - 1)
  return padded(try raw(key, padded(em, bytesFor(bits)), isPrivate: true), bytesFor(bits))
}

private func pssCheck(_ hash: Hash, _ der: [UInt8], _ saltLength: Int, _ data: [UInt8], _ signature: [UInt8]) throws
  -> Bool
{
  let (key, bits) = try rsaKey(der, isPrivate: false)
  guard signature.count == bytesFor(bits), let m = try? raw(key, signature, isPrivate: false) else { return false }
  let full = padded(m, bytesFor(bits))
  let emLength = bytesFor(bits - 1)
  guard full.prefix(full.count - emLength).allSatisfy({ $0 == 0 }) else { return false }
  return pssVerify(hash, data, saltLength, Array(full.suffix(emLength)), bits - 1)
}

private func oaepEncrypt(_ hash: Hash, _ der: [UInt8], _ label: [UInt8], _ data: [UInt8]) throws -> [UInt8] {
  let (key, bits) = try rsaKey(der, isPrivate: false)
  let k = bytesFor(bits)
  guard data.count <= k - 2 * hash.size - 2 else { throw operationError }
  let db = hash.hash(label) + [UInt8](repeating: 0, count: k - data.count - 2 * hash.size - 2) + [1] + data
  var seed = [UInt8](repeating: 0, count: hash.size)
  guard SecRandomCopyBytes(kSecRandomDefault, seed.count, &seed) == errSecSuccess else { throw operationError }
  let maskedDb = zip(db, hash.mgf1(seed, db.count)).map { $0 ^ $1 }
  let maskedSeed = zip(seed, hash.mgf1(maskedDb, seed.count)).map { $0 ^ $1 }
  return padded(try raw(key, [0] + maskedSeed + maskedDb, isPrivate: false), k)
}

private func oaepDecrypt(_ hash: Hash, _ der: [UInt8], _ label: [UInt8], _ data: [UInt8]) throws -> [UInt8] {
  let (key, bits) = try rsaKey(der, isPrivate: true)
  let k = bytesFor(bits)
  guard data.count == k, k >= 2 * hash.size + 2 else { throw operationError }
  let em = padded(try raw(key, data, isPrivate: true), k)
  let maskedSeed = Array(em[1...hash.size])
  let maskedDb = Array(em[(hash.size + 1)...])
  let seed = zip(maskedSeed, hash.mgf1(maskedDb, hash.size)).map { $0 ^ $1 }
  let db = zip(maskedDb, hash.mgf1(seed, maskedDb.count)).map { $0 ^ $1 }
  var bad = em[0]
  for (left, right) in zip(db.prefix(hash.size), hash.hash(label)) { bad |= left ^ right }
  var found = 0
  var separator = 0
  for index in hash.size..<db.count {
    let isOne = db[index] == 1 ? 1 : 0
    let isZero = db[index] == 0 ? 1 : 0
    let isFirst = isOne & (1 - found)
    separator |= isFirst * index
    bad |= UInt8((1 - found) & (1 - isOne) & (1 - isZero))
    found |= isOne
  }
  guard bad == 0, found == 1 else { throw operationError }
  return Array(db[(separator + 1)...])
}

private func boolean(_ value: Bool) -> [[UInt8]] { [[value ? 1 : 0]] }

private func sealKey() throws -> [[UInt8]] {
  let lookup: [CFString: Any] = [
    kSecClass: kSecClassGenericPassword, kSecAttrService: "nativium.crypto", kSecAttrAccount: "seal",
    kSecReturnData: true,
  ]
  var item: CFTypeRef?
  if SecItemCopyMatching(lookup as CFDictionary, &item) == errSecSuccess, let data = item as? Data, data.count == 32 {
    return [Array(data)]
  }
  var key = [UInt8](repeating: 0, count: 32)
  guard SecRandomCopyBytes(kSecRandomDefault, key.count, &key) == errSecSuccess else { throw operationError }
  let add: [CFString: Any] = [
    kSecClass: kSecClassGenericPassword, kSecAttrService: "nativium.crypto", kSecAttrAccount: "seal",
    kSecValueData: Data(key), kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
  ]
  guard SecItemAdd(add as CFDictionary, nil) == errSecSuccess else { throw operationError }
  return [key]
}

private func run(_ op: String, _ a: [[UInt8]]) throws -> [[UInt8]] {
  switch op {
  case "seal-key":
    return try sealKey()
  case "digest":
    return [try hashArg(a, 0).hash(try arg(a, 1))]
  case "hmac":
    return [try hashArg(a, 0).hmac(try arg(a, 1), try arg(a, 2))]
  case "pbkdf2":
    return [try pbkdf2(try hashArg(a, 0), try arg(a, 1), try arg(a, 2), try number(try arg(a, 3)), try number(try arg(a, 4)))]
  case "hkdf":
    let length = try number(try arg(a, 4))
    return [length == 0 ? [] : try hashArg(a, 0).hkdf(try arg(a, 1), try arg(a, 2), try arg(a, 3), length)]
  case "aes-cbc-encrypt":
    return [try cbc(kCCEncrypt, try arg(a, 0), try arg(a, 1), try arg(a, 2))]
  case "aes-cbc-decrypt":
    return [try cbc(kCCDecrypt, try arg(a, 0), try arg(a, 1), try arg(a, 2))]
  case "aes-ctr":
    return [try ctr(try arg(a, 0), try arg(a, 1), try arg(a, 2))]
  case "aes-gcm-encrypt":
    do { return [try gcmSeal(try arg(a, 0), try arg(a, 1), try arg(a, 2), try arg(a, 3))] } catch { throw operationError }
  case "aes-gcm-decrypt":
    do { return [try gcmOpen(try arg(a, 0), try arg(a, 1), try arg(a, 2), try arg(a, 3))] } catch { throw operationError }
  case "aes-kw-wrap":
    return [try wrap(try arg(a, 0), try arg(a, 1))]
  case "aes-kw-unwrap":
    return [try unwrap(try arg(a, 0), try arg(a, 1))]
  case "ec-generate":
    return try curve(a, 0).generate()
  case "ecdsa-sign":
    let hash = try hashArg(a, 0)
    let data = try arg(a, 2)
    do { return [try curveOf(try arg(a, 1)).sign(try arg(a, 1), hash.digest(data))] } catch { throw operationError }
  case "ecdsa-verify":
    let hash = try hashArg(a, 0)
    let data = try arg(a, 2)
    return boolean((try? curveOf(try arg(a, 1)).verify(try arg(a, 1), hash.digest(data), try arg(a, 3))) ?? false)
  case "ecdh":
    do { return [try curveOf(try arg(a, 0)).derive(try arg(a, 0), try arg(a, 1))] } catch { throw operationError }
  case "rsa-generate":
    return try rsaGenerate(try number(try arg(a, 0)), try arg(a, 1))
  case "rsassa-sign":
    let (key, _) = try rsaKey(try arg(a, 1), isPrivate: true)
    guard let out = SecKeyCreateSignature(key, try hashArg(a, 0).pkcs1, Data(try arg(a, 2)) as CFData, nil) as Data?
    else { throw operationError }
    return [Array(out)]
  case "rsassa-verify":
    let (key, _) = try rsaKey(try arg(a, 1), isPrivate: false)
    return boolean(
      SecKeyVerifySignature(
        key, try hashArg(a, 0).pkcs1, Data(try arg(a, 2)) as CFData, Data(try arg(a, 3)) as CFData, nil))
  case "rsa-pss-sign":
    return [try pssSign(try hashArg(a, 0), try arg(a, 1), try number(try arg(a, 2)), try arg(a, 3))]
  case "rsa-pss-verify":
    return boolean(try pssCheck(try hashArg(a, 0), try arg(a, 1), try number(try arg(a, 2)), try arg(a, 3), try arg(a, 4)))
  case "rsa-oaep-encrypt":
    return [try oaepEncrypt(try hashArg(a, 0), try arg(a, 1), try arg(a, 2), try arg(a, 3))]
  case "rsa-oaep-decrypt":
    return [try oaepDecrypt(try hashArg(a, 0), try arg(a, 1), try arg(a, 2), try arg(a, 3))]
  default:
    throw SubtleFailure(name: "NotSupportedError:\(op)")
  }
}
