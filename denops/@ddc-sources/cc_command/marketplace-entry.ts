import { join } from "jsr:@std/path@1.1.6";

import { isRecord, type JsonObject, readJson } from "./json.ts";

/**
 * Claude Code falls back to reading the recorded location as the catalog
 * itself, which is what it records for a marketplace added from a file.
 */
async function readMarketplace(installLocation: string): Promise<unknown> {
  return await readJson(
    join(installLocation, ".claude-plugin", "marketplace.json"),
  ) ?? await readJson(installLocation);
}

function entryNamed(marketplace: unknown, name: string): JsonObject | null {
  if (!isRecord(marketplace) || !Array.isArray(marketplace.plugins)) {
    return null;
  }
  return marketplace.plugins.find((entry): entry is JsonObject =>
    isRecord(entry) && entry.name === name
  ) ?? null;
}

/**
 * Looks up the marketplace entries installed plugins come from.
 *
 * Reads where each marketplace is kept from
 * `<configDir>/plugins/known_marketplaces.json` and its `marketplace.json`
 * there.
 * Ids whose marketplace or entry cannot be found are left out.
 *
 * @param configDir Absolute path to a Claude config directory (e.g. `~/.claude`).
 * @param ids Install ids of the form `<entry>@<marketplace>`.
 * @returns The entry of each id that has one, keyed by the id.
 */
export async function findMarketplaceEntries(
  configDir: string,
  ids: Iterable<string>,
): Promise<Map<string, JsonObject>> {
  const known = await readJson(
    join(configDir, "plugins", "known_marketplaces.json"),
  );
  const found = new Map<string, JsonObject>();
  if (!isRecord(known)) {
    return found;
  }
  const wanted = [...ids].map((id) => {
    const [name, marketplace] = id.split("@");
    return { id, name, marketplace };
  });
  const catalogs = new Map<string, Promise<unknown>>();
  for (const { marketplace } of wanted) {
    const record = marketplace == null ? undefined : known[marketplace];
    if (
      !catalogs.has(marketplace) && isRecord(record) &&
      typeof record.installLocation === "string"
    ) {
      catalogs.set(marketplace, readMarketplace(record.installLocation));
    }
  }
  for (const { id, name, marketplace } of wanted) {
    const catalog = catalogs.get(marketplace);
    const entry = catalog == null ? null : entryNamed(await catalog, name);
    if (entry != null) {
      found.set(id, entry);
    }
  }
  return found;
}
