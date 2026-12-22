import mongoose from "mongoose";
import PDFDocument from "pdfkit";
import { Document as DocxDocument, Packer, Paragraph, HeadingLevel, TextRun } from "docx";
import Draft from "../models/Draft.js";
import Citation from "../models/Citation.js";
import { AppError } from "../middleware/errorHandler.js";
import { sanitizeHtml, escapeHtmlAttribute, isSafeHttpUrl } from "../utils/security.js";

function sanitizeFilename(title = "article") {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "contentforge-article"
  );
}

function buildReferencesText(citations = []) {
  if (!citations.length) return "";
  const lines = ["\n\nReferences", "----------"];
  for (const c of citations) {
    const page = c.pageNumber ? ` (p. ${c.pageNumber})` : "";
    const url = c.sourceUrl ? ` - ${c.sourceUrl}` : "";
    lines.push(`[${c.citationNumber}] ${c.documentName}${page}${url}`);
  }
  return lines.join("\n");
}

function markdownToSimpleHtml(title, content, citations = []) {
  const escapedTitle = sanitizeHtml(title);
  const lines = content.split(/\r?\n/);
  const bodyParts = [];
  let inCode = false;
  let codeLang = "";
  let codeLines = [];

  for (const line of lines) {
    if (line.startsWith("```")) {
      if (!inCode) {
        inCode = true;
        codeLang = escapeHtmlAttribute(sanitizeHtml(line.slice(3).trim()));
        codeLines = [];
      } else {
        inCode = false;
        const escapedCode = codeLines
          .join("\n")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        bodyParts.push(
          `<pre data-lang="${codeLang}"><code>${escapedCode}</code></pre>`
        );
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const safe = line
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    if (safe.startsWith("### ")) {
      bodyParts.push(`<h3>${safe.slice(4)}</h3>`);
    } else if (safe.startsWith("## ")) {
      bodyParts.push(`<h2>${safe.slice(3)}</h2>`);
    } else if (safe.startsWith("# ")) {
      bodyParts.push(`<h1>${safe.slice(2)}</h1>`);
    } else if (safe.startsWith("- ") || safe.startsWith("* ")) {
      bodyParts.push(`<p>&bull; ${safe.slice(2)}</p>`);
    } else if (safe.trim()) {
      bodyParts.push(`<p>${safe}</p>`);
    }
  }

  const refsHtml =
    citations.length > 0
      ? `<section><h2>References</h2><ol>${citations
          .map(
            (c) =>
              `<li><strong>[${c.citationNumber}]</strong> ${sanitizeHtml(c.documentName)}${
                c.pageNumber ? ` (p. ${c.pageNumber})` : ""
              }${c.sourceUrl && isSafeHttpUrl(c.sourceUrl) ? ` &mdash; <a href="${escapeHtmlAttribute(c.sourceUrl)}" rel="noopener noreferrer">${sanitizeHtml(c.sourceUrl)}</a>` : ""}</li>`
          )
          .join("")}</ol></section>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapedTitle}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 820px; margin: 40px auto; padding: 0 20px; line-height: 1.7; color: #0f172a; }
    pre { background: #0f172a; color: #e2e8f0; padding: 16px; border-radius: 8px; overflow-x: auto; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    h1, h2, h3 { color: #1e1b4b; }
  </style>
</head>
<body>
  <article>
    <h1>${escapedTitle}</h1>
    ${bodyParts.join("\n    ")}
    ${refsHtml}
  </article>
</body>
</html>`;
}

export const exportArticle = async (req, res, next) => {
  try {
    const { id } = req.params;
    const format = String(req.query.format || "md").toLowerCase();

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return next(new AppError("Invalid Article ID", 400, "INVALID_ID"));
    }

    const article = await Draft.findById(id).lean();
    if (!article) return next(new AppError("Article not found", 404, "NOT_FOUND"));

    const isOwner = article.userId && article.userId.toString() === req.user.id;
    if (!isOwner && article.visibility !== "public") {
      return next(new AppError("Forbidden", 403, "FORBIDDEN"));
    }

    const citations = await Citation.find({ articleId: article._id })
      .sort({ citationNumber: 1 })
      .lean();

    const baseName = sanitizeFilename(article.title);
    const hasRefsSection = /##\s+References/i.test(article.content);

    if (format === "md" || format === "markdown") {
      const refsMd =
        !hasRefsSection && citations.length > 0
          ? `\n\n## References\n\n${citations
              .map(
                (c) =>
                  `- **[${c.citationNumber}]** ${c.documentName}${
                    c.pageNumber ? ` (p. ${c.pageNumber})` : ""
                  }${c.sourceUrl ? ` — ${c.sourceUrl}` : ""}`
              )
              .join("\n")}`
          : "";
      const mdPayload = `# ${article.title}\n\n${article.content}${refsMd}\n`;
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${baseName}.md"`);
      return res.send(mdPayload);
    }

    if (format === "txt" || format === "text") {
      const plain = `${article.title}\n${"=".repeat(article.title.length)}\n\n${article.content
        .replace(/```[a-zA-Z0-9_+-]*\r?\n/g, "--- CODE ---\n")
        .replace(/```/g, "--- END CODE ---")}${
        !hasRefsSection ? buildReferencesText(citations) : ""
      }\n`;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${baseName}.txt"`);
      return res.send(plain);
    }

    if (format === "html") {
      const html = markdownToSimpleHtml(
        article.title,
        article.content,
        hasRefsSection ? [] : citations
      );
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${baseName}.html"`);
      return res.send(html);
    }

    if (format === "docx") {
      const paragraphs = [
        new Paragraph({
          text: article.title,
          heading: HeadingLevel.TITLE
        })
      ];

      for (const line of article.content.split(/\r?\n/)) {
        if (line.startsWith("### ")) {
          paragraphs.push(
            new Paragraph({ text: line.slice(4), heading: HeadingLevel.HEADING_3 })
          );
        } else if (line.startsWith("## ")) {
          paragraphs.push(
            new Paragraph({ text: line.slice(3), heading: HeadingLevel.HEADING_2 })
          );
        } else if (line.startsWith("# ")) {
          paragraphs.push(
            new Paragraph({ text: line.slice(2), heading: HeadingLevel.HEADING_1 })
          );
        } else {
          paragraphs.push(
            new Paragraph({
              children: [new TextRun({ text: line })]
            })
          );
        }
      }

      if (!hasRefsSection && citations.length > 0) {
        paragraphs.push(
          new Paragraph({ text: "References", heading: HeadingLevel.HEADING_2 })
        );
        for (const c of citations) {
          paragraphs.push(
            new Paragraph({
              text: `[${c.citationNumber}] ${c.documentName}${
                c.pageNumber ? ` (p. ${c.pageNumber})` : ""
              }${c.sourceUrl ? ` - ${c.sourceUrl}` : ""}`
            })
          );
        }
      }

      const docxDoc = new DocxDocument({
        sections: [{ properties: {}, children: paragraphs }]
      });
      const buffer = await Packer.toBuffer(docxDoc);
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
      res.setHeader("Content-Disposition", `attachment; filename="${baseName}.docx"`);
      return res.send(buffer);
    }

    if (format === "pdf") {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${baseName}.pdf"`);

      const pdf = new PDFDocument({ margin: 50 });
      pdf.on("error", (pdfErr) => {
        if (!res.headersSent) {
          next(pdfErr);
        } else {
          res.end();
        }
      });
      pdf.pipe(res);

      pdf.fontSize(20).font("Helvetica-Bold").text(article.title, { align: "left" });
      pdf.moveDown();

      let inPdfCodeBlock = false;
      for (const line of article.content.split(/\r?\n/)) {
        if (line.startsWith("```")) {
          inPdfCodeBlock = !inPdfCodeBlock;
          pdf.moveDown(0.2);
          continue;
        }
        if (inPdfCodeBlock) {
          pdf.font("Courier").fontSize(9.5).text(line || " ");
          continue;
        }
        if (line.startsWith("# ")) {
          pdf.moveDown(0.5);
          pdf.fontSize(16).font("Helvetica-Bold").text(line.slice(2));
          pdf.moveDown(0.25);
        } else if (line.startsWith("## ")) {
          pdf.moveDown(0.4);
          pdf.fontSize(14).font("Helvetica-Bold").text(line.slice(3));
          pdf.moveDown(0.2);
        } else if (line.startsWith("### ")) {
          pdf.moveDown(0.3);
          pdf.fontSize(12).font("Helvetica-Bold").text(line.slice(4));
        } else {
          pdf.font("Helvetica").fontSize(11).text(line || " ");
        }
      }

      if (!hasRefsSection && citations.length > 0) {
        pdf.moveDown();
        pdf.fontSize(14).font("Helvetica-Bold").text("References");
        pdf.moveDown(0.3);
        for (const c of citations) {
          pdf
            .font("Helvetica")
            .fontSize(10)
            .text(
              `[${c.citationNumber}] ${c.documentName}${
                c.pageNumber ? ` (p. ${c.pageNumber})` : ""
              }${c.sourceUrl ? ` — ${c.sourceUrl}` : ""}`
            );
        }
      }

      pdf.end();
      return;
    }

    return next(
      new AppError(
        "Unsupported export format. Supported formats: pdf, docx, md, html, txt",
        400,
        "UNSUPPORTED_FORMAT"
      )
    );
  } catch (err) {
    next(err);
  }
};
