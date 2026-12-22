import { routeAICall } from "../ai/providerRouter.js";
import { PlanningOutputSchema, extractJsonFromLLM } from "./agentSchemas.js";

export async function runPlanningAgent({
  userId,
  jobId,
  topic,
  articleType,
  audience,
  difficulty,
  tone,
  research,
  retrievedChunks = [],
  preferredProvider,
  spentBudgetUsd,
  signal
}) {
  const sourceContextSummary =
    retrievedChunks.length > 0
      ? retrievedChunks
          .map(
            (c) =>
              `[${c.citationNumber}] (${c.documentName}): ${c.excerpt.slice(0, 240).replace(/\s+/g, " ")}`
          )
          .join("\n")
      : "No external reference chunks available.";

  const systemPrompt = `You are a Technical Editorial Planning Agent.
Design a clear, practical Markdown article outline.
Respond ONLY with valid JSON matching:
{
  "proposedTitle": "Clear descriptive title",
  "technicalDepth": "${difficulty}",
  "targetLanguage": "Primary programming language if topic is language-specific (e.g. cpp, python, javascript, typescript) or empty string",
  "sections": [
    {
      "heading": "Section heading",
      "subheadings": ["Subheading 1"],
      "keyPoints": ["Point 1", "Point 2"],
      "requiresCodeExample": true,
      "codeLanguage": "javascript"
    }
  ]
}`;

  const userPrompt = `Topic: "${topic}"
Article Type: ${articleType}
Audience: ${audience}
Difficulty: ${difficulty}
Tone: ${tone}
Key Concepts: ${(research?.keyConcepts || []).join(", ")}

Available Reference Excerpts:
${sourceContextSummary}

Create 4 to 6 well-structured sections. If the topic specifies a programming language (like C++, Python, Rust, Go, JavaScript, TypeScript), set targetLanguage and codeLanguage to that EXACT language.`;

  const aiRes = await routeAICall({
    userId,
    jobId,
    stageName: "preparing_outline",
    taskType: "planning",
    preferredProvider,
    systemPrompt,
    userPrompt,
    temperature: 0.3,
    maxTokens: 1200,
    spentBudgetUsd,
    signal,
    fallbackGenerator: () =>
      JSON.stringify({
        proposedTitle: `Understanding ${topic}: Core Concepts and Implementation`,
        technicalDepth: difficulty,
        targetLanguage: "",
        sections: [
          {
            heading: `What is ${topic}?`,
            subheadings: ["Core Idea", "Why It Matters"],
            keyPoints: ["Fundamental definition", "Primary use cases"],
            requiresCodeExample: false,
            codeLanguage: ""
          },
          {
            heading: "How It Works Under the Hood",
            subheadings: ["Architecture & Mechanics"],
            keyPoints: ["Key components", "Execution model"],
            requiresCodeExample: true,
            codeLanguage: "javascript"
          },
          {
            heading: "Practical Example",
            subheadings: ["Step-by-Step Walkthrough"],
            keyPoints: ["Clean runnable pattern", "Common pitfalls"],
            requiresCodeExample: true,
            codeLanguage: "javascript"
          },
          {
            heading: "Best Practices & Limitations",
            subheadings: ["Production Considerations"],
            keyPoints: ["Performance", "Security and maintainability"],
            requiresCodeExample: false,
            codeLanguage: ""
          }
        ]
      })
  });

  let outline;
  try {
    const raw = extractJsonFromLLM(aiRes.text);
    outline = PlanningOutputSchema.parse(raw);
  } catch {
    outline = PlanningOutputSchema.parse({
      proposedTitle: `Understanding ${topic}: A Technical Guide`,
      technicalDepth: difficulty,
      targetLanguage: "",
      sections: [
        {
          heading: `Introduction to ${topic}`,
          subheadings: ["Basic Idea"],
          keyPoints: research?.keyConcepts?.slice(0, 3) || [topic],
          requiresCodeExample: false,
          codeLanguage: ""
        },
        {
          heading: "Core Concepts & Implementation",
          subheadings: ["Practical Usage"],
          keyPoints: ["Walkthrough", "Example"],
          requiresCodeExample: true,
          codeLanguage: ""
        },
        {
          heading: "Best Practices & Summary",
          subheadings: ["Key Takeaways"],
          keyPoints: ["Summary"],
          requiresCodeExample: false,
          codeLanguage: ""
        }
      ]
    });
  }

  return { outline, aiUsage: aiRes };
}
