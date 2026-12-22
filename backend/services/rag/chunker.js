/**
 * Splits cleaned document text into overlapping chunks while preserving page markers.
 */
export function chunkDocumentText(
  text,
  { chunkSize = 900, chunkOverlap = 180 } = {}
) {
  if (!text || typeof text !== "string") return [];

  const safeSize = Math.max(200, Math.min(4000, chunkSize));
  const safeOverlap = Math.max(0, Math.min(Math.floor(safeSize / 2), chunkOverlap));

  // Parse page markers [[PAGE:N]] and track character offsets
  const pageRegex = /\[\[PAGE:(\d+)\]\]/g;
  const pageMarkers = [];
  let strippedText = "";
  let lastIndex = 0;
  let match;

  while ((match = pageRegex.exec(text)) !== null) {
    strippedText += text.slice(lastIndex, match.index);
    pageMarkers.push({
      offset: strippedText.length,
      pageNumber: parseInt(match[1], 10)
    });
    lastIndex = match.index + match[0].length;
  }
  strippedText += text.slice(lastIndex);
  strippedText = strippedText.trim();

  if (!strippedText) return [];

  const getPageAtOffset = (offset) => {
    let current = pageMarkers.length > 0 ? pageMarkers[0].pageNumber : null;
    for (const marker of pageMarkers) {
      if (marker.offset <= offset) {
        current = marker.pageNumber;
      } else {
        break;
      }
    }
    return current;
  };

  const chunks = [];
  let start = 0;
  let chunkIndex = 0;

  while (start < strippedText.length) {
    let end = Math.min(start + safeSize, strippedText.length);

    // Snap end to a natural paragraph/sentence/word boundary when not at EOF
    if (end < strippedText.length) {
      const windowText = strippedText.slice(start, end);
      const minBreak = Math.floor(safeSize * 0.55);
      const paraBreak = windowText.lastIndexOf("\n\n");
      const lineBreak = windowText.lastIndexOf("\n");
      const sentenceBreak = Math.max(
        windowText.lastIndexOf(". "),
        windowText.lastIndexOf("? "),
        windowText.lastIndexOf("! ")
      );
      const spaceBreak = windowText.lastIndexOf(" ");

      if (paraBreak >= minBreak) {
        end = start + paraBreak + 2;
      } else if (sentenceBreak >= minBreak) {
        end = start + sentenceBreak + 2;
      } else if (lineBreak >= minBreak) {
        end = start + lineBreak + 1;
      } else if (spaceBreak >= minBreak) {
        end = start + spaceBreak + 1;
      }
    }

    const slice = strippedText.slice(start, end).trim();
    if (slice.length > 0) {
      chunks.push({
        chunkIndex,
        content: slice,
        pageNumber: getPageAtOffset(start),
        startChar: start,
        endChar: end,
        tokenEstimate: Math.max(1, Math.ceil(slice.length / 4))
      });
      chunkIndex += 1;
    }

    if (end >= strippedText.length) break;

    let nextStart = end - safeOverlap;
    if (nextStart <= start) {
      nextStart = end;
    } else {
      // Snap overlap start forward to a clean word/line boundary so chunks never begin mid-word
      const afterBoundary = strippedText.slice(nextStart, Math.min(strippedText.length, nextStart + 60));
      const wordGap = afterBoundary.search(/\s+/);
      if (wordGap > 0 && wordGap < 40) {
        nextStart += wordGap + 1;
      }
      while (nextStart < strippedText.length && /\s/.test(strippedText[nextStart])) {
        nextStart += 1;
      }
      if (nextStart >= end) nextStart = end - safeOverlap;
    }
    start = nextStart > start ? nextStart : end;
  }

  return chunks;
}
