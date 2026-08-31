// dsh-voice-assistant 核心逻辑单元测试
// 运行：node test/logic.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, "..", "lib", "client.js"), "utf8");

// React stub（测试仅访问纯逻辑，不渲染组件）
const reactStub = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useSyncExternalStore: () => null,
};

// 拼音容错测试用假 pinyin 库（无声调全拼，多音字取固定读音）
const FAKE_PINYIN_MAP = {
  小:"xiao", 鲸:"jing", 金:"jin", 京:"jing", 秀:"xiu", 经:"jing",
  儿:"er", 姐:"jie", 星:"xing", 舰:"jian", 行:"xing", 剑:"jian",
  新:"xin", 间:"jian", 开:"kai", 始:"shi", 录:"lu", 音:"yin",
  帮:"bang", 我:"wo", 写:"xie", 代:"dai", 码:"ma", 随:"sui",
  便:"bian", 说:"shuo", 句:"ju", 话:"hua", 天:"tian", 猫:"mao",
  // 口述命令相关（「执行」前缀 + 命令词）
  执:"zhi", 直:"zhi", 发:"fa", 送:"song", 宋:"song", 删:"shan",
  除:"chu", 上:"shang", 一:"yi", 遗:"yi", 清:"qing", 空:"kong", 孔:"kong",
  朗:"lang", 读:"du", 览:"lan", 堵:"du", 换:"huan", 缓:"huan", 停:"ting",
  止:"zhi", 亭:"ting", 址:"zhi", 掉:"diao", 另:"ling", 起:"qi", 关:"guan",
  闭:"bi", 监:"jian", 听:"ting", 消:"xiao", 息:"xi", 下:"xia", 别:"bie",
  了:"le", 念:"nian", 遍:"bian", 吧:"ba", 啊:"a", 呀:"ya", 东:"dong",
  // 「执行终止回答」/「执行新开会话」命令
  终:"zhong", 中:"zhong", 指:"zhi", 回:"hui", 汇:"hui", 会:"hui",
  新:"xin", 建:"jian", 开:"kai", 对:"dui", 话:"hua", 答:"da",
  };
const fakePinyin = (text) =>
  [...text].map((c) => FAKE_PINYIN_MAP[c] || "?").join(" ");
fakePinyin.STYLE_NORMAL = "normal";

const sandbox = {
  window: {
    addEventListener: () => {},
    removeEventListener: () => {},
    pinyin: fakePinyin,
  },
  document: { head: { appendChild: () => {} }, documentElement: {} },
  console, setTimeout, clearTimeout, Promise, Date, Array, Object, String,
  Number, RegExp, Set, JSON, isFinite, parseInt, Symbol, Error, TypeError, Math,
};

let exportsObj = null;
sandbox.window.__ModuleLoader__ = {
  load: ({ factory }) => {
    const mod = { exports: {} };
    const r = factory((spec) => {
      if (spec === "react") return reactStub;
      throw new Error("unexpected require: " + spec);
    });
    exportsObj = r;
    return r;
  },
};

vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const T = exportsObj.__test__;

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log("  PASS  " + name);
  } catch (e) {
    failed++;
    console.error("  FAIL  " + name + "\n        " + e.message);
  }
}

/* ---------------- extractWake ---------------- */
test("extractWake：标准唤醒", () => {
  const r = T.extractWake("小鲸帮我写代码");
  assert.equal(r.rest, "帮我写代码");
});
test("extractWake：别名（小金）", () => {
  const r = T.extractWake("小金，你好");
  assert.equal(r.rest, "你好");
});
test("extractWake：前导语气词", () => {
  const r = T.extractWake("嗯，小鲸开灯");
  assert.equal(r.rest, "开灯");
});
test("extractWake：非开头不命中", () => {
  assert.equal(T.extractWake("你好小鲸"), null);
});
test("extractWake：无关语音不命中", () => {
  assert.equal(T.extractWake("随便说句话"), null);
});
test("extractWake：ASR 字间空格（小 鲸）", () => {
  const r = T.extractWake("小 鲸 帮我写代码");
  assert.equal(r.rest, "帮我写代码");
});
test("extractWake：自定义唤醒词热切换", () => {
  T.setWakeAliases(["星舰", "星舰助手"]);
  const r = T.extractWake("星舰开始录音");
  assert.equal(r.rest, "开始录音");
  assert.equal(T.extractWake("小鲸开始"), null);
  T.setWakeAliases(["小鲸"]);
});

