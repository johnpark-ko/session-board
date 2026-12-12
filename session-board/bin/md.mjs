// 문서 보기(대표 n0031 ④): .md 를 읽기 좋은 어두운 화면 한 장으로 · .html 문서·시안에는 어두운 바탕을 '기본값'으로만 깖(그 문서가 정한 색이 이김).
// 글은 모두 이스케이프 — 문서 안 HTML·스크립트는 그대로 글자로 보임. 링크는 http(s)·같은 폴더 길만.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const DARK_CSS = ':where(html){color-scheme:dark;background:#14161b;color:#e6e8ee}';
const PAGE_CSS = `${DARK_CSS}body{margin:0;padding:20px 24px 48px;font:15px/1.65 -apple-system,"Segoe UI","Malgun Gothic","Apple SD Gothic Neo",sans-serif;max-width:860px}
h1,h2,h3,h4{line-height:1.3;margin:1.4em 0 .5em;color:#fff}h1{font-size:1.6em}h2{font-size:1.3em;border-bottom:1px solid #2c303a;padding-bottom:.25em}h3{font-size:1.1em}
a{color:#7fb4ff}code{background:#232731;border-radius:4px;padding:.1em .35em;font:.9em ui-monospace,Consolas,monospace}
pre{background:#1d2028;border:1px solid #2c303a;border-radius:8px;padding:12px 14px;overflow:auto}pre code{background:none;padding:0}
blockquote{margin:.8em 0;padding:.2em 1em;border-left:3px solid #4a5263;color:#b9bfcc}table{border-collapse:collapse;margin:.8em 0;display:block;overflow:auto}
th,td{border:1px solid #2c303a;padding:6px 10px;text-align:left;vertical-align:top}th{background:#1d2028}hr{border:0;border-top:1px solid #2c303a;margin:1.6em 0}
li{margin:.2em 0}input[type=checkbox]{margin-right:.4em}`;

function inline(t) {
  const codes = [];
  t = esc(t).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>').replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
      const u = url.replace(/&amp;/g, '&');
      return /^(https?:\/\/|\.{0,2}\/|[\w.-]+(\/|\.md|\.html?)|#)/i.test(u) && !/^[a-z]+:(?!\/\/)/i.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noreferrer">${label}</a>` : m;
    });
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}

/** 마크다운 → 글만 있는 HTML 몸(제목·목록·표·코드·인용·가로줄). */
export function mdBody(src) {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n'); const out = []; let i = 0;
  const isTable = (l) => /^\s*\|.*\|\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*```/.test(l)) { const buf = []; i++; while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]); i++; out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue; }
    if (/^\s*$/.test(l)) { i++; continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(l); if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (isTable(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = cells(l); i += 2; const rows = []; while (i < lines.length && isTable(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`); continue;
    }
    if (/^\s*>/.test(l)) { const buf = []; while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, '')); out.push(`<blockquote>${mdBody(buf.join('\n'))}</blockquote>`); continue; }
    const li = /^\s*([-*+]|\d+[.)])\s+/;
    if (li.test(l)) {
      const ordered = /^\s*\d/.test(l); const items = [];
      while (i < lines.length && (li.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (li.test(lines[i])) items.push(lines[i].replace(li, '')); else items[items.length - 1] += ' ' + lines[i].trim(); i++;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((t) => { const c = /^\[([ xX])\]\s+/.exec(t); return `<li>${c ? `<input type="checkbox" disabled${c[1] !== ' ' ? ' checked' : ''}>` : ''}${inline(c ? t.slice(c[0].length) : t)}</li>`; }).join('')}</${tag}>`); continue;
    }
    const buf = []; while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(#{1,6}\s|\s*```|\s*>|\s*([-*+]|\d+[.)])\s+)/.test(lines[i]) && !isTable(lines[i])) buf.push(lines[i++]);
    out.push(`<p>${buf.map(inline).join('<br>')}</p>`);
  }
  return out.join('\n');
}

/** .md 한 장 → 어두운 HTML 문서. */
export function mdPage(src, title = '') {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body>${mdBody(src)}</body></html>`;
}

/** .html 문서·시안: 어두운 바탕을 기본값으로만(문서가 정한 색이 이김). */
export function darkHtml(src) {
  const tag = `<meta name="color-scheme" content="dark light"><style id="sb-dark">${DARK_CSS}</style>`;
  const s = String(src);
  if (/<head[^>]*>/i.test(s)) return s.replace(/<head[^>]*>/i, (m) => m + tag);
  if (/<html[^>]*>/i.test(s)) return s.replace(/<html[^>]*>/i, (m) => m + '<head>' + tag + '</head>');
  return tag + s;
}
