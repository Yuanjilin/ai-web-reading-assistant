import { getSettings, DEFAULT_SYSTEM_PROMPT } from './providers.js';
import { streamChat, resolveConfig, describeConfig } from './api.js';

const MENU_PARENT = 'ai-explain-root';
const MENU_MODES = {
  explain: '解释「%s」',
  translate: '翻译「%s」',
  summarize: '总结为笔记',
};

chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_PARENT, title: 'AI 网页阅读助手', contexts: ['selection'] });
    for (const [mode, title] of Object.entries(MENU_MODES)) {
      chrome.contextMenus.create({ id: `ai-${mode}`, parentId: MENU_PARENT, title, contexts: ['selection'] });
    }
  });
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const mode = String(info.menuItemId).replace(/^ai-/, '');
  if (!MENU_MODES[mode] || !tab?.id) return;
  sendToTab(tab.id, { type: 'open-explain', mode, text: info.selectionText || '' });
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'explain-selection' && tab?.id) {
    sendToTab(tab.id, { type: 'open-explain', mode: 'explain', text: '' });
  }
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'open-options') {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
  }
});

async function sendToTab(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
  } catch {
    // Tab was open before the extension was installed/reloaded, so inject on demand.
    try {
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: ['src/markdown.js', 'src/content.js'],
      });
      await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
    } catch (err) {
      console.warn('无法在此页面中使用划词解释：', err);
    }
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'ai-chat') return;
  const controller = new AbortController();
  port.onDisconnect.addListener(() => controller.abort());

  const post = (m) => {
    try {
      port.postMessage(m);
    } catch {
      // port closed by the page
    }
  };

  port.onMessage.addListener(async (msg) => {
    if (msg?.type !== 'chat') return;
    try {
      const settings = await getSettings();
      const cfg = resolveConfig(settings);
      post({ type: 'meta', label: describeConfig(cfg) });
      await streamChat(
        settings,
        { ...buildConversation(settings, msg), sessionId: msg.sessionId },
        {
          onDelta: (text) => post({ type: 'delta', text }),
          onReasoning: (text) => post({ type: 'reasoning', text }),
          signal: controller.signal,
        },
        cfg,
      );
      post({ type: 'done' });
    } catch (err) {
      if (!controller.signal.aborted) post({ type: 'error', message: err?.message || String(err) });
    }
  });
});

function buildConversation(settings, { task, history = [], purpose }) {
  const language = settings.language || '简体中文';
  const system = (settings.systemPrompt || DEFAULT_SYSTEM_PROMPT).replaceAll('{language}', language);
  const messages = [{ role: 'user', content: buildFirstPrompt(task, settings, language) }, ...history];
  if (purpose === 'digest') {
    if (messages.at(-1).role === 'user') messages.pop();
    messages.push({ role: 'user', content: buildDigestPrompt(language) });
  }
  return { system, messages };
}

function buildFirstPrompt(task, settings, language) {
  const parts = [];
  if (task.mode === 'translate') {
    parts.push(`请把下面选中的内容翻译成${language}。译文要准确自然；如果包含专业术语，请在译文后用列表简要解释这些术语。`);
  } else if (task.mode === 'summarize') {
    parts.push(`请把下面选中的内容整理成便于摘抄到笔记里的总结，使用${language}和 Markdown：
1. 第一行用一句加粗的话概括核心观点；
2. 然后用 3–6 个要点列出关键信息（保留关键数据、结论和前提条件）；
3. 如有重要术语，最后用「术语」小节逐条简要解释。
只依据原文，不要添加原文没有的信息，不要寒暄。`);
  } else {
    parts.push('请解释我在网页中选中的这段内容，帮助我理解它。');
  }
  parts.push(`【选中内容】\n${task.selection}`);

  const context = (task.context || '').trim();
  if (settings.includeContext && context && context !== task.selection.trim()) {
    parts.push(`【所在段落 / 上下文（仅供参考）】\n${context}`);
  }
  if (task.title || task.url) {
    parts.push(`【来源页面】${task.title || ''}${task.url ? `（${task.url}）` : ''}`);
  }
  return parts.join('\n\n');
}

function buildDigestPrompt(language) {
  return `请基于我们上面的全部对话，为我最初选中的那段内容写一段「精简解释」，它会作为批注标记在原文旁边，方便我日后快速回忆：
- 使用${language}，不超过 150 字，或写成 2–4 个简短要点；
- 融合对话中我追问后得到澄清的关键点；
- 直接输出解释本身，不要标题、不要寒暄、不要复述原文。`;
}
