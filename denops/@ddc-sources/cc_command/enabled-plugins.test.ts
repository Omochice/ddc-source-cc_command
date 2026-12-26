import { describe, it } from "jsr:@std/testing@1/bdd";
import { expect } from "jsr:@std/expect@1";
import { join } from "jsr:@std/path@1";
import { resolveEnabledPlugins } from "./enabled-plugins.ts";
import { createTempDir } from "./temp-dir.ts";

async function writeJson(path: string, value: unknown): Promise<void> {
  await Deno.mkdir(join(path, ".."), { recursive: true });
  await Deno.writeTextFile(path, JSON.stringify(value));
}

function enabling(...ids: string[]): unknown {
  return { enabledPlugins: Object.fromEntries(ids.map((id) => [id, true])) };
}

async function enabledIn(
  configDir: string,
  cwd: string,
  homeDir = "",
  managedSettingsDir: string | null = null,
): Promise<string[]> {
  const enabled = await resolveEnabledPlugins(configDir, {
    cwd,
    homeDir,
    managedSettingsDir,
  });
  return [...enabled].sort();
}

describe("resolveEnabledPlugins", () => {
  it("keeps only ids whose value is true", async () => {
    await using tmp = await createTempDir();
    await writeJson(join(tmp.path, "config", "settings.json"), {
      enabledPlugins: { "on@m": true, "off@m": false, "odd@m": "yes" },
    });
    expect(await enabledIn(join(tmp.path, "config"), tmp.path)).toEqual([
      "on@m",
    ]);
  });

  it("applies user, project and local settings in increasing precedence", async () => {
    await using tmp = await createTempDir();
    const configDir = join(tmp.path, "config");
    const project = join(tmp.path, "project");
    await writeJson(join(configDir, "settings.json"), {
      enabledPlugins: { "a@m": true, "b@m": true, "c@m": true },
    });
    await writeJson(join(project, ".claude", "settings.json"), {
      enabledPlugins: { "a@m": false, "b@m": false },
    });
    await writeJson(join(project, ".claude", "settings.local.json"), {
      enabledPlugins: { "b@m": true },
    });
    expect(await enabledIn(configDir, project)).toEqual(["b@m", "c@m"]);
  });

  describe("project settings.json", () => {
    it("is not read from a parent of the working directory", async () => {
      await using tmp = await createTempDir();
      const project = join(tmp.path, "project");
      await writeJson(
        join(project, ".claude", "settings.json"),
        enabling("p@m"),
      );
      await Deno.mkdir(join(project, "sub"), { recursive: true });
      expect(await enabledIn(join(tmp.path, "config"), join(project, "sub")))
        .toEqual([]);
    });

    it("is not read from the repository root below the working directory", async () => {
      await using tmp = await createTempDir();
      const repo = join(tmp.path, "repo");
      await Deno.mkdir(join(repo, ".git"), { recursive: true });
      await writeJson(
        join(repo, ".claude", "settings.json"),
        enabling("p@m"),
      );
      await Deno.mkdir(join(repo, "sub"), { recursive: true });
      expect(await enabledIn(join(tmp.path, "config"), join(repo, "sub")))
        .toEqual([]);
    });
  });

  describe("settings.local.json", () => {
    it("is read from the repository root when started in a subdirectory", async () => {
      await using tmp = await createTempDir();
      const repo = join(tmp.path, "repo");
      await Deno.mkdir(join(repo, ".git"), { recursive: true });
      await writeJson(
        join(repo, ".claude", "settings.local.json"),
        enabling("l@m"),
      );
      await Deno.mkdir(join(repo, "a", "b"), { recursive: true });
      expect(await enabledIn(join(tmp.path, "config"), join(repo, "a", "b")))
        .toEqual(["l@m"]);
    });

    it("prefers the repository root over a file left in the working directory", async () => {
      await using tmp = await createTempDir();
      const repo = join(tmp.path, "repo");
      const sub = join(repo, "sub");
      await Deno.mkdir(join(repo, ".git"), { recursive: true });
      await writeJson(join(repo, ".claude", "settings.local.json"), {
        enabledPlugins: { "both@m": false },
      });
      await writeJson(join(sub, ".claude", "settings.local.json"), {
        enabledPlugins: { "both@m": true, "cwd-only@m": true },
      });
      expect(await enabledIn(join(tmp.path, "config"), sub)).toEqual([
        "cwd-only@m",
      ]);
    });

    it("is read from the main checkout in a linked worktree", async () => {
      await using tmp = await createTempDir();
      const main = join(tmp.path, "main");
      const gitDir = join(main, ".git", "worktrees", "wt");
      const worktree = join(tmp.path, "wt");
      await Deno.mkdir(gitDir, { recursive: true });
      await Deno.writeTextFile(join(gitDir, "commondir"), "../..\n");
      await Deno.mkdir(worktree, { recursive: true });
      await Deno.writeTextFile(join(worktree, ".git"), `gitdir: ${gitDir}\n`);
      await writeJson(
        join(main, ".claude", "settings.local.json"),
        enabling("l@m"),
      );
      expect(await enabledIn(join(tmp.path, "config"), worktree)).toEqual([
        "l@m",
      ]);
    });

    it("stays in the working directory when the repository root is home", async () => {
      await using home = await createTempDir();
      await Deno.mkdir(join(home.path, ".git"), { recursive: true });
      await writeJson(
        join(home.path, ".claude", "settings.local.json"),
        enabling("root@m"),
      );
      const cwd = join(home.path, "work");
      await writeJson(
        join(cwd, ".claude", "settings.local.json"),
        enabling("cwd@m"),
      );
      expect(await enabledIn(join(home.path, "config"), cwd, home.path))
        .toEqual([
          "cwd@m",
        ]);
    });

    it("is read from the working directory outside a repository", async () => {
      await using tmp = await createTempDir();
      await writeJson(
        join(tmp.path, "work", ".claude", "settings.local.json"),
        enabling("l@m"),
      );
      expect(await enabledIn(join(tmp.path, "config"), join(tmp.path, "work")))
        .toEqual(["l@m"]);
    });
  });

  describe("managed settings", () => {
    it("override every other file in both directions", async () => {
      await using tmp = await createTempDir();
      const managed = join(tmp.path, "managed");
      const project = join(tmp.path, "project");
      await writeJson(join(project, ".claude", "settings.local.json"), {
        enabledPlugins: { "forced@m": false, "blocked@m": true },
      });
      await writeJson(join(managed, "managed-settings.json"), {
        enabledPlugins: { "forced@m": true, "blocked@m": false },
      });
      expect(await enabledIn(join(tmp.path, "config"), project, "", managed))
        .toEqual(["forced@m"]);
    });

    it("merge drop-in files after the base file in alphabetical order", async () => {
      await using tmp = await createTempDir();
      const managed = join(tmp.path, "managed");
      const dropIns = join(managed, "managed-settings.d");
      await writeJson(join(managed, "managed-settings.json"), {
        enabledPlugins: { "base@m": true, "later@m": true, "kept@m": true },
      });
      await writeJson(join(dropIns, "20-second.json"), {
        enabledPlugins: { "later@m": true, "first@m": true },
      });
      await writeJson(join(dropIns, "10-first.json"), {
        enabledPlugins: { "later@m": false, "first@m": false },
      });
      await writeJson(join(dropIns, "30-third.json"), {
        enabledPlugins: { "base@m": false },
      });
      expect(await enabledIn(join(tmp.path, "config"), tmp.path, "", managed))
        .toEqual(["first@m", "kept@m", "later@m"]);
    });

    it("ignore hidden and non-JSON drop-in files", async () => {
      await using tmp = await createTempDir();
      const managed = join(tmp.path, "managed");
      const dropIns = join(managed, "managed-settings.d");
      await writeJson(join(tmp.path, "config", "settings.json"), {
        enabledPlugins: { "a@m": true, "b@m": true },
      });
      await writeJson(join(dropIns, ".hidden.json"), {
        enabledPlugins: { "a@m": false },
      });
      await writeJson(join(dropIns, "notes.txt"), {
        enabledPlugins: { "b@m": false },
      });
      expect(await enabledIn(join(tmp.path, "config"), tmp.path, "", managed))
        .toEqual(["a@m", "b@m"]);
    });

    it("are read from drop-in files alone without a base file", async () => {
      await using tmp = await createTempDir();
      const managed = join(tmp.path, "managed");
      await writeJson(
        join(managed, "managed-settings.d", "10-plugins.json"),
        enabling("d@m"),
      );
      expect(await enabledIn(join(tmp.path, "config"), tmp.path, "", managed))
        .toEqual(["d@m"]);
    });

    it("are not read when no managed directory is given", async () => {
      await using tmp = await createTempDir();
      const managed = join(tmp.path, "managed");
      await writeJson(
        join(managed, "managed-settings.json"),
        enabling("m@m"),
      );
      expect(await enabledIn(join(tmp.path, "config"), tmp.path)).toEqual([]);
    });
  });
});
