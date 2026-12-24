// 录 README 演示：真实 Chromium 打开 assets/index.html（假 Native 桥，只演示界面与交互）。
// 跑法：node tools/record-demo.mjs   → 生成 docs/demo.gif、docs/screenshots/*.png
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const docs = join(root, 'docs');
const shotsDir = join(docs, 'screenshots');
const tmp = join(docs, '.video-tmp');
mkdirSync(shotsDir, { recursive: true });
if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });

const now = Date.now();
const day = 86400000;
const seed = {
  batches: [
    {
      id: 'b_en',
      title: '中考核心高频词',
      language: 'en',
      createdAt: new Date(now - 2 * day).toISOString(),
      entries: [
        { id: 'e1', seq: 1, category: '首字母 S', initial: 'S', pos: 'n.；系动词', english: 'sound', chinese: '声音；听起来', mastered: true, lang: 'en', memory: { reps: 3, interval: 7, due: now + 6 * day, last: now - day, lapses: 0 } },
        { id: 'e2', seq: 2, category: '首字母 B', initial: 'B', pos: 'vt.；n.', english: 'blame', chinese: '责备；责怪', mastered: false, lang: 'en' },
        { id: 'e3', seq: 3, category: '首字母 R', initial: 'R', pos: 'vt./vi.', english: 'refuse', chinese: '拒绝', mastered: false, lang: 'en' },
        { id: 'e4', seq: 4, category: '首字母 R', initial: 'R', pos: 'vi.；n.', english: 'reply', chinese: '答复；回复', mastered: false, lang: 'en' },
        { id: 'e5', seq: 5, category: '首字母 R', initial: 'R', pos: 'n.', english: 'roommate', chinese: '室友', mastered: true, lang: 'en' },
      ],
    },
    {
      id: 'b_ja',
      title: '日语词表 · JLPT N5',
      language: 'ja',
      createdAt: new Date(now - day).toISOString(),
      entries: [
        { id: 'j1', seq: 1, category: '首字 り', initial: 'り', pos: 'n.', english: 'りんご', chinese: '苹果', mastered: false, lang: 'ja' },
        { id: 'j2', seq: 2, category: '首字 た', initial: 'た', pos: 'vt.', english: 'たべる', chinese: '吃', mastered: false, lang: 'ja' },
        { id: 'j3', seq: 3, category: '首字 が', initial: 'が', pos: 'n.', english: 'がっこう', chinese: '学校', mastered: false, lang: 'ja' },
        { id: 'j4', seq: 4, category: '首字 学', initial: '学', pos: 'n.', english: '学校', chinese: '学校', mastered: false, lang: 'ja' },
      ],
    },
  ],
  settings: { accent: 'en-GB', zhLang: 'zh-CN', jaVoice: 'ja-JP-NanamiNeural', rate: 1, pitch: 1, letterGap: 0.06, gap: 0.28, repeat: 1, spell: true, speakZh: true, theme: 'light', fontScale: 1, engine: 'edge', palette: 'cinnabar', accentScope: 'text', radius: 'md', density: 'normal', headingFont: 'serif', motion: 'full', showInitial: true, showCategory: true, showSeq: true, showStats: true },
  currentId: 'b_en',
  reviewedToday: { date: '', count: 12 },
  levels: [
    { id: 'lv1', name: '中考冲刺 · 听音辨词', batchId: 'b_en', batchTitle: '中考核心高频词', entryIds: ['e1', 'e2', 'e3', 'e4', 'e5'], types: ['en2zh', 'zh2en', 'listen'], count: 0, optionCount: 4, hearts: 3, timerSeconds: 10, order: 'random', replayWrong: true, createdAt: new Date(now - day).toISOString(), bestStars: 2, bestScore: 80, plays: 4 },
  ],
  mistakes: {
    blame: { english: 'blame', chinese: '责备；责怪', count: 3, at: new Date(now - 3600000).toISOString() },
    refuse: { english: 'refuse', chinese: '拒绝', count: 2, at: new Date(now - 7200000).toISOString() },
    reply: { english: 'reply', chinese: '答复；回复', count: 1, at: new Date(now - 10800000).toISOString() },
  },
};

