import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The repository README and the package README (the one npm shows) open with
// the same head: the lockup, the tagline, and three badges. npm does not
// resolve relative paths, so every URL in the head is absolute.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pkgDir = join(root, "packages", "warded");
const RAW = "https://raw.githubusercontent.com/wardedauth/warded/main/";

const HEAD = `<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="${RAW}.github/assets/warded-lockup-dark.svg"><img src="${RAW}.github/assets/warded-lockup-light.svg" alt="Warded" height="56"></picture></p>

<p align="center">Secure, stable authentication for TypeScript</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@warded/core"><img src="https://img.shields.io/npm/v/@warded/core" alt="npm version"></a>
  <a href="https://github.com/wardedauth/warded/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/wardedauth/warded/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/wardedauth/warded/blob/main/LICENSE"><img src="https://img.shields.io/github/license/wardedauth/warded" alt="License"></a>
</p>

`;

// The warning box each README had before the head, unchanged.
const WARNINGS = {
  "README.md": `> [!WARNING]
> Warded is in early development. There is no usable release yet, and nothing here is
> ready for production. The \`@warded/core\` package on npm only reserves the name.
>
> The only official npm name is \`@warded/core\`, with plugins under \`@warded/*\`. The
> unscoped \`warded\` on npm is not part of this project.
`,
  "packages/warded/README.md": `> **Not usable yet.** Warded is in early development. This version is a placeholder
> that reserves the package name. It contains no authentication API.
`,
} as const;

const READMES = Object.keys(WARNINGS) as (keyof typeof WARNINGS)[];
const read = (path: string) => readFileSync(join(root, path), "utf8");

// The brand's lockup files, byte for byte: no edits, no CSS, no recolouring.
const ASSETS = {
  ".github/assets/warded-lockup-light.svg": {
    sha256: "9250c69edc420146ecc2cd63d1fe400e5bf45c3f7221106f430ca3b25194b7f3",
    fill: "#0B0C10",
  },
  ".github/assets/warded-lockup-dark.svg": {
    sha256: "cf55d183c172d426cdce585f04650068f26a97265bb402add915b731e3a14942",
    fill: "#EEF1F7",
  },
} as const;

const TRADEMARK = "The Warded name and logo are trademarks and are not covered by the license.";

describe("README head", () => {
  // T11 AC-1: both READMEs open with the same head, with absolute URLs only
  it("opens both READMEs with the same head", () => {
    for (const readme of READMES) {
      expect(read(readme).slice(0, HEAD.length)).toBe(HEAD);
    }
    const urls = [...HEAD.matchAll(/(?:src|srcset|href)="([^"]*)"/g)].map((m) => m[1] ?? "");
    expect(urls).toHaveLength(8);
    for (const url of urls) expect(url).toMatch(/^https:\/\//);
    for (const url of urls.filter((u) => u.startsWith(RAW))) {
      expect({ url, exists: existsSync(join(root, url.slice(RAW.length))) }).toEqual({
        url,
        exists: true,
      });
    }
  });

  // T11 AC-2: the lockup files are the brand's, unchanged and without active content
  it("ships the lockup files unchanged", () => {
    for (const [path, { sha256, fill }] of Object.entries(ASSETS)) {
      const svg = readFileSync(join(root, path));
      const text = svg.toString("utf8");
      expect({
        path,
        sha256: createHash("sha256").update(svg).digest("hex"),
        fills: [...text.matchAll(/fill="([^"]*)"/g)].map((m) => m[1]),
        active: /<script|<style|<image|<foreignObject|href|url\(|\son\w+=/i.test(text),
      }).toEqual({ path, sha256, fills: [fill], active: false });
    }
  });

  // T11 AC-3: the warning box follows the head unchanged, before any section
  it("keeps the warning box right after the head", () => {
    for (const readme of READMES) {
      const rest = read(readme).slice(HEAD.length);
      expect(rest.slice(0, WARNINGS[readme].length)).toBe(WARNINGS[readme]);
    }
  });

  // T11 AC-4: the License section says the name and logo are not licensed
  it("states the trademark sentence in the License section", () => {
    const repo = read("README.md");
    const license = repo.slice(repo.indexOf("\n## License\n"));
    expect(license).toContain(TRADEMARK);
    const pkg = read("packages/warded/README.md");
    expect(pkg.slice(pkg.indexOf("\nLicense: Apache-2.0"))).toContain(TRADEMARK);
  });

  // T11 AC-5: the packed package carries this README with the head
  it("packs the package README with the head", { timeout: 60_000 }, () => {
    const work = mkdtempSync(join(tmpdir(), "warded-readme-"));
    try {
      const out = execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", work], {
        cwd: pkgDir,
        encoding: "utf8",
        env: { ...process.env, npm_config_cache: join(work, "npm-cache"), npm_config_update_notifier: "false" },
      });
      const tarball = (JSON.parse(out) as { filename: string }[])[0]?.filename ?? "";
      execFileSync("tar", ["-xzf", join(work, tarball), "-C", work, "package/README.md"]);
      expect(readFileSync(join(work, "package", "README.md"), "utf8").slice(0, HEAD.length)).toBe(HEAD);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
