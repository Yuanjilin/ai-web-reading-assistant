import {
  PROVIDERS,
  API_TYPES,
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_PAGE_SECTIONS,
  getSettings,
  saveSettings,
} from '../src/providers.js';
import { resolveConfig, listModels, streamChat } from '../src/api.js';

const $ = (id) => document.getElementById(id);
const el = {
  provider: $('provider'),
  providerHint: $('provider-hint'),
  apiTypeRow: $('api-type-row'),
  apiType: $('apiType'),
  baseUrl: $('baseUrl'),
  keyRow: $('key-row'),
  keyLink: $('key-link'),
  apiKey: $('apiKey'),
  model: $('model'),
  modelList: $('model-list'),
  modelsStatus: $('models-status'),
  testResult: $('test-result'),
  language: $('language'),
  temperature: $('temperature'),
  maxTokens: $('maxTokens'),
  showFloatingButton: $('showFloatingButton'),
  includeContext: $('includeContext'),
  systemPrompt: $('systemPrompt'),
  sections: $('sections'),
  pageNoteExtra: $('pageNoteExtra'),
  pageNoteHeader: $('pageNoteHeader'),
  saveStatus: $('save-status'),
};

let settings;
let currentProvider;

for (const [id, p] of Object.entries(PROVIDERS)) el.provider.add(new Option(p.name, id));
for (const [id, name] of Object.entries(API_TYPES)) el.apiType.add(new Option(name, id));

function loadProviderFields(id) {
  currentProvider = id;
  const preset = PROVIDERS[id];
  const saved = settings.providers[id] || {};
  el.provider.value = id;
  el.providerHint.textContent = preset.hint || '';
  el.providerHint.hidden = !preset.hint;
  el.apiTypeRow.hidden = !preset.customApi;
  el.apiType.value = saved.apiType || 'openai';
  el.baseUrl.value = saved.baseUrl || preset.baseUrl || '';
  el.baseUrl.placeholder = preset.baseUrl || 'https://example.com/v1';
  el.keyRow.hidden = !!preset.noKey;
  el.keyLink.hidden = !preset.keyUrl;
  if (preset.keyUrl) el.keyLink.href = preset.keyUrl;
  el.apiKey.value = saved.apiKey || '';
  el.model.value = saved.model || preset.defaultModel || '';
  el.modelList.textContent = '';
  el.modelsStatus.textContent = '';
  el.testResult.textContent = '';
  el.testResult.className = 'status';
}

function storeProviderFields() {
  const preset = PROVIDERS[currentProvider];
  const entry = {
    baseUrl: el.baseUrl.value.trim(),
    apiKey: el.apiKey.value.trim(),
    model: el.model.value.trim(),
  };
  if (entry.baseUrl === preset.baseUrl) entry.baseUrl = '';
  if (preset.customApi) entry.apiType = el.apiType.value;
  settings.providers[currentProvider] = entry;
}

function collect() {
  storeProviderFields();
  settings.activeProvider = currentProvider;
  settings.language = el.language.value.trim() || '简体中文';
  settings.temperature = el.temperature.value.trim();
  settings.maxTokens = el.maxTokens.value.trim();
  settings.showFloatingButton = el.showFloatingButton.checked;
  settings.includeContext = el.includeContext.checked;
  settings.systemPrompt = el.systemPrompt.value.trim() || DEFAULT_SYSTEM_PROMPT;
  for (const s of settings.pageSections) {
    s.title = (s.title || '').trim();
    s.desc = (s.desc || '').trim();
  }
  settings.pageNoteExtra = el.pageNoteExtra.value.trim();
  settings.pageNoteHeader = el.pageNoteHeader.checked;
  return settings;
}

function renderSections() {
  const list = settings.pageSections;
  el.sections.textContent = '';
  list.forEach((section, i) => {
    const row = document.createElement('div');
    row.className = `section-row${section.enabled ? '' : ' off'}`;
    row.innerHTML = `
      <input type="checkbox" title="是否包含此小节" />
      <input class="title-input" placeholder="小节名称" />
      <input class="desc-input" placeholder="对这一节的要求（可选）" />
      <div class="row-tools">
        <button type="button" data-act="up" title="上移">↑</button>
        <button type="button" data-act="down" title="下移">↓</button>
        <button type="button" data-act="del" title="删除">删除</button>
      </div>`;
    const [check, title, desc] = row.querySelectorAll('input');
    check.checked = section.enabled;
    title.value = section.title;
    desc.value = section.desc || '';
    check.addEventListener('change', () => {
      section.enabled = check.checked;
      row.classList.toggle('off', !check.checked);
    });
    title.addEventListener('input', () => (section.title = title.value));
    desc.addEventListener('input', () => (section.desc = desc.value));
    row.querySelector('[data-act="up"]').disabled = i === 0;
    row.querySelector('[data-act="down"]').disabled = i === list.length - 1;
    row.querySelector('.row-tools').addEventListener('click', (e) => {
      const act = e.target.closest('button')?.dataset.act;
      if (act === 'up' || act === 'down') {
        const j = act === 'up' ? i - 1 : i + 1;
        [list[i], list[j]] = [list[j], list[i]];
      } else if (act === 'del') {
        list.splice(i, 1);
      } else {
        return;
      }
      renderSections();
    });
    el.sections.appendChild(row);
  });
}

