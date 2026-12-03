const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const root = path.resolve(__dirname, "../..");
const mobileRequire = createRequire(path.join(root, "artifacts/technician/package.json"));
const cliRequire = createRequire(mobileRequire.resolve("@expo/cli/package.json"));
const tar = cliRequire("tar");

test("all lockfile copies of the five affected packages include the security fixes", () => {
  const { parse } = cliRequire("yaml");
  const { satisfies } = cliRequire("semver");
  const lock = parse(fs.readFileSync(path.join(root, "pnpm-lock.yaml"), "utf8"));
  const fixedRanges = {
    "cross-spawn": ">=7.1.2 <8",
    // 8.0.2 is the highest minimum fix across the twenty tar advisories.
    tar: ">=8.0.5 <9",
    ws: ">=8.23.1 <9",
    terser: ">=5.51.4 <6",
    "node-forge": ">=1.4.4 <2",
  };
  for (const [name, range] of Object.entries(fixedRanges)) {
    const keys = Object.keys(lock.packages).filter((key) => key.startsWith(`${name}@`));
    assert.ok(keys.length > 0, `${name} must be checked, not silently skipped`);
    for (const key of keys) {
      assert.ok(satisfies(key.slice(name.length + 1), range), `${key} does not satisfy ${range}`);
    }
  }
});

test("GHSA-ghv9-86vm-4v8m: Windows batch parsing uses hardened escaping", () => {
  // Run the real Windows parser with only filesystem lookup stubbed, so it
  // can be exercised on Linux without pretending to execute cmd.exe.
  const entry = cliRequire.resolve("cross-spawn");
  const parseFile = path.join(path.dirname(entry), "lib/parse.js");
  const dependencyRequire = createRequire(parseFile);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(parseFile, "utf8"), {
    module,
    process: { platform: "win32", env: {} },
    require(name) {
      if (name === "./util/resolveCommand") return () => undefined;
      if (name === "./util/readShebang") return () => null;
      return dependencyRequire(name);
    },
  });
  const parse = module.exports;
  for (const command of ["tool.cmd", "tool.bat ", "tool.cmd."]) {
    const result = parse(command, ['" & calc & "', "%VALUE%", "!VALUE!"]);
    assert.equal(result.command, "cmd.exe");
    assert.deepEqual(Array.from(result.args.slice(0, 5)), ["/d", "/e:on", "/v:off", "/s", "/c"]);
    assert.ok(result.args[5].includes('""" & calc & """'));
    assert.ok(result.args[5].includes('"%%cd:~,%VALUE%%cd:~,%"'));
    assert.equal(result.options.windowsVerbatimArguments, true);
    for (const newline of ["\n", "\r"]) {
      assert.throws(() => parse(command, [`safe${newline}unsafe`]), /cannot contain line breaks/);
    }
  }
  const spawn = cliRequire("cross-spawn");
  const result = spawn.sync(process.execPath, ["-e", "process.stdout.write(process.argv[1])", "safe & literal"]);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.toString(), "safe & literal");
});

test("GHSA-6jpm-p5cq-9q44: Terser excludes original source content unless requested", async () => {
  const { minify } = cliRequire("terser");
  const source = "// synthetic private build comment\nfunction greet(){return 'hello'} greet();";
  const inputMap = {
    version: 3, file: "compiled.js", names: [], sources: ["original.js"],
    sourcesContent: [source], mappings: "AAAA",
  };
  for (const includeSources of [undefined, false, true]) {
    const output = await minify({ "compiled.js": "function greet(){return 'hello'} greet();" }, {
      sourceMap: { content: inputMap, includeSources },
    });
    const map = JSON.parse(output.map);
    if (includeSources) assert.deepEqual(map.sourcesContent, [source]);
    else assert.equal(map.sourcesContent, undefined);
    assert.ok(output.code.length > 0);
  }
});