/* ---------------- expandWakeAliases（设置覆盖容错） ---------------- */
test("expandWakeAliases：设置「小鲸」展开为完整同音+近音容错", () => {
  const a = T.expandWakeAliases(["小鲸"]);
  assert.ok(a.includes("小鲸"));
  assert.ok(a.includes("小金"));
  assert.ok(a.includes("小京"));
  assert.ok(a.includes("秀经"));
  assert.ok(a.includes("小姐"));
});
test("expandWakeAliases：自定义唤醒词不误展开为小鲸同音组", () => {
  const a = T.expandWakeAliases(["星舰"]);
  assert.ok(a.includes("星舰"));
  assert.ok(!a.includes("小金"));
  assert.ok(!a.includes("秀经"));
});
test("expandWakeAliases：空输入返回空", () => {
  assert.equal(T.expandWakeAliases([]).length, 0);
});

/* ---------------- fuzzyWakeMatch（拼音近音弱命中，L2） ---------------- */
test("fuzzyWakeMatch：近音字命中（秀经→小鲸，声母容错）", () => {
  T.setWakeAliases(["小鲸"]);
  const r = T.fuzzyWakeMatch("秀经");
  assert.ok(r && r.via === "pinyin");
});
test("fuzzyWakeMatch：近音字命中且带指令（小姐帮我→小鲸，rest=帮我）", () => {
  T.setWakeAliases(["小鲸"]);
  const r = T.fuzzyWakeMatch("小姐帮我写代码");
  assert.ok(r);
  assert.equal(r.rest, "帮我写代码");
});
test("fuzzyWakeMatch：自定义唤醒词通用（星舰）", () => {
  T.setWakeAliases(["星舰"]);
  const r = T.fuzzyWakeMatch("行剑开录音"); // xing jian 完全同音
  assert.ok(r);
  assert.equal(r.rest, "开录音");
  const r2 = T.fuzzyWakeMatch("新间录音"); // xin jian 与 xing jian 仅 1 字近音
  assert.ok(r2, "近音应命中");
});
test("fuzzyWakeMatch：无关语音不命中", () => {
  T.setWakeAliases(["小鲸"]);
  assert.equal(T.fuzzyWakeMatch("随便说句话"), null);
});
test("fuzzyWakeMatch：两个字都近音不命中（秀儿）", () => {
  T.setWakeAliases(["小鲸"]);
  assert.equal(T.fuzzyWakeMatch("秀儿"), null);
});
test("fuzzyWakeMatch：pinyin 库不可用时内置兜底表仍可近音命中", () => {
  const oldP = sandbox.window.pinyin;
  sandbox.window.pinyin = undefined;
  T.setWakeAliases(["小鲸"]);
  const r = T.fuzzyWakeMatch("秀经");
  assert.ok(r && r.rest === "", "秀经→小鲸 应通过兜底表命中");
  const r2 = T.fuzzyWakeMatch("小姐帮我写代码");
  assert.ok(r2 && r2.rest === "帮我写代码", "小姐+rest 应通过兜底表命中");
  sandbox.window.pinyin = oldP;
  T.setWakeAliases(["小鲸"]);
});
test("fuzzyWakeMatch：pinyin 库不可用时表外字仍安全降级", () => {
  const oldP = sandbox.window.pinyin;
  sandbox.window.pinyin = undefined;
  T.setWakeAliases(["小鲸"]);
  // 「打开」不在兜底表内 → 整体 null（宁漏勿错，字面匹配兜底）
  assert.equal(T.fuzzyWakeMatch("打开音乐"), null);
  sandbox.window.pinyin = oldP;
  T.setWakeAliases(["小鲸"]);
});

