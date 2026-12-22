import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import PDFDocument from "pdfkit";
import { Document as DocxDoc, Packer, Paragraph, HeadingLevel, Table, TableRow, TableCell } from "docx";
import { MongoMemoryServer } from "mongodb-memory-server";
import app from "../app.js";
import DocumentModel from "../models/Document.js";
import DocumentChunk from "../models/DocumentChunk.js";
import { chunkDocumentText } from "../services/rag/chunker.js";
import { extractTextFromBuffer } from "../services/rag/textExtractor.js";
import { env } from "../config/env.js";

let mongoServer;
let userToken;

function buildPdfBuffer(pagesText = [], options = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument(options);
    const bufs = [];
    doc.on("data", (d) => bufs.push(d));
    doc.on("end", () => resolve(Buffer.concat(bufs)));
    doc.on("error", reject);
    pagesText.forEach((txt, idx) => {
      if (idx > 0) doc.addPage();
      if (txt) doc.text(txt);
    });
    doc.end();
  });
}

async function buildDocxBuffer() {
  const docx = new DocxDoc({
    sections: [
      {
        children: [
          new Paragraph({ text: "Kubernetes Scheduling & Pods", heading: HeadingLevel.HEADING_1 }),
          new Paragraph("The kube-scheduler assigns Pods to Nodes using filtering and scoring phases."),
          new Table({
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph("Phase")] }),
                  new TableCell({ children: [new Paragraph("Purpose")] })
                ]
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph("Filtering")] }),
                  new TableCell({ children: [new Paragraph("Find feasible nodes")] })
                ]
              })
            ]
          })
        ]
      }
    ]
  });
  return Packer.toBuffer(docx);
}

beforeAll(async () => {
  env.GROQ_API_KEY = "";
  env.GEMINI_KEY = "";
  env.OPENAI_API_KEY = "";
  mongoServer = await MongoMemoryServer.create({ binary: { version: "7.0.14" } });
  await mongoose.connect(mongoServer.getUri());
}, 360000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  const cols = await mongoose.connection.db.collections();
  for (const c of cols) await c.deleteMany({});
  const reg = await request(app)
    .post("/api/auth/register")
    .send({ name: "Doc Tester", email: "doctest@example.com", password: "Password123" });
  userToken = reg.body.accessToken;
});

describe("Section 2: Document Upload Testing (DOC-01 to DOC-16)", () => {
  it("DOC-01..DOC-05: uploads valid PDF, DOCX, TXT, MD, and multiple documents", async () => {
    const pdfBuf = await buildPdfBuffer([
      "Page one: PostgreSQL MVCC prevents readers from blocking writers.",
      "Page two: Autovacuum cleans dead row tuples asynchronously."
    ]);
    const docxBuf = await buildDocxBuffer();
    const txtBuf = Buffer.from("Redis supports sub-millisecond in-memory data structures and pub/sub.", "utf8");
    const mdBuf = Buffer.from("# Express Middleware\n\nMiddleware functions receive `(req, res, next)`.\n\n```js\napp.use((req, res, next) => next());\n```", "utf8");

    const pdfRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", pdfBuf, "postgres.pdf");
    expect(pdfRes.status).toBe(201);
    expect(pdfRes.body.document.status).toBe("ready");
    expect(pdfRes.body.document.pageCount).toBe(2);

    const docxRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", docxBuf, "k8s.docx");
    expect(docxRes.status).toBe(201);
    expect(docxRes.body.document.status).toBe("ready");

    const txtRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", txtBuf, "redis.txt");
    expect(txtRes.status).toBe(201);

    const mdRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", mdBuf, "express.md");
    expect(mdRes.status).toBe(201);

    const listRes = await request(app)
      .get("/api/documents")
      .set("Authorization", `Bearer ${userToken}`);
    expect(listRes.body.total).toBe(4);
  });

  it("DOC-06..DOC-09 & DOC-16: rejects empty, corrupted PDF, unsupported, oversized, and misleading extension files", async () => {
    // DOC-06: empty file
    const emptyRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", Buffer.from(""), "empty.txt");
    expect(emptyRes.status).toBe(400);

    // DOC-07: corrupted PDF
    const corruptPdf = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", Buffer.from("%PDF-1.4\n%%CORRUPT_BINARY_BODY_GARBAGE%%", "utf8"), "broken.pdf");
    expect(corruptPdf.status).toBe(422);
    expect(corruptPdf.body.code).toBe("DOCUMENT_PARSE_ERROR");

    // DOC-08: unsupported .exe
    const exeRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", Buffer.from("MZ\x90\x00binary"), "payload.exe");
    expect(exeRes.status).toBe(400);

    // DOC-09: oversized > MAX_UPLOAD_SIZE_MB (10MB default)
    const bigBuf = Buffer.alloc((env.MAX_UPLOAD_SIZE_MB + 1) * 1024 * 1024, "a");
    const bigRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", bigBuf, "huge.txt");
    expect(bigRes.status).toBe(400);
    expect(["LIMIT_FILE_SIZE", "UPLOAD_ERROR"]).toContain(bigRes.body.code);

    // DOC-16: misleading extensions
    const fakePdf = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", Buffer.from("plain text masquerading as pdf", "utf8"), "fake.pdf");
    expect(fakePdf.status).toBe(400);

    const peAsTxt = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]), "program.txt");
    expect(peAsTxt.status).toBe(400);
  });

  it("DOC-10..DOC-15: duplicate rejection, password PDF, scanned PDF, multilingual UTF-8, tables, code", async () => {
    // DOC-10: duplicate rejection
    const contentBuf = Buffer.from("MongoDB compound indexes follow the Equality Sort Range (ESR) rule.", "utf8");
    const first = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", contentBuf, "mongo-esr.txt");
    expect(first.status).toBe(201);

    const dup = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", contentBuf, "mongo-esr-copy.txt");
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("DUPLICATE_DOCUMENT");

    // DOC-11: password-protected PDF
    const encPdf = await buildPdfBuffer(["Secret encrypted text"], {
      userPassword: "secret123",
      ownerPassword: "owner456"
    });
    const encRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", encPdf, "encrypted.pdf");
    expect([422]).toContain(encRes.status);
    expect(["PDF_ENCRYPTED", "DOCUMENT_PARSE_ERROR"]).toContain(encRes.body.code);

    // DOC-12: scanned/textless PDF
    const blankPdf = await buildPdfBuffer([""]);
    const blankRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", blankPdf, "scanned-empty.pdf");
    expect(blankRes.status).toBe(422);
    expect(blankRes.body.code).toBe("NO_EXTRACTABLE_TEXT");

    // DOC-13, DOC-14, DOC-15: multilingual UTF-8, markdown tables & fenced code
    const richMd = `# Multilingual & Code Spec — Café, 東京, डेटाबेस

| Protocol | Port | Transport |
| --- | --- | --- |
| HTTP/2 | 443 | TLS 1.3 |
| gRPC | 50051 | HTTP/2 |

\`\`\`python
def fibonacci(n: int) -> int:
    return n if n <= 1 else fibonacci(n - 1) + fibonacci(n - 2)
\`\`\``;
    const richRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", Buffer.from(richMd, "utf8"), "rich-spec.md");
    expect(richRes.status).toBe(201);

    const fetched = await request(app)
      .get(`/api/documents/${richRes.body.document._id}`)
      .set("Authorization", `Bearer ${userToken}`);
    const text = fetched.body.chunks.map((c) => c.content).join("\n");
    expect(text).toContain("Café");
    expect(text).toContain("東京");
    expect(text).toContain("डेटाबेस");
    expect(text).toContain("HTTP/2 | 443 | TLS 1.3");
    expect(text).toContain("def fibonacci(n: int) -> int:");
  });
});

