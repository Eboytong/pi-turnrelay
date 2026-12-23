# pi-turnrelay

[English](README.md)

当任意 Pi 支持的提供商报告模型达到输出长度上限（`stopReason=length`）时，这个扩展会自动提示模型根据现有对话继续。它通过 Pi 统一的提供商接口工作，适用于本地推理引擎、托管 API 和自定义提供商。

**每次续写都会额外发起一次模型请求，可能产生费用。** 默认不限续写次数。按 **Esc** 可中止当前运行。

## 安装

扩展面向 Pi 1.11.0，需要 Node.js 22+。

```sh
pi install git:github.com/Eboytong/pi-turnrelay
```

## 限制自动续写次数

在启动 Pi 前设置环境变量 `PI_TURNRELAY_LIMIT`。

| 取值 | 效果 |
| --- | --- |
| 未设置（默认）或为空 | 自动续写次数不限 |
| `0` | 关闭自动续写 |
| 正整数 | 每次连续截断期间允许的最大自动续写次数 |

例如，要将每次连续截断后的自动续写限制在 3 次以内，可在 POSIX shell 中运行 `PI_TURNRELAY_LIMIT=3 pi`。在 PowerShell 中，先运行 `$env:PI_TURNRELAY_LIMIT = "3"`，再运行 `pi`。

## 工作方式

在 `agent_before_settle` 阶段，pi-turnrelay 使用 Pi 原生对话历史和一条隐藏提示请求续写。Pi 的原生工具恢复和队列中的消息优先。中止当前运行后，自动续写随之停止。

首次检测到重复时，pi-turnrelay 会提示模型换一种方式继续。如果下一轮仍然重复，自动续写会暂停。

### 可选的思考内容恢复

有些提供商会在构建下一次请求时过滤只包含思考内容的回复。作为可选优化，pi-turnrelay 在**同时满足以下条件**时可以尝试恢复这段文本。

- 与上一轮处于同一会话，使用同一模型。
- 提供商为 `inferzero`，HTTP(S) 服务地址使用回环主机（`localhost`、`127.0.0.1` 或 `[::1]`），路径为 `/v1`。
- 模型为 Muse Glimmer（ID 为 `muse-glimmer` 或以 `muse-glimmer-` 开头），API 为 OpenAI Completions（`openai-completions`）。
- 服务端能统计输入令牌数，且补回内容后，上下文窗口仍能容纳预留的输出。

目前，此功能仅支持本地 InferZero OpenAI Completions 端点与 Muse Glimmer 模型。通用续写不依赖此功能。其他提供商继续使用 Pi 原生对话历史和隐藏的续写提示。

## 限制

自动续写依赖提供商返回 `stopReason=length`。即使回复看起来没写完，其他停止原因也不会触发续写。模型仍可能重复或遗漏内容，每次请求也仍受模型的上下文和输出长度限制。

## 开发

使用 Node.js 22 或更高版本运行 `node --test`。测试使用模拟 Pi 事件和本地计数接口。

## 验证范围

- 使用模拟流式接口验证了 Pi 的 OpenAI Chat Completions、Anthropic Messages 和 Google Generative AI 适配器。商业服务尚未实测。其他接入方式依赖 Pi 上报统一的截断状态。
- 可选思考恢复功能在 Windows、Pi 1.11.0、InferZero 与 Muse Glimmer 上实测，包括同时加载 Penro Loop 和 Live Compact。纯思考达到 32 个 token 后，第二次请求成功给出答案。长列表续写时出现过数字重复或间距变化，严格格式的结果需要复核。
- 每次续写都是独立的一轮。仅打印最后一轮的客户端可能省略较早的片段，可从会话记录或 Pi 的 JSON 事件流收集全部内容。

## 许可证

[MIT](LICENSE) © 2026 Eboytong
