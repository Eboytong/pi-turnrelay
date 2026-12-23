# pi-turnrelay

[简体中文](README.zh-CN.md)

When any Pi-supported provider reports that a model hit its output limit (`stopReason=length`), this extension automatically asks it to continue from the existing conversation. It works through Pi's normalized provider interface with local engines, hosted APIs, and custom providers.

**Each continuation makes another model request and may incur charges.** By default, there is no cap on the number of continuations. Press **Esc** to stop the current run.

## Install

This extension targets Pi 1.11.0 and requires Node.js 22+.

```sh
pi install git:github.com/Eboytong/pi-turnrelay
```

## Limit automatic continuations

Set the `PI_TURNRELAY_LIMIT` environment variable before starting Pi.

| Value | Effect |
| --- | --- |
| Unset (default) or empty | Unlimited automatic continuations |
| `0` | Disable automatic continuation |
| Positive integer | Maximum automatic continuations per sequence of consecutive truncations |

For example, to allow up to three continuations per sequence, start Pi with `PI_TURNRELAY_LIMIT=3 pi` in a POSIX shell. In PowerShell, run `$env:PI_TURNRELAY_LIMIT = "3"` and then `pi`.

## How it works

At `agent_before_settle`, pi-turnrelay uses Pi’s native conversation history and a hidden prompt to request another turn. Pi’s built-in tool recovery and queued messages take priority. Aborting the run stops automatic continuation.

When pi-turnrelay detects repetition, it asks the model to change approach once. If the next reply still repeats, automatic continuation pauses.

### Optional thinking recovery

Some providers filter a thinking-only reply from the next request. As an optional optimization, pi-turnrelay can restore that text when all of these conditions hold.

- The session and model are the same as in the previous turn.
- The provider is `inferzero` and the HTTP(S) base URL uses a loopback host (`localhost`, `127.0.0.1`, or `[::1]`) with the path `/v1`.
- The model is Muse Glimmer (ID `muse-glimmer` or starting with `muse-glimmer-`) and the API is OpenAI Completions (`openai-completions`).
- The endpoint can count input tokens and there is enough context space for the restored text and the output budget.

This recovery currently supports local InferZero OpenAI Completions endpoints and Muse Glimmer models. It is not required for general continuation. Every other provider continues using Pi’s native history and the hidden continuation prompt.

## Limitations

Continuation depends on the provider reporting `stopReason=length`. A reply that looks unfinished but ends with another stop reason will not trigger it. The model may still repeat or skip text, and each request remains subject to the model’s context and output limits.

## Development

Run `node --test` with Node.js 22 or later. The suite uses synthetic Pi events and a local token-count stub.

## Verification

- Pi's OpenAI Chat Completions, Anthropic Messages and Google Generative AI adapters were exercised against simulated streaming endpoints. Commercial services were not called. Other integrations depend on Pi's normalized stop reason.
- The optional thinking recovery was tested on Windows with Pi 1.11.0, InferZero and Muse Glimmer, including runs with Penro Loop and Live Compact. A 32-token reasoning cutoff led to a second request and a final answer. In a long list test the model resumed but repeated digits or changed spacing. Review exact-format output.
- Continuations are separate turns. Clients that print only the last response may omit earlier fragments. Use the session transcript or Pi's JSON event stream to collect all parts.

## License

[MIT](LICENSE) © 2026 Eboytong
