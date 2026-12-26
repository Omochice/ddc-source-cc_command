import { describe, it } from "jsr:@std/testing@1/bdd";
import { dedent } from "jsr:@std/text@1.1.0/unstable-dedent";
import { expect } from "jsr:@std/expect@1";
import { dirname, join } from "jsr:@std/path@1";
import type { Item } from "jsr:@shougo/ddc-vim@10.3.0/types";
import { collectPluginContents } from "./plugin-contents.ts";
import type { JsonObject } from "./json.ts";
import { createTempDir } from "./temp-dir.ts";

async function createPlugin(): Promise<AsyncDisposable & { root: string }> {
  const tmp = await createTempDir();
  const root = join(tmp.path, "cache", "mkt", "tools", "1.2.0");
  await Deno.mkdir(root, { recursive: true });
  return { root, [Symbol.asyncDispose]: () => tmp[Symbol.asyncDispose]() };
}

async function write(path: string, text = ""): Promise<void> {
  await Deno.mkdir(dirname(path), { recursive: true });
  await Deno.writeTextFile(path, text);
}

function described(description: string): string {
  return dedent`
    ---
    description: ${description}
    ---
  `;
}

async function writeManifest(root: string, manifest: unknown): Promise<void> {
  await write(
    join(root, ".claude-plugin", "plugin.json"),
    JSON.stringify(manifest),
  );
}

function sorted(items: Item[]): Item[] {
  return [...items].sort((a, b) => a.word.localeCompare(b.word));
}

async function wordsOf(root: string, entry?: JsonObject): Promise<string[]> {
  return (await collectPluginContents(root, "tools@mkt", entry))
    .map((item) => item.word).sort();
}

