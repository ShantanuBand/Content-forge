import axios from "axios";
import { env } from "../../config/env.js";
import { sha256 } from "../../utils/security.js";

const DIMENSIONS = env.EMBEDDING_DIMENSIONS || 384;
const CACHE_LIMIT = 1000;
const embeddingCache = new Map();

function setCache(key, value) {
  if (embeddingCache.size >= CACHE_LIMIT) {
    const oldestKey = embeddingCache.keys().next().value;
    embeddingCache.delete(oldestKey);
  }
  embeddingCache.set(key, value);
}

/**
 * FNV-1a 32-bit hash for deterministic feature hashing into fixed 384-dim vector space.
 */
function fnv1a(str, seed = 2166136261) {
  let hash = seed;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function normalizeVector(vec) {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

/**
 * Deterministic 384-dim local semantic feature-hashed embedding (tokens + bigrams + char 3-grams).
 * Ensures zero external outage failure and consistent dimensions when OpenAI/Gemini embeddings
 * are unavailable (e.g. Groq-only or offline environments).
 */
export function computeLocalEmbedding(text, dims = DIMENSIONS) {
  const vec = new Array(dims).fill(0);
  const normalized = (text || "").toLowerCase().replace(/[^a-z0-9_+#.\s-]/g, " ");
  const tokens = normalized.split(/\s+/).filter((t) => t.length >= 2);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const h1 = fnv1a(tok, 2166136261);
    const sign1 = (fnv1a(tok, 16777619) & 1) === 0 ? 1 : -1;
    vec[h1 % dims] += 2.0 * sign1;

    // Word bigrams
    if (i + 1 < tokens.length) {
      const bigram = `${tok}_${tokens[i + 1]}`;
      const h2 = fnv1a(bigram, 2166136261);
      const sign2 = (fnv1a(bigram, 16777619) & 1) === 0 ? 1 : -1;
      vec[h2 % dims] += 1.5 * sign2;
    }

    // Character 3-grams for morphological similarity (e.g. compile/compiler/compiling)
    if (tok.length >= 3) {
      for (let j = 0; j <= tok.length - 3; j++) {
        const tri = tok.slice(j, j + 3);
        const h3 = fnv1a(tri, 2166136261);
        const sign3 = (fnv1a(tri, 16777619) & 1) === 0 ? 1 : -1;
        vec[h3 % dims] += 0.6 * sign3;
      }
    }
  }

  return normalizeVector(vec);
}

async function withBoundedRetry(fn, { maxRetries = 2, baseDelayMs = 120 } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = err?.response?.status || err?.status || 0;
      // Never retry invalid credentials (401/403)
      if (status === 401 || status === 403) {
        err.isAuthError = true;
        throw err;
      }
      // Retry only transient rate limits (429) or 5xx/network errors
      const retryable = status === 429 || status >= 500 || !status;
      if (!retryable || attempt === maxRetries) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

async function fetchOpenAIEmbedding(text) {
  if (!env.OPENAI_API_KEY || !env.OPENAI_API_KEY.startsWith("sk-")) return null;
  return withBoundedRetry(async () => {
    const res = await axios.post(
      "https://api.openai.com/v1/embeddings",
      {
        model: "text-embedding-3-small",
        input: text.slice(0, 8000),
        dimensions: DIMENSIONS
      },
      {
        headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
        timeout: 8000
      }
    );
    const emb = res.data?.data?.[0]?.embedding;
    if (Array.isArray(emb) && emb.length === DIMENSIONS) {
      return { embedding: normalizeVector(emb), model: "openai/text-embedding-3-small" };
    }
    return null;
  });
}

async function fetchGeminiEmbedding(text) {
  if (!env.GEMINI_KEY || env.GEMINI_KEY.length < 10) return null;
  return withBoundedRetry(async () => {
    const res = await axios.post(
      "https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent",
      {
        model: "models/text-embedding-004",
        content: { parts: [{ text: text.slice(0, 8000) }] },
        outputDimensionality: DIMENSIONS
      },
      {
        headers: { "x-goog-api-key": env.GEMINI_KEY },
        timeout: 8000
      }
    );
    const emb = res.data?.embedding?.values;
    if (Array.isArray(emb) && emb.length === DIMENSIONS) {
      return { embedding: normalizeVector(emb), model: "gemini/text-embedding-004" };
    }
    return null;
  });
}

export async function generateEmbedding(text, { strictExternal = false } = {}) {
  const clean = (text || "").trim();
  if (!clean) {
    throw new Error("Cannot generate embedding for empty text");
  }

  const cacheKey = sha256(`${DIMENSIONS}:${clean}`);
  if (!strictExternal && embeddingCache.has(cacheKey)) {
    return embeddingCache.get(cacheKey);
  }

  let result = null;
  let externalError = null;

  const hasOpenAI = Boolean(env.OPENAI_API_KEY && env.OPENAI_API_KEY.startsWith("sk-"));
  const hasGemini = Boolean(env.GEMINI_KEY && env.GEMINI_KEY.length >= 10);

  if (hasOpenAI) {
    try {
      result = await fetchOpenAIEmbedding(clean);
    } catch (err) {
      externalError = err;
    }
  }
  if (!result && hasGemini) {
    try {
      result = await fetchGeminiEmbedding(clean);
    } catch (err) {
      externalError = externalError || err;
    }
  }

  if (!result && strictExternal && externalError) {
    throw externalError;
  }

  if (!result) {
    result = {
      embedding: computeLocalEmbedding(clean, DIMENSIONS),
      model: "local/semantic-hash-384"
    };
  }

  const finalResult = {
    embedding: result.embedding,
    model: result.model,
    dimensions: DIMENSIONS,
    fallbackUsed: Boolean(externalError)
  };
  if (!strictExternal) {
    setCache(cacheKey, finalResult);
  }
  return finalResult;
}

export async function generateEmbeddingsBatch(texts = []) {
  const results = [];
  for (const text of texts) {
    results.push(await generateEmbedding(text));
  }
  return results;
}

export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}