const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  recordVideo: { dir: tmp, size: { width: 390, height: 844 } },
});
await context.addInitScript((data) => {
  window.Native = {
    ready: () => true,
    languages: () => 'en-GB:1,zh-CN:1',
    platformInfo: () => 'Android 16 · demo',
    speak: (text, lang, rate, pitch, id) => setTimeout(() => window.__ttsEvent('onDone', id), 380),
    speakVoice: (text, voice, rate, id) => setTimeout(() => window.__ttsEvent('onDone', id), 520),
    stop: () => {},
    setEngine: () => {},
    logDiag: () => {},
    writeDiag: () => 'ok:下载/DSH-Go/demo',
    runSelfTest: (id) => setTimeout(() => window.__selfTest(JSON.stringify({
      engine: 'edge', systemReady: false, languages: '', dns: true,
      edge: true, edgeBytes: 11232, edgeCostMs: 2100, edgeError: '',
      edgePath: '/cache/selftest.mp3', http: true, httpBytes: 9100, player: true,
    }), id), 0),
    pickImage: () => {},
    playFile: () => {},
    renderEntry: () => {},
    saveFile: () => 'ok:下载/DSH-Go/demo',
    share: () => {},
  };
  window.confirm = () => true;
  window.scrollTo = () => {};
  window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
  localStorage.setItem('wordlesson.app.v2', JSON.stringify(data));
}, seed);

const page = await context.newPage();
await page.goto('file://' + join(root, 'assets/index.html'));
await page.waitForTimeout(700);

const shot = async (name) => page.screenshot({ path: join(shotsDir, name) });
const pause = (ms) => page.waitForTimeout(ms);

await shot('01-words.png');
await pause(400);

// 词表播放：单词 → 拼读 → 释义
await page.click('[data-play="e2"]');
await pause(1500);
await page.click('#btn-stop');
await pause(250);

// 闯关：新建面板（题型/题量/机会/限时/顺序/错题重练）
await page.click('[data-tab="quest"]');
await pause(500);
await shot('04-quest.png');
await page.click('#btn-quest-new');
await pause(450);
await page.evaluate(() => window.scrollTo(0, 120));
await pause(350);
await shot('05-quest-create.png');
// 只留「看词选义」，答一题
await page.evaluate(() => {
  document.querySelectorAll('#quest-types input').forEach((node) => { node.checked = node.value === 'en2zh'; });
  document.getElementById('quest-name').value = '中考冲刺 · 看词选义';
});
await page.click('#btn-quest-start');
await pause(650);
const correct = { sound: '声音；听起来', blame: '责备；责怪', refuse: '拒绝', reply: '答复；回复', roommate: '室友' };
const prompt = await page.textContent('#quest-prompt');
const answer = correct[prompt.trim()];
if (answer) {
  for (const node of await page.locator('#quest-options .option').all()) {
    if ((await node.textContent()).trim() === answer) { await node.click(); break; }
  }
}
await pause(650);
await shot('03-quest-play.png');
await pause(700);
await page.click('#btn-quest-quit');
await pause(350);

// 加词：日语
await page.click('[data-tab="add"]');
await pause(350);
await shot('06-add.png');
await page.evaluate(() => { document.getElementById('lang').value = 'ja'; });
await page.fill('#text', 'ありがとう n. 谢谢\nおいしい adj. 好吃\nせんせい n. 老师');
await pause(350);
await page.click('#btn-ingest');
await pause(650);
await page.evaluate(() => window.scrollTo(0, 0));
await shot('02-japanese.png');
await page.click('[data-play="' + (await page.getAttribute('[data-play]', 'data-play')) + '"]');
await pause(1000);
await page.click('#btn-stop');
await pause(300);

// 设置：主题色铺到全局文字，切黛青
await page.click('#btn-settings-top');
await pause(450);
await shot('07-settings.png');
await page.click('[data-palette="jade"].swatch');
await pause(450);
await page.screenshot({ path: join(shotsDir, '08-settings-jade.png') });
await page.click('#btn-settings-done');
await pause(450);
await page.evaluate(() => window.scrollTo(0, 0));
await pause(400);

await page.close();
await context.close();
const video = await page.video().path().catch(() => null);
await browser.close();

if (video && existsSync(video)) {
  execFileSync('ffmpeg', ['-y', '-i', video, '-vf',
    'fps=12,scale=340:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=160[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4',
    '-loop', '0', join(docs, 'demo.gif')], { stdio: 'ignore' });
  rmSync(tmp, { recursive: true, force: true });
  console.log('demo.gif 已生成');
} else {
  console.error('没有拿到录屏文件');
  process.exitCode = 1;
}
