import mongoose from "mongoose";
import ProviderUsage from "../models/ProviderUsage.js";
import Draft from "../models/Draft.js";
import Document from "../models/Document.js";
import GenerationJob from "../models/GenerationJob.js";
import { getProviderHealthSnapshot } from "../services/ai/providerRouter.js";

function resolveRangeCutoff(range = "all") {
  const now = Date.now();
  switch (range) {
    case "1w":
    case "7d":
      return new Date(now - 7 * 24 * 60 * 60 * 1000);
    case "1m":
    case "30d":
      return new Date(now - 30 * 24 * 60 * 60 * 1000);
    case "3m":
    case "90d":
      return new Date(now - 90 * 24 * 60 * 60 * 1000);
    case "1y":
      return new Date(now - 365 * 24 * 60 * 60 * 1000);
    default:
      return null;
  }
}

export const getAnalytics = async (req, res, next) => {
  try {
    const userObjectId = new mongoose.Types.ObjectId(req.user.id);
    const range = String(req.query.range || "all").toLowerCase();
    const cutoff = resolveRangeCutoff(range);

    const usageMatch = { userId: userObjectId };
    if (cutoff) usageMatch.createdAt = { $gte: cutoff };

    const [usageAgg, providerBreakdown, stageBreakdown, timelineSeries, recentJobs, counts] =
      await Promise.all([
        ProviderUsage.aggregate([
          { $match: usageMatch },
          {
            $group: {
              _id: null,
              totalRequests: { $sum: 1 },
              successfulRequests: { $sum: { $cond: ["$success", 1, 0] } },
              failedRequests: { $sum: { $cond: ["$success", 0, 1] } },
              avgLatencyMs: { $avg: "$latencyMs" },
              totalTokens: { $sum: "$totalTokens" },
              estimatedCostUsd: { $sum: "$estimatedCostUsd" },
              fallbackEvents: { $sum: { $cond: ["$isFallback", 1, 0] } }
            }
          }
        ]),
        ProviderUsage.aggregate([
          { $match: usageMatch },
          {
            $group: {
              _id: "$provider",
              requests: { $sum: 1 },
              successes: { $sum: { $cond: ["$success", 1, 0] } },
              failures: { $sum: { $cond: ["$success", 0, 1] } },
              avgLatencyMs: { $avg: "$latencyMs" },
              totalTokens: { $sum: "$totalTokens" },
              estimatedCostUsd: { $sum: "$estimatedCostUsd" }
            }
          },
          { $sort: { requests: -1 } }
        ]),
        ProviderUsage.aggregate([
          { $match: usageMatch },
          {
            $group: {
              _id: "$stageName",
              requests: { $sum: 1 },
              tokens: { $sum: "$totalTokens" },
              avgLatencyMs: { $avg: "$latencyMs" }
            }
          },
          { $sort: { requests: -1 } },
          { $limit: 6 }
        ]),
        ProviderUsage.aggregate([
          { $match: usageMatch },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m-%d", date: "$createdAt" }
              },
              requests: { $sum: 1 },
              successes: { $sum: { $cond: ["$success", 1, 0] } },
              tokens: { $sum: "$totalTokens" }
            }
          },
          { $sort: { _id: 1 } },
          { $limit: 14 }
        ]),
        GenerationJob.find({ userId: req.user.id })
          .select("topic status totalDurationMs totalTokens estimatedCostUsd createdAt")
          .sort({ createdAt: -1 })
          .limit(10)
          .lean(),
        Promise.all([
          Draft.countDocuments({ userId: req.user.id }),
          Document.countDocuments({ userId: req.user.id, status: "ready" }),
          GenerationJob.countDocuments({ userId: req.user.id })
        ])
      ]);

    const summary = usageAgg[0] || {
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      avgLatencyMs: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      fallbackEvents: 0
    };

    res.status(200).json({
      success: true,
      range,
      summary: {
        totalRequests: summary.totalRequests,
        successfulRequests: summary.successfulRequests,
        failedRequests: summary.failedRequests,
        avgResponseTimeMs: Math.round(summary.avgLatencyMs || 0),
        totalTokens: summary.totalTokens,
        estimatedCostUsd: Number((summary.estimatedCostUsd || 0).toFixed(6)),
        fallbackEvents: summary.fallbackEvents
      },
      providers: providerBreakdown.map((p) => ({
        provider: p._id,
        requests: p.requests,
        successes: p.successes,
        failures: p.failures,
        avgResponseTimeMs: Math.round(p.avgLatencyMs || 0),
        totalTokens: p.totalTokens,
        estimatedCostUsd: Number((p.estimatedCostUsd || 0).toFixed(6))
      })),
      stages: stageBreakdown.map((s) => ({
        stageName: s._id,
        requests: s.requests,
        tokens: s.tokens,
        avgResponseTimeMs: Math.round(s.avgLatencyMs || 0)
      })),
      timeline: timelineSeries.map((t) => ({
        date: t._id,
        requests: t.requests,
        successes: t.successes,
        tokens: t.tokens
      })),
      providerHealth: getProviderHealthSnapshot(),
      counts: {
        articles: counts[0],
        knowledgeDocuments: counts[1],
        generationJobs: counts[2]
      },
      recentJobs
    });
  } catch (err) {
    next(err);
  }
};
