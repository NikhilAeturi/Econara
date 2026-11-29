import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.TSX_TSCONFIG_PATH = fileURLToPath(new URL("../../tsconfig.test.json", import.meta.url));

// Node loads this once in each test worker before application modules are imported.
if (process.env.NODE_TEST_CONTEXT) {
  const directory = mkdtempSync(join(tmpdir(), "econara-tests-"));
  process.env.ECONARA_DATA_DIR = directory;
  process.env.ECONARA_STORAGE_DIR = directory;
  process.env.ECONARA_RUNTIME_STORAGE_DIR = join(directory, "runtime");
  process.env.ECONARA_FILES_DATA_DIR = join(directory, "files");
  process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
}
