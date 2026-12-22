// Release tooling only. The app and the build server receive just the public key.
// Compile and Developer ID sign this helper with a stable identifier before use.
import CryptoKit
import Foundation
import Security

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data(("ReleaseSigner: " + reason + "\n").utf8))
    exit(1)
}

let args = Array(CommandLine.arguments.dropFirst())
let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "local.flowscope.studio.release-signing",
    kSecAttrAccount as String: "stable-ed25519-v1",
    kSecAttrSynchronizable as String: false
]

func signingKey() throws -> Curve25519.Signing.PrivateKey {
    var request = query
    if args == ["create"] {
        let key = Curve25519.Signing.PrivateKey()
        request[kSecAttrLabel as String] = "FlowScope • Stable release signing"
        request[kSecValueData as String] = key.rawRepresentation
        let status = SecItemAdd(request as CFDictionary, nil)
        guard status == errSecSuccess else {fail("Key creation failed (\(status)). No key replaced.")}
        return key
    }
    request[kSecReturnData as String] = true
    var data: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &data)
    guard status == errSecSuccess, let seed = data as? Data else {fail("Keychain unavailable (\(status))")}
    return try Curve25519.Signing.PrivateKey(rawRepresentation: seed)
}

if args == ["create"] || args == ["public"] {
    print(try signingKey().publicKey.rawRepresentation.base64EncodedString())
    exit(0)
}

// Only use the verified Sparkle 2.11.0 binary. Limit input to the Mac disk
// image or update feed and never expose key material via argv, files or stdout.
guard args.count >= 3, let file = args.last, file == "appcast.xml" ||
    file.range(of: #"^FlowScope-[0-9]+\.[0-9]+\.[0-9]+-macos-arm64-notarized\.dmg$"#,
               options: .regularExpression) != nil else {fail("Expected a FlowScope release file")}
let binary = try Data(contentsOf: URL(fileURLWithPath: args[0]))
let digest = SHA256.hash(data: binary).map { String(format: "%02x", $0) }.joined()
guard digest == "43c249771bafc3aa581228abae00731a012d324691b8292860896635050be76b" else {
    fail("Unexpected sign_update binary")
}
let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
                                        attributes: [.posixPermissions: 0o700])
defer {try? FileManager.default.removeItem(at: directory)}
let tool = directory.appendingPathComponent("sign_update")
try binary.write(to: tool, options: .withoutOverwriting)
try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: tool.path)
let runner = Process(), input = Pipe()
runner.executableURL = tool
runner.standardInput = input
var parameters = ["--ed-key-file", "-"]
switch (args[1], args.count) {
case ("sign", 3): parameters += ["-p", file]
case ("verify", 3) where file == "appcast.xml": parameters += ["--verify", file]
case ("verify", 4) where file.hasSuffix(".dmg"): parameters += ["--verify", file, args[2]]
default: fail("Use sign or verify")
}
runner.arguments = parameters
let key = try signingKey()
try runner.run()
try input.fileHandleForWriting.write(contentsOf: key.rawRepresentation.base64EncodedData())
try input.fileHandleForWriting.close()
runner.waitUntilExit()
guard runner.terminationStatus == 0 else {fail("Sparkle failed to sign or verify \(file)")}
