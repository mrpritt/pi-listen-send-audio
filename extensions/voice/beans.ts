import { CustomEditor, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import { createWavBuffer } from "./local";
import { CHANNELS, SAMPLE_RATE } from "./deepgram";
import type { VoiceConfig } from "./config";

const verifiedAudioModels = new Set(["openai-codex/gpt-6.3-astra"]);
const token = /[\uE900-\uE9FF]/u;
const splitTokens = /([\uE900-\uE9FF])/u;
const tokens = /[\uE900-\uE9FF]/gu;
const numberMarks = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";
const colors = ["accent", "success", "warning"] as const;
const draftTokens = (draft: string) => [...new Set(draft.match(tokens) ?? [])];
const bytesPerSecond = SAMPLE_RATE * CHANNELS * 2;
type AudioLimits = Pick<VoiceConfig, "sendAudioMaxClipSeconds" | "sendAudioMaxClips">;
// The documented Responses audio budget is per request, not per clip or draft duration.
const maxRequestAudioBytes = 64 * 1024 * 1024;
type Clip = { pcm: Buffer; text: string };
type Part = { type: "input_text"; text: string } | { type: "input_audio"; audio_url: string };
type WireMessage = { role?: string; content?: Part[] };

export function voiceBeans(pi: ExtensionAPI, limits: () => AudioLimits = () => ({})) {
  const maxClipSeconds = () => limits().sendAudioMaxClipSeconds ?? 120;
  const maxClipBytes = () => maxClipSeconds() * bytesPerSecond;
  const maxClips = () => limits().sendAudioMaxClips ?? numberMarks.length;
  let editor: CustomEditor | undefined;
  let render = () => {};
  const clips = new Map<string, Clip>();
  let next = 0;
  let active: { text: string; parts: Part[] } | undefined;
  const supported = (ctx: ExtensionContext | undefined) => !!ctx?.model && verifiedAudioModels.has(`${ctx.model.provider}/${ctx.model.id}`);

  function stash(pcm: Buffer, text: string): string | undefined {
    if (!pcm.length || pcm.length % 2 || !text.trim() || pcm.length > maxClipBytes() || next >= 256) return;
    const glyph = String.fromCharCode(0xE900 + next++);
    clips.set(glyph, { pcm, text });
    return glyph;
  }

  function build(text: string, includeAudio = true) {
    const parts: Part[] = [];
    let transcript = "";
    let audioBytes = 0;
    let audioCount = 0;
    let previousWasVoice = false;
    for (const piece of text.split(splitTokens)) {
      if (!piece) continue;
      if (!token.test(piece)) {
        transcript += piece;
        parts.push({ type: "input_text", text: piece });
        previousWasVoice = false;
      } else {
        const clip = clips.get(piece);
        if (!clip) return;
        if (includeAudio && (++audioCount > maxClips() || (audioBytes += clip.pcm.length) > maxRequestAudioBytes)) return;
        transcript += `${previousWasVoice ? " " : ""}[Voice: ${clip.text}]`;
        if (includeAudio) parts.push({ type: "input_audio", audio_url: `data:audio/wav;base64,${createWavBuffer(clip.pcm).toString("base64")}` });
        previousWasVoice = true;
      }
    }
    return { text: transcript, parts };
  }

  function append(ctx: ExtensionContext, pcm: Buffer, text: string): boolean {
    if (!editor) return false;
    const draft = editor.getText();
    const heldBytes = Array.from(draft).reduce((n, c) => n + (clips.get(c)?.pcm.length ?? 0), 0);
    if ((draft.match(tokens)?.length ?? 0) >= maxClips()) {
      ctx.ui.notify(`Voice draft already contains ${maxClips()} clips. Send or remove one first.`, "warning");
      return false;
    }
    if (heldBytes + pcm.length > maxRequestAudioBytes) {
      ctx.ui.notify("This would exceed Astra's 64 MiB decoded-audio request limit. Send or remove a clip first.", "warning");
      return false;
    }
    for (const glyph of clips.keys()) if (!draft.includes(glyph)) clips.delete(glyph);
    const glyph = stash(pcm, text);
    if (!glyph) { ctx.ui.notify("No valid audio bean; the draft was left unchanged.", "warning"); return false; }
    editor.insertTextAtCursor(glyph);
    render();
    return true;
  }

  pi.on("session_start", (_event, ctx) => {
    if (!ctx.hasUI || ctx.mode !== "tui") return;
    ctx.ui.setEditorComponent((tui, theme, kb) => {
      render = () => tui.requestRender();
      editor = new class extends CustomEditor {
        handleInput(data: string) {
          if (token.test(this.getText()) && matchesKey(data, "enter") && !supported(ctx)) {
            ctx.ui.notify("Voice draft kept: switch back to Astra, or press Super+Alt+T to convert it to text.", "warning");
            return;
          }
          super.handleInput(data);
        }
        render(width: number) {
          const order = draftTokens(this.getText());
          return super.render(width).map((line) => line.replace(tokens, (glyph) => {
            const i = order.indexOf(glyph);
            return clips.has(glyph) && i >= 0 && i < numberMarks.length
              ? ctx.ui.theme.fg(colors[i % colors.length]!, numberMarks[i]!)
              : "?";
          }));
        }
      }(tui, theme, kb);
      return editor;
    });
    ctx.ui.setWidget("voice-beans", (_tui, theme) => ({
      render(width: number) {
        return draftTokens(editor?.getText() ?? "").map((glyph, i) => {
          const clip = clips.get(glyph);
          const mark = numberMarks[i];
          if (!clip || !mark) return theme.fg("muted", truncateToWidth("? Audio unavailable; remove this marker.", width));
          const label = `${Math.ceil(clip.pcm.length / bytesPerSecond)} s · ${clip.text.replace(/\s+/gu, " ")}`;
          return truncateToWidth(`${theme.fg(colors[i % colors.length]!, mark)} ${theme.fg("muted", label)}`, width);
        });
      },
      invalidate() {},
    }));
  });
  pi.registerShortcut("super+alt+t", {
    description: "Convert audio beans in the draft to editable text",
    handler: (ctx) => {
      const draft = editor?.getExpandedText();
      if (!draft || !token.test(draft)) return;
      const voice = build(draft, false);
      if (!voice) { ctx.ui.notify("Remove any missing audio beans first.", "warning"); return; }
      editor?.setText(voice.text);
    },
  });
  pi.on("input", (event, ctx) => {
    if (!token.test(event.text)) return;
    const turn = supported(ctx) && build(event.text);
    if (!turn || event.streamingBehavior || !ctx.isIdle()) {
      // The standard editor may already have cleared itself on Enter.
      editor?.setText(event.text);
      ctx.ui.notify("Voice draft not sent. Check for missing clips, wait for the current turn, or switch back to Astra.", "warning");
      return { action: "handled" };
    }
    active = turn;
    clips.clear();
    return { action: "transform", text: turn.text, images: event.images };
  });
  pi.on("before_provider_request", (event, ctx) => {
    if (!active || !supported(ctx)) return;
    const payload = event.payload as { model?: string; input?: WireMessage[] };
    if (payload.model !== ctx.model?.id || !Array.isArray(payload.input)) return;
    const index = payload.input.findLastIndex((m) => m.role === "user" && Array.isArray(m.content) && m.content.length === 1 && m.content[0].type === "input_text" && m.content[0].text === active?.text);
    if (index < 0) return;
    const parts = active.parts;
    return { ...payload, input: payload.input.map((m, i) => i === index ? { ...m, content: parts } : m) };
  });
  pi.on("agent_settled", () => { active = undefined; });
  pi.on("session_shutdown", () => { clips.clear(); active = undefined; editor = undefined; render = () => {}; });
  return { append, supported, stash, maxClipSeconds, maxClipBytes };
}
