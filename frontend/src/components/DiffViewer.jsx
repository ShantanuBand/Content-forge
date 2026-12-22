export default function DiffViewer({ hunks = [], stats = null, title = "Version Diff" }) {
  return (
    <div className="diff-viewer-card">
      <div className="diff-viewer-header">
        <h4>{title}</h4>
        {stats && (
          <div className="diff-stats-pills">
            <span className="diff-stat-add">+{stats.addedLines || 0}</span>
            <span className="diff-stat-del">-{stats.removedLines || 0}</span>
          </div>
        )}
      </div>
      <div className="diff-lines-container">
        {hunks.length === 0 ? (
          <p className="muted-empty">No differences between selected versions.</p>
        ) : (
          hunks.map((h, idx) => (
            <div key={idx} className={`diff-line diff-line-${h.type}`}>
              <span className="diff-prefix">
                {h.type === "added" ? "+" : h.type === "removed" ? "-" : " "}
              </span>
              <span className="diff-text">{h.line || " "}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
