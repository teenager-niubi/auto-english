// 单词分发 App · 无头自测（jsdom 加载 assets/index.html + app.js，假 Native 桥）
// 跑法：node test/app-smoke.mjs
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync(new URL('../assets/index.html', import.meta.url), 'utf8');
const script = readFileSync(new URL('../assets/app.js', import.meta.url), 'utf8');

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`  ✗ ${name}\n    ${error?.message ?? error}`);
  }
}

const spoken = [];
const saved = [];
const playedFiles = [];
let openedTtsSettings = 0;
let openedStore = 0;
const engineCalls = [];
const selfTestCalls = [];
const renderCalls = [];
const lookupCalls = [];
const dom = new JSDOM(html, {
  runScripts: 'outside-only',
  url: 'http://localhost/app.html',
  pretendToBeVisual: true,
});
const { window } = dom;

window.Native = {
  ready: () => true,
  languages: () => 'en-GB:1,en-US:1,en-AU:1,zh-CN:1,zh-TW:0',
  platformInfo: () => 'Android 14 · test',
  openTtsSettings: () => { openedTtsSettings += 1; },
  openStore: () => { openedStore += 1; },
  speak: (text, lang, rate, pitch, id) => { spoken.push({ text, lang, rate, id }); },
  speakVoice: (text, voice, rate, id) => { spoken.push({ text, voice, rate, id, edge: true }); },
  setEngine: (value) => { engineCalls.push(value); },
  writeDiag: () => 'ok:下载/DSH-Go/auto-english-diag.txt',
  runSelfTest: (id) => {
    selfTestCalls.push(id);
    const report = window.__selfTestPayload || { engine: 'edge', systemReady: false, languages: '', dns: true, edge: true, edgeBytes: 31536, edgeCostMs: 2100, edgeError: '', edgePath: '/cache/selftest.mp3', http: true, httpBytes: 9120, player: true };
    setTimeout(() => window.__selfTest(JSON.stringify(report), id), 0);
  },
  pickImage: (id) => { setTimeout(() => window.__ocrResult(id, 'zebra n. 斑马\nquiet adj. 安静的', ''), 0); },
  takePhoto: (id) => { setTimeout(() => window.__ocrResult(id, 'りんご n. 苹果\nたべる vt. 吃', ''), 0); },
  lookupWord: (word, id) => {
    lookupCalls.push(word);
    const wiki = window.__wikiFixtures && window.__wikiFixtures[word.toLowerCase()];
    setTimeout(() => window.__lookupResult(id, wiki || '', wiki ? '' : '词条不存在'), 0);
  },
  playFile: (uri, id) => { playedFiles.push(uri); },
  renderEntry: (english, letters, chinese, accent, zhLang, rate, pitch, filename, id) => {
    renderCalls.push({ english, letters, chinese, accent, zhLang });
    let note = '';
    if (window.__renderNoteCount > 0) {
      window.__renderNoteCount -= 1;
      note = '主音源不通，这条用了备用音色：只读了英文单词（拼读/释义缺 2 段）';
    }
    setTimeout(() => window.__renderResult(id, `/sdcard/Download/DSH-Go/${filename}.wav`, null, note), 0);
  },
  stop: () => { spoken.push({ stop: true }); },
  saveFile: (name, content, mime) => { saved.push({ name, content, mime }); return `ok:下载/DSH-Go/${name}`; },
  share: () => {},
};
window.__wikiFixtures = {
  happy: '==English==\n===Etymology===\nFrom {{der|en|enm|happy||fortunate, happy}}; equivalent to {{af|en|hap<t:chance, luck>|-y<id:adjectival>}}.\n====Derived terms====\n{{col|en|happily|happiness|happy-go-lucky|unhappy}}\n',
  unhappy: '==English==\n===Etymology===\nFrom {{inh|en|enm|unhappy}}; equivalent to {{prefix|en|un|happy}}.\n====Derived terms====\n* {{l|en|unhappiness}}\n* {{l|en|unhappily}}\n',
  unhappiness: '==English==\n===Etymology===\nFrom {{suffix|en|unhappy|ness}}.\n====Derived terms====\n* {{l|en|unhappiness}}\n',
};
window.confirm = () => true;
window.scrollTo = () => {};
window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });

const errors = [];
window.addEventListener('error', (event) => errors.push(event.error || event.message));
window.eval(script);

const doc = window.document;
const $ = (id) => doc.getElementById(id);
const click = (node) => node.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const type = (node, value) => {
  node.value = value;
  node.dispatchEvent(new window.Event('input', { bubbles: true }));
};
const rows = () => doc.querySelectorAll('[data-entry]');
const texts = () => doc.getElementById('entry-groups').textContent;

async function tick(ms = 30) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

await check('启动后没有未捕获异常', () => {
  if (errors.length > 0) throw new Error(String(errors[0]));
});

await check('一进页面就自动检查语音，并把结论显示在顶部状态条', async () => {
  await tick(120);
  const chip = $('voice-chip');
  if (selfTestCalls.filter((id) => id === 'auto').length !== 1) throw new Error('自动检查没跑或跑了多次：' + JSON.stringify(selfTestCalls));
  if (chip.hidden) throw new Error('状态条没显示');
  if (chip.getAttribute('data-state') !== 'ok') throw new Error('状态不是可用：' + chip.getAttribute('data-state'));
  if (!chip.textContent.includes('语音可用')) throw new Error('文案不对：' + chip.textContent);
  if (playedFiles.length !== 0) throw new Error('启动时不该自动出声：' + JSON.stringify(playedFiles));
});

await check('语音不可用时状态条变红且写明原因', async () => {
  window.__selfTest(JSON.stringify({ engine: 'edge', systemReady: false, dns: true, edge: false, edgeError: 'HTTP 403 Forbidden', http: false, player: true }), 'auto');
  const chip = $('voice-chip');
  if (chip.getAttribute('data-state') !== 'bad') throw new Error('状态没变红：' + chip.getAttribute('data-state'));
  if (!chip.textContent.includes('403')) throw new Error('没写原因：' + chip.textContent);
  if (!$('voice-error-text').textContent.includes('令牌被服务器拒绝')) throw new Error('错误条没翻成人话：' + $('voice-error-text').textContent);
  if (playedFiles.length !== 0) throw new Error('自动检查不该放测试音');
  // 复位，后面的用例按「语音可用」的前提跑
  window.__selfTest(JSON.stringify(window.__selfTestPayload || { engine: 'edge', dns: true, edge: true, edgeBytes: 31536, edgeCostMs: 2100, edgePath: '/cache/selftest.mp3', http: true, httpBytes: 9120, player: true }), 'auto');
  click($('btn-voice-error-close'));
});

await check('四个 tab 默认在词表页，切换有效', () => {
  const tabs = doc.querySelectorAll('.tab');
  if (tabs.length !== 5) throw new Error(`tab 数量 ${tabs.length}`);
  if (tabs[0].getAttribute('aria-selected') !== 'true') throw new Error('默认没选中词表');
  click(doc.querySelector('[data-tab="add"]'));
  const addView = doc.querySelector('[data-view="add"]');
  if (addView.hidden) throw new Error('点「加词」后视图没显示');
  click(tabs[0]);
  if (!doc.querySelector('[data-view="add"]').hidden) throw new Error('切回词表后加词页没隐藏');
});

await check('空状态 + TTS 就绪后统计显示可用', () => {
  window.__ttsReady(true);
  if (!$('empty') || $('empty').hidden) throw new Error('空状态没显示');
  if (!/内置|可用/.test($('stat-ready').textContent)) throw new Error('语音状态不对');
  if (!/内置在线音色/.test($('voice-note').textContent)) throw new Error('语音状态文案不对：' + $('voice-note').textContent);
});

