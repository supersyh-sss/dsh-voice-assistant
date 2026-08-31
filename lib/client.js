window.__ModuleLoader__.load({
  id: "dsh-voice-assistant",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    const React = require("react");

    const inject = ["slots", "settingsScope"];

    /* ================================================================
     * 配置
     * ================================================================ */

    const ASR_LANG = "zh-CN";
    // 默认唤醒词「小鲸」，含同音/近音容错（ASR 常见误写）；可在设置页修改
    let WAKE_ALIASES = [
      "小鲸", "小金", "小晶", "小京", "小静", "小经", "小境", "小敬",
      "小劲", "小菁", "小睛", "小津", "小进", "小近", "小晋", "小巾",
      "小井", "小景", "小谨", "小锦", "小瑾", "小尽", "小径", "小警",
    ];
    // 内置同音组：同一唤醒词读音的常见 ASR 误写。设置页保存的唤醒词（如「小鲸」）
    // 会通过 expandWakeAliases 自动展开为整个同音组，避免覆盖掉容错别名。
    const WAKE_HOMOPHONE_GROUPS = [WAKE_ALIASES];
    // 内置近音容错：不完全同音但实测常见的 ASR 误识别（仅默认唤醒词「小鲸」系列附加）
    const WAKE_NEAR_ALIASES = ["秀经", "秀儿", "小姐", "历小京"];

    /** 把设置中的唤醒词展开为匹配别名集：同音组全量 + 原词 + 近音容错 */
    function expandWakeAliases(words) {
      const out = [];
      const push = (a) => {
        if (a && !out.includes(a)) out.push(a);
      };
      for (const w of words) {
        const g = WAKE_HOMOPHONE_GROUPS.find((grp) => grp.includes(w));
        if (g) g.forEach(push);
        push(w);
      }
      // 「小鲸」为默认唤醒词：附加实测常见近音误识别
      if (words.some((w) => w === "小鲸")) WAKE_NEAR_ALIASES.forEach(push);
      return out;
    }

    // 用户设置的原始唤醒词（用于确认提示文案）
    let WAKE_WORDS = ["小鲸"];
    // 严格唤醒：拼音近音弱命中需 3s 内二次确认才唤醒，最大限度防误唤醒
    let WAKE_STRICT = true;

    /* ---- 拼音近音容错（L2）：任意自定义唤醒词通用 ----
       优先依赖 pinyin@2（ESM 按需加载，多源探测）。
       库加载失败/表外字时自动降级：字面匹配 + 内置兜底表（见 PINYIN_FALLBACK），
       默认唤醒词与全部口述命令的近音容错零依赖可用，不阻塞监听。 */
    const PINYIN_ESM_URLS = [
      "https://cdn.jsdelivr.net/npm/pinyin@2.9.1/+esm",
      "https://esm.sh/pinyin@2.9.1",
      "https://unpkg.com/pinyin@2.9.1?module",
    ];
    let pinyinLib = null;
    let pinyinLoading = null;

    function loadPinyinLib() {
      if (pinyinLib) return Promise.resolve(true);
      if (pinyinLoading) return pinyinLoading;
      pinyinLoading = new Promise((resolve) => {
        const tryUrl = (idx) => {
          if (idx >= PINYIN_ESM_URLS.length) {
            console.warn(
              "[dsh-voice] pinyin 库不可用（" + PINYIN_ESM_URLS.join(" / ") +
              "），近音容错降级为内置兜底表"
            );
            pinyinLib = null;
            resolve(false);
            return;
          }
          const s = document.createElement("script");
          s.type = "module";
          // 用 blob 壳 src 加载（而非内联文本）：内联模块脚本的 import 失败时
          // onload/onerror 不会触发，只能等超时；blob 壳的 onload/onerror 可靠反映
          // 内部 import 成功与否，失败可立即切换下一源。
          const shell =
            "import * as m from " + JSON.stringify(PINYIN_ESM_URLS[idx]) + ";" +
            "window.__dshVoicePinyin = (m && (m.default || m.pinyin || m)) || null;" +
            "window.__dshVoicePinyinOk = true;";
          let blobUrl = null;
          try {
            blobUrl = URL.createObjectURL(
              new Blob([shell], { type: "text/javascript" })
            );
          } catch (_) {
            // 环境不支持 blob：退回内联模块文本（旧行为，仅超时兜底）
            s.textContent = shell;
          }
          if (blobUrl) s.src = blobUrl;
          let settled = false;
          const timeout = setTimeout(() => {
            s.remove();
            if (blobUrl) URL.revokeObjectURL(blobUrl);
            if (!settled) { settled = true; tryUrl(idx + 1); }
          }, 15000);
          const done = () => {
            clearTimeout(timeout);
            if (settled) return;
            settled = true;
            const p = window.__dshVoicePinyin;
            if (blobUrl) URL.revokeObjectURL(blobUrl);
            if (typeof p === "function") {
              pinyinLib = p;
              resolve(true);
            } else {
              s.remove();
              tryUrl(idx + 1);
            }
          };
          s.onload = done;
          s.onerror = () => {
            clearTimeout(timeout);
            if (settled) return;
            settled = true;
            if (blobUrl) URL.revokeObjectURL(blobUrl);
            s.remove();
            tryUrl(idx + 1);
          };
          (document.head || document.documentElement).appendChild(s);
        };
        tryUrl(0);
      });
      const pending = pinyinLoading;
      pending.then(
        () => { if (pinyinLoading === pending) pinyinLoading = null; },
        () => { if (pinyinLoading === pending) pinyinLoading = null; }
      );
      return pending;
    }

    /** 内置拼音兜底表（char → 无声调拼音）：
     *  覆盖默认唤醒词「小鲸」全部同音/近音字 + 全部口述命令词 + 高频口述辅助字。
     *  外部 pinyin 库不可用或遇表外字时，fuzzyWakeMatch / parseCommand L2
     *  仍能对默认场景做近音容错；表外字导致整体拼音缺失时安全返回 null（字面匹配）。 */
    const PINYIN_FALLBACK = {
      小:"xiao", 鲸:"jing", 金:"jin", 晶:"jing", 京:"jing", 静:"jing", 经:"jing",
      境:"jing", 敬:"jing", 劲:"jing", 菁:"jing", 睛:"jing", 津:"jin", 进:"jin",
      近:"jin", 晋:"jin", 巾:"jin", 井:"jing", 景:"jing", 谨:"jin", 锦:"jin",
      瑾:"jin", 尽:"jin", 径:"jing", 警:"jing", 秀:"xiu", 儿:"er", 姐:"jie",
      历:"li", 执:"zhi", 直:"zhi", 行:"xing", 删:"shan", 除:"chu", 上:"shang",
      一:"yi", 句:"ju", 掉:"diao", 最:"zui", 后:"hou", 清:"qing", 空:"kong",
      草:"cao", 稿:"gao", 换:"huan", 另:"ling", 起:"qi", 发:"fa", 送:"song",
      消:"xiao", 息:"xi", 停:"ting", 止:"zhi", 别:"bie", 读:"du", 了:"le",
      朗:"lang", 念:"nian", 遍:"bian", 监:"jian", 听:"ting", 关:"guan", 闭:"bi",
      终:"zhong", 中:"zhong", 回:"hui", 答:"da", 新:"xin", 建:"jian", 会:"hui",
      话:"hua", 对:"dui", 帮:"bang", 我:"wo", 写:"xie", 代:"dai", 码:"ma",
      你:"ni", 好:"hao", 天:"tian", 气:"qi", 怎:"zen", 么:"me", 样:"yang",
      今:"jin", 想:"xiang", 请:"qing", 问:"wen", 开:"kai", 灯:"deng", 录:"lu",
      音:"yin", 随:"sui", 便:"bian", 说:"shuo", 快:"kuai", 速:"su", 等:"deng",
      // 命令同音容错常见 ASR 误写字
      宋:"song", 孔:"kong", 遗:"yi", 亭:"ting", 址:"zhi", 堵:"du", 指:"zhi", 汇:"hui",
    };

    /** 文本 → 无声调拼音数组。优先 pinyin@2（window.pinyin / pinyinLib）；
     *  库不可用或该字不在库内时回退内置兜底表；仍缺字则整体返回 null（字面匹配）。 */
    function toPinyinList(text) {
      if (!text) return null;
      const p = (window && window.pinyin) || pinyinLib;
      if (p) {
        try {
          const s = p(text, { style: p.STYLE_NORMAL });
          if (typeof s === "string") {
            const list = s.trim().split(/\s+/).filter(Boolean);
            if (list.length === [...text].length) return list;
          }
        } catch (_) {}
      }
      const chars = [...text];
      const out = new Array(chars.length);
      for (let i = 0; i < chars.length; i++) {
        const py = PINYIN_FALLBACK[chars[i]];
        if (!py) return null; // 表外字：整体放弃近音匹配（宁漏勿错）
        out[i] = py;
      }
      return out;
    }

    /**
     * 拼音近音弱命中（L2）：
     * 唤醒词拼音与识别文本开头逐字对齐，允许恰好 1 个字不同，
     * 且该字声母必须相同（覆盖「秀经/小鲸」「小姐/小鲸」这类 ASR 误写），
     * 对任意自定义唤醒词通用（无需硬编码）。
     * 返回 { rest, via:"pinyin" } 或 null；字面已命中时返回 null（交给 L1）。
     */
    function fuzzyWakeMatch(text) {
      const cleaned = text.replace(/^[嗯啊呃那个然后。，、\s]+/, "").trim();
      const compact = cleaned.replace(/\s+/g, "");
      if (!compact) return null;
      for (const alias of WAKE_ALIASES) {
        if (compact.startsWith(alias)) return null; // L1 已覆盖，避免重复判定
        const wp = toPinyinList(alias);
        if (!wp || wp.length < 1) continue;
        const head = compact.slice(0, wp.length + 1);
        const tp = toPinyinList(head);
        if (!tp || tp.length < wp.length) continue;
        const len = wp.length;
        let diffs = 0;
        let badIndex = -1;
        let ok = true;
        for (let i = 0; i < len; i++) {
          if (tp[i] === wp[i]) continue;
          diffs++;
          badIndex = i;
          if (diffs > 1) { ok = false; break; }
        }
        if (!ok) continue;
        // 恰好 1 字近音：要求该字声母相同（首字母即声母，如 秀/小、姐/鲸）
        if (diffs === 1) {
          const ti = toPinyinList(compact[badIndex]);
          const ai = toPinyinList(alias[badIndex]);
          if (!ti || !ai || !ti[0] || !ai[0] || ti[0].charAt(0) !== ai[0].charAt(0)) continue;
        }
        const rest = compact
          .slice(len)
          .replace(/^[，,。．！!?？；;：:\s]+/, "")
          .trim();
        return { rest, via: "pinyin" };
      }
      return null;
    }
    // 唤醒后无任何最终识别结果，超过该时长自动回待命（避免误识别残留）
    let IDLE_TIMEOUT_MS = 30000;
    // 识别失败后的自动重启间隔
    const RESTART_DELAY_MS = 300;
    // 是否在唤醒后用语音播报问候（设置页可改）
    let GREETING_TTS = true;

    // ---- sherpa-onnx wasm 本地识别（替代 Web Speech，离线、国内可用）----
    // asrEngine: 'auto'（优先本地 wasm，失败自动回退 Web Speech）
    //          | 'web-speech'（始终用浏览器自带识别）
    //          | 'sherpa'（始终用本地 wasm，不加载成功则报错）
    let ASR_ENGINE = "auto";
    // 输入增益（sherpa 引擎生效）：放大过小的说话声，静音块不放大避免噪声抬升。
    // 设置页"输入音量"可调 1~4 倍，默认 1.5。
    let INPUT_GAIN = 1.5;
    // 解码质量："fast"=greedy_search（默认，稳定）| "accurate"=modified_beam_search（可选）
    // 实测 14M int8 小模型无外部 LM 时，beam 搜索（beam16）在模糊/低音音频上会
    // 陷入局部重复循环（"小金秀金小金同学…"式幻觉堆叠），故默认回退 greedy_search。
    let DECODE_MODE = "fast";
    // 热词加权分数（sherpa 引擎生效）：唤醒词/命令词命中加成。
    // 不宜过高：分数过高会诱发模型在普通口述中反复输出热词（幻觉/污染）。
    let HOTWORD_SCORE = 5;
    // blank 惩罚：抑制模型吞字/空白输出；0=关闭。
    // 实测：14M int8 模型设置 >0 会在静音段持续吐"小金"类高频词（blank 被压后
    // 模型偏好继续吐字），导致 trailing_silence 永远达不到端点阈值，循环直到
    // min_utterance_length 强制端点。必须保持 0（0.5.4 可用基线）。
    let BLANK_PENALTY = 0;
    // wasm / 模型资源基础 URL。启动时自动按顺序探测首个可达源：
    // 1) jsDelivr CDN（默认主源，encoder 走 gzip 以满足 ≤20MB 限制）
    // 2) Gitee 镜像（国内更快、无大小限制，需在 gitee.com 导入本仓库）
    // 3) ghproxy 代理（GitHub raw 加速）
    // 4) GitHub raw（国内常超时，兜底）
    // 也可在浏览器控制台设置 window.DSH_VOICE_BASE = "https://…" 强制指定。
    let SHERPA_BASE = null;
    const SHERPA_BASE_CANDIDATES = [
      "https://cdn.jsdelivr.net/gh/supersyh-sss/dsh-voice-assistant@main/assets/",
      "https://gitee.com/supersyh-sss/dsh-voice-assistant/raw/master/assets/",
      "https://ghproxy.net/https://raw.githubusercontent.com/supersyh-sss/dsh-voice-assistant/main/assets/",
      "https://raw.githubusercontent.com/supersyh-sss/dsh-voice-assistant/main/assets/",
    ];
    // 注入 MEMFS 的模型文件：[C 侧目标路径, 资源相对路径]
    const SHERPA_FILES = [
      // encoder 20.6MB 超过 jsDelivr 20MB 限制，故上传 gzip 版（约 9MB），
      // 客户端用浏览器原生 DecompressionStream 解压后注入。
      ["encoder.onnx", "models/encoder-epoch-99-avg-1.int8.onnx.gz"],
      ["decoder.onnx", "models/decoder-epoch-99-avg-1.int8.onnx"],
      ["joiner.onnx", "models/joiner-epoch-99-avg-1.int8.onnx"],
      ["tokens.txt", "models/tokens.txt"],
    ];

    // ---- 版本与更新（设置页「检查更新」）----
    // PLUGIN_VERSION 需与 package.json 的 version 字段保持一致
    const PLUGIN_VERSION = "0.5.9";
    const PLUGIN_REPO = "supersyh-sss/dsh-voice-assistant";
    const PLUGIN_HOME = "https://github.com/" + PLUGIN_REPO;
    // 更新检查走 jsDelivr（国内可达 + 带 CORS），读取 main 分支最新 package.json 的版本号
    const PLUGIN_VERSION_URL =
      "https://cdn.jsdelivr.net/gh/" + PLUGIN_REPO + "@main/package.json";
    const PLUGIN_RELEASES_URL = PLUGIN_HOME + "/releases";
    const PLUGIN_UPDATE_COMMAND = "dsh plugin --profile web update dsh-voice-assistant";

    // 口述编辑命令表：命中即执行、不入框（F24）
    // 命令统一以「执行」为前缀：正文口述（发送/清空/删除/换行等）几乎不可能
    // 以「执行」整句开头，从根上消除短命令误触；同音容错（直行→执行）继续生效。
    const COMMANDS = [
      { type: "delete-last", aliases: ["执行删除上一句", "执行删掉上一句", "执行删除最后一句", "执行删掉"] },
      { type: "clear", aliases: ["执行清空", "执行清空草稿"] },
      { type: "newline", aliases: ["执行换行", "执行另起一行"] },
      { type: "send", aliases: ["执行发送", "执行发送消息"] },
      { type: "stop-speaking", aliases: ["执行停止朗读", "执行别读了"] },
      { type: "read-aloud", aliases: ["执行朗读", "执行读一下", "执行念一遍"] },
      { type: "stop", aliases: ["执行停止监听", "执行关闭监听"] },
      { type: "cancel-turn", aliases: ["执行终止回答", "执行停止回答"] },
      { type: "new-session", aliases: ["执行新开会话", "执行新建会话", "执行新对话"] },
    ];
    // 命令词后允许的语气后缀
    const COMMAND_PARTICLE = /^(吧|啊|呀|呗|了|哈|嘛|哦|嗯)*$/;

    /** 构建 sherpa 热词（空格分隔文本 + UTF-8 字节数）：主唤醒词 + 口述命令词。
     *  识别器会为这些短语加权，显著提升唤醒与命令的命中率（F28）。
     *  注意：只注入主唤醒词，不注入同音/近音别名——同音容错由拼音层
     *  （extractWake / fuzzyWakeMatch）负责。大量单音节同音短词进入热词表后，
     *  模型在普通口述中会反复输出它们（热词污染/幻觉），听写质量断崖式下降。 */
    function buildHotwords() {
      const words = new Set();
      (WAKE_WORDS || []).forEach((w) => { if (w) words.add(w); });
      COMMANDS.forEach((cmd) => (cmd.aliases || []).forEach((a) => { if (a) words.add(a); }));
      words.add("执行"); // 口述命令统一前缀，增强命令命中率
      const text = Array.from(words).join(" ");
      const bytes = typeof TextEncoder !== "undefined"
        ? new TextEncoder().encode(text).length
        : text.length;
      return { text, bytes };
    }

    /* ================================================================
     * 设置（设置页 + 运行时配置同步）
     * ================================================================ */

    const VOICE_NS = "voice-assistant";
    const EMPTY_SETTINGS = Object.freeze({});
    let settingsScope = null;          // 由 apply() 绑定（dsh-client-ui-settings）
    let settingsValue = EMPTY_SETTINGS; // 最近一次解析后的设置快照
    let subscribeSettings = () => () => {};
    let getSettingsSnapshot = () => EMPTY_SETTINGS;

    function readSettings() {
      if (!settingsScope) return EMPTY_SETTINGS;
      const snap = settingsScope.getSnapshot();
      if (snap && snap.status === "ready" && snap.value) return snap.value;
      return EMPTY_SETTINGS;
    }

    /** 将设置同步到运行时配置（唤醒词 / 问候 / 自动朗读 / 空闲超时） */
    function applySettings() {
      const v = readSettings();
      settingsValue = v;
      if (Array.isArray(v.wakeWords) && v.wakeWords.length) {
        // 展开为同音/近音别名集，避免自定义设置覆盖掉内置容错
        WAKE_WORDS = v.wakeWords.slice();
        WAKE_ALIASES = expandWakeAliases(v.wakeWords);
      } else {
        // 设置被清空/从未配置：同时重置别名集，避免残留上次自定义词的展开结果
        WAKE_WORDS = ["小鲸"];
        WAKE_ALIASES = expandWakeAliases(["小鲸"]);
      }
      WAKE_STRICT = v.wakeStrict !== false; // 默认严格（近音需二次确认）
      console.info(
        "[dsh-voice][diag] applySettings wakeWords=" +
        JSON.stringify(WAKE_ALIASES) +
        ", asrEngine=" + ASR_ENGINE
      );
      ASR_ENGINE =
        v.asrEngine === "web-speech" || v.asrEngine === "sherpa"
          ? v.asrEngine
          : "auto";
      const gainNum = Number(v.inputGain);
      INPUT_GAIN =
        Number.isFinite(gainNum) && gainNum >= 1 && gainNum <= 4 ? gainNum : 1.5;
      // 默认 fast（greedy_search，稳定）：仅当用户显式选了 "accurate" 才启用 beam search
      DECODE_MODE = v.decodeMode === "accurate" ? "accurate" : "fast";
      const hs = Number(v.hotwordScore);
      HOTWORD_SCORE =
        Number.isFinite(hs) && hs >= 1 && hs <= 10 ? hs : 5;
      const bp = Number(v.blankPenalty);
      BLANK_PENALTY =
        Number.isFinite(bp) && bp >= 0 && bp <= 3 ? bp : 0;
      // 设置页指定了资源服务器时，将其作为探测候选的首选
      if (typeof v.baseUrl === "string" && v.baseUrl.trim()) {
        const b = v.baseUrl.trim();
        if (b !== SHERPA_BASE && !SHERPA_BASE_CANDIDATES.includes(b)) {
          SHERPA_BASE_CANDIDATES.unshift(b);
        }
        if (!SHERPA_BASE) SHERPA_BASE = b;
        sherpaBasePromise = Promise.resolve(b);
      }
      GREETING_TTS = v.greetingEnabled !== false;
      IDLE_TIMEOUT_MS =
        typeof v.idleTimeoutMs === "number" && v.idleTimeoutMs >= 5000
          ? v.idleTimeoutMs
          : 30000;
      engine.autoRead = v.autoRead !== false;
      if (status === STATUS_STANDBY || status === STATUS_AWAKENED) {
        setStatus(
          status,
          status === STATUS_STANDBY
            ? `待命，说「${WAKE_ALIASES[0]}」唤醒`
            : "已唤醒，请讲"
        );
      }
      // 识别器已就绪时，检测会影响识别器实例的参数变化 → 防抖热重建，
      // 避免用户改了「解码质量 / 热词强度 / 吞字抑制 / 唤醒词」后必须重启插件才生效。
      if (sherpaState.ready && sherpaState.recognizer) {
        const cur = JSON.stringify(currentSherpaParams());
        if (cur !== sherpaState.paramSnapshot) scheduleSherpaRebuild();
      }
    }

    /* ================================================================
     * 全局状态 store（两个插槽组件共享）
     * ================================================================ */

    const STATUS_IDLE = "idle";         // 未启动
    const STATUS_STANDBY = "standby";   // 常开监听中（待命）
    const STATUS_AWAKENED = "awakened"; // 已唤醒（请讲 / 多轮入框中）
    const STATUS_TTS = "tts";           // 朗读中
    const STATUS_ERROR = "error";       // 错误
    const STATUS_LOADING = "loading";   // 正在下载/加载本地识别引擎

    let status = STATUS_IDLE;
    let hint = "";
    let snapshot = { status, hint };
    const listeners = new Set();

    function emit() {
      snapshot = { status, hint };
      listeners.forEach((fn) => {
        try { fn(); } catch (_) {}
      });
    }

    function setStatus(nextStatus, nextHint) {
      status = nextStatus;
      hint = nextHint || "";
      emit();
    }

    function subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    }

    function getSnapshot() { return snapshot; }

    const useSyncExternalStore =
      React.useSyncExternalStore ||
      function useSyncExternalStoreFallback(sub, get) {
        const [value, setValue] = React.useState(get);
        React.useEffect(() => {
          const id = window.setInterval(() => setValue(get()), 200);
          return () => window.clearInterval(id);
        }, [sub, get]);
        return value;
      };

    /* ================================================================
     * 引擎（常开监听 + 手动听写双 recognizer）
     * ================================================================ */

    const engine = {
      recognizer: null,        // 常开监听（continuous）
      manualRecognizer: null,  // 手动听写（single-shot）
      manualActive: false,     // 手动听写进行中（供 UI 波形动效）
      stopped: true,           // 整体是否已停止（卸载/用户停止）
      userStopped: false,      // 用户是否主动停止（主动停止后不再自动恢复）
      networkRetries: 0,       // network 错误的连续重试计数（防死循环）
      suppressRestart: false,  // 暂停期间禁止 onend 自动重启
      preparing: false,        // 本地识别引擎下载/加载中（防止重复启动）
      restartTimer: null,
      voice: null,
      lastFinalAt: 0,          // 唤醒后最近一次最终结果时间
      lastWeakWakeAt: 0,       // 最近一次拼音近音弱命中时间（二次确认窗口）
      weakWakeSegment: -1,     // 弱命中所属句段（跨段才计「再说一遍」）
      wakeConsumedSegment: -1, // 已由部分结果唤醒的句段（同段防重复）
      interimWoke: false,      // 当前句已由实时部分结果唤醒/执行命令
      interimWokeAt: 0,        // 部分结果唤醒时间戳（2s 内消费，防跨句残留）
      commandConsumedText: "", // 部分结果已执行的命令文本（最终结果去重）
      commandSegment: -1,      // 已执行命令的句段
      idleTimer: null,         // 唤醒后无语音回待命计时器
      lastReadSeq: null,       // 已朗读到的 assistant 节点 seq
      autoRead: true,          // 回复后自动朗读
      currentDraft: "",        // 输入框草稿镜像（由组件 useInput 同步）
      inputActions: null,      // 由组件注入
      sessionId: null,         // 由组件注入
    };

    let latestNodes = [];      // 最新会话节点缓存（供朗读命令读取）

    function isBrowserSupported() {
      const needSR = !useSherpaEngine(); // sherpa 引擎不需要 Web Speech API
      return (
        typeof window !== "undefined" &&
        (!needSR || !!(window.SpeechRecognition || window.webkitSpeechRecognition)) &&
        !!window.speechSynthesis
      );
    }

    /* ---------------- TTS（speechSynthesis 兜底引擎） ---------------- */

    function findChineseFemaleVoice() {
      if (typeof window === "undefined" || !window.speechSynthesis) return null;
      const voices = window.speechSynthesis.getVoices();
      const zhVoices = voices.filter((v) => v.lang && v.lang.startsWith("zh"));
      const female = zhVoices.find((v) =>
        /female|女|xiaoxiao|xiaoyi|xiaochen|yunyang|yunxi/i.test(v.name)
      );
      return female || zhVoices[0] || voices[0] || null;
    }

    function ensureVoices(timeoutMs = 1500) {
      return new Promise((resolve) => {
        if (typeof window === "undefined" || !window.speechSynthesis) {
          resolve([]);
          return;
        }
        const synth = window.speechSynthesis;
        const voices = synth.getVoices();
        if (voices.length > 0) {
          resolve(voices);
          return;
        }
        let done = false;
        const handler = () => {
          if (done) return;
          done = true;
          synth.removeEventListener("voiceschanged", handler);
          resolve(synth.getVoices());
        };
        synth.addEventListener("voiceschanged", handler);
        setTimeout(() => {
          if (done) return;
          done = true;
          synth.removeEventListener("voiceschanged", handler);
          resolve(synth.getVoices());
        }, timeoutMs);
      });
    }

    async function getVoice() {
      await ensureVoices();
      return findChineseFemaleVoice();
    }

    function stopSpeaking() {
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    }

    /**
     * 播报一段文本。朗读前暂停常开识别（避免 TTS 声被识别进草稿），
     * 播完后若插件仍处于激活态则恢复监听。
     * @param {string} text
     * @param {{ onEnd?: () => void }} hooks
     */
    /** 长文本按句分段（Chrome speechSynthesis 对单段长文本约 15s 截断，需分段排队播放） */
    function splitSegments(text, maxLen) {
      const cap = maxLen || 160;
      const sentences = text
        .split(/(?<=[。！？；!?;…])\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!sentences.length) return [];
      const parts = [];
      let cur = "";
      for (const s of sentences) {
        if (cur && (cur + s).length > cap) {
          parts.push(cur);
          cur = s;
        } else {
          cur += s;
        }
      }
      if (cur) parts.push(cur);
      // 无标点的超长段按硬上限切分兜底
      return parts.flatMap((p) =>
        p.length <= cap ? [p] : p.match(new RegExp(".{1," + cap + "}", "g")) || [p]
      );
    }

    function speak(text, hooks) {
      if (!text || typeof window === "undefined" || !window.speechSynthesis) {
        if (hooks && hooks.onEnd) hooks.onEnd();
        resumeStandbyIfActive();
        return;
      }
      let finishTimer = null;
      const clearTimer = () => {
        if (finishTimer) {
          clearTimeout(finishTimer);
          finishTimer = null;
        }
      };
      const finish = () => {
        clearTimer();
        if (hooks && hooks.onEnd) hooks.onEnd();
        resumeStandbyIfActive();
      };
      const doSpeak = (v) => {
        pauseRecognizer();
        const segments = splitSegments(text);
        if (!segments.length) {
          finish();
          return;
        }
        // 兜底：部分浏览器/无声环境下 onend 可能不触发，超时后强制恢复监听，
        // 避免识别器被永久暂停导致「说唤醒词没反应」。
        // 按 350ms/字估算（中文语速约 3 字/秒）：宁可多等也别在 TTS 未播完时
        // 提前恢复监听——否则扬声器里的朗读声会被识别器当成用户语音误入草稿。
        finishTimer = setTimeout(finish, Math.max(10000, text.length * 350) + 2000);
        const synth = window.speechSynthesis;
        const playNext = () => {
          const seg = segments.shift();
          if (!seg) {
            finish();
            return;
          }
          const utter = new SpeechSynthesisUtterance(seg);
          utter.lang = "zh-CN";
          if (v) utter.voice = v;
          utter.rate = 1.05;
          utter.pitch = 1.0;
          utter.onend = () => {
            // Chrome 连续 speak 偶发丢段，pause/resume 重置其内部状态
            try { synth.pause(); synth.resume(); } catch (_) {}
            playNext();
          };
          utter.onerror = (e) => {
            // 用户主动停止（interrupted/canceled）→ 结束；单段失败 → 跳过继续
            if (e && (e.error === "interrupted" || e.error === "canceled")) {
              finish();
            } else {
              playNext();
            }
          };
          try {
            synth.speak(utter);
          } catch (_) {
            finish();
          }
        };
        playNext();
      };
      if (engine.voice) {
        doSpeak(engine.voice);
        return;
      }
      getVoice().then((v) => {
        if (v) engine.voice = v;
        doSpeak(v);
      }).catch(finish);
    }

    /* ---------------- sherpa-onnx wasm 本地 ASR 引擎（F26） ---------------- */

    const sherpaState = {
      ready: false,       // wasm + 模型就绪
      loading: null,      // 加载 Promise（防止并发重复加载）
      Module: null,       // Emscripten Module
      recognizer: null,   // OnlineRecognizer 实例
      error: null,
      progress: { fileIndex: 0, fileCount: SHERPA_FILES.length, percent: 0 },
      paramSnapshot: null,  // 最近一次创建识别器时使用的参数快照（用于检测变更）
      rebuildTimer: null,   // 识别器热重建防抖计时器
    };

    /** 组装识别器参数（解码质量 / 热词 / 吞字抑制），创建与热重建共用，避免配置漂移 */
    function buildSherpaRecognizerConfig() {
      const hotwords = buildHotwords();
      const accurate = DECODE_MODE === "accurate";
      return {
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: {
          transducer: {
            encoder: "./encoder.onnx",
            decoder: "./decoder.onnx",
            joiner: "./joiner.onnx",
          },
          tokens: "./tokens.txt",
          numThreads: 1,
          provider: "cpu",
          debug: 1,
          modelType: "",
          modelingUnit: "cjkchar",
          bpeVocab: "",
        },
        decodingMethod: accurate ? "modified_beam_search" : "greedy_search",
        maxActivePaths: accurate ? 16 : 4,  // beam 越宽越准（wasm 单线程仍可实时）
        enableEndpoint: true,
        rule1MinTrailingSilence: 1.6,   // 纯静音段清理
        rule2MinTrailingSilence: 1.0,   // 有内容句的结尾判定（稍放宽，减少整句被过早切碎）
        rule3MinUtteranceLength: 20,    // 超长句强制切分
        hotwordsBuf: hotwords.text,
        hotwordsBufSize: hotwords.bytes,
        hotwordsScore: HOTWORD_SCORE,   // 热词加权：唤醒/命令更易命中
        blankPenalty: BLANK_PENALTY,    // 抑制吞字/空白输出
        ctcFstDecoderConfig: { graph: "", maxActive: 3000 },
        ruleFsts: "",
        ruleFars: "",
      };
    }

    /** 当前识别器参数快照：任一值变化即需要重建识别器才能生效 */
    function currentSherpaParams() {
      return {
        decodeMode: DECODE_MODE,
        hotwordScore: HOTWORD_SCORE,
        blankPenalty: BLANK_PENALTY,
        hotwordsText: buildHotwords().text,
      };
    }

    /** 按最新参数安全重建在线识别器：
     *  先停止当前监听（避免旧 stream 引用被释放的识别器）→ free 旧实例 →
     *  按新参数创建 → 若原本处于监听状态则自动恢复待命。
     *  wasm/模型未就绪时无需重建，下次 loadSherpaRuntime 自然使用最新参数。 */
    async function rebuildSherpaRecognizer() {
      const M = sherpaState.Module;
      if (!M || !sherpaState.recognizer) return;
      const E = engine;
      const wasActive =
        status === STATUS_STANDBY || status === STATUS_AWAKENED;
      E.suppressRestart = true; // 防止 stop 触发 onend 的自动续听，与下方恢复逻辑竞态
      stopRecognizer();
      if (E.manualRecognizer) {
        try { E.manualRecognizer.stop(); } catch (_) {}
        E.manualRecognizer = null;
      }
      try { sherpaState.recognizer.free(); } catch (_) {}
      sherpaState.recognizer = null;
      try {
        sherpaState.recognizer = window.createOnlineRecognizer(
          M, buildSherpaRecognizerConfig()
        );
        sherpaState.paramSnapshot = JSON.stringify(currentSherpaParams());
        console.info("[dsh-voice] 识别器已按新参数重建（解码/热词/吞字设置已生效）");
      } catch (err) {
        console.warn(
          "[dsh-voice] 识别器重建失败:",
          (err && err.message) || err
        );
      }
      if (wasActive && !E.stopped) resumeStandbyIfActive();
    }

    /** 防抖触发识别器重建：设置滑块连续拖动时合并为一次，避免频繁重建 */
    function scheduleSherpaRebuild() {
      if (sherpaState.rebuildTimer) clearTimeout(sherpaState.rebuildTimer);
      sherpaState.rebuildTimer = setTimeout(() => {
        sherpaState.rebuildTimer = null;
        rebuildSherpaRecognizer();
      }, 600);
    }

    function sherpaUrl(rel) {
      return (SHERPA_BASE || SHERPA_BASE_CANDIDATES[0]) + rel;
    }

    let sherpaBasePromise = null;
    /** 自动探测首个可达的资源服务器（HEAD 探测，命中后缓存到 localStorage） */
    function detectSherpaBase() {
      if (!sherpaBasePromise) {
        sherpaBasePromise = (async () => {
          const hasLS = typeof localStorage !== "undefined";
          try {
            if (typeof window !== "undefined" && window.DSH_VOICE_BASE) {
              return String(window.DSH_VOICE_BASE);
            }
            if (hasLS && localStorage.getItem("dsh_voice_base")) {
              return localStorage.getItem("dsh_voice_base");
            }
          } catch (_) {}
          // 探针用最大的 encoder（gzip 版 ~18MB）：jsDelivr 对 >20MB 文件会 403，
          // 用它可避免误命中无法承载全部资源的源
          const probe = "models/encoder-epoch-99-avg-1.int8.onnx.gz";
          for (const base of SHERPA_BASE_CANDIDATES) {
            try {
              const ctrl =
                typeof AbortController !== "undefined" ? new AbortController() : null;
              const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
              const r = await fetch(base + probe, {
                method: "HEAD",
                signal: ctrl ? ctrl.signal : undefined,
              });
              if (timer) clearTimeout(timer);
              if (r.ok) {
                try { localStorage.setItem("dsh_voice_base", base); } catch (_) {}
                return base;
              }
            } catch (_) {}
          }
          // 全部不可达：返回首个候选，让具体下载环节报错更清晰
          return SHERPA_BASE_CANDIDATES[0] || "";
        })();
      }
      return sherpaBasePromise;
    }

    /** 流式下载二进制资源；onProgress(loadedBytes, totalBytes) 用于展示下载进度。60s 超时防挂起 */
    async function fetchBinary(url, onProgress) {
      const ctrl =
        typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 60000) : null;
      try {
        const r = await fetch(url, { signal: ctrl ? ctrl.signal : undefined });
        if (!r.ok) throw new Error("下载失败 HTTP " + r.status + "：" + url);
        const total = Number(r.headers.get("content-length")) || 0;
        const readBody = async () => {
          if (!r.body) {
            const buf = await r.arrayBuffer();
            if (onProgress && total) onProgress(total, total);
            return new Uint8Array(buf);
          }
          const reader = r.body.getReader();
          const chunks = [];
          let loaded = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            loaded += value.byteLength;
            if (onProgress) onProgress(loaded, total);
          }
          const all = new Uint8Array(loaded);
          let off = 0;
          for (const c of chunks) {
            all.set(c, off);
            off += c.byteLength;
          }
          return all;
        };
        const buf = await readBody();
        if (url.endsWith(".gz")) {
          // 浏览器原生 gzip 解压（Chrome/Edge 80+）
          try {
            if (typeof DecompressionStream === "undefined") {
              throw new Error("当前浏览器不支持 DecompressionStream");
            }
            const stream = new Blob([buf])
              .stream()
              .pipeThrough(new DecompressionStream("gzip"));
            return new Uint8Array(await new Response(stream).arrayBuffer());
          } catch (err) {
            throw new Error("gzip 解压失败（浏览器需支持 DecompressionStream）：" + url);
          }
        }
        return buf;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    /** 动态加载外部脚本（Promise 化，60s 超时防挂起） */
    function loadScript(src) {
      return new Promise((resolve, reject) => {
        let timer = null;
        const cleanup = () => {
          if (timer) clearTimeout(timer);
          timer = null;
          s.onload = null;
          s.onerror = null;
        };
        const s = document.createElement("script");
        timer = setTimeout(() => {
          cleanup();
          reject(new Error("加载脚本超时：" + src));
        }, 60000);
        s.src = src;
        s.onload = () => { cleanup(); resolve(); };
        s.onerror = () => { cleanup(); reject(new Error("加载脚本失败：" + src)); };
        (document.head || document.documentElement).appendChild(s);
      });
    }

    /**
     * 预加载 sherpa 运行时：wasm 胶水 → C API 封装 → 下载模型注入 MEMFS
     * → 创建在线识别器。重复调用复用同一个 Promise。
     */
    function loadSherpaRuntime() {
      if (sherpaState.ready) return Promise.resolve();
      if (sherpaState.loading) return sherpaState.loading;
      sherpaState.loading = (async () => {
        // 0. 自动探测可达的资源服务器（支持 window.DSH_VOICE_BASE 手动覆盖）
        SHERPA_BASE = await detectSherpaBase();
        // 1. wasm 胶水（内部实例化 wasm；默认加载 patched 版，跳过 .data）
        await loadScript(sherpaUrl("sherpa-onnx-wasm-main-asr.patched.js"));
        // 2. C API 封装
        await loadScript(sherpaUrl("sherpa-onnx-asr.js"));
        // 3. 等待运行时初始化完成
        await new Promise((resolve, reject) => {
          const M = window.Module;
          if (M && M.calledRun) return resolve();
          let waited = 0;
          const timer = setInterval(() => {
            waited += 100;
            if (window.Module && window.Module.calledRun) {
              clearInterval(timer);
              resolve();
            } else if (waited > 90000) {
              clearInterval(timer);
              reject(new Error("sherpa wasm 初始化超时"));
            }
          }, 100);
        });
        const M = window.Module;
        sherpaState.Module = M;
        // 4. 下载并注入模型到 MEMFS（C 侧默认路径 ./encoder.onnx 等）
        //    先并发 HEAD 统计各文件大小，用于计算整体下载进度（首次使用显示「正在下载」）
        const sizes = await Promise.all(
          SHERPA_FILES.map(async ([, src]) => {
            try {
              const h = await fetch(sherpaUrl(src), { method: "HEAD" });
              return h.ok ? Number(h.headers.get("content-length")) || 0 : 0;
            } catch (_) {
              return 0;
            }
          })
        );
        const totalBytes = sizes.reduce((a, b) => a + b, 0) || 1;
        let doneBytes = 0;
        let lastPct = -1;
        let lastTick = 0;
        for (let i = 0; i < SHERPA_FILES.length; i++) {
          const [dst, src] = SHERPA_FILES[i];
          const buf = await fetchBinary(sherpaUrl(src), (loaded, fileTotal) => {
            const size = sizes[i] || fileTotal || 1;
            const percent = Math.min(
              100,
              Math.round(((doneBytes + Math.min(loaded, size)) / totalBytes) * 100)
            );
            // 节流：每 150ms / 每 1% 才更新一次状态，避免频繁重渲染
            if (percent !== lastPct && (percent === 100 || Date.now() - lastTick >= 150)) {
              lastPct = percent;
              lastTick = Date.now();
              sherpaState.progress = {
                fileIndex: i + 1,
                fileCount: SHERPA_FILES.length,
                percent,
              };
              setStatus(
                STATUS_LOADING,
                "正在下载语音模型 (" + (i + 1) + "/" + SHERPA_FILES.length + ") " + percent + "%"
              );
            }
          });
          doneBytes += sizes[i] || buf.byteLength || 0;
          M.FS_createDataFile("/", dst, new Uint8Array(buf), true, true);
        }
        sherpaState.progress = {
          fileIndex: SHERPA_FILES.length,
          fileCount: SHERPA_FILES.length,
          percent: 100,
        };
        // 5. 创建在线识别器：显式传入完整配置。
        //    热词加权唤醒词/命令词（hotwordsBuf + hotwordsScore）；收紧端点判定，
        //    说完话更快出最终结果。此前仅传 Module，端点参数并未生效。
        //    配置统一由 buildSherpaRecognizerConfig() 组装，创建与热重建共用。
        sherpaState.recognizer = window.createOnlineRecognizer(
          M, buildSherpaRecognizerConfig()
        );
        sherpaState.paramSnapshot = JSON.stringify(currentSherpaParams());
        sherpaState.ready = true;
        return true;
      })().catch((err) => {
        sherpaState.loading = null;
        sherpaState.error = err;
        throw err;
      });
      return sherpaState.loading;
    }

    /** 当前是否应使用 sherpa 引擎 */
    function useSherpaEngine() {
      if (ASR_ENGINE === "web-speech") return false;
      if (ASR_ENGINE === "sherpa") return true;
      // auto：优先本地 wasm（国内 Chrome 的 Web Speech 常因 Google 服务不可达而失败）；
      // 加载失败后记住失败，本会话内回退 Web Speech，避免每次启动都重新下载
      return !sherpaState.error;
    }

    /** 构造 SpeechRecognition 兼容的结果事件（现有 handleResult 可直接消费） */
    function sherpaResultEvent(transcript, isFinal) {
      return {
        resultIndex: 0,
        results: [
          {
            isFinal: !!isFinal,
            length: 1,
            0: { transcript },
          },
        ],
      };
    }

    /** 解码流中可解部分；检测到 endpoint 时产出最终结果并进入下一句 */
    let sherpaLastPartial = "";
    function sherpaPump(rec) {
      const recognizer = sherpaState.recognizer;
      if (!recognizer || !rec.stream) return;
      let guard = 0;
      while (rec.stream && recognizer.isReady(rec.stream) && guard++ < 40) {
        recognizer.decode(rec.stream);
      }
      // 实时部分结果：不等 endpoint，即时唤醒/执行命令（提速核心）
      try {
        const r = recognizer.getResult(rec.stream);
        const t = (r && r.text || "").trim();
        if (t && t !== sherpaLastPartial) {
          sherpaLastPartial = t;
          console.info("[dsh-voice][diag] 解码部分结果: " + t);
          if (rec.oninterim) {
            try { rec.oninterim(t, rec.segmentId || 0); } catch (_) {}
            // 部分结果处理可能触发唤醒→TTS→识别器被停止，立即退出避免操作已释放的流
            if (!rec.stream) return;
          }
        }
      } catch (_) {}
      if (rec.stream && recognizer.isEndpoint(rec.stream)) {
        try {
          const r = recognizer.getResult(rec.stream);
          const text = (r && r.text || "").trim();
          console.info("[dsh-voice][diag] endpoint 命中, 最终文本: '" + text + "'");
          if (text && rec.onresult) {
            rec.onresult(sherpaResultEvent(text, true));
          }
        } catch (_) {
          // 解析异常不中断音频处理循环
        }
        try { recognizer.reset(rec.stream); } catch (_) {}
        rec.segmentId = (rec.segmentId || 0) + 1; // 进入新句段
        sherpaLastPartial = "";                    // 清空跨句残留，避免误匹配
      }
    }

    /**
     * 创建 sherpa 识别器：接口对齐 SpeechRecognition（start/stop/事件属性），
     * 用 getUserMedia + ScriptProcessor 采集 16k 音频，分块喂入流式解码。
     */
    function createSherpaRecognizer(opts) {
      const rec = {
        lang: opts.lang || ASR_LANG,
        continuous: !!opts.continuous,
        interimResults: true,
        onresult: null,
        onend: null,
        onerror: null,
        oninterim: null,      // 实时部分结果回调（不等 endpoint，提速用）
        segmentId: 0,         // 当前句段序号（endpoint 后自增）
        started: false,
        aborted: false,       // 启动中途被 stop()：进行中的 async start 应自我清理
        ctx: null,
        source: null,
        processor: null,
        stream: null,
        _mediaStream: null,
        samples: new Float32Array(0),
        noiseFloor: 0.002, // 环境噪声底估计（自适应静音门限的基线）
      };

      const feed = () => {
        const step = 4800; // 0.3s @16k
        while (rec.samples.length >= step) {
          rec.stream.acceptWaveform(16000, rec.samples.subarray(0, step));
          rec.samples = rec.samples.slice(step);
          sherpaPump(rec);
        }
      };

      rec.start = async () => {
        if (rec.started) return;
        try {
          await loadSherpaRuntime();
          // 模型加载期间可能已被 stop()/替换（async 启动孤儿识别器防护）
          if (rec.aborted || engine.recognizer !== rec) return;
          rec.stream = sherpaState.recognizer.createStream();
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          const ctx = new AudioCtx({ sampleRate: 16000 });
          console.info(
            "[dsh-voice][diag] AudioContext sampleRate=" + ctx.sampleRate +
            ", state=" + ctx.state
          );
          // 显式启用浏览器底层降噪/回声消除/自动增益，改善小声与嘈杂环境识别
          const mediaStream = await navigator.mediaDevices
            .getUserMedia({
              audio: {
                autoGainControl: true,
                noiseSuppression: true,
                echoCancellation: true,
              },
            })
            .catch(() => navigator.mediaDevices.getUserMedia({ audio: true }));
          // 等待麦克风授权期间可能已被停用：立即释放资源退出
          if (rec.aborted || engine.recognizer !== rec) {
            try { if (rec.stream) rec.stream.free(); } catch (_) {}
            rec.stream = null;
            try { mediaStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
            try { ctx.close(); } catch (_) {}
            return;
          }
          rec._mediaStream = mediaStream;
          // 显式 resume：Chrome 下 getUserMedia 授权通常会让 AudioContext 自动运行，
          // 但部分浏览器/自动播放策略下上下文仍为 suspended，显式调用更可靠
          try { await ctx.resume(); } catch (_) {}
          if (rec.aborted || engine.recognizer !== rec) {
            try { if (rec.stream) rec.stream.free(); } catch (_) {}
            rec.stream = null;
            try { mediaStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
            try { ctx.close(); } catch (_) {}
            return;
          }
          const source = ctx.createMediaStreamSource(mediaStream);
          /** 音频预处理：静音抑制 + 自动增益（AGC）。
           *  1) 整块 RMS 低于阈值（≈ -50dBFS）视为环境底噪，直接丢弃不进识别器，
           *     减少「嗯/啊」类噪声误识别与干扰；
           *  2) 语音块按目标电平动态增益（小声放大、大声不动），并以 tanh 软限幅
           *     防削波，稳定不同麦克风/距离的识别效果。 */
          const processAudio = (samples) => {
            if (!samples || !samples.length) return null;
            let sum = 0;
            for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
            const rms = Math.sqrt(sum / samples.length);
            // 自适应噪声底（EMA）：安静块让底噪快速回落，语音块缓慢抬升。
            // 静音门限随环境噪声浮动——安静环境更灵敏（能捕捉更小声），
            // 嘈杂环境自动抬高门限，避免环境底噪被当成语音放大进识别器。
            if (rms < rec.noiseFloor) {
              rec.noiseFloor = rec.noiseFloor * 0.9 + rms * 0.1;
            } else {
              rec.noiseFloor = rec.noiseFloor * 0.995 + rms * 0.005;
            }
            const silenceThr = Math.min(
              Math.max(rec.noiseFloor * 2.5 + 0.0012, 0.0018),
              0.012
            );
            if (rms < silenceThr) return null;
            // AGC：目标 RMS ≈ -15dBFS(0.18)，增益夹在 1x~12x；再叠加用户输入增益。
            // 增益上限 12x：小声音量麦克风也能正常识别，静音块仍被丢弃避免噪声抬升。
            const target = 0.18;
            let g = INPUT_GAIN *
              Math.min(Math.max(target / rms, 1), 12) / 1.5;
            if (g > 1.0001) {
              for (let i = 0; i < samples.length; i++) {
                const y = samples[i] * g;
                samples[i] = Math.abs(y) <= 1 ? y : Math.tanh(y);
              }
            }
            return samples;
          };

          let levelSum = 0;
          let levelCount = 0;
          const onPcm = (input) => {
            if (!rec.started) return;
            // 输入电平诊断：每 2s 输出一次 RMS，判断麦克风是否拾音/是否被约束静音
            for (let i = 0; i < input.length; i++) levelSum += input[i] * input[i];
            levelCount += input.length;
            if (levelCount >= 32000) {
              const rms = Math.sqrt(levelSum / levelCount);
              levelSum = 0;
              levelCount = 0;
              const dB = 20 * Math.log10(rms || 1e-9);
              console.info(
                "[dsh-voice] 输入电平 RMS=" + rms.toFixed(4) +
                " (" + dB.toFixed(1) + "dBFS)" +
                (rms < 0.002 ? "（静音）" : "")
              );
              // 说话时电平仍过低 → 提示调大系统麦克风音量/靠近麦克风
              if (dB < -45 && rms >= 0.002) {
                console.warn(
                  "[dsh-voice] 检测到语音但电平偏低（" + dB.toFixed(1) +
                  "dBFS）。若识别不准，请在系统设置调大麦克风音量，或靠近麦克风说话"
                );
              }
            }
            const processed = processAudio(input);
            if (!processed) return; // 静音块丢弃，不进识别器
            const merged = new Float32Array(rec.samples.length + processed.length);
            merged.set(rec.samples);
            merged.set(processed, rec.samples.length);
            rec.samples = merged;
            feed();
          };
          let processor;
          // 高通滤波：滤除 80Hz 以下低频环境噪声（风扇/空调/桌面振动），保留语音频段
          const hp = ctx.createBiquadFilter();
          hp.type = "highpass";
          hp.frequency.value = 80;
          hp.Q.value = 0.707; // 巴特沃斯特性，平滑过渡
          try {
            // 优先 AudioWorkletNode：消除 ScriptProcessorNode 弃用警告
            const workletSrc =
              "class DshPcmP extends AudioWorkletProcessor{" +
              "process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true;}" +
              "}registerProcessor('dsh-pcm-p',DshPcmP);";
            const url = URL.createObjectURL(
              new Blob([workletSrc], { type: "application/javascript" })
            );
            await ctx.audioWorklet.addModule(url);
            URL.revokeObjectURL(url);
            // AudioWorklet 注册期间同样可能已被停用
            if (rec.aborted || engine.recognizer !== rec) {
              try { if (rec.stream) rec.stream.free(); } catch (_) {}
              rec.stream = null;
              try { mediaStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
              try { ctx.close(); } catch (_) {}
              return;
            }
            processor = new AudioWorkletNode(ctx, "dsh-pcm-p");
            processor.port.onmessage = (e) => onPcm(e.data);
            source.connect(hp);
            hp.connect(processor);
            processor.connect(ctx.destination);
          } catch (_) {
            // 兼容回退：ScriptProcessorNode（已弃用，但所有主流浏览器仍可用）
            processor = ctx.createScriptProcessor(4096, 1, 1);
            processor.onaudioprocess = (e) =>
              onPcm(e.inputBuffer.getChannelData(0));
            source.connect(hp);
            hp.connect(processor);
            processor.connect(ctx.destination);
          }
          rec.ctx = ctx;
          rec.source = source;
          rec.processor = processor;
          rec.started = true;
          console.info("[dsh-voice][diag] sherpa recognizer started");
        } catch (err) {
          if (rec.aborted) return; // 已被停用：不触发回退/错误上报
          console.warn("[dsh-voice] sherpa 引擎启动失败:", err);
          sherpaState.error = err;
          if (ASR_ENGINE === "auto") {
            // auto 模式：回退到浏览器自带识别
            const fallback = createWebSpeechRecognizer(opts);
            rec._fallback = fallback;
            if (rec.onresult) fallback.onresult = rec.onresult;
            if (rec.onend) fallback.onend = rec.onend;
            if (rec.onerror) fallback.onerror = rec.onerror;
            try { fallback.start(); } catch (_) {
              // 回退引擎也无法启动：明确上报，避免上层无 onend/onerror 静默卡死
              if (rec.onerror) rec.onerror({ error: "audio-capture" });
              if (rec.onend) rec.onend();
            }
            return;
          }
          const msg = (err && err.message) || String(err);
          const hint = /下载失败|加载脚本失败|Failed to fetch|network|超时/i.test(msg)
            ? "本地识别资源加载失败：请确认 assets 已上传到 GitHub（或设置 window.DSH_VOICE_BASE 指向可用资源服务器），详见 README 部署说明"
            : msg;
          if (rec.onerror) rec.onerror({ error: hint });
          if (rec.onend) rec.onend();
        }
      };

      rec.stop = () => {
        if (rec._fallback) {
          try { rec._fallback.stop(); } catch (_) {}
          return;
        }
        if (!rec.started) {
          // async start() 尚未完成：标记 aborted，让进行中的启动流程自我清理退出
          rec.aborted = true;
          if (rec.onend) rec.onend();
          return;
        }
        rec.started = false;
        try { if (rec.processor) rec.processor.disconnect(); } catch (_) {}
        try { if (rec.source) rec.source.disconnect(); } catch (_) {}
        try { if (rec.ctx) rec.ctx.close(); } catch (_) {}
        try {
          if (rec._mediaStream) rec._mediaStream.getTracks().forEach((t) => t.stop());
        } catch (_) {}
        // 处理残余音频（不足一个块也整体喂入后解码，拿最终结果）
        try {
          const recognizer = sherpaState.recognizer;
          if (recognizer && rec.stream) {
            if (rec.samples.length > 0) {
              rec.stream.acceptWaveform(16000, rec.samples);
              rec.samples = new Float32Array(0);
            }
            let guard = 0;
            while (recognizer.isReady(rec.stream) && guard++ < 60) {
              recognizer.decode(rec.stream);
            }
            const r = recognizer.getResult(rec.stream);
            const text = (r && r.text || "").trim();
            if (text && rec.onresult) rec.onresult(sherpaResultEvent(text, true));
            try { rec.stream.free(); } catch (_) {}
            rec.stream = null;
          }
        } catch (_) {}
        if (rec.onend) rec.onend();
      };

      return rec;
    }

    /* ---------------- 识别器管理 ---------------- */

    function createWebSpeechRecognizer(opts) {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      const rec = new SR();
      rec.lang = opts.lang || ASR_LANG;
      rec.continuous = !!opts.continuous;
      rec.interimResults = true;
      return rec;
    }

    function createRecognizer(opts) {
      if (useSherpaEngine()) return createSherpaRecognizer(opts);
      return createWebSpeechRecognizer(opts);
    }

    /** 启动常开监听（免手模式）。已有监听则忽略。 */
    async function startStandby() {
      const E = engine;
      if (E.stopped || !isBrowserSupported()) return;
      if (E.recognizer) return;
      console.info(
        "[dsh-voice][diag] startStandby, preparing=" + E.preparing +
        ", ready=" + sherpaState.ready +
        ", from=" + (new Error().stack || "").split("\n").slice(2, 4).join(" | ")
      );
      E.suppressRestart = false;

      // 本地识别引擎未就绪：先下载模型（首次使用显示「正在下载」），
      // 下载完成后再创建识别器进入监听，避免无声回退到国内不可用的 Web Speech。
      if (useSherpaEngine() && !sherpaState.ready) {
        if (E.preparing) return; // 加载期间防重入
        E.preparing = true;
        setStatus(
          STATUS_LOADING,
          sherpaState.loading ? "正在加载本地识别引擎…" : "正在下载语音模型 0%"
        );
        try {
          await loadSherpaRuntime();
        } catch (err) {
          E.preparing = false;
          console.warn(
            "[dsh-voice] 本地识别引擎加载失败，已切换浏览器识别:",
            (err && err.message) || err
          );
          if (ASR_ENGINE === "sherpa") {
            const msg = (err && err.message) || String(err);
            setStatus(
              STATUS_ERROR,
              /下载失败|加载脚本失败|Failed to fetch|network|超时/i.test(msg)
                ? "本地识别引擎加载失败：请确认 assets 已上传到 GitHub（或设置 window.DSH_VOICE_BASE），详见 README 部署说明"
                : msg
            );
            return;
          }
          // auto：sherpaState.error 已记录，下方 useSherpaEngine() 将回退到 Web Speech
        }
        E.preparing = false;
        if (E.stopped || E.userStopped) return;
      }
      if (E.stopped) return;

      let rec;
      try {
        rec = createRecognizer({ continuous: true });
      } catch (err) {
        // sherpa 回退失败且浏览器无 Web Speech（如 Firefox）时：
        // 构造可能抛错，必须捕获，避免冒泡使插件崩溃
        console.warn("[dsh-voice] 无法创建识别器:", err);
        setStatus(STATUS_ERROR, "当前浏览器不支持语音识别，请使用 Chrome/Edge");
        return;
      }
      E.recognizer = rec;
      let finalBuffer = "";
      let webSegmentId = 0; // web-speech 句段计数（部分结果防抖/二次确认）

      const handleResult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const r = event.results[i];
          if (r.isFinal) {
            // 成功识别出最终结果说明识别服务已连通，重置 network 重试计数
            E.networkRetries = 0;
            finalBuffer += r[0].transcript;
            webSegmentId++; // 进入新句段
          } else if (r[0] && r[0].transcript) {
            // 实时部分结果：即时唤醒/命令，不等最终结果（web-speech 同样生效）
            if (rec.oninterim) {
              try { rec.oninterim(r[0].transcript, webSegmentId); } catch (_) {}
            }
          }
        }
        const finalText = finalBuffer.trim();
        finalBuffer = "";
        console.info(
          "[dsh-voice][diag] handleResult finalText='" + finalText +
          "', status=" + status
        );
        if (finalText) handleUtterance(finalText);
      };

      rec.onresult = handleResult;
      rec.oninterim = handleInterim;
      rec.onend = () => {
        if (E.recognizer === rec) E.recognizer = null;
        console.info(
          "[dsh-voice][diag] recognizer onend, suppress=" + E.suppressRestart +
          ", stopped=" + E.stopped + ", status=" + status +
          ", from=" + (new Error().stack || "").split("\n").slice(2, 4).join(" | ")
        );
        if (E.suppressRestart) return;
        if (E.stopped) return;
        // 常开监听：自动续听（F9），仅在免手激活态下重启
        if (status === STATUS_STANDBY || status === STATUS_AWAKENED) {
          E.restartTimer = setTimeout(() => {
            if (E.stopped || E.suppressRestart) return;
            if (status === STATUS_STANDBY || status === STATUS_AWAKENED) {
              startStandby();
            }
          }, RESTART_DELAY_MS);
        }
      };
      rec.onerror = (event) => {
        if (E.recognizer === rec) E.recognizer = null;
        console.info(
          "[dsh-voice][diag] recognizer onerror=" + event.error +
          ", from=" + (new Error().stack || "").split("\n").slice(2, 4).join(" | ")
        );
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          console.warn("[dsh-voice] 麦克风权限被拒绝（error=" + event.error + "）");
          setStatus(STATUS_ERROR, "麦克风权限被拒绝，请允许麦克风访问后重试");
          return;
        }
        if (event.error === "audio-capture") {
          console.warn("[dsh-voice] 未检测到麦克风（error=" + event.error + "）");
          setStatus(STATUS_ERROR, "未检测到麦克风，请检查设备后重试");
          return;
        }
        if (event.error === "network") {
          // 识别服务不可达：国内 Chrome 连不上 Google 语音服务时典型报错。
          // 不无限重启刷屏；最多自动重试 2 次，仍失败则提示用户换浏览器/检查网络。
          E.networkRetries = (E.networkRetries || 0) + 1;
          console.warn(
            "[dsh-voice] 语音识别服务不可达（network），第 " + E.networkRetries + " 次"
          );
          if (E.networkRetries >= 3) {
            setStatus(
              STATUS_ERROR,
              "语音识别服务连接失败：Chrome 需访问 Google 服务，建议改用 Edge 或开启代理后重试"
            );
            return;
          }
          setStatus(STATUS_ERROR, "语音识别服务连接失败，正在自动重试…");
          E.restartTimer = setTimeout(() => {
            if (E.stopped || E.suppressRestart) return;
            engine.stopped = false;
            startStandby();
          }, 5000);
          return;
        }
        if (event.error) console.warn("[dsh-voice] 识别错误:", event.error);
        // aborted / no-speech / network / language-not-supported 等：一律静默重启续听。
        // 不能对 aborted 直接 return——部分浏览器 abort 后 onend 不再触发，
        // 会导致识别器永久静默、说唤醒词毫无反应。
        if (status === STATUS_STANDBY || status === STATUS_AWAKENED) {
          E.restartTimer = setTimeout(() => {
            if (E.stopped || E.suppressRestart) return;
            if (status === STATUS_STANDBY || status === STATUS_AWAKENED) {
              startStandby();
            }
          }, RESTART_DELAY_MS);
        }
      };

      try {
        rec.start();
        console.info("[dsh-voice] 常开监听已启动（连续识别）");
        // 唤醒态下重启监听时保持唤醒状态，避免状态回退
        if (status === STATUS_AWAKENED) {
          setStatus(STATUS_AWAKENED, "已唤醒，请讲");
        } else {
          setStatus(STATUS_STANDBY, `待命，说「${WAKE_ALIASES[0]}」唤醒`);
        }
      } catch (err) {
        console.warn("[dsh-voice] 常开监听启动失败:", err);
        setStatus(STATUS_ERROR, String((err && err.message) || err));
      }
    }

    /** 停止并清空当前常开监听 */
    function stopRecognizer() {
      const E = engine;
      console.info(
        "[dsh-voice][diag] stopRecognizer" +
        ", from=" + (new Error().stack || "").split("\n").slice(2, 4).join(" | ")
      );
      if (E.restartTimer) {
        clearTimeout(E.restartTimer);
        E.restartTimer = null;
      }
      if (E.recognizer) {
        try { E.recognizer.stop(); } catch (_) {}
        E.recognizer = null;
      }
    }

    /** 暂停监听（TTS 播报期间），onend 不再自动重启 */
    function pauseRecognizer() {
      const E = engine;
      E.suppressRestart = true;
      stopRecognizer();
    }

    /** 恢复监听：若插件处于激活态（standby/awakened/loading）则重启 */
    function resumeStandbyIfActive() {
      const E = engine;
      if (E.stopped) return;
      E.suppressRestart = false;
      if (
        status === STATUS_STANDBY ||
        status === STATUS_AWAKENED ||
        status === STATUS_LOADING
      ) {
        startStandby();
      }
    }

    /* ---------------- 唤醒词 / 命令解析 ---------------- */

    /** 从句子开头提取唤醒词；返回 { rest } 或 null（F2） */
    function extractWake(text) {
      const cleaned = text.replace(/^[嗯啊呃那个然后。，、\s]+/, "").trim();
      // 中文 ASR 偶发在字间插入空格（如「小 鲸」），压缩后匹配更稳
      const compact = cleaned.replace(/\s+/g, "");
      for (const alias of WAKE_ALIASES) {
        if (compact.startsWith(alias)) {
          const rest = compact
            .slice(alias.length)
            .replace(/^[，,。．！!?？；;：:\s]+/, "")
            .trim();
          return { rest };
        }
      }
      return null;
    }

    /**
     * 口述命令解析：整句命中，或「命令词 + 纯语气后缀」（F24）。
     * 所有命令以「执行」开头——正文中的「发送/清空/删除」等词不再触发。
     * 未命中时尝试同音容错：命令词逐字同音（ASR 同音字混淆，如 执行发送→直行发宋），
     * 尾部仅允许语气后缀。命令不可逆，不做近音容错——宁漏勿错，保证绝对准确。
     */
    function parseCommand(text) {
      const t = text.trim();
      if (!t) return null;
      // L1 字面匹配（原文或纯语气后缀）
      for (const cmd of COMMANDS) {
        for (const alias of cmd.aliases) {
          if (t === alias) return cmd;
          if (t.startsWith(alias)) {
            const rest = t.slice(alias.length);
            if (rest && COMMAND_PARTICLE.test(rest)) return cmd;
          }
        }
      }
      // L2 同音容错：拼音逐字对齐，仅取最长别名命中（短别名不抢占长命令）
      const compact = t.replace(/\s+/g, "");
      const compactPinyin = toPinyinList(compact);
      let best = null;
      let bestLen = 0;
      if (compactPinyin) {
        for (const cmd of COMMANDS) {
          for (const alias of cmd.aliases) {
            if (alias.length <= bestLen) continue;
            const ap = toPinyinList(alias);
            if (!ap || ap.length < 1 || compactPinyin.length < ap.length) continue;
            let ok = true;
            for (let i = 0; i < ap.length; i++) {
              if (compactPinyin[i] !== ap[i]) { ok = false; break; }
            }
            if (!ok) continue;
            const rest = compact.slice(ap.length);
            if (rest && !COMMAND_PARTICLE.test(rest)) continue;
            best = cmd;
            bestLen = alias.length;
          }
        }
      }
      return best;
    }

    /* ---------------- 指令执行 ---------------- */

    function appendToDraft(text) {
      const E = engine;
      if (!E.inputActions || typeof E.inputActions.setDraft !== "function") return;
      const prev = E.currentDraft || "";
      let next;
      if (text === "\n") {
        next = prev.endsWith("\n") ? prev : prev + "\n";
      } else {
        const sep = prev && !prev.endsWith("\n") && !prev.endsWith(" ") ? " " : "";
        next = prev + sep + text;
      }
      E.currentDraft = next;
      E.inputActions.setDraft(next);
    }

    function deleteLastSentence() {
      const E = engine;
      const draft = E.currentDraft || "";
      // 优先按句子边界（标点/换行）切分；整段无标点且由空格拼接时（典型语音
      // 多轮入框），退化为按空格块切分，保证"执行删除上一句"只删最后一句语音。
      const hasBoundary = /[。！？；!?;]|\n/.test(draft);
      const parts = draft
        .split(hasBoundary ? /(?<=[。！？；!?;])\s*|\n+/ : /\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length <= 1) {
        E.currentDraft = "";
        E.inputActions.setDraft("");
        setStatus(STATUS_AWAKENED, "草稿已清空");
        return;
      }
      parts.pop();
      E.currentDraft = parts.join(" ");
      E.inputActions.setDraft(E.currentDraft);
      setStatus(STATUS_AWAKENED, "已删除上一句");
    }

    /** 执行口述命令，返回是否已消费 */
    function executeCommand(cmd) {
      const E = engine;
      switch (cmd.type) {
        case "delete-last":
          deleteLastSentence();
          return true;
        case "clear":
          E.currentDraft = "";
          E.inputActions.setDraft("");
          setStatus(STATUS_AWAKENED, "草稿已清空");
          return true;
        case "newline":
          appendToDraft("\n");
          setStatus(STATUS_AWAKENED, "已换行");
          return true;
        case "send":
          if (E.inputActions && typeof E.inputActions.submit === "function") {
            E.inputActions.submit();
          }
          return true;
        case "stop-speaking":
          stopSpeaking();
          setStatus(STATUS_STANDBY, `待命，说「${WAKE_ALIASES[0]}」唤醒`);
          return true;
        case "read-aloud": {
          const text = findLastAssistantText();
          if (text) {
            setStatus(STATUS_TTS, "播报回复中…");
            speak(text, {});
          } else {
            setStatus(STATUS_AWAKENED, "暂无回复可朗读");
          }
          return true;
        }
        case "stop":
          teardown({ user: true });
          setStatus(STATUS_IDLE);
          return true;
        case "cancel-turn": {
          const ops = E.sessionOps;
          if (ops && typeof ops.cancelTurn === "function") {
            Promise.resolve(ops.cancelTurn())
              .then((ok) => {
                if (ok) setStatus(STATUS_AWAKENED, "已终止回答");
                else setStatus(STATUS_ERROR, "终止回答失败：当前没有进行中的回答");
              })
              .catch(() => setStatus(STATUS_ERROR, "终止回答失败"));
          } else {
            setStatus(STATUS_ERROR, "当前环境不支持终止回答");
          }
          return true;
        }
        case "new-session": {
          const ops = E.sessionOps;
          if (ops && typeof ops.newSession === "function") {
            Promise.resolve(ops.newSession())
              .then((ok) => {
                if (ok) setStatus(STATUS_STANDBY, `已新开会话，说「${WAKE_ALIASES[0]}」继续`);
                else setStatus(STATUS_ERROR, "新开会话失败，请手动操作");
              })
              .catch(() => setStatus(STATUS_ERROR, "新开会话失败，请手动操作"));
          } else {
            setStatus(STATUS_ERROR, "当前环境不支持新开会话");
          }
          return true;
        }
        default:
          return false;
      }
    }

    /** 在会话中查找最后一条 assistant 文本（供朗读命令使用） */
    function findLastAssistantText() {
      const nodes = latestNodes || [];
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (n && n.kind === "assistant") {
          const text = (n.blocks || [])
            .filter((b) => b && b.kind === "text")
            .map((b) => b.text || "")
            .join("\n")
            .trim();
          if (text) return text;
        }
      }
      return "";
    }

    /** 情景问候文案（F26：按时段问候 + 设置页模板） */
    function greetingText() {
      const custom = getSettingsSnapshot().greeting;
      const tpl =
        typeof custom === "string" && custom.trim() ? custom.trim() : "我在，请讲";
      const h = new Date().getHours();
      const period =
        h >= 5 && h < 12 ? "早上好" : h >= 12 && h < 18 ? "下午好" : "晚上好";
      // 模板含 {时段} 占位符时直接替换；否则前缀时段问候
      if (tpl.includes("{时段}")) return tpl.split("{时段}").join(period);
      if (/^[，,。．！!?？；;：:\s]*$/.test(tpl)) return period + tpl;
      return period + "，" + tpl;
    }

    /** 刷新唤醒后的空闲超时 */
    function refreshIdleTimer() {
      const E = engine;
      if (E.idleTimer) clearTimeout(E.idleTimer);
      E.idleTimer = setTimeout(() => {
        if (status === STATUS_AWAKENED) {
          setStatus(STATUS_STANDBY, `待命，说「${WAKE_ALIASES[0]}」唤醒`);
        }
      }, IDLE_TIMEOUT_MS);
    }

    /** 唤醒流程：问候 + 状态切换 + 空闲超时（F2/F3） */
    function handleWake(rest) {
      const E = engine;
      console.info("[dsh-voice][diag] handleWake rest='" + rest + "'");
      if (status === STATUS_TTS) {
        stopSpeaking();
      }
      E.lastFinalAt = Date.now();
      setStatus(STATUS_AWAKENED, "已唤醒，请讲");
      refreshIdleTimer();

      if (GREETING_TTS) {
        // 问候期间暂停识别，避免问候声误识别；播完恢复
        speak(greetingText(), {});
      }

      if (rest) {
        appendToDraft(rest);
      }
    }

    /** 最终结果是否等于「部分结果已执行的命令」或其语气后缀变体 */
    function isSameCommand(text, consumed) {
      if (!consumed) return false;
      if (text === consumed) return true;
      if (text.startsWith(consumed)) {
        return COMMAND_PARTICLE.test(text.slice(consumed.length));
      }
      return false;
    }

    /**
     * 实时部分结果处理（提速核心：不等 endpoint）：
     * 待命   → 唤醒词命中立即唤醒（strong 直接；weak 需跨句段二次确认）
     * 已唤醒 → 短命令词即时执行，最终结果通过 commandConsumedText 去重
     */
    function handleInterim(text, segmentId) {
      const E = engine;
      const trimmed = (text || "").trim();
      if (!trimmed) return;
      const wakeMatch = extractWake(trimmed);
      const weakMatch = wakeMatch ? null : fuzzyWakeMatch(trimmed);

      if (wakeMatch) {
        if (E.wakeConsumedSegment !== segmentId) {
          E.wakeConsumedSegment = segmentId;
          E.interimWoke = true;
          E.interimWokeAt = Date.now();
          handleWake(wakeMatch.rest);
        }
        return;
      }

      if (weakMatch) {
        const now = Date.now();
        const last = E.lastWeakWakeAt || 0;
        const isNewSegment = (E.weakWakeSegment || -1) !== segmentId;
        if (!WAKE_STRICT || (last > 0 && now - last < 3000 && isNewSegment)) {
          if (E.wakeConsumedSegment !== segmentId) {
            E.wakeConsumedSegment = segmentId;
            E.interimWoke = true;
            E.interimWokeAt = Date.now();
            E.lastWeakWakeAt = 0;
            handleWake(weakMatch.rest);
          }
          return;
        }
        if (isNewSegment) {
          E.lastWeakWakeAt = now;
          E.weakWakeSegment = segmentId;
          setStatus(
            STATUS_STANDBY,
            "是「" + (WAKE_WORDS[0] || "唤醒词") + "」吗？请再说一遍确认"
          );
        }
        return;
      }

      // 已唤醒：短命令即时执行（同句段只执行一次）
      if (status === STATUS_AWAKENED) {
        if (E.commandSegment !== segmentId) {
          const cmd = parseCommand(trimmed);
          if (cmd && executeCommand(cmd)) {
            E.commandSegment = segmentId;
            E.commandConsumedText = trimmed;
          }
        }
      }
    }

    /** 一段最终识别文本的处理入口（常开监听回调） */
    function handleUtterance(text) {
      const E = engine;
      const trimmed = text.trim();
      if (!trimmed) return;
      const wakeMatch = extractWake(trimmed);
      const weakMatch = wakeMatch ? null : fuzzyWakeMatch(trimmed);
      console.info(
        "[dsh-voice][diag] handleUtterance text='" + trimmed +
        "', status=" + status +
        ", wakeMatch=" + (wakeMatch ? JSON.stringify(wakeMatch) : "null") +
        ", weakMatch=" + (weakMatch ? JSON.stringify(weakMatch) : "null") +
        ", aliases=" + JSON.stringify(WAKE_ALIASES)
      );

      // 去重：本句已由实时部分结果唤醒/执行命令，最终结果不重复动作。
      // 时间窗 2s：识别器若被 TTS 暂停、最终结果被吞，标记不残留到下一句。
      const interimValid =
        E.interimWoke && Date.now() - E.interimWokeAt < 2000;
      if (E.interimWoke) E.interimWoke = false; // 无论是否消费都清除
      if (interimValid) {
        if (status === STATUS_AWAKENED) {
          // 唤醒词与指令同句（如「小鲸帮我写代码」）：rest 补入框
          const rest = wakeMatch && wakeMatch.rest;
          if (rest) {
            E.lastFinalAt = Date.now();
            appendToDraft(rest);
            setStatus(STATUS_AWAKENED, "已识别，可继续说");
            refreshIdleTimer();
          }
          if (isSameCommand(trimmed, E.commandConsumedText)) {
            E.commandConsumedText = "";
          }
        }
        return;
      }

      // 已唤醒：口述命令优先（不入框）
      if (status === STATUS_AWAKENED) {
        if (isSameCommand(trimmed, E.commandConsumedText)) {
          E.commandConsumedText = "";
          return;
        }
        const cmd = parseCommand(trimmed);
        if (cmd && executeCommand(cmd)) return;
      }

      // 唤醒词检测（常开监听时始终有效）：L1 字面/同音强命中
      if (wakeMatch) {
        handleWake(wakeMatch.rest);
        return;
      }

      // L2 拼音近音弱命中：严格模式下 3s 内需二次确认才唤醒，防误唤醒
      if (weakMatch) {
        const now = Date.now();
        const last = E.lastWeakWakeAt || 0;
        if (!WAKE_STRICT || (last > 0 && now - last < 3000)) {
          E.lastWeakWakeAt = 0;
          handleWake(weakMatch.rest);
          return;
        }
        E.lastWeakWakeAt = now;
        setStatus(
          STATUS_STANDBY,
          "是「" + (WAKE_WORDS[0] || "唤醒词") + "」吗？请再说一遍确认"
        );
        return;
      }

      // 已唤醒：多轮免手连续入框（F4）
      if (status === STATUS_AWAKENED) {
        E.lastFinalAt = Date.now();
        appendToDraft(trimmed);
        setStatus(STATUS_AWAKENED, "已识别，可继续说");
        refreshIdleTimer();
      }
    }

    /** 完全停止（用户点击停止 / 会话切换 / 卸载） */
    function teardown(opts) {
      const E = engine;
      if (opts && opts.user) E.userStopped = true;
      E.stopped = true;
      E.suppressRestart = false;
      if (E.idleTimer) {
        clearTimeout(E.idleTimer);
        E.idleTimer = null;
      }
      stopSpeaking();
      stopRecognizer();
      stopManual();
      setStatus(STATUS_IDLE, "");
    }

    /* ---------------- 手动听写（F6/F7） ---------------- */

    function startManual() {
      const E = engine;
      if (E.manualActive) return; // 防重入（连点/多指）
      if (!isBrowserSupported()) {
        setStatus(STATUS_ERROR, "浏览器不支持语音识别或语音合成");
        return;
      }
      const prevStatus = status;
      // barge-in：朗读中按住说话 → 立即停止朗读
      if (status === STATUS_TTS) {
        stopSpeaking();
      }
      // 手动听写占用麦克风，先停常开监听
      pauseRecognizer();
      const rec = createRecognizer({ continuous: false });
      E.manualRecognizer = rec;
      E.manualActive = true;
      let finalBuffer = "";

      rec.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const r = event.results[i];
          if (r.isFinal) finalBuffer += r[0].transcript;
        }
      };
      rec.onend = () => {
        if (E.manualRecognizer === rec) E.manualRecognizer = null;
        E.manualActive = false;
        const text = finalBuffer.trim();
        if (text) appendToDraft(text);
        if (prevStatus === STATUS_IDLE) {
          setStatus(STATUS_IDLE, "");
        } else {
          resumeStandbyIfActive();
        }
      };
      rec.onerror = (event) => {
        if (E.manualRecognizer === rec) E.manualRecognizer = null;
        E.manualActive = false;
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          setStatus(STATUS_ERROR, "麦克风权限被拒绝，请允许麦克风访问后重试");
          return;
        }
        if (event.error === "audio-capture") {
          setStatus(STATUS_ERROR, "未检测到麦克风，请检查设备后重试");
          return;
        }
        if (event.error === "network") {
          setStatus(STATUS_ERROR, "语音识别服务连接失败（network），请换 Edge 或开代理");
          return;
        }
        if (prevStatus === STATUS_IDLE) {
          setStatus(STATUS_IDLE, "");
        } else {
          resumeStandbyIfActive();
        }
      };

      try {
        const started = rec.start();
        if (started && typeof started.then === "function") {
          // sherpa 引擎：start() 内部会等待模型下载完成，下载期间先展示进度
          if (useSherpaEngine() && !sherpaState.ready) {
            setStatus(STATUS_LOADING, "正在下载语音模型，稍后自动开始聆听…");
          }
          started
            .then(() => {
              if (E.manualActive) {
                setStatus(
                  status === STATUS_TTS ? STATUS_STANDBY : status,
                  "聆听中，松开结束"
                );
              }
            })
            .catch(() => {});
        } else {
          setStatus(status === STATUS_TTS ? STATUS_STANDBY : status, "聆听中，松开结束");
        }
      } catch (err) {
        setStatus(STATUS_ERROR, String((err && err.message) || err));
        if (prevStatus === STATUS_IDLE) {
          setStatus(STATUS_IDLE, "");
        } else {
          resumeStandbyIfActive();
        }
      }
    }

    function stopManual() {
      const E = engine;
      E.manualActive = false;
      if (E.manualRecognizer) {
        try { E.manualRecognizer.stop(); } catch (_) {}
        E.manualRecognizer = null;
      }
    }

    /* ================================================================
     * 科幻主题（霓虹能量 / 光环 / 扫描线 / 均衡器）
     * ================================================================ */

    const el = React.createElement;

    const VA_PALETTE = {
      [STATUS_IDLE]: { c: "#7b8aa8", c2: "#9fb0c8", glow: "rgba(123,138,168,.30)" },
      [STATUS_STANDBY]: { c: "#00e5ff", c2: "#7df5ff", glow: "rgba(0,229,255,.32)" },
      [STATUS_AWAKENED]: { c: "#4d7cff", c2: "#8faeff", glow: "rgba(77,124,255,.42)" },
      [STATUS_TTS]: { c: "#ff2ec4", c2: "#ff7fe0", glow: "rgba(255,46,196,.42)" },
      [STATUS_ERROR]: { c: "#ff4d5e", c2: "#ff8b96", glow: "rgba(255,77,94,.45)" },
      [STATUS_LOADING]: { c: "#ffb84d", c2: "#ffd98a", glow: "rgba(255,184,77,.42)" },
    };

    function vaPalette(s) {
      return VA_PALETTE[s] || VA_PALETTE[STATUS_IDLE];
    }

    const VA_THEME_CSS = `
      @keyframes dsh-va-pulse { 0%,100%{opacity:1;} 50%{opacity:.45;} }
      @keyframes dsh-va-ring { 0%{transform:scale(.55);opacity:.85;} 100%{transform:scale(2.5);opacity:0;} }
      @keyframes dsh-va-eq { 0%,100%{transform:scaleY(.25);} 50%{transform:scaleY(1);} }
      @keyframes dsh-va-sweep { 0%{left:-45%;} 100%{left:135%;} }
      @keyframes dsh-va-scan { 0%{transform:translateY(-50%);} 100%{transform:translateY(50%);} }
      @keyframes dsh-va-blink { 0%,100%{opacity:1;} 50%{opacity:.2;} }
      .dsh-va-core{position:relative;width:9px;height:9px;border-radius:50%;flex:none;
        background:var(--va-c);box-shadow:0 0 6px var(--va-c),0 0 14px var(--va-c),inset 0 0 3px #fff;
        animation:dsh-va-pulse 1.5s ease-in-out infinite;}
      .dsh-va-ring{position:absolute;inset:-2px;border-radius:50%;border:1px solid var(--va-c);
        animation:dsh-va-ring 1.9s cubic-bezier(.2,.6,.4,1) infinite;}
      .dsh-va-eq{display:inline-flex;align-items:flex-end;gap:2px;height:12px;flex:none;}
      .dsh-va-eq i{width:2px;height:12px;border-radius:1px;background:var(--va-c);
        transform-origin:bottom;animation:dsh-va-eq .8s ease-in-out infinite;box-shadow:0 0 5px var(--va-c);}
      .dsh-va-sweep{position:relative;overflow:hidden;}
      .dsh-va-sweep::after{content:"";position:absolute;top:0;bottom:0;left:-45%;width:38%;
        background:linear-gradient(90deg,transparent,rgba(255,255,255,.28),transparent);transform:skewX(-20deg);}
      .dsh-va-sweep:hover::after{animation:dsh-va-sweep 1.05s ease;}
      .dsh-va-scan{position:relative;overflow:hidden;}
      .dsh-va-scan::before{content:"";position:absolute;left:0;right:0;top:-60%;bottom:-60%;
        background:linear-gradient(180deg,transparent 0%,var(--va-glow) 50%,transparent 100%);
        animation:dsh-va-scan 3.2s linear infinite;pointer-events:none;}
      .dsh-va-blink{animation:dsh-va-blink 1s steps(2,start) infinite;}
      .dsh-va-input{background:rgba(0,229,255,.045);border:1px solid rgba(0,229,255,.28);border-radius:6px;
        color:inherit;transition:border-color 180ms ease, box-shadow 180ms ease;}
      .dsh-va-input:focus{outline:none;border-color:rgba(0,229,255,.75);
        box-shadow:0 0 8px rgba(0,229,255,.25), inset 0 0 4px rgba(0,229,255,.08);}
    `;

    let themeInjected = false;
    function injectTheme() {
      if (themeInjected || typeof document === "undefined") return;
      themeInjected = true;
      const style = document.createElement("style");
      style.id = "dsh-va-theme";
      style.textContent = VA_THEME_CSS;
      (document.head || document.documentElement).appendChild(style);
    }

    function MicIcon() {
      return React.createElement(
        "svg",
        {
          width: 16, height: 16, viewBox: "0 0 24 24",
          fill: "none", stroke: "currentColor", strokeWidth: 2,
          strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true",
        },
        React.createElement("path", { d: "M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3z" }),
        React.createElement("path", { d: "M19 10v1a7 7 0 0 1-14 0v-1" }),
        React.createElement("line", { x1: 12, y1: 19, x2: 12, y2: 22 })
      );
    }

    function StopIcon() {
      return React.createElement(
        "svg",
        {
          width: 16, height: 16, viewBox: "0 0 24 24",
          fill: "none", stroke: "currentColor", strokeWidth: 2,
          strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true",
        },
        React.createElement("rect", { x: 6, y: 6, width: 12, height: 12, rx: 2 })
      );
    }

    function EarIcon() {
      return React.createElement(
        "svg",
        {
          width: 16, height: 16, viewBox: "0 0 24 24",
          fill: "none", stroke: "currentColor", strokeWidth: 2,
          strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true",
        },
        React.createElement("path", { d: "M6 8a6 6 0 0 1 12 0c0 2.5-.5 4-2 6.5" }),
        React.createElement("path", { d: "M10 8a2 2 0 0 1 4 0c0 1-.5 1.5-1 2.5" }),
        React.createElement("path", { d: "M12 18v3" })
      );
    }

    function VolumeIcon() {
      return React.createElement(
        "svg",
        {
          width: 16, height: 16, viewBox: "0 0 24 24",
          fill: "none", stroke: "currentColor", strokeWidth: 2,
          strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true",
        },
        React.createElement("polygon", { points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5" }),
        React.createElement("path", { d: "M15.54 8.46a5 5 0 0 1 0 7.07" })
      );
    }

    /** 插槽统一初始化：注入 inputActions / sessionId / 会话监听 / 回复朗读 */
    function useAssistantKit(props) {
      const { inputActions, useInput, useSession, sessionId } = props;
      const E = engine;

      // 注入动作面（幂等）
      if (inputActions) E.inputActions = inputActions;

      // 镜像草稿（供追加式写入，不覆盖手工输入）
      const safeUseInput = typeof useInput === "function" ? useInput : () => "";
      const draft = safeUseInput((s) => s.draft);
      React.useEffect(() => { E.currentDraft = draft || ""; }, [draft]);

      // 会话切换清理：切换时停止识别/朗读，避免状态污染；
      // 非用户主动停止时切换后自动恢复监听（保持免手体验）
      React.useEffect(() => {
        if (sessionId == null) return;
        if (sessionId !== E.sessionId) {
          if (E.sessionId != null) {
            teardown();
            E.lastReadSeq = null; // 新会话：重置朗读游标，避免旧 seq 阻断新回复朗读
            if (!E.userStopped) {
              E.stopped = false;
              startStandby();
            }
          }
          E.sessionId = sessionId;
        }
      }, [sessionId]);

      // 订阅会话节点与 running，用于回复朗读（F19 初版，speechSynthesis）
      const safeUseSession = typeof useSession === "function" ? useSession : () => null;
      const running = safeUseSession((s) => s.running);
      const nodes = safeUseSession((s) => s.nodes);
      React.useEffect(() => { latestNodes = nodes || []; }, [nodes]);
      const prevRunningRef = React.useRef(false);

      React.useEffect(() => {
        const wasRunning = prevRunningRef.current;
        prevRunningRef.current = running;
        if (!E.autoRead) return;
        if (running || wasRunning) return; // 仅在回合刚结束时处理
        if (E.stopped) return;
        if (status !== STATUS_STANDBY && status !== STATUS_AWAKENED) return;
        const list = latestNodes || [];
        for (let i = list.length - 1; i >= 0; i--) {
          const n = list[i];
          if (n && n.kind === "assistant") {
            if (E.lastReadSeq != null && n.seq <= E.lastReadSeq) break;
            const text = (n.blocks || [])
              .filter((b) => b && b.kind === "text")
              .map((b) => b.text || "")
              .join("\n")
              .trim();
            if (text) {
              E.lastReadSeq = n.seq;
              setStatus(STATUS_TTS, "播报回复中…");
              speak(text, {
                onEnd: () => {
                  if (!E.stopped && status === STATUS_TTS) {
                    setStatus(STATUS_STANDBY, `待命，说「${WAKE_ALIASES[0]}」唤醒`);
                  }
                },
              });
            }
            break;
          }
        }
      }, [running, nodes]);

      // 挂载自检：apply 的自动启动可能被 StrictMode/HMR 卸载清理取消
      // （mount → cleanup teardown → 再 mount）。这里确保最终处于待命监听，
      // 除非用户主动停止（userStopped）。
      React.useEffect(() => {
        if (engine.userStopped) return;
        if (!isBrowserSupported()) return;
        if (engine.stopped) {
          engine.stopped = false;
          startStandby();
        }
      }, []);

      // 卸载清理
      React.useEffect(() => () => { teardown(); }, []);
    }

    /** 麦克风按钮（conversation.input.right）— 霓虹能量环 */
    function MicButton(props) {
      useSyncExternalStore(subscribe, getSnapshot);
      const { inputActions } = props || {};
      React.useEffect(() => {
        if (inputActions) engine.inputActions = inputActions;
      }, [inputActions]);
      React.useEffect(() => { injectTheme(); }, []);

      if (!isBrowserSupported()) {
        // 可见反馈：浏览器不支持时给出明确提示（原来返回空元素，用户以为插件没生效）
        return el("button", {
          type: "button",
          disabled: true,
          title: "当前浏览器不支持语音助手，请使用 Chrome 或 Edge",
          "aria-label": "当前浏览器不支持语音助手",
          style: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 28,
            height: 28,
            borderRadius: "50%",
            cursor: "not-allowed",
            color: "rgba(123,138,168,.55)",
            border: "1px dashed rgba(123,138,168,.35)",
            background: "transparent",
          },
        }, el(MicIcon));
      }

      const toggle = () => {
        if (status === STATUS_IDLE || status === STATUS_ERROR) {
          engine.userStopped = false;
          engine.stopped = false;
          engine.networkRetries = 0; // 手动重试：重置连续失败计数
          startStandby();
        } else if (status === STATUS_TTS) {
          // 朗读中点击：停止朗读并回待命
          stopSpeaking();
          setStatus(STATUS_STANDBY, `待命，说「${WAKE_ALIASES[0]}」唤醒`);
        } else {
          teardown({ user: true });
          setStatus(STATUS_IDLE);
        }
      };

      const active = status !== STATUS_IDLE && status !== STATUS_ERROR;
      const isTts = status === STATUS_TTS;
      const pal = vaPalette(status);

      const title =
        hint ||
        (status === STATUS_IDLE
          ? "点击启动语音助手"
          : status === STATUS_ERROR
          ? "语音助手出错，点击重试"
          : "点击停止");

      return el(
        "div",
        { style: { position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center" } },
        active
          ? el("span", {
              className: "dsh-va-ring",
              style: {
                "--va-c": pal.c,
                animationDuration: isTts ? "1.15s" : "1.9s",
              },
            })
          : null,
        el(
          "button",
          {
            type: "button",
            onClick: toggle,
            "aria-pressed": active,
            "aria-label": title,
            title,
            style: {
              position: "relative",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 28,
              height: 28,
              borderRadius: "50%",
              cursor: "pointer",
              color: pal.c,
              background: active ? "rgba(8,12,28,.55)" : "transparent",
              border: "1px solid " + (active ? pal.c + "99" : "rgba(123,138,168,.4)"),
              boxShadow: active
                ? "0 0 10px " + pal.glow + ", inset 0 0 6px " + pal.glow
                : "none",
              transition:
                "border-color 180ms ease, box-shadow 180ms ease, color 180ms ease, background 180ms ease",
            },
          },
          isTts
            ? el(StopIcon)
            : active
            ? el(EarIcon)
            : el(MicIcon)
        )
      );
    }

    /** 状态条 / 按住说话（conversation.composer.dock）— 科幻控制台 */
    function StatusBar(props) {
      useSyncExternalStore(subscribe, getSnapshot);
      useAssistantKit(props);
      React.useEffect(() => { injectTheme(); }, []);

      if (!isBrowserSupported()) {
        // 可见反馈：浏览器不支持时状态条显示提示（原来直接返回 null，用户无感知）
        return el(
          "div",
          {
            title: "语音识别/合成需要 Chrome 或 Edge",
            style: {
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12,
              color: "rgba(255,180,90,.95)",
              padding: "4px 10px",
              minHeight: 24,
              borderRadius: 999,
              border: "1px solid rgba(255,180,90,.4)",
              background: "linear-gradient(135deg, rgba(30,20,8,.9), rgba(46,26,8,.85))",
              fontFamily: "'Segoe UI', system-ui, sans-serif",
            },
          },
          "语音助手需 Chrome/Edge 浏览器"
        );
      }

      const isActive =
        status === STATUS_STANDBY ||
        status === STATUS_AWAKENED ||
        status === STATUS_TTS ||
        status === STATUS_LOADING;
      const pal = vaPalette(status);
      const listening = engine.manualActive;

      const statusText =
        status === STATUS_STANDBY
          ? "待命"
          : status === STATUS_AWAKENED
          ? "已唤醒"
          : status === STATUS_TTS
          ? "朗读中"
          : status === STATUS_LOADING
          ? "下载中"
          : status === STATUS_ERROR
          ? "出错"
          : "未启动";

      const startPress = (e) => {
        e.preventDefault();
        if (engine.stopped && status === STATUS_IDLE) {
          engine.userStopped = false;
          engine.stopped = false;
          engine.networkRetries = 0; // 手动重试：重置连续失败计数
          startStandby();
        }
        startManual();
      };
      const endPress = (e) => {
        e.preventDefault();
        stopManual();
      };

      const eqBars = [0, 1, 2, 3, 4, 5].map((i) =>
        el("i", {
          key: i,
          style: {
            animationDelay: (i * 0.09).toFixed(2) + "s",
            animationDuration: (0.62 + (i % 3) * 0.13).toFixed(2) + "s",
          },
        })
      );

      const title = hint || (listening ? "聆听中，松开结束" : statusText);

      return el(
        "div",
        {
          className: "dsh-va-scan",
          title,
          style: {
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 12,
            color: pal.c,
            padding: "4px 10px",
            minHeight: 24,
            borderRadius: 999,
            border: "1px solid " + (isActive ? pal.c + "55" : "rgba(123,138,168,.28)"),
            background:
              "linear-gradient(135deg, rgba(8,12,28,.88), rgba(26,8,46,.84))",
            boxShadow: isActive
              ? "0 0 14px " + pal.glow + ", inset 0 0 8px rgba(0,0,0,.45)"
              : "inset 0 0 6px rgba(0,0,0,.35)",
            fontFamily: "'Segoe UI', system-ui, sans-serif",
            "--va-glow": pal.glow,
          },
        },
        // 能量核心 + 扩散光环
        el(
          "span",
          { style: { position: "relative", width: 9, height: 9, flex: "none" } },
          isActive
            ? el("span", {
                className: "dsh-va-ring",
                style: {
                  "--va-c": pal.c,
                  animationDuration: status === STATUS_TTS ? "1.1s" : "1.9s",
                },
              })
            : null,
          el("span", { className: "dsh-va-core", style: { "--va-c": pal.c } })
        ),
        // 手动听写 / 朗读时的均衡器波形
        listening || status === STATUS_TTS
          ? el(
              "span",
              { className: "dsh-va-eq", style: { "--va-c": pal.c } },
              eqBars
            )
          : null,
        el(
          "span",
          {
            style: {
              whiteSpace: "nowrap",
              letterSpacing: 0.4,
              textShadow: isActive ? "0 0 8px " + pal.glow : "none",
            },
          },
          statusText
        ),
        hint
          ? el(
              "span",
              {
                style: {
                  opacity: 0.8,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                },
              },
              hint
            )
          : null,
        el("span", { style: { flex: 1 } }),
        // 朗读中：停止朗读按钮
        status === STATUS_TTS
          ? el(
              "button",
              {
                type: "button",
                onClick: () => {
                  stopSpeaking();
                  setStatus(STATUS_STANDBY, `待命，说「${WAKE_ALIASES[0]}」唤醒`);
                },
                style: {
                  display: "inline-flex", alignItems: "center", gap: 4,
                  border: "none", background: "transparent", cursor: "pointer",
                  color: pal.c,
                  fontSize: 12,
                  padding: "2px 6px",
                  textShadow: "0 0 6px " + pal.glow,
                },
              },
              el(StopIcon),
              "停止朗读"
            )
          : null,
        // 按住说话（手动听写 F7）— 扫光按钮
        el(
          "button",
          {
            type: "button",
            className: "dsh-va-sweep",
            onPointerDown: startPress,
            onPointerUp: endPress,
            onPointerLeave: endPress,
            onPointerCancel: endPress,
            style: {
              display: "inline-flex", alignItems: "center", gap: 4,
              border: "1px solid " + (listening ? pal.c + "99" : "rgba(0,229,255,.4)"),
              background: listening ? "rgba(0,229,255,.12)" : "transparent",
              cursor: "pointer",
              color: listening ? pal.c : "rgba(0,229,255,.85)",
              fontSize: 12,
              borderRadius: 999,
              padding: "2px 10px",
              userSelect: "none",
              boxShadow: listening ? "0 0 10px " + pal.glow : "none",
              transition: "background 160ms ease, box-shadow 160ms ease, border-color 160ms ease",
            },
          },
          el(VolumeIcon),
          "按住说话"
        )
      );
    }

    /** 语义化版本比较：a > b 返回 1，a < b 返回 -1，相等返回 0（支持 v 前缀） */
    function compareVersions(a, b) {
      const pa = String(a).replace(/^v/i, "").split(".").map((x) => parseInt(x, 10) || 0);
      const pb = String(b).replace(/^v/i, "").split(".").map((x) => parseInt(x, 10) || 0);
      const n = Math.max(pa.length, pb.length);
      for (let i = 0; i < n; i++) {
        const x = pa[i] || 0;
        const y = pb[i] || 0;
        if (x !== y) return x > y ? 1 : -1;
      }
      return 0;
    }

    /** 从 jsDelivr 读取仓库最新 package.json 的版本号（国内可达 + CORS）。15s 超时防挂起 */
    async function fetchLatestVersion() {
      const ctrl =
        typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
      try {
        const r = await fetch(PLUGIN_VERSION_URL, { signal: ctrl ? ctrl.signal : undefined });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const pkg = await r.json();
        const v = pkg && typeof pkg.version === "string" ? pkg.version : "";
        if (!v) throw new Error("仓库 package.json 缺少 version 字段");
        return v;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    /** 设置页（settings.section）：唤醒词 / 前置 skill / 问候 / 自动朗读等 — 霓虹科幻面板 */
    function SettingsSection() {
      useSyncExternalStore(subscribeSettings, getSettingsSnapshot);
      React.useEffect(() => { injectTheme(); }, []);
      const value = settingsValue || {};
      const wakeWords = Array.isArray(value.wakeWords) ? value.wakeWords : [];
      const skill = typeof value.skill === "string" ? value.skill : "";
      const greeting = typeof value.greeting === "string" ? value.greeting : "我在，请讲";
      const idleSec =
        typeof value.idleTimeoutMs === "number" ? Math.round(value.idleTimeoutMs / 1000) : 30;

      // 版本与更新状态：idle | checking | latest | available | error
      const [updateState, setUpdateState] = React.useState("idle");
      const [updateNote, setUpdateNote] = React.useState("");

      const handleCheckUpdate = async () => {
        if (updateState === "checking") return;
        setUpdateState("checking");
        setUpdateNote("");
        try {
          const latest = await fetchLatestVersion();
          const cmp = compareVersions(latest, PLUGIN_VERSION);
          if (cmp > 0) {
            setUpdateState("available");
            setUpdateNote(
              "发现新版本 v" + latest + "（当前 v" + PLUGIN_VERSION + "）。在终端执行 " +
              PLUGIN_UPDATE_COMMAND + " 更新插件，然后重启 dsh web 生效。"
            );
          } else {
            setUpdateState("latest");
            setUpdateNote("已是最新版本 v" + PLUGIN_VERSION + "。");
          }
        } catch (err) {
          setUpdateState("error");
          setUpdateNote(
            "检查更新失败：" + (err && err.message ? err.message : String(err)) +
            "。可稍后重试，或直接访问 " + PLUGIN_HOME
          );
        }
      };

      const copyUpdateCommand = async () => {
        try {
          await navigator.clipboard.writeText(PLUGIN_UPDATE_COMMAND);
          setUpdateNote("更新命令已复制：" + PLUGIN_UPDATE_COMMAND);
        } catch (_) {
          setUpdateNote("复制失败，请手动执行：" + PLUGIN_UPDATE_COMMAND);
        }
      };

      const set = (field, v) => {
        if (settingsScope) settingsScope.set(field, v);
      };
      const onBlurSet = (field, transform) => (e) =>
        set(field, transform(e.target.value));
      const onChangeSet = (field, transform) => (e) =>
        set(field, transform(e.target));

      const row = {
        display: "flex", alignItems: "center", gap: 8, padding: "7px 0",
      };
      const colStyle = {
        display: "flex", flexDirection: "column", gap: 4, padding: "7px 0",
      };
      const labelStyle = {
        width: 110, flex: "none", fontSize: 13,
        color: "rgba(0,229,255,.95)",
        textShadow: "0 0 8px rgba(0,229,255,.35)",
        letterSpacing: 0.5,
      };
      const hintStyle = {
        fontSize: 12, color: "rgba(157,180,220,.72)",
        opacity: 0.85,
      };
      const updateBtnStyle = {
        padding: "4px 12px",
        fontSize: 12,
        cursor: "pointer",
        flex: "none",
        whiteSpace: "nowrap",
        background: "rgba(0,229,255,.12)",
        color: "#00e5ff",
        border: "1px solid rgba(0,229,255,.45)",
        borderRadius: 6,
        textDecoration: "none",
        fontFamily: "inherit",
      };
      const checkboxRow = (checked, onChange, label, hint) =>
        el("div", { style: row },
          el("input", {
            type: "checkbox", checked, onChange,
            style: {
              width: 14, height: 14, cursor: "pointer", flex: "none",
              accentColor: "#00e5ff",
            },
          }),
          el("span", { style: { fontSize: 13, color: "rgba(210,228,255,.92)" } }, label),
          hint
            ? el("span", { style: hintStyle }, hint)
            : null
        );

      return el(
        "div",
        {
          style: {
            padding: "10px 14px",
            maxWidth: 560,
            borderRadius: 12,
            border: "1px solid rgba(0,229,255,.28)",
            background:
              "linear-gradient(135deg, rgba(8,12,28,.72), rgba(26,8,46,.62))",
            boxShadow:
              "0 0 20px rgba(0,229,255,.09), inset 0 0 14px rgba(0,0,0,.32)",
            fontFamily: "'Segoe UI', system-ui, sans-serif",
          },
        },
        el(
          "div",
          {
            style: {
              paddingBottom: 6,
              marginBottom: 4,
              borderBottom: "1px solid rgba(0,229,255,.16)",
              color: "rgba(0,229,255,.9)",
              fontSize: 13,
              letterSpacing: 1,
              textShadow: "0 0 10px rgba(0,229,255,.4)",
            },
          },
          "◆ 语音助手 · 核心参数"
        ),
        el(
          "div",
          { style: colStyle },
          el("label", { style: labelStyle }, "唤醒词"),
          el("input", {
            type: "text",
            className: "dsh-va-input",
            defaultValue: wakeWords.join("，"),
            placeholder: "小鲸（多个唤醒词用逗号分隔）",
            style: { flex: 1, minWidth: 0, padding: "4px 8px", fontSize: 13 },
            onBlur: onBlurSet("wakeWords", (t) =>
              t.split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean)
            ),
          }),
          el("span", { style: hintStyle },
            "说任意唤醒词即唤醒；同音/近音容错自动生效（自定义词同样支持），默认需二次确认以防误唤醒"
          )
        ),
        el(
          "div",
          { style: colStyle },
          el("label", { style: labelStyle }, "前置 skill"),
          el("textarea", {
            className: "dsh-va-input",
            defaultValue: skill,
            placeholder: "留空使用内置缺省（语音助理定位：简洁、行动导向、先做后说）",
            style: { minHeight: 90, resize: "vertical", fontFamily: "inherit", lineHeight: 1.5, width: "100%", padding: "4px 8px", fontSize: 13 },
            onBlur: onBlurSet("skill", (t) => t),
          }),
          el("span", { style: hintStyle },
            "作为系统提示注入模型上下文（唤醒后模型自带），不显示在输入框、不随语音发出；留空使用内置缺省，填入后覆盖"
          )
        ),
        checkboxRow(
          value.skillEnabled !== false,
          onChangeSet("skillEnabled", (el) => el.checked),
          "注入前置 skill",
          "关闭后模型不再携带上述指令"
        ),
        checkboxRow(
          value.greetingEnabled !== false,
          onChangeSet("greetingEnabled", (el) => el.checked),
          "唤醒问候",
          "唤醒后用语音播报问候语"
        ),
        checkboxRow(
          value.wakeStrict !== false,
          onChangeSet("wakeStrict", (el) => el.checked),
          "严格唤醒（防误唤醒）",
          "开启：同音直接唤醒、近音需 3 秒内说第二遍确认；关闭：近音也立即唤醒"
        ),
        el(
          "div",
          { style: row },
          el("label", { style: labelStyle }, "问候语模板"),
          el("input", {
            type: "text",
            className: "dsh-va-input",
            defaultValue: greeting,
            placeholder: "我在，请讲（支持 {时段} 占位符）",
            style: { flex: 1, minWidth: 0, padding: "4px 8px", fontSize: 13 },
            onBlur: onBlurSet("greeting", (t) => t),
          })
        ),
        checkboxRow(
          value.autoRead !== false,
          onChangeSet("autoRead", (el) => el.checked),
          "自动朗读回复",
          "回复完成后自动朗读 AI 回答"
        ),
        el(
          "div",
          { style: row },
          el("label", { style: labelStyle }, "空闲超时（秒）"),
          el("input", {
            type: "number", min: 5, max: 300, step: 1,
            className: "dsh-va-input",
            defaultValue: String(idleSec),
            style: { flex: "none", width: 90, padding: "4px 8px", fontSize: 13 },
            onBlur: onBlurSet("idleTimeoutMs", (t) => {
              const n = parseInt(t, 10);
              return Number.isFinite(n) && n >= 5 ? n * 1000 : 30000;
            }),
          }),
          el("span", { style: hintStyle },
            "唤醒后无语音自动回待命"
          )
        ),
        el(
          "div",
          { style: row },
          el("label", { style: labelStyle }, "识别引擎"),
          el("select", {
            className: "dsh-va-input",
            defaultValue: value.asrEngine || "auto",
            style: {
              flex: 1, minWidth: 0, padding: "4px 8px", fontSize: 13,
              background: "rgba(10,16,34,.8)", color: "rgba(210,228,255,.92)",
              border: "1px solid rgba(120,160,220,.4)", borderRadius: 6,
            },
            onChange: onChangeSet("asrEngine", (el) => el.value),
          },
            el("option", { value: "auto" }, "自动（优先本地，失败回退浏览器）"),
            el("option", { value: "sherpa" }, "本地 sherpa（离线识别）"),
            el("option", { value: "web-speech" }, "浏览器自带识别")
          ),
          el("span", { style: hintStyle },
            "本地识别不依赖 Google，国内可用；首次使用需下载模型"
          )
        ),
        el(
          "div",
          { style: row },
          el("label", { style: labelStyle }, "解码质量"),
          el("select", {
            className: "dsh-va-input",
            defaultValue: value.decodeMode || "fast",
            style: {
              flex: 1, minWidth: 0, padding: "4px 8px", fontSize: 13,
              background: "rgba(10,16,34,.8)", color: "rgba(210,228,255,.92)",
              border: "1px solid rgba(120,160,220,.4)", borderRadius: 6,
            },
            onChange: onChangeSet("decodeMode", (el) => el.value),
          },
            el("option", { value: "fast" }, "快速（默认）"),
            el("option", { value: "accurate" }, "更准（稍慢）")
          ),
          el("span", { style: hintStyle },
            "识别不准时切「更准」：beam 搜索对长句/口述更准，唤醒延迟略增。修改后即时生效"
          )
        ),
        el(
          "div",
          { style: colStyle },
          el("div", { style: row },
            el("label", { style: labelStyle }, "输入音量"),
            el("input", {
              type: "range", min: 1, max: 4, step: 0.25,
              defaultValue: Number(value.inputGain) || 1.5,
              style: { flex: 1, minWidth: 0, accentColor: "#00e5ff", cursor: "pointer" },
              onChange: onChangeSet("inputGain", (el) => parseFloat(el.value)),
            }),
            el("span", {
              style: {
                width: 46, flex: "none", fontSize: 13, textAlign: "right",
                color: "rgba(210,228,255,.92)",
              },
            }, "×" + (Number(value.inputGain) || 1.5))
          ),
          el("span", { style: hintStyle },
            "麦克风声音太小时调大（1~4 倍）。仅本地 sherpa 识别生效；静音时自动不放大，避免噪声被抬升"
          )
        ),
        el(
          "div",
          { style: colStyle },
          el("div", { style: row },
            el("label", { style: labelStyle }, "热词强度"),
            el("input", {
              type: "range", min: 1, max: 10, step: 0.5,
              defaultValue: Number(value.hotwordScore) || 5,
              style: { flex: 1, minWidth: 0, accentColor: "#00e5ff", cursor: "pointer" },
              onChange: onChangeSet("hotwordScore", (el) => parseFloat(el.value)),
            }),
            el("span", {
              style: {
                width: 46, flex: "none", fontSize: 13, textAlign: "right",
                color: "rgba(210,228,255,.92)",
              },
            }, (Number(value.hotwordScore) || 5).toFixed(1))
          ),
          el("span", { style: hintStyle },
            "唤醒词/口述命令的识别加权（越大越易命中，过高会把普通词误判成热词）。修改后即时生效"
          )
        ),
        el(
          "div",
          { style: colStyle },
          el("div", { style: row },
            el("label", { style: labelStyle }, "吞字抑制"),
            el("input", {
              type: "range", min: 0, max: 3, step: 0.5,
              defaultValue: value.blankPenalty == null ? 0 : Number(value.blankPenalty),
              style: { flex: 1, minWidth: 0, accentColor: "#00e5ff", cursor: "pointer" },
              onChange: onChangeSet("blankPenalty", (el) => parseFloat(el.value)),
            }),
            el("span", {
              style: {
                width: 46, flex: "none", fontSize: 13, textAlign: "right",
                color: "rgba(210,228,255,.92)",
              },
            }, (value.blankPenalty == null ? 0 : Number(value.blankPenalty)).toFixed(1))
          ),
          el("span", { style: hintStyle },
            "0=关闭（默认）。设>0 会抑制空白停顿，14M 模型上易诱发静音段重复吐字，不建议开启"
          )
        ),
        el(
          "div",
          { style: colStyle },
          el("label", { style: labelStyle }, "资源服务器"),
          el("input", {
            type: "text",
            className: "dsh-va-input",
            defaultValue: typeof value.baseUrl === "string" ? value.baseUrl : "",
            placeholder: "留空自动探测（jsDelivr → Gitee → GitHub）",
            style: { flex: 1, minWidth: 0, padding: "4px 8px", fontSize: 13 },
            onBlur: onBlurSet("baseUrl", (t) => t.trim()),
          }),
          el("span", { style: hintStyle },
            "本地识别资源下载地址（以 / 结尾），留空自动探测；修改后重启 dsh web 生效"
          )
        ),
        // ---- 版本与更新 ----
        el(
          "div",
          {
            style: {
              paddingBottom: 6,
              marginTop: 10,
              marginBottom: 4,
              borderBottom: "1px solid rgba(0,229,255,.16)",
              color: "rgba(0,229,255,.9)",
              fontSize: 13,
              letterSpacing: 1,
              textShadow: "0 0 10px rgba(0,229,255,.4)",
            },
          },
          "◆ 版本与更新"
        ),
        el(
          "div",
          { style: colStyle },
          el("div", { style: row },
            el("span", { style: labelStyle }, "当前版本"),
            el("span", { style: { flex: 1, fontSize: 13, color: "rgba(210,228,255,.92)" } },
              "v" + PLUGIN_VERSION
            ),
            el("button", {
              onClick: handleCheckUpdate,
              disabled: updateState === "checking",
              style: updateBtnStyle,
            }, updateState === "checking" ? "检查中…" : "检查更新")
          ),
          updateNote ? el("span", { style: hintStyle }, updateNote) : null,
          updateState === "available"
            ? el("div", { style: row },
                el("a", {
                  href: PLUGIN_RELEASES_URL,
                  target: "_blank",
                  rel: "noreferrer",
                  style: updateBtnStyle,
                }, "打开 GitHub 发布页 ↗"),
                el("button", { onClick: copyUpdateCommand, style: updateBtnStyle },
                  "复制更新命令")
              )
            : null
        )
      );
    }

    /* ================================================================
     * 快捷键：Ctrl+Shift+Space 切换常开监听（F8）
     * ================================================================ */

    let hotkeyBound = false;

    function bindHotkey() {
      if (hotkeyBound || typeof window === "undefined") return;
      hotkeyBound = true;
      window.addEventListener("keydown", (e) => {
        if (e.ctrlKey && e.shiftKey && e.code === "Space") {
          e.preventDefault();
          if (status === STATUS_IDLE || status === STATUS_ERROR) {
            engine.userStopped = false;
            engine.stopped = false;
            engine.networkRetries = 0; // 手动重试：重置连续失败计数
            startStandby();
          } else if (status === STATUS_TTS) {
            stopSpeaking();
            setStatus(STATUS_STANDBY, `待命，说「${WAKE_ALIASES[0]}」唤醒`);
          } else {
            teardown({ user: true });
            setStatus(STATUS_IDLE);
          }
        }
      });
    }

    /* ================================================================
     * 插件入口
     * ================================================================ */

    function apply(ctx) {
      bindHotkey();

      // 设置：绑定 settingsScope 并同步运行时配置
      try {
        const scope = ctx.settingsScope.bind({ namespace: VOICE_NS });
        settingsScope = scope;
        subscribeSettings = (fn) => scope.subscribe(fn);
        getSettingsSnapshot = () => {
          const s = scope.getSnapshot();
          return s && s.value ? s.value : EMPTY_SETTINGS;
        };
        scope.subscribe(applySettings);
        applySettings();
      } catch (_) {
        // settingsScope 不可用时降级为默认配置
      }

      // 自动进入待命监听：加载即可用，说「小鲸」即可唤醒。
      // 首次会请求麦克风权限；被拒/无设备时进入 error 状态并给出重试指引。
      // 用户仍可用按钮 / Ctrl+Shift+Space 手动启停。
      // 注意：StrictMode/HMR 下组件卸载会 teardown，挂载自检（useAssistantKit）会恢复。
      if (isBrowserSupported()) {
        engine.stopped = false;
        try {
          startStandby();
        } catch (err) {
          console.warn("[dsh-voice] 自动启动监听失败:", err);
        }
        // 异步预载 pinyin 近音容错库（失败自动降级，不阻塞监听）
        loadPinyinLib();
        console.info("[dsh-voice] 插件已加载，自动进入待命监听");
      } else {
        console.warn("[dsh-voice] 当前浏览器不支持 Web Speech API，请使用 Chrome/Edge");
      }

      // 设置页（settings.section）
      ctx.slots.inject("settings.section", () =>
        ctx.slots.register(
          {
            name: "settings.section",
            id: "voice-assistant",
            order: 100,
            label: "语音助手",
          },
          SettingsSection
        )
      );

      ctx.slots.inject("conversation.input.right", () =>
        ctx.slots.register(
          {
            name: "conversation.input.right",
            id: "voice-assistant-mic",
            order: 100,
          },
          MicButton
        )
      );
      ctx.slots.inject("conversation.composer.dock", () =>
        ctx.slots.register(
          {
            name: "conversation.composer.dock",
            id: "voice-assistant-status",
            order: 100,
          },
          StatusBar
        )
      );

      // 会话操作：终止回答 / 新开会话（dsh web 官方 API）。
      // 全部经 try/catch + 能力探测：旧版 dsh 或 API 不可用时优雅降级（返回 false，
      // 命令走「失败/不支持」提示），绝不静默失效或抛错。
      engine.sessionOps = {
        cancelTurn: async () => {
          if (!ctx.sessions || !engine.sessionId) return false;
          try {
            const b = ctx.sessions.binding(engine.sessionId);
            if (b && b.session && typeof b.session.cancel === "function") {
              await b.session.cancel();
              return true;
            }
          } catch (_) {}
          return false;
        },
        newSession: async () => {
          if (!ctx.sessions) return false;
          try {
            // 保留当前会话的工作目录：新会话在同一工作区/目录下打开
            const opts = {};
            if (engine.sessionId) {
              const st =
                ctx.sessions.list && typeof ctx.sessions.list.get === "function"
                  ? ctx.sessions.list.get()
                  : null;
              const cur = st && st.byId ? st.byId[engine.sessionId] : null;
              if (cur && cur.cwd) opts.cwd = cur.cwd;
            }
            const newId = await ctx.sessions.create(opts);
            if (newId) {
              ctx.sessions.open(newId);
              return true;
            }
          } catch (_) {}
          return false;
        },
      };
    }

    // 测试钩子：暴露纯逻辑供 node 单元测试（无运行时副作用）
    exports.__test__ = {
      extractWake,
      parseCommand,
      greetingText,
      appendToDraft,
      deleteLastSentence,
      splitSegments,
      engine,
      setWakeAliases: (list) => { WAKE_ALIASES = list; },
      setWakeWords: (list) => { WAKE_WORDS = list; },
      expandWakeAliases,
      fuzzyWakeMatch,
      toPinyinList,
      buildHotwords,
      resetDraft: () => { engine.currentDraft = ""; },
    };

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
