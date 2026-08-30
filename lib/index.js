// Host half of dsh-voice-assistant.
//
// 1. Registers the `voice-assistant` settings namespace (wake words, the
//    prelude skill the model carries, greeting, auto-read, idle timeout) so
//    the browser settings page can read/write it through `settingsScope`.
// 2. Injects the configured skill as a system-prompt section: the skill is
//    model-context only — it is carried by the model after wake, never shown
//    in the composer or appended to user input.
import { settingsNamespace } from "@deepseek-ai/dsh-settings";
import z from "@deepseek-ai/schemastery";

/** Settings namespace owned by this plugin. */
export const VOICE_NS = settingsNamespace("voice-assistant");

/** Prompt-section order: after the harness identity/persona, before tool guidance. */
const SKILL_SECTION_ORDER = 50;

/** Required host services; the plugin loads once both are available. */
export const inject = ["settings", "systemPrompt"];

export function apply(ctx) {
  const cfg = ctx.settings.register(
    VOICE_NS,
    z.object({
      wakeWords: z.array(z.string()).default(["小鲸"]),
      skillEnabled: z.boolean().default(true),
      skill: z.string().default(""),
      greetingEnabled: z.boolean().default(true),
      greeting: z.string().default("我在，请讲"),
      autoRead: z.boolean().default(true),
      idleTimeoutMs: z.number().default(30000),
      asrEngine: z.string().default("auto"),
      // 本地识别资源服务器地址（以 / 结尾）。留空则自动探测（Gitee → jsDelivr → GitHub）。
      // 也可在浏览器控制台执行 window.DSH_VOICE_BASE = "https://…" 覆盖。
      baseUrl: z.string().default(""),
    }),
    { applies: "live" }
  );

  // 前置 skill：作为模型系统提示词注入。文本非空且开关打开时模型自带，
  // 不写入输入框、不随用户输入展示。空文本的 section 会在渲染时被丢弃。
  ctx.systemPrompt.section({
    name: "voice-assistant:skill",
    order: SKILL_SECTION_ORDER,
    text: () => {
      try {
        const v = cfg.get();
        if (!v || v.skillEnabled === false) return "";
        return typeof v.skill === "string" ? v.skill.trim() : "";
      } catch (_) {
        return "";
      }
    },
  });
}
