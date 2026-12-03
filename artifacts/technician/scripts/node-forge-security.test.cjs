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
  assert.equal(cliRequire("node-forge/package.json").version, "1.4.4");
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

test("GHSA-w73w-hhm4-q25p: rejects unsupported RSA versions and extra primes", () => {
  const invalidKeys = [
    (key) => { key.value[0].value = "\x01"; },
    (key) => { key.value.push(sequence([])); },
  ];
  for (const mutate of invalidKeys) {
    const key = pki.privateKeyToAsn1(privateKey);
    mutate(key);
    assert.throws(() => pki.privateKeyFromAsn1(key), /Only two-prime RSAPrivateKey version 0 is supported/);
    const pem = forge.pem.encode({
      type: "RSA PRIVATE KEY",
      body: asn1.toDer(key).getBytes(),
    });
    assert.throws(() => pki.privateKeyFromPem(pem), /Only two-prime RSAPrivateKey version 0 is supported/);
    assert.throws(() => pki.privateKeyFromAsn1(pki.wrapRsaPrivateKey(key)),
      /Only two-prime RSAPrivateKey version 0 is supported/);
  }
  assert.equal(pki.privateKeyFromPem(pki.privateKeyToPem(privateKey)).n.equals(privateKey.n), true);
});

test("GHSA-6889-vf6x-f3g5: rejects Ed25519 signatures forged with the identity key", () => {
  const identity = Buffer.alloc(32);
  identity[0] = 1;
  const signature = Buffer.concat([identity, Buffer.alloc(32)]);
  assert.equal(forge.ed25519.verify({
    message: "admin=true", encoding: "utf8", signature, publicKey: identity,
  }), false);
  const keys = forge.ed25519.generateKeyPair();
  const valid = forge.ed25519.sign({
    message: "valid message", encoding: "utf8", privateKey: keys.privateKey,
  });
  assert.equal(forge.ed25519.verify({
    message: "valid message", encoding: "utf8", signature: valid, publicKey: keys.publicKey,
  }), true);
});

function tlsClient(errors) {
  return forge.tls.createConnection({
    server: false,
    tlsDataReady(c) { c.tlsData.getBytes(); },
    dataReady(c) { c.data.getBytes(); },
    closed() {},
    error(c, error) { errors.push(error.message); },
  });
}

test("GHSA-j8rw-jp99-435v: ignores handshakes with no session without crashing", () => {
  const hello = forge.util.hexToBytes("160301000402000000");
  for (const state of ["before handshake", "after close", "after close_notify"]) {
    const errors = [];
    const client = tlsClient(errors);
    if (state !== "before handshake") {
      client.handshake();
      if (state === "after close") client.close();
      else client.process(forge.util.hexToBytes("15030100020100"));
    }
    assert.doesNotThrow(() => client.process(hello), state);
    assert.deepEqual(errors, [], state);
  }
});

test("GHSA-w4xr-hqv8-ch44: rejects unoffered TLS compression through the error callback", () => {
  for (const method of [1, 255]) {
    const errors = [];
    const client = tlsClient(errors);
    client.handshake();
    // TLS 1.0 ServerHello: version, random, empty session, RSA/AES suite, compression.
    const body = "0301" + "00".repeat(32) + "00" + "002f" + method.toString(16).padStart(2, "0");
    const handshake = "02" + (body.length / 2).toString(16).padStart(6, "0") + body;
    const record = "160301" + (handshake.length / 2).toString(16).padStart(4, "0") + handshake;
    assert.doesNotThrow(() => client.process(forge.util.hexToBytes(record)));
    assert.deepEqual(errors, ["Unsupported compression method."]);
    assert.equal(client.fail, true);
  }
});

test("GHSA-6cv4-p8m7-4r25: HTTP headers and cookies trim long whitespace promptly", () => {
  const { spawnSync } = require("node:child_process");
  const result = spawnSync(process.execPath, ["-e", `
    const assert = require("node:assert/strict");
    const forge = require(${JSON.stringify(cliRequire.resolve("node-forge"))});
    require(${JSON.stringify(cliRequire.resolve("node-forge/lib/http"))});
    const whitespace = "\\t ".repeat(256 * 1024);
    const response = forge.http.createResponse();
    assert.equal(response.readHeader(forge.util.createBuffer(
      "HTTP/1.1 200 OK\\r\\nX-Test: a" + whitespace + "b" + whitespace +
      "\\r\\nSet-Cookie: a=b" + whitespace + "c; path=/\\r\\n\\r\\n"
    )), true);
    assert.equal(response.getField("X-Test"), "a" + whitespace + "b");
    assert.equal(response.getCookies()[0].value, "b" + whitespace + "c");
  `], { timeout: 5000, encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});