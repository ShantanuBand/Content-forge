import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import axios from "axios";
import MarkdownRenderer from "../components/MarkdownRenderer";
import { GlobeIcon } from "../components/Icons";

export default function PublicArticle() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [article, setArticle] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    axios
      .get(`/api/public/articles/${slug}`)
      .then((res) => setArticle(res.data.article))
      .catch((err) => setError(err.response?.data?.message || "Shared article not found"))
      .finally(() => setLoading(false));
  }, [slug]);

  if (loading) {
    return <div className="detail-container"><p className="muted-empty">Loading shared article...</p></div>;
  }

  if (error || !article) {
    return (
      <div className="detail-container" style={{ textAlign: "center", paddingTop: "80px" }}>
        <h2 style={{ color: "#ef4444", marginBottom: "12px" }}>{error || "Article Not Found"}</h2>
        <button className="back-btn-link" onClick={() => navigate("/")}>
          Go to ContentForge
        </button>
      </div>
    );
  }

  return (
    <div className="detail-container">
      <div className="public-share-banner">
        <GlobeIcon />
        <span>Public Shared Article · {article.wordCount || 0} words · {article.readingTimeMinutes || 1} min read</span>
      </div>

      <div className="edit-card">
        <div className="result-header">
          <h1 className="result-title">{article.title}</h1>
        </div>
        <div className="result-body">
          <MarkdownRenderer content={article.content} />
        </div>

        {article.citations?.length > 0 && (
          <div className="rag-context-panel" style={{ marginTop: "24px" }}>
            <div className="rag-context-header">
              <div className="rag-context-title">
                <span>Cited Reference Sources</span>
              </div>
              <span className="rag-context-badge">{article.citations.length} source{article.citations.length > 1 ? "s" : ""}</span>
            </div>
            <div className="rag-context-grid">
              {article.citations.map((cit, idx) => (
                <div key={`${cit.citationNumber}-${idx}`} className="rag-context-item">
                  <div className="rag-context-item-top">
                    <strong>[{cit.citationNumber}] {cit.documentName}</strong>
                    {cit.pageNumber && <span className="muted-hint">p. {cit.pageNumber}</span>}
                  </div>
                  {cit.sourceUrl && /^https?:\/\//i.test(cit.sourceUrl) && (
                    <a href={cit.sourceUrl} target="_blank" rel="noopener noreferrer" className="muted-hint">
                      {cit.sourceUrl}
                    </a>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