await check('粘贴文本 → 分组渲染六字段', () => {
  type($('text'), 'sound n.；系动词 声音；听起来\nrefuse vt./vi. 拒绝\nroomie n. 室友');
  click($('btn-ingest'));
  if (rows().length !== 3) throw new Error(`词条行数 ${rows().length}`);
  const all = texts();
  if (!all.includes('首字母 S')) throw new Error('缺分类分组：' + all);
  if (!all.includes('n.；系动词')) throw new Error('缺词性');
  if (!all.includes('声音；听起来')) throw new Error('缺中文');
  if (!$('stat-total').textContent.includes('3')) throw new Error('统计总数不对');
  if (!doc.querySelector('[data-view="add"]').hidden) throw new Error('生成后没切回词表页');
});

await check('搜索过滤词条', () => {
  type($('search'), 'refuse');
  if (rows().length !== 1) throw new Error(`过滤后 ${rows().length} 行`);
  if (!texts().includes('refuse')) throw new Error('过滤结果不对');
  type($('search'), '');
  if (rows().length !== 3) throw new Error('清空搜索没恢复');
});

await check('学习模式遮挡中文，点一下才显示', () => {
  click($('btn-learn'));
  const zhNode = doc.querySelector('[data-entry] .zh');
  if (!zhNode.className.includes('hidden-zh')) throw new Error('中文没被遮挡');
  click(zhNode);
  if (doc.querySelector('[data-entry] .zh').className.includes('hidden-zh')) throw new Error('点击后没显示中文');
  click($('btn-learn'));
});

await check('标记已掌握 + 只看生词', () => {
  click(doc.querySelector('[data-master]'));
  if (!$('stat-mastered').textContent.includes('1')) throw new Error('已掌握统计不对');
  if (!$('meter-label').textContent.includes('%')) throw new Error('缺少掌握进度文案');
  if (!($('meter-fill').style.width || '').includes('%')) throw new Error('进度条没设置宽度');
  click($('btn-only-unknown'));
  if (rows().length !== 2) throw new Error(`只看生词后 ${rows().length} 行`);
  click($('btn-only-unknown'));
  if (rows().length !== 3) throw new Error('关闭过滤没恢复');
});

await check('播放：单词用英式口音、拼读段加速', async () => {
  spoken.length = 0;
  click(doc.querySelector('[data-play]'));
  await tick(40);
  const first = spoken.filter((item) => !item.stop)[0];
  if (!first || first.text !== 'sound') throw new Error('第一条不是单词：' + JSON.stringify(first));
  if (!first.edge) throw new Error('默认应该用内置在线音色（speakVoice）');
  if (first.voice !== 'en-GB-SoniaNeural') throw new Error('内置音色不对：' + JSON.stringify(first));
  if (first.rate !== 1) throw new Error('语速不对');
  if (!texts().includes('单词')) throw new Error('没显示当前朗读段');
  if ($('btn-stop').hidden) throw new Error('停止按钮没出现');
  const dots = doc.querySelectorAll('.row.playing .seg-dots i');
  if (dots.length !== 3) throw new Error('朗读点数量不对：' + dots.length);
  if (dots[0].className.indexOf('on') < 0) throw new Error('第一段没点亮');

  window.__ttsEvent('onDone', first.id);
  await tick(120);
  const spell = spoken.filter((item) => !item.stop).find((item) => item.text.includes(' '));
  if (!spell || spell.text !== 's o u n d') throw new Error('拼读不对：' + JSON.stringify(spoken));
  if (spell.rate <= 1) throw new Error('拼读没加速');
  const dots2 = doc.querySelectorAll('.row.playing .seg-dots i');
  if (dots2[1].className.indexOf('on') < 0) throw new Error('第二段（拼读）没点亮');
});

await check('停止按钮中断朗读', () => {
  click($('btn-stop'));
  if (!$('btn-stop').hidden) throw new Error('停止按钮还在');
  if (doc.querySelector('.row.playing')) throw new Error('还有行在播放状态');
});

await check('顺序朗读：一条读完自动接下一个', async () => {
  spoken.length = 0;
  click($('btn-play-all'));
  await tick(40);
  const advance = async (count) => {
    for (let step = 0; step < count; step += 1) {
      const list = spoken.filter((item) => !item.stop);
      window.__ttsEvent('onDone', list[list.length - 1].id);
      await tick(120);
    }
  };
  await advance(3); // 单词 + 拼读 + 释义
  const list = spoken.filter((item) => !item.stop);
  const last = list[list.length - 1];
  if (!last || last.text === 'sound') throw new Error('没有自动接下一个：' + JSON.stringify(list.map((item) => item.text)));
  click($('btn-stop'));
});

await check('行内编辑词性：点开 → 输入 → 回车保存', async () => {
  click(doc.querySelector('[data-edit="pos"]'));
  const input = doc.querySelector('[data-input="pos"]');
  if (!input) throw new Error('没出现编辑框');
  input.value = 'vt.';
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick();
  if (!texts().includes('vt.')) throw new Error('词性没保存：' + texts());
  const stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  if (stored.batches[0].entries[0].pos !== 'vt.') throw new Error('没写进 localStorage');
});

await check('编辑英文会更新首字母与分组', async () => {
  click(doc.querySelector('[data-edit="en"]'));
  const input = doc.querySelector('[data-input="en"]');
  input.value = 'zebra';
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick();
  if (!texts().includes('首字母 Z')) throw new Error('分组没跟着变：' + texts());
});

await check('分组折叠与展开', () => {
  const head = doc.querySelector('[data-group]');
  click(head);
  if (rows().length !== 2) throw new Error('折叠后仍渲染全部行');
  click(doc.querySelector('[data-group]'));
  if (rows().length !== 3) throw new Error('展开失败');
});

await check('右上角设置：齿轮进入、完成返回', async () => {
  click(doc.querySelector('[data-tab="review"]'));
  await tick(10);
  click($('btn-settings-top'));
  await tick(10);
  if (doc.querySelector('[data-view="settings"]').hidden) throw new Error('齿轮没打开设置');
  if ($('btn-settings-top').getAttribute('aria-pressed') !== 'true') throw new Error('齿轮没有按下态');
  click($('btn-settings-done'));
  await tick(10);
  if (!doc.querySelector('[data-view="settings"]').hidden) throw new Error('完成后没离开设置');
  if (doc.querySelector('[data-tab="review"]').getAttribute('aria-selected') !== 'true') throw new Error('没回到来时的页');
});

await check('设置里切换主题写入 html[data-theme]', async () => {
  click($('btn-settings-top'));
  await tick(10);
  $('theme').value = 'dark';
  $('theme').dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(10);
  if (doc.documentElement.getAttribute('data-theme') !== 'dark') throw new Error('没切到深色');
  $('theme').value = 'light';
  $('theme').dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(10);
  click($('btn-settings-done'));
});

await check('字号滑块改变 html 上的缩放变量', async () => {
  click($('btn-settings-top'));
  await tick(10);
  $('font-scale').value = '1.1';
  $('font-scale').dispatchEvent(new window.Event('input', { bubbles: true }));
  await tick(10);
  const scale = doc.documentElement.style.getPropertyValue('--scale');
  if (!scale.includes('1.1')) throw new Error('--scale 没更新：' + scale);
  click($('btn-settings-done'));
});

await check('导出 Markdown 与 CSV', () => {
  saved.length = 0;
  click($('btn-export-md'));
  click($('btn-export-csv'));
  if (saved.length !== 2) throw new Error(`保存调用 ${saved.length} 次`);
  if (!saved[0].content.includes('| 分类 | 首字母 | 词性 | 英文原文 | 中文翻译 |')) throw new Error('Markdown 表头不对');
  if (!saved[1].content.includes('"已掌握"')) throw new Error('CSV 表头不对');
  if (!saved[1].content.includes('\ufeff')) throw new Error('CSV 缺 BOM（Excel 会乱码）');
  if (!$('export-note').textContent.includes('下载/DSH-Go')) throw new Error('没有保存提示');
});

await check('加词追加并跳过重复', () => {
  type($('add-text'), 'refuse vt./vi. 拒绝\nroommate n. 室友');
  click($('btn-add-submit'));
  if (rows().length !== 4) throw new Error(`加词后 ${rows().length} 行`);
  if (!doc.body.textContent.includes('已添加 1 条')) throw new Error('提示不对（应跳过重复）');
});

