import swaggerJsdoc from "swagger-jsdoc";

const options = {
  definition: {
    openapi: "3.0.3",
    info: {
      title: "ContentForge AI Technical Platform API",
      version: "2.0.0",
      description:
        "Production API for ContentForge: RAG knowledge base, multi-agent technical content pipeline, sandboxed code verification, intelligent AI routing, real-time SSE streaming, version control, and multi-format export."
    },
    servers: [{ url: "/api", description: "API Base Path" }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT"
        }
      }
    },
    security: [{ BearerAuth: [] }],
    paths: {
      "/health": {
        get: {
          summary: "Liveness & service status",
          tags: ["System"],
          security: [],
          responses: { 200: { description: "Service health status" } }
        }
      },
      "/auth/register": {
        post: {
          summary: "Register new user account",
          tags: ["Authentication"],
          security: [],
          responses: { 201: { description: "Registered user and tokens" } }
        }
      },
      "/auth/login": {
        post: {
          summary: "Login with email and password",
          tags: ["Authentication"],
          security: [],
          responses: { 200: { description: "Authenticated user and tokens" } }
        }
      },
      "/auth/refresh": {
        post: {
          summary: "Rotate refresh token and issue new access token",
          tags: ["Authentication"],
          security: [],
          responses: { 200: { description: "New token pair" } }
        }
      },
      "/documents/upload": {
        post: {
          summary: "Upload PDF, TXT, MD, or DOCX document for RAG indexing",
          tags: ["Knowledge Base"],
          responses: { 201: { description: "Document queued/processed" } }
        }
      },
      "/documents/url": {
        post: {
          summary: "Ingest technical documentation URL (SSRF protected)",
          tags: ["Knowledge Base"],
          responses: { 201: { description: "URL ingested" } }
        }
      },
      "/generations/start": {
        post: {
          summary: "Start multi-agent AI article generation job",
          tags: ["Multi-Agent Generation"],
          responses: { 202: { description: "Generation job started" } }
        }
      },
      "/generations/{jobId}/stream": {
        get: {
          summary: "Subscribe to real-time SSE generation events",
          tags: ["Multi-Agent Generation"],
          responses: { 200: { description: "text/event-stream" } }
        }
      },
      "/code/validate": {
        post: {
          summary: "Validate and safely execute supported code snippet",
          tags: ["Code Verification"],
          responses: { 200: { description: "Validation result" } }
        }
      },
      "/drafts": {
        get: {
          summary: "List user's articles/drafts with pagination and search",
          tags: ["Articles & Versions"],
          responses: { 200: { description: "Paginated drafts" } }
        },
        post: {
          summary: "Create an article/draft with initial version snapshot",
          tags: ["Articles & Versions"],
          responses: { 201: { description: "Created draft" } }
        }
      },
      "/export/{id}": {
        get: {
          summary: "Export article as pdf, docx, md, html, or txt",
          tags: ["Export"],
          responses: { 200: { description: "Exported file stream" } }
        }
      },
      "/analytics": {
        get: {
          summary: "Get AI provider usage, cost, latency, and health analytics",
          tags: ["Analytics"],
          responses: { 200: { description: "Real recorded AI usage metrics" } }
        }
      }
    }
  },
  apis: []
};

export const swaggerSpec = swaggerJsdoc(options);
