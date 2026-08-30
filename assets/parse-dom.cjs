const fs = require('fs');
const f = 'C:/Users/admin/Desktop/dsh-voice-assitant/dsh-voice-assistant/assets/dom-out.html';
if (!fs.existsSync(f)) { console.log('dom-out.html 不存在'); process.exit(0); }
const s = fs.readFileSync(f, 'utf8');
const grab = (id) => {
  const m = s.match(new RegExp('<pre id="' + id + '">([\\s\\S]*?)</pre>'));
  return m ? m[1].trim() : '(not found)';
};
console.log('=== LOG ===');
console.log(grab('log'));
console.log('=== OUT ===');
console.log(grab('out'));
