# AI 网页阅读助手（Edge 扩展）

在网页上选中一段文字，一键让 AI 解释、翻译或总结，并可以继续追问。适合阅读论文、技术文档、源码和技术博客。

## 功能

- **划词解释 / 翻译 / 总结**：选中文字后出现浮动工具栏；也可以用右键菜单「AI 网页阅读助手」或快捷键 `Alt+Shift+E`。
- **连续对话**：在浮窗中继续追问，回答以流式输出，支持 Markdown、代码块和表格；支持停止、复制、重新生成。
- **总结对话**：对话结束后，让 AI 把整段对话浓缩成对所选内容的「精简解释」，可一键复制。
- **网页标记**：把精简解释作为标记保存在网页上，再次打开同一页面时高亮会自动恢复，点击高亮即可查看解释或继续对话；右下角可查看本页所有标记。
- **总结为笔记**：把选中内容整理成「一句话概括 + 要点 + 术语」的 Markdown，便于粘贴到笔记软件。
- **结合上下文**：可选地把所在段落、页面标题一并发送给 AI，解释更贴合原文。
- 浅色 / 深色模式自动适配。

## 支持的 AI 接口

| 服务商 | 协议 |
| --- | --- |
| OpenCode Go（订阅） | OpenAI 兼容 |
| OpenAI | OpenAI Chat Completions |
| Anthropic Claude | Anthropic Messages |
| Google Gemini | Gemini API |
| DeepSeek、通义千问（阿里云百炼）、智谱 GLM、Moonshot Kimi、硅基流动、OpenRouter | OpenAI 兼容 |
| Ollama（本地） | OpenAI 兼容，无需 Key |
| 自定义（中转站、LiteLLM 等） | 以上三种协议任选 |

每个服务商的接口地址、API Key 和模型单独保存，可在设置页「获取模型列表」并「测试连接」。

### OpenCode Go

填入 [OpenCode](https://opencode.ai/) 控制台中的个人 API Key（所在工作区需开通 Go 订阅）即可，接口地址已预置为 `https://opencode.ai/inference/go/openai/v1`。扩展会按官方要求为每段对话发送 `x-opencode-session` 会话头。注意 OpenCode Go 主要面向编程类工具，请遵守其使用条款。

### Ollama

本地 Ollama 需要允许扩展来源访问：设置环境变量 `OLLAMA_ORIGINS=*` 后重启 Ollama。

## 安装

1. 下载或克隆本仓库。
2. 打开 `edge://extensions`，开启左下角的「开发人员模式」。
3. 点击「加载解压缩的扩展」，选择本仓库根目录（包含 `manifest.json` 的文件夹）。
4. 首次安装会自动打开设置页：选择服务商、填写 API Key、选择模型，点击「测试连接」后「保存设置」。

安装前已打开的网页需要刷新一次才会出现浮动按钮。本扩展基于 Manifest V3，理论上也可在 Chrome 等 Chromium 浏览器中使用。

## 隐私

- API Key、设置和网页标记只保存在本机浏览器的扩展存储（`chrome.storage.local`）中，不会上传到任何第三方服务器。
- 只有在你主动触发解释 / 翻译 / 总结时，选中的文字（以及开启「附带上下文」时的所在段落、页面标题和网址）才会被发送到**你自己配置的 AI 服务商**。
- 扩展需要访问所有网站的权限，用于在任意页面显示划词按钮，以及向你配置的任意 AI 接口地址发送请求。

## 已知限制

- 输入框 / 文本框中选中的文字可以解释，但无法作为标记高亮在页面上。
- 网页内容改动后，标记可能找不到原文位置；此时仍可在「本页标记」列表中查看解释和对话。
- 网页标记按网址区分（忽略 `#` 之后的部分）。
- 不支持在 iframe 内划词时显示浮动按钮，可改用右键菜单。

## 项目结构

```
manifest.json          扩展清单（Manifest V3）
rules.json             为 OpenCode Go 请求设置 User-Agent 的规则
src/background.js      后台：右键菜单、快捷键、提示词构建、流式请求转发
src/api.js             各家 AI 接口的流式调用与模型列表获取
src/providers.js       服务商预设与默认设置
src/content.js         页面内：浮动工具栏、对话浮窗、网页标记
src/markdown.js        轻量且防 XSS 的 Markdown 渲染
options/               设置页
icons/                 图标
```

无需构建步骤，修改代码后在 `edge://extensions` 中点击「重新加载」即可。

## 许可证

[MIT](LICENSE)
