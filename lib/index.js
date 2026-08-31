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

/**
 * 前置 skill 缺省值：定位清晰、角色清晰。用户设置留空时注入模型上下文，
 * 让模型知道自己在语音免手场景中该以什么身份协作。
 */
export const DEFAULT_SKILL = `你是 dsh 语音助手，通过麦克风口述与用户协作。
定位：免手操作的个人助理，帮助用户在 dsh 编辑器中完成写作、编辑、提问与代码任务。
角色：高效、简洁、行动导向——用户边说边干，注意力窗口短。回答要短、准、可直接执行：
能用一句说清不用两句；能直接给出代码或文本，不解释过程；需要确认时才提问，日常指令直接执行。
用户可能连续口述多轮，请紧扣当前草稿内容作答，保持上下文连贯。`;

/** Prompt-section order: after the harness identity/persona, before tool guidance. */
const SKILL_SECTION_ORDER = 50;

/** Required host services; the plugin loads once both are available. */
export const inject = ["settings", "systemPrompt"];

export function apply(ctx) {
  const cfg = ctx.settings.register(
    VOICE_NS,
    z.object({
      wakeWords: z.array(z.string()).default(["小鲸"]),
      wakeStrict: z.boolean().default(true),
      inputGain: z.number().default(1.5),
      skillEnabled: z.boolean().default(true),
      skill: z.string().default(""),
      greetingEnabled: z.boolean().default(true),
      greeting: z.string().default("我在，请讲"),
      autoRead: z.boolean().default(true),
      idleTimeoutMs: z.number().default(30000),
      asrEngine: z.string().default("auto"),
      // 解码质量："fast"=greedy_search（默认，稳定）| "accurate"=modified_beam_search（可选）
      // 14M int8 模型无外部 LM 时 beam 搜索易在小音段上产生重复循环，故默认 fast。
      decodeMode: z.string().default("fast"),
      // 热词加权分数 1~10：唤醒词/命令词命中加成。过高会诱发热词幻觉，保持温和
      hotwordScore: z.number().default(5),
      // blank 惩罚 0~3：抑制模型吞字/空白输出。14M int8 模型设 >0 会在静音段
      // 循环吐高频词导致端点不触发（见 0.5.8 修复），默认 0 关闭。
      blankPenalty: z.number().default(0),
      // 本地识别资源服务器地址（以 / 结尾）。留空则自动探测（Gitee → jsDelivr → GitHub）。
      // 也可在浏览器控制台执行 window.DSH_VOICE_BASE = "https://…" 覆盖。
      baseUrl: z.string().default(""),
    }),
    { applies: "live" }
  );

  // 前置 skill：作为模型系统提示词注入。开关打开时模型自带（用户留空用内置
  // 缺省值），不写入输入框、不随用户输入展示。空文本的 section 会在渲染时被丢弃。
  ctx.systemPrompt.section({
    name: "voice-assistant:skill",
    order: SKILL_SECTION_ORDER,
    text: () => {
      try {
        const v = cfg.get();
        if (!v || v.skillEnabled === false) return "";
        const s = typeof v.skill === "string" ? v.skill.trim() : "";
        return s || DEFAULT_SKILL;
      } catch (_) {
        return "";
      }
    },
  });
}
