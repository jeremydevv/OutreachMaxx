import CryptoKit
import Foundation
import LocalAuthentication
import Security

// This helper is deliberately separate from the workspace vault. It accepts
// only a scoped directory challenge, never arbitrary data to sign.
private enum Failure: Error { case unsupported, request, keychain, missing }
private typealias HardwareKey = SecureEnclave.P256.Signing.PrivateKey

private func base64URL(_ data: Data) -> String {
    data.base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}

private func directoryKey(origin: String, create: Bool) throws -> HardwareKey {
    guard SecureEnclave.isAvailable else { throw Failure.unsupported }
    let context = LAContext()
    context.interactionNotAllowed = true
    let query: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "org.outreachmaxx.desktop.directory-key.v1",
        kSecAttrAccount: origin,
        kSecAttrSynchronizable: false
    ]
    var read = query
    read[kSecUseAuthenticationContext] = context
    read[kSecReturnData] = true
    read[kSecMatchLimit] = kSecMatchLimitOne
    var item: CFTypeRef?
    let status = SecItemCopyMatching(read as CFDictionary, &item)
    if status == errSecSuccess, let wrapped = item as? Data {
        // The stored blob can only be reopened by the original Secure Enclave.
        return try HardwareKey(dataRepresentation: wrapped, authenticationContext: context)
    }
    guard status == errSecItemNotFound else { throw Failure.keychain }
    guard create else { throw Failure.missing }
    guard let access = SecAccessControlCreateWithFlags(
        nil, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, .privateKeyUsage, nil
    ) else { throw Failure.keychain }
    let key = try HardwareKey(
        compactRepresentable: false, accessControl: access, authenticationContext: context
    )
    var insert = query
    insert[kSecUseAuthenticationContext] = context
    insert[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    insert[kSecValueData] = key.dataRepresentation
    let stored = SecItemAdd(insert as CFDictionary, nil)
    if stored == errSecDuplicateItem {
        // Two Electron profiles may enroll concurrently. Always use the winner.
        return try directoryKey(origin: origin, create: false)
    }
    guard stored == errSecSuccess else { throw Failure.keychain }
    return key
}

private func run() throws -> String {
    let args = CommandLine.arguments
    guard args.count == 3, ["public", "sign"].contains(args[1]),
          ["https://dev.outreachmaxx.org", "https://outreachmaxx.org"].contains(args[2])
    else { throw Failure.request }
    let origin = args[2]
    if args[1] == "public" {
        return base64URL(try directoryKey(origin: origin, create: true).publicKey.x963Representation)
    }
    let data = FileHandle.standardInput.readData(ofLength: 128)
    guard data.count == 87, let input = String(data: data, encoding: .ascii) else {
        throw Failure.request
    }
    let fields = input.split(separator: "\n", omittingEmptySubsequences: false)
    guard fields.count == 2, fields.allSatisfy({ field in
        field.count == 43 && field.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
    }) else { throw Failure.request }
    let message = Data("OutreachMaxx directory v1\n\(origin)\npublish\n\(input)".utf8)
    let key = try directoryKey(origin: origin, create: false)
    return base64URL(try key.signature(for: message).rawRepresentation)
}

do {
    FileHandle.standardOutput.write(Data(try run().utf8))
} catch Failure.unsupported {
    exit(2)
} catch Failure.request {
    exit(3)
} catch {
    // Do not log key material or pass OS diagnostics back to renderer code.
    exit(4)
}
