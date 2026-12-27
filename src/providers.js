export const PROVIDERS = {
  'opencode-go': {
    name: 'OpenCode Go（订阅）',
    api: 'openai',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1',
    modelsUrl: 'https://opencode.ai/inference/go/v1/models',
    defaultModel: 'deepseek-v4.1-flash',
    keyUrl: 'https://opencode.ai/',
    hint: '使用 OpenCode Console 中的个人 API Key（工作区需开通 Go / Go Plus / Go Teams 订阅）。',
  },
  openai: {
    name: 'OpenAI',
    api: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  anthropic: {
    name: 'Anthropic Claude',
    api: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    keyUrl: 'https://console.anthropic.com/settings/keys',
  },
  gemini: {
    name: 'Google Gemini',
    api: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  deepseek: {
    name: 'DeepSeek',
    api: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  qwen: {
    name: '通义千问（阿里云百炼）',
    api: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyUrl: 'https://bailian.console.aliyun.com/',
  },
  zhipu: {
    name: '智谱 GLM',
    api: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
  },
  moonshot: {
    name: 'Moonshot Kimi',
    api: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
  },
  siliconflow: {
    name: '硅基流动 SiliconFlow',
    api: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
  },
  openrouter: {
    name: 'OpenRouter',
    api: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
  },
  ollama: {
    name: 'Ollama（本地）',
    api: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    noKey: true,
    hint: '本地 Ollama 需要允许扩展来源访问：设置环境变量 OLLAMA_ORIGINS=* 后重启 Ollama。',
  },
  custom: {
    name: '自定义（兼容接口 / 中转站）',
    api: 'openai',
    baseUrl: '',
    customApi: true,
    hint: '填写任意兼容 OpenAI / Anthropic / Gemini 协议的服务地址，例如自建中转、LiteLLM、Azure OpenAI v1 接口等。',
  },
};

export const API_TYPES = {
  openai: 'OpenAI Chat Completions',
  anthropic: 'Anthropic Messages',
  gemini: 'Google Gemini',
};

export const DEFAULT_SYSTEM_PROMPT = `你是一位耐心、严谨的技术导师，帮助用户阅读技术性内容（论文、文档、源码、技术博客等）。
回答要求：
- 使用{language}回答；专业术语首次出现时在括号中保留英文原文。
- 先用一两句话直接说明这段内容的核心意思，再按需展开：关键概念、背后的原理、它在上下文中的作用。
- 选中的是代码时，说明它做了什么、关键语句的作用以及需要注意的地方。
- 选中的是公式时，解释每个符号的含义和整体直觉。
- 必要时给出简短的类比或例子；不确定的地方要明确说明，不要编造。
- 使用 Markdown，保持简洁，避免空泛的套话。`;

export const DEFAULT_PAGE_SECTIONS = [
  { id: 'one-line', title: '一句话总结', desc: '用一句话概括全文的核心观点', enabled: true },
  { id: 'key-points', title: '核心要点', desc: '3–7 条列表，保留关键数据和结论', enabled: true },
  { id: 'details', title: '详细笔记', desc: '按原文的章节或逻辑分成若干 ### 小节，保留关键数据、结论、代码或公式', enabled: true },
  { id: 'terms', title: '关键术语', desc: '每条格式为「**术语**：简短解释」', enabled: true },
  { id: 'questions', title: '值得深入的问题', desc: '2–4 条', enabled: true },
];

export const DEFAULT_SETTINGS = {
  activeProvider: 'opencode-go',
  providers: {},
  language: '简体中文',
  temperature: '',
  maxTokens: '',
  showFloatingButton: true,
  includeContext: true,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  pageSections: DEFAULT_PAGE_SECTIONS,
  pageNoteExtra: '',
  pageNoteHeader: true,
};

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return {
    ...DEFAULT_SETTINGS,
    ...(settings || {}),
    providers: { ...(settings?.providers || {}) },
    pageSections: structuredClone(settings?.pageSections || DEFAULT_PAGE_SECTIONS),
  };
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ settings });
}
