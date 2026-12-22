import ArticleVersion from "../models/ArticleVersion.js";

/**
 * Computes line-level diff between two markdown strings using Myers/LCS dynamic programming
 * (falls back cleanly for very large files).
 */
export function computeLineDiff(oldText = "", newText = "") {
  const oldLines = oldText.split(/\r?\n/);
  const newLines = newText.split(/\r?\n/);

  // Guard for huge files to keep O(N*M) fast
  if (oldLines.length * newLines.length > 250000) {
    const oldSet = new Set(oldLines);
    const newSet = new Set(newLines);
    const hunks = [];
    let added = 0;
    let removed = 0;
    for (const line of oldLines) {
      if (!newSet.has(line)) {
        hunks.push({ type: "removed", line });
        removed += 1;
      } else {
        hunks.push({ type: "unchanged", line });
      }
    }
    for (const line of newLines) {
      if (!oldSet.has(line)) {
        hunks.push({ type: "added", line });
        added += 1;
      }
    }
    return {
      hunks,
      stats: { addedLines: added, removedLines: removed, modifiedLines: Math.min(added, removed) }
    };
  }

  const m = oldLines.length;
  const n = newLines.length;
  const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const hunks = [];
  let i = 0;
  let j = 0;
  let addedLines = 0;
  let removedLines = 0;

  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      hunks.push({ type: "unchanged", line: oldLines[i], oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      hunks.push({ type: "removed", line: oldLines[i], oldLine: i + 1 });
      removedLines += 1;
      i += 1;
    } else {
      hunks.push({ type: "added", line: newLines[j], newLine: j + 1 });
      addedLines += 1;
      j += 1;
    }
  }

  while (i < m) {
    hunks.push({ type: "removed", line: oldLines[i], oldLine: i + 1 });
    removedLines += 1;
    i += 1;
  }
  while (j < n) {
    hunks.push({ type: "added", line: newLines[j], newLine: j + 1 });
    addedLines += 1;
    j += 1;
  }

  return {
    hunks,
    stats: {
      addedLines,
      removedLines,
      modifiedLines: Math.min(addedLines, removedLines)
    }
  };
}

export async function createVersionSnapshot({
  article,
  userId,
  authorType = "user",
  summary = "Updated article",
  checkpointName = "",
  restoredFromVersion = null,
  previousContent = ""
}) {
  const latest = await ArticleVersion.findOne({ articleId: article._id })
    .sort({ versionNumber: -1 })
    .lean();

  const nextVersion = latest ? latest.versionNumber + 1 : 1;
  const baseOld = latest ? latest.content : previousContent;
  const { stats } = computeLineDiff(baseOld || "", article.content || "");

  const version = await ArticleVersion.create({
    articleId: article._id,
    userId,
    versionNumber: nextVersion,
    title: article.title,
    content: article.content,
    summary,
    diffStats: stats,
    authorType,
    checkpointName,
    restoredFromVersion
  });

  article.currentVersion = nextVersion;
  await article.save();
  return version;
}
