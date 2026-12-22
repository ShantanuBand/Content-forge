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
      </div>
    </div>
  );
}
