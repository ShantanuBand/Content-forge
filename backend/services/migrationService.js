import Draft from "../models/Draft.js";
import ArticleVersion from "../models/ArticleVersion.js";
import { logger } from "../config/logger.js";

/**
 * Safely migrates pre-upgrade Draft documents without deleting or overwriting user content.
 * - Marks drafts lacking userId with isLegacy: true and default wordCount/readingTimeMinutes.
 * - Never exposes private drafts; legacy unowned drafts remain marked isLegacy: true until claimed or migrated.
 * - Ensures every owned draft has at least an initial ArticleVersion v1 snapshot.
 */
export async function runSafeStartupMigration() {
  try {
    const legacyResult = await Draft.updateMany(
      { userId: null, isLegacy: { $ne: true } },
      { $set: { isLegacy: true } }
    );

    if (legacyResult.modifiedCount > 0) {
      logger.info(
        { count: legacyResult.modifiedCount },
        "Tagged legacy unowned drafts safely without data loss"
      );
    }

    // Backfill wordCount on any drafts missing it
    const missingMetrics = await Draft.find({
      $or: [{ wordCount: { $exists: false } }, { wordCount: 0 }]
    }).limit(200);

    for (const draft of missingMetrics) {
      if (draft.content) {
        const words = draft.content.trim().split(/\s+/).filter(Boolean).length;
        draft.wordCount = words;
        draft.readingTimeMinutes = Math.max(1, Math.ceil(words / 200));
        await draft.save();
      }
    }

    // Backfill initial ArticleVersion for owned drafts that don't have any version yet
    const ownedDrafts = await Draft.find({ userId: { $ne: null } })
      .select("_id userId title content currentVersion createdAt")
      .lean();

    for (const d of ownedDrafts) {
      const existingVersion = await ArticleVersion.exists({ articleId: d._id });
      if (!existingVersion) {
        await ArticleVersion.create({
          articleId: d._id,
          userId: d.userId,
          versionNumber: d.currentVersion || 1,
          title: d.title,
          content: d.content,
          summary: "Initial version (migrated)",
          authorType: "system",
          checkpointName: "Initial Snapshot"
        });
      }
    }
  } catch (err) {
    logger.warn({ err: err.message }, "Startup migration skipped or encountered non-fatal issue");
  }
}

/**
 * Claims any legacy unowned drafts for a designated user (e.g., when migrating a single-tenant DB).
 */
export async function claimLegacyDraftsForUser(userId) {
  const res = await Draft.updateMany(
    { userId: null, isLegacy: true },
    { $set: { userId, isLegacy: false } }
  );
  return res.modifiedCount;
}
