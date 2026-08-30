// Patch 官方 web 胶水：
// 1) fetchRemotePackage 开头短路返回（跳过 .data 下载）
// 2) 清空 loadPackage 的 files 列表
// 模型由页面在 onRuntimeInitialized 里用 FS_createDataFile 注入（int8 小模型）。
const fs = require('fs');
const src = 'C:/Users/admin/Desktop/dsh-voice-assitant/dsh-voice-assistant/assets/sherpa-onnx-wasm-main-asr.js';
let s = fs.readFileSync(src, 'utf8');

// --- 1) 短路 fetchRemotePackage ---
const marker = 'async function fetchRemotePackage(packageName,packageSize){';
const start = s.indexOf(marker);
if (start === -1) throw new Error('fetchRemotePackage not found');
const inject =
  'if(Module.__PACKAGE_BYTES__){return Module.__PACKAGE_BYTES__}return new ArrayBuffer(0);';
s = s.slice(0, start + marker.length) + inject + s.slice(start + marker.length);
console.log('injected short-circuit in fetchRemotePackage');

// --- 2) 清空 loadPackage files ---
const lpStart = s.indexOf('loadPackage({files:[');
if (lpStart === -1) throw new Error('loadPackage not found');
const lpEndMarker = 'remote_package_size:199059238})';
const lpEnd = s.indexOf(lpEndMarker, lpStart);
if (lpEnd === -1) throw new Error('loadPackage end marker not found');
s = s.slice(0, lpStart) + 'loadPackage({files:[],remote_package_size:0})' + s.slice(lpEnd + lpEndMarker.length);
console.log('cleared loadPackage files');

const out = src.replace('.js', '.patched.js');
fs.writeFileSync(out, s);
console.log('written:', out, 'len', s.length);
try {
  new Function(s);
  console.log('syntax check: OK');
} catch (e) {
  console.log('syntax check FAILED:', e.message);
}