await check('接收系统分享的文字并切到加词页', async () => {
  click(doc.querySelector('[data-tab="list"]'));
  window.__sharedText('quiet adj. 安静的\nbrave adj. 勇敢的');
  await tick(20);
  if (!$('text').value.includes('quiet')) throw new Error('分享的文字没进输入框：' + $('text').value);
  if (doc.querySelector('[data-view="add"]').hidden) throw new Error('没有切到加词页');
  if (!doc.body.textContent.includes('已接收分享的文字')) throw new Error('缺少提示');
  $('text').value = '';
});

await check('内置语音失败时显示原因并可关闭', async () => {
  window.__ttsError('x1', '网络不可达');
  await tick(10);
  if ($('voice-error').hidden) throw new Error('没有显示错误条');
  if (!$('voice-error-text').textContent.includes('网络不可达')) throw new Error('错误原因没显示');
  click($('btn-voice-error-close'));
  await tick(10);
  if (!$('voice-error').hidden) throw new Error('关闭后仍显示');
});

await check('设置页自检显示系统语音/DNS/在线合成结果', async () => {
  click($('btn-settings-top'));
  await tick(10);
  click($('btn-selftest'));
  await tick(80);
  var text = $('selftest-output').textContent;
  if ($('selftest-output').hidden) throw new Error('自检输出没显示');
  if (!text.includes('在线合成: 成功')) throw new Error('自检结果不对：' + text);
  if (!text.includes('DNS 解析')) throw new Error('缺少 DNS 行');
  if (!text.includes('备用音源（公共词典发音）: 可用')) throw new Error('缺少备用音源行：' + text);
  if (!text.includes('本机播放器: 可用')) throw new Error('缺少播放器行：' + text);
  if (!text.includes('结论：语音可用')) throw new Error('缺少一句话结论：' + text);
  if (!playedFiles.includes('/cache/selftest.mp3')) throw new Error('自检成功后没有自动播测试音：' + JSON.stringify(playedFiles));
  click($('btn-settings-done'));
});

await check('自检会带上离线识图结果（成功/失败都显示）', async () => {
  window.__selfTestPayload = { engine: 'edge', systemReady: false, languages: '', dns: true, edge: true, edgeBytes: 11232, edgeCostMs: 2000, edgeError: '', edgePath: '/cache/selftest.mp3', http: true, httpBytes: 9000, player: true, ocr: false, ocrError: '文字模型初始化失败', ocrCostMs: 3200 };
  click($('btn-settings-top'));
  await tick(10);
  click($('btn-selftest'));
  await tick(80);
  const failed = $('selftest-output').textContent;
  if (!failed.includes('离线文字识别')) throw new Error('自检没有识图这一行：' + failed);
  if (!failed.includes('文字模型初始化失败')) throw new Error('没写识图失败原因：' + failed);
  window.__selfTestPayload.ocr = true;
  window.__selfTestPayload.ocrError = '';
  click($('btn-selftest'));
  await tick(80);
  const okText = $('selftest-output').textContent;
  if (!okText.includes('可用，耗时 3200ms')) throw new Error('识图成功文案不对：' + okText);
  delete window.__selfTestPayload;
  click($('btn-settings-done'));
  await tick(10);
});

await check('自检失败时把原因翻译成能动手的提示', async () => {
  window.__selfTestPayload = { engine: 'edge', systemReady: false, languages: '', dns: true, edge: false, edgeBytes: 0, edgeCostMs: 900, edgeError: 'HTTP 403 Forbidden', edgePath: '', http: false, httpBytes: 0, player: true };
  click($('btn-settings-top'));
  await tick(10);
  click($('btn-selftest'));
  await tick(80);
  const text = $('selftest-output').textContent;
  if (!text.includes('结论：语音合成失败')) throw new Error('失败时结论不对：' + text);
  if ($('voice-error').hidden) throw new Error('失败时没有显示错误条');
  if (!$('voice-error-text').textContent.includes('令牌被服务器拒绝')) throw new Error('403 没有翻译成可读提示：' + $('voice-error-text').textContent);
  delete window.__selfTestPayload;
  click($('btn-voice-error-close'));
  await tick(10);
  click($('btn-settings-done'));
});

await check('主音源失败退回备用音色时只提示一次', async () => {
  window.__ttsSource('t1', 'http');
  await tick(10);
  if (!$('voice-error').hidden) throw new Error('用了备用音源不该再显示错误条');
  window.__ttsSource('t2', 'http');
  window.__ttsSource('t3', 'edge');
  await tick(10);
  const toasts = Array.prototype.slice.call(doc.querySelectorAll('.toast')).filter((node) => node.textContent.indexOf('备用音色') >= 0);
  if (toasts.length > 1) throw new Error('备用音源提示重复弹出：' + toasts.length);
});

await check('设置里能切语音引擎并同步给原生层', async () => {
  click($('btn-settings-top'));
  await tick(10);
  if ($('engine').value !== 'edge') throw new Error('默认引擎不是内置在线');
  $('engine').value = 'system';
  $('engine').dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(20);
  if (engineCalls[engineCalls.length - 1] !== 'system') throw new Error('切到系统语音没通知原生层（calls=' + JSON.stringify(engineCalls) + ', hint=' + !!$('engine-hint') + ', value=' + $('engine').value + '）');
  if (JSON.parse(window.localStorage.getItem('wordlesson.app.v2')).settings.engine !== 'system') throw new Error('引擎设置没落盘');
  click($('btn-settings-done'));
});

await check('没有语音引擎时给出两个可点的补救入口', async () => {
  window.__ttsReady(false);
  click($('btn-settings-top'));
  await tick(10);
  if ($('tts-help').hidden) throw new Error('没有显示语音引擎提示');
  if (!$('tts-help-text').textContent.includes('没有可用')) throw new Error('提示文案不对');
  click($('btn-tts-settings'));
  click($('btn-tts-store'));
  await tick(10);
  if (openedTtsSettings !== 1) throw new Error('没有调用打开系统语音设置');
  if (openedStore !== 1) throw new Error('没有调用打开应用商店');
  click($('btn-settings-done'));
  window.__ttsReady(true);
  click($('btn-settings-top'));
  await tick(10);
  if (!$('tts-help').hidden) throw new Error('引擎恢复后提示没隐藏');
  click($('btn-settings-done'));
});

await check('记忆：卡片 → 显示释义 → 认识后排到明天', async () => {
  click(doc.querySelector('[data-tab="review"]'));
  if ($('review-card').hidden) throw new Error('复习卡片没显示');
  if ($('card-en').textContent.trim() === '') throw new Error('卡片没有单词');
  if (doc.querySelector('[data-tab="review"]').getAttribute('aria-selected') !== 'true') throw new Error('记忆 tab 没选中');
  if ($('card-zh').className.indexOf('masked') < 0) throw new Error('释义没遮住');
  if (!$('btn-good').disabled) throw new Error('未显示释义前不该能自评');

  const dueBefore = Number($('rv-due').textContent);
  if (!Number.isFinite(dueBefore) || dueBefore === 0) throw new Error('待复习数不对：' + $('rv-due').textContent);

  click($('btn-reveal'));
  if ($('btn-good').disabled) throw new Error('显示释义后仍不能自评');
  click($('btn-good'));
  await tick();
  const dueAfter = Number($('rv-due').textContent);
  if (dueAfter !== dueBefore - 1) throw new Error(`待复习没减少：${dueBefore} → ${dueAfter}`);
  if (!$('rv-done').textContent.includes('1')) throw new Error('今日已复习没 +1');

  const stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  const all = stored.batches.reduce((list, item) => list.concat(item.entries), []);
  const reviewed = all.filter((entry) => entry.memory && entry.memory.last > 0 && entry.memory.interval === 1);
  if (reviewed.length !== 1) throw new Error('本次复习没写进 localStorage（实际 ' + reviewed.length + ' 条）');
  if (!(reviewed[0].memory.due > Date.now())) throw new Error('到期时间不在未来');
  if (reviewed[0].memory.reps !== 1) throw new Error('第一次认识的 reps 应为 1');
});

