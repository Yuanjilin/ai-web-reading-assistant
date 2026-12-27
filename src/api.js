import { PROVIDERS } from './providers.js';

const CLIENT_NAME = 'ai-web-reading-assistant/1.0';

export function resolveConfig(settings, providerId = settings.activeProvider) {
  const preset = PROVIDERS[providerId] || PROVIDERS.custom;
  const saved = settings.providers?.[providerId] || {};
  return {
    id: providerId,
    preset,
    api: preset.customApi ? saved.apiType || 'openai' : preset.api,
    baseUrl: (saved.baseUrl || preset.baseUrl || '').trim().replace(/\/+$/, ''),
    apiKey: (saved.apiKey || '').trim(),
    model: (saved.model || preset.defaultModel || '').trim().replace(/^models\//, ''),
  };
}

export function describeConfig(cfg) {
  return `${cfg.preset.name} · ${cfg.model || '未选择模型'}`;
}

function parseNumber(value) {
  if (value === '' || value === null || value === undefined) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function validate(cfg) {
  if (!cfg.baseUrl) throw new Error('尚未配置接口地址（Base URL），请到设置页填写。');
  if (!cfg.model) throw new Error('尚未选择模型，请到设置页填写。');
  if (!cfg.apiKey && !cfg.preset.noKey) {
    throw new Error(`尚未填写「${cfg.preset.name}」的 API Key，请到设置页配置。`);
  }
}

/**
 * @param {object} settings
 * @param {{system: string, messages: {role: 'user'|'assistant', content: string}[], sessionId?: string}} req
 * @param {{onDelta: (t: string) => void, onReasoning?: (t: string) => void, signal?: AbortSignal}} handlers
 */
export async function streamChat(settings, req, handlers, cfg = resolveConfig(settings)) {
  validate(cfg);
  const opts = {
    temperature: parseNumber(settings.temperature),
    maxTokens: parseNumber(settings.maxTokens),
  };
  const onReasoning = handlers.onReasoning || (() => {});
  const h = { ...handlers, onReasoning };
  switch (cfg.api) {
    case 'anthropic':
      return streamAnthropic(cfg, req, opts, h);
    case 'gemini':
      return streamGemini(cfg, req, opts, h);
    default:
      return streamOpenAI(cfg, req, opts, h);
  }
}

async function streamOpenAI(cfg, req, opts, { onDelta, onReasoning, signal }) {
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  if (cfg.id === 'opencode-go') {
    headers['User-Agent'] = CLIENT_NAME;
    if (req.sessionId) headers['x-opencode-session'] = req.sessionId;
  }
  if (cfg.id === 'openrouter') headers['X-Title'] = 'AI Web Reading Assistant';

  const body = {
    model: cfg.model,
    stream: true,
    messages: [{ role: 'system', content: req.system }, ...req.messages],
  };
  if (opts.temperature !== undefined) body.temperature = opts.temperature;
  if (opts.maxTokens) body[cfg.id === 'openai' ? 'max_completion_tokens' : 'max_tokens'] = opts.maxTokens;

  const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });
  await ensureOk(res, cfg);

  for await (const data of sseEvents(res)) {
    if (data === '[DONE]') break;
    const json = tryParse(data);
    if (!json) continue;
    if (json.error) throw new Error(errorMessage(json.error));
    const delta = json.choices?.[0]?.delta;
    if (!delta) continue;
    const reasoning = delta.reasoning_content ?? delta.reasoning;
    if (typeof reasoning === 'string' && reasoning) onReasoning(reasoning);
    if (delta.content) onDelta(delta.content);
  }
}

async function streamAnthropic(cfg, req, opts, { onDelta, onReasoning, signal }) {
  const body = {
    model: cfg.model,
    system: req.system,
    messages: req.messages,
    max_tokens: opts.maxTokens || 4096,
    stream: true,
  };
  if (opts.temperature !== undefined) body.temperature = opts.temperature;

  const res = await fetch(`${cfg.baseUrl}/messages`, {
    method: 'POST',
    headers: anthropicHeaders(cfg),
    body: JSON.stringify(body),
    signal,
  });
  await ensureOk(res, cfg);

  for await (const data of sseEvents(res)) {
    const json = tryParse(data);
    if (!json) continue;
    if (json.type === 'error') throw new Error(errorMessage(json.error));
    if (json.type === 'message_stop') break;
    if (json.type !== 'content_block_delta') continue;
    if (json.delta?.type === 'text_delta') onDelta(json.delta.text);
    else if (json.delta?.type === 'thinking_delta') onReasoning(json.delta.thinking);
  }
}

