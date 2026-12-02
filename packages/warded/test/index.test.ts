import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as core from "../src/index.js";
import { VERSION, status } from "../src/index.js";

const readPackage = () =>
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as Record<string, unknown>;

describe("warded placeholder", () => {
  // T12 AC-8: the package version is 0.0.3, and VERSION equals it
  it("is version 0.0.3", () => {
    expect(readPackage().version).toBe("0.0.3");
    expect(VERSION).toBe("0.0.3");
  });

  // T8 AC-2: the placeholder content of 0.0.1 is unchanged apart from the version
  // T12 AC-8: the package content is otherwise that of 0.0.2
  it("keeps the placeholder content of 0.0.1", () => {
    const { version: _version, ...manifest } = readPackage();
    expect(Object.keys(core).toSorted()).toEqual(["VERSION", "status"]);
    expect(status).toBe("pre-alpha");
    expect(manifest).toEqual({
      name: "@warded/core",
      description: "Secure, stable authentication for TypeScript. In early development; not usable yet.",
      license: "Apache-2.0",
      type: "module",
      keywords: ["auth", "authentication", "session", "passkeys", "oauth", "typescript"],
      homepage: "https://github.com/wardedauth/warded#readme",
      repository: { type: "git", url: "git+https://github.com/wardedauth/warded.git", directory: "packages/warded" },
      bugs: { url: "https://github.com/wardedauth/warded/issues" },
      engines: { node: ">=22.12.0" },
      sideEffects: false,
      exports: {
        ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
        "./package.json": "./package.json",
      },
      files: ["dist", "README.md", "LICENSE", "NOTICE"],
      scripts: {
        build: "tsc -p tsconfig.build.json",
        typecheck: "tsc -p tsconfig.json --noEmit",
        test: "vitest run",
        prepack: "node -e \"for (const f of ['LICENSE','NOTICE']) require('node:fs').copyFileSync('../../'+f, f)\"",
      },
      publishConfig: { access: "public" },
    });
  });

  // T1 AC-1: VERSION matches the version in package.json
  it("exports the version from package.json", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });

  // T4 AC-1: the core is published under the project's scope, publicly
  it("is published as @warded/core with public access", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { name: string; publishConfig?: { access?: string } };
    expect(pkg.name).toBe("@warded/core");
    expect(pkg.publishConfig?.access).toBe("public");
  });

  // T1 AC-2: the package declares itself pre-alpha
  it("is marked as pre-alpha", () => {
    expect(status).toBe("pre-alpha");
  });
});
