// 大词表性能粗测：真实 Chromium 打开 assets/index.html，种子 500–10000 条，量渲染/搜索/切换耗时。
// 跑法：node tools/bench-list.mjs
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sizes = [500, 2000, 5000, 10000];
const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });

for (const n of sizes) {
  const entries = [];
  for (let i = 0; i < n; i += 1) {
    const word = 'word' + i;
    entries.push({
      id: 'e' + i, seq: i + 1, category: '首字母 W', initial: 'W', pos: 'n.',
      english: word, chinese: '释义' + i, mastered: i % 5 === 0, lang: 'en',
    });
  }
  const seed = {
    batches: [{ id: 'b1', title: '大词表 ' + n, language: 'en', createdAt: new Date().toISOString(), entries }],
    settings: { accent: 'en-GB', zhLang: 'zh-CN', jaVoice: 'ja-JP-NanamiNeural', rate: 1, pitch: 1, letterGap: 0.06, gap: 0.28, repeat: 1, spell: true, speakZh: true, theme: 'light', fontScale: 1, engine: 'edge', palette: 'cinnabar', accentScope: 'text', radius: 'md', density: 'normal', headingFont: 'serif', motion: 'full', showInitial: true, showCategory: true, showSeq: true, showStats: true },
    currentId: 'b1', reviewedToday: { date: '', count: 0 }, levels: [], mistakes: {},
  };
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript((data) => {
    window.Native = {
      ready: () => true, languages: () => 'en-GB:1', platformInfo: () => 'bench',
      speak: () => {}, speakVoice: () => {}, stop: () => {}, setEngine: () => {}, logDiag: () => {},
      writeDiag: () => 'ok', runSelfTest: () => {}, pickImage: () => {}, takePhoto: () => {},
      lookupWord: () => {}, renderEntry: () => {}, playFile: () => {}, saveFile: () => 'ok', share: () => {},
    };
    window.confirm = () => true; window.scrollTo = () => {};
    window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
    localStorage.setItem('wordlesson.app.v2', JSON.stringify(data));
  }, seed);
  const page = await context.newPage();
  const t0 = Date.now();
  await page.goto('file://' + join(root, 'assets/index.html'));
  await page.waitForFunction((count) => document.querySelectorAll('[data-entry]').length === count, n, { timeout: 60000 });
  const loadMs = Date.now() - t0;
  const rows = await page.evaluate(() => document.querySelectorAll('[data-entry]').length);

  // 搜索过滤（最后一个词，DOM 只留 1 行）
  const searchMs = await page.evaluate((target) => {
    const input = document.getElementById('search');
    const a = performance.now();
    input.value = target;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const b = performance.now();
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return Math.round(b - a);
  }, 'word' + (n - 1));

  // 点一个「已掌握」触发整表重渲染
  const toggleMs = await page.evaluate(() => {
    const a = performance.now();
    const btn = document.querySelector('[data-master]');
    if (btn) btn.click();
    return Math.round(performance.now() - a);
  });

  // 切到闯关 tab
  const tabMs = await page.evaluate(() => {
    const a = performance.now();
    document.querySelector('[data-tab="quest"]').click();
    return Math.round(performance.now() - a);
  });

  const storeKB = await page.evaluate(() => Math.round(localStorage.getItem('wordlesson.app.v2').length / 1024));
  console.log(`${String(n).padStart(6)} 条 | 首屏渲染 ${String(loadMs).padStart(5)}ms | 搜索过滤 ${String(searchMs).padStart(4)}ms | 点已掌握整表重渲染 ${String(toggleMs).padStart(4)}ms | 切闯关 ${String(tabMs).padStart(4)}ms | localStorage ${storeKB}KB | DOM 行数 ${rows}`);
  await context.close();
}
await browser.close();
