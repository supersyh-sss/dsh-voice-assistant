// dsh-voice-assistant 模拟人工会话测试（完整链路）
// 在 vm 沙箱中加载 client.js，用 mock 的 SpeechRecognition / speechSynthesis
// 模拟"真实用户说话"的完整场景：唤醒 → 多轮入框 → 指令 → 发送 → TTS → 空闲回待命。
// 运行：node test/simulated-usage.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, "..", "lib", "client.js"), "utf8");

/* ---------------- 浏览器 API mock ---------------- */

// SpeechSynthesisUtterance：speak() 里以裸全局引用构造
class MockUtterance {
  constructor(text) {
    this.text = text;
    this.lang = "";
    this.voice = null;
    this.rate = 1;
    this.pitch = 1;
    this.onend = null;
  }
}

// speechSynthesis：记录 speak/cancel 调用，播放结束立即触发 onend
function makeSynth() {
  const s = {
    speakCalls: [],
    cancelCalls: 0,
    voices: [
      { name: "Microsoft Xiaoxiao", lang: "zh-CN" },
      { name: "Microsoft Huihui", lang: "zh-CN" },
    ],
    getVoices() { return s.voices; },
    speak(u) {
      s.speakCalls.push(u);
      // 模拟浏览器异步播放完成
      if (u.onend) setTimeout(() => { try { u.onend(); } catch (_) {} }, 0);
    },
    cancel() { s.cancelCalls++; },
    pause() {},
    resume() {},
    addEventListener() {},
    removeEventListener() {},
  };
  return s;
}

// SpeechRecognition：可控 mock，fireFinal 注入最终识别结果
function makeSRClass() {
  class MockSR {
    constructor() {
      this.onresult = null;
      this.onend = null;
      this.onerror = null;
      this.started = false;
      MockSR.instances.push(this);
    }
    start() { this.started = true; }
    stop() { this.started = false; }
    fireFinal(text) {
      const ev = {
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: text } }],
      };
      if (this.onresult) this.onresult(ev);
    }
  }
  MockSR.instances = [];
  return MockSR;
}

/* ---------------- 加载模块 ---------------- */

const reactStub = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useSyncExternalStore: () => null,
};

function loadClient() {
  const sandbox = {
    window: {
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    document: { head: { appendChild: () => {} }, documentElement: {} },
    console, setTimeout, clearTimeout, Promise, Date, Array, Object, String,
    Number, RegExp, Set, JSON, isFinite, parseInt, Symbol, Error, TypeError,
    Math, SpeechSynthesisUtterance: MockUtterance,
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
  return { T: exportsObj.__test__, exportsObj, sandbox };
}

/* ---------------- 会话装置 ---------------- */

function makeSession(settings) {
  const synth = makeSynth();
  const SR = makeSRClass();
  const registered = [];
  const scopeSubs = [];
  const state = { status: "ready", value: settings };
  const scope = {
    bind: () => ({
      subscribe: (fn) => { scopeSubs.push(fn); return () => {}; },
      getSnapshot: () => state,
      set: (v) => { state.value = v; scopeSubs.forEach((fn) => { try { fn(); } catch (_) {} }); },
    }),
  };
  const ctx = {
    settingsScope: scope,
    slots: {
      inject: (name, cb) => registered.push({ name, cb }),
      register: () => ({}),
    },
  };

  let draft = "";
  let submitCount = 0;
  const inputActions = {
    setDraft: (d) => { draft = d; },
    submit: () => { submitCount++; },
  };

  const { T, exportsObj, sandbox } = loadClient();
  sandbox.window.SpeechRecognition = SR;
  sandbox.window.speechSynthesis = synth;
  T.engine.inputActions = inputActions;
  T.engine.sessionId = "sess-demo";

  exportsObj.apply(ctx);

  return {
    T, synth, SR, registered, scopeSubs, scope,
    draft: () => draft,
    submitCount: () => submitCount,
    recognizer: () => T.engine.recognizer,
    say: (text) => { const rec = T.engine.recognizer; if (!rec) throw new Error("no active recognizer"); rec.fireFinal(text); },
  };
}

/* ---------------- 测试框架（支持 async） ---------------- */

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log("  PASS  " + name);
  } catch (e) {
    failed++;
    console.error("  FAIL  " + name + "\n        " + e.message);
  }
}

/* ================= Session A：主链路 ================= */

await test("A1. apply 后注册 3 个插槽并自动进入待命监听", () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  assert.deepEqual(
    s.registered.map((r) => r.name).sort(),
    ["conversation.composer.dock", "conversation.input.right", "settings.section"].sort()
  );
  assert.ok(s.SR.instances.length >= 1, "常开识别器应已创建并 start");
  assert.ok(s.SR.instances[0].started, "识别器应处于 start 状态");
  assert.ok(s.recognizer(), "engine.recognizer 应非空");
});

