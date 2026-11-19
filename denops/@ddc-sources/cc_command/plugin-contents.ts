import type { Item } from "jsr:@shougo/ddc-vim@10.3.0/types";
import {
  basename,
  isAbsolute,
  join,
  relative,
  resolve,
  SEPARATOR,
} from "jsr:@std/path@1.1.6";

import { parseFrontmatter } from "../../ddc-source-cc_command/parse-frontmatter/mod.ts";
import { pathKind } from "./fs.ts";
import { isRecord, type JsonObject, readJson } from "./json.ts";
import {
  collectCommands,
  collectSkills,
  commandItem,
  skillItem,
  type SkillWord,
} from "./user-define.ts";

async function readManifest(root: string): Promise<JsonObject | null> {
  const manifest = await readJson(join(root, ".claude-plugin", "plugin.json"));
  return isRecord(manifest) ? manifest : null;
}

/**
 * Claude Code drops a component path that resolves outside the plugin root
 * rather than reading files the plugin does not own.
 */
function insidePlugin(root: string, path: unknown): string | null {
  if (typeof path !== "string") {
    return null;
  }
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (rel === ".." || rel.startsWith(`..${SEPARATOR}`) || isAbsolute(rel)) {
    return null;
  }
  return full;
}

function declaredPaths(root: string, spec: unknown): string[] {
  return (Array.isArray(spec) ? spec : [spec])
    .map((path) => insidePlugin(root, path))
    .filter((path): path is string => path != null);
}

/**
 * Claude Code tells the object map form of `commands` apart by its first
 * value naming a `source` or `content`.
 */
function isCommandMap(spec: unknown): spec is Record<string, unknown> {
  if (!isRecord(spec)) {
    return false;
  }
  const first = Object.values(spec)[0];
  return isRecord(first) && ("source" in first || "content" in first);
}

async function commandMapItem(
  root: string,
  name: string,
  entry: unknown,
  namespace: string,
): Promise<Item | null> {
  if (!isRecord(entry)) {
    return null;
  }
  const word = `/${namespace}:${name}`;
  const declared = typeof entry.description === "string" &&
      entry.description !== ""
    ? entry.description
    : null;
  if (entry.source) {
    const path = insidePlugin(root, entry.source);
    if (path == null || await pathKind(path) !== "file") {
      return null;
    }
    const item = await commandItem(path, word);
    return item == null || declared == null ? item : { word, info: declared };
  }
  if (typeof entry.content !== "string" || entry.content === "") {
    return null;
  }
  const { description, userInvocable } = parseFrontmatter(entry.content);
  if (!userInvocable) {
    return null;
  }
  const info = declared ?? description;
  return info === "" ? { word } : { word, info };
}

async function declaredCommands(
  root: string,
  spec: unknown,
  namespace: string,
): Promise<Item[]> {
  if (isCommandMap(spec)) {
    const items = await Promise.all(
      Object.entries(spec).map(([name, entry]) =>
        commandMapItem(root, name, entry, namespace)
      ),
    );
    return items.filter((item): item is Item => item != null);
  }
  const groups = await Promise.all(
    declaredPaths(root, spec).map(async (path) => {
      const kind = await pathKind(path);
      if (kind === "directory") {
        return collectCommands(path, [namespace]);
      }
      if (kind === "file" && path.endsWith(".md")) {
        const item = await commandItem(
          path,
          `/${namespace}:${basename(path, ".md")}`,
        );
        return item == null ? [] : [item];
      }
      return [];
    }),
  );
  return groups.flat();
}

/**
 * A `commands` key in the manifest replaces the default `commands/` scan
 * instead of adding to it.
 */
function manifestCommands(
  root: string,
  spec: unknown,
  namespace: string,
): Promise<Item[]> {
  return spec
    ? declaredCommands(root, spec, namespace)
    : collectCommands(join(root, "commands"), [namespace]);
}

/**
 * A marketplace entry's `commands` add to those of the manifest and leave
 * the default `commands/` scan in place.
 * Claude Code registers inline `content` only from `plugin.json`, so an
 * entry's object map contributes its `source` files alone.
 */
