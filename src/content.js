(() => {
  if (window.__aiExplainLoaded) return;
  window.__aiExplainLoaded = true;
  if (window.top !== window) return;

  const md = globalThis.AiExplainMarkdown;
  const MAX_SELECTION = 8000;
  const MAX_PAGE_CHARS = 40000;
  const CONTEXT_CHARS = 2000;
  const ANCHOR_CONTEXT = 48;
  const ANSWER_CONTENT = '.assistant .content, .digest-card .content';
  const HL_NAME = 'ai-explain-note';
  const HL_ACTIVE = 'ai-explain-note-active';

  const MODES = {
    explain: { title: 'AI 解释', label: '解释', icon: 'sparkles' },
    translate: { title: 'AI 翻译', label: '翻译', icon: 'languages' },
    summarize: { title: 'AI 总结', label: '总结', icon: 'list' },
    page: { title: '页面笔记', label: '页面笔记', icon: 'note' },
  };

  const svg = (body) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  const ICONS = {
    sparkles: svg('<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>'),
    languages: svg('<path d="M4 5h9M8.5 3v2M6 5c.6 3 2.6 6 6 8M11 5c-.8 3.5-3 6.5-7 9"/><path d="M13 21l4-9 4 9M14.5 18h5"/>'),
    list: svg('<path d="M9 6h11M9 12h11M9 18h7"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>'),
    copy: svg('<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>'),
    check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    pin: svg('<path d="M7 3.5h10a1 1 0 0 1 1 1V21l-6-4-6 4V4.5a1 1 0 0 1 1-1z"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    settings: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
    send: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
    stop: svg('<rect x="7" y="7" width="10" height="10" rx="2"/>'),
    refresh: svg('<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v5h-5"/>'),
    trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
    chat: svg('<path d="M21 12a8 8 0 0 1-11.7 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>'),
    note: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>'),
  };

  const prefs = { showFloatingButton: true };
  chrome.storage.local.get('settings').then(({ settings }) => Object.assign(prefs, settings || {}));
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings) Object.assign(prefs, changes.settings.newValue || {});
  });

  // ---------- shadow root host ----------
  let host, root, toolbar, card, fab, drawer;
  const conversations = [];

  function ensureHost() {
    if (host?.isConnected) return;
    closeAllConversations();
    host = document.createElement('ai-explain-host');
    host.style.cssText =
      'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;';
    root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    root.adoptedStyleSheets = [sheet];
    for (const type of ['keydown', 'keyup', 'keypress', 'copy', 'cut', 'paste']) {
      host.addEventListener(type, (e) => e.stopPropagation());
    }
    root.addEventListener('mousedown', onHostMouseDown);
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.repeat && (conversations.length > 1 || e.target.closest('.panel'))) {
        e.preventDefault();
        closeConversation();
      }
    });
    document.documentElement.appendChild(host);
    toolbar = card = fab = drawer = null;
  }

  const isFromUs = (e) => !!host && e.composedPath().includes(host);
  const h = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  const clamp = (v, min, max) => Math.max(min, Math.min(v, max));

  function toast(text) {
    ensureHost();
    const el = h(`<div class="toast"></div>`);
    el.textContent = text;
    root.appendChild(el);
    setTimeout(() => el.classList.add('out'), 1800);
    setTimeout(() => el.remove(), 2200);
  }

  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0;';
      root.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    if (btn) {
      const label = btn.querySelector('span');
      const old = label?.textContent;
      btn.classList.add('done');
      if (label) label.textContent = '已复制';
      setTimeout(() => {
        btn.classList.remove('done');
        if (label) label.textContent = old;
      }, 1400);
    }
  }

  // ---------- page text index & anchoring ----------
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TEMPLATE', 'svg']);

  function buildTextIndex() {
    const nodes = [];
    let text = '';
    if (!document.body) return { text, nodes };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        !n.data.length || SKIP_TAGS.has(n.parentNode?.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      nodes.push({ node: n, start: text.length });
      text += n.data;
    }
    return { text, nodes };
  }

  function anchorFromRange(range) {
    const idx = buildTextIndex();
    let start = -1;
    let end = -1;
    for (const { node, start: s } of idx.nodes) {
      if (!range.intersectsNode(node)) continue;
      const ns = node === range.startContainer ? range.startOffset : 0;
      const ne = node === range.endContainer ? range.endOffset : node.data.length;
      if (start < 0) start = s + ns;
      end = s + ne;
    }
    if (start < 0 || end <= start) return null;
    return {
      exact: idx.text.slice(start, end),
      prefix: idx.text.slice(Math.max(0, start - ANCHOR_CONTEXT), start),
      suffix: idx.text.slice(end, end + ANCHOR_CONTEXT),
      start,
    };
  }

  function findNode(nodes, pos, strict) {
    let lo = 0;
    let hi = nodes.length - 1;
    let ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (strict ? nodes[mid].start < pos : nodes[mid].start <= pos) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return nodes[ans];
  }

  function commonPrefixLen(a, b) {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return i;
  }

  function commonSuffixLen(a, b) {
    let i = 0;
    while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
    return i;
  }

  function rangeFromAnchor(anchor, idx) {
    if (!anchor?.exact || !idx.nodes.length) return null;
    let best = -1;
    let bestScore = -Infinity;
    let i = idx.text.indexOf(anchor.exact);
    for (let n = 0; i >= 0 && n < 500; n++) {
      const before = idx.text.slice(Math.max(0, i - anchor.prefix.length), i);
      const after = idx.text.slice(i + anchor.exact.length, i + anchor.exact.length + anchor.suffix.length);
      const score =
        commonSuffixLen(before, anchor.prefix) +
        commonPrefixLen(after, anchor.suffix) -
        Math.abs(i - (anchor.start || 0)) / 1e7;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
      i = idx.text.indexOf(anchor.exact, i + 1);
    }
    if (best < 0) return null;
    const end = best + anchor.exact.length;
    const a = findNode(idx.nodes, best, false);
    const b = findNode(idx.nodes, end, true);
    const range = document.createRange();
    range.setStart(a.node, best - a.start);
    range.setEnd(b.node, end - b.start);
    return range;
  }

  // ---------- selection capture ----------
  function captureSelection() {
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && /^(text|search|url|)$/i.test(active.type)))
    ) {
      try {
        const text = active.value.slice(active.selectionStart, active.selectionEnd);
        if (text.trim()) {
          return { text, rect: active.getBoundingClientRect(), context: active.value.slice(0, CONTEXT_CHARS), range: null };
        }
      } catch {
        // input type without selection API
      }
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const text = sel.toString();
    if (!text.trim()) return null;
    const range = sel.getRangeAt(0);
    if (host && host.contains(range.commonAncestorContainer)) return null;
    const rects = range.getClientRects();
    const rect = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
    return { text, rect, context: extractContext(range, text), range: range.cloneRange() };
  }

  function captureAnswerSelection() {
    const panel = conversations.at(-1)?.panel;
    if (!panel) return null;
    const selection = window.getSelection();
    let range;
    if (selection?.getComposedRanges) {
      const [composed] = selection.getComposedRanges({ shadowRoots: [root] });
      if (!composed || !panel.contains(composed.startContainer) || !panel.contains(composed.endContainer)) return null;
      range = document.createRange();
      range.setStart(composed.startContainer, composed.startOffset);
      range.setEnd(composed.endContainer, composed.endOffset);
    } else {
      const local = root.getSelection?.();
      if (!local?.rangeCount) return null;
      range = local.getRangeAt(0);
    }
    if (range.collapsed || !panel.contains(range.startContainer)) return null;
    const start = range.startContainer;
    const content = (start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement)?.closest(ANSWER_CONTENT);
    if (!content?.contains(range.endContainer)) return null;
    const text = (selection?.toString() || range.toString()).trim();
    if (!text) return null;
    const rects = range.getClientRects();
    const rect = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
    return { text, rect, context: extractContext(range, text, content), panel };
  }

  function extractContext(range, selected, limit = document.body) {
    let el = range.commonAncestorContainer;
    if (el.nodeType !== Node.ELEMENT_NODE) el = el.parentElement;
    while (el && el.parentElement && el !== limit && (el.innerText || '').length < 400) {
      el = el.parentElement;
    }
    const full = (el?.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
    if (full.length <= CONTEXT_CHARS) return full;
    const idx = full.indexOf(selected.trim().slice(0, 60));
    if (idx < 0) return full.slice(0, CONTEXT_CHARS);
    const start = Math.max(0, idx - CONTEXT_CHARS / 2);
    return (start > 0 ? '…' : '') + full.slice(start, start + CONTEXT_CHARS) + '…';
  }

  // ---------- floating toolbar ----------
  let pending = null;
  let heldAnswer = null;

  function onHostMouseDown(e) {
    if (e.button !== 0 || e.target.closest('.toolbar')) return;
    hideToolbar();
    const content = e.target.closest(ANSWER_CONTENT);
    if (content) heldAnswer = { content, render: null };
  }

  function showToolbar(x, y, selection) {
    ensureHost();
    pending = selection;
    if (!toolbar) {
      toolbar = h(`
        <div class="toolbar">
          <button data-mode="explain" class="primary" title="用 AI 解释（Alt+Shift+E）">${ICONS.sparkles}<span>解释</span></button>
          <span class="sep"></span>
          <button data-mode="translate" title="翻译并解释术语">${ICONS.languages}<span>翻译</span></button>
          <button data-mode="summarize" title="总结成笔记">${ICONS.list}<span>总结</span></button>
        </div>`);
      toolbar.addEventListener('mousedown', (e) => e.preventDefault());
      toolbar.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        const selection = pending;
        if (!btn || !selection) return;
        const anchor = toolbar.getBoundingClientRect();
        hideToolbar();
        startConversation(selection, btn.dataset.mode, { x: anchor.left, y: anchor.bottom, top: selection.rect?.top });
      });
      root.appendChild(toolbar);
    }
    const explain = toolbar.querySelector('.primary');
    explain.querySelector('span').textContent = selection.panel ? '在新窗口解释' : '解释';
    explain.title = selection.panel ? '在新窗口解释选中文字' : '用 AI 解释（Alt+Shift+E）';
    toolbar.toggleAttribute('data-answer', !!selection.panel);
    toolbar.classList.remove('show');
    toolbar.style.display = 'flex';
    const w = toolbar.offsetWidth || 200;
    const th = toolbar.offsetHeight || 36;
    let top = y + 10;
    if (top + th > innerHeight - 8) top = Math.max(8, selection.rect.top - th - 10);
    toolbar.style.left = `${clamp(x - w / 2, 8, innerWidth - w - 8)}px`;
    toolbar.style.top = `${top}px`;
    requestAnimationFrame(() => toolbar.classList.add('show'));
  }

  function hideToolbar() {
    pending = null;
    const render = heldAnswer?.render;
    heldAnswer = null;
    if (render) requestAnimationFrame(render);
    if (toolbar) {
      toolbar.style.display = 'none';
      toolbar.classList.remove('show');
    }
  }

  document.addEventListener(
    'mouseup',
    (e) => {
      if (e.button !== 0) return;
      const answer = heldAnswer;
      if (!answer && (isFromUs(e) || !prefs.showFloatingButton)) return;
      setTimeout(() => {
        if (answer !== heldAnswer) return;
        const selection = answer ? captureAnswerSelection() : captureSelection();
        if (selection) showToolbar(e.clientX, Math.max(e.clientY, selection.rect.bottom), selection);
        else hideToolbar();
      }, 10);
    },
    true,
  );
  document.addEventListener(
    'mousedown',
    (e) => {
      if (isFromUs(e)) return;
      hideToolbar();
      if (card && !e.composedPath().includes(card)) closeCard();
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (isFromUs(e)) return;
      hideToolbar();
      if (e.key === 'Escape' && !e.repeat) {
        if (conversations.length > 1) closeConversation();
        else closeCard();
      }
    },
    true,
  );
  window.addEventListener('scroll', () => {
    hideToolbar();
    if (card) positionCard();
  }, true);
  window.addEventListener('resize', hideToolbar);

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'summarize-page') {
      hideToolbar();
      startPageSummary();
      return;
    }
    if (msg?.type !== 'open-explain') return;
    let selection = captureAnswerSelection() || captureSelection();
    if (!selection && msg.text?.trim()) selection = { text: msg.text, rect: null, context: '', range: null };
    if (!selection) {
      toast('请先选中一段文本');
      return;
    }
    hideToolbar();
    const r = selection.rect;
    startConversation(selection, MODES[msg.mode] ? msg.mode : 'explain', r ? { x: r.left, y: r.bottom, top: r.top } : null);
  });

  // ---------- conversation panel ----------
  function startConversation(selection, mode, anchor) {
    ensureHost();
    if (selection.panel && selection.panel !== conversations.at(-1)?.panel) return;
    const task = {
      mode,
      selection: selection.text.trim().slice(0, MAX_SELECTION),
      context: selection.context || '',
      title: document.title,
      url: location.href,
    };
    if (selection.panel) task.fromAnswer = true;
    openConversation(task, anchor, {
      nested: !!selection.panel,
      pageAnchor: selection.range ? anchorFromRange(selection.range) : null,
    });
  }

  function extractPageText() {
    const candidates = [...document.querySelectorAll('article, main, [role="main"]')]
      .map((el) => ({ el, len: (el.innerText || '').trim().length }))
      .filter((c) => c.len > 300)
      .sort((a, b) => b.len - a.len);
    const source = candidates[0]?.el || document.body;
    const text = (source?.innerText || '')
      .replace(/[ \t\u00a0]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return { text: text.slice(0, MAX_PAGE_CHARS), truncated: text.length > MAX_PAGE_CHARS, total: text.length };
  }

  function startPageSummary() {
    ensureHost();
    const page = extractPageText();
    if (page.text.length < 50) {
      toast('这个页面没有足够的正文可以总结');
      return;
    }
    const title = document.title.trim() || location.hostname;
    openConversation(
      { mode: 'page', selection: page.text, truncated: page.truncated, title, url: location.href },
      null,
      { quote: `${title} · 约 ${page.total.toLocaleString()} 字${page.truncated ? `（过长，取前 ${MAX_PAGE_CHARS.toLocaleString()} 字）` : ''}` },
    );
  }

  function openConversationFromNote(note) {
    ensureHost();
    const rect = notes.ranges.get(note.id)?.getBoundingClientRect();
    openConversation(note.task, rect ? { x: rect.left, y: rect.bottom, top: rect.top } : null, {
      note,
      pageAnchor: pickAnchor(note),
    });
  }

  function openConversation(task, anchor, { nested = false, pageAnchor = null, note = null, quote = task.selection }) {
    if (!nested) closeAllConversations();
    const previous = conversations.at(-1)?.panel;
    const conversation = createConversation(task, pageAnchor, note, quote);
    const { panel } = conversation;
    conversations.push(conversation);
    positionPanel(panel, task.mode, anchor, previous);
    if (previous) {
      previous.inert = true;
      panel.focus({ preventScroll: true });
    }
    if (note) conversation.restoreNote();
    else conversation.askAssistant();
  }

  function closeConversation() {
    hideToolbar();
    conversations.pop()?.dispose();
    const previous = conversations.at(-1)?.panel;
    if (previous) {
      previous.inert = false;
      previous.focus({ preventScroll: true });
    }
  }

  function closeAllConversations() {
    hideToolbar();
    for (const conversation of conversations) conversation.dispose();
    conversations.length = 0;
  }

  function positionPanel(panel, mode, anchor, previous) {
    const w = Math.min(previous ? 400 : mode === 'page' ? 600 : 480, innerWidth - 16);
    const ph = Math.min(600, innerHeight * 0.75);
    const maxTop = Math.max(8, innerHeight - ph - 8);
    panel.style.width = `${w}px`;
    panel.style.maxHeight = `${ph}px`;
    let left = anchor ? anchor.x : (innerWidth - w) / 2;
    let top = anchor ? anchor.y + 8 : innerHeight * 0.12;
    if (previous) {
      const rect = previous.getBoundingClientRect();
      const right = rect.right + 12;
      const leftSide = rect.left - w - 12;
      if (right + w <= innerWidth - 8) left = right;
      else if (leftSide >= 8) left = leftSide;
      else left = rect.left + 24;
      top = rect.top + 24 <= maxTop ? rect.top + 24 : rect.top - 24;
    } else if (anchor && top + ph > innerHeight - 8) {
      const above = (anchor.top ?? anchor.y) - ph - 12;
      top = above >= 8 ? above : maxTop;
    }
    panel.style.left = `${clamp(left, 8, innerWidth - w - 8)}px`;
    panel.style.top = `${clamp(top, 8, maxTop)}px`;
    requestAnimationFrame(() => panel.classList.add('show'));
  }

  function autoGrow(el) {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }

  function makeDraggable(el, handle) {
    let sx, sy, ox, oy;
    const move = (e) => {
      el.style.left = `${clamp(ox + e.clientX - sx, 0, innerWidth - 60)}px`;
      el.style.top = `${clamp(oy + e.clientY - sy, 0, innerHeight - 40)}px`;
    };
    const up = () => {
      el.classList.remove('dragging');
      document.removeEventListener('mousemove', move, true);
      document.removeEventListener('mouseup', up, true);
    };
    handle.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      sx = e.clientX;
      sy = e.clientY;
      ox = el.offsetLeft;
      oy = el.offsetTop;
      el.classList.add('dragging');
      document.addEventListener('mousemove', move, true);
      document.addEventListener('mouseup', up, true);
    });
  }

  function createConversation(task, pageAnchor, note, quote) {
    const state = {
      task,
      turns: [...(note?.turns || [])],
      sessionId: crypto.randomUUID(),
      port: null,
      streaming: false,
      anchor: pageAnchor,
      digest: '',
      digestTurns: -1,
      noteId: note?.id ?? null,
    };
    const hasAnswer = () => state.turns.some((t) => t.role === 'assistant');
    const digestFresh = () => !!state.digest && state.digestTurns === state.turns.length;
    const TYPING = '<span class="typing"><i></i><i></i><i></i></span>';
    const panel = buildPanel();
    const mode = MODES[task.mode] || MODES.explain;
    const title = task.fromAnswer && task.mode === 'explain' ? '选词解释' : mode.title;
    panel.dataset.mode = task.mode;
    panel.setAttribute('aria-label', title);
    panel.querySelector('.badge').innerHTML = ICONS[mode.icon];
    panel.querySelector('.title').textContent = title;
    panel.querySelector('.quote-text').textContent = quote;
    panel.style.display = 'flex';
    updateActionBar();

    return {
      panel,
      askAssistant,
      restoreNote,
      get streaming() { return state.streaming; },
      forgetNote(id) {
        if (state.noteId !== id) return;
        state.noteId = null;
        updateActionBar();
      },
      dispose() {
        panel.remove();
        stopStreaming();
      },
    };

    function restoreNote() {
      panel.querySelector('.model').textContent = `网页标记 · ${formatTime(note.updatedAt || note.createdAt)}`;
      for (const turn of state.turns) {
        if (turn.role === 'user') appendUserMessage(turn.content);
        else finalizeAssistant(createAssistantEl(), { status: 'done', text: turn.content }, false);
      }
      const card = createDigestCard();
      renderInto(card, note.digest, '');
      finalizeDigest(card, { status: 'done', text: note.digest });
      scrollToBottom(true);
    }

    function buildPageNote(body) {
      const { title, url } = state.task;
      if (prefs.pageNoteHeader === false) return `${body.trim()}\n`;
      return `# ${title}\n\n> 来源：[${title}](${url})  \n> 整理时间：${formatTime(Date.now())}\n\n${body.trim()}\n`;
    }

    function downloadMarkdown(content) {
      const name = `${(state.task?.title || '网页笔记').replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 80) || '网页笔记'}.md`;
      const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      root.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function buildPanel() {
      const panel = h(`
        <div class="panel" tabindex="-1" role="group">
          <div class="header">
            <div class="badge"></div>
            <div class="heading">
              <div class="title">AI 解释</div>
              <div class="model">准备中…</div>
            </div>
            <button class="icon settings" title="设置">${ICONS.settings}</button>
            <button class="icon close" title="关闭（Esc）">${ICONS.close}</button>
          </div>
          <div class="quote" title="点击展开 / 收起"><span class="quote-text"></span></div>
          <div class="messages"></div>
          <div class="action-bar">
            <button class="chip digest" title="让 AI 把整段对话浓缩成对选中内容的精简解释">${ICONS.sparkles}<span>总结对话</span></button>
            <button class="chip mark" title="把精简解释作为标记保存在网页上">${ICONS.pin}<span>标记到网页</span></button>
          </div>
          <div class="composer">
            <textarea rows="1" placeholder="继续追问…（Enter 发送，Shift+Enter 换行）"></textarea>
            <button class="send" title="发送">${ICONS.send}</button>
          </div>
        </div>`);
      root.appendChild(panel);

      const input = panel.querySelector('textarea');
      panel.querySelector('.close').addEventListener('click', closeConversation);
      panel.querySelector('.settings').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'open-options' }).catch(() => {});
      });
      panel.querySelector('.quote').addEventListener('click', (e) => e.currentTarget.classList.toggle('expanded'));
      panel.querySelector('.digest').addEventListener('click', () => makeDigest());
      panel.querySelector('.action-bar .mark').addEventListener('click', () => markToPage());

      input.addEventListener('input', () => autoGrow(input));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          sendFollowUp();
        }
      });
      panel.querySelector('.send').addEventListener('click', () => (state.streaming ? stopStreaming() : sendFollowUp()));

      panel.querySelector('.messages').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const holder = btn.closest('[data-raw]');
        if (btn.dataset.action === 'copy') copyText(holder?.dataset.raw || '', btn);
        else if (btn.dataset.action === 'retry') regenerate();
        else if (btn.dataset.action === 'mark') markToPage();
        else if (btn.dataset.action === 'download') downloadMarkdown(holder?.dataset.raw || '');
      });

      makeDraggable(panel, panel.querySelector('.header'));
      return panel;
    }

    function updateActionBar() {
      const bar = panel.querySelector('.action-bar');
      bar.classList.toggle('visible', hasAnswer() && state.task?.mode !== 'page');
      const digestBtn = bar.querySelector('.digest');
      digestBtn.disabled = state.streaming;
      digestBtn.querySelector('span').textContent = digestFresh() ? '重新总结' : '总结对话';
      const markBtn = bar.querySelector('.mark');
      markBtn.hidden = !!state.task.fromAnswer;
      markBtn.disabled = state.streaming || !state.anchor;
      markBtn.title = state.anchor
        ? '把精简解释作为标记保存在网页上，下次打开此页可直接查看'
        : '这段文本来自输入框或无法在页面中定位，暂不支持标记';
      const marked = state.noteId && digestFresh();
      markBtn.classList.toggle('done', !!marked);
      markBtn.querySelector('span').textContent = marked ? '已标记' : state.noteId ? '更新标记' : '标记到网页';
      for (const b of panel.querySelectorAll('.messages button[data-action="mark"]')) {
        b.disabled = markBtn.disabled;
        b.hidden = !!marked || markBtn.hidden;
      }
    }

    function sendFollowUp() {
      const input = panel.querySelector('textarea');
      const text = input.value.trim();
      if (!text || state.streaming || !state.task) return;
      input.value = '';
      autoGrow(input);
      state.turns.push({ role: 'user', content: text });
      appendUserMessage(text);
      askAssistant();
    }

    function regenerate() {
      if (state.streaming) return;
      const last = [...panel.querySelectorAll('.messages .msg')].at(-1);
      if (last?.classList.contains('assistant')) {
        last.remove();
        if (state.turns.at(-1)?.role === 'assistant') state.turns.pop();
      }
      state.digestTurns = -1;
      askAssistant();
    }

    function appendUserMessage(text) {
      const el = h(`<div class="msg user"><div class="bubble"></div></div>`);
      el.firstElementChild.textContent = text;
      panel.querySelector('.messages').appendChild(el);
      scrollToBottom(true);
    }

    function scrollToBottom(force) {
      const box = panel.querySelector('.messages');
      if (force || box.scrollHeight - box.scrollTop - box.clientHeight < 80) box.scrollTop = box.scrollHeight;
    }

    function setStreaming(on) {
      state.streaming = on;
      const btn = panel.querySelector('.send');
      btn.innerHTML = on ? ICONS.stop : ICONS.send;
      btn.title = on ? '停止' : '发送';
      btn.classList.toggle('stop', on);
      panel.classList.toggle('busy', on);
      updateActionBar();
    }

    function stopStreaming() {
      if (!state.port) return;
      const port = state.port;
      state.port = null;
      port.__finish?.('stopped');
      try {
        port.disconnect();
      } catch {
        // already closed
      }
    }

    function createAssistantEl() {
      const el = h(`
        <div class="msg assistant">
          <details class="reasoning" hidden><summary>思考过程</summary><div class="reasoning-body"></div></details>
          <div class="content">${TYPING}</div>
        </div>`);
      panel.querySelector('.messages').appendChild(el);
      return el;
    }

    function createDigestCard() {
      panel.querySelector('.messages .digest-card')?.remove();
      const el = h(`
        <div class="digest-card">
          <div class="digest-head">${ICONS.sparkles}<span>精简解释</span></div>
          <details class="reasoning" hidden><summary>思考过程</summary><div class="reasoning-body"></div></details>
          <div class="content">${TYPING}</div>
        </div>`);
      panel.querySelector('.messages').appendChild(el);
      scrollToBottom(true);
      return el;
    }

    function renderInto(el, text, reasoning) {
      const reasoningEl = el.querySelector('.reasoning');
      if (reasoning && reasoningEl) {
        reasoningEl.hidden = false;
        reasoningEl.querySelector('.reasoning-body').textContent = reasoning;
        if (!text && !reasoningEl.dataset.touched) reasoningEl.open = true;
      }
      if (text) {
        if (reasoningEl?.open && !reasoningEl.dataset.touched) reasoningEl.open = false;
        el.querySelector('.content').innerHTML = md.render(text);
      }
    }

    function streamRequest(purpose, el) {
      return new Promise((resolve) => {
        let text = '';
        let reasoning = '';
        let frame = 0;
        let finished = false;
        let port;

        el.querySelector('.reasoning summary')?.addEventListener('click', (e) => {
          e.currentTarget.parentElement.dataset.touched = '1';
        });
        const content = el.querySelector('.content');
        const render = () => {
          frame = 0;
          if (!panel.isConnected) return;
          // The request keeps receiving chunks while the selected DOM stays in place.
          if (heldAnswer?.content === content) {
            heldAnswer.render = render;
            return;
          }
          renderInto(el, text, reasoning);
          scrollToBottom(false);
        };
        const schedule = () => {
          if (!frame) frame = requestAnimationFrame(render);
        };
        const finish = (status, error) => {
          if (finished) return;
          finished = true;
          if (state.port === port) state.port = null;
          cancelAnimationFrame(frame);
          render();
          setStreaming(false);
          resolve({ status, text, error });
        };

        try {
          port = chrome.runtime.connect({ name: 'ai-chat' });
        } catch {
          finish('error', '扩展已更新或重新加载，请刷新当前页面后再试。');
          return;
        }
        port.__finish = finish;
        state.port = port;
        setStreaming(true);

        port.onMessage.addListener((m) => {
          if (m.type === 'meta') {
            panel.querySelector('.model').textContent = m.label;
          } else if (m.type === 'delta') {
            text += m.text;
            schedule();
          } else if (m.type === 'reasoning') {
            reasoning += m.text;
            schedule();
          } else if (m.type === 'done' || m.type === 'error') {
            finish(m.type, m.message);
            port.disconnect();
          }
        });
        port.onDisconnect.addListener(() => finish('error', '与扩展后台的连接中断，请重试。'));
        try {
          port.postMessage({
            type: 'chat',
            purpose,
            task: state.task,
            history: state.turns,
            sessionId: state.sessionId,
          });
        } catch {
          finish('error', '与扩展后台的连接中断，请重试。');
          port.disconnect();
        }
      });
    }

    function appendError(el, res) {
      if (res.status === 'error') {
        if (!res.text) el.querySelector('.content').textContent = '';
        const err = h(`<div class="error"></div>`);
        err.textContent = res.error;
        el.appendChild(err);
      } else if (!res.text) {
        el.querySelector('.content').innerHTML =
          `<span class="muted">${res.status === 'stopped' ? '已停止' : '（模型没有返回内容）'}</span>`;
      }
    }

    async function askAssistant() {
      for (const b of panel.querySelectorAll('.messages button[data-action="retry"]')) b.remove();
      const el = createAssistantEl();
      scrollToBottom(true);
      const res = await streamRequest('chat', el);
      if (!panel.isConnected) return;
      finalizeAssistant(el, res, true);
      updateActionBar();
    }

    function finalizeAssistant(el, res, record) {
      if (res.status === 'done' && res.text && !record) renderInto(el, res.text, '');
      appendError(el, res);
      const isPageNote = state.task?.mode === 'page' && !state.turns.some((t) => t.role === 'assistant');
      if (res.text) {
        el.dataset.raw = isPageNote ? buildPageNote(res.text) : res.text;
        if (record) state.turns.push({ role: 'assistant', content: res.text });
      }
      const actions = h(`<div class="msg-actions"></div>`);
      if (res.text && isPageNote) {
        actions.append(
          h(`<button data-action="copy" class="solid" title="复制完整的 Markdown 笔记">${ICONS.copy}<span>复制 Markdown</span></button>`),
          h(`<button data-action="download" title="下载为 .md 文件">${ICONS.note}<span>下载 .md</span></button>`),
        );
      } else if (res.text) {
        actions.append(h(`<button data-action="copy" title="复制">${ICONS.copy}<span>复制</span></button>`));
      }
      if (record) actions.append(h(`<button data-action="retry" title="重新生成">${ICONS.refresh}<span>重新生成</span></button>`));
      if (actions.childElementCount) el.appendChild(actions);
    }

    async function makeDigest() {
      if (state.streaming || !hasAnswer()) return '';
      const el = createDigestCard();
      const res = await streamRequest('digest', el);
      return panel.isConnected ? finalizeDigest(el, res) : '';
    }

    function finalizeDigest(el, res) {
      appendError(el, res);
      if (res.status !== 'done' || !res.text) {
        updateActionBar();
        return '';
      }
      state.digest = res.text.trim();
      state.digestTurns = state.turns.length;
      el.dataset.raw = state.digest;
      el.appendChild(
        h(`<div class="digest-actions">
            <button data-action="copy" class="solid">${ICONS.copy}<span>复制精简解释</span></button>
            <button data-action="mark">${ICONS.pin}<span>标记到网页</span></button>
          </div>`),
      );
      updateActionBar();
      return state.digest;
    }

    async function markToPage() {
      if (state.streaming) return;
      if (!state.anchor) {
        toast('这段文本来自输入框或无法在页面中定位，暂不支持标记');
        return;
      }
      let digest = digestFresh() ? state.digest : '';
      if (!digest) digest = await makeDigest();
      if (!digest || !panel.isConnected) return;
      const existing = notes.list.find((n) => n.id === state.noteId);
      const note = {
        id: state.noteId || crypto.randomUUID(),
        anchor: state.anchor,
        task: state.task,
        turns: [...state.turns],
        digest,
        createdAt: existing?.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      await upsertNote(note);
      if (!panel.isConnected) return;
      state.noteId = note.id;
      updateActionBar();
      toast(existing ? '标记已更新' : '已标记到网页，点击高亮文字即可查看');
    }
  }

  // ---------- page notes (highlights) ----------
  const notes = { key: '', list: [], ranges: new Map(), attempts: 0 };
  const pickAnchor = (note) => note.anchor;

  function pageKey() {
    const url = new URL(location.href);
    url.hash = '';
    return `notes:${url.href}`;
  }

  let pageSheetInstalled = false;
  function installPageStyles() {
    if (pageSheetInstalled) return;
    pageSheetInstalled = true;
    const css = `
      ::highlight(${HL_NAME}) { background-color: rgba(250, 204, 21, .2); text-decoration: underline rgba(202, 138, 4, .8); text-decoration-thickness: 1.5px; text-underline-offset: 3px; }
      ::highlight(${HL_ACTIVE}) { background-color: rgba(250, 204, 21, .45); }`;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch {
      const style = document.createElement('style');
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    }
  }

  function paintHighlights(activeId) {
    if (!globalThis.CSS?.highlights || typeof Highlight === 'undefined') return;
    installPageStyles();
    const all = [];
    const active = [];
    for (const [id, range] of notes.ranges) (id === activeId ? active : all).push(range);
    if (all.length) CSS.highlights.set(HL_NAME, new Highlight(...all));
    else CSS.highlights.delete(HL_NAME);
    if (active.length) CSS.highlights.set(HL_ACTIVE, new Highlight(...active));
    else CSS.highlights.delete(HL_ACTIVE);
  }

  function resolveNotes() {
    const missing = notes.list.filter((n) => !notes.ranges.has(n.id));
    if (!missing.length) return;
    const idx = buildTextIndex();
    for (const note of missing) {
      const range = rangeFromAnchor(pickAnchor(note), idx);
      if (range) notes.ranges.set(note.id, range);
    }
    paintHighlights(card?.dataset.id);
    renderFab();
  }

  async function loadNotes() {
    notes.key = pageKey();
    notes.ranges.clear();
    notes.attempts = 0;
    let list = [];
    try {
      list = (await chrome.storage.local.get(notes.key))[notes.key] || [];
    } catch {
      // extension context invalidated
    }
    notes.list = list;
    closeCard();
    paintHighlights();
    resolveNotes();
    renderFab();
  }

  async function persistNotes() {
    if (notes.list.length) await chrome.storage.local.set({ [notes.key]: notes.list });
    else await chrome.storage.local.remove(notes.key);
  }

  async function upsertNote(note) {
    const i = notes.list.findIndex((n) => n.id === note.id);
    if (i >= 0) notes.list[i] = note;
    else notes.list.push(note);
    await persistNotes();
    if (!notes.ranges.has(note.id)) {
      const range = rangeFromAnchor(note.anchor, buildTextIndex());
      if (range) notes.ranges.set(note.id, range);
    }
    paintHighlights();
    renderFab();
    if (drawer?.classList.contains('open')) renderDrawer();
  }

  async function deleteNote(id) {
    notes.list = notes.list.filter((n) => n.id !== id);
    notes.ranges.delete(id);
    conversations[0]?.forgetNote(id);
    await persistNotes();
    if (card?.dataset.id === id) closeCard();
    paintHighlights();
    renderFab();
    if (drawer?.classList.contains('open')) renderDrawer();
    toast('已删除标记');
  }

  function noteAt(x, y) {
    for (const [id, range] of notes.ranges) {
      for (const r of range.getClientRects()) {
        if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1) return id;
      }
    }
    return null;
  }

  document.addEventListener('click', (e) => {
    if (!notes.ranges.size || isFromUs(e) || e.button !== 0) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const id = noteAt(e.clientX, e.clientY);
    if (id) openCard(id);
  });

  let hoverRaf = 0;
  let hoverId = null;
  document.addEventListener(
    'mousemove',
    (e) => {
      if (!notes.ranges.size || hoverRaf) return;
      hoverRaf = requestAnimationFrame(() => {
        hoverRaf = 0;
        const id = isFromUs(e) ? null : noteAt(e.clientX, e.clientY);
        const next = id || card?.dataset.id || null;
        if (next !== hoverId) {
          hoverId = next;
          paintHighlights(next);
        }
      });
    },
    { passive: true },
  );

  function openCard(id) {
    const note = notes.list.find((n) => n.id === id);
    if (!note) return;
    ensureHost();
    closeCard();
    card = h(`
      <div class="note-card" data-id="${id}">
        <div class="note-head">
          <span class="note-icon">${ICONS.pin}</span>
          <span class="note-title">${(MODES[note.task?.mode] || MODES.explain).label}标记</span>
          <span class="note-time"></span>
          <button class="icon close" title="关闭">${ICONS.close}</button>
        </div>
        <div class="note-quote"></div>
        <div class="content note-body"></div>
        <div class="note-actions">
          <button data-act="copy" class="solid">${ICONS.copy}<span>复制</span></button>
          <button data-act="chat">${ICONS.chat}<span>查看对话</span></button>
          <span class="spacer"></span>
          <button data-act="delete" class="danger" title="删除标记">${ICONS.trash}</button>
        </div>
      </div>`);
    card.querySelector('.note-time').textContent = formatTime(note.updatedAt || note.createdAt);
    card.querySelector('.note-quote').textContent = note.anchor.exact;
    card.querySelector('.note-body').innerHTML = md.render(note.digest);
    card.querySelector('.close').addEventListener('click', closeCard);
    card.addEventListener('keydown', (e) => e.key === 'Escape' && closeCard());
    card.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      if (btn.dataset.act === 'copy') copyText(note.digest, btn);
      else if (btn.dataset.act === 'chat') {
        closeCard();
        openConversationFromNote(note);
      } else if (btn.dataset.act === 'delete') deleteNote(id);
    });
    root.appendChild(card);
    positionCard();
    paintHighlights(id);
    requestAnimationFrame(() => card?.classList.add('show'));
  }

  function positionCard() {
    if (!card) return;
    const range = notes.ranges.get(card.dataset.id);
    const rects = range ? [...range.getClientRects()] : [];
    if (!rects.length) return;
    const first = rects[0];
    const last = rects[rects.length - 1];
    const w = Math.min(380, innerWidth - 16);
    card.style.width = `${w}px`;
    const ch = card.offsetHeight || 200;
    let top = last.bottom + 10;
    if (top + ch > innerHeight - 8 && first.top - ch - 10 > 8) top = first.top - ch - 10;
    card.style.left = `${clamp(first.left, 8, innerWidth - w - 8)}px`;
    card.style.top = `${clamp(top, 8, Math.max(8, innerHeight - ch - 8))}px`;
  }

  function closeCard() {
    if (!card) return;
    card.remove();
    card = null;
    paintHighlights();
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function renderFab() {
    if (!notes.list.length) {
      fab?.remove();
      drawer?.remove();
      fab = drawer = null;
      return;
    }
    ensureHost();
    if (!fab) {
      fab = h(`<button class="fab" title="本页的 AI 标记">${ICONS.pin}<span class="count"></span></button>`);
      fab.addEventListener('click', () => {
        if (!drawer) {
          drawer = h(`<div class="drawer"><div class="drawer-head">${ICONS.pin}<span>本页标记</span></div><div class="drawer-list"></div></div>`);
          drawer.addEventListener('click', onDrawerClick);
          root.appendChild(drawer);
        }
        const open = !drawer.classList.contains('open');
        if (open) renderDrawer();
        drawer.classList.toggle('open', open);
      });
      root.appendChild(fab);
    }
    fab.querySelector('.count').textContent = notes.list.length;
  }

  function renderDrawer() {
    const list = drawer.querySelector('.drawer-list');
    list.textContent = '';
    for (const note of [...notes.list].sort((a, b) => (a.anchor.start || 0) - (b.anchor.start || 0))) {
      const found = notes.ranges.has(note.id);
      const item = h(`
        <div class="drawer-item${found ? '' : ' missing'}" data-id="${note.id}">
          <div class="drawer-quote"></div>
          <div class="drawer-digest"></div>
          <button class="icon del" title="删除标记">${ICONS.trash}</button>
        </div>`);
      item.querySelector('.drawer-quote').textContent = note.anchor.exact;
      item.querySelector('.drawer-digest').textContent = found
        ? note.digest.replace(/[#*`>_-]/g, '').trim()
        : '（页面内容已变化，未找到原文位置）' + note.digest.replace(/[#*`>_-]/g, '').trim();
      list.appendChild(item);
    }
  }

  function onDrawerClick(e) {
    const item = e.target.closest('.drawer-item');
    if (!item) return;
    const id = item.dataset.id;
    if (e.target.closest('.del')) {
      deleteNote(id);
      return;
    }
    drawer.classList.remove('open');
    const range = notes.ranges.get(id);
    if (range) {
      const target = range.startContainer.parentElement;
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => openCard(id), 450);
    } else {
      const note = notes.list.find((n) => n.id === id);
      if (note) openConversationFromNote(note);
    }
  }

  // Re-anchor notes when content loads late, and reload them on SPA navigation.
  let mutationTimer = 0;
  const observer = new MutationObserver(() => {
    if (mutationTimer) return;
    mutationTimer = setTimeout(() => {
      mutationTimer = 0;
      if (pageKey() !== notes.key) {
        loadNotes();
      } else if (notes.list.length > notes.ranges.size && notes.attempts < 30) {
        notes.attempts++;
        resolveNotes();
      }
    }, 800);
  });
  if (document.body) observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener('popstate', () => setTimeout(loadNotes, 300));

  chrome.storage.onChanged.addListener((changes) => {
    if (changes[notes.key] && !conversations[0]?.streaming) {
      const next = changes[notes.key].newValue || [];
      if (JSON.stringify(next.map((n) => n.id)) !== JSON.stringify(notes.list.map((n) => n.id))) loadNotes();
    }
  });

  loadNotes();

  // ---------- styles ----------
  const STYLES = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    svg { width: 15px; height: 15px; flex-shrink: 0; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
    button { font: inherit; }

    .toolbar, .panel, .toast, .note-card, .fab, .drawer {
      --bg: #ffffff; --fg: #18181b; --fg2: #52525b; --muted: #a1a1aa;
      --border: #e4e4e7; --subtle: #f4f4f5; --hover: #f4f4f5;
      --primary: #18181b; --primary-fg: #ffffff;
      --mark: #eab308; --ok: #16a34a; --danger: #dc2626;
      --shadow: 0 1px 2px rgba(0, 0, 0, .04), 0 10px 32px -6px rgba(0, 0, 0, .12);
      font: 13.5px/1.65 "Segoe UI Variable Text", "Segoe UI", -apple-system, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;
      color: var(--fg); -webkit-font-smoothing: antialiased;
    }
    @media (prefers-color-scheme: dark) {
      .toolbar, .panel, .toast, .note-card, .fab, .drawer {
        --bg: #18181b; --fg: #fafafa; --fg2: #d4d4d8; --muted: #71717a;
        --border: #2e2e33; --subtle: #222226; --hover: #27272a;
        --primary: #fafafa; --primary-fg: #18181b;
        --mark: #facc15; --ok: #4ade80; --danger: #f87171;
        --shadow: 0 1px 2px rgba(0, 0, 0, .3), 0 12px 32px -6px rgba(0, 0, 0, .5);
      }
    }
    @keyframes enter { from { opacity: 0; transform: translateY(4px); } }

    /* toolbar */
    .toolbar {
      position: fixed; z-index: 1; display: none; align-items: center; gap: 1px; padding: 3px; white-space: nowrap;
      background: var(--bg); border: 1px solid var(--border); border-radius: 10px; box-shadow: var(--shadow);
      opacity: 0; transform: translateY(-3px); transition: opacity .12s ease, transform .12s ease;
    }
    .toolbar.show { opacity: 1; transform: none; }
    .toolbar[data-answer] :is(.sep, button:not(.primary)) { display: none; }
    .toolbar button {
      all: unset; display: inline-flex; align-items: center; gap: 5px; cursor: pointer; padding: 4px 9px;
      border-radius: 7px; font-size: 12.5px; color: var(--fg2); transition: background .12s, color .12s;
    }
    .toolbar button svg { width: 14px; height: 14px; }
    .toolbar button:hover { background: var(--hover); color: var(--fg); }
    .toolbar button.primary { background: var(--primary); color: var(--primary-fg); font-weight: 500; }
    .toolbar button.primary:hover { opacity: .88; }
    .toolbar .sep { width: 1px; height: 14px; background: var(--border); margin: 0 3px; }

    .toast {
      position: fixed; z-index: 2; left: 50%; top: 20px; transform: translateX(-50%); padding: 8px 14px; border-radius: 8px;
      background: var(--primary); color: var(--primary-fg); box-shadow: var(--shadow); font-size: 12.5px;
      animation: toastin .16s ease; transition: opacity .3s;
    }
    .toast.out { opacity: 0; }
    @keyframes toastin { from { opacity: 0; transform: translate(-50%, -4px); } }

    /* panel */
    .panel {
      position: fixed; display: none; flex-direction: column; overflow: hidden; min-height: 200px;
      background: var(--bg); border: 1px solid var(--border); border-radius: 12px; box-shadow: var(--shadow);
      opacity: 0; transform: translateY(4px); transition: opacity .15s ease, transform .15s ease;
    }
    .panel.show { opacity: 1; transform: none; }
    .panel:focus { outline: none; }
    .panel.dragging { transition: none; user-select: none; }
    .header {
      display: flex; align-items: center; gap: 8px; padding: 9px 8px 9px 14px; cursor: move; user-select: none;
      border-bottom: 1px solid var(--border);
    }
    .badge { display: grid; color: var(--fg); }
    .heading { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 8px; }
    .title { font-weight: 600; font-size: 13.5px; white-space: nowrap; }
    .model { color: var(--muted); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    button.icon {
      all: unset; cursor: pointer; width: 26px; height: 26px; border-radius: 6px; display: grid; place-items: center;
      color: var(--muted); transition: background .12s, color .12s; flex-shrink: 0;
    }
    button.icon:hover { background: var(--hover); color: var(--fg); }

    .quote {
      margin: 12px 16px 6px; padding: 0 0 0 10px; border-left: 2px solid var(--border);
      color: var(--muted); font-size: 12.5px; cursor: pointer; flex-shrink: 0;
    }
    .quote:hover { border-left-color: var(--fg2); }
    .quote-text { white-space: pre-wrap; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .quote.expanded .quote-text { display: block; max-height: 160px; overflow: auto; }

    .messages {
      flex: 1; overflow-y: auto; padding: 2px 16px 14px; overscroll-behavior: contain;
      scrollbar-width: thin; scrollbar-color: var(--border) transparent;
    }
    .msg { margin-top: 14px; overflow-wrap: anywhere; animation: enter .18s ease; }
    .msg.user { display: flex; justify-content: flex-end; }
    .msg.user .bubble { max-width: 85%; padding: 6px 11px; background: var(--subtle); border-radius: 10px; white-space: pre-wrap; }

    .content { color: var(--fg); user-select: text; }
    .content > :first-child { margin-top: 0; }
    .content > :last-child { margin-bottom: 0; }
    .content p { margin: 0 0 .7em; }
    .content h3, .content h4, .content h5, .content h6 { margin: 1.1em 0 .4em; line-height: 1.4; font-weight: 600; }
    .content h3 { font-size: 14.5px; } .content h4, .content h5, .content h6 { font-size: 13.5px; }
    .content ul, .content ol { margin: 0 0 .7em; padding-left: 1.3em; }
    .content li { margin: .2em 0; }
    .content li::marker { color: var(--muted); }
    .content strong { font-weight: 600; }
    .content code {
      font-family: "Cascadia Code", Consolas, "JetBrains Mono", Menlo, monospace; font-size: 12px;
      background: var(--subtle); border: 1px solid var(--border); border-radius: 4px; padding: 0 4px;
    }
    .content pre {
      background: var(--subtle); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; overflow-x: auto;
      margin: 0 0 .8em; position: relative; scrollbar-width: thin;
    }
    .content pre[data-lang]::before {
      content: attr(data-lang); position: absolute; top: 3px; right: 9px; font-size: 10.5px; color: var(--muted);
    }
    .content pre code { background: none; border: 0; padding: 0; font-size: 12px; line-height: 1.6; }
    .content blockquote { margin: 0 0 .7em; padding: 0 0 0 10px; border-left: 2px solid var(--border); color: var(--fg2); }
    .content a { color: var(--fg); text-decoration: underline; text-decoration-color: var(--muted); text-underline-offset: 2px; }
    .content hr { border: 0; border-top: 1px solid var(--border); margin: 1em 0; }
    .content .md-table { overflow-x: auto; margin: 0 0 .8em; }
    .content table { border-collapse: collapse; font-size: 12.5px; }
    .content th, .content td { border-bottom: 1px solid var(--border); padding: 5px 10px 5px 0; text-align: left; }
    .content th { font-weight: 600; color: var(--fg2); }
    .muted { color: var(--muted); }

    .reasoning { margin-bottom: 8px; font-size: 12px; color: var(--muted); }
    .reasoning summary { cursor: pointer; user-select: none; width: fit-content; list-style: none; }
    .reasoning summary::before { content: "▸ "; }
    .reasoning[open] summary::before { content: "▾ "; }
    .reasoning summary:hover { color: var(--fg2); }
    .reasoning-body { white-space: pre-wrap; max-height: 150px; overflow-y: auto; padding: 2px 0 2px 10px; margin-top: 4px; border-left: 2px solid var(--border); }
    .error {
      margin-top: 8px; padding: 8px 10px; border-radius: 8px; font-size: 12.5px; white-space: pre-wrap;
      color: var(--danger); border: 1px solid color-mix(in srgb, var(--danger) 30%, transparent);
      background: color-mix(in srgb, var(--danger) 6%, transparent);
    }

    .msg-actions, .digest-actions, .note-actions { display: flex; align-items: center; gap: 2px; margin-top: 6px; }
    .msg-actions { margin-left: -7px; }
    .msg-actions button, .digest-actions button, .note-actions button {
      all: unset; display: inline-flex; align-items: center; gap: 4px; cursor: pointer; font-size: 12px;
      color: var(--muted); padding: 3px 7px; border-radius: 6px; transition: background .12s, color .12s;
    }
    .msg-actions svg, .digest-actions svg, .note-actions svg { width: 13px; height: 13px; }
    .msg-actions button:hover, .digest-actions button:hover, .note-actions button:hover { background: var(--hover); color: var(--fg); }
    .digest-actions button.solid, .note-actions button.solid, .msg-actions button.solid { background: var(--primary); color: var(--primary-fg); padding: 4px 10px; margin-right: 4px; }
    .msg-actions button.solid { margin-left: 7px; }
    .digest-actions button.solid:hover, .note-actions button.solid:hover, .msg-actions button.solid:hover { background: var(--primary); color: var(--primary-fg); opacity: .88; }
    button.done { color: var(--ok) !important; }
    button.solid.done { background: var(--ok) !important; color: #fff !important; }
    .note-actions button.danger:hover { color: var(--danger); }
    button:disabled { opacity: .4; cursor: not-allowed; }
    button[hidden] { display: none !important; }

    .digest-card {
      margin-top: 16px; padding: 11px 13px; border-radius: 10px; border: 1px solid var(--border); background: var(--subtle);
      animation: enter .18s ease;
    }
    .digest-head { display: flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 500; color: var(--muted); margin-bottom: 4px; }
    .digest-head svg { width: 12px; height: 12px; }
    .digest-actions { margin-top: 10px; }

    .typing { display: inline-flex; gap: 4px; padding: 7px 0; }
    .typing i { width: 5px; height: 5px; border-radius: 50%; background: var(--muted); animation: blink 1.2s infinite both; }
    .typing i:nth-child(2) { animation-delay: .2s; } .typing i:nth-child(3) { animation-delay: .4s; }
    @keyframes blink { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }

    .action-bar { display: none; gap: 6px; padding: 10px 12px 0; flex-shrink: 0; border-top: 1px solid var(--border); }
    .action-bar.visible { display: flex; }
    .chip {
      all: unset; display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-size: 12px; color: var(--fg2);
      padding: 4px 10px; border-radius: 7px; border: 1px solid var(--border); background: var(--bg);
      transition: background .12s, color .12s, border-color .12s;
    }
    .chip svg { width: 13px; height: 13px; }
    .chip:hover:not(:disabled) { color: var(--fg); background: var(--hover); }
    .chip.done { color: var(--ok); } .chip.done svg { fill: currentColor; }

    .composer { display: flex; gap: 6px; align-items: flex-end; padding: 10px 12px 12px; flex-shrink: 0; }
    .panel:not(:has(.action-bar.visible)) .composer { border-top: 1px solid var(--border); }
    .composer textarea {
      all: unset; flex: 1; min-height: 20px; max-height: 120px; overflow-y: auto; padding: 6px 10px; font-size: 13px;
      line-height: 1.5; border-radius: 8px; border: 1px solid var(--border); background: var(--bg); color: var(--fg);
      white-space: pre-wrap; word-break: break-word; transition: border-color .12s;
    }
    .composer textarea::placeholder { color: var(--muted); }
    .composer textarea:focus { border-color: var(--fg2); }
    .composer .send {
      all: unset; cursor: pointer; width: 32px; height: 32px; border-radius: 8px; display: grid; place-items: center;
      background: var(--primary); color: var(--primary-fg); transition: opacity .12s;
    }
    .composer .send:hover { opacity: .85; }
    .composer .send.stop svg { fill: currentColor; }

    /* note card */
    .note-card {
      position: fixed; padding: 12px 14px; border-radius: 12px; background: var(--bg); border: 1px solid var(--border);
      box-shadow: var(--shadow); opacity: 0; transform: translateY(4px); transition: opacity .15s, transform .15s;
      max-height: min(420px, 70vh); display: flex; flex-direction: column;
    }
    .note-card.show { opacity: 1; transform: none; }
    .note-head { display: flex; align-items: center; gap: 6px; margin: -2px -6px 8px 0; }
    .note-icon { color: var(--mark); display: grid; } .note-icon svg { fill: currentColor; width: 13px; height: 13px; }
    .note-title { font-weight: 600; font-size: 12.5px; }
    .note-time { flex: 1; color: var(--muted); font-size: 11.5px; }
    .note-quote {
      font-size: 12px; color: var(--muted); border-left: 2px solid var(--mark); padding-left: 9px; margin-bottom: 8px;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
    }
    .note-body { overflow-y: auto; font-size: 13px; scrollbar-width: thin; }
    .note-actions { margin-top: 10px; }
    .note-actions .spacer { flex: 1; }

    /* notes fab & drawer */
    .fab {
      all: unset; position: fixed; right: 20px; bottom: 20px; display: inline-flex; align-items: center; gap: 5px; cursor: pointer;
      padding: 5px 10px; border-radius: 8px; background: var(--bg); border: 1px solid var(--border); box-shadow: var(--shadow);
      color: var(--fg2); font-size: 12px; font-weight: 500; transition: background .12s;
    }
    .fab:hover { background: var(--hover); }
    .fab svg { color: var(--mark); fill: currentColor; width: 13px; height: 13px; }
    .drawer {
      position: fixed; right: 20px; bottom: 58px; width: min(320px, calc(100vw - 40px)); max-height: min(440px, 70vh);
      display: none; flex-direction: column; border-radius: 12px; background: var(--bg); border: 1px solid var(--border);
      box-shadow: var(--shadow); overflow: hidden;
    }
    .drawer.open { display: flex; animation: enter .15s ease; }
    .drawer-head {
      display: flex; align-items: center; gap: 6px; padding: 10px 14px; font-weight: 600; font-size: 12.5px;
      border-bottom: 1px solid var(--border);
    }
    .drawer-head svg { color: var(--mark); fill: currentColor; width: 13px; height: 13px; }
    .drawer-list { overflow-y: auto; padding: 6px; scrollbar-width: thin; }
    .drawer-item { position: relative; padding: 7px 32px 7px 10px; border-radius: 8px; cursor: pointer; transition: background .12s; }
    .drawer-item:hover { background: var(--hover); }
    .drawer-item.missing { opacity: .5; }
    .drawer-quote { font-size: 12.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .drawer-digest { font-size: 12px; color: var(--muted); margin-top: 1px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .drawer-item .del { position: absolute; right: 5px; top: 7px; width: 24px; height: 24px; opacity: 0; }
    .drawer-item:hover .del { opacity: 1; }
    .drawer-item .del:hover { color: var(--danger); }
    .drawer-item .del svg { width: 13px; height: 13px; }
  `;
})();

