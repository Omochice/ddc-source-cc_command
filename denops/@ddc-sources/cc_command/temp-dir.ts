/**
 * A temporary directory that is removed with its contents when disposed.
 */
export type TempDir = AsyncDisposable & {
  /** Absolute path of the directory. */
  path: string;
};

/**
 * Creates a temporary directory for the scope of an `await using` declaration.
 */
export async function createTempDir(): Promise<TempDir> {
  const path = await Deno.makeTempDir();
  return {
    path,
    [Symbol.asyncDispose]: () => Deno.remove(path, { recursive: true }),
  };
}
