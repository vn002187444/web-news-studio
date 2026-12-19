/**
 * Edge & Node.js compatible S3 Image Mirror (Rule 24: Zero-R2 S3-on-NAS).
 *
 * Mirrors hotlink-blocked external newsroom thumbnails (e.g. vnecdn.net, vnexpress.net,
 * japantimes.co.jp, media.wired.com) to MinIO / S3 (`https://s3.minds.io.vn`) using
 * pure Web Crypto AWS4-HMAC-SHA256 signing (zero external SDKs).
 *
 * Falls back gracefully to the original URL if S3 credentials are not configured
 * or if the upstream fetch / S3 PUT fails.
 */

const HOTLINK_MIRROR_HOSTS = [
  'vnecdn.net',
  'vnexpress.net',
  'japantimes.co.jp',
  'media.wired.com',
  'cdn.arstechnica.net',
  'techcrunch.com',
];

export interface S3MirrorConfig {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  region: string;
  prefix: string;
}

export interface MirrorOptions {
  /** Mirror even if host is not in HOTLINK_MIRROR_HOSTS (skips S3/Sanity/Unsplash). */
  mirrorAllExternal?: boolean;
  /** Force mirror regardless of host checks (still requires S3 credentials). */
  force?: boolean;
  /** Optional explicit config override (useful for tests or Cloudflare env bindings). */
  config?: Partial<S3MirrorConfig>;
}

function readEnv(name: string): string {
  const direct = (process.env as Record<string, string | undefined>)?.[name];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getCloudflareContext } = require('@opennextjs/cloudflare');
    const v = getCloudflareContext?.()?.env?.[name];
    if (typeof v === 'string' && v.trim()) return v.trim();
  } catch {
    // Outside Cloudflare Workers runtime
  }
  return '';
}

export function getS3MirrorConfig(overrides?: Partial<S3MirrorConfig>): S3MirrorConfig {
  const endpoint = (overrides?.endpoint ?? readEnv('S3_ENDPOINT') ?? 'https://s3.minds.io.vn')
    .replace(/\/+$/, '');
  return {
    endpoint: endpoint || 'https://s3.minds.io.vn',
    bucket: overrides?.bucket || readEnv('S3_MEDIA_BUCKET') || 'mstudio-media',
    accessKey: (overrides?.accessKey ?? readEnv('S3_ACCESS_KEY')).trim(),
    secretKey: (overrides?.secretKey ?? readEnv('S3_SECRET_KEY')).trim(),
    region: overrides?.region || readEnv('S3_REGION') || 'us-east-1',
    prefix: (overrides?.prefix || readEnv('S3_NEWS_PREFIX') || 'news-studio/articles').replace(/^\/+|\/+$/g, ''),
  };
}

export function extFromContentType(contentType: string | null | undefined, fallbackUrl = ''): string {
  const lower = (contentType || '').toLowerCase();
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('png')) return 'png';
  if (lower.includes('avif')) return 'avif';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  const m = fallbackUrl.match(/\.(webp|png|jpe?g|avif|gif)(?:[?#]|$)/i);
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
}

export function isMirrorTargetHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return HOTLINK_MIRROR_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export function shouldMirrorToS3(url: string | null | undefined, options: MirrorOptions = {}): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  const cfg = getS3MirrorConfig(options.config);
  if (!cfg.accessKey || !cfg.secretKey) return false;
  if (url.startsWith(`${cfg.endpoint}/`)) return false;
  if (options.force) return true;
  if (url.includes('cdn.sanity.io') || url.includes('images.unsplash.com')) return false;
  if (options.mirrorAllExternal) return true;
  return isMirrorTargetHost(url);
}

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const hash = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return toHex(hash);
}

async function hmacSha256(key: Uint8Array | string, data: string): Promise<Uint8Array> {
  const rawKey = typeof key === 'string' ? new TextEncoder().encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    rawKey as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(data));
  return new Uint8Array(sig);
}

