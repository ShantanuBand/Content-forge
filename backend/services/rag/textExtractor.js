import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import axios from "axios";
import * as cheerio from "cheerio";
import { validateExternalUrl, sanitizePromptInjection } from "../../utils/security.js";
import { AppError } from "../../middleware/errorHandler.js";

const MAX_URL_BYTES = 2 * 1024 * 1024; // 2MB

export function detectFileType(filename = "", mimetype = "") {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf") || mimetype === "application/pdf") return "pdf";
  if (
    lower.endsWith(".docx") ||
    mimetype === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return "docx";
  }
  if (lower.endsWith(".md") || lower.endsWith(".markdown") || mimetype === "text/markdown") {
    return "md";
  }
  if (lower.endsWith(".txt") || mimetype === "text/plain") return "txt";
  return null;
}

export function validateFileMagicBytes(buffer, sourceType) {
  if (!buffer || buffer.length === 0) {
    throw new AppError("Uploaded file is empty", 400, "EMPTY_FILE");
  }
  if (sourceType === "pdf") {
    const header = buffer.subarray(0, 5).toString("ascii");
    if (header !== "%PDF-") {
      throw new AppError(
        "Invalid PDF signature: file content does not match PDF format",
        400,
        "INVALID_FILE_CONTENT"
      );
    }
  } else if (sourceType === "docx") {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw new AppError(
        "Invalid DOCX signature: file content does not match DOCX/ZIP format",
        400,
        "INVALID_FILE_CONTENT"
      );
    }
  } else if (sourceType === "txt" || sourceType === "md") {
    // Reject binary files (null bytes, PDFs, ZIPs, PE/ELF executables) disguised as .txt / .md
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    const head4 = buffer.subarray(0, 4).toString("ascii");
    if (
      sample.includes(0x00) ||
      head4.startsWith("%PDF") ||
      (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) ||
      (buffer.length >= 4 && buffer[0] === 0x7f && head4.slice(1, 4) === "ELF")
    ) {
      throw new AppError(
        "Binary content detected inside text/markdown file",
        400,
        "INVALID_FILE_CONTENT"
      );
    }
  }
}

export function cleanExtractedText(rawText = "") {
  return rawText
    .replace(/\u0000/g, "")
    .replace(/[\uE000-\uF8FF\uFFFD]/g, "•")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractTextFromBuffer(buffer, sourceType) {
  validateFileMagicBytes(buffer, sourceType);

  let rawText = "";
  let pageCount = null;

  if (sourceType === "pdf") {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const data = await parser.getText();
      if (Array.isArray(data.pages) && data.pages.length > 0) {
        rawText = data.pages
          .map((p) => `\n[[PAGE:${p.num}]]\n${p.text || ""}\n`)
          .join("");
        pageCount = data.total || data.pages.length;
      } else {
        rawText = data.text || "";
        pageCount = data.total || 1;
      }
    } catch (pdfErr) {
      const msg = String(pdfErr?.message || "").toLowerCase();
      if (msg.includes("password") || msg.includes("encrypt")) {
        throw new AppError(
          "PDF is password-protected or encrypted. Please upload an unencrypted PDF.",
          422,
          "PDF_ENCRYPTED"
        );
      }
      throw new AppError(
        `Unable to parse PDF file (corrupted or unsupported structure): ${pdfErr?.message || "parse error"}`,
        422,
        "DOCUMENT_PARSE_ERROR"
      );
    } finally {
      await parser.destroy().catch(() => {});
    }
  } else if (sourceType === "docx") {
    try {
      const result = await mammoth.extractRawText({ buffer });
      rawText = result.value || "";
    } catch (docxErr) {
      throw new AppError(
        `Unable to parse DOCX file: ${docxErr?.message || "invalid DOCX archive"}`,
        422,
        "DOCUMENT_PARSE_ERROR"
      );
    }
  } else if (sourceType === "txt" || sourceType === "md") {
    rawText = buffer.toString("utf8");
  } else {
    throw new AppError(`Unsupported file type: ${sourceType}`, 400, "UNSUPPORTED_FILE_TYPE");
  }

  const cleaned = cleanExtractedText(rawText);
  const meaningfulChars = cleaned.replace(/\[\[PAGE:\d+\]\]/g, "").trim();
  if (!meaningfulChars || meaningfulChars.length < 10) {
    throw new AppError(
      sourceType === "pdf"
        ? "PDF contains no extractable text (if this is an image-only scanned PDF, OCR is not supported)."
        : "Document contains no extractable text.",
      422,
      "NO_EXTRACTABLE_TEXT"
    );
  }

  const { cleanText, flagged, matches } = sanitizePromptInjection(cleaned);
  return {
    text: cleanText,
    pageCount,
    promptInjectionFlagged: flagged,
    promptInjectionMatches: matches
  };
}

