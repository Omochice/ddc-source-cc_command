import { describe, it } from "jsr:@std/testing@1/bdd";
import { expect } from "jsr:@std/expect@1";
import { join } from "jsr:@std/path@1";
import { canonicalPath, findCheckout, findGitRoot } from "./git-root.ts";
import { createTempDir } from "./temp-dir.ts";

async function linkWorktree(main: string, worktree: string): Promise<void> {
  const gitDir = join(main, ".git", "worktrees", "wt");
  await Deno.mkdir(gitDir, { recursive: true });
  await Deno.writeTextFile(join(gitDir, "commondir"), "../..\n");
  await Deno.mkdir(worktree, { recursive: true });
  await Deno.writeTextFile(join(worktree, ".git"), `gitdir: ${gitDir}\n`);
}

describe("findGitRoot", () => {
  it("returns null outside a repository", async () => {
    await using tmp = await createTempDir();
    expect(await findGitRoot(tmp.path)).toBeNull();
  });

  it("returns the nearest ancestor holding a .git directory", async () => {
    await using tmp = await createTempDir();
    await Deno.mkdir(join(tmp.path, "repo", ".git"), { recursive: true });
    await Deno.mkdir(join(tmp.path, "repo", "a", "b"), { recursive: true });
    expect(await findGitRoot(join(tmp.path, "repo", "a", "b"))).toBe(
      await canonicalPath(join(tmp.path, "repo")),
    );
  });

  it("finds the repository of a directory that no longer exists", async () => {
    await using tmp = await createTempDir();
    await Deno.mkdir(join(tmp.path, "repo", ".git"), { recursive: true });
    expect(await findGitRoot(join(tmp.path, "repo", "gone"))).toBe(
      await canonicalPath(join(tmp.path, "repo")),
    );
  });

  it("resolves a linked worktree to its main checkout", async () => {
    await using tmp = await createTempDir();
    const main = join(tmp.path, "main");
    const worktree = join(tmp.path, "elsewhere", "wt");
    await linkWorktree(main, worktree);
    expect(await findGitRoot(worktree)).toBe(await canonicalPath(main));
  });

  it("resolves a relative gitdir against the .git file", async () => {
    await using tmp = await createTempDir();
    const main = join(tmp.path, "main");
    const worktree = join(main, ".wt", "feature");
    await linkWorktree(main, worktree);
    await Deno.writeTextFile(
      join(worktree, ".git"),
      "gitdir: ../../.git/worktrees/wt\n",
    );
    expect(await findGitRoot(join(worktree))).toBe(
      await canonicalPath(main),
    );
  });

  it("treats a .git file without commondir as its own root", async () => {
    await using tmp = await createTempDir();
    const moduleDir = join(tmp.path, "super", ".git", "modules", "sub");
    await Deno.mkdir(moduleDir, { recursive: true });
    const sub = join(tmp.path, "super", "sub");
    await Deno.mkdir(sub, { recursive: true });
    await Deno.writeTextFile(join(sub, ".git"), `gitdir: ${moduleDir}\n`);
    expect(await findGitRoot(sub)).toBe(await canonicalPath(sub));
  });
});

describe("findCheckout", () => {
  it("returns null outside a repository", async () => {
    await using tmp = await createTempDir();
    expect(await findCheckout(tmp.path)).toBeNull();
  });

  it("reports one root for both sides of a main checkout", async () => {
    await using tmp = await createTempDir();
    await Deno.mkdir(join(tmp.path, "repo", ".git"), { recursive: true });
    await Deno.mkdir(join(tmp.path, "repo", "a"), { recursive: true });
    const root = await canonicalPath(join(tmp.path, "repo"));
    expect(await findCheckout(join(tmp.path, "repo", "a"))).toEqual({
      root,
      main: root,
    });
  });

  it("separates a worktree nested in its main checkout from that checkout", async () => {
    await using tmp = await createTempDir();
    const main = join(tmp.path, "main");
    const worktree = join(main, ".wt", "feature");
    await linkWorktree(main, worktree);
    await Deno.mkdir(join(worktree, "sub"));
    expect(await findCheckout(join(worktree, "sub"))).toEqual({
      root: await canonicalPath(worktree),
      main: await canonicalPath(main),
    });
  });
});

describe("canonicalPath", () => {
  it("resolves symlinks", async () => {
    await using tmp = await createTempDir();
    await Deno.mkdir(join(tmp.path, "real"));
    await Deno.symlink(join(tmp.path, "real"), join(tmp.path, "link"));
    expect(await canonicalPath(join(tmp.path, "link"))).toBe(
      await Deno.realPath(join(tmp.path, "real")),
    );
  });

  it("falls back to the resolved path when the target is missing", async () => {
    await using tmp = await createTempDir();
    expect(await canonicalPath(join(tmp.path, "missing", "..", "gone"))).toBe(
      join(tmp.path, "gone"),
    );
  });
});
