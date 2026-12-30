/**
 * Runs once when the server starts: loads the knowledge base and the local embedding model, so the first
 * question doesn't wait for them (loading the model takes several seconds, more on a cold disk).
 */
export async function register() {
  // Written as a positive check so the bundler leaves this import out of the edge build (middleware).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { warmUp } = await import("./lib/warmup");
    void warmUp(); // the server accepts requests meanwhile
  }
}