await check('记忆：不认识 → 次数清零、明天再来', async () => {
  // 新建一个只有 1 条的批次，避免受前面已复习词影响
  click(doc.querySelector('[data-tab="add"]'));
  type($('text'), 'apple n. 苹果');
  click($('btn-ingest'));
  click(doc.querySelector('[data-tab="review"]'));
  if ($('review-card').hidden) throw new Error('新批次的复习卡片没显示');
  click($('btn-reveal'));
  click($('btn-again'));
  await tick();

  const stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  const entry = stored.batches[0].entries[0];
  if (!entry.memory) throw new Error('没有写入记忆状态');
  if (entry.memory.reps !== 0) throw new Error('不认识后 reps 应为 0，实际 ' + entry.memory.reps);
  if (entry.memory.interval !== 0) throw new Error('不认识后间隔应为 0');
  if (entry.mastered) throw new Error('不认识不应标记掌握');
  if (entry.memory.lapses !== 1) throw new Error('lapses 没累加');
  // 复习卡片应因「今天没别的词」而进入完成态
  if (!$('review-empty').hidden === false && $('review-card').hidden === false) throw new Error('卡片状态没更新');
});

await check('备份全部数据写出 JSON', () => {
  saved.length = 0;
  click($('btn-backup'));
  if (saved.length !== 1) throw new Error('没有调用 saveFile');
  if (!saved[0].name.startsWith('wordlesson-backup-')) throw new Error('备份文件名不对：' + saved[0].name);
  const payload = JSON.parse(saved[0].content);
  if (payload.app !== 'wordlesson') throw new Error('备份缺少 app 标记');
  if (!Array.isArray(payload.batches)) throw new Error('备份缺少词表');
  if (!payload.settings || typeof payload.settings !== 'object') throw new Error('备份缺少设置');
  if (!Array.isArray(payload.levels)) throw new Error('备份缺少关卡');
  if (!payload.mistakes || typeof payload.mistakes !== 'object') throw new Error('备份缺少错词本');
});

await check('导出朗读音频：逐条调用 renderEntry 并提示结果', async () => {
  click(doc.querySelector('[data-tab="export"]'));
  click($('btn-export-audio'));
  await tick(80);
  if (!$('audio-note').textContent.includes('完成')) throw new Error('没有完成提示：' + $('audio-note').textContent);
  if (!$('audio-note').textContent.includes('成功')) throw new Error('没统计成功条数');
});

await check('退回备用音色时导出摘要会说明只读了单词', async () => {
  window.__renderNoteCount = 1;
  click(doc.querySelector('[data-tab="export"]'));
  click($('btn-export-audio'));
  await tick(120);
  const summary = $('audio-note').textContent;
  if (!summary.includes('只读了单词')) throw new Error('备用音色没有体现在摘要里：' + summary);
  if (!summary.includes('1 条')) throw new Error('没有统计备用的条数：' + summary);
  delete window.__renderNoteCount;
});

await check('拍照识词：识别的文字填进输入框并提示行数', async () => {
  click(doc.querySelector('[data-tab="add"]'));
  click($('btn-ocr'));
  await tick(80);
  if (!$('text').value.includes('zebra')) throw new Error('识别结果没进输入框：' + $('text').value);
  if (!$('ocr-status').textContent.includes('已识别 2 行')) throw new Error('状态提示不对：' + $('ocr-status').textContent);
});

await check('直接拍照识词：走 takePhoto，日文也能认出来', async () => {
  click(doc.querySelector('[data-tab="add"]'));
  $('text').value = '';
  click($('btn-camera'));
  await tick(80);
  if (!$('text').value.includes('りんご')) throw new Error('拍照识别结果没进输入框：' + $('text').value);
  if (!$('ocr-status').textContent.includes('已识别 2 行')) throw new Error('状态提示不对：' + $('ocr-status').textContent);
});

await check('播放刚导出的音频', async () => {
  click(doc.querySelector('[data-tab="export"]'));
  if ($('btn-play-exported').disabled) throw new Error('导出过音频后播放按钮仍禁用');
  click($('btn-play-exported'));
  await tick(20);
  if (playedFiles.length === 0) throw new Error('没有调用 Native.playFile');
  const lastPlayed = playedFiles[playedFiles.length - 1];
  if (!lastPlayed.includes('DSH-Go')) throw new Error('播放的路径不对：' + lastPlayed);
});

await check('空状态两个入口切到加词页', async () => {
  // 先清空当前批次，回到空状态
  click($('btn-clear'));
  await tick(20);
  if ($('empty').hidden) throw new Error('没有回到空状态');
  click($('btn-empty-paste'));
  await tick(30);
  if (doc.querySelector('[data-view="add"]').hidden) throw new Error('「粘贴词表」没切到加词页');
  click(doc.querySelector('[data-tab="list"]'));
  click($('btn-empty-photo'));
  await tick(30);
  if (doc.querySelector('[data-view="add"]').hidden) throw new Error('「拍照识词」没切到加词页');
});

await check('复习一轮后显示小结（认识/没想起来/正确率）', async () => {
  click(doc.querySelector('[data-tab="add"]'));
  type($('text'), 'alpha n. 甲\nbeta n. 乙\nchi n. 丙');
  click($('btn-ingest'));
  click(doc.querySelector('[data-tab="review"]'));
  if ($('review-card').hidden) throw new Error('复习卡片没出来');
  let guard = 0;
  while (guard < 20) {
    guard += 1;
    if (!$('review-card').hidden) {
      if ($('btn-good').disabled) click($('btn-reveal'));
      click($('btn-good'));
      await tick(10);
      continue;
    }
    break;
  }
  if ($('review-summary').hidden) throw new Error('复习完没显示小结');
  if ($('sum-good').textContent !== '3') throw new Error('认识计数不对：' + $('sum-good').textContent);
  if (!$('sum-rate').textContent.includes('%')) throw new Error('正确率没显示');
});

await check('没有系统语音时，内置在线音色仍可播放', async () => {
  click(doc.querySelector('[data-tab="add"]'));
  type($('text'), 'busy adj. 忙的');
  click($('btn-ingest'));
  window.__ttsReady(false);
  click(doc.querySelector('[data-tab="list"]'));
  await tick(10);
  var playButton = doc.querySelector('[data-play]');
  if (!playButton) throw new Error('没有播放按钮');
  if (playButton.disabled) throw new Error('内置引擎下播放按钮不该禁用');
  spoken.length = 0;
  click(playButton);
  await tick(40);
  if (!spoken.some((item) => item.edge)) throw new Error('没有走内置在线音色：' + JSON.stringify(spoken));
  click($('btn-stop'));
  window.__ttsReady(true);
});

await check('闯关：建关卡 → 出题 → 答对得星', async () => {
  click(doc.querySelector('[data-tab="add"]'));
  type($('text'), 'sound n. 声音\nblame vt. 责备\nrefuse vt./vi. 拒绝\nreply vi. 答复');
  click($('btn-ingest'));
  click(doc.querySelector('[data-tab="quest"]'));
  await tick(20);
  click($('btn-quest-new'));
  $('quest-name').value = '测试关卡';
  $('quest-source').value = 'all';
  $('quest-count').value = '0';
  click($('btn-quest-start'));
  await tick(30);
  if ($('quest-play').hidden) throw new Error('没有进入答题界面');
  const options = doc.querySelectorAll('#quest-options .option');
  if (options.length < 2) throw new Error('选项太少：' + options.length);
  const kind = $('quest-kind').textContent;
  const prompt = $('quest-prompt').textContent;
  if (!kind || !prompt) throw new Error('题目没渲染');
  // 找出正确答案
  let answerText = '';
  if (kind === '看词选义') {
    const entry = [{ e: 'sound', c: '声音' }, { e: 'blame', c: '责备' }, { e: 'refuse', c: '拒绝' }, { e: 'reply', c: '答复' }]
      .filter((item) => item.e === prompt)[0];
    answerText = entry ? entry.c : '';
  } else if (kind === '看义选词') {
    const entry = [{ e: 'sound', c: '声音' }, { e: 'blame', c: '责备' }, { e: 'refuse', c: '拒绝' }, { e: 'reply', c: '答复' }]
      .filter((item) => item.c === prompt)[0];
    answerText = entry ? entry.e : '';
  }
  let target = null;
  Array.prototype.forEach.call(options, (node) => {
    if (answerText && node.textContent.trim() === answerText) target = node;
  });
  if (!target) target = options[0];
  click(target);
  await tick(20);
  if ($('quest-feedback').hidden) throw new Error('没有答题反馈');
  if ($('quest-hearts').textContent.indexOf('♥') < 0) throw new Error('机会显示不对');
  if ($('btn-quest-next').hidden) throw new Error('没有「继续」按钮');
});

