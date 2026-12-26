// UI 自检：用真实 Chromium 打开 assets/index.html，检查排版与可读性，并留下截图。
// 跑法：node test/ui-audit.mjs
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const shots = join(root, 'shots');
mkdirSync(shots, { recursive: true });

const MOBILE = { width: 390, height: 844 };

const seed = {
  batches: [
    {
      id: 'b_demo',
      title: '中考核心高频词 Day 1',
      createdAt: '2026-12-02T08:00:00.000Z',
      entries: [
        { id: 'e1', seq: 1, category: '首字母 S', initial: 'S', pos: 'n.；系动词', english: 'sound', chinese: '声音；听起来', mastered: true, memory: { reps: 3, interval: 7, due: Date.now() + 604800000, last: Date.now() - 86400000, lapses: 0 } },
        { id: 'e2', seq: 2, category: '首字母 B', initial: 'B', pos: 'vt.；n.', english: 'blame', chinese: '责备；责怪', mastered: false },
        { id: 'e3', seq: 3, category: '首字母 R', initial: 'R', pos: 'vt./vi.', english: 'refuse', chinese: '拒绝', mastered: false },
        { id: 'e4', seq: 4, category: '首字母 R', initial: 'R', pos: 'vi.；n.', english: 'reply', chinese: '答复；回复', mastered: false },
        { id: 'e5', seq: 5, category: '首字母 R', initial: 'R', pos: 'n.', english: 'roommate', chinese: '室友', mastered: true, memory: { reps: 4, interval: 15, due: Date.now() + 1296000000, last: Date.now() - 86400000, lapses: 1 } },
        { id: 'e6', seq: 6, category: '首字母 A', initial: 'A', pos: 'phr.', english: 'according to', chinese: '根据', mastered: false },
        { id: 'e7', seq: 7, category: '首字母 U', initial: 'U', pos: '词性待确认', english: 'unhealthy', chinese: '待补译', mastered: false },
      ],
    },
  ],
  settings: { accent: 'en-GB', zhLang: 'zh-CN', rate: 1, pitch: 1, letterGap: 0.06, gap: 0.28, repeat: 1, spell: true, speakZh: true, theme: 'light', fontScale: 1 },
  currentId: 'b_demo',
  mistakes: {
    blame: { english: 'blame', chinese: '责备；责怪', count: 3, at: '2026-12-19T09:00:00.000Z' },
    refuse: { english: 'refuse', chinese: '拒绝', count: 2, at: '2026-12-19T08:00:00.000Z' },
    reply: { english: 'reply', chinese: '答复；回复', count: 1, at: '2026-12-19T07:00:00.000Z' },
  },
};

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok || !detail ? '' : '\n    ' + detail}`);
}

/** 检查一组元素之间是否互相压住（含 fixed 元素盖内容）。 */
const OVERLAP_SCRIPT = `(() => {
  const visible = (node) => {
    if (!(node instanceof HTMLElement)) return false;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  };
  const label = (node) => {
    const cls = typeof node.className === 'string' ? node.className.split(' ').filter(Boolean).slice(0, 2).join('.') : '';
    const text = (node.textContent || '').trim().slice(0, 12);
    return node.tagName.toLowerCase() + (cls ? '.' + cls : '') + (text ? '“' + text + '”' : '');
  };
  const intersects = (a, b) => {
    const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return x > 2 && y > 2;
  };
  const contains = (parent, child) => parent !== child && parent.contains(child);

  const bad = [];

  // 1) 固定层遮挡：吸顶/底部栏盖住的元素，能不能滚动出来（不能才是真冲突）
  const fixedBars = Array.from(document.querySelectorAll('.tabs, .head')).filter(visible);
  const interactive = Array.from(document.querySelectorAll(
    '.view:not([hidden]) button, .view:not([hidden]) input, .view:not([hidden]) select, .view:not([hidden]) textarea'
  )).filter(visible);
  // 返回 { kind: 'none'|'bar'|'other', who }
  const occluderOf = (node) => {
    const rect = node.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    if (cy < 0 || cy > window.innerHeight) return { kind: 'none' };
    const top = document.elementFromPoint(cx, cy);
    if (!top) return { kind: 'none' };
    if (top === node || node.contains(top) || top.contains(node)) return { kind: 'none' };
    if (fixedBars.some((bar) => bar.contains(top))) return { kind: 'bar', who: label(top) };
    // 其它元素（含 z-index 错乱、透明遮罩）盖住了可交互元素，本身就是冲突
    return { kind: 'other', who: label(top) };
  };
  for (const node of interactive) {
    const probe = occluderOf(node);
    if (probe.kind === 'none') continue;
    node.scrollIntoView({ block: 'center' });
    const again = occluderOf(node);
    if (again.kind === 'other') bad.push('被其它元素盖住（层级错乱）：' + label(node) + ' ← ' + again.who);
    else if (again.kind === 'bar') bad.push('固定层始终盖住：' + label(node));
    window.scrollTo(0, 0);
  }

  // 1b) 提示条只能临时出现，不能挡点击
  for (const toast of Array.from(document.querySelectorAll('.toast')).filter(visible)) {
    const style = getComputedStyle(toast);
    if (style.pointerEvents !== 'none') bad.push('提示条会拦截点击（pointer-events 不是 none）');
    for (const bar of fixedBars) {
      if (bar.classList.contains('tabs') && intersects(toast.getBoundingClientRect(), bar.getBoundingClientRect())) {
        bad.push('提示条压在底部栏上（应上移）');
      }
    }
  }

  // 2) 同一容器内的兄弟按钮互相压住（布局塌陷）
  const groups = ['.head-actions', '.list-tools', '.actions', '.tabs', '.swatches', '.quest-bar', '.metrics', '.stats'];
  for (const selector of groups) {
    for (const group of Array.from(document.querySelectorAll(selector))) {
      if (!visible(group)) continue;
      const kids = Array.from(group.children).filter(visible);
      for (let i = 0; i < kids.length; i += 1) {
        for (let j = i + 1; j < kids.length; j += 1) {
          if (intersects(kids[i].getBoundingClientRect(), kids[j].getBoundingClientRect())) {
            bad.push('同组 ' + label(kids[i]) + ' 与 ' + label(kids[j]) + ' 重叠');
          }
        }
      }
    }
  }

  // 3) 文字被裁掉（overflow 容器里 scrollWidth 超宽）
  for (const node of Array.from(document.querySelectorAll('.view:not([hidden]) *')).filter(visible)) {
    if (node.children.length > 0) continue;
    const style = getComputedStyle(node);
    if (style.overflow !== 'visible') continue;
    if (node.scrollWidth - node.clientWidth > 2) bad.push('文字被裁：' + label(node));
  }

  // 4) 元素超出视口左右边界
  for (const node of Array.from(document.querySelectorAll('.view:not([hidden]) button, .view:not([hidden]) .block, .view:not([hidden]) .card')).filter(visible)) {
    const rect = node.getBoundingClientRect();
    if (rect.left < -1 || rect.right > document.documentElement.clientWidth + 1) {
      bad.push('超出边界：' + label(node) + ' [' + Math.round(rect.left) + ',' + Math.round(rect.right) + ']');
    }
  }

  return Array.from(new Set(bad)).slice(0, 12);
})()`;

const VIEWPORTS = [
  { name: '小屏 360×640', width: 360, height: 640 },
  { name: '常规 390×844', width: 390, height: 844 },
  { name: '大屏 430×932', width: 430, height: 932 },
];

const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
const context = await browser.newContext({ viewport: MOBILE, deviceScaleFactor: 2 });
await context.addInitScript((data) => {
  window.Native = {
    ready: () => true,
    languages: () => 'en-GB:1,en-US:1,en-AU:1,zh-CN:1,zh-TW:0',
    platformInfo: () => 'Android 14 · Playwright',
    speak: () => {},
    stop: () => {},
    pickImage: () => {},
    takePhoto: () => {},
    lookupWord: (word, id) => {
      const text = '==English==\n===Etymology===\nFrom {{prefix|en|un|' + word + '}}.\n====Derived terms====\n{{col|en|' + word + 'ly|' + word + 'ness|un' + word + '}}\n';
      setTimeout(() => window.__lookupResult(id, text, ''), 0);
    },
    renderEntry: () => {},
    playFile: () => {},
    saveFile: () => 'ok:下载/DSH-Go/demo',
    share: () => {},
    runSelfTest: (id) => {
      setTimeout(() => window.__selfTest(JSON.stringify({
        engine: 'edge', systemReady: false, languages: '', dns: true,
        edge: true, edgeBytes: 31536, edgeCostMs: 2100, edgeError: '',
        edgePath: '/cache/selftest.mp3', http: true, httpBytes: 9120, player: true,
      }), id), 0);
    },
  };
  localStorage.setItem('wordlesson.app.v2', JSON.stringify(data));
}, seed);

const page = await context.newPage();
await page.goto('file://' + join(root, 'assets/index.html'));
await page.waitForTimeout(350);

/* ---------------------------------- 工具 --------------------------------- */

async function overflow() {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth };
  });
}

async function clippedText() {
  return page.evaluate(() => {
    const bad = [];
    document.querySelectorAll('.view:not([hidden]) *').forEach((node) => {
      if (!(node instanceof HTMLElement)) return;
      if (node.children.length > 0) return; // 只看叶子节点
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return;
      if (style.overflow !== 'visible') return;
      if (node.scrollWidth - node.clientWidth > 2) bad.push(node.className || node.tagName);
    });
    return bad;
  });
}

async function smallTargets() {
  return page.evaluate(() => {
    const bad = [];
    document.querySelectorAll('button, .tab, .icon, input[type="checkbox"], .select').forEach((raw) => {
      // 复选框的实际点击区是外面的 label
      const node = raw.matches('input[type="checkbox"]') && raw.closest('label') ? raw.closest('label') : raw;
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      if (rect.height < 35.5 || rect.width < 29.5) bad.push(`${node.className || node.tagName}:${Math.round(rect.width)}x${Math.round(rect.height)}`);
    });
    return bad;
  });
}

function contrast(hex1, hex2) {
  const parse = (hex) => {
    const value = hex.trim();
    const match = /^rgba?\(([^)]+)\)$/.exec(value);
    if (match) {
      const [r, g, b] = match[1].split(',').slice(0, 3).map((item) => Number(item));
      return [r, g, b];
    }
    const clean = value.replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
  };
  const lum = ([r, g, b]) => {
    const channel = (value) => {
      const v = value / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const a = lum(parse(hex1));
  const b = lum(parse(hex2));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function colors(selector) {
  return page.evaluate((sel) => {
    const node = document.querySelector(sel);
    if (!node) return null;
    const style = getComputedStyle(node);
    let bg = style.backgroundColor;
    let parent = node;
    while ((bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') && parent.parentElement) {
      parent = parent.parentElement;
      bg = getComputedStyle(parent).backgroundColor;
    }
    return { color: style.color, background: bg };
  }, selector);
}

/* -------------------------------- 词表视图 -------------------------------- */

const scroll = await overflow();
check('页面没有横向溢出', scroll.scrollWidth <= scroll.clientWidth + 1, `${scroll.scrollWidth} > ${scroll.clientWidth}`);
check('词条行都渲染出来', (await page.locator('[data-entry]').count()) === 7);
check('统计进度条有宽度', await page.evaluate(() => (document.getElementById('meter-fill').style.width || '0%') !== '0%'));
const clip = await clippedText();
check('没有文字被截断', clip.length === 0, clip.join(', '));
const tiny = await smallTargets();
check('触控目标不小于 36px 高', tiny.length === 0, tiny.join(', '));

// 英语词根词缀面板
const morphBtn = page.locator('[data-morph]').first();
const hasMorph = await morphBtn.count() > 0;
check('英语词条行有「词根」按钮', hasMorph);
if (hasMorph) {
  await morphBtn.click();
  await page.waitForTimeout(120);
  const morph = await page.evaluate(() => {
    const panel = document.getElementById('morph-panel');
    if (!panel || panel.hidden) return { open: false };
    const close = document.getElementById('btn-morph-close');
    const rect = close.getBoundingClientRect();
    return {
      open: true,
      word: document.getElementById('morph-word').textContent,
      overflow: panel.scrollWidth - panel.clientWidth,
      closeHeight: Math.round(rect.height),
      wiki: document.getElementById('morph-wiki').textContent,
      local: document.getElementById('morph-local').textContent,
      note: document.getElementById('morph-note').textContent,
      chips: panel.querySelectorAll('.morph-chip').length,
    };
  });
  check('词根面板打开并有内容', morph.open && morph.word.length > 0 && morph.chips > 0, JSON.stringify(morph).slice(0, 200));
  check('词根面板无横向溢出', morph.open && morph.overflow <= 1, String(morph.overflow));
  check('词根面板关闭按钮够大', morph.open && morph.closeHeight >= 36, morph.open ? String(morph.closeHeight) : '');
  check('词根面板显示派生词与出处', morph.open && morph.wiki.includes('派生词') && morph.note.includes('Wiktionary'), String(morph.wiki).slice(0, 80));
  await page.screenshot({ path: join(shots, 'morph.png') });
  await page.click('#btn-morph-close');
  await page.waitForTimeout(80);
  check('词根面板能关闭', await page.evaluate(() => document.getElementById('morph-panel').hidden));
}

const chip = await page.evaluate(() => {
  const node = document.getElementById('voice-chip');
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  const mid = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  return {
    hidden: node.hidden, state: node.getAttribute('data-state'),
    text: node.textContent, height: rect.height, width: rect.width,
    overflowed: node.scrollWidth - node.clientWidth > 2,
    coveredBy: mid && !node.contains(mid) ? (mid.className || mid.tagName) : '',
    ellipsis: style.textOverflow === 'ellipsis',
  };
});
check('语音状态条显示并标明可用', !!chip && !chip.hidden && chip.state === 'ok' && chip.text.includes('语音可用'), JSON.stringify(chip));
check('语音状态条不被遮挡', !!chip && chip.coveredBy === '', chip ? chip.coveredBy : '没有这条元素');
check('语音状态条高度够点', !!chip && chip.height >= 36, chip ? String(Math.round(chip.height)) : '');

const bodyColors = await colors('body');
check('正文对比度 ≥ 4.5', contrast(bodyColors.color, bodyColors.background) >= 4.5, `${bodyColors.color} on ${bodyColors.background} = ${contrast(bodyColors.color, bodyColors.background).toFixed(2)}`);
const faint = await colors('.cat');
if (faint) {
  const ratio = contrast(faint.color, faint.background);
  check('次要文字对比度 ≥ 3', ratio >= 3, `${faint.color} on ${faint.background} = ${ratio.toFixed(2)}`);
}
await page.screenshot({ path: join(shots, 'list-light.png'), fullPage: false });

/* 学习模式 */
await page.click('#btn-learn');
await page.waitForTimeout(120);
check('学习模式遮住中文', (await page.locator('.zh.hidden-zh').count()) > 0);
await page.screenshot({ path: join(shots, 'list-learn.png') });
await page.click('#btn-learn');

/* 深色模式 */
await page.click('#btn-settings-top');
await page.waitForTimeout(120);
await page.selectOption('#theme', 'dark');
await page.waitForTimeout(150);
await page.click('#btn-settings-done');
await page.waitForTimeout(120);
const darkColors = await colors('body');
check('深色模式正文对比度 ≥ 4.5', contrast(darkColors.color, darkColors.background) >= 4.5, `${darkColors.color} on ${darkColors.background} = ${contrast(darkColors.color, darkColors.background).toFixed(2)}`);
check('深色模式没有横向溢出', (await overflow()).scrollWidth <= MOBILE.width + 1);
await page.screenshot({ path: join(shots, 'list-dark.png') });
await page.click('#btn-settings-top');
await page.waitForTimeout(120);
await page.selectOption('#theme', 'light');
await page.waitForTimeout(120);

/* 大字模式：最容易撑破 */
await page.fill('#font-scale', '1.25');
await page.dispatchEvent('#font-scale', 'input');
await page.waitForTimeout(150);
await page.click('#btn-settings-done');
await page.waitForTimeout(120);
const bigScroll = await overflow();
check('最大字号下没有横向溢出', bigScroll.scrollWidth <= MOBILE.width + 1, `${bigScroll.scrollWidth} > ${MOBILE.width}`);
const bigClip = await clippedText();
check('最大字号下没有文字被截断', bigClip.length === 0, bigClip.join(', '));
await page.screenshot({ path: join(shots, 'list-large-font.png') });
await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem('wordlesson.app.v2'));
  raw.settings.fontScale = 1;
  localStorage.setItem('wordlesson.app.v2', JSON.stringify(raw));
});
await page.reload();
await page.waitForTimeout(250);

/* 记忆卡片 */
await page.click('[data-tab="review"]');
await page.waitForTimeout(200);
check('复习卡片出现', await page.isVisible('#review-card'));
check('未显示释义前自评按钮禁用', await page.locator('#btn-good').isDisabled());
await page.screenshot({ path: join(shots, 'review-masked.png') });
await page.click('#btn-reveal');
await page.waitForTimeout(120);
check('显示释义后可以自评', await page.locator('#btn-good').isEnabled());
await page.screenshot({ path: join(shots, 'review-revealed.png') });

/* 加词页的两个识图入口：直接拍照 + 从相册选图 */
await page.click('[data-tab="add"]');
await page.waitForTimeout(120);
const ocrButtons = await page.evaluate(() => ['btn-camera', 'btn-ocr'].map((id) => {
  const node = document.getElementById(id);
  if (!node) return { id, missing: true };
  const rect = node.getBoundingClientRect();
  return { id, text: node.textContent.trim(), height: Math.round(rect.height), visible: rect.width > 1 };
}));
check('识图有两个入口且可见', ocrButtons.every((item) => !item.missing && item.visible), JSON.stringify(ocrButtons));
check('识图按钮高度够点', ocrButtons.every((item) => !item.missing && item.height >= 36), JSON.stringify(ocrButtons));

/* 日语入口：语言选择器 + 日语发音者 */
await page.click('[data-tab="add"]');
await page.waitForTimeout(120);
const langSel = await page.evaluate(() => {
  const node = document.getElementById('lang');
  return node ? { options: Array.from(node.options).map((o) => o.value), value: node.value, height: Math.round(node.getBoundingClientRect().height) } : null;
});
check('加词页有语言选择器（自动/英语/日语）', !!langSel && langSel.options.join(',') === 'auto,en,ja', JSON.stringify(langSel));
check('语言选择器高度够点', !!langSel && langSel.height >= 36, langSel ? String(langSel.height) : '');
await page.click('#btn-settings-top');
await page.waitForTimeout(120);
const jaVoice = await page.evaluate(() => {
  const node = document.getElementById('ja-voice');
  return node ? { options: node.options.length, value: node.value } : null;
});
check('设置里有日语发音者选项', !!jaVoice && jaVoice.options >= 4 && jaVoice.value.indexOf('ja-JP-') === 0, JSON.stringify(jaVoice));
await page.click('#btn-settings-done');
await page.waitForTimeout(80);
await page.click('[data-tab="quest"]');
await page.waitForTimeout(80);

/* 闯关：错词本 + 新建面板 */
await page.click('[data-tab="quest"]');
await page.waitForTimeout(150);
const mistakes = await page.evaluate(() => {
  const block = document.getElementById('mistake-block');
  if (!block || block.hidden) return { visible: false };
  const rows = Array.from(document.querySelectorAll('.mistake-row'));
  return {
    visible: true,
    rows: rows.length,
    overflow: block.scrollWidth - block.clientWidth,
    firstText: rows[0] ? rows[0].textContent : '',
    hint: document.getElementById('mistake-hint').textContent,
  };
});
check('错词本显示并有 3 条', mistakes.visible && mistakes.rows === 3, JSON.stringify(mistakes));
check('错词本没有横向溢出', mistakes.visible && mistakes.overflow <= 1, String(mistakes.overflow));
check('错词本提示写清总数', mistakes.visible && mistakes.hint.includes('3 个'), mistakes.hint);
check('错词本控件够大', (await smallTargets()).length === 0, (await smallTargets()).slice(0, 3).join(', '));
check('错词本文字没被截断', (await clippedText()).length === 0, (await clippedText()).slice(0, 3).join(', '));
await page.screenshot({ path: join(shots, 'mistakes.png') });
await page.click('#btn-quest-new');
await page.waitForTimeout(200);
const questForm = await page.evaluate(() => {
  const form = document.getElementById('quest-create');
  return {
    open: !form.hidden,
    width: form.scrollWidth,
    view: form.clientWidth,
    types: document.querySelectorAll('#quest-types input').length,
    controls: form.querySelectorAll('input, select, button').length,
  };
});
check('闯关新建面板打开且字段齐全', questForm.open && questForm.types === 3 && questForm.controls >= 12, JSON.stringify(questForm));
check('闯关新建面板没有横向溢出', questForm.width <= questForm.view + 1, `${questForm.width} > ${questForm.view}`);
check('闯关新建面板控件够大', (await smallTargets()).length === 0, (await smallTargets()).slice(0, 4).join(', '));
check('闯关新建面板文字没被截断', (await clippedText()).length === 0, (await clippedText()).slice(0, 4).join(', '));
await page.screenshot({ path: join(shots, 'quest-create.png') });
await page.click('#btn-quest-cancel');
await page.waitForTimeout(120);

/* 设置 / 保存 / 加词 */
for (const [tab, file] of [['export', 'export.png'], ['add', 'add.png']]) {
  await page.click(`[data-tab="${tab}"]`);
  await page.waitForTimeout(150);
  check(`${tab} 视图没有横向溢出`, (await overflow()).scrollWidth <= MOBILE.width + 1);
  await page.screenshot({ path: join(shots, file) });
}

/* 极端外观：大圆角 + 宽松密度 + 无衬线 + 关闭动效 + 最大字号 */
await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem('wordlesson.app.v2'));
  raw.settings.radius = 'lg';
  raw.settings.density = 'cozy';
  raw.settings.headingFont = 'sans';
  raw.settings.motion = 'reduced';
  raw.settings.fontScale = 1.25;
  raw.settings.palette = 'violet';
  raw.settings.theme = 'dark';
  localStorage.setItem('wordlesson.app.v2', JSON.stringify(raw));
});
await page.reload();
await page.waitForTimeout(250);
for (const tab of ['list', 'quest']) {
  await page.click(`[data-tab="${tab}"]`);
  await page.waitForTimeout(120);
  check(`极端外观/${tab}：无横向溢出`, (await overflow()).scrollWidth <= MOBILE.width + 1);
  check(`极端外观/${tab}：文字未截断`, (await clippedText()).length === 0, (await clippedText()).slice(0, 3).join(', '));
}
await page.screenshot({ path: join(shots, 'extreme-appearance.png') });
await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem('wordlesson.app.v2'));
  raw.settings.radius = 'md';
  raw.settings.density = 'normal';
  raw.settings.headingFont = 'serif';
  raw.settings.motion = 'full';
  raw.settings.fontScale = 1;
  raw.settings.palette = 'cinnabar';
  raw.settings.theme = 'light';
  localStorage.setItem('wordlesson.app.v2', JSON.stringify(raw));
});
await page.reload();
await page.waitForTimeout(200);

/* 所有视图 × 两种主题：溢出 / 截断 / 触控 / 焦点框 */
for (const theme of ['light', 'dark']) {
  await page.evaluate((value) => {
    const raw = JSON.parse(localStorage.getItem('wordlesson.app.v2'));
    raw.settings.theme = value;
    localStorage.setItem('wordlesson.app.v2', JSON.stringify(raw));
  }, theme);
  await page.reload();
  await page.waitForTimeout(250);
  for (const tab of ['list', 'review', 'quest', 'add', 'export']) {
    await page.click(`[data-tab="${tab}"]`);
    await page.waitForTimeout(120);
    const scroll = await overflow();
    check(`${theme}/${tab}：无横向溢出`, scroll.scrollWidth <= MOBILE.width + 1, `${scroll.scrollWidth} > ${MOBILE.width}`);
    const clipped = await clippedText();
    check(`${theme}/${tab}：文字未被截断`, clipped.length === 0, clipped.slice(0, 4).join(', '));
    const small = await smallTargets();
    check(`${theme}/${tab}：触控目标 ≥ 36px`, small.length === 0, small.slice(0, 4).join(', '));
    if (tab === 'quest' && theme === 'light') {
      await page.click('#btn-quest-new');
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(shots, 'quest-create.png') });
      await page.click('#btn-quest-cancel');
    }
  }
  // 设置从右上角齿轮进入
  await page.click('#btn-settings-top');
  await page.waitForTimeout(150);
  check(`${theme}/settings：齿轮能打开设置`, await page.isVisible('[data-view="settings"]'));
  check(`${theme}/settings：无横向溢出`, (await overflow()).scrollWidth <= MOBILE.width + 1);
  check(`${theme}/settings：文字未被截断`, (await clippedText()).length === 0);
  check(`${theme}/settings：触控目标 ≥ 36px`, (await smallTargets()).length === 0, (await smallTargets()).slice(0, 4).join(', '));
  await page.screenshot({ path: join(shots, `settings-${theme}.png`) });
  await page.click('#btn-settings-done');
  await page.waitForTimeout(100);
}

/* 六种主题色在深浅模式下都要看得清（强调色用于星星/序号/选中态） */
for (const theme of ['light', 'dark']) {
  for (const palette of ['cinnabar', 'jade', 'indigo', 'amber', 'violet', 'graphite']) {
    await page.evaluate(({ theme: value, palette: color }) => {
      const raw = JSON.parse(localStorage.getItem('wordlesson.app.v2'));
      raw.settings.theme = value;
      raw.settings.palette = color;
      localStorage.setItem('wordlesson.app.v2', JSON.stringify(raw));
    }, { theme, palette });
    await page.reload();
    await page.waitForTimeout(160);
    const ratio = await page.evaluate(() => {
      const parse = (value) => {
        const match = /^rgba?\(([^)]+)\)$/.exec(value);
        if (match) return match[1].split(',').slice(0, 3).map(Number);
        const hex = value.replace('#', '');
        return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
      };
      const lum = ([r, g, b]) => {
        const f = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const root = getComputedStyle(document.documentElement);
      const accent = root.getPropertyValue('--accent').trim() || getComputedStyle(document.querySelector('.initial')).color;
      const bg = root.getPropertyValue('--bg').trim() || getComputedStyle(document.body).backgroundColor;
      const card = root.getPropertyValue('--card').trim() || getComputedStyle(document.querySelector('.card')).backgroundColor;
      const a = lum(parse(accent.startsWith('#') ? accent : getComputedStyle(document.querySelector('.initial')).color));
      const b = lum(parse(bg.startsWith('#') ? bg : getComputedStyle(document.body).backgroundColor));
      const c = lum(parse(card.startsWith('#') ? card : getComputedStyle(document.querySelector('.card')).backgroundColor));
      // 「全部文字」范围下主按钮跟着主题色走，文字对比也得守住 4.5
      document.documentElement.setAttribute('data-accent-scope', 'all');
      const primary = document.querySelector('.primary');
      const pStyle = getComputedStyle(primary);
      const pBg = parse(pStyle.backgroundColor);
      const pFg = parse(pStyle.color);
      const pa = lum(pBg); const pb = lum(pFg);
      const primaryContrast = (Math.max(pa, pb) + 0.05) / (Math.min(pa, pb) + 0.05);
      document.documentElement.setAttribute('data-accent-scope', 'text');
      return {
        onBg: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        onCard: (Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05),
        brandTinted: JSON.stringify(parse(getComputedStyle(document.querySelector('.brand')).color)) === JSON.stringify(parse(accent)),
        labelTinted: JSON.stringify(parse(getComputedStyle(document.querySelector('.label')).color)) === JSON.stringify(parse(accent)),
        primaryContrast,
      };
    });
    check(`${theme}/${palette}：强调色对比度 ≥ 3`, ratio.onBg >= 3, ratio.onBg.toFixed(2));
    // 主题色要铺到标题/标签上，正文级对比就得 ≥ 4.5
    check(`${theme}/${palette}：主题色标题/标签对比度 ≥ 4.5`, ratio.onCard >= 4.5, ratio.onCard.toFixed(2));
    check(`${theme}/${palette}：标题与标签真的变成了主题色`, ratio.brandTinted && ratio.labelTinted,
      `brand=${ratio.brandTinted} label=${ratio.labelTinted}`);
    check(`${theme}/${palette}：主按钮文字对比度 ≥ 4.5`, ratio.primaryContrast >= 4.5, ratio.primaryContrast.toFixed(2));
  }
}
await page.reload();
await page.waitForTimeout(200);

/* 焦点可见 */
await page.click('[data-tab="list"]');
await page.waitForTimeout(100);
await page.evaluate(() => document.body.focus());
await page.keyboard.press('Tab');
const focusRing = await page.evaluate(() => {
  const node = document.activeElement;
  if (!node || node === document.body) return { tag: 'body' };
  const style = getComputedStyle(node);
  return { tag: node.tagName + '.' + (node.className || ''), outline: style.outlineStyle, width: style.outlineWidth };
});
check('键盘 Tab 后有可见描边', focusRing.outline !== 'none' && parseFloat(focusRing.width) >= 1, JSON.stringify(focusRing));

/* 元素互相压住（UI 冲突）检查 */
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(150);
const overlaps = await page.evaluate(() => {
  const rect = (node) => (node ? node.getBoundingClientRect() : null);
  const hit = (a, b) => a && b && !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
  const bad = [];
  const head = rect(document.querySelector('.head'));
  const title = rect(document.querySelector('.head-text h1'));
  const gear = rect(document.querySelector('#btn-settings-top'));
  const platform = rect(document.querySelector('#platform'));
  if (hit(title, gear)) bad.push('标题与右上角按钮重叠');
  if (head && platform && platform.top < head.bottom - 2) bad.push('平台信息被顶栏压住');
  const tabs = rect(document.querySelector('.tabs'));
  const toast = document.querySelector('.toast');
  if (toast) {
    const toastRect = rect(toast);
    if (hit(toastRect, tabs)) bad.push('提示条压住底部 tab');
  }
  // 统计卡与工具条
  const stats = rect(document.querySelector('.stats-card'));
  const tools = rect(document.querySelector('.list-tools'));
  if (hit(stats, tools)) bad.push('统计卡与工具条重叠');
  return bad;
});
check('没有元素互相遮挡', overlaps.length === 0, overlaps.join('，'));

/* 底部 tab 是否被内容挡住 */
await page.click('[data-tab="list"]');
await page.waitForTimeout(150);
const tabVisible = await page.evaluate(() => {
  const rect = document.querySelector('.tabs').getBoundingClientRect();
  return rect.top < window.innerHeight - 20 && rect.height >= 50;
});
check('底部 tab 固定可见', tabVisible);
await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
await page.waitForTimeout(200);
const overlap = await page.evaluate(() => {
  const rows = document.querySelectorAll('[data-entry]');
  const last = rows[rows.length - 1];
  const tabs = document.querySelector('.tabs');
  if (!last || !tabs) return { bottom: 0, tabTop: 0 };
  return { bottom: last.getBoundingClientRect().bottom, tabTop: tabs.getBoundingClientRect().top };
});
check('滚到底后最后一行不被底部栏挡住', overlap.bottom <= overlap.tabTop + 1, `${overlap.bottom} vs ${overlap.tabTop}`);
await page.screenshot({ path: join(shots, 'list-bottom.png') });

/* ---------------------- 多视口 × 多页面：重叠与越界 ---------------------- */
for (const viewport of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 2 });
  await ctx.addInitScript((data) => {
    window.Native = {
      ready: () => true,
      languages: () => 'en-GB:1,en-US:1,en-AU:1,zh-CN:1,zh-TW:0',
      platformInfo: () => 'Android 14 · Playwright',
      speak: () => {}, speakVoice: () => {}, stop: () => {}, pickImage: () => {},
      renderEntry: () => {}, playFile: () => {}, setEngine: () => {},
      saveFile: () => 'ok:下载/DSH-Go/demo', share: () => {},
    };
    localStorage.setItem('wordlesson.app.v2', JSON.stringify(data));
  }, seed);
  const page2 = await ctx.newPage();
  await page2.goto('file://' + join(root, 'assets/index.html'));
  await page2.waitForTimeout(300);

  for (const tab of ['list', 'review', 'quest', 'add', 'export']) {
    await page2.click(`[data-tab="${tab}"]`);
    await page2.waitForTimeout(140);
    // 滚到中间，让固定层与内容真正相遇
    await page2.evaluate(() => window.scrollTo(0, Math.min(400, document.documentElement.scrollHeight)));
    await page2.waitForTimeout(120);
    const issues = await page2.evaluate(OVERLAP_SCRIPT);
    check(`${viewport.name}/${tab}：无遮挡、无越界`, issues.length === 0, issues.join('；'));
  }

  // 闯关答题态（最小屏最容易挤）
  if (viewport.width === 360) {
    await page2.click('[data-tab="quest"]');
    await page2.waitForTimeout(120);
    await page2.click('#btn-quest-new');
    await page2.waitForTimeout(120);
    await page2.fill('#quest-name', '审计关卡');
    await page2.selectOption('#quest-count', '0');
    await page2.click('#btn-quest-start');
    await page2.waitForTimeout(200);
    const playIssues = await page2.evaluate(OVERLAP_SCRIPT);
    check(`${viewport.name}/quest-play：无遮挡、无越界`, playIssues.length === 0, playIssues.join('；'));
    await page2.screenshot({ path: join(shots, 'quest-play-360.png') });
    // 答一题，看反馈与「继续」按钮有没有压住选项
    await page2.click('#quest-options .option');
    await page2.waitForTimeout(150);
    const afterIssues = await page2.evaluate(OVERLAP_SCRIPT);
    check(`${viewport.name}/quest-answered：无遮挡`, afterIssues.length === 0, afterIssues.join('；'));
    await page2.screenshot({ path: join(shots, 'quest-answered-360.png') });
    await page2.click('#btn-quest-quit');
    await page2.waitForTimeout(100);
  }

  // 设置页（齿轮）也要查
  await page2.click('#btn-settings-top');
  await page2.waitForTimeout(160);
  const settingsIssues = await page2.evaluate(OVERLAP_SCRIPT);
  check(`${viewport.name}/settings：无遮挡、无越界`, settingsIssues.length === 0, settingsIssues.join('；'));
  await page2.click('#btn-settings-done');

  // 提示条出现时不要压住底部栏或按钮
  await page2.evaluate(() => {
    const node = document.createElement('div');
    node.className = 'toast';
    node.id = 'audit-toast';
    node.textContent = '这是一条比较长的提示文字，用来测试它会不会压住底部栏或者其它按钮';
    document.body.appendChild(node);
  });
  await page2.waitForTimeout(120);
  const toastIssues = await page2.evaluate(OVERLAP_SCRIPT);
  check(`${viewport.name}/toast：提示条不压其它元素`, toastIssues.length === 0, toastIssues.join('；'));
  await page2.screenshot({ path: join(shots, `viewport-${viewport.width}-toast.png`) });

  await ctx.close();
}

await browser.close();

const failed = results.filter((item) => !item.ok);
console.log(`\n检查 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);
console.log(`截图：${shots}`);
if (failed.length > 0) process.exitCode = 1;
