import React, { useState } from "react";
import { CheckIcon } from "./Icons";

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Single-pass tokenizer avoids re-matching inside injected <span class="..."> tags
function highlightCode(code) {
  if (!code) return "";

  const tokenRegex =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)|("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`)|\b(import|export|default|from|function|const|let|var|return|if|else|elif|for|while|switch|case|break|continue|try|catch|finally|throw|raise|async|await|class|extends|implements|new|this|self|super|type|interface|enum|def|lambda|pass|with|as|in|is|not|and|or|True|False|None|true|false|null|undefined|int|float|double|char|bool|void|struct|namespace|using|public|private|protected|include|std|cout|cin|auto)\b|\b([a-zA-Z_$][a-zA-Z0-9_$]*)(?=\s*\()|\b(\d+(?:\.\d+)?)\b/g;

  let result = "";
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(code)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(code.slice(lastIndex, match.index));
    }

    const [full, comment, str, keyword, fnCall, num] = match;
    const escaped = escapeHtml(full);

    if (comment) {
      result += `<span class="token-comment">${escaped}</span>`;
    } else if (str) {
      result += `<span class="token-string">${escaped}</span>`;
    } else if (keyword) {
      result += `<span class="token-keyword">${escaped}</span>`;
    } else if (fnCall) {
      result += `<span class="token-function">${escaped}</span>`;
    } else if (num) {
      result += `<span class="token-number">${escaped}</span>`;
    } else {
      result += escaped;
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < code.length) {
    result += escapeHtml(code.slice(lastIndex));
  }

  return result;
}

export function CodeBlock({ inline, className, children, ...props }) {
  const [copied, setCopied] = useState(false);
  const rawCode = String(children).replace(/\n$/, "");
  const match = /language-([a-zA-Z0-9_+-]+)/.exec(className || "");
  const language = match ? match[1] : "code";

  const handleCopy = () => {
    navigator.clipboard?.writeText(rawCode)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {
        setCopied(false);
      });
  };

  if (inline || (!rawCode.includes("\n") && !className)) {
    return (
      <code className="inline-code-pill" {...props}>
        {children}
      </code>
    );
  }

  return (
    <div className="code-block-wrapper">
      <div className="code-block-header">
        <div className="code-lang-badge">
          <span className="lang-dot"></span>
          <span>{language}</span>
        </div>
        <button type="button" className="copy-code-btn" onClick={handleCopy}>
          {copied ? (
            <>
              <CheckIcon className="w-3.5 h-3.5" />
              <span>Copied!</span>
            </>
          ) : (
            <>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
              <span>Copy code</span>
            </>
          )}
        </button>
      </div>

      <div className="code-block-content">
        <pre>
          <code
            dangerouslySetInnerHTML={{
              __html: highlightCode(rawCode)
            }}
          />
        </pre>
      </div>
    </div>
  );
}