describe("collectPluginContents", () => {
  describe("namespace", () => {
    it("falls back to the entry name without a manifest name", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "commands", "hello.md"));
      expect(await wordsOf(root)).toEqual(["/tools:hello"]);
    });

    it("uses the manifest name", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { name: "renamed" });
      await write(join(root, "commands", "hello.md"));
      expect(await wordsOf(root)).toEqual(["/renamed:hello"]);
    });
  });

  describe("manifest commands", () => {
    it("replaces the default commands directory with a declared one", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { commands: "./custom" });
      await write(join(root, "commands", "default.md"));
      await write(join(root, "custom", "deploy.md"));
      await write(join(root, "custom", "team", "ship.md"));
      expect(await wordsOf(root)).toEqual([
        "/tools:deploy",
        "/tools:team:ship",
      ]);
    });

    it("accepts a list of command files and directories", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, {
        commands: ["./one.md", "./more/", "./notes.txt"],
      });
      await write(join(root, "one.md"), described("first"));
      await write(join(root, "more", "two.md"));
      await write(join(root, "notes.txt"));
      const items = await collectPluginContents(root, "tools@mkt");
      expect(sorted(items)).toEqual([
        { word: "/tools:one", info: "first" },
        { word: "/tools:two" },
      ]);
    });

    it("names commands of an object map after their keys", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, {
        commands: {
          status: { source: "./commands/status.md" },
          about: { content: `${described("inline")}\nExplain this plugin.` },
          summary: {
            source: "./commands/summary.md",
            description: "from the manifest",
          },
          bare: { content: "No frontmatter." },
        },
      });
      await write(join(root, "commands", "status.md"), described("on file"));
      await write(
        join(root, "commands", "summary.md"),
        described("overridden"),
      );
      await write(join(root, "commands", "unlisted.md"));
      const items = await collectPluginContents(root, "tools@mkt");
      expect(sorted(items)).toEqual([
        { word: "/tools:about", info: "inline" },
        { word: "/tools:bare" },
        { word: "/tools:status", info: "on file" },
        { word: "/tools:summary", info: "from the manifest" },
      ]);
    });

    it("skips object map entries whose source is missing", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, {
        commands: { gone: { source: "./missing.md" } },
      });
      expect(await wordsOf(root)).toEqual([]);
    });

    it("ignores paths that escape the plugin directory", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, {
        commands: ["../outside.md", "./inside.md"],
      });
      await write(join(root, "..", "outside.md"));
      await write(join(root, "inside.md"));
      expect(await wordsOf(root)).toEqual(["/tools:inside"]);
    });
  });

  describe("marketplace entry commands", () => {
    it("adds to the default commands directory", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "commands", "hello.md"));
      await write(join(root, "extra", "deploy.md"));
      expect(await wordsOf(root, { commands: "./extra" })).toEqual([
        "/tools:deploy",
        "/tools:hello",
      ]);
    });

    it("adds to the commands the manifest declares", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { commands: ["./custom/"] });
      await write(join(root, "commands", "default.md"));
      await write(join(root, "custom", "ship.md"));
      await write(join(root, "extra.md"));
      expect(await wordsOf(root, { commands: ["./extra.md"] })).toEqual([
        "/tools:extra",
        "/tools:ship",
      ]);
    });

    it("loads only the source entries of an object map", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "cmds", "status.md"), described("on file"));
      const items = await collectPluginContents(root, "tools@mkt", {
        commands: {
          status: { source: "./cmds/status.md" },
          about: { content: `${described("inline")}Explain.` },
        },
      });
      expect(items).toEqual([{ word: "/tools:status", info: "on file" }]);
    });

    it("does not repeat a command the default scan already found", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "commands", "hello.md"));
      expect(await wordsOf(root, { commands: "./commands/" })).toEqual([
        "/tools:hello",
      ]);
    });

    it("ignores paths that escape the plugin directory", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "..", "outside.md"));
      expect(await wordsOf(root, { commands: "../outside.md" }))
        .toEqual([]);
    });
  });

  describe("manifest skills", () => {
    it("adds declared skill directories to the default one", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { skills: ["./extra", "./skills/"] });
      await write(join(root, "skills", "lint", "SKILL.md"));
      await write(join(root, "extra", "format", "SKILL.md"));
      expect(await wordsOf(root)).toEqual(["/tools:format", "/tools:lint"]);
    });

    it("loads a declared folder holding SKILL.md as one skill", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { skills: "./review" });
      await write(join(root, "review", "SKILL.md"), described("review it"));
      await write(join(root, "review", "nested", "SKILL.md"));
      const items = await collectPluginContents(root, "tools@mkt");
      expect(items).toEqual([{ word: "/tools:review", info: "review it" }]);
    });

    it("does not repeat a skill reached through two locations", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { skills: "./skills/a" });
      await write(join(root, "skills", "a", "SKILL.md"));
      await write(join(root, "skills", "b", "SKILL.md"));
      expect(await wordsOf(root)).toEqual(["/tools:a", "/tools:b"]);
    });

    it("ignores skill paths that escape the plugin directory", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { skills: "../elsewhere" });
      await write(join(root, "..", "elsewhere", "x", "SKILL.md"));
      expect(await wordsOf(root)).toEqual([]);
    });

    it("replaces characters Claude Code does not keep in skill names", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "skills", "foo.bar baz", "SKILL.md"));
      expect(await wordsOf(root)).toEqual(["/tools:foo-bar-baz"]);
    });
  });

  describe("user-invocable: false", () => {
    const hidden = dedent`
      ---
      user-invocable: false
      ---
    `;

    it("omits a hidden command, skill and root skill", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "commands", "cmd.md"), hidden);
      await write(join(root, "commands", "ok.md"));
      await write(join(root, "skills", "bg", "SKILL.md"), hidden);
      expect(await wordsOf(root)).toEqual(["/tools:ok"]);
    });

    it("does not scan the children of a hidden declared skill folder", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { skills: "./one" });
      await write(join(root, "one", "SKILL.md"), hidden);
      await write(join(root, "one", "nested", "SKILL.md"));
      expect(await wordsOf(root)).toEqual([]);
    });

    it("omits a hidden root SKILL.md", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "SKILL.md"), hidden);
      expect(await wordsOf(root)).toEqual([]);
    });

    it("omits a command map entry with hidden inline content", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, {
        commands: { a: { content: hidden }, b: { content: "body" } },
      });
      expect(await wordsOf(root)).toEqual(["/tools:b"]);
    });
  });

  describe("marketplace entry skills", () => {
    async function wordsOf(
      root: string,
      entry: JsonObject,
    ): Promise<string[]> {
      return (await collectPluginContents(root, "tools@mkt", entry))
        .map((item) => item.word).sort();
    }

    it("adds declared skill directories to the default one", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "skills", "lint", "SKILL.md"));
      await write(join(root, "extra", "format", "SKILL.md"));
      expect(await wordsOf(root, { skills: ["./extra"] })).toEqual([
        "/tools:format",
        "/tools:lint",
      ]);
    });

    it("adds to the skills the manifest declares", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { skills: "./more" });
      await write(join(root, "skills", "lint", "SKILL.md"));
      await write(join(root, "more", "check", "SKILL.md"));
      await write(join(root, "extra", "format", "SKILL.md"));
      expect(await wordsOf(root, { skills: "./extra" })).toEqual([
        "/tools:check",
        "/tools:format",
        "/tools:lint",
      ]);
    });

    it("ignores paths that are missing, files, or outside the plugin", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "skills", "lint", "SKILL.md"));
      await write(join(root, "file", "SKILL.md"));
      await write(join(root, "..", "elsewhere", "x", "SKILL.md"));
      expect(
        await wordsOf(root, {
          skills: ["./missing", "./file/SKILL.md", "../elsewhere"],
        }),
      ).toEqual(["/tools:lint"]);
    });

    describe("when the plugin is the marketplace root", () => {
      it("loads only the listed subdirectories", async () => {
        await using plugin = await createPlugin();
        const { root } = plugin;
        await write(join(root, "skills", "a", "SKILL.md"));
        await write(join(root, "skills", "b", "SKILL.md"));
        expect(
          await wordsOf(root, { source: "./", skills: ["./skills/a"] }),
        ).toEqual(["/tools:a"]);
      });

      it("drops the skills the manifest declares", async () => {
        await using plugin = await createPlugin();
        const { root } = plugin;
        await writeManifest(root, { skills: "./more" });
        await write(join(root, "more", "check", "SKILL.md"));
        await write(join(root, "extra", "format", "SKILL.md"));
        expect(await wordsOf(root, { source: ".", skills: "./extra" }))
          .toEqual(["/tools:format"]);
      });

      it("keeps the default directory when it is listed", async () => {
        await using plugin = await createPlugin();
        const { root } = plugin;
        await write(join(root, "skills", "lint", "SKILL.md"));
        await write(join(root, "extra", "format", "SKILL.md"));
        expect(
          await wordsOf(root, {
            source: "./",
            skills: ["./skills/", "./extra"],
          }),
        ).toEqual(["/tools:format", "/tools:lint"]);
      });

      it("loads none when every listed path escapes the plugin", async () => {
        await using plugin = await createPlugin();
        const { root } = plugin;
        await write(join(root, "skills", "lint", "SKILL.md"));
        expect(await wordsOf(root, { source: "./", skills: ["../x"] }))
          .toEqual([]);
      });

      it("changes nothing when the listed paths are missing", async () => {
        await using plugin = await createPlugin();
        const { root } = plugin;
        await write(join(root, "skills", "lint", "SKILL.md"));
        expect(
          await wordsOf(root, { source: "./", skills: ["./missing"] }),
        ).toEqual(["/tools:lint"]);
      });
    });

    describe("with a SKILL.md at the plugin root", () => {
      it("keeps it when plugin.json is present", async () => {
        await using plugin = await createPlugin();
        const { root } = plugin;
        await writeManifest(root, {});
        await write(join(root, "SKILL.md"));
        await write(join(root, "extra", "format", "SKILL.md"));
        expect(await wordsOf(root, { skills: "./extra" })).toEqual([
          "/tools:1-2-0",
          "/tools:format",
        ]);
      });

      it("drops it when the entry stands in for plugin.json", async () => {
        await using plugin = await createPlugin();
        const { root } = plugin;
        await write(join(root, "SKILL.md"));
        await write(join(root, "extra", "format", "SKILL.md"));
        expect(await wordsOf(root, { skills: "./extra" })).toEqual([
          "/tools:format",
        ]);
      });
    });
  });

  describe("marketplace entry with strict set to false", () => {
    it("offers nothing when it declares components beside plugin.json", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, {});
      await write(join(root, "commands", "hello.md"));
      await write(join(root, "skills", "lint", "SKILL.md"));
      expect(await wordsOf(root, { strict: false, agents: "./agents" }))
        .toEqual([]);
    });

    it("leaves plugin.json in charge when it declares no components", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, {});
      await write(join(root, "commands", "hello.md"));
      expect(await wordsOf(root, { strict: false, description: "tools" }))
        .toEqual(["/tools:hello"]);
    });

    it("serves as the manifest without plugin.json", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "commands", "hello.md"));
      await write(join(root, "extra", "ship.md"));
      expect(await wordsOf(root, { strict: false, commands: "./extra" }))
        .toEqual(["/tools:hello", "/tools:ship"]);
    });
  });

  describe("skill frontmatter name", () => {
    it("replaces the directory name after the namespace", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(
        join(root, "skills", "review", "SKILL.md"),
        dedent`
          ---
          name: fancy.check
          ---
        `,
      );
      expect(await wordsOf(root)).toEqual(["/tools:fancy.check"]);
    });

    it("is not prefixed twice when it already carries the namespace", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(
        join(root, "skills", "review", "SKILL.md"),
        dedent`
          ---
          name: tools:fancy
          ---
        `,
      );
      expect(await wordsOf(root)).toEqual(["/tools:fancy"]);
    });

    it("names a root SKILL.md", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(
        join(root, "SKILL.md"),
        dedent`
          ---
          name: review
          ---
        `,
      );
      expect(await wordsOf(root)).toEqual(["/tools:review"]);
    });

    it("does not rename commands", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(
        join(root, "commands", "hello.md"),
        dedent`
          ---
          name: other
          ---
        `,
      );
      expect(await wordsOf(root)).toEqual(["/tools:hello"]);
    });
  });

  describe("SKILL.md at the plugin root", () => {
    it("loads as one skill named after the plugin directory", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "SKILL.md"), described("whole plugin"));
      await write(join(root, "nested", "SKILL.md"));
      const items = await collectPluginContents(root, "tools@mkt");
      expect(items).toEqual([{ word: "/tools:1-2-0", info: "whole plugin" }]);
    });

    it("is ignored when a skills directory exists", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await write(join(root, "SKILL.md"));
      await write(join(root, "skills", "lint", "SKILL.md"));
      expect(await wordsOf(root)).toEqual(["/tools:lint"]);
    });

    it("is ignored when the manifest declares skills", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { skills: "./extra" });
      await write(join(root, "SKILL.md"));
      await write(join(root, "extra", "format", "SKILL.md"));
      expect(await wordsOf(root)).toEqual(["/tools:format"]);
    });

    it("loads when the manifest declares the plugin root", async () => {
      await using plugin = await createPlugin();
      const { root } = plugin;
      await writeManifest(root, { skills: "." });
      await write(join(root, "SKILL.md"));
      await write(join(root, "skills", "lint", "SKILL.md"));
      expect(await wordsOf(root)).toEqual(["/tools:1-2-0", "/tools:lint"]);
    });
  });
});