await check('闯关：答错扣机会，扣到 0 显示结果并记 0 星', async () => {
  // 连续答错直到结束
  let guard = 0;
  while (guard < 12) {
    guard += 1;
    if (!$('quest-result').hidden) break;
    const options = doc.querySelectorAll('#quest-options .option');
    if (options.length === 0) {
      if (!$('btn-quest-next').hidden) { click($('btn-quest-next')); await tick(10); continue; }
      break;
    }
    const kind = $('quest-kind').textContent;
    const prompt = $('quest-prompt').textContent;
    let wrong = null;
    Array.prototype.forEach.call(options, (node) => {
      const text = node.textContent.trim();
      const isAnswer = (kind === '看词选义' && ({ sound: '声音', blame: '责备', refuse: '拒绝', reply: '答复' }[prompt] === text))
        || (kind === '看义选词' && ({ 声音: 'sound', 责备: 'blame', 拒绝: 'refuse', 答复: 'reply' }[prompt] === text));
      if (!isAnswer && !wrong) wrong = node;
    });
    if (!wrong) wrong = options[0];
    click(wrong);
    await tick(20);
    if (! $('btn-quest-next').hidden) { click($('btn-quest-next')); await tick(15); }
  }
  await tick(700);
  if ($('quest-result').hidden) throw new Error('机会用完没有显示结果');
  if ($('quest-stars').textContent.indexOf('★') < 0) throw new Error('星星没渲染');
  const stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  if (!Array.isArray(stored.levels) || stored.levels.length === 0) throw new Error('关卡没存进 localStorage');
  if (stored.levels[0].plays < 1) throw new Error('挑战次数没累加');
});

function setQuestForm({ name, types, countCustom, hearts, timer, order, replay }) {
  click(doc.querySelector('[data-tab="quest"]'));
  return (async () => {
    await tick(10);
    if (!$('quest-result').hidden) { click($('btn-quest-back')); await tick(15); }
    click($('btn-quest-new'));
    await tick(10);
    $('quest-name').value = name;
    $('quest-source').value = 'all';
    $('quest-count').value = '0';
    $('quest-count-custom').value = countCustom ? String(countCustom) : '';
    Array.prototype.forEach.call(doc.querySelectorAll('#quest-types input'), (node) => {
      node.checked = types.indexOf(node.value) >= 0;
    });
    $('quest-heart-limit').value = String(hearts);
    $('quest-timer').value = String(timer || 0);
    $('quest-order').value = order || 'random';
    $('quest-replay').checked = !!replay;
    click($('btn-quest-start'));
    await tick(30);
  })();
}

await check('闯关：题型只勾一种时，出的题全是那一种', async () => {
  await setQuestForm({ name: '单选题型', types: ['zh2en'], countCustom: 4, hearts: 0 });
  if ($('quest-play').hidden) throw new Error('没进入答题');
  for (let round = 0; round < 3; round += 1) {
    if ($('quest-kind').textContent !== '看义选词') throw new Error('题型不对：' + $('quest-kind').textContent);
    const option = doc.querySelector('#quest-options .option');
    if (!option) throw new Error('没有选项');
    click(option);
    await tick(15);
    if ($('btn-quest-next').hidden) throw new Error('没有继续按钮');
    click($('btn-quest-next'));
    await tick(15);
  }
  click($('btn-quest-quit'));
  await tick(10);
});

await check('闯关：无限机会时不扣心、答错也不结束', async () => {
  await setQuestForm({ name: '无限机会', types: ['en2zh'], countCustom: 5, hearts: 0 });
  if ($('quest-hearts').textContent.trim() !== '∞') throw new Error('无限机会没显示 ∞：' + $('quest-hearts').textContent);
  for (let round = 0; round < 3; round += 1) {
    const options = doc.querySelectorAll('#quest-options .option');
    if (!options.length) break;
    click(options[0]);
    await tick(15);
    if ($('quest-hearts').textContent.trim() !== '∞') throw new Error('无限机会被扣了');
    if (!$('quest-result').hidden) throw new Error('无限机会不该结束');
    if (!$('btn-quest-next').hidden) { click($('btn-quest-next')); await tick(15); }
  }
  click($('btn-quest-quit'));
  await tick(10);
});

await check('闯关：每题限时到点自动判错', async () => {
  await setQuestForm({ name: '限时关', types: ['en2zh'], countCustom: 5, hearts: 3, timer: 5 });
  const timerNode = $('quest-timer');
  if (timerNode.hidden) throw new Error('倒计时没显示');
  if (!/5s|4s/.test(timerNode.textContent)) throw new Error('倒计时文案不对：' + timerNode.textContent);
  await new Promise((resolve) => setTimeout(resolve, 6200));
  if ($('quest-feedback').hidden) throw new Error('到点没有反馈');
  if (!$('quest-feedback').textContent.includes('时间到')) throw new Error('没提示超时：' + $('quest-feedback').textContent);
  if ($('quest-hearts').textContent.split('♥').length - 1 !== 2) throw new Error('超时没扣机会：' + $('quest-hearts').textContent);
  click($('btn-quest-quit'));
  await tick(10);
});