$('add-section').addEventListener('click', () => {
  settings.pageSections.push({ id: `custom-${Date.now()}`, title: '', desc: '', enabled: true });
  renderSections();
  el.sections.lastElementChild.querySelector('.title-input').focus();
});

$('reset-sections').addEventListener('click', () => {
  settings.pageSections = structuredClone(DEFAULT_PAGE_SECTIONS);
  el.pageNoteExtra.value = '';
  el.pageNoteHeader.checked = true;
  renderSections();
});

async function init() {
  settings = await getSettings();
  loadProviderFields(PROVIDERS[settings.activeProvider] ? settings.activeProvider : 'opencode-go');
  el.language.value = settings.language;
  el.temperature.value = settings.temperature;
  el.maxTokens.value = settings.maxTokens;
  el.showFloatingButton.checked = settings.showFloatingButton;
  el.includeContext.checked = settings.includeContext;
  el.systemPrompt.value = settings.systemPrompt;
  el.pageNoteExtra.value = settings.pageNoteExtra;
  el.pageNoteHeader.checked = settings.pageNoteHeader !== false;
  renderSections();
}

el.provider.addEventListener('change', () => {
  storeProviderFields();
  loadProviderFields(el.provider.value);
});

$('toggle-key').addEventListener('click', (e) => {
  const show = el.apiKey.type === 'password';
  el.apiKey.type = show ? 'text' : 'password';
  e.target.textContent = show ? '隐藏' : '显示';
});

$('reset-prompt').addEventListener('click', () => {
  el.systemPrompt.value = DEFAULT_SYSTEM_PROMPT;
});

$('fetch-models').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  el.modelsStatus.textContent = '正在获取模型列表…';
  try {
    const models = await listModels(resolveConfig(collect(), currentProvider));
    el.modelList.textContent = '';
    for (const m of models) el.modelList.append(new Option(m.name !== m.id ? m.name : '', m.id));
    el.modelsStatus.textContent = models.length
      ? `获取到 ${models.length} 个模型，点击模型输入框即可从列表中选择。`
      : '接口没有返回可用模型，请手动输入模型 ID。';
    if (models.length) {
      el.model.focus();
      el.model.showPicker?.();
    }
  } catch (err) {
    el.modelsStatus.textContent = `获取失败：${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

$('test').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  el.testResult.className = 'status';
  el.testResult.textContent = '正在测试…';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  let reply = '';
  try {
    const s = collect();
    await streamChat(
      s,
      {
        system: 'You are a connectivity test. Reply with a single short sentence.',
        messages: [{ role: 'user', content: '请用一句话回复：连接成功。' }],
        sessionId: crypto.randomUUID(),
      },
      { onDelta: (t) => (reply += t), signal: controller.signal },
      resolveConfig(s, currentProvider),
    );
    el.testResult.className = 'status ok';
    el.testResult.textContent = `✓ 连接成功：${reply.trim().slice(0, 80) || '（返回为空）'}`;
  } catch (err) {
    el.testResult.className = 'status err';
    el.testResult.textContent = controller.signal.aborted ? '✗ 请求超时' : `✗ ${err.message}`;
  } finally {
    clearTimeout(timer);
    btn.disabled = false;
  }
});

$('save').addEventListener('click', async () => {
  collect();
  settings.pageSections = settings.pageSections.filter((s) => s.title);
  renderSections();
  await saveSettings(settings);
  el.saveStatus.className = 'status ok';
  el.saveStatus.textContent = `✓ 已保存，当前使用：${PROVIDERS[currentProvider].name}`;
  setTimeout(() => (el.saveStatus.textContent = ''), 3000);
});

async function getAllNotes() {
  const all = await chrome.storage.local.get(null);
  return Object.entries(all).filter(([key]) => key.startsWith('notes:'));
}

async function refreshNotesSummary() {
  const pages = await getAllNotes();
  const count = pages.reduce((sum, [, list]) => sum + list.length, 0);
  $('notes-summary').textContent = count
    ? `已在 ${pages.length} 个网页上保存了 ${count} 条标记。标记保存在本机浏览器中。`
    : '还没有任何标记。在解释浮窗中点击「标记到网页」即可保存。';
}

$('export-notes').addEventListener('click', async () => {
  const pages = await getAllNotes();
  const data = pages.map(([key, list]) => ({ url: key.slice('notes:'.length), notes: list }));
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ai-explain-notes-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('clear-notes').addEventListener('click', async () => {
  const pages = await getAllNotes();
  if (!pages.length || !confirm('确定要清除所有网页上的标记吗？此操作无法撤销。')) return;
  await chrome.storage.local.remove(pages.map(([key]) => key));
  refreshNotesSummary();
});

init();
refreshNotesSummary();