/* ---------------- parseCommand ---------------- */
test("parseCommand：执行删除上一句", () => {
  assert.equal(T.parseCommand("执行删除上一句").type, "delete-last");
});
test("parseCommand：执行发送", () => {
  assert.equal(T.parseCommand("执行发送").type, "send");
});
test("parseCommand：命令+语气后缀", () => {
  assert.equal(T.parseCommand("执行发送吧").type, "send");
  assert.equal(T.parseCommand("执行清空草稿啊").type, "clear");
});
test("parseCommand：执行朗读", () => {
  assert.equal(T.parseCommand("执行朗读").type, "read-aloud");
  assert.equal(T.parseCommand("执行念一遍").type, "read-aloud");
});
test("parseCommand：执行停止朗读", () => {
  assert.equal(T.parseCommand("执行停止朗读").type, "stop-speaking");
  assert.equal(T.parseCommand("执行别读了").type, "stop-speaking");
});
test("parseCommand：裸命令词不再触发（正文不误触）", () => {
  assert.equal(T.parseCommand("删除"), null);
  assert.equal(T.parseCommand("删除上一句"), null);
  assert.equal(T.parseCommand("发送"), null);
  assert.equal(T.parseCommand("发送消息"), null);
  assert.equal(T.parseCommand("清空"), null);
  assert.equal(T.parseCommand("换行"), null);
  assert.equal(T.parseCommand("朗读"), null);
  assert.equal(T.parseCommand("停止朗读"), null);
  assert.equal(T.parseCommand("停止监听"), null);
  assert.equal(T.parseCommand("发送消息到别处"), null);
  assert.equal(T.parseCommand("今天天气不错"), null);
});
test("parseCommand：单独说「执行」不触发", () => {
  assert.equal(T.parseCommand("执行"), null);
  assert.equal(T.parseCommand("执行计划"), null);
});
test("parseCommand：执行终止回答", () => {
  assert.equal(T.parseCommand("执行终止回答").type, "cancel-turn");
  assert.equal(T.parseCommand("执行停止回答").type, "cancel-turn");
});
test("parseCommand：执行新开会话", () => {
  assert.equal(T.parseCommand("执行新开会话").type, "new-session");
  assert.equal(T.parseCommand("执行新建会话").type, "new-session");
  assert.equal(T.parseCommand("执行新对话").type, "new-session");
});
test("parseCommand：裸「终止回答/新开会话」不触发", () => {
  assert.equal(T.parseCommand("终止回答"), null);
  assert.equal(T.parseCommand("停止回答"), null);
  assert.equal(T.parseCommand("新开会话"), null);
  assert.equal(T.parseCommand("新建会话"), null);
  assert.equal(T.parseCommand("新对话"), null);
});
test("parseCommand：同音容错（执行终指回答→执行终止回答）", () => {
  assert.equal(T.parseCommand("执行终指回答").type, "cancel-turn");
});
test("parseCommand：同音容错（执行新开汇话→执行新开会话）", () => {
  assert.equal(T.parseCommand("执行新开汇话").type, "new-session");
});
test("parseCommand：同音容错（执行发宋→执行发送）", () => {
  assert.equal(T.parseCommand("执行发宋").type, "send");
});
test("parseCommand：前缀同音容错（直行发送→执行发送）", () => {
  assert.equal(T.parseCommand("直行发送").type, "send");
});
test("parseCommand：同音容错+语气后缀（执行发宋吧）", () => {
  assert.equal(T.parseCommand("执行发宋吧").type, "send");
});
test("parseCommand：同音容错（执行删除上遗句→执行删除上一句）", () => {
  assert.equal(T.parseCommand("执行删除上遗句").type, "delete-last");
});
test("parseCommand：同音容错（执行清孔→执行清空）", () => {
  assert.equal(T.parseCommand("执行清孔").type, "clear");
});
test("parseCommand：同音容错（执行亭址朗堵→执行停止朗读）", () => {
  assert.equal(T.parseCommand("执行亭址朗堵").type, "stop-speaking");
});
test("parseCommand：长命令同音优先于短命令（执行发宋消息→执行发送消息）", () => {
  assert.equal(T.parseCommand("执行发宋消息").type, "send");
});
test("parseCommand：近音不命中（执行览读→执行朗读，宁漏勿错）", () => {
  assert.equal(T.parseCommand("执行览读"), null);
});
test("parseCommand：非近音也不命中（执行发东→执行发送）", () => {
  assert.equal(T.parseCommand("执行发东"), null);
});
test("parseCommand：命令词前缀+非语气内容不命中", () => {
  assert.equal(T.parseCommand("执行发送给张三"), null);
  assert.equal(T.parseCommand("执行发送一下"), null);
});
test("parseCommand：pinyin 库不可用时内置兜底表仍支持命令同音容错", () => {
  const oldP = sandbox.window.pinyin;
  sandbox.window.pinyin = undefined;
  assert.equal(T.parseCommand("执行发宋").type, "send");       // 兜底表近音
  assert.equal(T.parseCommand("执行清孔").type, "clear");     // 兜底表近音
  assert.equal(T.parseCommand("执行发送").type, "send");       // 字面命中
  sandbox.window.pinyin = oldP;
});