function entryCommands(
  root: string,
  spec: unknown,
  namespace: string,
): Promise<Item[]> {
  if (!spec) {
    return Promise.resolve([]);
  }
  const sourced = isCommandMap(spec)
    ? Object.fromEntries(
      Object.entries(spec).filter(([, entry]) =>
        isRecord(entry) && entry.source
      ),
    )
    : spec;
  return declaredCommands(root, sourced, namespace);
}

/**
 * Claude Code reads a command or skill once even when two of its locations
 * reach it, such as the default directory and a path declared inside it.
 */
function uniqueWords(items: Item[]): Item[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.word)) {
      return false;
    }
    seen.add(item.word);
    return true;
  });
}

/**
 * Claude Code shows a plugin skill's frontmatter `name` as written, adding
 * the namespace unless the name already starts with it.
 * Only the directory name fallback has every character outside
 * `[A-Za-z0-9_-]` turned into `-`.
 */
function pluginSkillWord(namespace: string): SkillWord {
  const prefix = `${namespace}:`;
  return (directoryName, frontmatterName) => {
    const name = frontmatterName.trim();
    const own = name.startsWith(prefix) ? name.slice(prefix.length) : name;
    return `/${prefix}${own || directoryName.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  };
}

/**
 * A skills location is either a directory of skill folders or one skill
 * folder holding `SKILL.md` directly, whose children are then not scanned.
 */
async function skillsAt(dir: string, word: SkillWord): Promise<Item[]> {
  if (await pathKind(join(dir, "SKILL.md")) !== "file") {
    return collectSkills(dir, word);
  }
  const single = await skillItem(dir, word);
  return single == null ? [] : [single];
}

/**
 * Claude Code keeps the default `skills/` directory apart from the declared
 * locations because a marketplace entry can drop one without the other.
 */
type SkillLocations = {
  defaultDir: string | null;
  paths: string[];
};

/**
 * A `skills` key in the manifest adds to the default `skills/` scan.
 * Without either, a `SKILL.md` at the plugin root makes the whole plugin one
 * skill, named after the plugin directory unless its frontmatter sets `name`.
 */
async function manifestSkillLocations(
  root: string,
  spec: unknown,
): Promise<SkillLocations> {
  const skillsDir = join(root, "skills");
  const defaultDir = await pathKind(skillsDir) === "directory"
    ? skillsDir
    : null;
  if (spec) {
    return {
      defaultDir,
      paths: declaredPaths(root, spec).filter((path) => path !== skillsDir),
    };
  }
  const rootSkill = defaultDir == null &&
    await pathKind(join(root, "SKILL.md")) === "file";
  return { defaultDir, paths: rootSkill ? [root] : [] };
}

/**
 * Claude Code keeps only the entry's skill paths that are directories, and
 * whether any remain decides what they take the place of.
 */
async function entrySkillDirs(root: string, spec: unknown): Promise<string[]> {
  const kinds = await Promise.all(
    declaredPaths(root, spec).map(async (path) => ({
      path,
      kind: await pathKind(path),
    })),
  );
  return kinds.filter(({ kind }) => kind === "directory").map(({ path }) =>
    path
  );
}

/**
 * Claude Code tells a plugin that is the marketplace root itself by a
 * relative source made of `.` segments alone.
 */
function isMarketplaceRoot(source: unknown): boolean {
  return typeof source === "string" &&
    source.split(/[\\/]/).every((segment) => segment === "" || segment === ".");
}

/**
 * When the plugin is the marketplace root, the entry's `skills` choose which
 * subdirectories load instead of adding to them.
 * The default `skills/` stays only when listed itself or through the root,
 * and the manifest's skill paths give way.
 * Claude Code loads no skills when every listed path escapes the plugin, but
 * keeps the locations when the paths merely do not exist.
 */
async function restrictToEntrySkills(
  root: string,
  locations: SkillLocations,
  entry: JsonObject,
): Promise<SkillLocations> {
  if (!isMarketplaceRoot(entry.source) || entry.skills === undefined) {
    return locations;
  }
  const specs = Array.isArray(entry.skills) ? entry.skills : [entry.skills];
  const dirs = await entrySkillDirs(root, specs);
  if (dirs.length === 0) {
    const escapes = specs.some((path) =>
      typeof path === "string" && insidePlugin(root, path) == null
    );
    return escapes ? { defaultDir: null, paths: [] } : locations;
  }
  const skillsDir = join(root, "skills");
  const listsDefault = (path: string) => path === skillsDir || path === root;
  return {
    defaultDir: dirs.some(listsDefault) ? locations.defaultDir : null,
    paths: dirs.filter((path) => !listsDefault(path)),
  };
}

/**
 * A marketplace entry's `skills` add to the manifest's locations.
 * Without `plugin.json` the entry is the manifest, so its skills take the
 * place of a root `SKILL.md` that would otherwise make the plugin one skill.
 */
async function withEntrySkills(
  root: string,
  locations: SkillLocations,
  spec: unknown,
  hasManifest: boolean,
): Promise<SkillLocations> {
  if (!spec) {
    return locations;
  }
  const skillsDir = join(root, "skills");
  const added = (await entrySkillDirs(root, spec)).filter((path) =>
    path !== skillsDir
  );
  if (!hasManifest) {
    return added.length > 0 ? { ...locations, paths: added } : locations;
  }
  return { ...locations, paths: [...new Set([...locations.paths, ...added])] };
}

async function skillsIn(
  locations: SkillLocations,
  word: SkillWord,
): Promise<Item[]> {
  const dirs = new Set([
    ...(locations.defaultDir == null ? [] : [locations.defaultDir]),
    ...locations.paths,
  ]);
  const groups = await Promise.all([...dirs].map((dir) => skillsAt(dir, word)));
  return uniqueWords(groups.flat());
}

/**
 * With `strict: false` an entry claims to be the whole manifest, so Claude
 * Code refuses to load a plugin whose `plugin.json` exists when the entry
 * declares any component, even one that adds no slash command.
 */
function conflictsWithManifest(entry: JsonObject): boolean {
  if (entry.strict !== false) {
    return false;
  }
  const experimental = isRecord(entry.experimental) ? entry.experimental : {};
  return [
    entry.commands,
    entry.agents,
    entry.skills,
    entry.hooks,
    entry.outputStyles,
    entry.themes,
    experimental.themes,
  ].some(Boolean);
}

/**
 * Collects the commands and skills one installed plugin provides.
 *
 * Words are namespaced by the `name` in `.claude-plugin/plugin.json`, or by
 * the entry name when the manifest leaves it out.
 * The `commands` and `skills` keys of the manifest and of the plugin's
 * marketplace entry decide where they are read from, as Claude Code's plugin
 * manifest reference describes.
 *
 * @param installPath Absolute path to the plugin's installed copy.
 * @param id The install id, `<entry>@<marketplace>`.
 * @param entry The plugin's entry in its marketplace's `marketplace.json`, if found.
 */
export async function collectPluginContents(
  installPath: string,
  id: string,
  entry: JsonObject = {},
): Promise<Item[]> {
  const root = resolve(installPath);
  const found = await readManifest(root);
  if (found != null && conflictsWithManifest(entry)) {
    return [];
  }
  const manifest = found ?? {};
  const namespace = typeof manifest.name === "string" && manifest.name !== ""
    ? manifest.name
    : id.split("@")[0];
  const [commands, skills] = await Promise.all([
    Promise.all([
      manifestCommands(root, manifest.commands, namespace),
      entryCommands(root, entry.commands, namespace),
    ]).then((groups) => uniqueWords(groups.flat())),
    manifestSkillLocations(root, manifest.skills)
      .then((locations) => restrictToEntrySkills(root, locations, entry))
      .then((locations) =>
        withEntrySkills(root, locations, entry.skills, found != null)
      )
      .then((locations) => skillsIn(locations, pluginSkillWord(namespace))),
  ]);
  return [...commands, ...skills];
}
