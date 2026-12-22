import mongoose from "mongoose";
import DocumentChunk from "../../models/DocumentChunk.js";
import Document from "../../models/Document.js";
import { env } from "../../config/env.js";
import { generateEmbedding, computeLocalEmbedding, cosineSimilarity } from "./embeddingService.js";

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "about", "what", "how",
  "does", "can", "are", "was", "were", "your", "have", "has", "will", "explain", "using",
  "is", "it", "in", "on", "to", "of", "or", "by", "an", "as", "at", "be", "do", "go",
  "if", "me", "my", "no", "not", "ok", "so", "up", "us", "we", "which", "who", "why"
]);

const PHRASE_ABBREV_EXPANSIONS = [
  [/\b(binary|octal|decimal|hex|hexadecimal|radix|prime|even|odd|serial|page|port|version)\s+no\.?\b/gi, "$1 number"],
  [/\bwhat\s+is\b/gi, "definition"]
];

const ABBREV_EXPANSIONS = {
  k8s: "kubernetes",
  js: "javascript",
  ts: "typescript",
  pg: "postgresql",
  postgres: "postgresql",
  auth: "authentication",
  authn: "authentication",
  jwt: "json web token",
  db: "database",
  sql: "database",
  nosql: "mongodb",
  async: "asynchronous",
  perf: "performance"
};

function simpleEditDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) dp[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function expandQueryTerms(query = "") {
  let normalizedQuery = (query || "").toLowerCase();
  const isDefinitional = /\b(what\s+is|define|definition\s+of|meaning\s+of)\b/i.test(normalizedQuery);
  for (const [pattern, replacement] of PHRASE_ABBREV_EXPANSIONS) {
    normalizedQuery = normalizedQuery.replace(pattern, replacement);
  }

  const rawTerms = normalizedQuery
    .split(/[^a-z0-9_+#]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const expanded = new Set(rawTerms);
  for (const term of rawTerms) {
    if (ABBREV_EXPANSIONS[term]) {
      for (const expWord of ABBREV_EXPANSIONS[term].split(/\s+/)) {
        expanded.add(expWord);
      }
    }
  }
  return { terms: Array.from(expanded), isDefinitional };
}

function computeLexicalOverlap(query, content) {
  const { terms: qTerms } = expandQueryTerms(query);
  if (qTerms.length === 0) return 0;

  const lowerContent = (content || "").toLowerCase();
  const contentTokens = lowerContent.split(/[^a-z0-9_+#]+/).filter((t) => t.length >= 2);
  const contentTokenSet = new Set(contentTokens);

  let hits = 0;
  for (const term of qTerms) {
    if (contentTokenSet.has(term)) {
      hits += 1;
    } else if (
      term.length >= 4 &&
      contentTokens.some((ct) => ct.startsWith(term) || (ct.length >= 4 && term.startsWith(ct)))
    ) {
      hits += 0.9;
    } else if (term.length >= 5) {
      // Fuzzy spelling tolerance for misspelled query terms (e.g. "kubernets", "authentiction")
      const maxDist = term.length >= 8 ? 2 : 1;
      const fuzzyHit = contentTokens.some(
        (ct) => ct.length >= 4 && ct[0] === term[0] && simpleEditDistance(term, ct) <= maxDist
      );
      if (fuzzyHit) hits += 0.85;
    }
  }
  return Math.min(1, hits / qTerms.length);
}

export async function reindexUserDocuments(userId) {
  const docs = await Document.find({ userId, status: "ready" }).lean();
  let updatedChunks = 0;
  for (const doc of docs) {
    const chunks = await DocumentChunk.find({ documentId: doc._id, userId });
    if (chunks.length === 0) continue;
    for (const chunk of chunks) {
      const emb = await generateEmbedding(chunk.content);
      chunk.embedding = emb.embedding;
      chunk.embeddingModel = emb.model;
      chunk.dimensions = emb.dimensions;
      await chunk.save();
      updatedChunks += 1;
    }
    await Document.updateOne(
      { _id: doc._id },
      { $set: { embeddingModel: chunks[0].embeddingModel, embeddingDimensions: chunks[0].dimensions } }
    );
  }
  return { documentsProcessed: docs.length, chunksReindexed: updatedChunks };
}

export async function searchRelevantChunks({
  userId,
  query,
  documentIds = [],
  topK = 6,
  minScore = 0.08
}) {
  const readyDocsFilter = { userId, status: "ready" };
  const validDocIds = (documentIds || []).filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (validDocIds.length > 0) {
    readyDocsFilter._id = { $in: validDocIds.map((id) => new mongoose.Types.ObjectId(id)) };
  }

  const readyDocs = await Document.find(readyDocsFilter).select("_id title sourceUrl sourceType").lean();
  if (readyDocs.length === 0) {
    return { chunks: [], searchMode: "none_available", totalIndexedDocuments: 0 };
  }

  const allowedDocIds = readyDocs.map((d) => d._id);
  const docMap = new Map(readyDocs.map((d) => [d._id.toString(), d]));

  const { terms: expandedTerms, isDefinitional } = expandQueryTerms(query);
  const expandedQueryStr = [query, ...expandedTerms].join(" ");
  const queryEmbeddingResult = await generateEmbedding(expandedQueryStr);
  const queryVec = queryEmbeddingResult.embedding;

  // Attempt MongoDB Atlas $vectorSearch when explicitly enabled
  if (env.USE_ATLAS_VECTOR_SEARCH) {
    try {
      const pipeline = [
        {
          $vectorSearch: {
            index: env.ATLAS_VECTOR_INDEX_NAME,
            path: "embedding",
            queryVector: queryVec,
            numCandidates: Math.max(50, topK * 10),
            limit: topK,
            filter: {
              userId: new mongoose.Types.ObjectId(userId),
              documentId: { $in: allowedDocIds }
            }
          }
        },
        {
          $project: {
            documentId: 1,
            chunkIndex: 1,
            content: 1,
            pageNumber: 1,
            metadata: 1,
            score: { $meta: "vectorSearchScore" }
          }
        }
      ];

      const atlasResults = await DocumentChunk.aggregate(pipeline);
      const chunks = atlasResults
        .filter((r) => r.score >= minScore)
        .map((r, idx) => {
          const doc = docMap.get(r.documentId.toString());
          return {
            citationNumber: idx + 1,
            chunkId: r._id.toString(),
            documentId: r.documentId.toString(),
            documentName: doc?.title || r.metadata?.documentName || "Document",
            sourceUrl: doc?.sourceUrl || r.metadata?.sourceUrl || "",
            sourceType: doc?.sourceType || r.metadata?.sourceType || "txt",
            pageNumber: r.pageNumber ?? null,
            excerpt: r.content,
            similarityScore: Number(r.score.toFixed(4))
          };
        });

      return {
        chunks,
        searchMode: "atlas_vector_search",
        totalIndexedDocuments: readyDocs.length
      };
    } catch {
      // Fall through cleanly to in-process cosine + hybrid search
    }
  }

  // Standard MongoDB / Free-tier / Memory-server vector + lexical hybrid search
  const candidateChunks = await DocumentChunk.find({
    userId: new mongoose.Types.ObjectId(userId),
    documentId: { $in: allowedDocIds }
  })
    .select("documentId chunkIndex content pageNumber embedding embeddingModel metadata")
    .lean();

  let modelMismatchDetected = false;
  const localQueryVec =
    queryEmbeddingResult.model === "local/semantic-hash-384"
      ? queryVec
      : computeLocalEmbedding(expandedQueryStr, queryVec.length);

  const allScored = candidateChunks
    .map((chunk) => {
      const doc = docMap.get(chunk.documentId.toString());
      const modelCompatible =
        chunk.embedding?.length === queryVec.length &&
        (!chunk.embeddingModel || chunk.embeddingModel === queryEmbeddingResult.model);

      let vecScore = 0;
      if (modelCompatible) {
        vecScore = Math.max(0, cosineSimilarity(queryVec, chunk.embedding));
      } else {
        // Mismatched embedding model fallback: compute compatible local vector representation
        modelMismatchDetected = true;
        const compatVec = computeLocalEmbedding(chunk.content, localQueryVec.length);
        vecScore = Math.max(0, cosineSimilarity(localQueryVec, compatVec));
      }

      const lexScore = computeLexicalOverlap(query, chunk.content);
      const titleLex = computeLexicalOverlap(query, doc?.title || "");
      // Mild definitional boost when user asks "what is X" and chunk introduces/defines X
      let defBoost = 0;
      if (isDefinitional && lexScore >= 0.5) {
        const lc = (chunk.content || "").toLowerCase();
        if (/\b(is a|is an|refers to|defined as|base[-\s]*2|number system|consists of|represents)\b/.test(lc)) {
          defBoost = 0.08;
        }
      }
      const combinedScore = Number(
        Math.min(1, 0.52 * vecScore + 0.36 * lexScore + 0.12 * titleLex + defBoost).toFixed(4)
      );
      return { chunk, combinedScore, vecScore, lexScore };
    })
    .sort((a, b) => b.combinedScore - a.combinedScore);

  const effectiveFloor = Math.max(0.2, minScore);
  const scoredMatches = allScored.filter((item) => {
    const hasLexicalEvidence = item.lexScore >= 0.34;
    const hasStrongSemanticMatch = item.vecScore >= 0.42;
    return (hasLexicalEvidence || hasStrongSemanticMatch) && item.combinedScore >= effectiveFloor;
  });

  const topScore = scoredMatches.length > 0 ? scoredMatches[0].combinedScore : 0;
  const eligible = scoredMatches.filter((item) =>
    topScore >= 0.3 ? item.combinedScore >= Math.max(effectiveFloor, topScore * 0.58) : true
  );

  // Preserve diversity across multiple matching documents when topK >= 2
  const selected = [];
  const usedChunkIds = new Set();
  const seenDocIds = new Set();

  for (const item of eligible) {
    if (selected.length >= topK) break;
    const dId = item.chunk.documentId.toString();
    if (!seenDocIds.has(dId)) {
      selected.push(item);
      usedChunkIds.add(item.chunk._id.toString());
      seenDocIds.add(dId);
    }
  }
  for (const item of eligible) {
    if (selected.length >= topK) break;
    const cId = item.chunk._id.toString();
    if (!usedChunkIds.has(cId)) {
      selected.push(item);
      usedChunkIds.add(cId);
    }
  }
  selected.sort((a, b) => b.combinedScore - a.combinedScore);

  const chunks = selected.map((item, idx) => {
    const doc = docMap.get(item.chunk.documentId.toString());
    return {
      citationNumber: idx + 1,
      chunkId: item.chunk._id.toString(),
      documentId: item.chunk.documentId.toString(),
      documentName: doc?.title || item.chunk.metadata?.documentName || "Document",
      sourceUrl: doc?.sourceUrl || item.chunk.metadata?.sourceUrl || "",
      sourceType: doc?.sourceType || item.chunk.metadata?.sourceType || "txt",
      pageNumber: item.chunk.pageNumber ?? null,
      excerpt: item.chunk.content,
      similarityScore: item.combinedScore
    };
  });

  return {
    chunks,
    searchMode: "in_process_cosine_hybrid",
    totalIndexedDocuments: readyDocs.length,
    modelMismatchDetected
  };
}
