import { defineCloudflareConfig } from "@opennextjs/cloudflare";
// Khi đã gắn R2 bucket `NEXT_INC_CACHE_R2_BUCKET` vào wrangler.jsonc,
// bỏ chú thích 2 dòng dưới để bật Edge Regional Cache (long-lived) giảm TTFB xuống <100ms:
// import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
// import { withRegionalCache } from "@opennextjs/cloudflare/overrides/incremental-cache/regional-cache";

export default defineCloudflareConfig({
  // incrementalCache: withRegionalCache(r2IncrementalCache, { mode: "long-lived" }),
});