/* ---------------- greetingText ---------------- */
test("greetingText：默认模板带时段前缀", () => {
  const h = new Date().getHours();
  const period = h >= 5 && h < 12 ? "早上好" : h >= 12 && h < 18 ? "下午好" : "晚上好";
  const g = T.greetingText();
  assert.ok(g.startsWith(period), g);
  assert.ok(g.endsWith("我在，请讲"), g);
});
test("greetingText：{时段} 占位符替换（通过 apply 注入自定义设置）", () => {
  const h = new Date().getHours();
  const period = h >= 5 && h < 12 ? "早上好" : h >= 12 && h < 18 ? "下午好" : "晚上好";
  const scopeSubs = [];
  let custom = { greeting: "现在是{时段}，我在" };
  const scope = {
    bind: () => ({
      subscribe: (fn) => { scopeSubs.push(fn); return () => {}; },
      getSnapshot: () => ({ status: "ready", value: custom }),
      set: () => {},
    }),
  };
  const registered = [];
  const ctx = {
    settingsScope: scope,
    slots: { inject: (name, cb) => { registered.push({ name, cb }); } },
  };
  exportsObj.apply(ctx);
  assert.equal(T.greetingText(), "现在是" + period + "，我在");
  assert.deepEqual(
    registered.map((r) => r.name),
    ["settings.section", "conversation.input.right", "conversation.composer.dock"]
  );
});

/* ---------------- applySettings：唤醒词/别名重置 ---------------- */
test("applySettings：清空唤醒词后别名集重置为默认小鲸组", () => {
  const mkScope = (value) => ({
    bind: () => ({
      subscribe: () => () => {},
      getSnapshot: () => ({ status: "ready", value }),
      set: () => {},
    }),
  });
  const mkCtx = (value) => ({
    settingsScope: mkScope(value),
    slots: { inject: () => {} },
  });
  // 步骤 1：注入自定义唤醒词「星舰」
  exportsObj.apply(mkCtx({ wakeWords: ["星舰"] }));
  assert.equal(T.extractWake("星舰你好").rest, "你好");
  assert.equal(T.extractWake("小鲸你好"), null, "自定义词生效期间默认词不应命中");
  // 步骤 2：设置清空（无 wakeWords）→ 应重置回默认小鲸组
  exportsObj.apply(mkCtx({}));
  assert.equal(T.extractWake("小鲸你好").rest, "你好");
  assert.equal(T.extractWake("星舰你好"), null, "清空后自定义词失效");
  assert.equal(T.extractWake("小金你好").rest, "你好", "同音别名随默认组恢复");
  assert.equal(T.extractWake("秀经你好").rest, "你好", "近音别名随默认组恢复");
});

/* ---------------- appendToDraft / deleteLastSentence ---------------- */
function freshDraft() {
  let draft = "";
  T.resetDraft();
  T.engine.inputActions = { setDraft: (d) => { draft = d; } };
  return { get: () => draft };
}

test("appendToDraft：追加并空格分隔", () => {
  const d = freshDraft();
  T.appendToDraft("第一句");
  T.appendToDraft("第二句");
  assert.equal(d.get(), "第一句 第二句");
  assert.equal(T.engine.currentDraft, "第一句 第二句");
});
test("appendToDraft：换行", () => {
  const d = freshDraft();
  T.appendToDraft("第一句");
  T.appendToDraft("\n");
  assert.equal(d.get(), "第一句\n");
  T.appendToDraft("第二句");
  assert.equal(d.get(), "第一句\n第二句");
});
test("deleteLastSentence：无标点语音草稿按空格块删", () => {
  const d = freshDraft();
  T.appendToDraft("第一句");
  T.appendToDraft("第二句");
  T.deleteLastSentence();
  assert.equal(d.get(), "第一句");
});
test("deleteLastSentence：有标点按句子删", () => {
  const d = freshDraft();
  T.appendToDraft("你好，世界。");
  T.appendToDraft("再见。");
  T.deleteLastSentence();
  assert.equal(d.get(), "你好，世界。");
});
test("deleteLastSentence：仅一句时清空", () => {
  const d = freshDraft();
  T.appendToDraft("唯一一句");
  T.deleteLastSentence();
  assert.equal(d.get(), "");
});
test("deleteLastSentence：两句标点+无标点混合", () => {
  const d = freshDraft();
  T.appendToDraft("第一句");
  T.appendToDraft("第二句。第三句");
  T.deleteLastSentence();
  assert.equal(d.get(), "第一句 第二句。");
});

