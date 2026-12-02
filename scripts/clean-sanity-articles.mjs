import fs from 'node:fs';
import path from 'node:path';

const envPath = path.resolve(process.cwd(), 'frontend/.env.local');
const env = fs.readFileSync(envPath, 'utf8').split(/\r?\n/).reduce((acc, line) => {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) acc[m[1].trim()] = m[2].trim();
  return acc;
}, {});

const PROJECT_ID = env.NEXT_PUBLIC_SANITY_PROJECT_ID || env.SANITY_PROJECT_ID;
const DATASET = env.NEXT_PUBLIC_SANITY_DATASET || env.SANITY_DATASET || 'production';
const TOKEN = env.SANITY_API_TOKEN;
const APPLY = process.argv.includes('--apply');

if (!PROJECT_ID || !TOKEN) {
  console.error('Missing Sanity credentials in frontend/.env.local');
  process.exit(1);
}

const key = () => Math.random().toString(36).slice(2, 10);

function stripHtmlTags(input) {
  return String(input || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:div|p|span|strong|em|b|i|details|summary|a|ul|ol|li)[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function blocksToMarkdown(body) {
  if (!Array.isArray(body)) return '';
  const lines = [];
  for (const b of body) {
    if (!b) continue;
    if (b._type === 'keyTakeaways') {
      lines.push('## Những điểm chính (Key Takeaways)');
      for (const it of b.items || []) lines.push(`- ${it}`);
      continue;
    }
    if (b._type === 'faqItem') {
      lines.push(`### Q: ${b.question || ''}`);
      lines.push(`A: ${b.answer || ''}`);
      continue;
    }
    if (b._type === 'sourceAttribution') {
      if (b.sourceName) {
        lines.push(`<div class="source">Nguồn tin gốc: ${b.sourceName}${b.sourceUrl ? ` <a href="${b.sourceUrl}">Xem bài gốc</a>` : ''}</div>`);
      }
      if (b.note) {
        lines.push(`<div class="note">Lưu ý biên tập: ${b.note}</div>`);
      }
      continue;
    }
    if (b._type !== 'block') continue;

    const defs = new Map((b.markDefs || []).map((d) => [d._key, d]));
    const text = (b.children || [])
      .map((c) => {
        let t = c.text || '';
        const marks = c.marks || [];
        for (const m of marks) {
          if (m === 'strong') t = `**${t}**`;
          else if (m === 'em') t = `*${t}*`;
          else if (defs.has(m)) {
            const d = defs.get(m);
            if (d?._type === 'link' && d.href) t = `[${t}](${d.href})`;
          }
        }
        return t;
      })
      .join('');

    if (!text.trim()) continue;
    if (b.style === 'h2') lines.push(`## ${text}`);
    else if (b.style === 'h3') lines.push(`### ${text}`);
    else if (b.style === 'blockquote') lines.push(`> ${text}`);
    else if (b.listItem === 'bullet') lines.push(`- ${text}`);
    else lines.push(text);
  }
  return lines.join('\n');
}

function markdownToBlocks(md) {
  const parseSpans = (text) => {
    const children = [];
    const markDefs = [];
    const tokenRe = /(\[([^\]]+)\]\(([^)]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*)/g;
    let last = 0;
    let m;
    const pushText = (t, marks) => {
      if (!t) return;
      const span = { _type: 'span', _key: key(), text: t };
      if (marks && marks.length > 0) span.marks = marks;
      children.push(span);
    };
    let li = 0;
    while ((m = tokenRe.exec(text)) !== null) {
      pushText(text.slice(last, m.index));
      if (m[2] !== undefined && m[3] !== undefined) {
        const linkKey = `link-${li++}-${key()}`;
        pushText(m[2], [linkKey]);
        markDefs.push({ _type: 'link', _key: linkKey, href: m[3].trim() });
      } else if (m[4] !== undefined) {
        pushText(m[4], ['strong']);
      } else if (m[5] !== undefined) {
        pushText(m[5], ['strong']);
      } else if (m[6] !== undefined) {
        pushText(m[6], ['em']);
      }
      last = m.index + m[0].length;
    }
    pushText(text.slice(last));
    return { children, markDefs };
  };

  let normalized = (md || '').replace(/\bclassName\s*=/g, 'class=');
  const extractedFaqs = [];
  normalized = normalized.replace(/<details[\s\S]*?<\/details>/gi, (block) => {
    const sumMatch = block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i);
    const rawQ = sumMatch ? stripHtmlTags(sumMatch[1]).replace(/^Q\s*[:.\-]?\s*/i, '').trim() : '';
    const afterSummary = sumMatch ? block.slice(block.indexOf('</summary>') + '</summary>'.length) : block;
    const rawA = stripHtmlTags(afterSummary).replace(/^A\s*[:.\-]?\s*/i, '').trim();
    if (rawQ && rawA) {
      const idx = extractedFaqs.push({ question: rawQ, answer: rawA }) - 1;
      return `\n__FAQ_TOKEN_${idx}__\n`;
    }
    return '\n';
  });

  let sourceName = '';
  let sourceUrl = '';
  let editorialNote = '';
  normalized = normalized.replace(/<div[^>]*>[\s\S]*?Nguồn tin gốc:\s*([^<\n]+)[\s\S]*?<\/div>(?:\s*<\/div>)?/gi, (block, src) => {
    sourceName = stripHtmlTags(src);
    const hrefMatch = block.match(/href=["']([^"']+)["']/i);
    if (hrefMatch?.[1]) sourceUrl = hrefMatch[1].trim();
    return '\n';
  });
  normalized = normalized.replace(/<div[^>]*>[\s\S]*?Lưu ý biên tập:[\s\S]*?<\/div>(?:\s*<\/div>)?/gi, (block) => {
    editorialNote = stripHtmlTags(block).replace(/^🛡️\s*/, '').replace(/^Lưu ý biên tập:\s*/i, '').trim();
    return '\n';
  });

  const blocks = [];
  const lines = normalized.split('\n');
  let i = 0;
  let inFaqSection = false;

  while (i < lines.length) {
    const line = lines[i].trim();
    i++;
    if (!line || line === '---') continue;

    const faqTokenMatch = line.match(/^__FAQ_TOKEN_(\d+)__$/);
    if (faqTokenMatch) {
      const item = extractedFaqs[Number(faqTokenMatch[1])];
      if (item) blocks.push({ _type: 'faqItem', _key: key(), question: item.question, answer: item.answer });
      continue;
    }

    if (/<img\b[^>]*src=["']([^"']+)["']/i.test(line)) {
      const imgMatch = line.match(/<img\b[^>]*src=["']([^"']+)["'][^>]*>/i);
      const altMatch = line.match(/<img\b[^>]*alt=["']([^"']*)["']/i);
      if (imgMatch?.[1]) {
        blocks.push({
          _type: 'image',
          _key: key(),
          url: imgMatch[1].replace(/&amp;/g, '&'),
          alt: altMatch?.[1] || 'Minh họa bài viết',
        });
      }
      const remainder = stripHtmlTags(line.replace(/<img\b[^>]*>/gi, ' '));
      if (remainder) {
        const { children, markDefs } = parseSpans(remainder);
        if (children.length > 0) blocks.push({ _type: 'block', _key: key(), style: 'normal', children, markDefs });
      }
      continue;
    }

    if (/^<\/?(?:div|details|summary|span|p|a|section|article|figure|figcaption)\b/i.test(line)) {
      const cleaned = stripHtmlTags(line);
      if (!cleaned || /^Xem bài gốc/i.test(cleaned)) continue;
      const { children, markDefs } = parseSpans(cleaned);
      if (children.length > 0) blocks.push({ _type: 'block', _key: key(), style: 'normal', children, markDefs });
      continue;
    }

    if (line.startsWith('## ')) {
      const headingText = stripHtmlTags(line.slice(3));
      const isTakeaways = /những điểm chính|key takeaways/i.test(headingText);
      inFaqSection = /câu hỏi thường gặp|faq/i.test(headingText);

      if (isTakeaways) {
        const items = [];
        while (i < lines.length) {
          const next = lines[i].trim();
          if (!next) { i++; continue; }
          if (/^[-*]\s+/.test(next)) {
            items.push(stripHtmlTags(next.replace(/^[-*]\s+/, '').replace(/\*\*/g, '')));
            i++;
          } else {
            break;
          }
        }
        if (items.length > 0) {
          blocks.push({ _type: 'keyTakeaways', _key: key(), items });
          continue;
        }
      }

      const { children, markDefs } = parseSpans(headingText);
      blocks.push({ _type: 'block', _key: key(), style: 'h2', children, markDefs });
      continue;
    }

    if (line.startsWith('### ')) {
      const h3Text = stripHtmlTags(line.slice(4));
      if (inFaqSection) {
        const qClean = h3Text.replace(/^(?:Q|Hỏi)\s*\d*\s*[:.\-]?\s*/i, '').trim();
        const ansParts = [];
        while (i < lines.length) {
          const next = lines[i].trim();
          if (!next) { i++; if (ansParts.length > 0) break; continue; }
          if (next.startsWith('#') || /^__FAQ_TOKEN_/.test(next)) break;
          ansParts.push(stripHtmlTags(next.replace(/^(?:A|Đáp|Trả lời)\s*\d*\s*[:.\-]?\s*/i, '').replace(/\*\*/g, '')));
          i++;
        }
        if (qClean && ansParts.length > 0) {
          blocks.push({ _type: 'faqItem', _key: key(), question: qClean, answer: ansParts.join(' ') });
          continue;
        }
      }
      const { children, markDefs } = parseSpans(h3Text);
      blocks.push({ _type: 'block', _key: key(), style: 'h3', children, markDefs });
      continue;
    }

    if (line.startsWith('> ')) {
      const { children, markDefs } = parseSpans(line.slice(2).trim());
      if (children.length > 0) blocks.push({ _type: 'block', _key: key(), style: 'blockquote', children, markDefs });
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const { children, markDefs } = parseSpans(line.replace(/^[-*]\s+/, ''));
      blocks.push({ _type: 'block', _key: key(), style: 'normal', listItem: 'bullet', level: 1, children, markDefs });
      continue;
    }

    if (inFaqSection && /^(?:\*\*)?(?:Q|Hỏi)\s*\d*\s*[:.\-]/i.test(line)) {
      const qClean = stripHtmlTags(line).replace(/\*\*/g, '').replace(/^(?:Q|Hỏi)\s*\d*\s*[:.\-]?\s*/i, '').trim();
      const ansParts = [];
      while (i < lines.length) {
        const next = lines[i].trim();
        if (!next) { i++; if (ansParts.length > 0) break; continue; }
        if (next.startsWith('#') || /^(?:\*\*)?(?:Q|Hỏi)\s*\d*\s*[:.\-]/i.test(next) || /^__FAQ_TOKEN_/.test(next)) break;
        ansParts.push(stripHtmlTags(next).replace(/\*\*/g, '').replace(/^(?:A|Đáp|Trả lời)\s*[:.\-]?\s*/i, '').trim());
        i++;
      }
      if (qClean && ansParts.length > 0) {
        blocks.push({ _type: 'faqItem', _key: key(), question: qClean, answer: ansParts.join(' ') });
        continue;
      }
    }

    const cleanedLine = /<[a-z][^>]*>/i.test(line) ? stripHtmlTags(line) : line;
    if (!cleanedLine) continue;
    const { children, markDefs } = parseSpans(cleanedLine.replace(/^\d+\.\s+/, ''));
    if (children.length === 0) continue;
    blocks.push({ _type: 'block', _key: key(), style: 'normal', children, markDefs });
  }

  if (sourceName || editorialNote) {
    blocks.push({
      _type: 'sourceAttribution',
      _key: key(),
      sourceName: sourceName || 'Tổng hợp Quốc tế',
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(editorialNote ? { note: editorialNote } : {}),
    });
  }

  return blocks;
}

function needsCleanup(body) {
  if (!Array.isArray(body) || body.length === 0) return false;
  for (const b of body) {
    if (b?._type !== 'block') continue;
    const txt = (b.children || []).map((c) => c.text || '').join('');
    if (/<(details|summary|div|p|span|a)\b/i.test(txt) || /className=/.test(txt) || /\*\*[^*]+\*\*/.test(txt)) {
      return true;
    }
  }
  return false;
}

async function querySanity(groq, params = {}) {
  const url = new URL(`https://${PROJECT_ID}.api.sanity.io/v2024-01-01/data/query/${DATASET}`);
  url.searchParams.set('query', groq);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(`$${k}`, JSON.stringify(v));
  }
  const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
  const json = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(json));
  return json.result;
}

