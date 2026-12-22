import { routeAICall } from "../ai/providerRouter.js";
import { searchRelevantChunks } from "../rag/vectorSearchService.js";
import { ResearchOutputSchema, extractJsonFromLLM } from "./agentSchemas.js";

const COMMON_TECH_TYPOS = {
  kubernets: "Kubernetes",
  kubernates: "Kubernetes",
  kubernetis: "Kubernetes",
  kuberenetes: "Kubernetes",
  kebernest: "Kubernetes",
  kebernetes: "Kubernetes",
  kebernates: "Kubernetes",
  kubernest: "Kubernetes",
  kuberentes: "Kubernetes",
  kubrenetes: "Kubernetes",
  kuberntes: "Kubernetes",
  kubernet: "Kubernetes",
  pyhton: "Python",
  pythn: "Python",
  pytohn: "Python",
  javascrpt: "JavaScript",
  javascirpt: "JavaScript",
  typescrpt: "TypeScript",
  reacct: "React",
  dockr: "Docker",
  doker: "Docker",
  mongdb: "MongoDB",
  mongodb: "MongoDB",
  postgress: "PostgreSQL",
  postgresql: "PostgreSQL",
  terrafom: "Terraform",
  teraform: "Terraform",
  tensorflw: "TensorFlow",
  pytoch: "PyTorch",
  graphql: "GraphQL",
  nextjs: "Next.js"
};

const CANONICAL_TECH_TERMS = [
  "Kubernetes",
  "Docker",
  "Terraform",
  "JavaScript",
  "TypeScript",
  "Python",
  "PostgreSQL",
  "MongoDB",
  "Redis",
  "Elasticsearch",
  "Prometheus",
  "Grafana",
  "Ansible",
  "Jenkins",
  "GraphQL",
  "TensorFlow",
  "PyTorch",
  "Microservices",
  "WebSockets",
  "WebAssembly",
  "FastAPI",
  "Express",
  "Angular",
  "React",
  "Svelte",
  "Kafka",
  "Nginx",
  "RabbitMQ",
  "LangChain",
  "Serverless"
];

function damerauLevenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  const bigramsA = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) || 0;
    if (count > 0) {
      bigramsA.set(bg, count - 1);
      intersection += 1;
    }
  }
  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

function consonantSkeleton(word) {
  return word.toLowerCase().replace(/[aeiouy]/g, "");
}

function fuzzyMatchCanonicalTech(word) {
  const lower = word.toLowerCase();
  if (lower.length < 5) return null;
  const exact = CANONICAL_TECH_TERMS.find((t) => t.toLowerCase() === lower);
  if (exact) return null;

  const skel = consonantSkeleton(lower);
  let bestTerm = null;
  let bestScore = 0;

  for (const term of CANONICAL_TECH_TERMS) {
    const termLower = term.toLowerCase();
    if (lower[0] !== termLower[0]) continue;
    if (Math.abs(lower.length - termLower.length) > 3) continue;

    const skelTerm = consonantSkeleton(termLower);
    const skelDist = damerauLevenshtein(skel, skelTerm);
    const fullDist = damerauLevenshtein(lower, termLower);
    const dice = bigramDice(lower, termLower);

    if (skel.length >= 4 && skelDist <= 1 && dice >= 0.45) {
      const score = dice + (2 - skelDist) * 0.2 - fullDist * 0.03;
      if (score > bestScore) {
        bestScore = score;
        bestTerm = term;
      }
    } else if (fullDist <= 2 && dice >= 0.65) {
      const score = dice + (2 - fullDist) * 0.15;
      if (score > bestScore) {
        bestScore = score;
        bestTerm = term;
      }
    }
  }
  return bestTerm;
}

export function autoCorrectTopicFallback(rawTopic = "") {
  const words = rawTopic.trim().split(/\s+/);
  let changed = false;
  const replacements = [];
  const corrected = words
    .map((w) => {
      const stripped = w.replace(/^[^a-zA-Z0-9+]+|[^a-zA-Z0-9+]+$/g, "");
      const lower = stripped.toLowerCase();
      if (!lower) return w;

      const direct = COMMON_TECH_TYPOS[lower];
      if (direct) {
        if (direct.toLowerCase() !== lower) {
          changed = true;
          replacements.push({ from: stripped, to: direct });
        }
        return w.replace(stripped, direct);
      }

      const fuzzy = fuzzyMatchCanonicalTech(stripped);
      if (fuzzy) {
        changed = true;
        replacements.push({ from: stripped, to: fuzzy });
        return w.replace(stripped, fuzzy);
      }
      return w;
    })
    .join(" ");
  return { correctedTopic: corrected, wasCorrected: changed, replacements };
}

