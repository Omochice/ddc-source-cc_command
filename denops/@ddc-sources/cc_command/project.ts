import type { Item } from "jsr:@shougo/ddc-vim@10.3.0/types";
import { dirname, join } from "jsr:@std/path@1.1.6";

import { pathKind } from "./fs.ts";
import { canonicalPath, findCheckout } from "./git-root.ts";
import {
  collectCommands,
  collectSkills,
  findProjectClaudeDir,
  prefixedSkillWord,
} from "./user-define.ts";

/**
 * The kinds of project `.claude` subdirectory that hold slash commands.
 */
export type ProjectDirKind = "skills" | "commands";

/**
 * Lists the project `.claude/<kind>` directories that apply to a session
 * started in `cwd`, outermost first.
 *
 * Inside a git repository, every directory from `cwd` up to the checkout root
 * contributes, as Claude Code loads project skills from each of them.
 * A linked worktree whose root lacks the directory reads the main checkout's
 * in its place, because an untracked `.claude` never reaches the worktree.
 * Outside a repository, only the nearest `.claude` directory does.
 * The home directory and anything above it are never treated as a project,
 * because `~/.claude` holds the personal configuration.
 *
 * @param kind Which subdirectory of `.claude` to look for.
 * @param cwd The session's working directory.
 * @param homeDir The user's home directory.
 * @returns Absolute paths of the existing directories.
 */
export async function findProjectDirs(
  kind: ProjectDirKind,
  cwd: string,
  homeDir: string,
): Promise<string[]> {
  const checkout = await findCheckout(cwd);
  if (checkout == null) {
    const nearest = await findProjectClaudeDir(cwd, homeDir);
    return nearest == null ? [] : [join(nearest, kind)];
  }
  const home = await canonicalPath(homeDir);
  const levels = ancestorsUpTo(await canonicalPath(cwd), checkout.root, home);
  const found: string[] = [];
  for (const level of levels) {
    const dir = await existingDir(join(level, ".claude", kind)) ??
      (level === checkout.root && checkout.main !== checkout.root &&
          checkout.main !== home
        ? await existingDir(join(checkout.main, ".claude", kind))
        : null);
    if (dir != null) {
      found.push(dir);
    }
  }
  return found;
}

async function existingDir(path: string): Promise<string | null> {
  return await pathKind(path) === "directory" ? path : null;
}

/**
 * Lists `start` and its ancestors up to `root`, outermost first, leaving out
 * `home` and everything above it.
 */
function ancestorsUpTo(start: string, root: string, home: string): string[] {
  const levels: string[] = [];
  let current = start;
  while (current !== home) {
    levels.unshift(current);
    const parent = dirname(current);
    if (current === root || parent === current) {
      break;
    }
    current = parent;
  }
  return levels;
}

/**
 * Collects the project commands and skills that apply to a session started
 * in `cwd`.
 *
 * A command defined at several levels is offered once, with the description
 * of the outermost definition.
 *
 * @param cwd The session's working directory.
 * @param homeDir The user's home directory.
 */
export async function collectProjectCommandsAndSkills(
  cwd: string,
  homeDir: string,
): Promise<Item[]> {
  const [commandDirs, skillDirs] = await Promise.all([
    findProjectDirs("commands", cwd, homeDir),
    findProjectDirs("skills", cwd, homeDir),
  ]);
  const [commands, skills] = await Promise.all([
    Promise.all(commandDirs.map((dir) => collectCommands(dir, []))),
    Promise.all(
      skillDirs.map((dir) => collectSkills(dir, prefixedSkillWord([]))),
    ),
  ]);
  return [...uniqueByWord(commands.flat()), ...skills.flat()];
}

function uniqueByWord(items: Item[]): Item[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.word)) {
      return false;
    }
    seen.add(item.word);
    return true;
  });
}