async function mutateSanity(mutations) {
  const res = await fetch(`https://${PROJECT_ID}.api.sanity.io/v2024-01-01/data/mutate/${DATASET}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ mutations }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(json));
  return json;
}

async function run() {
  let lastId = '';
  let scanned = 0;
  let dirty = 0;
  let patched = 0;
  let stillDirtySample = 0;

  while (true) {
    const batch = await querySanity(
      `*[_type == "article" && _id > $lastId] | order(_id asc)[0...100]{ _id, body }`,
      { lastId }
    );
    if (!batch || batch.length === 0) break;
    lastId = batch[batch.length - 1]._id;
    scanned += batch.length;

    const pendingMutations = [];
    for (const doc of batch) {
      if (!needsCleanup(doc.body)) continue;
      dirty++;
      const md = blocksToMarkdown(doc.body);
      const cleanedBody = markdownToBlocks(md);
      if (needsCleanup(cleanedBody)) {
        stillDirtySample++;
        if (!APPLY && stillDirtySample <= 10) {
          const badBlocks = cleanedBody
            .filter((b) => needsCleanup([b]))
            .map((b) => (b.children || []).map((c) => c.text || '').join('').slice(0, 160));
          console.log('STILL_DIRTY:', doc._id, badBlocks);
        }
      }
      if (APPLY) {
        pendingMutations.push({
          patch: {
            id: doc._id,
            set: { body: cleanedBody },
          },
        });
      }
    }

    if (APPLY && pendingMutations.length > 0) {
      for (let idx = 0; idx < pendingMutations.length; idx += 25) {
        await mutateSanity(pendingMutations.slice(idx, idx + 25));
        patched += Math.min(25, pendingMutations.length - idx);
      }
    }
    console.log(`Progress: scanned=${scanned}, dirty=${dirty}, patched=${patched}`);
  }

  console.log(JSON.stringify({ mode: APPLY ? 'APPLY' : 'DRY_RUN', scanned, dirty, patched, stillDirtyAfterTransform: stillDirtySample }, null, 2));
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