await test("A2. 唤醒词「小鲸帮我写代码」→ 唤醒并填入草稿", () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  s.say("小鲸帮我写代码");
  assert.equal(s.draft(), "帮我写代码");
});

await test("A3. 唤醒后免手连续入框「第二句」", () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  s.say("小鲸帮我写代码");
  s.say("第二句");
  assert.equal(s.draft(), "帮我写代码 第二句");
});

await test("A4. 「执行删除上一句」只删最后一句", () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  s.say("小鲸帮我写代码");
  s.say("第二句");
  s.say("执行删除上一句");
  assert.equal(s.draft(), "帮我写代码");
});

await test("A5. 「执行发送」提交草稿", () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  s.say("小鲸帮我写代码");
  s.say("执行发送");
  assert.equal(s.submitCount(), 1);
});

await test("A6. 「执行朗读」无回复时不播报（提示暂无回复）", () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  s.say("小鲸你好");
  const callsBefore = s.synth.speakCalls.length;
  s.say("执行朗读");
  assert.equal(s.synth.speakCalls.length, callsBefore, "无回复不应触发 TTS");
});

await test("A7. 「执行停止朗读」调用 speechSynthesis.cancel", () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  s.say("小鲸你好");
  s.say("执行停止朗读");
  assert.ok(s.synth.cancelCalls >= 1, "应调用 cancel 停止朗读");
});

await test("A8. 「执行停止监听」停止引擎并清理识别器", () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  s.say("小鲸你好");
  assert.equal(s.draft(), "你好");
  s.say("执行停止监听");
  assert.equal(s.T.engine.stopped, true, "engine.stopped 应为 true");
  assert.equal(s.T.engine.userStopped, true, "engine.userStopped 应为 true");
  assert.equal(s.recognizer(), null, "停止后识别器应被清理（不再监听）");
});

await test("A9. 正文中的「发送/清空」等裸词不再触发命令（防误触）", () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  s.say("小鲸帮我写代码");
  s.say("发送");
  assert.equal(s.submitCount(), 0, "裸词「发送」不应提交草稿");
  assert.equal(s.draft(), "帮我写代码 发送", "裸词「发送」应作为正文入框");
  s.say("清空");
  assert.equal(s.draft(), "帮我写代码 发送 清空", "裸词「清空」不应清空草稿");
});

await test("A10. 「执行终止回答」调用会话取消且不改草稿", async () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  let cancelled = 0;
  s.T.engine.sessionOps = {
    cancelTurn: async () => { cancelled++; return true; },
    newSession: async () => false,
  };
  s.say("小鲸帮我写代码");
  s.say("执行终止回答");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(cancelled, 1, "应调用 session.cancel（终止回答）");
  assert.equal(s.draft(), "帮我写代码", "命令不应改草稿");
});

await test("A11. 「执行新开会话」创建并切换会话", async () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: false });
  let created = 0;
  s.T.engine.sessionOps = {
    cancelTurn: async () => false,
    newSession: async () => { created++; return true; },
  };
  s.say("小鲸帮我写代码");
  s.say("执行新开会话");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(created, 1, "应调用 session.create（新开会话）");
});

/* ================= Session B：唤醒问候 TTS ================= */

await test("B1. 唤醒时 TTS 播报问候语，且播完后恢复监听", async () => {
  const s = makeSession({ asrEngine: "web-speech", greetingEnabled: true });
  s.say("小鲸你好");
  assert.equal(s.draft(), "你好", "唤醒 rest 仍应入框");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(s.synth.speakCalls.length, 1, "应播报一次问候");
  const spoken = s.synth.speakCalls[0].text;
  assert.ok(spoken.includes("我在，请讲"), "问候语应包含「我在，请讲」: " + spoken);
  // TTS 播完后 resumeStandbyIfActive 会重建识别器继续监听
  assert.ok(s.SR.instances.length >= 2, "播完后应重建常开识别器");
  assert.ok(s.T.engine.recognizer, "播完后应恢复待命监听");
});

/* ================= Session C：空闲回待命 ================= */

await test("C1. 唤醒后用户沉默超过 idle 超时自动回待命", async () => {
  const s = makeSession({
    asrEngine: "web-speech",
    greetingEnabled: false,
    idleTimeoutMs: 5000, // 允许的最小值，模拟真实 30s 的行为
  });
  s.say("小鲸帮我写代码");
  assert.equal(s.draft(), "帮我写代码");
  // 空闲超时期间不说话，应自动回到待命态
  await new Promise((r) => setTimeout(r, 5600));
  // 回到待命后，非命令、非唤醒词的话语不应再入框
  const before = s.draft();
  s.say("你好啊");
  assert.equal(s.draft(), before, "待命态下非唤醒语不应入框");
});

/* ================= 汇总 ================= */

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed > 0 ? 1 : 0);