describe("Section 3: Text Extraction & Chunking Testing (CHK-01 to CHK-12)", () => {
  it("CHK-01..CHK-12: verifies paragraph/heading preservation, size, overlap, short docs, Unicode, page metadata, and deletion cleanup", async () => {
    const longParagraph = Array.from({ length: 18 }, (_, i) => `Sentence ${i + 1} explains distributed consensus Raft leader election and log replication invariants cleanly.`).join(" ");
    const page2Paragraph = Array.from({ length: 8 }, (_, i) => `Page two section ${i + 1} details log compaction, snapshots, and membership changes cleanly.`).join(" ");
    const pagedText = `[[PAGE:1]]\n# Heading One\n\n${longParagraph}\n\n[[PAGE:2]]\n## Heading Two\n\n${page2Paragraph}\n\nFinal section with Unicode αβγ and code \`const ok = true;\`.`;

    // CHK-03, CHK-04, CHK-05, CHK-09
    const chunks = chunkDocumentText(pagedText, { chunkSize: 400, chunkOverlap: 80 });
    expect(chunks.length).toBeGreaterThan(2);
    for (const ch of chunks) {
      expect(ch.content.length).toBeGreaterThan(0);
      expect(ch.content.length).toBeLessThanOrEqual(450);
    }
    expect(chunks[0].pageNumber).toBe(1);
    expect(chunks[chunks.length - 1].pageNumber).toBe(2);

    // Check overlap between adjacent chunks
    const tail0 = chunks[0].content.slice(-30);
    expect(chunks[1].content.includes(tail0) || chunks[1].startChar < chunks[0].endChar).toBe(true);

    // CHK-06: short document -> 1 chunk, no empty chunks
    const shortChunks = chunkDocumentText("Short concise summary of JWT signature verification.", {
      chunkSize: 900,
      chunkOverlap: 180
    });
    expect(shortChunks.length).toBe(1);

    // CHK-07 & CHK-11: extractTextFromBuffer preserves Unicode & tables
    const tableBuf = Buffer.from("| Key | Value |\n| --- | --- |\n| α | 100ms |", "utf8");
    const ext = await extractTextFromBuffer(tableBuf, "md");
    expect(ext.text).toContain("α | 100ms");

    // Verify chunk DB metadata + CHK-12 delete removes chunks
    const multiPagePdf = await buildPdfBuffer([
      "Page 1: React useState preserves local component state across renders.",
      "Page 2: React useEffect cleans up subscriptions on component unmount."
    ]);
    const up = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach("file", multiPagePdf, "react-paged.pdf");
    expect(up.status).toBe(201);
    const docId = up.body.document._id;

    const dbChunks = await DocumentChunk.find({ documentId: docId }).lean();
    expect(dbChunks.length).toBeGreaterThanOrEqual(1);
    for (const c of dbChunks) {
      expect(c.documentId.toString()).toBe(docId);
      expect(c.userId).toBeTruthy();
      expect(c._id).toBeTruthy();
      expect(c.metadata.documentName).toBe("react-paged.pdf");
      expect(c.pageNumber).toBeGreaterThanOrEqual(1);
      expect(c.createdAt).toBeTruthy();
    }

    const del = await request(app)
      .delete(`/api/documents/${docId}`)
      .set("Authorization", `Bearer ${userToken}`);
    expect(del.status).toBe(200);
    expect(await DocumentChunk.countDocuments({ documentId: docId })).toBe(0);
    expect(await DocumentModel.findById(docId)).toBeNull();
  });
});