async function streamGemini(cfg, req, opts, { onDelta, onReasoning, signal }) {
  const generationConfig = {};
  if (opts.temperature !== undefined) generationConfig.temperature = opts.temperature;
  if (opts.maxTokens) generationConfig.maxOutputTokens = opts.maxTokens;

  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: req.messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
    generationConfig,
  };

  const url = `${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:streamGenerateContent?alt=sse`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
    body: JSON.stringify(body),
    signal,
  });
  await ensureOk(res, cfg);

  for await (const data of sseEvents(res)) {
    const json = tryParse(data);
    if (!json) continue;
    if (json.error) throw new Error(errorMessage(json.error));
    for (const part of json.candidates?.[0]?.content?.parts || []) {
      if (!part.text) continue;
      if (part.thought) onReasoning(part.text);
      else onDelta(part.text);
    }
  }
}

function anthropicHeaders(cfg) {
  return {
    'Content-Type': 'application/json',
    'x-api-key': cfg.apiKey,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
}

/** Returns [{id, name}] of chat models available for the given config. */
export async function listModels(cfg) {
  if (cfg.id === 'opencode-go') {
    const json = await getJson(cfg.preset.modelsUrl, {}, cfg);
    return (json.data || [])
      .filter((m) => m.type === 'chat')
      .map((m) => ({ id: m.id, name: m.name || m.id }));
  }
  if (!cfg.baseUrl) throw new Error('请先填写接口地址。');

  if (cfg.api === 'anthropic') {
    const json = await getJson(`${cfg.baseUrl}/models?limit=1000`, anthropicHeaders(cfg), cfg);
    return (json.data || []).map((m) => ({ id: m.id, name: m.display_name || m.id }));
  }
  if (cfg.api === 'gemini') {
    const json = await getJson(`${cfg.baseUrl}/models?pageSize=1000`, { 'x-goog-api-key': cfg.apiKey }, cfg);
    return (json.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => ({ id: m.name.replace(/^models\//, ''), name: m.displayName || m.name }));
  }
  const headers = cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {};
  const json = await getJson(`${cfg.baseUrl}/models`, headers, cfg);
  return (json.data || json.models || [])
    .map((m) => ({ id: m.id || m.name, name: m.name || m.id }))
    .filter((m) => m.id)
    .sort((a, b) => a.id.localeCompare(b.id));
}

async function getJson(url, headers, cfg) {
  const res = await fetch(url, { headers });
  await ensureOk(res, cfg);
  return res.json();
}

async function ensureOk(res, cfg) {
  if (res.ok) return;
  let detail = '';
  try {
    const text = await res.text();
    const json = tryParse(text);
    detail = json ? errorMessage(json.error || json) : text.slice(0, 300);
  } catch {
    // body unreadable; status code is enough
  }
  let hint = '';
  if (res.status === 401) hint = '（API Key 无效或已过期）';
  else if (res.status === 403 && cfg.id === 'opencode-go') hint = '（该 Key 所在工作区没有有效的 Go 订阅，或模型受隐私设置限制）';
  else if (res.status === 403 && cfg.id === 'ollama') hint = '（请设置 OLLAMA_ORIGINS=* 后重启 Ollama）';
  else if (res.status === 404) hint = '（接口地址或模型名可能不正确）';
  else if (res.status === 429) hint = '（请求过于频繁或额度已用完）';
  throw new Error(`HTTP ${res.status}${hint}${detail ? `：${detail}` : ''}`);
}

function errorMessage(err) {
  if (!err) return '未知错误';
  if (typeof err === 'string') return err;
  if (Array.isArray(err)) return errorMessage(err[0]);
  return err.message || err.error?.message || err.msg || JSON.stringify(err).slice(0, 300);
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function* sseEvents(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let dataLines = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      let line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line === '') {
        if (dataLines.length) yield dataLines.join('\n');
        dataLines = [];
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
    }
  }
  if (buffer.startsWith('data:')) dataLines.push(buffer.slice(5).trim());
  if (dataLines.length) yield dataLines.join('\n');
}
