// Feasibility probe for the TypeScript 7 migration.
//
// It drives the experimental wasm compiler API through the same operations the
// Monaco worker needs: compile a snapshot, read diagnostics, complete a member,
// and read a type through the checker. Run with:
//
//   deno run -A packages/tools/typescript7_probe.ts
import { API, formatDiagnostics } from "typescript7/sync";
import { instantiateWasm, WasmTransport } from "typescript7/wasm";
import { wasmURL } from "@typescript/typescript-wasip1-wasm";

const source = [
  'const value: number = "not a number";',
  "value.toStr",
  "",
].join("\n");

const started = performance.now();
const module = await WebAssembly.compile(await Deno.readFile(wasmURL));
const instance = await instantiateWasm(module);
const transport = new WasmTransport({ instance, cwd: "/" });
transport.setFile(
  "/tsconfig.json",
  JSON.stringify({ compilerOptions: { strict: true, target: "esnext" }, files: ["index.ts"] }),
);
transport.setFile("/index.ts", source);

const api = new API({ transport });
try {
  const snapshot = api.createSnapshot({
    openFiles: ["/index.ts"],
    fileNotifications: { changed: ["/tsconfig.json", "/index.ts"], deleted: [] },
  });
  try {
    const project = snapshot.getDefaultProjectForFile("/index.ts");
    if (!project) throw new Error("no project for /index.ts");

    const diagnostics = project.program.getSemanticDiagnostics();
    const nameOffset = source.indexOf("value");
    const type = project.checker.getTypeAtPosition("/index.ts", nameOffset);
    const completions = project.languageService.getCompletionsAtPosition(
      "/index.ts",
      source.indexOf("toStr") + "toStr".length,
      {},
    );

    console.log(formatDiagnostics(diagnostics, api));
    console.log(`type at declaration: ${type && project.checker.typeToString(type)}`);
    console.log(
      `completion entries: ${completions?.entries.length ?? 0}; has toString: ${
        completions?.entries.some((entry) => entry.name === "toString") ?? false
      }`,
    );
    console.log(`elapsed: ${Math.round(performance.now() - started)} ms`);
  } finally {
    snapshot.dispose();
  }
} finally {
  api.close();
}
