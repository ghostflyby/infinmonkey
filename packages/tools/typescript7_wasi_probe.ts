// Feasibility probe for running tsc.wasm as a WASI command/LSP server.
//
// @bjorn3/browser_wasi_shim is a pure-JavaScript WASI preview1 host, so this
// probe runs without Node.js. It starts the LSP server with an in-memory stdin
// stream and verifies the initialize response. Live interaction still needs the
// worker transport to feed the WASI stdin descriptor.
//
//   deno run -A packages/tools/typescript7_wasi_probe.ts
import { ConsoleStdout, File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";
import { wasmURL } from "@typescript/typescript-wasip1-wasm";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function frame(message: unknown): Uint8Array {
  const body = encoder.encode(JSON.stringify(message));
  const header = encoder.encode(`Content-Length: ${body.byteLength}\r\n\r\n`);
  const out = new Uint8Array(header.byteLength + body.byteLength);
  out.set(header);
  out.set(body, header.byteLength);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

const libFileNames = JSON.parse(
  await Deno.readTextFile(new URL("libFiles.json", wasmURL)),
) as string[];
const libEntries: [string, File][] = [];
for (const name of libFileNames) {
  const bytes = await Deno.readFile(new URL(name, wasmURL));
  libEntries.push([name, new File(bytes)]);
}

const input = concat([
  frame({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { processId: null, rootUri: null, capabilities: {} },
  }),
  frame({ jsonrpc: "2.0", method: "initialized", params: {} }),
]);

const stdout: Uint8Array[] = [];
const stderr: Uint8Array[] = [];
const wasi = new WASI(
  ["tsc.wasm", "--lsp", "--stdio"],
  ["PWD=/"],
  [
    new OpenFile(new File(input)),
    new ConsoleStdout((data) => stdout.push(new Uint8Array(data))),
    new ConsoleStdout((data) => stderr.push(new Uint8Array(data))),
    new PreopenDirectory("/", new Map(libEntries)),
  ],
  { debug: false },
);

const module = await WebAssembly.compile(await Deno.readFile(wasmURL));
const instance = await WebAssembly.instantiate(module, {
  wasi_snapshot_preview1: wasi.wasiImport,
});
const exitCode = wasi.start(
  instance as unknown as {
    exports: { memory: WebAssembly.Memory; _start: () => unknown };
  },
);

const output = decoder.decode(concat(stdout));
const errors = decoder.decode(concat(stderr));
if (!output.includes('"serverInfo":{"name":"typescript","version":"7.1.2"}')) {
  throw new Error(`no TypeScript 7.1.2 initialize response (exit ${exitCode}): ${errors}`);
}
if (!output.includes('"hoverProvider":true')) {
  throw new Error(`initialize response is missing language features: ${output}`);
}
console.log(`WASI LSP initialize responded with TypeScript 7.1.2 (exit ${exitCode})`);