function archive(entries) {
  const blocks = entries.flatMap(({ body = "", ...entry }) => {
    const data = Buffer.from(body);
    const header = Buffer.alloc(512);
    new tar.Header({ mode: 0o644, size: data.length, ...entry }).encode(header);
    return [header, data, Buffer.alloc((512 - data.length % 512) % 512)];
  });
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

test("tar 8 preserves Expo template extraction, file selection, renaming and checksums", { timeout: 5000 }, async () => {
  const { createHash } = require("node:crypto");
  const npm = cliRequire("./build/src/utils/npm.js");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ceeda-expo-tar-"));
  try {
    const input = Buffer.concat([archive([
      { path: "package/gitignore", body: "node_modules\n" },
      { path: "package/HelloWorld.txt", body: "template" },
      { path: "package/skip.txt", body: "excluded" },
    ]), Buffer.alloc(200_000)]); // Force more than one read after end-of-archive.
    const file = path.join(tmp, "template.tar");
    fs.writeFileSync(file, input);
    const cwd = path.join(tmp, "out");
    const checksum = await npm.extractLocalNpmTarballAsync(file, {
      cwd, name: "Ceeda", checksumAlgorithm: "sha256",
      filter: (name) => !name.endsWith("skip.txt"),
    });
    assert.equal(checksum, createHash("sha256").update(input).digest("hex"));
    assert.equal(fs.readFileSync(path.join(cwd, ".gitignore"), "utf8"), "node_modules\n");
    assert.equal(fs.readFileSync(path.join(cwd, "Ceeda.txt"), "utf8"), "template");
    assert.equal(fs.existsSync(path.join(cwd, "skip.txt")), false);
    const selected = path.join(tmp, "selected");
    await npm.extractLocalNpmTarballAsync(file, {
      cwd: selected, strip: 0, fileList: ["package/HelloWorld.txt"],
    });
    assert.equal(fs.readFileSync(path.join(selected, "package/HelloWorld.txt"), "utf8"), "template");
    assert.equal(fs.existsSync(path.join(selected, "package/.gitignore")), false);
    // Expo's other tar consumer uses the file-based API (e.g. on Windows).
    const direct = path.join(tmp, "direct");
    fs.mkdirSync(direct);
    await tar.extract({ file, cwd: direct });
    assert.equal(fs.readFileSync(path.join(direct, "package/HelloWorld.txt"), "utf8"), "template");
    const invalid = path.join(tmp, "invalid.tar");
    fs.writeFileSync(invalid, Buffer.from("not a tar archive"));
    await assert.rejects(npm.extractLocalNpmTarballAsync(invalid, {
      cwd: path.join(tmp, "invalid"),
    }));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("tar rejects chained symlink escapes and continues after a failed entry", { timeout: 5000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ceeda-tar-security-"));
  try {
    for (const sync of [false, true]) {
      const cwd = path.join(tmp, String(sync));
      fs.mkdirSync(cwd);
      const warnings = [];
      const options = {
        cwd, onwarn: (code) => warnings.push(code),
        input: archive([
          { path: "sub/", type: "Directory" },
          { path: "sub/up", type: "SymbolicLink", linkpath: ".." },
          { path: "escape", type: "SymbolicLink", linkpath: "sub/up/.." },
          { path: "missing-link", type: "Link", linkpath: "missing-target" },
          { path: "good.txt", body: "normal content" },
        ]),
      };
      if (sync) tar.extractSync(options);
      else await tar.extract(options);
      assert.ok(warnings.length > 0);
      assert.equal(fs.readFileSync(path.join(cwd, "good.txt"), "utf8"), "normal content");
      if (fs.existsSync(path.join(cwd, "escape"))) {
        const target = fs.realpathSync.native(path.join(cwd, "escape"));
        assert.ok(target === cwd || target.startsWith(cwd + path.sep), target);
      }
    }
    const name = "a".repeat(100) + "\n24 path=forged-name.txt";
    assert.equal(tar.Pax.parse(new tar.Pax({ path: name }).encodeBody()).path, name);
    assert.throws(() => tar.Pax.parse("17 size=Infinity\n"), /size|invalid/i);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("GHSA-37g9-w4hg-h9qr: ws caps stalled automatic pong responses", { timeout: 5000 }, async () => {
  const { WebSocket, WebSocketServer } = cliRequire("ws");
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  let client;
  let socket;
  try {
    await once(server, "listening");
    const connected = once(server, "connection");
    client = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
    [socket] = await connected;
    await once(client, "open");
    const pong = once(client, "pong");
    client.ping("normal");
    assert.equal((await pong)[0].toString(), "normal");
    assert.equal(socket._maxPendingAutoPongs, 60, "safe default must remain enabled");
    // Simulate a peer that stops reading: outgoing writes never finish.
    let pending = 0;
    socket._sender.pong = () => { pending++; };
    for (let i = 0; i < 61; i++) socket._receiver.emit("ping", Buffer.from("ping"));
    assert.equal(pending, 60);
    assert.notEqual(socket.readyState, WebSocket.OPEN);
  } finally {
    socket?.terminate();
    client?.terminate();
    await new Promise((resolve) => server.close(resolve));
  }
});