export async function extractTextFromUrl(rawUrl) {
  let currentUrl = (await validateExternalUrl(rawUrl)).url;
  let response = null;
  const maxRedirects = 2;

  // Manually follow redirects so EVERY hop undergoes full async DNS/SSRF validation
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    response = await axios.get(currentUrl, {
      timeout: 10000,
      maxContentLength: MAX_URL_BYTES,
      maxRedirects: 0,
      validateStatus: (status) => status >= 200 && status < 400,
      responseType: "text",
      headers: {
        "User-Agent": "ContentForge-DocIngestor/2.0 (+https://contentforge.local)",
        Accept: "text/html, text/plain, text/markdown;q=0.9"
      }
    });

    if (response.status >= 300 && response.status < 400 && response.headers.location) {
      if (hop === maxRedirects) {
        throw new Error("Too many redirects while fetching documentation URL");
      }
      const nextUrl = new URL(response.headers.location, currentUrl).toString();
      currentUrl = (await validateExternalUrl(nextUrl)).url;
      continue;
    }
    break;
  }

  const url = currentUrl;

  const contentType = String(response.headers["content-type"] || "").toLowerCase();
  const body = typeof response.data === "string" ? response.data : String(response.data || "");

  let title = new URL(url).hostname;
  let extracted = "";

  if (contentType.includes("text/plain") || contentType.includes("text/markdown")) {
    extracted = body;
  } else {
    const $ = cheerio.load(body);
    title = ($("title").first().text() || $("h1").first().text() || title).trim().slice(0, 180);

    $("script, style, noscript, iframe, nav, footer, aside, svg").remove();

    const mainRoot = $("main").length
      ? $("main").first()
      : $("article").length
        ? $("article").first()
        : $("body");

    const blocks = [];
    mainRoot.find("h1, h2, h3, h4, p, li, pre, code, tr").each((_idx, el) => {
      const tag = el.tagName?.toLowerCase();
      if (tag === "tr") {
        const cells = $(el)
          .find("th, td")
          .map((_, cell) => $(cell).text().replace(/\s+/g, " ").trim())
          .get()
          .filter(Boolean);
        if (cells.length > 0) blocks.push(cells.join(" | "));
        return;
      }
      const txt = $(el).text().trim();
      if (!txt) return;
      if (tag === "pre") {
        blocks.push(`\n\`\`\`\n${txt}\n\`\`\`\n`);
      } else if (tag?.startsWith("h")) {
        blocks.push(`\n## ${txt}\n`);
      } else {
        blocks.push(txt);
      }
    });

    extracted = blocks.length > 0 ? blocks.join("\n\n") : mainRoot.text();
  }

  const cleaned = cleanExtractedText(extracted);
  if (!cleaned || cleaned.length < 20) {
    throw new Error("URL did not yield sufficient readable text");
  }

  const { cleanText, flagged, matches } = sanitizePromptInjection(cleaned);
  return {
    title,
    url,
    text: cleanText,
    promptInjectionFlagged: flagged,
    promptInjectionMatches: matches
  };
}