export async function runTopicUnderstanding({
  userId,
  jobId,
  topic,
  difficulty,
  preferredProvider,
  spentBudgetUsd,
  signal
}) {
  const fallbackCorr = autoCorrectTopicFallback(topic);
  const systemPrompt = `You are a Principal Technical Research Agent.
Analyze the requested topic. If the user's input contains a spelling mistake or typo (for example "kubernets" -> "Kubernetes", "kebernest" -> "Kubernetes", "pyhton" -> "Python"), automatically correct it to the proper canonical technical term in "normalizedTopic" and set "wasCorrected": true. Never keep a misspelled term as-is. If there is no typo, keep the topic as-is and set "wasCorrected": false.
Respond ONLY with a valid JSON object matching:
{
  "normalizedTopic": "Corrected clean topic string",
  "wasCorrected": false,
  "domain": "string",
  "keyConcepts": ["concept1", "concept2", ...],
  "missingInformation": ["gap1", ...],
  "searchQueries": ["query1", "query2"],
  "sourceSummary": "brief description of what technical evidence is needed"
}`;

  const typoHint = fallbackCorr.wasCorrected
    ? `\nSpelling check hint: "${topic}" appears to be a typo for "${fallbackCorr.correctedTopic}". Use the corrected canonical spelling in "normalizedTopic" and set "wasCorrected": true.`
    : "";
  const userPrompt = `User Topic Input: "${topic}"\nTarget Difficulty: ${difficulty}${typoHint}\nAuto-correct any spelling typos if present, and identify 4 to 8 core technical concepts, search queries to look up in reference docs, and potential knowledge gaps.`;

  const aiRes = await routeAICall({
    userId,
    jobId,
    stageName: "understanding_topic",
    taskType: "research",
    preferredProvider,
    systemPrompt,
    userPrompt,
    temperature: 0.15,
    maxTokens: 900,
    spentBudgetUsd,
    signal,
    fallbackGenerator: () =>
      JSON.stringify({
        normalizedTopic: fallbackCorr.correctedTopic,
        wasCorrected: fallbackCorr.wasCorrected,
        domain: "Software Engineering",
        keyConcepts: [
          fallbackCorr.correctedTopic,
          "Core Architecture",
          "Practical Implementation",
          "Best Practices"
        ],
        missingInformation: ["Primary reference documents not verified via live AI"],
        searchQueries: [fallbackCorr.correctedTopic],
        sourceSummary: `Technical overview and foundational concepts for ${fallbackCorr.correctedTopic}`
      })
  });

  let parsed;
  try {
    const raw = extractJsonFromLLM(aiRes.text);
    parsed = ResearchOutputSchema.parse(raw);

    // Run deterministic post-check on LLM's normalizedTopic in case a subtle typo (like "Kebernest") survived
    const postCheck = autoCorrectTopicFallback(parsed.normalizedTopic);
    if (postCheck.wasCorrected) {
      parsed.normalizedTopic = postCheck.correctedTopic;
      parsed.wasCorrected = true;
    } else if (
      fallbackCorr.wasCorrected &&
      parsed.normalizedTopic.trim().toLowerCase() === topic.trim().toLowerCase()
    ) {
      parsed.normalizedTopic = fallbackCorr.correctedTopic;
      parsed.wasCorrected = true;
    } else if (!parsed.wasCorrected && parsed.normalizedTopic.trim().toLowerCase() !== topic.trim().toLowerCase()) {
      parsed.wasCorrected = true;
    }
  } catch {
    parsed = ResearchOutputSchema.parse({
      normalizedTopic: fallbackCorr.correctedTopic,
      wasCorrected: fallbackCorr.wasCorrected,
      domain: "Software Engineering",
      keyConcepts: [
        fallbackCorr.correctedTopic,
        "Core Concepts",
        "Implementation Patterns",
        "Trade-offs"
      ],
      missingInformation: ["Structured research output fell back to baseline extraction"],
      searchQueries: [fallbackCorr.correctedTopic],
      sourceSummary: aiRes.text.slice(0, 300)
    });
  }

  return { research: parsed, aiUsage: aiRes };
}

export async function runKnowledgeRetrieval({
  userId,
  topic,
  research,
  selectedDocumentIds = []
}) {
  const combinedQuery = [
    topic,
    ...(research?.searchQueries || []).slice(0, 2),
    ...(research?.keyConcepts || []).slice(0, 4)
  ].join(" ");

  const searchResult = await searchRelevantChunks({
    userId,
    query: combinedQuery,
    documentIds: selectedDocumentIds,
    topK: 6,
    minScore: 0.06
  });

  const limitations = [];
  if (searchResult.totalIndexedDocuments === 0) {
    limitations.push(
      "No ready reference documents were found in your Knowledge Base. Claims are generated from model knowledge and are NOT verified against user-uploaded sources."
    );
  } else if (searchResult.chunks.length === 0) {
    limitations.push(
      "Indexed documents did not contain sufficiently relevant passages for this topic. Claims could not be grounded in uploaded references."
    );
  }

  return {
    retrievedChunks: searchResult.chunks,
    searchMode: searchResult.searchMode,
    totalIndexedDocuments: searchResult.totalIndexedDocuments,
    limitations
  };
}
