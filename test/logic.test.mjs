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

const sandbox = {
  window: {
    addEventListener: () => {},
    removeEventListener: () => {},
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

/* ---------------- parseCommand ---------------- */
test("parseCommand：删除上一句", () => {
  assert.equal(T.parseCommand("删除上一句").type, "delete-last");
});
test("parseCommand：发送", () => {
  assert.equal(T.parseCommand("发送").type, "send");
});
test("parseCommand：命令+语气后缀", () => {
  assert.equal(T.parseCommand("发送吧").type, "send");
  assert.equal(T.parseCommand("清空草稿啊").type, "clear");
});
test("parseCommand：朗读", () => {
  assert.equal(T.parseCommand("朗读").type, "read-aloud");
  assert.equal(T.parseCommand("念一遍").type, "read-aloud");
});
test("parseCommand：停止朗读", () => {
  assert.equal(T.parseCommand("停止朗读").type, "stop-speaking");
  assert.equal(T.parseCommand("别读了").type, "stop-speaking");
});
test("parseCommand：纯命令词不误触", () => {
  assert.equal(T.parseCommand("删除"), null);
  assert.equal(T.parseCommand("发送消息到别处"), null);
  assert.equal(T.parseCommand("今天天气不错"), null);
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

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed > 0 ? 1 : 0);