await check('闯关：错题重练把答错的题再出一遍', async () => {
  await setQuestForm({ name: '错题重练', types: ['en2zh'], countCustom: 4, hearts: 0, replay: true });
  // 先故意答错第一题
  const prompt = $('quest-prompt').textContent;
  const answerMap = { sound: '声音', blame: '责备', refuse: '拒绝', reply: '答复' };
  let chosen = false;
  Array.prototype.forEach.call(doc.querySelectorAll('#quest-options .option'), (node) => {
    if (!chosen && node.textContent.trim() !== answerMap[prompt]) { click(node); chosen = true; }
  });
  await tick(20);
  if (!$('quest-feedback').textContent.includes('答案是')) throw new Error('答错没反馈');

  // 一直答下去，直到进入重练（进度回到 1 / N）或意外结算
  let guard = 0;
  let replayed = false;
  while (guard < 12) {
    guard += 1;
    const options = Array.prototype.slice.call(doc.querySelectorAll('#quest-options .option'));
    const fresh = options.filter((node) => !node.disabled);
    if (fresh.length > 0) {
      click(fresh[0]);
      await tick(20);
      if (/^1 \//.test($('quest-counter').textContent) && guard > 1) { replayed = true; break; }
      continue;
    }
    if (!$('btn-quest-next').hidden) {
      click($('btn-quest-next'));
      await tick(20);
      if (/^1 \//.test($('quest-counter').textContent) && guard > 1) { replayed = true; break; }
      continue;
    }
    break;
  }
  if (!$('quest-result').hidden) throw new Error('错题重练没先练错题，直接结算了');
  if (!replayed) throw new Error('没有进入错题重练：' + $('quest-counter').textContent);
  if ($('quest-play').hidden) throw new Error('错题重练没有回到答题界面');
  click($('btn-quest-quit'));
  await tick(10);
});

await check('闯关：可以改已有关卡的配置', async () => {
  click(doc.querySelector('[data-tab="quest"]'));
  await tick(15);
  const edit = doc.querySelector('[data-edit-level]');
  if (!edit) throw new Error('关卡卡片没有「改」按钮');
  click(edit);
  await tick(15);
  if ($('quest-create').hidden) throw new Error('编辑面板没打开');
  if ($('quest-name').value.trim() === '') throw new Error('名字没预填');
  $('quest-heart-limit').value = '5';
  click($('btn-quest-start'));
  await tick(30);
  if ($('quest-play').hidden) throw new Error('保存后没开始答题');
  const hearts = $('quest-hearts').textContent;
  if (hearts.split('♥').length - 1 !== 5) throw new Error('机会数没按新配置：' + hearts);
  click($('btn-quest-quit'));
  await tick(10);
  const stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  if (!stored.levels.some((level) => Number(level.hearts) === 5)) throw new Error('配置没落盘');
});

await check('闯关：关卡列表显示星星并可再次开始', async () => {
  click($('btn-quest-back'));
  await tick(20);
  const rows = doc.querySelectorAll('[data-start-level]');
  if (rows.length === 0) throw new Error('关卡列表为空');
  if (!doc.querySelector('.quest-row-stars')) throw new Error('没有星级标记');
  click(rows[0]);
  await tick(30);
  if ($('quest-play').hidden) throw new Error('再次开始没进入答题');
  click($('btn-quest-quit'));
  await tick(10);
});

await check('闯关：听音题自动朗读，可点「再听一遍」', async () => {
  // 明确用内置在线音色，保证「听音辨词」题型会出现
  click($('btn-settings-top'));
  await tick(10);
  $('engine').value = 'edge';
  $('engine').dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(20);
  click($('btn-settings-done'));
  await tick(10);

  click(doc.querySelector('[data-tab="quest"]'));
  await tick(20);
  if (!$('quest-result').hidden) { click($('btn-quest-back')); await tick(20); }
  click($('btn-quest-new'));
  $('quest-name').value = '听音关卡';
  $('quest-source').value = 'all';
  $('quest-count').value = '4';
  spoken.length = 0;
  click($('btn-quest-start'));
  await tick(30);
  if ($('quest-play').hidden) throw new Error('没有进入答题界面');

  let sawListen = false;
  let guard = 0;
  while (guard < 8) {
    guard += 1;
    if (!$('quest-result').hidden) break;
    if ($('quest-kind').textContent === '听音辨词') {
      sawListen = true;
      if ($('quest-listen').hidden) throw new Error('听音题没显示「再听一遍」');
      if (!spoken.some((item) => item.edge)) throw new Error('进入听音题没有自动朗读：' + JSON.stringify(spoken));
      spoken.length = 0;
      click($('quest-listen'));
      await tick(20);
      if (!spoken.some((item) => item.edge)) throw new Error('「再听一遍」没有触发朗读：' + JSON.stringify(spoken));
      break;
    }
    if ($('quest-listen').hidden === false) throw new Error('非听音题不该显示「再听一遍」');
    const options = doc.querySelectorAll('#quest-options .option');
    if (options.length === 0) break;
    click(options[0]);
    await tick(20);
    if (!$('btn-quest-next').hidden) { click($('btn-quest-next')); await tick(20); }
  }
  if (!sawListen) throw new Error('4 道题里没有出现听音题');
  click($('btn-quest-quit'));
  await tick(20);
});

await check('闯关：选项数可调，连击显示，连对 3 题回一颗心', async () => {
  click(doc.querySelector('[data-tab="add"]'));
  type($('text'), 'alpha n. 阿尔法\nbeta n. 贝塔\ngamma n. 伽马\ndelta n. 德尔塔\necho n. 回声');
  click($('btn-ingest'));
  await tick(20);
  await setQuestForm({ name: '连击关', types: ['en2zh'], countCustom: 5, hearts: 1, replay: false });
  $('quest-options-count').value = '2';
  // setQuestForm 已经点了开始，这里重新开一关以带上选项数
  click($('btn-quest-quit'));
  await tick(15);
  await setQuestForm({ name: '连击关2', types: ['en2zh'], countCustom: 5, hearts: 1, replay: false });
  // 选项数在开始前设置：直接重走一次表单
  click($('btn-quest-quit'));
  await tick(15);
  click($('btn-quest-new'));
  await tick(15);
  $('quest-name').value = '连击关3';
  $('quest-source').value = 'all';
  $('quest-count').value = '0';
  $('quest-count-custom').value = '5';
  Array.prototype.forEach.call(doc.querySelectorAll('#quest-types input'), (node) => { node.checked = node.value === 'en2zh'; });
  $('quest-heart-limit').value = '3';
  $('quest-timer').value = '0';
  $('quest-order').value = 'random';
  $('quest-replay').checked = false;
  $('quest-options-count').value = '2';
  click($('btn-quest-start'));
  await tick(30);
  if ($('quest-play').hidden) throw new Error('没进入答题');

  const map = { alpha: '阿尔法', beta: '贝塔', gamma: '伽马', delta: '德尔塔', echo: '回声' };
  const answer = () => {
    const prompt = $('quest-prompt').textContent.trim();
    let target = null;
    Array.prototype.forEach.call(doc.querySelectorAll('#quest-options .option'), (node) => {
      if (node.textContent.trim() === map[prompt]) target = node;
    });
    if (!target) throw new Error('选项里找不到正确答案：' + prompt);
    click(target);
  };
  // 先答错一题掉一颗心，才看得出连对回心
  const firstPrompt = $('quest-prompt').textContent.trim();
  let wrongTarget = null;
  Array.prototype.forEach.call(doc.querySelectorAll('#quest-options .option'), (node) => {
    if (!wrongTarget && node.textContent.trim() !== map[firstPrompt]) wrongTarget = node;
  });
  click(wrongTarget);
  await tick(20);
  if ($('quest-hearts').textContent.split('♥').length - 1 !== 2) throw new Error('答错没扣心：' + $('quest-hearts').textContent);
  click($('btn-quest-next'));
  await tick(20);

  for (let round = 1; round <= 3; round += 1) {
    if (doc.querySelectorAll('#quest-options .option').length !== 2) throw new Error('选项数不是 2：' + doc.querySelectorAll('#quest-options .option').length);
    answer();
    await tick(20);
    if (round === 1) {
      if (!$('quest-combo').hidden) throw new Error('连击不该在 1 连时显示');
      if ($('quest-hearts').textContent.split('♥').length - 1 !== 2) throw new Error('连对 1 题心数不该变');
    } else if (round === 2) {
      if ($('quest-combo').hidden || !$('quest-combo').textContent.includes('×2')) throw new Error('连击显示不对：' + $('quest-combo').textContent);
    } else {
      if (!$('quest-feedback').textContent.includes('回 1 颗心')) throw new Error('连对 3 题没回心：' + $('quest-feedback').textContent);
      if ($('quest-hearts').textContent.split('♥').length - 1 !== 3) throw new Error('回心后心数不对：' + $('quest-hearts').textContent);
    }
    if (!$('btn-quest-next').hidden) { click($('btn-quest-next')); await tick(20); }
  }
  click($('btn-quest-quit'));
  await tick(15);
});

await check('闯关：错词本自动收集、能开错词关、能移出', async () => {
  await setQuestForm({ name: '错词来源', types: ['en2zh'], countCustom: 5, hearts: 0, replay: false });
  if ($('quest-play').hidden) throw new Error('没进入答题');
  const map = { alpha: '阿尔法', beta: '贝塔', gamma: '伽马', delta: '德尔塔', echo: '回声' };
  let wrongCount = 0;
  for (let guard = 0; guard < 8 && wrongCount < 3; guard += 1) {
    const prompt = $('quest-prompt').textContent.trim();
    let target = null;
    Array.prototype.forEach.call(doc.querySelectorAll('#quest-options .option'), (node) => {
      if (node.textContent.trim() !== map[prompt]) target = target || node;
    });
    if (!target) break;
    click(target);
    await tick(20);
    wrongCount += 1;
    let clickNext = false;
    Array.prototype.forEach.call(doc.querySelectorAll('#quest-options .option'), (node) => {
      clickNext = clickNext || node.disabled;
    });
    if (clickNext && !$('btn-quest-next').hidden) { click($('btn-quest-next')); await tick(20); }
  }
  click($('btn-quest-quit'));
  await tick(20);

  const stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  const mistakeKeys = Object.keys(stored.mistakes || {});
  if (mistakeKeys.length < 3) throw new Error('错词没收进本子：' + mistakeKeys.length);
  if (!stored.mistakes[mistakeKeys[0]].count) throw new Error('错词没记次数');

  if ($('mistake-block').hidden) throw new Error('错词本没显示');
  if (!doc.querySelector('.mistake-row')) throw new Error('错词本没有行');
  click($('btn-mistake-start'));
  await tick(30);
  if ($('quest-play').hidden) throw new Error('用错词没开成关');
  click($('btn-quest-quit'));
  await tick(20);
  if (!doc.querySelector('.mistake-row')) throw new Error('错词本行丢了');

  const removeBtn = doc.querySelector('[data-mistake-remove]');
  click(removeBtn);
  await tick(20);
  const after = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  if (Object.keys(after.mistakes || {}).length !== mistakeKeys.length - 1) throw new Error('移出没生效');
});

await check('外观自定义：主题色/圆角/密度/字体/显示开关', async () => {
  click($('btn-settings-top'));
  await tick(10);
  const swatch = doc.querySelector('[data-palette="jade"].swatch');
  click(swatch);
  await tick(10);
  if (doc.documentElement.getAttribute('data-palette') !== 'jade') throw new Error('主题色没生效');
  if (swatch.getAttribute('aria-pressed') !== 'true') throw new Error('色板选中态没更新');

  $('radius').value = 'lg';
  $('radius').dispatchEvent(new window.Event('change', { bubbles: true }));
  $('density').value = 'cozy';
  $('density').dispatchEvent(new window.Event('change', { bubbles: true }));
  $('heading-font').value = 'sans';
  $('heading-font').dispatchEvent(new window.Event('change', { bubbles: true }));
  $('motion').value = 'reduced';
  $('motion').dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(20);
  const root = doc.documentElement;
  if (root.getAttribute('data-radius') !== 'lg') throw new Error('圆角没生效');
  if (root.getAttribute('data-density') !== 'cozy') throw new Error('密度没生效');
  if (root.getAttribute('data-font') !== 'sans') throw new Error('字体没生效');
  if (root.getAttribute('data-motion') !== 'reduced') throw new Error('动效开关没生效');

  $('show-initial').checked = false;
  $('show-initial').dispatchEvent(new window.Event('change', { bubbles: true }));
  $('show-stats').checked = false;
  $('show-stats').dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(20);
  if (!root.classList.contains('hide-initial')) throw new Error('首字母开关没生效');
  if (!root.classList.contains('hide-stats')) throw new Error('统计开关没生效');

  const stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  if (stored.settings.palette !== 'jade') throw new Error('主题色没落盘');
  if (stored.settings.density !== 'cozy') throw new Error('密度没落盘');
  click($('btn-settings-done'));
});

await check('主题色作用范围：默认铺到标题标签，可切全部文字/只预览', async () => {
  click($('btn-settings-top'));
  await tick(10);
  const root = doc.documentElement;
  if (root.getAttribute('data-accent-scope') !== 'text') throw new Error('默认没铺到标题：' + root.getAttribute('data-accent-scope'));

  const scope = $('accent-scope');
  if (scope.value !== 'text') throw new Error('设置项没回填：' + scope.value);
  scope.value = 'all';
  scope.dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(20);
  if (root.getAttribute('data-accent-scope') !== 'all') throw new Error('全部文字没生效');

  scope.value = 'off';
  scope.dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(20);
  if (root.getAttribute('data-accent-scope') !== 'off') throw new Error('关闭没生效');

  const stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  if (stored.settings.accentScope !== 'off') throw new Error('作用范围没落盘');

  scope.value = 'text';
  scope.dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(20);
  if (root.getAttribute('data-accent-scope') !== 'text') throw new Error('切回标题没生效');
  click($('btn-settings-done'));
});

await check('日语：含假名的词表自动识别，按首字分组，词性标记切开汉字词', async () => {
  click(doc.querySelector('[data-tab="add"]'));
  $('lang').value = 'auto';
  type($('text'), 'りんご n. 苹果\nたべる vt. 吃\nがっこう n. 学校\n学校 n. 学校');
  click($('btn-ingest'));
  await tick(10);
  const stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  const batch = stored.batches[0];
  if (batch.language !== 'ja') throw new Error('没识别成日语：' + batch.language);
  if (!batch.title.startsWith('日语词表')) throw new Error('标题没写日语：' + batch.title);
  const apple = batch.entries.filter((item) => item.english === 'りんご')[0];
  if (!apple || apple.chinese !== '苹果' || apple.pos !== 'n.') throw new Error('りんご 没解析对：' + JSON.stringify(apple));
  if (apple.lang !== 'ja' || apple.initial !== 'り' || apple.category !== '首字 り') throw new Error('分组不对：' + JSON.stringify(apple));
  const school = batch.entries.filter((item) => item.english === '学校')[0];
  if (!school || school.chinese !== '学校') throw new Error('汉字词 学校 没切开：' + JSON.stringify(school));
  if (rows().length !== 4) throw new Error('词条行数不对：' + rows().length);
  if (!texts().includes('首字 り')) throw new Error('页面没按首字分组');
});

await check('日语：朗读用日语语音、不拼字母，释义仍用中文语音', async () => {
  const row = Array.prototype.slice.call(rows()).filter((node) => node.textContent.includes('りんご'))[0];
  if (!row) throw new Error('找不到 りんご 那一行');
  spoken.length = 0;
  click(row.querySelector('[data-play]'));
  await tick(50);
  const first = spoken.filter((item) => !item.stop)[0];
  if (!first || first.text !== 'りんご') throw new Error('第一段不是日语单词：' + JSON.stringify(first));
  if (first.voice !== 'ja-JP-NanamiNeural') throw new Error('没用日语语音：' + first.voice);
  window.__ttsEvent('onDone', first.id);
  await tick(450);
  const list = spoken.filter((item) => !item.stop);
  if (list.some((item) => /^[a-z]/.test(item.text))) throw new Error('日语不该拼字母：' + JSON.stringify(list.map((i) => i.text)));
  const meaning = list[1];
  if (!meaning || meaning.text !== '苹果' || meaning.voice !== 'zh-CN-XiaoxiaoNeural') throw new Error('释义段不对：' + JSON.stringify(meaning));
  click($('btn-stop'));

  // 换发音者
  click($('btn-settings-top'));
  await tick(10);
  $('ja-voice').value = 'ja-JP-KeitaNeural';
  $('ja-voice').dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(20);
  click($('btn-settings-done'));
  await tick(10);
  const rowAgain = Array.prototype.slice.call(rows()).filter((node) => node.textContent.includes('りんご'))[0];
  spoken.length = 0;
  click(rowAgain.querySelector('[data-play]'));
  await tick(50);
  const voiced = spoken.filter((item) => !item.stop)[0];
  if (!voiced || voiced.voice !== 'ja-JP-KeitaNeural') throw new Error('日语发音者没切换：' + JSON.stringify(voiced));
  click($('btn-stop'));
  const stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  if (stored.settings.jaVoice !== 'ja-JP-KeitaNeural') throw new Error('日语发音者没落盘');
});

await check('日语：导出的六字段表头写日文原文/首字，朗读导出不拼字母', async () => {
  click(doc.querySelector('[data-tab="export"]'));
  await tick(10);
  saved.length = 0;
  click($('btn-export-md'));
  await tick(10);
  if (!saved.length || !saved[0].content.includes('日文原文')) throw new Error('Markdown 表头没写日文原文：' + (saved[0] && saved[0].content.slice(0, 80)));
  if (!saved[0].content.includes('首字')) throw new Error('Markdown 表头没写首字');

  renderCalls.length = 0;
  click($('btn-export-audio'));
  await tick(250);
  if (renderCalls.length !== 4) throw new Error('导出没逐条调用 renderEntry：' + renderCalls.length);
  const call = renderCalls.filter((item) => item.english === 'りんご')[0];
  if (!call) throw new Error('没导出 りんご');
  if (call.letters !== '') throw new Error('日语拼读该为空：' + JSON.stringify(call));
  if (call.accent !== 'ja-JP-KeitaNeural') throw new Error('导出没用日语音色：' + call.accent);
  if (call.chinese !== '苹果') throw new Error('导出没带中文释义');
  click(doc.querySelector('[data-tab="list"]'));
  await tick(10);
});

await check('日语：闯关听音题自动用日语语音朗读', async () => {
  await setQuestForm({ name: '日语听音', types: ['listen'], countCustom: 3, hearts: 3 });
  if ($('quest-play').hidden) throw new Error('没进入日语闯关');
  if ($('quest-kind').textContent !== '听音辨词') throw new Error('题型不对：' + $('quest-kind').textContent);
  spoken.length = 0;
  click($('quest-listen'));
  await tick(30);
  const item = spoken.filter((x) => !x.stop)[0];
  if (!item || item.voice !== 'ja-JP-KeitaNeural') throw new Error('听音题没用日语音色：' + JSON.stringify(item));
  click($('btn-quest-quit'));
  await tick(10);
  click(doc.querySelector('[data-tab="list"]'));
  await tick(10);
});

await check('英语词根词缀：面板显示 Wiktionary 构词拆分与派生词', async () => {
  click(doc.querySelector('[data-tab="add"]'));
  $('lang').value = 'auto';
  type($('text'), 'happy adj. 快乐的\nunhappy adj. 不快乐的\nblame vt. 责备');
  click($('btn-ingest'));
  await tick(20);
  const happyRow = Array.prototype.slice.call(rows()).filter((node) => {
    const en = node.querySelector('.en');
    return en && en.textContent.trim() === 'happy';
  })[0];
  if (!happyRow) throw new Error('找不到 happy 那一行');
  const morphBtn = happyRow.querySelector('[data-morph]');
  if (!morphBtn) throw new Error('英语行没有「词根」按钮');
  lookupCalls.length = 0;
  click(morphBtn);
  await tick(60);
  if ($('morph-panel').hidden) throw new Error('面板没打开');
  if ($('morph-word').textContent !== 'happy') throw new Error('词不对：' + $('morph-word').textContent);
  const wiki = $('morph-wiki').textContent;
  if (!wiki.includes('派生词（4 个）')) throw new Error('派生词数量不对：' + wiki);
  if (!wiki.includes('happily') || !wiki.includes('happiness') || !wiki.includes('unhappy')) throw new Error('派生词缺失：' + wiki);
  if (!wiki.includes('hap') || !wiki.includes('-y')) throw new Error('构词拆分缺失：' + wiki);
  if (!wiki.includes('fortunate')) throw new Error('词源文本缺失：' + wiki);
  if (!$('morph-note').textContent.includes('Wiktionary')) throw new Error('缺少 Wiktionary 出处');
  if (lookupCalls.length !== 1) throw new Error('查词次数不对：' + lookupCalls.length);

  // 关掉再开：应该走缓存，不再请求
  click($('btn-morph-close'));
  if (!$('morph-panel').hidden) throw new Error('关闭没生效');
  click(morphBtn);
  await tick(40);
  if (lookupCalls.length !== 1) throw new Error('重复打开又查了一次：' + lookupCalls.length);
  click($('btn-morph-close'));
});

await check('英语词根词缀：本地词缀表离线也能拆出前缀/后缀', async () => {
  click(doc.querySelector('[data-tab="add"]'));
  $('lang').value = 'auto';
  type($('text'), 'unhappiness n. 不幸福');
  click($('btn-ingest'));
  await tick(20);
  const row = rows()[0];
  click(row.querySelector('[data-morph]'));
  await tick(60);
  const local = $('morph-local').textContent;
  if (!local.includes('un-') || !local.includes('-ness') || !local.includes('happi')) throw new Error('本地拆词不对：' + local);
  if (!$('morph-local').textContent.includes('前缀') && !local.includes('不；相反')) throw new Error('没有中文含义');
  const wiki = $('morph-wiki').textContent;
  if (!wiki.includes('unhappy') || !wiki.includes('+')) throw new Error('Wiktionary 拆分不对：' + wiki);
  click($('btn-morph-close'));
});

await check('英语词根词缀：查不到时给出降级提示，面板仍可用', async () => {
  click(doc.querySelector('[data-tab="add"]'));
  type($('add-text'), 'blame vt. 责备');
  click($('btn-add-submit'));
  await tick(20);
  click(doc.querySelector('[data-tab="list"]'));
  await tick(20);
  const blameRow = Array.prototype.slice.call(rows()).filter((node) => {
    const en = node.querySelector('.en');
    return en && en.textContent.trim() === 'blame';
  })[0];
  if (!blameRow) throw new Error('找不到 blame 行');
  click(blameRow.querySelector('[data-morph]'));
  await tick(60);
  if (!$('morph-wiki').textContent.includes('没查到 Wiktionary 词源')) throw new Error('没有降级提示：' + $('morph-wiki').textContent);
  if ($('morph-panel').hidden) throw new Error('查不到就关掉面板了');
  click($('btn-morph-close'));
  click(doc.querySelector('[data-tab="list"]'));
});

await check('备份恢复：关卡一起恢复；坏文件/写不进去都不覆盖现有数据', async () => {
  function feedRestore(obj) {
    const file = new window.File([JSON.stringify(obj)], 'backup.json', { type: 'application/json' });
    const input = $('restore-file');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
  }
  const good = {
    app: 'wordlesson', version: 3,
    batches: [{ id: 'bk1', title: '恢复的词表', language: 'en', createdAt: '', entries: [
      { id: 'x1', seq: 1, category: '首字母 A', initial: 'A', pos: 'n.', english: 'apple', chinese: '苹果', mastered: false, lang: 'en' },
    ] }],
    settings: { theme: 'dark' }, currentId: 'bk1', reviewedToday: { date: '', count: 0 },
    levels: [{ id: 'lv9', name: '恢复的关卡', batchId: 'bk1', entryIds: ['x1'], types: ['en2zh'], count: 0, optionCount: 4, hearts: 3, timerSeconds: 0, order: 'random', replayWrong: false, plays: 0, bestStars: 0, bestScore: 0 }],
    mistakes: { apple: { english: 'apple', chinese: '苹果', count: 2, at: '' } },
  };
  feedRestore(good);
  await tick(100);
  let stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  if (stored.batches[0].id !== 'bk1') throw new Error('备份词表没恢复');
  if (stored.levels.length !== 1 || stored.levels[0].id !== 'lv9') throw new Error('关卡没从备份恢复：' + JSON.stringify(stored.levels));
  if (!stored.mistakes.apple) throw new Error('错词本没从备份恢复');
  if (stored.settings.theme !== 'dark') throw new Error('设置没恢复');

  // 坏文件：batches 里的词表缺 entries → 放弃，不动数据
  feedRestore({ app: 'wordlesson', batches: [{ id: 'bad', title: '坏的' }] });
  await tick(100);
  stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  if (stored.batches[0].id !== 'bk1') throw new Error('坏备份覆盖了现有数据');
  if (!$('backup-note').textContent.includes('恢复失败')) throw new Error('坏备份没提示：' + $('backup-note').textContent);

  // 写不进去：模拟配额满，恢复必须回滚
  const originalSet = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = function () { throw new Error('QuotaExceededError'); };
  feedRestore(Object.assign({}, good, { batches: [Object.assign({}, good.batches[0], { id: 'bk2', title: '另一份' })] }));
  await tick(100);
  window.Storage.prototype.setItem = originalSet;
  stored = JSON.parse(window.localStorage.getItem('wordlesson.app.v2'));
  if (stored.batches[0].id !== 'bk1') throw new Error('写不进去时没回滚：' + stored.batches[0].id);
  if (!$('backup-note').textContent.includes('已保持恢复前的数据')) throw new Error('写失败提示不对：' + $('backup-note').textContent);
});

await check('清除数据后回到空状态', () => {
  click($('btn-clear'));
  if (rows().length !== 0) throw new Error('还有词条');
  if ($('empty').hidden) throw new Error('空状态没回来');
  if ($('batch-list').textContent.trim() !== '') throw new Error('历史没清空');
});

console.log(`\n用例：${passed + failed} 个，通过 ${passed}，失败 ${failed}`);
if (failed > 0) process.exitCode = 1;
