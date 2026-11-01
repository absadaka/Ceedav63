const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { test } = require("node:test");

// Exercise the dependency actually used by Expo, not a separate test-only copy.
const cliRequire = createRequire(require.resolve("@expo/cli/package.json"));
const certificateRequire = createRequire(
  cliRequire.resolve("@expo/code-signing-certificates"),
);
const forge = cliRequire("node-forge");
const { asn1, pki, md } = forge;
const { publicKey, privateKey } = pki.rsa.generateKeyPair({ bits: 1024, e: 3 });
const digest = md.sha256.create().update("dependency security regression").digest().getBytes();

const sequence = (values) =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, values);
const oid = () =>
  asn1.create(
    asn1.Class.UNIVERSAL,
    asn1.Type.OID,
    false,
    asn1.oidToDer(pki.oids.sha256).getBytes(),
  );
const nullParameter = () =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, "");
const octets = (value) =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, value);

function signatureFor(algorithmChildren, extraOuterChildren = []) {
  const info = sequence([
    sequence(algorithmChildren),
    octets(digest),
    ...extraOuterChildren,
  ]);
  // Sign attacker-shaped DigestInfo with valid PKCS#1 padding so the regression
  // specifically tests ASN.1 validation, rather than failing on bad padding.
  return pki.rsa.encrypt(asn1.toDer(info).getBytes(), privateKey, 0x01);
}

test("Expo CLI and certificate signing resolve the same upstream-fixed forge", () => {
  assert.equal(certificateRequire.resolve("node-forge"), cliRequire.resolve("node-forge"));
  assert.equal(cliRequire("node-forge/package.json").version, "1.4.2");
});

test("accepts valid SHA-256 DigestInfo with NULL parameters", () => {
  assert.equal(publicKey.verify(digest, signatureFor([oid(), nullParameter()])), true);
});

test("accepts valid SHA-256 DigestInfo with omitted optional parameters", () => {
  assert.equal(publicKey.verify(digest, signatureFor([oid()])), true);
});

test("GHSA-86w9-cpqp-85rv: rejects garbage after OID and NULL", () => {
  assert.throws(
    () => publicKey.verify(digest, signatureFor([oid(), nullParameter(), octets("\x88".repeat(32))])),
    /does not contain a valid RSASSA-PKCS1-v1_5 DigestInfo/,
  );
});

test("GHSA-86w9-cpqp-85rv: rejects garbage when optional NULL is absent", () => {
  assert.throws(
    () => publicKey.verify(digest, signatureFor([oid(), octets("\x88".repeat(32))])),
    /does not contain a valid RSASSA-PKCS1-v1_5 DigestInfo/,
  );
});

test("still rejects unconsumed outer DigestInfo elements", () => {
  assert.throws(
    () => publicKey.verify(digest, signatureFor([oid(), nullParameter()], [octets("garbage")])),
    /does not contain a valid RSASSA-PKCS1-v1_5 DigestInfo/,
  );
});

test("normal RSA signing and verification remain compatible", () => {
  const message = md.sha256.create().update("Expo signing compatibility");
  const signature = privateKey.sign(message);
  assert.equal(publicKey.verify(message.digest().getBytes(), signature), true);
  const otherMessage = md.sha256.create().update("a different message");
  assert.equal(publicKey.verify(otherMessage.digest().getBytes(), signature), false);
});