async function getSigningKey(secretKey: string, dateStamp: string, region: string, service: string): Promise<Uint8Array> {
  const kDate = await hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

export async function buildS3ObjectKey(url: string, contentType: string, prefix = 'news-studio/articles'): Promise<string> {
  const hash = (await sha256Hex(url)).slice(0, 16);
  const ext = extFromContentType(contentType, url);
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, '');
  return cleanPrefix ? `${cleanPrefix}/${hash}.${ext}` : `${hash}.${ext}`;
}

export async function putObjectToS3(
  objectKey: string,
  bodyBytes: Uint8Array,
  contentType: string,
  configOverrides?: Partial<S3MirrorConfig>
): Promise<string> {
  const cfg = getS3MirrorConfig(configOverrides);
  const endpointUrl = new URL(cfg.endpoint);
  const host = endpointUrl.host;
  const canonicalUri = `/${cfg.bucket}/${objectKey}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = await sha256Hex(bodyBytes);

  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await getSigningKey(cfg.secretKey, dateStamp, cfg.region, 's3');
  const signature = toHex(await hmacSha256(signingKey, stringToSign));
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const uploadRes = await fetch(`${cfg.endpoint}${canonicalUri}`, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authorization,
    },
    body: bodyBytes as BodyInit,
    signal: AbortSignal.timeout(15000),
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(`S3 PUT ${uploadRes.status}: ${errText.slice(0, 160)}`);
  }

  return `${cfg.endpoint}${canonicalUri}`;
}

/**
 * Mirrors an external image URL to NAS S3 (`s3.minds.io.vn`) when it matches hotlink-blocked
 * domains (e.g. `vnecdn.net`, `vnexpress.net`). Falls back safely to the original URL on error.
 */
export async function mirrorImageToS3(rawUrl: string | null | undefined, options: MirrorOptions = {}): Promise<string> {
  const cleanUrl = (rawUrl || '').replace(/&amp;/g, '&').trim();
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return cleanUrl;
  if (!shouldMirrorToS3(cleanUrl, options)) return cleanUrl;

  try {
    let fetchUrl = cleanUrl;
    if (fetchUrl.includes('media.wired.com/photos/') && fetchUrl.includes('/master/pass/')) {
      fetchUrl = fetchUrl.replace('/master/pass/', '/master/w_1200,c_limit/');
    } else if (fetchUrl.includes('ichef.bbci.co.uk/ace/standard/')) {
      fetchUrl = fetchUrl.replace(/\/ace\/standard\/(?:240|320|480|624)\//i, '/ace/standard/1024/');
    } else if (fetchUrl.includes('ichef.bbci.co.uk/news/')) {
      fetchUrl = fetchUrl.replace(/\/news\/(?:240|320|480|624)\//i, '/news/1024/');
    }

    const sourceOrigin = (() => {
      try {
        const u = new URL(fetchUrl);
        // VnExpress CDN accepts Referer from vnexpress.net
        if (u.hostname.endsWith('vnecdn.net')) return 'https://vnexpress.net/';
        return `${u.origin}/`;
      } catch {
        return undefined;
      }
    })();

    let res: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        res = await fetch(fetchUrl, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            ...(sourceOrigin ? { Referer: sourceOrigin } : {}),
          },
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) break;
      } catch {
        if (attempt === 1) return cleanUrl;
      }
    }

    if (!res || !res.ok) return cleanUrl;
    const contentType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    if (!contentType.startsWith('image/')) return cleanUrl;

    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength < 256 || bytes.byteLength > 5 * 1024 * 1024) {
      return cleanUrl;
    }

    const cfg = getS3MirrorConfig(options.config);
    const objectKey = await buildS3ObjectKey(cleanUrl, contentType, cfg.prefix);
    return await putObjectToS3(objectKey, bytes, contentType, options.config);
  } catch {
    return cleanUrl;
  }
}
