import { useState } from "react";
import { api } from "../services/api";
import { ShieldCheckIcon, RefreshIcon, SparklesIcon, GlobeIcon } from "./Icons";

const CODE_STATUS_LABELS = {
  not_validated: "Not validated",
  syntax_valid: "Syntax valid",
  execution_passed: "Execution passed",
  execution_failed: "Execution failed",
  unsupported_language: "Unsupported language",
  manual_verification_required: "Manual verification required"
};

export default function VerificationPanel({
  citations = [],
  codeValidations = [],
  verificationSummary = null,
  providersUsed = [],
  activeCitation = null,
  onSelectCitation = null,
  onCodeUpdated = null
}) {
  const [validatingIdx, setValidatingIdx] = useState(null);
  const [fixingIdx, setFixingIdx] = useState(null);
  const [localCodeResults, setLocalCodeResults] = useState(null);

  const codeItems = localCodeResults || codeValidations || [];

  const handleRevalidate = async (item, idx) => {
    try {
      setValidatingIdx(idx);
      const res = await api.post("/code/validate", {
        code: item.suggestedFix || item.code,
        language: item.language,
        blockIndex: item.blockIndex ?? idx,
        validationId: item._id
      });
      const updated = res.data.result;
      const nextList = codeItems.map((c, i) => (i === idx ? { ...c, ...updated } : c));
      setLocalCodeResults(nextList);
      if (onCodeUpdated) onCodeUpdated(nextList);
    } catch (err) {
      alert(err.response?.data?.message || "Revalidation failed");
    } finally {
      setValidatingIdx(null);
    }
  };

  const handleSuggestFix = async (item, idx) => {
    try {
      setFixingIdx(idx);
      const res = await api.post("/code/suggest-fix", {
        code: item.code,
        language: item.language,
        errorMessage: item.errorMessage || item.stderr
      });
      const nextList = codeItems.map((c, i) =>
        i === idx ? { ...c, suggestedFix: res.data.suggestedCode } : c
      );
      setLocalCodeResults(nextList);
    } catch (err) {
      alert(err.response?.data?.message || "Failed to generate fix suggestion");
    } finally {
      setFixingIdx(null);
    }
  };

  const limitations = verificationSummary?.limitations || [];
  const claims = verificationSummary?.claims || [];

  return (
    <section className="verification-panel">
      <div className="verification-header">
        <div className="verification-title-group">
          <ShieldCheckIcon className="w-5 h-5" />
          <h3>Article Verification & Provenance Panel</h3>
        </div>
        {providersUsed?.length > 0 && (
          <div className="providers-row">
            {providersUsed.map((p) => (
              <span key={p} className="provider-chip">
                {p}
              </span>
            ))}
          </div>
        )}
      </div>

      {limitations.length > 0 && (
        <div className="alert-banner warning-banner">
          <strong>Verification Limitations:</strong>
          <ul>
            {limitations.map((lim, i) => (
              <li key={i}>{lim}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Citations & Retrieved Sources */}
      <div className="verification-section">
        <h4>Retrieved Sources & Citations ({citations.length})</h4>
        {citations.length === 0 ? (
          <p className="muted-empty">
            No reference sources were retrieved for this article. Claims are ungrounded against user documents.
          </p>
        ) : (
          <div className="citations-grid">
            {citations.map((cit) => {
              const isSelected = activeCitation?.citationNumber === cit.citationNumber;
              return (
                <div
                  key={cit.citationNumber}
                  className={`citation-card ${isSelected ? "selected" : ""}`}
                  onClick={() => onSelectCitation && onSelectCitation(cit)}
                >
                  <div className="citation-card-top">
                    <span className="citation-num-badge">[{cit.citationNumber}]</span>
                    <span className="citation-doc-name">{cit.documentName}</span>
                    {cit.pageNumber && <span className="citation-page">p. {cit.pageNumber}</span>}
                    {typeof cit.similarityScore === "number" && (
                      <span className="citation-score">
                        {(cit.similarityScore * 100).toFixed(0)}% match
                      </span>
                    )}
                  </div>
                  {cit.sourceUrl && (
                    <a
                      href={cit.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="citation-url"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <GlobeIcon /> {cit.sourceUrl}
                    </a>
                  )}
                  <p className="citation-excerpt">{cit.excerpt}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Claim Verification Audit */}
      {claims.length > 0 && (
        <div className="verification-section">
          <h4>
            Factual Claims Audit ({verificationSummary?.supportedClaims || 0} supported /{" "}
            {verificationSummary?.unsupportedClaims || 0} unsupported)
          </h4>
          <div className="claims-list">
            {claims.map((cl, idx) => (
              <div key={idx} className={`claim-row claim-${cl.status}`}>
                <span className={`claim-badge badge-${cl.status}`}>{cl.status}</span>
                <div className="claim-body">
                  <p className="claim-text">{cl.claim}</p>
                  {cl.rationale && <p className="claim-rationale">{cl.rationale}</p>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Code Verification Results */}
      <div className="verification-section">
        <h4>Automated Code Verification ({codeItems.length} blocks)</h4>
        {codeItems.length === 0 ? (
          <p className="muted-empty">No fenced code blocks detected in this article.</p>
        ) : (
          <div className="code-validation-list">
            {codeItems.map((item, idx) => (
              <div key={idx} className="code-val-card">
                <div className="code-val-top">
                  <div className="code-val-meta">
                    <span className="code-lang-pill">{item.language}</span>
                    <span className={`code-status-pill code-status-${item.status}`}>
                      {CODE_STATUS_LABELS[item.status] || item.status}
                    </span>
                    {typeof item.durationMs === "number" && (
                      <span className="code-duration">{item.durationMs}ms</span>
                    )}
                  </div>
                  <div className="code-val-actions">
                    {item.status === "execution_failed" && (
                      <button
                        type="button"
                        className="mini-action-btn"
                        disabled={fixingIdx === idx}
                        onClick={() => handleSuggestFix(item, idx)}
                      >
                        <SparklesIcon className="w-3.5 h-3.5" />
                        {fixingIdx === idx ? "Fixing..." : "Suggest Fix"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="mini-action-btn"
                      disabled={validatingIdx === idx}
                      onClick={() => handleRevalidate(item, idx)}
                    >
                      <RefreshIcon />
                      {validatingIdx === idx ? "Validating..." : "Revalidate"}
                    </button>
                  </div>
                </div>

                {item.stdout && (
                  <pre className="sandbox-output stdout-box">stdout: {item.stdout}</pre>
                )}
                {(item.stderr || item.errorMessage) && (
                  <pre className="sandbox-output stderr-box">
                    {item.errorMessage || item.stderr}
                  </pre>
                )}

                {item.suggestedFix && (
                  <div className="suggested-fix-box">
                    <div className="suggested-fix-label">
                      AI Suggested Correction (click Revalidate to test in sandbox):
                    </div>
                    <pre className="sandbox-output">{item.suggestedFix}</pre>
                  </div>
                )}

                <p className="sandbox-disclaimer">
                  {item.disclaimer ||
                    "Sandbox execution confirms runtime completion without uncaught errors; it does not prove full logical correctness."}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
