import React from "react";
import ReactMarkdown from "react-markdown";
import { CodeBlock } from "./CodeBlock";

function injectCitationButtons(children, citations = [], onCitationClick) {
  if (!citations || citations.length === 0 || !onCitationClick) {
    return children;
  }

  const processNode = (node, keyPrefix = "c") => {
    if (typeof node === "string") {
      const parts = node.split(/(\[\d+\])/g);
      if (parts.length === 1) return node;
      return parts.map((part, idx) => {
        const match = /^\[(\d+)\]$/.exec(part);
        if (match) {
          const num = parseInt(match[1], 10);
          const found = citations.find((c) => c.citationNumber === num);
          if (found) {
            return (
              <button
                key={`${keyPrefix}-${idx}`}
                type="button"
                className="inline-citation-pill"
                onClick={() => onCitationClick(found)}
                title={`Inspect source [${num}]: ${found.documentName}`}
              >
                [{num}]
              </button>
            );
          }
        }
        return part;
      });
    }
    return node;
  };

  if (Array.isArray(children)) {
    return children.map((child, idx) => processNode(child, `arr-${idx}`));
  }
  return processNode(children, "single");
}

export default function MarkdownRenderer({ content = "", citations = [], onCitationClick = null }) {
  return (
    <ReactMarkdown
      components={{
        code: CodeBlock,
        p: ({ children, ...props }) => (
          <p {...props}>{injectCitationButtons(children, citations, onCitationClick)}</p>
        ),
        li: ({ children, ...props }) => (
          <li {...props}>{injectCitationButtons(children, citations, onCitationClick)}</li>
        )
      }}
    >
      {content}
    </ReactMarkdown>
  );
}
