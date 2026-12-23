// 负控：确认重叠检测真的能抓到冲突，而不是永远通过
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addInitScript(() => {
  window.Native = { ready: () => true, languages: () => '', platformInfo: () => 'x', speak: () => {}, speakVoice: () => {}, stop: () => {}, pickImage: () => {}, renderEntry: () => {}, playFile: () => {}, setEngine: () => {}, saveFile: () => 'ok:x', share: () => {} };
  localStorage.setItem('wordlesson.app.v2', JSON.stringify({
    batches: [{ id: 'b', title: 't', createdAt: new Date().toISOString(), entries: [
      { id: 'e1', seq: 1, category: '首字母 A', initial: 'A', pos: 'n.', english: 'apple', chinese: '苹果' },
      { id: 'e2', seq: 2, category: '首字母 A', initial: 'A', pos: 'n.', english: 'ant', chinese: '蚂蚁' },
    ] }],
    settings: { theme: 'light', palette: 'cinnabar', radius: 'md', density: 'normal', headingFont: 'serif', motion: 'full', engine: 'edge' },
    currentId: 'b',
  }));
});
const page = await ctx.newPage();
await page.goto('file://' + join(root, 'assets/index.html'));
await page.waitForTimeout(300);

const script = (await import('node:fs')).readFileSync(join(root, 'test/ui-audit.mjs'), 'utf8');
const m = script.match(/const OVERLAP_SCRIPT = `([\s\S]*?)`;/);
const OVERLAP = m[1];

const clean = await page.evaluate(OVERLAP);
console.log('未注入问题时的结果:', clean.length === 0 ? '空（正确）' : clean);

// 注入三个真实冲突
await page.evaluate(() => {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:0;right:0;top:300px;height:120px;background:rgba(0,0,0,.2);z-index:99';
  box.className = 'fake-cover';
  document.body.appendChild(box);
  const group = document.querySelector('.list-tools');
  const btn = document.createElement('button');
  btn.textContent = '挤进来的按钮';
  btn.style.cssText = 'position:absolute;left:0;top:0';
  group.style.position = 'relative';
  group.appendChild(btn);
});
await page.waitForTimeout(150);
const dirty = await page.evaluate(OVERLAP);
console.log('注入冲突后:', dirty.length ? '抓到 ' + dirty.length + ' 处 ✓' : '没抓到 ✗');
dirty.slice(0, 4).forEach((line) => console.log('  -', line));
await browser.close();
