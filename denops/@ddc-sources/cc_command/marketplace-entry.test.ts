import { describe, it } from "jsr:@std/testing@1/bdd";
import { expect } from "jsr:@std/expect@1";
import { dirname, join } from "jsr:@std/path@1";
import { findMarketplaceEntries } from "./marketplace-entry.ts";
import { createTempDir } from "./temp-dir.ts";

async function writeJson(path: string, value: unknown): Promise<void> {
  await Deno.mkdir(dirname(path), { recursive: true });
  await Deno.writeTextFile(path, JSON.stringify(value));
}

async function addMarketplace(
  configDir: string,
  name: string,
  installLocation: string,
): Promise<void> {
  const path = join(configDir, "plugins", "known_marketplaces.json");
  let known: Record<string, unknown> = {};
  try {
    known = JSON.parse(await Deno.readTextFile(path));
  } catch {
    // first marketplace of the test
  }
  known[name] = {
    source: { source: "directory", path: installLocation },
    installLocation,
  };
  await writeJson(path, known);
}

describe("findMarketplaceEntries", () => {
  it("finds the entry named before the @ in the marketplace after it", async () => {
    await using configDir = await createTempDir();
    const location = join(configDir.path, "mkt");
    await addMarketplace(configDir.path, "mkt", location);
    await writeJson(join(location, ".claude-plugin", "marketplace.json"), {
      name: "mkt",
      plugins: [
        { name: "other", source: "./other" },
        { name: "tools", source: "./tools", commands: ["./extra/"] },
      ],
    });
    const entries = await findMarketplaceEntries(configDir.path, ["tools@mkt"]);
    expect(entries.get("tools@mkt")).toEqual({
      name: "tools",
      source: "./tools",
      commands: ["./extra/"],
    });
  });

  it("reads the install location itself when it is the marketplace file", async () => {
    await using configDir = await createTempDir();
    const file = join(configDir.path, "somewhere", "catalog.json");
    await addMarketplace(configDir.path, "mkt", file);
    await writeJson(file, { plugins: [{ name: "tools", source: "./" }] });
    const entries = await findMarketplaceEntries(configDir.path, ["tools@mkt"]);
    expect(entries.get("tools@mkt")).toEqual({ name: "tools", source: "./" });
  });

  it("looks up plugins of several marketplaces", async () => {
    await using configDir = await createTempDir();
    for (const name of ["a", "b"]) {
      const location = join(configDir.path, name);
      await addMarketplace(configDir.path, name, location);
      await writeJson(join(location, ".claude-plugin", "marketplace.json"), {
        plugins: [{ name: "p", source: `./${name}` }],
      });
    }
    const entries = await findMarketplaceEntries(configDir.path, [
      "p@a",
      "p@b",
    ]);
    expect(entries.get("p@a")?.source).toBe("./a");
    expect(entries.get("p@b")?.source).toBe("./b");
  });

  it("leaves out ids it cannot find an entry for", async () => {
    await using configDir = await createTempDir();
    const location = join(configDir.path, "mkt");
    await addMarketplace(configDir.path, "mkt", location);
    await addMarketplace(
      configDir.path,
      "empty",
      join(configDir.path, "missing"),
    );
    await writeJson(join(location, ".claude-plugin", "marketplace.json"), {
      plugins: [{ name: "tools", source: "./tools" }],
    });
    const entries = await findMarketplaceEntries(configDir.path, [
      "gone@mkt",
      "tools@unknown",
      "tools@empty",
      "tools",
    ]);
    expect([...entries.keys()]).toEqual([]);
  });

  it("finds nothing without known_marketplaces.json", async () => {
    await using configDir = await createTempDir();
    expect((await findMarketplaceEntries(configDir.path, ["tools@mkt"])).size)
      .toBe(0);
  });
});
