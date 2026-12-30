import { loadStore } from "./kb/store";
import { generateEmbedding } from "./embeddings";

export async function warmUp(): Promise<void> {
  const t0 = Date.now();
  try {
    await Promise.all([loadStore(), generateEmbedding("motorcycle helmet")]);
    console.log(`[warmup] ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } catch (err) {
    // Not fatal: the first question loads them as before, and reports any real problem.
    console.warn("[warmup] skipped:", err instanceof Error ? err.message : err);
  }
}
