// Generate the installer from the same terminal screen and artwork as OGD.
// Pass a trusted checkout of lenluarun/ogd (tested at a12ff80).
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const [step, output, source, version] = process.argv.slice(2);
const read = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const template = (path) => read(new URL(path, import.meta.url));
const write = (file, bytes) =>
  writeFileSync(join(output, file), "\ufeff" + bytes.replaceAll("\n", "\r\n"));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const runtime = template("Runtime.ps1");
if (step === "helper") {
  write(
    "Update.ps1",
    template("Update.ps1").replace("__RUNTIME__", () => runtime),
  );
} else if (step === "installer") {
  const ogd = resolve(source);
  const { terminalLogos } = await import(
    pathToFileURL(join(ogd, "scripts/terminalLogos.ts")).href
  );
  const asset = (file) => read(join(ogd, "installers", file));
  const screen = asset("ogd.ps1");
  function section(start, end) {
    const i = screen.indexOf(start),
      j = screen.indexOf(end, i);
    if (i < 0 || j < 0) throw Error("Check the OGD terminal template");
    return screen.slice(i, j);
  }
  const group = JSON.parse(asset("mascot.json"));
  const graphics = [8, 12, 16, 20, 24, 28, 32]
    .map((size) => {
      const data = group[size];
      if (!data || /[^\x20-\x26\x28-\x7e]/.test(data))
        throw Error("Invalid terminal image");
      return "        ls" + size + " = '" + data + "'";
    })
    .join("\n");
  const terms = template("../terms.txt").trim();
  const marks = terminalLogos(asset("logos.txt")).powershell.split(
    "        djplain =",
  )[0];
  const terminal = (
    section("    # Add-Type persists", "    function Update-Lease") +
    section(
      "    # Windows Terminal 1.22+",
      "    # Only locally assigned numbers",
    )
  )
    .replace("__GRAPHICS__", () => graphics)
    .replace("__LOGOS__", () => marks)
    .replace("__TERMS__", () => terms);
  const start = section(
    "        if ($interactive) {\n            try { $consoleMode",
    "        while ($true) {",
  );
  const hash = digest(readFileSync(join(output, "runtime.zip")));
  const script = template("Install.ps1")
    .replace("__START__", () => start)
    .replace("__RUNTIME__", () => runtime)
    .replace("__TERMINAL__", () => terminal)
    .replace("__VERSION__", version)
    .replace("__SHA256__", hash)
    .replace("__TERMS_HASH__", digest(terms));
  write("Install.ps1", script);
  console.log(JSON.stringify({ windows: { version, sha256: hash } }));
} else throw Error("Specify helper or installer");
