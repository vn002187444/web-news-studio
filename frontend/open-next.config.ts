import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// News Studio dùng NAS S3 (s3.minds.io.vn) cho media và Cloudflare Edge Cache-Control
// (s-maxage=3600, stale-while-revalidate=86400) thay vì Cloudflare R2.
export default defineCloudflareConfig({});
