import { useState, useEffect, useRef, useCallback } from "react";
import { api } from "../services/api";
import {
  DatabaseIcon,
  UploadCloudIcon,
  SearchIcon,
  TrashIcon,
  GlobeIcon,
  FileTextIcon,
  RefreshIcon
} from "../components/Icons";

export default function KnowledgeBase() {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [urlTitle, setUrlTitle] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [totalDocs, setTotalDocs] = useState(0);
  const [semanticQuery, setSemanticQuery] = useState("");
  const [semanticResults, setSemanticResults] = useState(null);
  const [searchingSemantic, setSearchingSemantic] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const fileInputRef = useRef(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const fetchDocuments = useCallback(async () => {
    try {
      const res = await api.get("/documents", {
        params: {
          limit: 50,
          ...(debouncedSearch ? { search: debouncedSearch } : {})
        }
      });
      setDocuments(res.data.documents || []);
      setTotalDocs(res.data.total ?? (res.data.documents?.length || 0));
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load documents");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  // Poll while any document is pending or processing
  useEffect(() => {
    const hasPending = documents.some((d) => ["pending", "processing"].includes(d.status));
    if (!hasPending) return;
    const timer = setInterval(fetchDocuments, 2500);
    return () => clearInterval(timer);
  }, [documents, fetchDocuments]);

  const handleFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    setError("");
    setStatusMessage("");

    const maxBytes = 10 * 1024 * 1024;
    const oversized = files.find((f) => f.size > maxBytes);
    if (oversized) {
      setError(`"${oversized.name}" exceeds the 10 MB upload limit.`);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    try {
      setUploading(true);
      const uploadedNames = [];
      for (const file of files) {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("title", file.name);
        await api.post("/documents/upload?wait=true", formData, {
          headers: { "Content-Type": "multipart/form-data" }
        });
        uploadedNames.push(file.name);
      }
      setStatusMessage(
        uploadedNames.length === 1
          ? `Uploaded and indexed "${uploadedNames[0]}" successfully.`
          : `Uploaded and indexed ${uploadedNames.length} documents successfully.`
      );
      await fetchDocuments();
    } catch (err) {
      setError(err.response?.data?.message || "Document upload failed");
      await fetchDocuments();
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleUrlIngest = async (e) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setError("");
    setStatusMessage("");
    try {
      setUploading(true);
      await api.post("/documents/url?wait=true", {
        url: urlInput.trim(),
        title: urlTitle.trim() || undefined
      });
      setStatusMessage(`Ingested URL "${urlInput.trim()}" successfully.`);
      setUrlInput("");
      setUrlTitle("");
      await fetchDocuments();
    } catch (err) {
      setError(err.response?.data?.message || "URL ingestion failed");
      await fetchDocuments();
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Delete this document and all its vector chunks?")) return;
    try {
      await api.delete(`/documents/${id}`);
      setDocuments((prev) => prev.filter((d) => d._id !== id));
      setTotalDocs((prev) => Math.max(0, prev - 1));
      setSemanticResults((prev) =>
        prev
          ? { ...prev, chunks: (prev.chunks || []).filter((c) => c.documentId !== id) }
          : null
      );
    } catch (err) {
      setError(err.response?.data?.message || "Failed to delete document");
    }
  };

  const handleSemanticSearch = async (e) => {
    e.preventDefault();
    if (!semanticQuery.trim()) return;
    try {
      setSearchingSemantic(true);
      const res = await api.post("/documents/search", { query: semanticQuery.trim(), topK: 5 });
      setSemanticResults(res.data);
    } catch (err) {
      setError(err.response?.data?.message || "Semantic search failed");
    } finally {
      setSearchingSemantic(false);
    }
  };

  const readyCount = documents.filter((d) => d.status === "ready").length;
  const totalChunks = documents.reduce((sum, d) => sum + (d.chunkCount || 0), 0);

  return (
    <div className="workspace-page">
      <div className="orion-pipeline-full" style={{ padding: "26px" }}>
        <div className="orion-command-top" style={{ marginBottom: "22px" }}>
          <div>
            <span className="orion-eyebrow">RETRIEVAL-AUGMENTED GENERATION</span>
            <h1 className="orion-flow-title">RAG Document Knowledge Base</h1>
          </div>
          <div className="dashboard-kpi-strip" style={{ marginTop: 0 }}>
            <div className="mini-stat-pill">
              <DatabaseIcon /> <span>{readyCount}/{totalDocs} Ready Docs</span>
            </div>
            <div className="mini-stat-pill">
              <FileTextIcon /> <span>{totalChunks.toLocaleString()} Indexed Chunks</span>
            </div>
            <button type="button" className="secondary-btn" onClick={fetchDocuments}>
              <RefreshIcon /> Refresh
            </button>
          </div>
        </div>

        <div>

          {error && <div className="alert-banner error-banner">{error}</div>}
          {statusMessage && <div className="alert-banner success-banner">{statusMessage}</div>}

          <div className="kb-ingest-grid">
            {/* Drag and drop file uploader */}
            <div
              className={`dropzone-card orion-dropzone-blue ${dragActive ? "drag-active" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                handleFiles(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,.md,.markdown,.docx"
                multiple
                style={{ display: "none" }}
                onChange={(e) => handleFiles(e.target.files)}
              />
              <UploadCloudIcon className="dropzone-icon" />
              <h3>{uploading ? "Processing & Indexing..." : "Upload RAG Document"}</h3>
              <p>PDF, TXT, Markdown (.md), DOCX up to 10 MB</p>
            </div>

            {/* URL Ingestion */}
            <form className="panel-card url-ingest-card" onSubmit={handleUrlIngest}>
              <div className="panel-card-header">
                <GlobeIcon />
                <h3>Ingest Documentation URL</h3>
              </div>
              <p className="muted-hint">
                Fetch and index technical documentation from a public web URL for RAG context.
              </p>
              <input
                type="url"
                className="edit-input"
                placeholder="https://docs.example.com/architecture"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                required
              />
              <input
                type="text"
                className="edit-input"
                placeholder="Optional custom document title"
                value={urlTitle}
                onChange={(e) => setUrlTitle(e.target.value)}
              />
              <button type="submit" className="orion-primary-pill-btn" disabled={uploading}>
                {uploading ? "Ingesting..." : "Ingest & Index URL"}
              </button>
            </form>
          </div>

          {/* Semantic Retrieval Tester */}
          <form className="panel-card semantic-test-card" onSubmit={handleSemanticSearch}>
            <div className="semantic-row">
              <input
                type="text"
                className="edit-input"
                placeholder="Search uploaded document context (e.g. 'How does consensus work?')"
                value={semanticQuery}
                onChange={(e) => setSemanticQuery(e.target.value)}
              />
              <button type="submit" className="orion-primary-pill-btn" disabled={searchingSemantic}>
                {searchingSemantic ? "Searching..." : "Retrieve Context"}
              </button>
            </div>

            {semanticResults && (
              <div className="semantic-results-box">
                <p className="muted-hint">
                  Found <strong>{semanticResults.chunks?.length || 0}</strong> matching context chunk(s)
                </p>
                {semanticResults.chunks?.length === 0 ? (
                  <p className="muted-empty">No matching context chunks found for this query.</p>
                ) : (
                  semanticResults.chunks.map((c) => (
                    <div key={c.chunkId} className="citation-card">
                      <div className="citation-card-top">
                        <span className="citation-doc-name">{c.documentName}</span>
                        {c.pageNumber && <span className="citation-page">p. {c.pageNumber}</span>}
                        <span className="citation-score">
                          {(c.similarityScore * 100).toFixed(1)}% match
                        </span>
                      </div>
                      <p className="citation-excerpt">{c.excerpt}</p>
                    </div>
                  ))
                )}
              </div>
            )}
          </form>

          {/* Documents List */}
          <div className="panel-card" style={{ marginBottom: 0 }}>
            <div className="drafts-header" style={{ marginBottom: "18px" }}>
              <h3>Indexed Documents ({documents.length})</h3>
              <div className="search-box">
                <SearchIcon />
                <input
                  type="text"
                  className="search-input"
                  placeholder="Filter documents..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            {loading ? (
              <p className="muted-empty">Loading documents...</p>
            ) : documents.length === 0 ? (
              <div className="no-drafts">
                No documents uploaded yet. Drop a PDF, Markdown, DOCX, TXT file or ingest a URL above.
              </div>
            ) : (
              <div className="docs-table-list">
                {documents.map((doc) => (
                  <div key={doc._id} className="doc-row-item">
                    <div className="doc-row-main">
                      <div className="file-icon-badge">
                        {doc.sourceType === "url" ? <GlobeIcon /> : <FileTextIcon />}
                      </div>
                      <div>
                        <div className="doc-row-title">{doc.title}</div>
                        <div className="doc-row-meta">
                          <span className="type-badge">{doc.sourceType.toUpperCase()}</span>
                          <span>{doc.chunkCount || 0} chunks</span>
                          {doc.pageCount && <span>{doc.pageCount} pages</span>}
                          {doc.embeddingModel && <span>{doc.embeddingModel}</span>}
                        </div>
                        {doc.errorMessage && (
                          <div className="doc-error-text">{doc.errorMessage}</div>
                        )}
                      </div>
                    </div>

                    <div className="doc-row-actions">
                      <span className={`status-chip status-${doc.status}`}>{doc.status}</span>
                      <button
                        type="button"
                        className="icon-danger-btn"
                        onClick={() => handleDelete(doc._id)}
                        title="Delete document"
                      >
                        <TrashIcon />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
