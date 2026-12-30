/** Runs once when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { warmUpEngines } = await import("./server/engines/index.ts");
  warmUpEngines();
}