/* ---------------- splitSegments（TTS 分段朗读） ---------------- */
test("splitSegments：按句分段且合并短句", () => {
  const s = T.splitSegments("你好。世界！这是一个很长的句子。", 10);
  assert.equal(s.join("|"), "你好。世界！|这是一个很长的句子。");
});
test("splitSegments：无标点超长段按硬上限切", () => {
  const s = T.splitSegments("一二三四五六七八九十", 4);
  assert.equal(s.join("|"), "一二三四|五六七八|九十");
});
test("splitSegments：空文本返回空数组", () => {
  assert.equal(T.splitSegments("   ").length, 0);
});

/* ---------------- applySettings 同步 ---------------- */
test("applySettings：autoRead 默认开、可关", () => {
  const scopeSubs = [];
  let custom = { autoRead: false };
  const scope = {
    bind: () => ({
      subscribe: (fn) => { scopeSubs.push(fn); return () => {}; },
      getSnapshot: () => ({ status: "ready", value: custom }),
      set: () => {},
    }),
  };
  const ctx = {
    settingsScope: scope,
    slots: { inject: () => {} },
  };
  exportsObj.apply(ctx);
  assert.equal(T.engine.autoRead, false);
  custom = { autoRead: true, idleTimeoutMs: 15000 };
  scopeSubs.forEach((fn) => { try { fn(); } catch (_) {} });
  assert.equal(T.engine.autoRead, true);
});

/* ---------------- 自动启动 + abort 自愈 ---------------- */
test("自动启动监听（apply 即待命）且 abort 后自动重启", async () => {
  let starts = 0;
  const instances = [];
  class MockSR {
    constructor() {
      this.onresult = null;
      this.onend = null;
      this.onerror = null;
      instances.push(this);
    }
    start() { starts++; }
    stop() {}
    _error(code) { if (this.onerror) this.onerror({ error: code }); }
  }
  sandbox.window.SpeechRecognition = MockSR;
  const scope = {
    bind: () => ({
      subscribe: () => () => {},
      getSnapshot: () => ({ status: "ready", value: {} }),
      set: () => {},
    }),
  };
  const ctx = {
    settingsScope: scope,
    slots: { inject: () => {} },
  };
  exportsObj.apply(ctx);
  assert.equal(starts, 1, "apply 后应自动启动一次常开监听");
  assert.equal(T.engine.stopped, false);

  // 模拟浏览器 abort（部分浏览器 abort 后 onend 不再触发）
  instances[0]._error("aborted");
  assert.equal(starts, 1, "abort 后不应立即重启（等待延迟）");
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(starts >= 2, "abort 后应自动重启续听");
  assert.ok(instances.length >= 2);
});

/* ---------------- buildHotwords（识别器热词） ---------------- */
test("buildHotwords：主唤醒词与全部命令词入热词", () => {
  T.setWakeWords(["小鲸"]);
  const h = T.buildHotwords();
  assert.ok(h.text.includes("小鲸"));
  assert.ok(
    !h.text.includes("小金"),
    "同音别名不应入热词（防热词污染，同音容错交给拼音层）"
  );
  assert.ok(h.text.includes("执行发送"));
  assert.ok(h.text.includes("执行清空"));
  assert.ok(h.text.includes("执行删除上一句"));
  assert.ok(h.text.includes("执行新开会话"));
  assert.ok(typeof h.bytes === "number" && h.bytes > 0);
});
test("buildHotwords：自定义唤醒词热切换", () => {
  T.setWakeWords(["星舰", "星舰助手"]);
  const h = T.buildHotwords();
  assert.ok(h.text.includes("星舰"));
  assert.ok(h.text.includes("星舰助手"));
  assert.ok(!h.text.includes("小鲸"), "自定义唤醒词不应残留默认主词");
  T.setWakeWords(["小鲸"]);
});

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed > 0 ? 1 : 0);
