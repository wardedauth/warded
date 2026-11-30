import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VERSION, status } from "../src/index.js";

describe("warded placeholder", () => {
  it("exports the version from package.json", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });

  it("is marked as pre-alpha", () => {
    expect(status).toBe("pre-alpha");
  });
});
