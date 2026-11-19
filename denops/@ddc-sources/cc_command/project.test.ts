import { describe, it } from "jsr:@std/testing@1/bdd";
import { expect } from "jsr:@std/expect@1";
import { join } from "jsr:@std/path@1";
import { collectProjectCommandsAndSkills } from "./project.ts";

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir();
  try {
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

async function writeSkill(
  base: string,
  directoryName: string,
  description: string,
  name = "",
): Promise<void> {
  const dir = join(base, ".claude", "skills", directoryName);
  await Deno.mkdir(dir, { recursive: true });
  const nameLine = name === "" ? "" : `name: ${name}\n`;
  await Deno.writeTextFile(
    join(dir, "SKILL.md"),
    `---\n${nameLine}description: ${description}\n---\n`,
  );
}

async function writeCommand(
  base: string,
  name: string,
  description: string,
): Promise<void> {
  const dir = join(base, ".claude", "commands");
  await Deno.mkdir(dir, { recursive: true });
  await Deno.writeTextFile(
    join(dir, `${name}.md`),
    `---\ndescription: ${description}\n---\n`,
  );
}

async function initRepo(dir: string): Promise<void> {
  await Deno.mkdir(join(dir, ".git"), { recursive: true });
}

async function linkWorktree(main: string, worktree: string): Promise<void> {
  const gitDir = join(main, ".git", "worktrees", "wt");
  await Deno.mkdir(gitDir, { recursive: true });
  await Deno.writeTextFile(join(gitDir, "commondir"), "../..\n");
  await Deno.mkdir(worktree, { recursive: true });
  await Deno.writeTextFile(join(worktree, ".git"), `gitdir: ${gitDir}\n`);
}

function words(items: { word: string }[]): string[] {
  return items.map((item) => item.word).sort();
}

describe("collectProjectCommandsAndSkills", () => {
  describe("inside a git repository", () => {
    it("collects from the starting directory and every parent up to the repository root", async () => {
      await withTempDir(async (tmp) => {
        const repo = join(tmp, "repo");
        await initRepo(repo);
        await writeSkill(repo, "root-skill", "root");
        await writeSkill(join(repo, "packages"), "pkg-skill", "pkg");
        await writeCommand(join(repo, "packages"), "pkg-cmd", "pkg");
        await writeSkill(join(repo, "packages", "web"), "web-skill", "web");
        const start = join(repo, "packages", "web", "src");
        await Deno.mkdir(start, { recursive: true });

        const items = await collectProjectCommandsAndSkills(
          start,
          join(tmp, "home"),
        );

        expect(words(items)).toEqual([
          "/pkg-cmd",
          "/pkg-skill",
          "/root-skill",
          "/web-skill",
        ]);
      });
    });

    it("does not look above the repository root", async () => {
      await withTempDir(async (tmp) => {
        await writeSkill(tmp, "outside", "outside");
        const repo = join(tmp, "repo");
        await initRepo(repo);
        await writeSkill(repo, "inside", "inside");

        const items = await collectProjectCommandsAndSkills(
          repo,
          join(tmp, "home"),
        );

        expect(words(items)).toEqual(["/inside"]);
      });
    });

    it("does not load skills from directories below the starting directory", async () => {
      await withTempDir(async (tmp) => {
        const repo = join(tmp, "repo");
        await initRepo(repo);
        await writeSkill(join(repo, "apps", "web"), "deploy", "nested");

        const items = await collectProjectCommandsAndSkills(
          repo,
          join(tmp, "home"),
        );

        expect(items).toEqual([]);
      });
    });

    it("never treats the home directory's .claude as a project's", async () => {
      await withTempDir(async (tmp) => {
        const home = join(tmp, "home");
        await initRepo(home);
        await writeSkill(home, "personal", "personal");
        await writeSkill(join(home, "work"), "work", "work");
        const start = join(home, "work", "src");
        await Deno.mkdir(start, { recursive: true });

        const items = await collectProjectCommandsAndSkills(start, home);

        expect(words(items)).toEqual(["/work"]);
      });
    });

    it("offers a command defined at several levels once", async () => {
      await withTempDir(async (tmp) => {
        const repo = join(tmp, "repo");
        await initRepo(repo);
        await writeCommand(repo, "build", "root build");
        await writeCommand(join(repo, "sub"), "build", "sub build");

        const items = await collectProjectCommandsAndSkills(
          join(repo, "sub"),
          join(tmp, "home"),
        );

        expect(items).toEqual([{ word: "/build", info: "root build" }]);
      });
    });
  });

  describe("skills sharing a name across levels", () => {
    it("qualifies the nested skill by its directory path", async () => {
      await withTempDir(async (tmp) => {
        const repo = join(tmp, "repo");
        await initRepo(repo);
        await writeSkill(repo, "deploy", "root deploy");
        await writeSkill(join(repo, "apps", "web"), "deploy", "web deploy");

        const items = await collectProjectCommandsAndSkills(
          join(repo, "apps", "web"),
          join(tmp, "home"),
        );

        expect(items).toEqual([
          { word: "/deploy", info: "root deploy" },
          { word: "/apps/web:deploy", info: "web deploy" },
        ]);
      });
    });

    it("qualifies every level below the outermost one", async () => {
      await withTempDir(async (tmp) => {
        const repo = join(tmp, "repo");
        await initRepo(repo);
        await writeSkill(repo, "deploy", "root");
        await writeSkill(join(repo, "packages"), "deploy", "packages");
        await writeSkill(join(repo, "packages", "a"), "deploy", "a");

        const items = await collectProjectCommandsAndSkills(
          join(repo, "packages", "a"),
          join(tmp, "home"),
        );

        expect(words(items)).toEqual([
          "/deploy",
          "/packages/a:deploy",
          "/packages:deploy",
        ]);
      });
    });

    it("qualifies by the skill directory name when the frontmatter name clashes", async () => {
      await withTempDir(async (tmp) => {
        const repo = join(tmp, "repo");
        await initRepo(repo);
        await writeSkill(repo, "deploy", "root");
        await writeSkill(join(repo, "web"), "ship-it", "web", "deploy");

        const items = await collectProjectCommandsAndSkills(
          join(repo, "web"),
          join(tmp, "home"),
        );

        expect(words(items)).toEqual(["/deploy", "/web:ship-it"]);
      });
    });

    it("keeps the plain name of a nested skill that clashes with nothing", async () => {
      await withTempDir(async (tmp) => {
        const repo = join(tmp, "repo");
        await initRepo(repo);
        await writeSkill(repo, "deploy", "root");
        await writeSkill(join(repo, "web"), "lint", "web");

        const items = await collectProjectCommandsAndSkills(
          join(repo, "web"),
          join(tmp, "home"),
        );

        expect(words(items)).toEqual(["/deploy", "/lint"]);
      });
    });
  });

  describe("in a linked worktree", () => {
    it("stops at the worktree root when the worktree has its own skills", async () => {
      await withTempDir(async (tmp) => {
        const main = join(tmp, "main");
        await initRepo(main);
        await writeSkill(main, "main-skill", "main");
        const worktree = join(main, ".wt", "feature");
        await linkWorktree(main, worktree);
        await writeSkill(worktree, "wt-skill", "worktree");

        const items = await collectProjectCommandsAndSkills(
          join(worktree),
          join(tmp, "home"),
        );

        expect(words(items)).toEqual(["/wt-skill"]);
      });
    });

    it("falls back to the main checkout's skills when the worktree root has none", async () => {
      await withTempDir(async (tmp) => {
        const main = join(tmp, "main");
        await initRepo(main);
        await writeSkill(main, "main-skill", "main");
        const worktree = join(tmp, "worktrees", "feature");
        await linkWorktree(main, worktree);
        await writeSkill(join(worktree, "sub"), "sub-skill", "sub");

        const items = await collectProjectCommandsAndSkills(
          join(worktree, "sub"),
          join(tmp, "home"),
        );

        expect(words(items)).toEqual(["/main-skill", "/sub-skill"]);
      });
    });

    it("treats the main checkout's skills as the worktree root's in a clash", async () => {
      await withTempDir(async (tmp) => {
        const main = join(tmp, "main");
        await initRepo(main);
        await writeSkill(main, "deploy", "main");
        const worktree = join(tmp, "worktrees", "feature");
        await linkWorktree(main, worktree);
        await writeSkill(join(worktree, "sub"), "deploy", "sub");

        const items = await collectProjectCommandsAndSkills(
          join(worktree, "sub"),
          join(tmp, "home"),
        );

        expect(items).toEqual([
          { word: "/deploy", info: "main" },
          { word: "/sub:deploy", info: "sub" },
        ]);
      });
    });

    it("does not fall back to a main checkout at the home directory", async () => {
      await withTempDir(async (tmp) => {
        const home = join(tmp, "home");
        await initRepo(home);
        await writeSkill(home, "personal", "personal");
        const worktree = join(tmp, "worktrees", "dotfiles");
        await linkWorktree(home, worktree);

        const items = await collectProjectCommandsAndSkills(worktree, home);

        expect(items).toEqual([]);
      });
    });

    it("falls back for commands independently of skills", async () => {
      await withTempDir(async (tmp) => {
        const main = join(tmp, "main");
        await initRepo(main);
        await writeSkill(main, "main-skill", "main");
        await writeCommand(main, "main-cmd", "main");
        const worktree = join(tmp, "worktrees", "feature");
        await linkWorktree(main, worktree);
        await writeSkill(worktree, "wt-skill", "worktree");

        const items = await collectProjectCommandsAndSkills(
          worktree,
          join(tmp, "home"),
        );

        expect(words(items)).toEqual(["/main-cmd", "/wt-skill"]);
      });
    });
  });

  describe("outside a git repository", () => {
    it("reads only the nearest .claude directory", async () => {
      await withTempDir(async (tmp) => {
        await writeSkill(tmp, "outer", "outer");
        await writeSkill(join(tmp, "inner"), "inner", "inner");
        const start = join(tmp, "inner", "deeper");
        await Deno.mkdir(start, { recursive: true });

        const items = await collectProjectCommandsAndSkills(
          start,
          join(tmp, "home"),
        );

        expect(words(items)).toEqual(["/inner"]);
      });
    });

    it("never treats the home directory's .claude as a project's", async () => {
      await withTempDir(async (tmp) => {
        const home = join(tmp, "home");
        await writeSkill(home, "personal", "personal");
        const start = join(home, "notes");
        await Deno.mkdir(start, { recursive: true });

        const items = await collectProjectCommandsAndSkills(start, home);

        expect(items).toEqual([]);
      });
    });
  });
});
