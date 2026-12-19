import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildS3ObjectKey,
  extFromContentType,
  isMirrorTargetHost,
  shouldMirrorToS3,
} from './s3-mirror';

describe('s3-mirror helpers', () => {
  test('detects hotlink-blocked hosts including vnecdn.net', () => {
    assert.strictEqual(isMirrorTargetHost('https://vcdn1-vnexpress.vnecdn.net/2026/12/18/photo.jpg'), true);
    assert.strictEqual(isMirrorTargetHost('https://i1-vnexpress.vnecdn.net/2026/12/18/a.png'), true);
    assert.strictEqual(isMirrorTargetHost('https://media.wired.com/photos/123/master/pass/img.jpg'), true);
    assert.strictEqual(isMirrorTargetHost('https://cdn.sanity.io/images/cb3cdnq7/production/a.jpg'), false);
    assert.strictEqual(isMirrorTargetHost('https://images.unsplash.com/photo-123'), false);
  });

  test('shouldMirrorToS3 requires S3 credentials and skips already-mirrored URLs', () => {
    const creds = {
      endpoint: 'https://s3.minds.io.vn',
      bucket: 'mstudio-media',
      accessKey: 'test-ak',
      secretKey: 'test-sk',
      region: 'us-east-1',
      prefix: 'news-studio/articles',
    };
    assert.strictEqual(
      shouldMirrorToS3('https://vcdn1-vnexpress.vnecdn.net/2026/12/18/photo.jpg', { config: creds }),
      true
    );
    assert.strictEqual(
      shouldMirrorToS3('https://s3.minds.io.vn/mstudio-media/news-studio/articles/abc.jpg', { config: creds }),
      false
    );
    assert.strictEqual(
      shouldMirrorToS3('https://vcdn1-vnexpress.vnecdn.net/2026/12/18/photo.jpg', {
        config: { ...creds, accessKey: '', secretKey: '' },
      }),
      false
    );
  });

  test('extFromContentType and buildS3ObjectKey produce deterministic keys', async () => {
    assert.strictEqual(extFromContentType('image/webp', 'https://example.com/a'), 'webp');
    assert.strictEqual(extFromContentType('image/jpeg', 'https://example.com/a.png'), 'jpg');
    assert.strictEqual(extFromContentType('', 'https://example.com/a.avif?w=800'), 'avif');

    const k1 = await buildS3ObjectKey('https://vcdn1-vnexpress.vnecdn.net/a.jpg', 'image/jpeg', 'news-studio/articles');
    const k2 = await buildS3ObjectKey('https://vcdn1-vnexpress.vnecdn.net/a.jpg', 'image/jpeg', 'news-studio/articles');
    assert.strictEqual(k1, k2);
    assert.match(k1, /^news-studio\/articles\/[0-9a-f]{16}\.jpg$/);
  });
});
