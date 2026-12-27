// Minimal, XSS-safe Markdown renderer for model output. Exposes globalThis.AiExplainMarkdown.
(() => {
  if (globalThis.AiExplainMarkdown) return;

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

  const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const FENCE_RE = /^\s*(```|~~~)\s*([\w+#.-]*)\s*$/;
  const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
  const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;
  const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

  function inline(text) {
    const codes = [];
    let s = text.replace(/`([^`\n]+)`/g, (_, c) => {
      codes.push(c);
      return `\u0000${codes.length - 1}\u0000`;
    });
    s = esc(s);
    s = s.replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_, t, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`,
    );
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[\s(（])__([^_\n]+)__/g, '$1<strong>$2</strong>');
    s = s.replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`);
    return s;
  }

  function renderList(lines) {
    const items = [];
    for (const line of lines) {
      const m = line.match(LIST_RE);
      if (m) {
        items.push({ indent: m[1].replace(/\t/g, '    ').length, ordered: /\d/.test(m[2]), text: m[3] });
      } else if (items.length) {
        items[items.length - 1].text += ' ' + line.trim();
      }
    }
    let i = 0;
    const level = (base) => {
      const ordered = items[i].ordered;
      const tag = ordered ? 'ol' : 'ul';
      let out = `<${tag}>`;
      while (i < items.length && items[i].indent >= base) {
        if (items[i].indent === base && items[i].ordered !== ordered) break;
        if (items[i].indent > base) {
          out = out.replace(/<\/li>$/, '') + level(items[i].indent) + '</li>';
          continue;
        }
        out += `<li>${inline(items[i].text)}</li>`;
        i++;
      }
      return out + `</${tag}>`;
    };
    let html = '';
    while (i < items.length) html += level(items[i].indent);
    return html;
  }

  function splitRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  }

  function renderTable(lines) {
    const head = splitRow(lines[0]);
    const rows = lines.slice(2).map(splitRow);
    const th = head.map((c) => `<th>${inline(c)}</th>`).join('');
    const tb = rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('');
    return `<div class="md-table"><table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></div>`;
  }

  function render(md) {
    const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      const fence = line.match(FENCE_RE);
      if (fence) {
        const code = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i++]);
        i++;
        const lang = fence[2] ? ` data-lang="${esc(fence[2])}"` : '';
        out.push(`<pre${lang}><code>${esc(code.join('\n'))}</code></pre>`);
        continue;
      }

      if (!line.trim()) {
        i++;
        continue;
      }

      const heading = line.match(HEADING_RE);
      if (heading) {
        const lvl = Math.min(Math.max(heading[1].length + 1, 3), 6);
        out.push(`<h${lvl}>${inline(heading[2])}</h${lvl}>`);
        i++;
        continue;
      }

      if (HR_RE.test(line)) {
        out.push('<hr>');
        i++;
        continue;
      }

      if (/^\s*>/.test(line)) {
        const quote = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
        out.push(`<blockquote>${render(quote.join('\n'))}</blockquote>`);
        continue;
      }

      if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
        const table = [lines[i], lines[i + 1]];
        i += 2;
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) table.push(lines[i++]);
        out.push(renderTable(table));
        continue;
      }

      if (LIST_RE.test(line)) {
        const list = [];
        while (i < lines.length) {
          const l = lines[i];
          if (LIST_RE.test(l) || (/^\s{2,}\S/.test(l) && list.length)) {
            list.push(l);
            i++;
          } else if (!l.trim() && i + 1 < lines.length && LIST_RE.test(lines[i + 1])) {
            i++;
          } else {
            break;
          }
        }
        out.push(renderList(list));
        continue;
      }

      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !FENCE_RE.test(lines[i]) &&
        !HEADING_RE.test(lines[i]) &&
        !/^\s*>/.test(lines[i]) &&
        !LIST_RE.test(lines[i])
      ) {
        para.push(lines[i++]);
      }
      out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    }
    return out.join('');
  }

  globalThis.AiExplainMarkdown = { render, escape: esc };
})();
