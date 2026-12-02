// Accord du propriétaire pour scripts/mettre-en-ligne.mjs : une signature faite par l'enclave sécurisée de ce Mac, seulement avec son empreinte
// digitale. La clé privée ne sort jamais de l'enclave ; le fichier créé ici n'est qu'une référence, inutilisable ailleurs et sans le doigt.
//   swift accord-mise-en-ligne.swift creer <fichier>            crée la clé, écrit sa référence, imprime la clé publique (PEM)
//   swift accord-mise-en-ligne.swift signer <fichier> <motif>   signe l'entrée standard, imprime la signature (DER, base64)
import CryptoKit
import Foundation
import LocalAuthentication

func arreter(_ m: String) -> Never { FileHandle.standardError.write(Data((m + "\n").utf8)); exit(1) }
let a = CommandLine.arguments
guard a.count >= 3, SecureEnclave.isAvailable else { arreter("accord : enclave sécurisée absente, ou arguments manquants") }
let fichier = URL(fileURLWithPath: a[2])
do {
  if a[1] == "creer" {
    if FileManager.default.fileExists(atPath: fichier.path) { arreter("accord : \(fichier.path) existe déjà, il n'est pas remplacé") }
    // biometryCurrentSet : ni mot de passe de session, ni empreinte ajoutée après coup.
    guard let acces = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], nil) else { arreter("accord : règle d'accès refusée") }
    let cle = try SecureEnclave.P256.Signing.PrivateKey(accessControl: acces)
    try cle.dataRepresentation.write(to: fichier, options: [.withoutOverwriting])
    try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: fichier.path)
    print(cle.publicKey.pemRepresentation)
  } else if a[1] == "signer", a.count >= 4 {
    let contexte = LAContext()
    contexte.localizedReason = a[3]
    contexte.interactionNotAllowed = ProcessInfo.processInfo.environment["ACCORD_SANS_PERSONNE"] != nil
    let cle = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: try Data(contentsOf: fichier), authenticationContext: contexte)
    print(try cle.signature(for: FileHandle.standardInput.readDataToEndOfFile()).derRepresentation.base64EncodedString())
  } else { arreter("accord : creer ou signer") }
} catch { arreter("accord refusé : \(error.localizedDescription)") }
