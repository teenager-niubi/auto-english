/* 单词分发 · 独立 App 前端
 * 数据都在本机 localStorage；朗读走 Android 系统 TTS（window.Native）。
 */
(function () {
  'use strict';

  var STORE_KEY = 'wordlesson.app.v2';
  var LEGACY_KEY = 'wordlesson.app.v1';
  var PENDING_POS = '词性待确认';
  var PENDING_ZH = '待补译';

  var DEFAULT_SETTINGS = {
    accent: 'en-GB',
    zhLang: 'zh-CN',
    jaVoice: 'ja-JP-NanamiNeural',
    rate: 1,
    pitch: 1,
    letterGap: 0.06,
    gap: 0.28,
    repeat: 1,
    spell: true,
    speakZh: true,
    theme: 'light',
    fontScale: 1,
    engine: 'edge',
    palette: 'cinnabar',
    accentScope: 'text',
    radius: 'md',
    density: 'normal',
    headingFont: 'serif',
    motion: 'full',
    showInitial: true,
    showCategory: true,
    showSeq: true,
    showStats: true,
  };

  var state = {
    batches: [],
    currentId: null,
    settings: Object.assign({}, DEFAULT_SETTINGS),
    tab: 'list',
    search: '',
    learn: false,
    onlyUnknown: false,
    collapseAll: false,
    collapsed: {},
    editing: null,
    reviewedToday: { date: '', count: 0 },
    review: { index: 0, revealed: false, queue: null },
    reviewSession: { good: 0, bad: 0 },
    levels: [],
    mistakes: {},
    quest: null,
    questDraft: { source: 'all', count: 10, picked: {} },
  };

  var ttsReady = false;
  var play = { token: 0, entryId: null, segments: [], index: 0, timer: null, running: false, kind: '' };
  var queue = [];

  /* ------------------------------ 存储 ------------------------------ */

  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY) || localStorage.getItem(LEGACY_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.batches)) state.batches = parsed.batches;
      if (parsed && parsed.settings) state.settings = Object.assign({}, DEFAULT_SETTINGS, parsed.settings);
      if (parsed && typeof parsed.currentId === 'string') state.currentId = parsed.currentId;
      if (parsed && parsed.reviewedToday) state.reviewedToday = parsed.reviewedToday;
      if (parsed && Array.isArray(parsed.levels)) state.levels = parsed.levels;
      if (parsed && parsed.mistakes && typeof parsed.mistakes === 'object') state.mistakes = parsed.mistakes;
    } catch (error) {
      toast('读取本机数据失败：' + error.message);
    }
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        batches: state.batches,
        settings: state.settings,
        currentId: state.currentId,
        reviewedToday: state.reviewedToday,
        levels: state.levels,
        mistakes: state.mistakes,
      }));
      return true;
    } catch (error) {
      toast('保存失败：' + error.message);
      return false;
    }
  }

  function currentBatch() {
    return state.batches.filter(function (item) { return item.id === state.currentId; })[0] || null;
  }

  /* ------------------------------ 解析 ------------------------------ */

  // 多语言：批次/词条带 lang 字段，老数据默认英语
  var KANA_RE = /[\u3040-\u309f\u30a0-\u30ff\u31f0-\u31ff\uff66-\uff9f]/;
  var JA_CHAR_RE = /[\u3040-\u30ff\u3400-\u9fff々〆ヵヶー]/;

  function detectLanguage(text) {
    return KANA_RE.test(String(text || '')) ? 'ja' : 'en';
  }

  function langOfBatch(batch) {
    return batch && batch.language === 'ja' ? 'ja' : 'en';
  }

  function langOfEntry(entry) {
    return entry && entry.lang === 'ja' ? 'ja' : 'en';
  }

  function languageName(lang) {
    return lang === 'ja' ? '日语' : '英语';
  }

  function wordFieldName(lang) {
    return lang === 'ja' ? '日文原文' : '英文原文';
  }

  function initialFieldName(lang) {
    return lang === 'ja' ? '首字' : '首字母';
  }

  function edgeJapaneseVoice() {
    return String(state.settings.jaVoice || 'ja-JP-NanamiNeural');
  }

  /* ------------------------------ 英语词根词缀（本地表 + 在线词源） ------------------------------ */

  // 常见前缀/后缀 + 中文含义（本地表，离线可用；“可能的结构”仅供参考）
  var AFFIX_LIST = [
    { f: 'un-', m: '不；相反' }, { f: 're-', m: '再；回；向后' }, { f: 'in-', m: '不；无' },
    { f: 'im-', m: '不；无（用在 b/p/m 前）' }, { f: 'ir-', m: '不（用在 r 前）' }, { f: 'il-', m: '不（用在 l 前）' },
    { f: 'dis-', m: '不；分开' }, { f: 'mis-', m: '错误；坏' }, { f: 'non-', m: '非；不' },
    { f: 'pre-', m: '在前；预先' }, { f: 'post-', m: '在后；之后' }, { f: 'anti-', m: '反对；抗' },
    { f: 'auto-', m: '自己；自动' }, { f: 'co-', m: '共同' }, { f: 'com-', m: '共同；一起' },
    { f: 'con-', m: '共同；一起' }, { f: 'col-', m: '共同（用在 l 前）' }, { f: 'cor-', m: '共同（用在 r 前）' },
    { f: 'de-', m: '向下；去掉；否定' }, { f: 'en-', m: '使…；进入' }, { f: 'em-', m: '使…（用在 b/p/m 前）' },
    { f: 'ex-', m: '向外；前任' }, { f: 'extra-', m: '超出；额外' }, { f: 'fore-', m: '在前；预先' },
    { f: 'hyper-', m: '过度；超' }, { f: 'hypo-', m: '在下面；不足' }, { f: 'inter-', m: '在…之间；相互' },
    { f: 'intra-', m: '在…内部' }, { f: 'macro-', m: '大的' }, { f: 'micro-', m: '小的；微' },
    { f: 'mono-', m: '单一' }, { f: 'multi-', m: '多' }, { f: 'out-', m: '向外；超过' },
    { f: 'over-', m: '过度；在上' }, { f: 'poly-', m: '多' }, { f: 'pro-', m: '向前；支持' },
    { f: 'semi-', m: '半' }, { f: 'sub-', m: '在下面；次' }, { f: 'super-', m: '在上面；超过' },
    { f: 'trans-', m: '穿过；转移' }, { f: 'tri-', m: '三' }, { f: 'bi-', m: '二；双' },
    { f: 'uni-', m: '一；单' }, { f: 'tele-', m: '远' }, { f: 'under-', m: '在下；不足' },
    { f: 'ultra-', m: '超；极端' }, { f: 'mal-', m: '坏；恶' }, { f: 'bene-', m: '好；善' },
    { f: '-able', m: '可…的；能…的' }, { f: '-ible', m: '可…的（词干变体）' }, { f: '-al', m: '…的；…行为' },
    { f: '-ial', m: '…的' }, { f: '-ic', m: '…的' }, { f: '-ical', m: '…的' },
    { f: '-ant', m: '…的；…者' }, { f: '-ent', m: '…的；…者' }, { f: '-ary', m: '…的；…者' },
    { f: '-ate', m: '使…；…的' }, { f: '-dom', m: '领域；状态' }, { f: '-ed', m: '过去式/过去分词；带有的' },
    { f: '-en', m: '使…；由…制成' }, { f: '-er', m: '…者；…的工具；比较级' }, { f: '-or', m: '…者；…物' },
    { f: '-ful', m: '充满…的' }, { f: '-hood', m: '时期；身份；状态' }, { f: '-ify', m: '使…；…化' },
    { f: '-ing', m: '正在…；动名词' }, { f: '-ion', m: '行为；状态；结果' }, { f: '-tion', m: '行为；状态；结果' },
    { f: '-sion', m: '行为；状态' }, { f: '-ation', m: '行为；过程' }, { f: '-ish', m: '有点…的；属于…的' },
    { f: '-ism', m: '主义；学说；行为' }, { f: '-ist', m: '…者；…家' }, { f: '-ity', m: '性质；状态' },
    { f: '-ive', m: '有…性质的' }, { f: '-ize', m: '使…化' }, { f: '-ise', m: '使…化（英式拼写）' },
    { f: '-less', m: '没有…的' }, { f: '-let', m: '小…' }, { f: '-like', m: '像…的' },
    { f: '-ly', m: '…地；像…的' }, { f: '-ment', m: '行为；结果；工具' }, { f: '-ness', m: '性质；状态' },
    { f: '-ology', m: '…学；…论' }, { f: '-ous', m: '充满…的；有…性质的' }, { f: '-ship', m: '身份；状态；关系' },
    { f: '-some', m: '容易…的；引起…的' }, { f: '-ure', m: '行为；结果' }, { f: '-ward', m: '向…方向' },
    { f: '-wise', m: '按…方式；在…方面' }, { f: '-y', m: '有点…的；多…的' }, { f: '-ance', m: '状态；行为' },
    { f: '-ence', m: '状态；行为' }, { f: '-cy', m: '状态；职位' }
  ];

  // 常见词根（在单词里找子串，长词根优先；可能误命中，标“可能”）
  var ROOT_LIST = [
    { f: 'spect', m: '看' }, { f: 'port', m: '拿；运' }, { f: 'dict', m: '说' }, { f: 'ject', m: '投' },
    { f: 'struct', m: '建造' }, { f: 'cred', m: '相信' }, { f: 'scrib', m: '写' }, { f: 'script', m: '写' },
    { f: 'rupt', m: '破' }, { f: 'tract', m: '拉' }, { f: 'vis', m: '看' }, { f: 'vid', m: '看' },
    { f: 'aud', m: '听' }, { f: 'bio', m: '生命' }, { f: 'geo', m: '地球' }, { f: 'graph', m: '写；画' },
    { f: 'phon', m: '声音' }, { f: 'tele', m: '远' }, { f: 'therm', m: '热' }, { f: 'hydro', m: '水' },
    { f: 'chron', m: '时间' }, { f: 'log', m: '说；学科' }, { f: 'meter', m: '测量' }, { f: 'metr', m: '测量' },
    { f: 'morph', m: '形状' }, { f: 'path', m: '感情；病痛' }, { f: 'psych', m: '心理' }, { f: 'scope', m: '看' },
    { f: 'sol', m: '太阳' }, { f: 'vac', m: '空' }, { f: 'ven', m: '来' }, { f: 'vent', m: '来' },
    { f: 'vert', m: '转' }, { f: 'vers', m: '转' }, { f: 'voc', m: '叫；声音' }, { f: 'vok', m: '叫；声音' },
    { f: 'cess', m: '走；让' }, { f: 'ceed', m: '走' }, { f: 'cede', m: '走；让' }, { f: 'duc', m: '引导' },
    { f: 'duct', m: '引导' }, { f: 'fac', m: '做' }, { f: 'fact', m: '做' }, { f: 'fect', m: '做' },
    { f: 'fer', m: '带' }, { f: 'flu', m: '流' }, { f: 'flux', m: '流' }, { f: 'gen', m: '产生' },
    { f: 'grad', m: '走；步' }, { f: 'gress', m: '走' }, { f: 'mit', m: '送' }, { f: 'miss', m: '送' },
    { f: 'mot', m: '动' }, { f: 'mov', m: '动' }, { f: 'pend', m: '挂；称' }, { f: 'pens', m: '挂；称' },
    { f: 'pos', m: '放' }, { f: 'pon', m: '放' }, { f: 'press', m: '压' }, { f: 'sens', m: '感觉' },
    { f: 'sent', m: '感觉' }, { f: 'sist', m: '站' }, { f: 'stat', m: '站' }, { f: 'stit', m: '站' },
    { f: 'tain', m: '拿住' }, { f: 'ten', m: '拿住' }, { f: 'tent', m: '拿住' }, { f: 'tend', m: '伸' },
    { f: 'tens', m: '伸' }, { f: 'tort', m: '扭' }, { f: 'vad', m: '走' }, { f: 'vas', m: '走' },
    { f: 'viv', m: '生命' }, { f: 'vit', m: '生命' }, { f: 'aqua', m: '水' }, { f: 'bibl', m: '书' },
    { f: 'cap', m: '头；抓' }, { f: 'cept', m: '拿' }, { f: 'cip', m: '拿' }, { f: 'frag', m: '碎' }
  ];

  function analyzeAffixes(word) {
    var w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
    var out = { prefixes: [], suffixes: [], roots: [], stem: '' };
    if (w.length < 3) return out;
    AFFIX_LIST.forEach(function (item) {
      var form = item.f;
      var bare = form.replace(/-/g, '');
      if (bare.length < 2 || bare === w) return;
      if (form.charAt(form.length - 1) === '-' && w.indexOf(bare) === 0 && w.length > bare.length + 2) {
        out.prefixes.push({ text: form, bare: bare, meaning: item.m });
      } else if (form.charAt(0) === '-' && w.slice(-bare.length) === bare && w.length > bare.length + 2) {
        out.suffixes.push({ text: form, bare: bare, meaning: item.m });
      }
    });
    function keepLongest(list) {
      list.sort(function (a, b) { return b.bare.length - a.bare.length; });
      var kept = [];
      list.forEach(function (item) {
        if (kept.some(function (other) { return other.bare.indexOf(item.bare) >= 0; })) return;
        kept.push(item);
      });
      return kept;
    }
    out.prefixes = keepLongest(out.prefixes);
    out.suffixes = keepLongest(out.suffixes);
    // 只保留一个前缀、一个后缀用于拆词干（最长的那个）
    var prefix = out.prefixes[0] ? out.prefixes[0].bare : '';
    var suffix = out.suffixes[0] ? out.suffixes[0].bare : '';
    var stem = w;
    if (prefix) stem = stem.slice(prefix.length);
    if (suffix && stem.length > suffix.length) stem = stem.slice(0, -suffix.length);
    out.stem = stem.length >= 2 ? stem : '';
    ROOT_LIST.forEach(function (item) {
      if (item.f.length < 3) return;
      var at = w.indexOf(item.f);
      if (at >= 0) {
        if (out.roots.some(function (r) { return r.text === item.f; })) return;
        out.roots.push({ text: item.f, meaning: item.m });
      }
    });
    out.roots.sort(function (a, b) { return b.text.length - a.text.length; });
    out.roots = out.roots.slice(0, 4);
    return out;
  }

  /* ---------- Wiktionary 词源/派生词解析（只读，查询结果缓存在内存） ---------- */

  function splitTopLevel(text, sep) {
    var out = [];
    var depthBrace = 0;
    var depthBracket = 0;
    var cur = '';
    for (var i = 0; i < text.length; i += 1) {
      if (text.substr(i, 2) === '{{') { depthBrace += 1; cur += '{{'; i += 1; continue; }
      if (text.substr(i, 2) === '}}' && depthBrace > 0) { depthBrace -= 1; cur += '}}'; i += 1; continue; }
      if (text.substr(i, 2) === '[[') { depthBracket += 1; cur += '[['; i += 1; continue; }
      if (text.substr(i, 2) === ']]' && depthBracket > 0) { depthBracket -= 1; cur += ']]'; i += 1; continue; }
      if (text.charAt(i) === sep && depthBrace === 0 && depthBracket === 0) { out.push(cur); cur = ''; continue; }
      cur += text.charAt(i);
    }
    out.push(cur);
    return out;
  }

  function stripTemplateArgs(part) {
    var gloss = '';
    var m = /<t:([^>]+)>/.exec(part);
    if (m) gloss = m[1].trim();
    var text = part.replace(/<[^>]*>/g, '').trim();
    return { text: text, gloss: gloss };
  }

  function cleanWikiInline(text, word) {
    var s = String(text || '');
    s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2');
    s = s.replace(/\[\[([^\]]+)\]\]/g, '$1');
    s = s.replace(/\{\{PAGENAME\}\}/g, word || '');
    s = s.replace(/'''?/g, '');
    s = s.replace(/<[^>]+>/g, '');
    s = s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
    return s;
  }

  function cleanWikiText(text, word, partsOut) {
    var s = String(text || '');
    var guard = 0;
    while (s.indexOf('{{') >= 0 && guard < 400) {
      guard += 1;
      var start = s.indexOf('{{');
      var depth = 0;
      var end = -1;
      for (var i = start; i < s.length - 1; i += 1) {
        if (s.substr(i, 2) === '{{') { depth += 1; i += 1; }
        else if (s.substr(i, 2) === '}}') { depth -= 1; i += 1; if (depth === 0) { end = i + 1; break; } }
      }
      if (end < 0) { s = s.slice(0, start) + s.slice(start + 2); continue; }
      var raw = s.slice(start, end);
      var args = splitTopLevel(raw.slice(2, -2), '|').map(function (item) { return item.trim(); });
      var name = (args[0] || '').toLowerCase();
      var rest = args.slice(1);
      var replacement = '';
      if (name === 'prefix' || name === 'suffix' || name === 'confix' || name === 'af' || name === 'affix' ||
          name === 'compound' || name === 'blend' || name === 'pre' || name === 'suf') {
        var parts = rest.filter(function (a) { return a !== '' && a.indexOf('=') < 0 && a !== 'en'; });
        var rendered = [];
        parts.forEach(function (a, idx) {
          var p = stripTemplateArgs(a);
          var txt = p.text;
          if (txt === '') return;
          if ((name === 'prefix' || name === 'pre') && idx === 0 && txt.slice(-1) !== '-') txt += '-';
          if ((name === 'suffix' || name === 'suf') && idx === parts.length - 1 && txt.charAt(0) !== '-') txt = '-' + txt;
          if (partsOut) partsOut.push({ text: txt, gloss: p.gloss });
          rendered.push(txt + (p.gloss ? '（' + p.gloss + '）' : ''));
        });
        replacement = rendered.join(' + ');
      } else if (name === 'm' || name === 'l' || name === 'mention' || name === 'term' || name === 'link' || name === 'm+' || name === 'l+') {
        var w = rest[1] || rest[0] || '';
        var gloss = rest[3] || '';
        replacement = w + (gloss ? '（' + gloss + '）' : '');
      } else if (name === 'der' || name === 'inh' || name === 'bor' || name === 'borrow' || name === 'derived' || name === 'from' || name === 'calque' || name === 'lbor') {
        var srcWord = rest[2] || '';
        var srcGloss = rest[4] || '';
        replacement = srcWord + (srcGloss ? '（' + srcGloss + '）' : '');
      } else if (name === 'gloss') {
        replacement = rest[1] ? '（' + rest[1] + '）' : '';
      } else {
        replacement = '';
      }
      s = s.slice(0, start) + replacement + s.slice(end);
    }
    s = cleanWikiInline(s, word);
    s = s.replace(/[\s,;:]+$/g, '').replace(/^[\s,;:]+/g, '');
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  }

  function parseWikiWord(wikitext, word) {
    var text = String(wikitext || '');
    var result = { etymology: '', parts: [], derived: [], found: false };
    var m = /^==\s*English\s*==\s*$/m.exec(text);
    if (!m) return result;
    result.found = true;
    var tail = text.slice(m.index + m[0].length).split('\n');
    var englishLines = [];
    for (var i = 0; i < tail.length; i += 1) {
      if (/^==[^=]/.test(tail[i])) break;
      englishLines.push(tail[i]);
    }
    var en = englishLines.join('\n');
    var lines = en.split('\n');

    // 词源：=== Etymology ... === 到下一个标题
    var cleaned = [];
    var collecting = false;
    var cur = [];
    function flushEtymology() {
      if (!cur.length) return;
      var chunk = cur.join('\n');
      var c = cleanWikiText(chunk, word, result.parts);
      if (c && cleaned.indexOf(c) < 0) cleaned.push(c);
      cur = [];
    }
    lines.forEach(function (line) {
      if (/^=+\s*Etymology\b[^=]*=+\s*$/.test(line)) {
        if (collecting) flushEtymology();
        collecting = true;
        return;
      }
      if (collecting && /^=+[^=]/.test(line)) {
        flushEtymology();
        collecting = false;
        return;
      }
      if (collecting) cur.push(line);
    });
    if (collecting) flushEtymology();
    result.etymology = cleaned.join(' / ');

    // 派生词：Derived terms 段（{{col|en|...}} 或 * 列表）
    var derivedChunks = [];
    var inDerived = false;
    var chunkLines = [];
    function flushDerived() {
      if (chunkLines.length) derivedChunks.push(chunkLines.join('\n'));
      chunkLines = [];
    }
    lines.forEach(function (line) {
      if (/^=+\s*Derived terms\s*=+\s*$/.test(line)) {
        if (inDerived) flushDerived();
        inDerived = true;
        return;
      }
      if (inDerived && /^=+[^=]/.test(line)) {
        flushDerived();
        inDerived = false;
        return;
      }
      if (inDerived) chunkLines.push(line);
    });
    if (inDerived) flushDerived();

    var seen = {};
    function addRawTerm(rawTerm) {
      var term = String(rawTerm || '').trim();
      var tm = /^\{\{[^|}]+\|[^|}]*\|([^|}]+)/.exec(term);
      if (tm) term = tm[1];
      term = term.replace(/<[^>]*>/g, '');
      term = term.replace(/^\*+\s*/, '');
      term = cleanWikiInline(term, word).replace(/\s+/g, ' ').trim();
      if (!term) return;
      term.split(/\s*,\s*/).forEach(function (piece) {
        piece = piece.trim();
        if (!piece || piece.length > 60) return;
        if (/^(Thesaurus|Appendix|Category|w|Wiktionary):/i.test(piece)) return;
        if (seen[piece]) return;
        seen[piece] = true;
        result.derived.push(piece);
      });
    }
    derivedChunks.forEach(function (chunk) {
      // 多行 {{col|en|...}} 模板
      var s = chunk;
      var g = 0;
      while (s.indexOf('{{') >= 0 && g < 100) {
        g += 1;
        var st = s.indexOf('{{');
        var d = 0;
        var en2 = -1;
        for (var k = st; k < s.length - 1; k += 1) {
          if (s.substr(k, 2) === '{{') { d += 1; k += 1; }
          else if (s.substr(k, 2) === '}}') { d -= 1; k += 1; if (d === 0) { en2 = k + 1; break; } }
        }
        if (en2 < 0) { s = s.slice(0, st) + s.slice(st + 2); continue; }
        var args = splitTopLevel(s.slice(st + 2, en2 - 2), '|').map(function (item) { return item.trim(); });
        var tname = (args[0] || '').toLowerCase();
        if (/^col[0-9]?$/.test(tname) || tname === 'columns' || tname === 'der2' || tname === 'der3' || tname === 'der4') {
          args.slice(1).filter(function (a) { return a !== '' && a !== 'en' && a.indexOf('=') < 0; }).forEach(addRawTerm);
        }
        s = s.slice(0, st) + s.slice(en2);
      }
      // * 列表
      chunk.split('\n').forEach(function (line) {
        var t = line.trim();
        if (!t || t.charAt(0) !== '*') return;
        var stripped = t.replace(/^\*+\s*/, '');
        var mm = /\{\{\s*[lm]\s*\|\s*[a-z-]+\s*\|([^}|]+)/.exec(stripped);
        if (mm) { addRawTerm(mm[1]); return; }
        var link = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/.exec(stripped);
        if (link) { addRawTerm(link[1]); return; }
        addRawTerm(stripped);
      });
    });
    var seenParts = {};
    result.parts = result.parts.filter(function (part) {
      var key = part.text + '|' + part.gloss;
      if (!part.text || seenParts[key]) return false;
      seenParts[key] = true;
      return true;
    });
    return result;
  }

  var morphCache = {};
  var lookupWaiters = {};
  var morphState = { entryId: null, token: 0 };

  window.__lookupResult = function (id, wikitext, error) {
    var waiter = lookupWaiters[id];
    if (!waiter) return;
    delete lookupWaiters[id];
    waiter({ wikitext: wikitext, error: error });
  };

  function lookupWiki(word) {
    return new Promise(function (resolve) {
      if (!window.Native || typeof Native.lookupWord !== 'function') {
        resolve({ error: '这个版本不支持在线词源查询' });
        return;
      }
      var id = 'w' + Date.now().toString(36) + Math.floor(Math.random() * 10000).toString(36);
      lookupWaiters[id] = resolve;
      try {
        Native.lookupWord(word, id);
      } catch (error) {
        delete lookupWaiters[id];
        resolve({ error: error.message });
      }
    });
  }

  function closeMorph() {
    morphState.token += 1;
    var panel = $('morph-panel');
    if (panel) panel.hidden = true;
  }

  function morphChip(text, meaning, extraClass) {
    return '<span class="morph-chip' + (extraClass ? ' ' + extraClass : '') + '"><b>' + esc(text) + '</b>' +
      (meaning ? '<small>' + esc(meaning) + '</small>' : '') + '</span>';
  }

  function morphAttribution(word) {
    return '词源与派生词来自 <a href="https://en.wiktionary.org/wiki/' + encodeURIComponent(word) +
      '" target="_blank" rel="noreferrer">Wiktionary</a>（CC BY-SA 3.0，英文原文自动简化）；本地词缀释义为内置简表，仅作参考。';
  }

  function renderMorphWiki(parsed, word) {
    var box = $('morph-wiki');
    if (!box) return;
    var html = '';
    if (parsed.parts && parsed.parts.length) {
      html += '<p class="morph-label">构词（Wiktionary 词源拆分）</p><div class="morph-chips">' +
        parsed.parts.map(function (part) { return morphChip(part.text, part.gloss); }).join('<span class="morph-plus">+</span>') +
        '</div>';
    }
    if (parsed.etymology) {
      html += '<p class="morph-label">词源（自动简化）</p><p class="morph-etym">' + esc(parsed.etymology) + '</p>';
    }
    if (parsed.derived && parsed.derived.length) {
      html += '<p class="morph-label">派生词（' + parsed.derived.length + ' 个）</p><div class="morph-chips">' +
        parsed.derived.map(function (term) { return '<span class="morph-term">' + esc(term) + '</span>'; }).join('') +
        '</div>';
    } else if (parsed.found) {
      html += '<p class="morph-label">派生词</p><p class="hint">Wiktionary 没有为这个词列出派生词（可能是变形词、短语或缺少该段）。</p>';
    }
    if (!html) {
      html = '<p class="hint">Wiktionary 上没有找到这个词的英语词源条目，只有上面的本地词缀分析。</p>';
    }
    box.innerHTML = html;
    $('morph-note').innerHTML = morphAttribution(word);
  }

  function openMorph(entryId) {
    var batch = currentBatch();
    var entry = batch && batch.entries.filter(function (item) { return item.id === entryId; })[0];
    if (!entry) return;
    if (langOfEntry(entry) !== 'en') { toast('词根词缀与派生词目前只支持英语单词'); return; }
    var word = String(entry.english || '').trim();
    morphState.token += 1;
    var token = morphState.token;
    morphState.entryId = entryId;
    $('morph-word').textContent = word;
    $('morph-panel').hidden = false;

    // 本地词缀表：离线也能看
    var local = analyzeAffixes(word);
    var localHtml = '';
    if (local.prefixes.length || local.suffixes.length) {
      var segs = [];
      local.prefixes.forEach(function (item) { segs.push(morphChip(item.text, item.meaning)); });
      if (local.stem) segs.push(morphChip(local.stem, '词干', 'stem'));
      local.suffixes.forEach(function (item) { segs.push(morphChip(item.text, item.meaning)); });
      localHtml += '<p class="morph-label">可能的结构（本地词缀表）</p><div class="morph-chips">' + segs.join('<span class="morph-plus">+</span>') + '</div>';
    }
    if (local.roots.length) {
      localHtml += '<p class="morph-label">可能含词根</p><div class="morph-chips">' +
        local.roots.map(function (item) { return morphChip(item.text, item.meaning); }).join('') + '</div>';
    }
    if (!localHtml) localHtml = '<p class="hint">本地词缀表没有匹配到明显的前缀/后缀；看下面的 Wiktionary 词源。</p>';
    $('morph-local').innerHTML = localHtml;

    var key = word.toLowerCase();
    var cached = morphCache[key];
    if (cached && !cached.failed) { renderMorphWiki(cached, word); return; }
    var box = $('morph-wiki');
    box.innerHTML = '<p class="hint">正在查 Wiktionary 的词源与派生词…</p>';
    $('morph-note').textContent = '';
    lookupWiki(word).then(function (res) {
      if (morphState.token !== token) return;
      if (res.error || !res.wikitext) {
        box.innerHTML = '<p class="hint">没查到 Wiktionary 词源' + (res.error ? '：' + esc(res.error) : '（空结果）') + '。离线时只能看上面的本地词缀分析。</p>';
        morphCache[key] = { failed: true };
        return;
      }
      var parsed = parseWikiWord(res.wikitext, word);
      morphCache[key] = parsed;
      renderMorphWiki(parsed, word);
    });
  }

  var POS_TOKENS = ['vt./vi.', 'vt.', 'vi.', 'n.', 'v.', 'adj.', 'adv.', 'prep.', 'conj.', 'pron.', 'num.', 'art.', 'interj.', 'aux.', 'phr.', 'abbr.', '系动词', '词性待确认'];

  function normalizePos(raw) {
    var text = String(raw == null ? '' : raw).trim();
    if (text === '') return '';
    if (/^(及物动词|及物)$/.test(text)) return 'vt.';
    if (/^(不及物动词|不及物)$/.test(text)) return 'vi.';
    if (/^(系动词|连系动词)$/.test(text)) return '系动词';
    if (/^名词$/.test(text)) return 'n.';
    if (/^动词$/.test(text)) return 'v.';
    if (/^形容词$/.test(text)) return 'adj.';
    if (/^副词$/.test(text)) return 'adv.';
    if (POS_TOKENS.indexOf(text) >= 0) return text;
    var lower = text.toLowerCase();
    return POS_TOKENS.filter(function (token) { return token.toLowerCase() === lower; })[0] || '';
  }

  function initialOf(english, lang) {
    var text = String(english || '').trim();
    if (lang === 'ja') {
      for (var at = 0; at < text.length; at += 1) {
        if (JA_CHAR_RE.test(text.charAt(at))) return text.charAt(at);
      }
      return '';
    }
    var words = text.split(/\s+/).filter(Boolean);
    for (var index = 0; index < words.length; index += 1) {
      var word = words[index].replace(/[^A-Za-z]/g, '');
      if (word === '') continue;
      if (/^(a|an|the)$/i.test(word)) continue;
      return word.charAt(0).toUpperCase();
    }
    return '';
  }

  function stripIpa(line) {
    return String(line).replace(/\[[^\]]*\]/g, ' ').replace(/\/[^/]{1,40}\//g, ' ').replace(/（[^）]*）/g, ' ');
  }

  function splitJapanese(text, posPattern) {
    var pos = '';
    var head = '';
    var meaning = '';
    var marked = posPattern.exec(text);
    if (marked) {
      pos = normalizePos(marked[2]) || '';
      head = text.slice(0, marked.index).replace(/[.,;:，；：、/|—–\-]+$/g, '').trim();
      meaning = text.slice(marked.index + marked[0].length).replace(/^[\s,;:，；：、/|]+/, '').trim();
    } else {
      var parts = text.split(/\t|\u3000|\s{2,}|\|/).map(function (item) { return item.trim(); }).filter(Boolean);
      if (parts.length >= 2) {
        head = parts[0];
        meaning = parts.slice(1).join(' ');
      } else if (text.indexOf(' ') > 0) {
        var at = text.lastIndexOf(' ');
        head = text.slice(0, at).trim();
        meaning = text.slice(at + 1).trim();
      } else {
        // 纯日语词后面紧跟中文释义：按「假名→汉字」的边界切
        var boundary = /^([\u3040-\u30ffー]+)([\u4e00-\u9fff].*)$/.exec(text);
        if (boundary) { head = boundary[1]; meaning = boundary[2]; } else { head = text; meaning = ''; }
      }
    }
    if (head === '' && meaning === '') return null;
    if (head === '') return { english: PENDING_ZH, chinese: meaning, pos: pos || PENDING_POS };
    return { english: head, chinese: meaning === '' ? PENDING_ZH : meaning, pos: pos || PENDING_POS };
  }

  function parseLine(line, language) {
    var text = stripIpa(line).replace(/\s+/g, ' ').trim();
    if (text === '') return null;

    var pos = '';
    var posPattern = /(^|[\s,;；:：、])(vt\.\/vi\.|vt\.|vi\.|n\.|v\.|adj\.|adv\.|prep\.|conj\.|pron\.|num\.|art\.|interj\.|aux\.|phr\.|abbr\.|系动词|词性待确认)(?=$|[\s,;；:：、。]|[\u4e00-\u9fff])/;
    if (language === 'ja') return splitJapanese(text, posPattern);
    var match = posPattern.exec(text);
    if (match) {
      pos = normalizePos(match[2]) || '';
      text = (text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length)).trim();
    }
    var extra = posPattern.exec(text);
    if (extra) {
      var second = normalizePos(extra[2]);
      if (second && second !== pos) {
        pos = mergePos(pos, second);
        text = (text.slice(0, extra.index) + ' ' + text.slice(extra.index + extra[0].length)).trim();
      }
    }

    var cjkAt = text.search(/[\u3400-\u9fff]/);
    var english = (cjkAt < 0 ? text : text.slice(0, cjkAt)).replace(/[.,;:，；：、/|—–\-]+$/g, '').trim();
    var chinese = cjkAt < 0 ? '' : text.slice(cjkAt).trim();
    chinese = chinese.replace(/^[\s,;:，；：、/|]+/, '').replace(/[\s,;:，；：、/|]+$/, '');
    english = english.replace(/^[\s,;:，；：、/|]+/, '').trim();

    if (english === '' && chinese === '') return null;
    if (english === '') return { english: PENDING_ZH, chinese: chinese, pos: pos || PENDING_POS };
    return { english: english, chinese: chinese === '' ? PENDING_ZH : chinese, pos: pos || PENDING_POS };
  }

  function mergePos(first, second) {
    if (!first) return second;
    if (!second) return first;
    var set = first.split('；').concat(second.split('；'));
    if (set.indexOf('vt.') >= 0 && set.indexOf('vi.') >= 0) {
      set = set.filter(function (item) { return item !== 'vt.' && item !== 'vi.'; });
      set.unshift('vt./vi.');
    }
    var unique = [];
    set.forEach(function (item) { if (item && unique.indexOf(item) < 0) unique.push(item); });
    return unique.join('；');
  }

  function parseText(raw, language) {
    var entries = [];
    String(raw || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').split('\n').forEach(function (line) {
      var parsed = parseLine(line, language);
      if (!parsed) return;
      if (/^(词汇|单词表|词表|目录|unit\s*\d+|day\s*\d+)/i.test(parsed.english)) return;
      if (parsed.english === PENDING_ZH) return;
      entries.push(parsed);
    });
    return entries;
  }

  function decorate(entries, offset, language) {
    var base = Number(offset) || 0;
    var lang = language === 'ja' ? 'ja' : 'en';
    return entries.map(function (entry, index) {
      var initial = initialOf(entry.english === PENDING_ZH ? '' : entry.english, lang);
      return {
        id: 'e' + Date.now().toString(36) + (base + index).toString(36) + Math.floor(Math.random() * 1000).toString(36),
        seq: base + index + 1,
        category: initial ? (lang === 'ja' ? '首字 ' : '首字母 ') + initial : '未分组',
        initial: initial || '·',
        pos: entry.pos || PENDING_POS,
        english: entry.english,
        chinese: entry.chinese || PENDING_ZH,
        lang: lang,
        mastered: false,
      };
    });
  }

  /* ------------------------------ 视图 ------------------------------ */

  function $(id) { return document.getElementById(id); }

  function esc(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function stats(batch) {
    var list = batch ? batch.entries : [];
    return {
      total: list.length,
      mastered: list.filter(function (entry) { return entry.mastered === true; }).length,
      pending: list.filter(function (entry) {
        return entry.pos === PENDING_POS || entry.chinese === PENDING_ZH || entry.pos === '' || entry.chinese === '';
      }).length,
    };
  }

  function edgeEnglishVoice() {
    var accent = String(state.settings.accent || 'en-GB').toLowerCase();
    if (accent.indexOf('en-us') === 0) return 'en-US-AriaNeural';
    if (accent.indexOf('en-au') === 0) return 'en-AU-NatashaNeural';
    if (accent.indexOf('en-in') === 0) return 'en-IN-NeerjaNeural';
    return 'en-GB-SoniaNeural';
  }

  function edgeChineseVoice() {
    var lang = String(state.settings.zhLang || 'zh-CN').toLowerCase();
    return lang.indexOf('zh-tw') === 0 ? 'zh-TW-HsiaoChenNeural' : 'zh-CN-XiaoxiaoNeural';
  }

  function applyAppearance() {
    var root = document.documentElement;
    var settings = state.settings;
    root.setAttribute('data-palette', settings.palette || 'cinnabar');
    var scope = settings.accentScope || 'text';
    root.setAttribute('data-accent-scope', scope === 'off' || scope === 'all' ? scope : 'text');
    root.setAttribute('data-radius', settings.radius || 'md');
    root.setAttribute('data-density', settings.density || 'normal');
    root.setAttribute('data-font', settings.headingFont === 'sans' ? 'sans' : 'serif');
    root.setAttribute('data-motion', settings.motion === 'reduced' ? 'reduced' : 'full');
    root.classList.toggle('hide-initial', settings.showInitial === false);
    root.classList.toggle('hide-category', settings.showCategory === false);
    root.classList.toggle('hide-seq', settings.showSeq === false);
    root.classList.toggle('hide-stats', settings.showStats === false);
    Array.prototype.forEach.call(document.querySelectorAll('[data-palette]'), function (node) {
      if (!node.classList.contains('swatch')) return;
      node.setAttribute('aria-pressed', node.getAttribute('data-palette') === (settings.palette || 'cinnabar') ? 'true' : 'false');
    });
  }

  function applyEngine() {
    try {
      if (window.Native && typeof Native.setEngine === 'function') {
        Native.setEngine(state.settings.engine === 'system' ? 'system' : 'edge');
      }
    } catch (error) { /* 老版本没有这个能力，忽略 */ }
    $('engine-hint').textContent = state.settings.engine === 'edge'
      ? '内置音色就是 Edge 神经网络音色，不依赖手机里有没有 TTS 引擎；断网时会退回系统语音。'
      : '系统语音需要手机先装 TTS 引擎；没装的话播放键会置灰。';
    renderList();
  }

  function applyTheme() {
    var mode = state.settings.theme || 'light';
    var dark = mode === 'dark' || (mode === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.documentElement.style.setProperty('--scale', String(state.settings.fontScale || 1));
  }

  function setTab(name) {
    state.tab = name;
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (view) {
      view.hidden = view.getAttribute('data-view') !== name;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (tab) {
      tab.setAttribute('aria-selected', tab.getAttribute('data-tab') === name ? 'true' : 'false');
    });
  }

  function filteredEntries(batch) {
    if (!batch) return [];
    var query = state.search.trim().toLowerCase();
    return batch.entries.filter(function (entry) {
      if (state.onlyUnknown && entry.mastered === true) return false;
      if (query === '') return true;
      return [entry.english, entry.chinese, entry.pos, entry.category].join(' ').toLowerCase().indexOf(query) >= 0;
    });
  }

  function posPendingText(pos) {
    return pos === PENDING_POS || pos === '' ? PENDING_POS : pos;
  }

  function renderRow(entry) {
    var playing = play.entryId === entry.id && play.running;
    var editing = state.editing && state.editing.entryId === entry.id ? state.editing.field : '';
    var posClass = entry.pos === PENDING_POS || entry.pos === '' ? 'pos pending' : 'pos';
    var zhPending = entry.chinese === PENDING_ZH || entry.chinese === '';
    var zhClass = zhPending ? 'zh pending' : 'zh';
    if (state.learn && !zhPending) zhClass += ' hidden-zh';
    var canPlay = ttsReady || state.settings.engine === 'edge';
    var segLabel = playing ? ({ word: '单词', spell: '拼读', zh: '释义' }[play.kind] || '朗读') : '';
    var segDots = [['word', '单词'], ['spell', '拼读'], ['zh', '释义']].map(function (pair) {
      return '<i class="' + (playing && play.kind === pair[0] ? 'on' : '') + '"></i>';
    }).join('');
    var morphControl = langOfEntry(entry) === 'en'
      ? '<button class="pos morph-btn" type="button" data-morph="' + esc(entry.id) + '" title="词根词缀与派生词">词根</button>'
      : '';

    var posControl = editing === 'pos'
      ? '<input class="edit-input" data-input="pos" value="' + esc(zhPending ? '' : entry.pos) + '" />'
      : '<button class="' + posClass + '" type="button" data-edit="pos">' + esc(posPendingText(entry.pos)) + '</button>';

    var enControl = editing === 'en'
      ? '<input class="edit-input" data-input="en" value="' + esc(entry.english) + '" />'
      : '<p class="en" data-edit="en">' + esc(entry.english) + '</p>';

    var zhControl = editing === 'zh'
      ? '<input class="edit-input" data-input="zh" value="' + esc(zhPending ? '' : entry.chinese) + '" />'
      : '<p class="' + zhClass + '" data-edit="zh">' + esc(zhPending ? PENDING_ZH : entry.chinese) + '</p>';

    return '<li class="row' + (playing ? ' playing' : '') + (entry.mastered ? ' mastered' : '') + '" data-entry="' + esc(entry.id) + '">' +
      '<span class="seq">' + entry.seq + '</span>' +
      '<div class="row-main">' +
        '<div class="meta"><span class="cat">' + esc(entry.category) + '</span>' +
        '<span class="initial">' + esc(entry.initial) + '</span>' + posControl + morphControl + '</div>' +
        enControl + zhControl +
      '</div>' +
      '<div class="audio">' +
        '<button class="play' + (playing ? ' on' : '') + '" type="button" data-play="' + esc(entry.id) + '"' +
          (canPlay ? '' : ' disabled') + '>' + (playing ? '❚❚' : '▶') + '</button>' +
        '<button class="' + (entry.mastered ? 'master on' : 'master') + '" type="button" data-master="' + esc(entry.id) + '" title="标记已掌握">' + (entry.mastered ? '✓' : '○') + '</button>' +
        '<span class="seg-dots" aria-hidden="true">' + segDots + '</span>' +
        '<span class="seg sr-only">' + segLabel + '</span>' +
      '</div>' +
    '</li>';
  }

  function renderList() {
    var batch = currentBatch();
    $('stats').hidden = !batch;
    $('empty').hidden = !!batch;
    $('batch-title').hidden = !batch;
    $('btn-play-all').disabled = !batch;
    $('btn-stop').hidden = !play.running;
    $('btn-collapse').setAttribute('aria-pressed', state.collapseAll ? 'true' : 'false');
    $('stat-ready').textContent = state.settings.engine === 'edge' ? '内置' : (ttsReady ? '系统' : '缺失');

    var groupsNode = $('entry-groups');
    if (!batch) {
      groupsNode.innerHTML = '';
      $('batch-title').textContent = '';
      return;
    }

    var counted = stats(batch);
    $('stat-total').textContent = counted.total;
    $('stat-mastered').textContent = counted.mastered;
    $('stat-pending').textContent = counted.pending;
    $('batch-title').textContent = batch.title + ' · ' + counted.total + ' 条';

    var percent = counted.total === 0 ? 0 : Math.round((counted.mastered / counted.total) * 100);
    $('meter-fill').style.width = percent + '%';
    $('meter').setAttribute('aria-valuenow', String(percent));
    $('meter-label').textContent = '掌握进度 ' + percent + '%（' + counted.mastered + ' / ' + counted.total + '）';

    var list = filteredEntries(batch);
    if (list.length === 0) {
      groupsNode.innerHTML = '<p class="empty">没有匹配的词条。</p>';
      return;
    }

    var groups = [];
    var index = {};
    list.forEach(function (entry) {
      var key = entry.category;
      if (!index[key]) {
        index[key] = { name: key, entries: [] };
        groups.push(index[key]);
      }
      index[key].entries.push(entry);
    });

    groupsNode.innerHTML = groups.map(function (group) {
      var collapsed = state.collapsed[group.name] === true;
      var rows = collapsed ? '' : group.entries.map(renderRow).join('');
      return '<section class="group">' +
        '<button class="group-head" type="button" data-group="' + esc(group.name) + '">' +
          '<span class="group-name">' + esc(group.name) + '</span>' +
          '<span class="group-count">' + group.entries.length + ' 条</span>' +
          '<span class="group-arrow">' + (collapsed ? '▸' : '▾') + '</span>' +
        '</button>' +
        '<ul class="entries">' + rows + '</ul>' +
      '</section>';
    }).join('');
  }

  function renderBatches() {
    var listNode = $('batch-list');
    if (!listNode) return;
    $('batch-empty').hidden = state.batches.length > 0;
    listNode.innerHTML = state.batches.map(function (item) {
      var active = item.id === state.currentId;
      return '<li class="batch' + (active ? ' current' : '') + '">' +
        '<button class="batch-main" type="button" data-batch="' + esc(item.id) + '">' +
          '<p class="batch-title-row">' + esc(item.title) + '</p>' +
          '<p class="batch-meta">' + item.entries.length + ' 条 · ' + esc((item.createdAt || '').slice(0, 10)) + '</p>' +
        '</button>' +
        '<button class="mini" type="button" data-remove="' + esc(item.id) + '">删除</button>' +
      '</li>';
    }).join('');
    var batch = currentBatch();
    $('add-target').textContent = batch ? '追加到「' + batch.title + '」' : '当前没有词表，会新建一个';
  }

  /* ------------------------------ 记忆（间隔重复） ------------------------------ */

  var DAY = 86400000;
  var INTERVALS = [1, 3, 7, 15, 30, 60, 120];

  function todayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  function memoryOf(entry) {
    if (!entry.memory) entry.memory = { ease: 2.5, interval: 0, reps: 0, lapses: 0, due: 0, last: 0 };
    return entry.memory;
  }

  function isDue(entry, at) {
    var memory = entry.memory;
    if (!memory || !memory.last) return true;
    return Number(memory.due || 0) <= (at || Date.now());
  }

  function dueEntries(batch) {
    if (!batch) return [];
    var now = Date.now();
    return batch.entries
      .filter(function (entry) { return isDue(entry, now); })
      .sort(function (left, right) { return Number((left.memory || {}).due || 0) - Number((right.memory || {}).due || 0); });
  }

  function reviewQueue() {
    if (state.review.queue === null) state.review.queue = dueEntries(currentBatch()).map(function (entry) { return entry.id; });
    return state.review.queue;
  }

  function resetReviewQueue() {
    state.review = { index: 0, revealed: false, queue: null };
    state.reviewSession = { good: 0, bad: 0 };
  }

  function gradeEntry(entry, good) {
    var memory = memoryOf(entry);
    if (good) {
      memory.reps += 1;
      var step = Math.min(INTERVALS.length - 1, memory.reps - 1);
      memory.interval = INTERVALS[step];
    } else {
      memory.reps = 0;
      memory.interval = 0;
      memory.lapses += 1;
    }
    memory.due = Date.now() + memory.interval * DAY;
    memory.last = Date.now();
    entry.mastered = memory.reps >= 3;
    markReviewedToday();
    save();
  }

  function markReviewedToday() {
    var key = todayKey();
    if (state.reviewedToday.date !== key) state.reviewedToday = { date: key, count: 0 };
    state.reviewedToday.count += 1;
    save();
  }

  function renderReview() {
    var batch = currentBatch();
    var list = reviewQueue();
    var index = state.review.index;
    var card = $('review-card');
    var empty = $('review-empty');
    var summaryCard = $('review-summary');
    summaryCard.hidden = true;
    var total = batch ? batch.entries.length : 0;
    var due = batch ? dueEntries(batch).length : 0;

    $('rv-due').textContent = due;
    $('rv-done').textContent = state.reviewedToday.date === todayKey() ? state.reviewedToday.count : 0;
    $('rv-mastered').textContent = batch ? stats(batch).mastered : 0;
    $('rv-total').textContent = total;

    if (!batch || list.length === 0) {
      card.hidden = true;
      empty.hidden = false;
      summaryCard.hidden = true;
      return;
    }
    card.hidden = false;
    empty.hidden = true;

    if (index >= list.length) {
      card.hidden = true;
      empty.hidden = true;
      var session = state.reviewSession || { good: 0, bad: 0 };
      var graded = session.good + session.bad;
      if (graded > 0) {
        summaryCard.hidden = false;
        $('sum-good').textContent = session.good;
        $('sum-bad').textContent = session.bad;
        $('sum-rate').textContent = Math.round((session.good / graded) * 100) + '%';
      } else {
        empty.hidden = false;
      }
      return;
    }

    var entry = batch.entries.filter(function (item) { return item.id === list[index]; })[0];
    if (!entry) { card.hidden = true; return; }
    var memory = entry.memory || {};
    $('rv-progress').textContent = (index + 1) + ' / ' + list.length + ' · 已记 ' + (memory.reps || 0) + ' 次' + (memory.lapses ? ' · 忘过 ' + memory.lapses + ' 次' : '');
    $('card-pos').textContent = entry.pos + ' · ' + entry.category;
    $('card-en').textContent = entry.english;
    $('card-zh').textContent = state.review.revealed ? entry.chinese : '点「显示释义」再自评';
    $('card-zh').className = state.review.revealed ? 'card-zh' : 'card-zh masked';
    $('btn-good').disabled = !state.review.revealed;
    $('btn-again').disabled = !state.review.revealed;
    $('btn-reveal').hidden = state.review.revealed;
  }

  function advanceReview() {
    state.review.index += 1;
    state.review.revealed = false;
    renderReview();
  }

  function render() {
    applyTheme();
    applyAppearance();
    setTab(state.tab);
    renderList();
    renderBatches();
    if (state.tab === 'review') renderReview();
    if (state.tab === 'quest') renderQuest();
    $('btn-learn').setAttribute('aria-pressed', state.learn ? 'true' : 'false');
    $('btn-only-unknown').setAttribute('aria-pressed', state.onlyUnknown ? 'true' : 'false');
  }

  function toast(message) {
    Array.prototype.slice.call(document.querySelectorAll('.toast')).forEach(function (old) { old.remove(); });
    var node = document.createElement('div');
    node.className = 'toast';
    node.textContent = message;
    document.body.appendChild(node);
    setTimeout(function () { node.remove(); }, 2400);
  }

  /* ------------------------------ 朗读 ------------------------------ */

  // 网页层的排查日志：写进 Android 的 auto-english-diag.txt，点播放后没声音时看它
  function diag(line) {
    try {
      if (window.Native && typeof Native.logDiag === 'function') Native.logDiag(String(line));
    } catch (error) { /* 日志不能影响朗读 */ }
  }

  function lettersOf(english) {
    var letters = String(english || '').toLowerCase().replace(/[^a-z]/g, '');
    if (letters.length < 2) return '';
    return letters.split('').join(' ');
  }

  function buildSegments(entry) {
    var settings = state.settings;
    var lang = langOfEntry(entry);
    var voiceLang = lang === 'ja' ? 'ja-JP' : settings.accent;
    var segments = [];
    var repeats = Math.max(1, Math.min(3, Number(settings.repeat) || 1));
    for (var round = 0; round < repeats; round += 1) {
      segments.push({ text: entry.english, lang: voiceLang, kind: 'word', gapBefore: round === 0 ? 0 : 0.25 });
    }
    // 拼读只对字母语言的英文有意义；日语不拼字母
    var letters = lang === 'en' && settings.spell ? lettersOf(entry.english) : '';
    if (letters) segments.push({ text: letters, lang: voiceLang, kind: 'spell', gapBefore: Number(settings.letterGap) || 0 });
    if (settings.speakZh && entry.chinese && entry.chinese !== PENDING_ZH) {
      segments.push({ text: entry.chinese, lang: settings.zhLang, kind: 'zh', gapBefore: Number(settings.gap) || 0 });
    }
    return segments;
  }

  function stopPlayback(silent) {
    queue = [];
    play.token += 1;
    play.running = false;
    play.kind = '';
    if (play.timer) { clearTimeout(play.timer); play.timer = null; }
    if (window.Native && Native.stop) { try { Native.stop(); } catch (error) { /* ignore */ } }
    play.entryId = null;
    play.segments = [];
    play.index = 0;
    if (!silent) render();
  }

  function startEntry(entry, keepQueue) {
    if (!ttsReady && state.settings.engine !== 'edge') {
      toast('这台手机没有可用的语音引擎：到设置里切「内置在线音色」，或先装一个 TTS 引擎');
      return;
    }
    if (!entry) return;
    if (play.entryId === entry.id && play.running) { stopPlayback(); return; }
    if (keepQueue !== true) queue = [];
    stopPlayback(true);
    play.token += 1;
    play.entryId = entry.id;
    play.segments = buildSegments(entry);
    play.index = 0;
    play.running = true;
    play.kind = play.segments.length ? play.segments[0].kind : '';
    diag('play ' + entry.english + ' lang=' + langOfEntry(entry) + ' segments=' +
      play.segments.map(function (item) { return item.kind + ':' + item.lang; }).join(',') +
      ' engine=' + state.settings.engine + ' ttsReady=' + ttsReady);
    render();
    nextSegment(play.token);
  }

  function paintDots() {
    var dots = document.querySelectorAll('.row.playing .seg-dots i');
    if (!dots || dots.length !== 3) return;
    var order = ['word', 'spell', 'zh'];
    for (var index = 0; index < dots.length; index += 1) {
      var on = play.kind === order[index];
      if (on) dots[index].classList.add('on');
      else dots[index].classList.remove('on');
    }
  }

  function nextSegment(token) {
    if (token !== play.token || !play.running) return;
    var segment = play.segments[play.index];
    if (!segment) { finishPlayback(token); return; }
    play.kind = segment.kind;
    paintDots();
    var rate = Number(state.settings.rate) || 1;
    if (segment.kind === 'spell') rate = Math.min(2, rate * 1.25);
    var id = 's' + token + '_' + play.index;
    play.timer = setTimeout(function () {
      if (token !== play.token) return;
      try {
        if (state.settings.engine === 'edge' && typeof Native.speakVoice === 'function') {
          var voice = segment.kind === 'zh'
            ? edgeChineseVoice()
            : (segment.lang === 'ja-JP' ? edgeJapaneseVoice() : edgeEnglishVoice());
          diag('segment ' + segment.kind + ' text=' + segment.text + ' voice=' + voice + ' rate=' + Math.min(1.5, rate));
          Native.speakVoice(segment.text, voice, Math.min(1.5, rate), id);
        } else {
          diag('segment(system) ' + segment.kind + ' text=' + segment.text + ' lang=' + segment.lang);
          Native.speak(segment.text, segment.lang, rate, Number(state.settings.pitch) || 1, id);
        }
      } catch (error) {
        diag('segment threw ' + error.message);
        window.__ttsEvent('onError', id);
      }
    }, Math.round((segment.gapBefore || 0) * 1000));
  }

  function finishPlayback(token) {
    if (token !== play.token) return;
    play.running = false;
    play.entryId = null;
    play.segments = [];
    play.kind = '';
    if (queue.length > 0) {
      var nextId = queue.shift();
      var batch = currentBatch();
      var nextEntry = batch && batch.entries.filter(function (item) { return item.id === nextId; })[0];
      if (nextEntry) { startEntry(nextEntry, true); return; }
    }
    render();
  }

  window.__ttsEvent = function (type, id) {
    diag('event ' + type + ' id=' + id);
    if (type === 'onDone') {
      if (id !== 's' + play.token + '_' + play.index) return;
      play.index += 1;
      nextSegment(play.token);
      return;
    }
    if (type === 'onError') {
      stopPlayback();
      toast('朗读失败：这台手机可能缺该语言的语音包');
    }
  };

  window.__ttsReady = function (ok) {
    ttsReady = !!ok;
    renderList();
    var note = '';
    if (state.settings.engine === 'edge') {
      note = ttsReady ? '内置在线音色已启用（系统语音也可用）' : '内置在线音色已启用，不需要系统 TTS 引擎。';
    } else if (!ttsReady) {
      note = '系统没有可用的 TTS 引擎，朗读不可用：装一个 TTS 引擎，或切到「内置在线音色」。';
    }
    else {
      var languages = '';
      try { languages = Native.languages(); } catch (error) { languages = ''; }
      if (languages) {
        var missing = languages.split(',').filter(function (item) { return item.indexOf(':0') > 0; }).map(function (item) { return item.split(':')[0]; });
        note = missing.length ? '这台手机缺这些语音包：' + missing.join(' / ') + '（系统设置→无障碍→文字转语音）' : '语音包齐全。';
      }
    }
    $('voice-note').textContent = note;
    var help = $('tts-help');
    if (help) {
      help.hidden = ttsReady || state.settings.engine === 'edge';
      if (!ttsReady) {
        $('tts-help-text').textContent = '这台手机没有可用的语音引擎，所以朗读和导出音频都用不了。';
      }
    }
    $('platform').textContent = (function () {
      try { return Native.platformInfo(); } catch (error) { return 'Android · WebView'; }
    })();
  };

  /* ------------------------------ 导出 ------------------------------ */

  function markdownOf(batch) {
    var lang = langOfBatch(batch);
    var lines = ['# ' + batch.title, '', '| 分类 | ' + initialFieldName(lang) + ' | 词性 | ' + wordFieldName(lang) + ' | 中文翻译 |',
      '| --- | --- | --- | --- | --- |'];
    batch.entries.forEach(function (entry) {
      lines.push('| ' + entry.category + ' | ' + entry.initial + ' | ' + entry.pos + ' | ' + entry.english + ' | ' + entry.chinese + ' |');
    });
    lines.push('', '共 ' + batch.entries.length + ' 条。');
    return lines.join('\n');
  }

  function csvOf(batch) {
    var quote = function (value) { return '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"'; };
    var lang = langOfBatch(batch);
    var lines = [['分类', initialFieldName(lang), '词性', wordFieldName(lang), '中文翻译', '已掌握'].map(quote).join(',')];
    batch.entries.forEach(function (entry) {
      lines.push([entry.category, entry.initial, entry.pos, entry.english, entry.chinese, entry.mastered ? '是' : '否'].map(quote).join(','));
    });
    return lines.join('\r\n');
  }

  function saveText(filename, content, mime) {
    try {
      var result = String(Native.saveFile(filename, content, mime) || '');
      if (result.indexOf('ok:') === 0) {
        $('export-note').textContent = '已保存到 ' + result.slice(3);
        toast('已保存到手机下载目录');
      } else {
        $('export-note').textContent = result.slice(4) || '保存失败';
        toast('保存失败：' + (result.slice(4) || '未知原因'));
      }
    } catch (error) {
      toast('保存失败：' + error.message);
    }
  }

  function safeFilename(text) {
    return String(text || 'word-lesson').replace(/[\\/:*?"<>|\n\s]+/g, '-').slice(0, 40);
  }

  /* ------------------------------ 语音错误 ------------------------------ */

  function showVoiceError(message) {
    var box = $('voice-error');
    if (!box) return;
    box.hidden = message === '';
    if (message !== '') $('voice-error-text').textContent = message;
  }

  /** 把原生层的英文报错翻成一句能动手的中文（不改原句，只在后面补提示）。 */
  function voiceErrorHint(text) {
    var raw = String(text || '');
    if (/403|401|Forbidden|Unauthorized/i.test(raw)) return '（提示：令牌被服务器拒绝，多半是手机时间不对或系统时间被改过）';
    if (/SSL|Cert|handshake/i.test(raw)) return '（提示：加密连接失败，检查手机时间，或关掉 VPN/代理再试）';
    if (/UnknownHost|Unable to resolve|No address/i.test(raw)) return '（提示：域名解析失败，换个网络试试）';
    if (/timeout|timed out|Timeout/i.test(raw)) return '（提示：连接超时，网络太慢或被拦截）';
    if (/refused|ECONNREFUSED|reset/i.test(raw)) return '（提示：连接被重置，可能是运营商或代理拦截）';
    return '';
  }

  var fallbackSourceTold = false;

  window.__ttsSource = function (id, source) {
    if (String(source || '') !== 'http' || fallbackSourceTold) return;
    fallbackSourceTold = true;
    showVoiceError('');
    toast('主音源连不上，这条用了备用音色（语速/音色固定）');
  };

  window.__ttsError = function (id, message) {
    var text = String(message || '');
    if (text === '') text = '在线合成失败';
    showVoiceError('内置语音失败：' + text + voiceErrorHint(text) + '。可以到设置里「运行自检」看细节，或先切到系统语音。');
    // 内置失败时尽量退回系统语音再试一次
    var fallbackReady = false;
    try { fallbackReady = !!(window.Native && Native.ready && Native.ready()); } catch (error) { fallbackReady = false; }
    if (fallbackReady && play.running) {
      var segment = play.segments[play.index];
      if (segment) {
        try {
          Native.speak(segment.text, segment.lang, Number(state.settings.rate) || 1, Number(state.settings.pitch) || 1, 'fb' + id);
        } catch (error) { /* 已经报过错了 */ }
      }
    }
  };

  /* ------------------------------ 接收系统分享 ------------------------------ */

  window.__sharedText = function (text) {
    var value = String(text || '').trim();
    if (value === '') return;
    var box = $('text');
    box.value = box.value.trim() === '' ? value : box.value + '\n' + value;
    setTab('add');
    render();
    toast('已接收分享的文字，订正后点「生成新词表」');
  };

  /* ------------------------------ 拍照识词 ------------------------------ */

  var ocrWaiters = {};
  window.__ocrResult = function (id, text, error) {
    var waiter = ocrWaiters[id];
    if (!waiter) return;
    delete ocrWaiters[id];
    waiter({ text: text, error: error });
  };

  function ocrFromImage(useCamera) {
    return new Promise(function (resolve) {
      if (!window.Native || typeof Native.pickImage !== 'function') {
        resolve({ error: '当前版本不支持图片识别' });
        return;
      }
      var id = 'o' + Date.now().toString(36) + Math.floor(Math.random() * 10000).toString(36);
      ocrWaiters[id] = resolve;
      try {
        if (useCamera && typeof Native.takePhoto === 'function') Native.takePhoto(id);
        else Native.pickImage(id);
      } catch (error) {
        delete ocrWaiters[id];
        resolve({ error: error.message });
      }
    });
  }

  /* ------------------------------ 事件 ------------------------------ */

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (tab) {
      tab.addEventListener('click', function () {
        var name = tab.getAttribute('data-tab');
        setTab(name);
        lastTab = name;
        $('btn-settings-top').setAttribute('aria-pressed', 'false');
        if (name === 'review') renderReview();
        if (name === 'quest') renderQuest();
      });
    });

    // 右上角「设置」：记住来时的页，点「完成」回去
    var lastTab = 'list';
    function openSettings() {
      if (state.tab !== 'settings') lastTab = state.tab;
      setTab('settings');
      $('btn-settings-top').setAttribute('aria-pressed', 'true');
      window.scrollTo(0, 0);
    }
    function closeSettings() {
      $('btn-settings-top').setAttribute('aria-pressed', 'false');
      setTab(lastTab || 'list');
    }
    $('btn-settings-top').addEventListener('click', function () {
      if (state.tab === 'settings') closeSettings();
      else openSettings();
    });
    $('btn-settings-done').addEventListener('click', closeSettings);

    $('search').addEventListener('input', function (event) {
      state.search = event.target.value;
      renderList();
    });

    $('btn-learn').addEventListener('click', function () {
      state.learn = !state.learn;
      render();
      toast(state.learn ? '学习模式：中文已遮挡，点中文显示' : '学习模式：已关闭');
    });

    $('btn-only-unknown').addEventListener('click', function () {
      state.onlyUnknown = !state.onlyUnknown;
      render();
    });

    $('btn-collapse').addEventListener('click', function () {
      state.collapseAll = !state.collapseAll;
      var batch = currentBatch();
      if (batch) {
        var names = {};
        batch.entries.forEach(function (entry) { names[entry.category] = true; });
        Object.keys(names).forEach(function (name) { state.collapsed[name] = state.collapseAll; });
      }
      renderList();
    });

    $('btn-play-all').addEventListener('click', function () {
      var list = filteredEntries(currentBatch());
      if (list.length === 0) { toast('没有可朗读的词条'); return; }
      queue = list.slice(1).map(function (entry) { return entry.id; });
      startEntry(list[0], true);
      toast('开始顺序朗读 ' + list.length + ' 条');
    });

    $('btn-stop').addEventListener('click', function () { stopPlayback(); });

    $('entry-groups').addEventListener('click', function (event) {
      var target = event.target;
      var groupButton = target.closest('[data-group]');
      if (groupButton) {
        var name = groupButton.getAttribute('data-group');
        state.collapsed[name] = !state.collapsed[name];
        renderList();
        return;
      }
      var morphButton = target.closest('[data-morph]');
      if (morphButton) {
        openMorph(morphButton.getAttribute('data-morph'));
        return;
      }
      var playButton = target.closest('[data-play]');
      if (playButton) {
        var batch = currentBatch();
        var entry = batch && batch.entries.filter(function (item) { return item.id === playButton.getAttribute('data-play'); })[0];
        startEntry(entry || null);
        return;
      }
      var masterButton = target.closest('[data-master]');
      if (masterButton) {
        var masterId = masterButton.getAttribute('data-master');
        var batch2 = currentBatch();
        var target2 = batch2 && batch2.entries.filter(function (item) { return item.id === masterId; })[0];
        if (target2) {
          target2.mastered = target2.mastered !== true;
          if (target2.mastered) {
            var memory = memoryOf(target2);
            memory.reps = Math.max(3, memory.reps || 0);
            memory.interval = INTERVALS[Math.min(INTERVALS.length - 1, memory.reps - 1)];
            memory.due = Date.now() + memory.interval * DAY;
            memory.last = Date.now();
          }
          save();
          renderList();
        }
        return;
      }
      var editNode = target.closest('[data-edit]');
      if (editNode) {
        var field = editNode.getAttribute('data-edit');
        var row = editNode.closest('[data-entry]');
        if (!row) return;
        var entryId = row.getAttribute('data-entry');
        var batch3 = currentBatch();
        var entry2 = batch3 && batch3.entries.filter(function (item) { return item.id === entryId; })[0];
        if (!entry2) return;
        if (state.learn && field === 'zh' && String(editNode.className).indexOf('hidden-zh') >= 0) {
          editNode.classList.remove('hidden-zh');
          return;
        }
        state.editing = { entryId: entryId, field: field };
        renderList();
        var input = document.querySelector('[data-input="' + field + '"]');
        if (input) { input.focus(); if (input.select) input.select(); }
      }
    });

    $('entry-groups').addEventListener('keydown', function (event) {
      if (!event.target || !event.target.getAttribute('data-input')) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        commitEdit(event.target);
      } else if (event.key === 'Escape') {
        state.editing = null;
        renderList();
      }
    });
    $('entry-groups').addEventListener('focusout', function (event) {
      if (!event.target || !event.target.getAttribute('data-input')) return;
      commitEdit(event.target);
    });

    $('btn-ingest').addEventListener('click', function () {
      var raw = $('text').value;
      var chosen = $('lang') ? $('lang').value : 'auto';
      var language = chosen === 'auto' ? detectLanguage(raw) : (chosen === 'ja' ? 'ja' : 'en');
      var entries = parseText(raw, language);
      if (entries.length === 0) { toast('没解析出词条：一行一个，或「单词 词性 中文」'); return; }
      var batch = {
        id: 'b' + Date.now().toString(36),
        title: (language === 'ja' ? '日语词表 · ' : '粘贴词表 · ') + new Date().toLocaleDateString('zh-CN'),
        language: language,
        createdAt: new Date().toISOString(),
        entries: decorate(entries, 0, language),
      };
      state.batches.unshift(batch);
      state.currentId = batch.id;
      resetReviewQueue();
      $('text').value = '';
      save();
      render();
      setTab('list');
      toast('已生成 ' + entries.length + ' 条' + (language === 'ja' ? '（日语）' : ''));
    });

    $('btn-file').addEventListener('click', function () { $('file').click(); });
    $('file').addEventListener('change', function (event) {
      var file = event.target.files && event.target.files[0];
      event.target.value = '';
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () { $('text').value = String(reader.result || ''); toast('已读入 ' + file.name); };
      reader.onerror = function () { toast('读取文件失败'); };
      reader.readAsText(file);
    });

    $('btn-add-submit').addEventListener('click', function () {
      var raw = $('add-text').value;
      var chosen = $('lang') ? $('lang').value : 'auto';
      var batch = currentBatch();
      var batchLang = batch ? langOfBatch(batch) : null;
      var language = chosen === 'auto' ? (batchLang || detectLanguage(raw)) : (chosen === 'ja' ? 'ja' : 'en');
      var switched = false;
      if (batch && chosen !== 'auto' && language !== batchLang) {
        batch = null;          // 语言不同，另起一个新词表，别把日语词塞进英语表
        switched = true;
      }
      if (!batch) {
        batch = {
          id: 'b' + Date.now().toString(36),
          title: (language === 'ja' ? '日语词表 · ' : '自定义词表 · ') + new Date().toLocaleDateString('zh-CN'),
          language: language,
          createdAt: new Date().toISOString(),
          entries: [],
        };
        state.batches.unshift(batch);
        state.currentId = batch.id;
      }
      var entries = parseText(raw, language);
      if (entries.length === 0) { toast('先写几个词再添加'); return; }
      var seen = batch.entries.map(function (entry) { return entry.english + '|' + entry.chinese; });
      var added = 0;
      decorate(entries, batch.entries.length, language).forEach(function (entry) {
        var key = entry.english + '|' + entry.chinese;
        if (seen.indexOf(key) >= 0) return;
        seen.push(key);
        entry.seq = batch.entries.length + 1;
        batch.entries.push(entry);
        added += 1;
      });
      $('add-text').value = '';
      save();
      render();
      toast(switched ? '语言不同，已新建' + languageName(language) + '词表，添加 ' + added + ' 条' : (added > 0 ? '已添加 ' + added + ' 条' : '这些词已经有了'));
    });

    $('batch-list').addEventListener('click', function (event) {
      var open = event.target.closest('[data-batch]');
      if (open) {
        stopPlayback(true);
        state.currentId = open.getAttribute('data-batch');
        resetReviewQueue();
        save();
        render();
        setTab('list');
        return;
      }
      var remove = event.target.closest('[data-remove]');
      if (remove) {
        if (!window.confirm('删除这个批次？')) return;
        var id = remove.getAttribute('data-remove');
        state.batches = state.batches.filter(function (item) { return item.id !== id; });
        if (state.currentId === id) state.currentId = state.batches.length ? state.batches[0].id : null;
        save();
        render();
      }
    });

    $('engine').addEventListener('change', function () {
      readSettings();
      applyEngine();
      toast(state.settings.engine === 'edge' ? '已切到内置在线音色' : '已切到手机系统语音');
    });

    Array.prototype.forEach.call(document.querySelectorAll('.swatch'), function (node) {
      node.addEventListener('click', function () {
        state.settings.palette = node.getAttribute('data-palette');
        save();
        applyAppearance();
        toast('主题色已切换');
      });
    });

    ['accent', 'zhLang', 'ja-voice', 'rate', 'pitch', 'letter-gap', 'gap', 'repeat', 'spell', 'speak-zh', 'theme', 'font-scale', 'accent-scope',
      'radius', 'density', 'heading-font', 'motion', 'show-initial', 'show-category', 'show-seq', 'show-stats'].forEach(function (id) {
      var node = $(id);
      if (!node) return;
      node.addEventListener('input', function () { readSettings(); });
      node.addEventListener('change', function () { readSettings(); });
    });

    $('btn-preview').addEventListener('click', function () {
      var batch = currentBatch();
      var entry = batch && batch.entries.length ? batch.entries[0] : { english: 'busy', chinese: '忙的；繁忙的' };
      startEntry(entry);
    });

    $('btn-export-md').addEventListener('click', function () {
      var batch = currentBatch();
      if (!batch) { toast('还没有词表'); return; }
      saveText(safeFilename(batch.title) + '.md', markdownOf(batch), 'text/markdown');
    });
    $('btn-export-json').addEventListener('click', function () {
      var batch = currentBatch();
      if (!batch) { toast('还没有词表'); return; }
      saveText(safeFilename(batch.title) + '.json', JSON.stringify(batch, null, 2), 'application/json');
    });
    $('btn-export-csv').addEventListener('click', function () {
      var batch = currentBatch();
      if (!batch) { toast('还没有词表'); return; }
      saveText(safeFilename(batch.title) + '.csv', '\ufeff' + csvOf(batch), 'text/csv');
    });
    $('btn-share').addEventListener('click', function () {
      var batch = currentBatch();
      if (!batch) { toast('还没有词表'); return; }
      try { Native.share(markdownOf(batch)); } catch (error) { toast('分享失败：' + error.message); }
    });
    // ---- 语音引擎缺失时的两个入口 ----
    $('btn-tts-settings').addEventListener('click', function () {
      if (window.Native && typeof Native.openTtsSettings === 'function') {
        try { Native.openTtsSettings(); return; } catch (error) { /* fallthrough */ }
      }
      toast('这个版本打不开系统设置，请手动去 设置 → 无障碍 → 文字转语音');
    });
    $('btn-tts-store').addEventListener('click', function () {
      if (window.Native && typeof Native.openStore === 'function') {
        try { Native.openStore('com.google.android.tts'); return; } catch (error) { /* fallthrough */ }
      }
      toast('请到应用商店搜索「Google 文字转语音」');
    });

    // ---- 闯关 ----
    function renderPickList() {
      var box = $('quest-pick');
      var batch = currentBatch();
      if (!batch) { box.innerHTML = '<p class="hint">先在「加词」里建一个词表。</p>'; return; }
      box.innerHTML = batch.entries.map(function (entry) {
        var checked = state.questDraft.picked[entry.id] === true ? ' checked' : '';
        return '<label class="pick-item"><input type="checkbox" data-pick="' + esc(entry.id) + '"' + checked + ' />' +
          '<span>' + esc(entry.english) + ' <span class="zh">' + esc(entry.chinese) + '</span></span></label>';
      }).join('');
    }

    function readQuestForm() {
      var types = Array.prototype.slice.call(document.querySelectorAll('#quest-types input:checked'))
        .map(function (node) { return node.value; });
      var custom = Math.floor(Number($('quest-count-custom').value) || 0);
      var preset = Number($('quest-count').value) || 0;
      var count = custom > 0 ? custom : preset;
      return {
        name: $('quest-name').value.trim(),
        source: $('quest-source').value,
        types: types,
        count: Math.max(0, Math.min(200, count)),
        optionCount: Number($('quest-options-count').value) || 4,
        hearts: Number($('quest-heart-limit').value),
        timerSeconds: Number($('quest-timer').value),
        order: $('quest-order').value === 'wordlist' ? 'wordlist' : 'random',
        replayWrong: $('quest-replay').checked,
      };
    }

    function fillQuestForm(level) {
      $('quest-name').value = level ? level.name : ('关卡 ' + (state.levels.length + 1));
      $('quest-source').value = 'all';
      var picked = level ? level.types || [] : null;
      Array.prototype.forEach.call(document.querySelectorAll('#quest-types input'), function (node) {
        node.checked = !picked || picked.length === 0 || picked.indexOf(node.value) >= 0;
      });
      $('quest-count').value = level && Number(level.count) > 0 && Number(level.count) <= 20 ? String(level.count) : (level ? '0' : '10');
      $('quest-count-custom').value = level && Number(level.count) > 20 ? String(level.count) : '';
      $('quest-options-count').value = String(level && level.optionCount ? level.optionCount : 4);
      $('quest-heart-limit').value = String(level && level.hearts !== undefined ? level.hearts : 3);
      $('quest-timer').value = String(level && level.timerSeconds ? level.timerSeconds : 0);
      $('quest-order').value = level && level.order === 'wordlist' ? 'wordlist' : 'random';
      $('quest-replay').checked = !!(level && level.replayWrong);
      $('quest-pick').hidden = true;
    }

    var editingLevelId = null;

    function openQuestForm(level) {
      editingLevelId = level ? level.id : null;
      fillQuestForm(level || null);
      $('btn-quest-start').textContent = level ? '保存并开始' : '开始闯关';
      $('quest-create').hidden = false;
      window.scrollTo(0, 0);
    }

    $('btn-quest-new').addEventListener('click', function () {
      var panel = $('quest-create');
      if (!panel.hidden) { panel.hidden = true; editingLevelId = null; return; }
      openQuestForm(null);
    });

    $('quest-source').addEventListener('change', function () {
      var manual = $('quest-source').value === 'manual';
      $('quest-pick').hidden = !manual;
      if (manual) renderPickList();
    });

    $('quest-pick').addEventListener('change', function (event) {
      var id = event.target && event.target.getAttribute ? event.target.getAttribute('data-pick') : null;
      if (!id) return;
      if (event.target.checked) state.questDraft.picked[id] = true;
      else delete state.questDraft.picked[id];
    });

    $('btn-quest-cancel').addEventListener('click', function () {
      $('quest-create').hidden = true;
      editingLevelId = null;
    });

    $('btn-quest-start').addEventListener('click', function () {
      var batch = currentBatch();
      if (!batch || batch.entries.length === 0) { toast('先去「加词」建一个词表'); return; }
      var form = readQuestForm();
      if (form.types.length === 0) { toast('至少勾一种题型'); return; }
      var editing = editingLevelId ? state.levels.filter(function (item) { return item.id === editingLevelId; })[0] : null;
      var entries = editing ? batch.entries : questEntriesFor(form.source);
      if (entries.length === 0) {
        toast(form.source === 'manual' ? '还没勾选词条' : '没有可出题的词条');
        return;
      }
      // 编辑时保留原来选的词，别因为改了机会数就把整张词表都塞进来
      var ids = editing
        ? editing.entryIds.filter(function (id) {
            return batch.entries.some(function (entry) { return entry.id === id; });
          })
        : entries.map(function (entry) { return entry.id; });
      if (form.count > 0 && form.count < ids.length) {
        ids = (form.order === 'wordlist' ? ids : shuffle(ids)).slice(0, form.count);
      }
      if (ids.length < 3) { toast('至少 3 个词才能出题（现在 ' + ids.length + ' 个）'); return; }

      var level;
      if (editing) {
        level = editing;
        level.name = form.name || level.name;
        level.entryIds = ids;
        level.types = form.types;
        level.count = form.count;
        level.optionCount = form.optionCount;
        level.hearts = form.hearts;
        level.timerSeconds = form.timerSeconds;
        level.order = form.order;
        level.replayWrong = form.replayWrong;
      } else {
        level = {
          id: 'lv' + Date.now().toString(36),
          name: form.name || ('关卡 ' + (state.levels.length + 1)),
          batchId: batch.id,
          batchTitle: batch.title,
          entryIds: ids,
          types: form.types,
          count: form.count,
          optionCount: form.optionCount,
          hearts: form.hearts,
          timerSeconds: form.timerSeconds,
          order: form.order,
          replayWrong: form.replayWrong,
          createdAt: new Date().toISOString(),
          bestStars: 0,
          bestScore: 0,
          plays: 0,
        };
        state.levels.unshift(level);
      }
      save();
      $('quest-create').hidden = true;
      editingLevelId = null;
      $('quest-name').value = '';
      startLevel(level);
    });

    $('quest-list').addEventListener('click', function (event) {
      var start = event.target.closest('[data-start-level]');
      if (start) {
        var level = state.levels.filter(function (item) { return item.id === start.getAttribute('data-start-level'); })[0];
        if (level) startLevel(level);
        return;
      }
      var edit = event.target.closest('[data-edit-level]');
      if (edit) {
        var target = state.levels.filter(function (item) { return item.id === edit.getAttribute('data-edit-level'); })[0];
        if (target) openQuestForm(target);
        return;
      }
      var remove = event.target.closest('[data-remove-level]');
      if (remove) {
        if (!window.confirm('删除这个关卡？')) return;
        var id = remove.getAttribute('data-remove-level');
        state.levels = state.levels.filter(function (item) { return item.id !== id; });
        save();
        renderQuest();
      }
    });

    $('mistake-list').addEventListener('click', function (event) {
      var play = event.target.closest('[data-mistake-play]');
      if (play) {
        var english = play.getAttribute('data-mistake-play');
        var entry = entriesForMistakes().filter(function (item) {
          return String(item.english).toLowerCase() === String(english).toLowerCase();
        })[0];
        if (entry) {
          startEntry(entry);
        } else {
          var item = state.mistakes[String(english).toLowerCase()];
          if (item) startEntry({ id: 'm:' + item.english, english: item.english, chinese: item.chinese || '' });
        }
        return;
      }
      var remove = event.target.closest('[data-mistake-remove]');
      if (remove) removeMistake(remove.getAttribute('data-mistake-remove'));
    });

    $('btn-mistake-start').addEventListener('click', function () {
      var batch = currentBatch();
      if (!batch) { toast('先建一个词表'); return; }
      var entries = entriesForMistakes();
      if (entries.length < 3) {
        toast('当前词表里能对上 3 个错词才能开一关（现在 ' + entries.length + ' 个）');
        return;
      }
      var ids = entries.slice(0, 20).map(function (entry) { return entry.id; });
      var level = {
        id: 'lv' + Date.now().toString(36),
        name: '错词闯关',
        batchId: batch.id,
        batchTitle: batch.title,
        entryIds: ids,
        types: ['en2zh', 'zh2en', 'listen'],
        count: 0,
        optionCount: 4,
        hearts: 3,
        timerSeconds: 0,
        order: 'random',
        replayWrong: true,
        createdAt: new Date().toISOString(),
        bestStars: 0,
        bestScore: 0,
        plays: 0,
      };
      state.levels.unshift(level);
      save();
      startLevel(level);
    });

    $('quest-options').addEventListener('click', function (event) {
      var button = event.target.closest('[data-option]');
      if (!button) return;
      answerQuest(Number(button.getAttribute('data-option')));
    });

    $('btn-quest-next').addEventListener('click', function () { nextQuest(); });

    $('quest-listen').addEventListener('click', function () {
      var session = state.quest;
      if (!session) return;
      var question = session.questions[session.index];
      var entry = question ? batchEntry(question.entryId) : null;
      if (entry) questSpeak(entry);
    });

    $('btn-quest-quit').addEventListener('click', function () {
      if (!window.confirm('退出当前闯关？进度不保存')) return;
      closeQuest();
    });

    $('btn-quest-again').addEventListener('click', function () {
      var level = state.quest && state.quest.level;
      closeQuest();
      if (level) startLevel(level);
    });

    $('btn-quest-back').addEventListener('click', function () { closeQuest(); });

    // ---- 语音状态条：一进页面就知道语音通不通，不必先摸到设置里 ----
    var VOICE_CHECK_KEY = 'wordlesson.voicecheck.v1';
    var VOICE_CHECK_EVERY = 6 * 60 * 60 * 1000;

    function setVoiceChip(chipState, text) {
      var chip = $('voice-chip');
      if (!chip) return;
      chip.hidden = !text;
      chip.setAttribute('data-state', chipState || '');
      chip.textContent = text || '';
    }

    function chipFromReport(data) {
      if (data.edge) return ['ok', '语音可用 ✓　点这里看细节'];
      if (data.http) return ['fallback', '主音源不通，已用备用音色（只读英文单词）　点这里看细节'];
      if (data.dns === false) return ['bad', '连不上语音服务器（域名解析失败）　点这里看细节'];
      return ['bad', '语音不可用：' + String(data.edgeError || '未知原因').slice(0, 40) + '　点这里看细节'];
    }

    function maybeAutoCheckVoice() {
      if (!window.Native || typeof Native.runSelfTest !== 'function') return;
      var last = 0;
      try { last = Number(localStorage.getItem(VOICE_CHECK_KEY)) || 0; } catch (error) { last = 0; }
      if (last > 0 && Date.now() - last < VOICE_CHECK_EVERY) return;
      setVoiceChip('', '正在检查语音…');
      try {
        Native.runSelfTest('auto');
      } catch (error) {
        setVoiceChip('bad', '语音检查没能启动　点这里重试');
      }
    }

    $('voice-chip').addEventListener('click', function () {
      openSettings();
      runSelfTest();
      var panel = $('selftest-output');
      if (panel) panel.hidden = false;
    });

    // ---- 语音错误提示 ----
    $('btn-voice-error-close').addEventListener('click', function () { showVoiceError(''); });
    $('btn-voice-error-selftest').addEventListener('click', function () {
      runSelfTest();
    });

    $('btn-selftest').addEventListener('click', function () { runSelfTest(); });
    $('btn-diag').addEventListener('click', function () {
      if (!window.Native || typeof Native.writeDiag !== 'function') { toast('这个版本没有日志能力'); return; }
      try {
        var result = String(Native.writeDiag());
        toast(result.indexOf('ok:') === 0 ? '日志已写到 ' + result.slice(3) : '写日志失败：' + result);
      } catch (error) {
        toast('写日志失败：' + error.message);
      }
    });

    function runSelfTest() {
      var out = $('selftest-output');
      out.hidden = false;
      out.textContent = '检测中…（在线语音最多等 30 秒）';
      if (!window.Native || typeof Native.runSelfTest !== 'function') {
        out.textContent = '这个版本没有自检能力（请更新 App）。';
        return;
      }
      try {
        Native.runSelfTest('st' + Date.now().toString(36));
      } catch (error) {
        out.textContent = '自检启动失败：' + error.message;
      }
    }

    window.__selfTest = function (payload, id) {
      var out = $('selftest-output');
      if (!out) return;
      var data = {};
      try { data = JSON.parse(String(payload || '{}')); } catch (error) { data = {}; }
      var lines = [
        '引擎: ' + (data.engine === 'system' ? '手机系统语音' : '内置在线音色'),
        '系统语音就绪: ' + (data.systemReady ? '是' : '否'),
        '系统语音包: ' + String(data.languages || '（空）'),
        'DNS 解析 speech.platform.bing.com: ' + (data.dns ? '通' : '不通' + (data.dnsNote ? '（' + data.dnsNote + '）' : '')),
        '在线合成: ' + (data.edge ? '成功，' + data.edgeBytes + ' 字节 / ' + data.edgeCostMs + 'ms' : '失败：' + (data.edgeError || '未知原因')),
        '备用音源（公共词典发音）: ' + (data.http ? '可用，' + data.httpBytes + ' 字节' : '不可用'),
        '本机播放器: ' + (data.player === false ? '不可用' : '可用'),
      ];
      if (data.ocr !== undefined) {
        lines.push('离线文字识别（中/英/日）: ' + (data.ocr
          ? '可用，耗时 ' + data.ocrCostMs + 'ms（识别测试图：hello 123）'
          : '失败：' + (data.ocrError || '未知原因')));
      }
      var verdict;
      if (data.edge) verdict = '结论：语音可用，下面会自动播一段测试音，能听到就没问题。';
      else if (data.http) verdict = '结论：主音源连不上，但备用音源可用，英文单词还能读（中文释义会没声音）。';
      else if (data.dns === false) verdict = '结论：连不上语音服务器（域名解析失败），换个网络或关掉代理再试。';
      else verdict = '结论：语音合成失败，原因见上面那行。';
      out.textContent = lines.join('\n') + '\n' + verdict;
      var chip = chipFromReport(data);
      setVoiceChip(chip[0], chip[1]);
      try { localStorage.setItem(VOICE_CHECK_KEY, String(Date.now())); } catch (error) { /* ignore */ }
      if (String(id || '') === 'auto') {
        // 启动时自动检查：只更新状态条，不弹提示、不自动放测试音，免得不小心出声
        if (!data.edge && !data.http) showVoiceError('语音不可用：' + (data.edgeError || '未知原因') + voiceErrorHint(data.edgeError));
        return;
      }
      if (!data.edge && !data.http) {
        showVoiceError('内置在线语音不可用：' + (data.edgeError || '未知原因') + voiceErrorHint(data.edgeError));
      } else {
        showVoiceError('');
      }
      // 能合成出音频就直接放一遍：听到声音=链路全通，听不到而这里写着成功=播放器/音量的问题
      if (data.edgePath && window.Native && typeof Native.playFile === 'function') {
        try { Native.playFile(String(data.edgePath), 'selftest'); } catch (error) { /* 听不到就看文字 */ }
      }
      toast(verdict.replace('结论：', ''));
    };

    // ---- 拍照识词 ----
    async function runOcr(useCamera) {
      var status = $('ocr-status');
      status.textContent = useCamera ? '正在打开相机…（首次识别会先加载模型，可能要等几秒）' : '正在选图并识别…（首次会先加载识别模型，可能要等几秒）';
      diag('ocr start camera=' + useCamera);
      var result = await ocrFromImage(useCamera);
      diag('ocr end text=' + (result && result.text ? result.text.length : 0) + ' error=' + (result && result.error ? result.error : ''));
      if (result && result.error) {
        status.textContent = result.error;
        toast(result.error);
        return;
      }
      var text = String(result.text || '').trim();
      if (text === '') {
        status.textContent = '没识别出文字';
        return;
      }
      var box = $('text');
      box.value = box.value.trim() === '' ? text : box.value + '\n' + text;
      status.textContent = '已识别 ' + text.split('\n').length + ' 行，订正后点「生成新词表」';
      toast('识别完成，共 ' + text.split('\n').length + ' 行');
    }
    $('btn-ocr').addEventListener('click', function () { void runOcr(false); });
    $('btn-camera').addEventListener('click', function () { void runOcr(true); });

    // ---- 词根词缀面板 ----
    $('btn-morph-close').addEventListener('click', closeMorph);

    // ---- 播放刚导出的音频 ----
    var lastAudioUri = '';
    window.__playDone = function () {
      $('audio-note').textContent = '播放完毕（下载/DSH-Go/）';
    };
    window.__playError = function (id, message) {
      $('audio-note').textContent = '播放失败：' + message;
    };
    $('btn-play-exported').addEventListener('click', function () {
      if (!lastAudioUri) { toast('先导出一条音频'); return; }
      if (!window.Native || typeof Native.playFile !== 'function') { toast('这个版本不能播放导出文件'); return; }
      try {
        Native.playFile(lastAudioUri, 'exported');
        $('audio-note').textContent = '正在播放…';
      } catch (error) {
        toast('播放失败：' + error.message);
      }
    });

    // ---- 再复习一轮 ----
    $('btn-review-again').addEventListener('click', function () {
      state.reviewSession = { good: 0, bad: 0 };
      state.review = { index: 0, revealed: false, queue: dueEntries(currentBatch()).map(function (entry) { return entry.id; }) };
      if (state.review.queue.length === 0) {
        toast('今天没有到期要复习的词了');
        renderReview();
        return;
      }
      renderReview();
    });

    // ---- 空状态入口 ----
    $('btn-empty-paste').addEventListener('click', function () {
      setTab('add');
      setTimeout(function () { $('text').focus(); }, 120);
    });
    $('btn-empty-photo').addEventListener('click', function () {
      setTab('add');
      setTimeout(function () { $('btn-camera').click(); }, 120);
    });

    // ---- 顶部滚动阴影 ----
    var headNode = document.querySelector('.head');
    function syncHeadHeight() {
      if (!headNode) return;
      var height = Math.round(headNode.getBoundingClientRect().height);
      if (height > 0) document.documentElement.style.setProperty('--head-h', height + 'px');
    }
    if (headNode) {
      window.addEventListener('scroll', function () {
        headNode.classList.toggle('scrolled', window.scrollY > 4);
      }, { passive: true });
      window.addEventListener('resize', syncHeadHeight);
      syncHeadHeight();
      setTimeout(syncHeadHeight, 120);
    }

    // ---- 记忆 ----
    $('btn-reveal').addEventListener('click', function () {
      state.review.revealed = true;
      renderReview();
    });
    $('btn-good').addEventListener('click', function () { gradeCurrent(true); });
    $('btn-again').addEventListener('click', function () { gradeCurrent(false); });
    $('btn-skip').addEventListener('click', function () { advanceReview(); });

    function currentReviewEntry() {
      var batch = currentBatch();
      var list = reviewQueue();
      var id = list[state.review.index];
      if (!batch || !id) return null;
      return batch.entries.filter(function (item) { return item.id === id; })[0] || null;
    }

    function gradeCurrent(good) {
      var entry = currentReviewEntry();
      if (!entry) return;
      if (!state.review.revealed) { toast('先点「显示释义」再自评'); return; }
      gradeEntry(entry, good);
      if (!good) recordMistake(entry);
      if (!state.reviewSession) state.reviewSession = { good: 0, bad: 0 };
      if (good) state.reviewSession.good += 1; else state.reviewSession.bad += 1;
      advanceReview();
      renderList();
    }

    // ---- 备份 / 恢复 ----
    $('btn-backup').addEventListener('click', function () {
      var payload = {
        app: 'wordlesson',
        version: 3,
        exportedAt: new Date().toISOString(),
        batches: state.batches,
        settings: state.settings,
        currentId: state.currentId,
        reviewedToday: state.reviewedToday,
        levels: state.levels,
        mistakes: state.mistakes,
      };
      saveText('wordlesson-backup-' + todayKey() + '.json', JSON.stringify(payload, null, 2), 'application/json');
      $('backup-note').textContent = '备份含 ' + state.batches.length + ' 个词表、共 ' + state.batches.reduce(function (sum, item) { return sum + item.entries.length; }, 0) + ' 条、' + state.levels.length + ' 个关卡。';
    });
    $('btn-restore').addEventListener('click', function () { $('restore-file').click(); });
    $('restore-file').addEventListener('change', function (event) {
      var file = event.target.files && event.target.files[0];
      event.target.value = '';
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = JSON.parse(String(reader.result || ''));
          // 先完整校验，任何一处不对都不动现有数据
          if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.batches)) throw new Error('不是本 App 的备份文件');
          parsed.batches.forEach(function (item) {
            if (!item || typeof item !== 'object' || !Array.isArray(item.entries)) {
              throw new Error('备份文件里有损坏的词表（缺少词条列表），已放弃恢复');
            }
          });
          if (parsed.settings !== undefined && (parsed.settings === null || typeof parsed.settings !== 'object')) {
            throw new Error('备份里的设置格式不对，已放弃恢复');
          }
          var incomingEntries = parsed.batches.reduce(function (sum, item) { return sum + item.entries.length; }, 0);
          var incomingLevels = Array.isArray(parsed.levels) ? parsed.levels.length : 0;
          var currentEntries = state.batches.reduce(function (sum, item) { return sum + item.entries.length; }, 0);
          if (!window.confirm('用备份覆盖当前 ' + state.batches.length + ' 个词表（' + currentEntries + ' 条）？\n备份里：' +
              parsed.batches.length + ' 个词表、' + incomingEntries + ' 条、' + incomingLevels + ' 个关卡。')) return;

          var before = {
            batches: state.batches, settings: state.settings, currentId: state.currentId,
            reviewedToday: state.reviewedToday, levels: state.levels, mistakes: state.mistakes,
          };
          state.batches = parsed.batches;
          state.settings = Object.assign({}, DEFAULT_SETTINGS, parsed.settings || {});
          state.currentId = parsed.currentId && parsed.batches.some(function (item) { return item.id === parsed.currentId; })
            ? parsed.currentId
            : (parsed.batches.length ? parsed.batches[0].id : null);
          state.reviewedToday = parsed.reviewedToday || { date: '', count: 0 };
          state.levels = Array.isArray(parsed.levels) ? parsed.levels : [];
          state.mistakes = parsed.mistakes && typeof parsed.mistakes === 'object' ? parsed.mistakes : {};
          state.quest = null;
          state.editing = null;
          resetReviewQueue();
          if (!save()) {
            // 写不进本机存储（比如空间满了）：把内存也退回恢复前，避免“界面变了但没存住”
            state.batches = before.batches;
            state.settings = before.settings;
            state.currentId = before.currentId;
            state.reviewedToday = before.reviewedToday;
            state.levels = before.levels;
            state.mistakes = before.mistakes;
            throw new Error('恢复后写不进本机存储（可能空间不足），已保持恢复前的数据');
          }
          fillSettings();
          render();
          $('backup-note').textContent = '已恢复 ' + parsed.batches.length + ' 个词表、' + incomingEntries + ' 条' +
            (incomingLevels ? '、' + incomingLevels + ' 个关卡' : '') + '。';
          toast('恢复完成');
        } catch (error) {
          $('backup-note').textContent = '恢复失败：' + error.message;
          toast('恢复失败：' + error.message);
        }
      };
      reader.onerror = function () { toast('读取文件失败'); };
      reader.readAsText(file);
    });

    // ---- 朗读音频导出（原生合成 WAV）----
    var renderWaiters = {};
    window.__renderResult = function (id, path, error, note) {
      var waiter = renderWaiters[id];
      if (!waiter) return;
      delete renderWaiters[id];
      waiter({ path: path, error: error, note: String(note || '') });
    };

    function renderOne(entry) {
      return new Promise(function (resolve) {
        if (!window.Native || typeof Native.renderEntry !== 'function') {
          resolve({ error: '当前版本不支持导出音频' });
          return;
        }
        var id = 'r' + Date.now().toString(36) + Math.floor(Math.random() * 10000).toString(36);
        renderWaiters[id] = resolve;
        var ja = langOfEntry(entry) === 'ja';
        var letters = !ja && state.settings.spell ? lettersOf(entry.english) : '';
        var chinese = entry.chinese === PENDING_ZH ? '' : entry.chinese;
        try {
          Native.renderEntry(
            entry.english,
            letters,
            state.settings.speakZh === false ? '' : chinese,
            ja ? edgeJapaneseVoice() : state.settings.accent,
            state.settings.zhLang,
            Number(state.settings.rate) || 1,
            Number(state.settings.pitch) || 1,
            String(entry.seq).padStart(2, '0') + '-' + entry.english,
            id
          );
        } catch (error) {
          delete renderWaiters[id];
          resolve({ error: error.message });
        }
      });
    }

    async function exportAudio(list) {
      var note = $('audio-note');
      if (!list || list.length === 0) { toast('还没有词条'); return; }
      if (!window.Native || typeof Native.renderEntry !== 'function') {
        note.textContent = '这个版本没有音频导出能力，先用播放键听。';
        toast(note.textContent);
        return;
      }
      var done = 0;
      var failed = 0;
      var fallback = 0;
      for (var index = 0; index < list.length; index += 1) {
        note.textContent = '正在合成 ' + (index + 1) + ' / ' + list.length + '：' + list[index].english;
        var result = await renderOne(list[index]);
        if (result && result.error) {
          failed += 1;
        } else {
          done += 1;
          if (result && result.note) fallback += 1;
          if (result && result.path) lastAudioUri = result.path;
        }
      }
      note.textContent = '完成：成功 ' + done + ' 条' + (failed > 0 ? '，失败 ' + failed + ' 条' : '')
        + (fallback > 0 ? '，其中 ' + fallback + ' 条只读了单词（主音源不通，用了备用音色）' : '')
        + '（下载/DSH-Go/）';
      $('btn-play-exported').disabled = lastAudioUri === '';
      toast(note.textContent);
    }

    $('btn-export-audio').addEventListener('click', function () {
      var list = filteredEntries(currentBatch());
      void exportAudio(list);
    });
    $('btn-export-audio-one').addEventListener('click', function () {
      var list = filteredEntries(currentBatch());
      void exportAudio(list.slice(0, 1));
    });

    $('btn-clear').addEventListener('click', function () {
      if (!window.confirm('清除本机所有词表与设置？')) return;
      try { localStorage.removeItem(STORE_KEY); } catch (error) { /* ignore */ }
      state.batches = [];
      state.currentId = null;
      state.settings = Object.assign({}, DEFAULT_SETTINGS);
      state.search = '';
      state.learn = false;
      state.onlyUnknown = false;
      state.editing = null;
      render();
      fillSettings();
      toast('已清除');
    });

    maybeAutoCheckVoice();
  }

  function commitEdit(input) {
    if (!state.editing) return;
    var field = state.editing.field;
    var entryId = state.editing.entryId;
    var value = String(input.value || '').trim();
    var batch = currentBatch();
    var entry = batch && batch.entries.filter(function (item) { return item.id === entryId; })[0];
    state.editing = null;
    if (entry) {
      if (field === 'pos') entry.pos = value === '' ? PENDING_POS : (normalizePos(value) || value);
      if (field === 'zh') entry.chinese = value === '' ? PENDING_ZH : value;
      if (field === 'en') {
        entry.english = value === '' ? PENDING_ZH : value;
        var editLang = langOfBatch(batch);
        entry.initial = initialOf(value, editLang) || '·';
        entry.category = entry.initial === '·' ? '未分组' : (editLang === 'ja' ? '首字 ' : '首字母 ') + entry.initial;
      }
      save();
    }
    renderList();
  }

  function fillSettings() {
    var settings = state.settings;
    $('accent').value = settings.accent;
    $('zh-lang').value = settings.zhLang;
    if ($('ja-voice')) $('ja-voice').value = settings.jaVoice || 'ja-JP-NanamiNeural';
    $('rate').value = String(settings.rate);
    $('pitch').value = String(settings.pitch);
    $('letter-gap').value = String(settings.letterGap);
    $('gap').value = String(settings.gap);
    $('repeat').value = String(settings.repeat);
    $('spell').checked = settings.spell !== false;
    $('speak-zh').checked = settings.speakZh !== false;
    $('theme').value = settings.theme || 'light';
    $('engine').value = settings.engine === 'system' ? 'system' : 'edge';
    if ($('accent-scope')) $('accent-scope').value = settings.accentScope || 'text';
    $('radius').value = settings.radius || 'md';
    $('density').value = settings.density || 'normal';
    $('heading-font').value = settings.headingFont === 'sans' ? 'sans' : 'serif';
    $('motion').value = settings.motion === 'reduced' ? 'reduced' : 'full';
    $('show-initial').checked = settings.showInitial !== false;
    $('show-category').checked = settings.showCategory !== false;
    $('show-seq').checked = settings.showSeq !== false;
    $('show-stats').checked = settings.showStats !== false;
    $('font-scale').value = String(settings.fontScale || 1);
    $('rate-val').textContent = Number(settings.rate).toFixed(2);
    $('pitch-val').textContent = Number(settings.pitch).toFixed(2);
    $('letter-gap-val').textContent = Number(settings.letterGap).toFixed(2) + 's';
    $('gap-val').textContent = Number(settings.gap).toFixed(2) + 's';
    $('font-scale-val').textContent = Number(settings.fontScale || 1).toFixed(2);
  }

  function readSettings() {
    // 从旧设置起步，避免只改一个开关就把 voice / zhVoice 这类字段丢掉
    state.settings = Object.assign({}, state.settings, {
      accent: $('accent').value,
      zhLang: $('zh-lang').value,
      jaVoice: $('ja-voice') ? $('ja-voice').value : (state.settings.jaVoice || 'ja-JP-NanamiNeural'),
      rate: Math.min(1.4, Math.max(0.6, Number($('rate').value) || 1)),
      pitch: Math.min(1.3, Math.max(0.7, Number($('pitch').value) || 1)),
      letterGap: Math.min(0.4, Math.max(0, Number($('letter-gap').value) || 0)),
      gap: Math.min(1.2, Math.max(0, Number($('gap').value) || 0)),
      repeat: Math.min(3, Math.max(1, Number($('repeat').value) || 1)),
      spell: $('spell').checked,
      speakZh: $('speak-zh').checked,
      theme: $('theme').value,
      fontScale: Math.min(1.25, Math.max(0.9, Number($('font-scale').value) || 1)),
      engine: $('engine').value === 'system' ? 'system' : 'edge',
      accentScope: $('accent-scope') ? $('accent-scope').value : (state.settings.accentScope || 'text'),
      radius: $('radius').value,
      density: $('density').value,
      headingFont: $('heading-font').value === 'sans' ? 'sans' : 'serif',
      motion: $('motion').value === 'reduced' ? 'reduced' : 'full',
      showInitial: $('show-initial').checked,
      showCategory: $('show-category').checked,
      showSeq: $('show-seq').checked,
      showStats: $('show-stats').checked,
    });
    $('rate-val').textContent = state.settings.rate.toFixed(2);
    $('pitch-val').textContent = state.settings.pitch.toFixed(2);
    $('letter-gap-val').textContent = state.settings.letterGap.toFixed(2) + 's';
    $('gap-val').textContent = state.settings.gap.toFixed(2) + 's';
    $('font-scale-val').textContent = state.settings.fontScale.toFixed(2);
    save();
    applyTheme();
    applyAppearance();
    applyEngine();
    renderList();
  }

  /* ------------------------------ 闯关（自定义关卡） ------------------------------ */

  var QUEST_TYPES = [
    { id: 'en2zh', label: '看词选义', prompt: 'en' },
    { id: 'zh2en', label: '看义选词', prompt: 'zh' },
    { id: 'listen', label: '听音辨词', prompt: 'audio' },
  ];

  function shuffle(list) {
    var copy = list.slice();
    for (var index = copy.length - 1; index > 0; index -= 1) {
      var pick = Math.floor(Math.random() * (index + 1));
      var temp = copy[index];
      copy[index] = copy[pick];
      copy[pick] = temp;
    }
    return copy;
  }

  function recordMistake(entry) {
    if (!entry || !entry.english) return;
    var key = String(entry.english).toLowerCase();
    var item = state.mistakes[key] || { english: entry.english, chinese: entry.chinese || '', count: 0, at: '' };
    item.english = entry.english;
    if (entry.chinese) item.chinese = entry.chinese;
    item.count = Number(item.count || 0) + 1;
    item.at = new Date().toISOString();
    state.mistakes[key] = item;
    save();
  }

  function mistakeList() {
    return Object.keys(state.mistakes).map(function (key) { return state.mistakes[key]; })
      .sort(function (a, b) {
        return (Number(b.count || 0) - Number(a.count || 0)) || String(b.at || '').localeCompare(String(a.at || ''));
      });
  }

  function removeMistake(english) {
    delete state.mistakes[String(english).toLowerCase()];
    save();
    renderMistakes();
  }

  function renderMistakes() {
    var block = $('mistake-block');
    if (!block) return;
    var list = mistakeList();
    var session = state.quest;
    var hide = list.length === 0 || (session && !session.done);
    block.hidden = hide;
    if (hide) return;
    var shown = list.slice(0, 8);
    $('mistake-hint').textContent = '答错或标「不认识」的词会收在这里。共 ' + list.length + ' 个' +
      (list.length > shown.length ? '，先显示最常错的 ' + shown.length + ' 个' : '') + '。';
    $('mistake-list').innerHTML = shown.map(function (item) {
      return '<div class="mistake-row">' +
        '<button class="mistake-row-main" type="button" data-mistake-play="' + esc(item.english) + '">' +
          '<b>' + esc(item.english) + '</b><span class="zh">' + esc(item.chinese || '') + '</span>' +
        '</button>' +
        '<span class="mistake-times">×' + esc(item.count || 1) + '</span>' +
        '<button class="mini" type="button" data-mistake-remove="' + esc(item.english) + '">移出</button>' +
      '</div>';
    }).join('');
  }

  function entriesForMistakes() {
    var batch = currentBatch();
    if (!batch) return [];
    var wanted = {};
    mistakeList().forEach(function (item) { wanted[String(item.english).toLowerCase()] = true; });
    return batch.entries.filter(function (entry) {
      return wanted[String(entry.english).toLowerCase()] === true;
    });
  }

  function questEntriesFor(source) {
    var batch = currentBatch();
    if (!batch) return [];
    if (source === 'unknown') return batch.entries.filter(function (entry) { return entry.mastered !== true; });
    if (source === 'manual') {
      return batch.entries.filter(function (entry) { return state.questDraft.picked[entry.id] === true; });
    }
    return batch.entries.slice();
  }

  function audioAvailable() {
    return ttsReady || state.settings.engine === 'edge';
  }

  var QUEST_TYPE_IDS = ['en2zh', 'zh2en', 'listen'];

  function levelTypes(level) {
    var wanted = level && Array.isArray(level.types) && level.types.length ? level.types : QUEST_TYPE_IDS;
    var usable = wanted.filter(function (id) {
      return QUEST_TYPE_IDS.indexOf(id) >= 0 && (id !== 'listen' || audioAvailable());
    });
    return usable.length ? usable : ['en2zh'];
  }

  function levelHearts(level) {
    var value = Number(level && level.hearts);
    if (value === 0) return 0;          // 0 = 无限
    if (value >= 1) return Math.min(5, Math.floor(value));
    return 3;
  }

  function levelTimer(level) {
    var value = Number(level && level.timerSeconds);
    return value > 0 ? Math.min(60, Math.floor(value)) : 0;
  }

  function questSpeak(entry) {
    try {
      var ja = langOfEntry(entry) === 'ja';
      if (state.settings.engine === 'edge' && typeof Native.speakVoice === 'function') {
        Native.speakVoice(entry.english, ja ? edgeJapaneseVoice() : edgeEnglishVoice(), Math.min(1.5, Number(state.settings.rate) || 1), 'q' + Date.now().toString(36));
      } else if (ttsReady) {
        Native.speak(entry.english, ja ? 'ja-JP' : state.settings.accent, Number(state.settings.rate) || 1, Number(state.settings.pitch) || 1, 'q' + Date.now().toString(36));
      }
    } catch (error) { /* 没声音也不影响答题 */ }
  }

  function makeQuestion(entry, batch, type, pool, optionCount) {
    var options = [];
    var want = Math.max(2, Math.min(6, Number(optionCount) || 4));
    var answerText = type === 'en2zh' ? entry.chinese : entry.english;
    options.push({ text: answerText, correct: true });
    var others = shuffle(pool.filter(function (item) { return item.id !== entry.id; }));
    for (var index = 0; index < others.length && options.length < want; index += 1) {
      var text = type === 'en2zh' ? others[index].chinese : others[index].english;
      if (text === answerText) continue;
      if (options.some(function (item) { return item.text === text; })) continue;
      options.push({ text: text, correct: false });
    }
    if (options.length < 2) return null;
    return {
      type: type,
      entryId: entry.id,
      english: entry.english,
      chinese: entry.chinese,
      options: shuffle(options),
    };
  }

  function questionsFrom(level, ids) {
    var batch = currentBatch();
    if (!batch) return [];
    var pool = batch.entries.slice();
    var selected = (ids || []).map(function (id) {
      return pool.filter(function (entry) { return entry.id === id; })[0];
    }).filter(Boolean);
    if (!level || level.order !== 'wordlist') selected = shuffle(selected);
    var types = levelTypes(level);
    var optionCount = Number(level && level.optionCount) || 4;
    var questions = [];
    selected.forEach(function (entry, index) {
      var question = makeQuestion(entry, batch, types[index % types.length], pool, optionCount);
      if (question) questions.push(question);
    });
    return questions;
  }

  function buildQuestions(level) {
    return questionsFrom(level, level && level.entryIds ? level.entryIds : []);
  }

  function startLevel(level) {
    var questions = buildQuestions(level);
    if (questions.length === 0) {
      toast('这个关卡没有可出的题（词条太少或都缺中/英文）');
      return;
    }
    var hearts = levelHearts(level);
    state.quest = {
      level: level,
      questions: questions,
      index: 0,
      correct: 0,
      wrong: 0,
      hearts: hearts,
      maxHearts: hearts,
      unlimited: hearts === 0,
      wrongIds: [],
      combo: 0,
      bestCombo: 0,
      answered: false,
      done: false,
    };
    level.plays = Number(level.plays || 0) + 1;
    save();
    setTab('quest');
    renderQuest();
    // 听音题自动读一遍
    var current = questions[0];
    if (current && current.type === 'listen') {
      var entry = batchEntry(current.entryId);
      if (entry) questSpeak(entry);
    }
  }

  function batchEntry(id) {
    var batch = currentBatch();
    if (!batch) return null;
    return batch.entries.filter(function (entry) { return entry.id === id; })[0] || null;
  }

  function renderQuest() {
    var create = $('quest-create');
    var list = $('quest-list');
    var play = $('quest-play');
    var result = $('quest-result');
    var empty = $('quest-empty');
    var session = state.quest;

    if ($('quest-create').hidden === false) { /* 保持新建面板 */ }
    renderMistakes();
    if (session && !session.done) {
      play.hidden = false;
      list.hidden = true;
      empty.hidden = true;
      result.hidden = true;
      renderQuestion();
      return;
    }
    clearQuestTimer();
    play.hidden = true;
    if (session && session.done) {
      list.hidden = true;
      empty.hidden = true;
      result.hidden = false;
      return;
    }
    list.hidden = state.levels.length === 0;
    empty.hidden = state.levels.length > 0;
    result.hidden = true;
    renderQuestList();
  }

  function renderQuestList() {
    var list = $('quest-list');
    if (!list) return;
    list.innerHTML = state.levels.map(function (level) {
      var stars = Number(level.bestStars || 0);
      var starHtml = [1, 2, 3].map(function (index) {
        return '<span class="' + (index <= stars ? '' : 'off') + '">★</span>';
      }).join('');
      var meta = level.entryIds.length + ' 个词 · 最佳 ' + (level.bestScore || 0) + '% · 挑战 ' + (level.plays || 0) + ' 次';
      var typeNames = levelTypes(level).map(function (id) {
        var found = QUEST_TYPES.filter(function (type) { return type.id === id; })[0];
        return found ? found.label : id;
      });
      var hearts = levelHearts(level);
      var timer = levelTimer(level);
      var config = typeNames.join('/') +
        ' · ' + (Number(level.optionCount) || 4) + ' 选项' +
        ' · ' + (hearts === 0 ? '无限机会' : hearts + ' 次机会') +
        (timer ? ' · 每题 ' + timer + 's' : ' · 不限时') +
        (level.order === 'wordlist' ? ' · 按顺序' : ' · 打乱') +
        (level.replayWrong ? ' · 错题重练' : '');
      return '<div class="quest-row" data-level="' + esc(level.id) + '">' +
        '<button class="quest-row-main" type="button" data-start-level="' + esc(level.id) + '">' +
          '<p class="quest-row-title">' + esc(level.name) + '</p>' +
          '<p class="quest-row-meta">' + esc(meta) + '</p>' +
          '<p class="quest-row-config">' + esc(config) + '</p>' +
        '</button>' +
        '<div class="quest-row-actions">' +
          '<span class="quest-row-stars" aria-label="' + stars + ' 星">' + starHtml + '</span>' +
          '<button class="mini" type="button" data-edit-level="' + esc(level.id) + '">改</button>' +
          '<button class="mini" type="button" data-remove-level="' + esc(level.id) + '">删除</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  var questTimerId = null;

  function clearQuestTimer() {
    if (questTimerId) {
      clearInterval(questTimerId);
      questTimerId = null;
    }
    var node = $('quest-timer');
    if (node) node.hidden = true;
  }

  function heartsText(session) {
    if (session.unlimited) return '∞';
    var total = Math.max(1, session.maxHearts || 3);
    var filled = Math.max(0, Math.min(total, session.hearts));
    return new Array(filled + 1).join('♥') + new Array(total - filled + 1).join('♡');
  }

  function renderCombo(session) {
    var node = $('quest-combo');
    if (!node) return;
    var combo = session ? Number(session.combo || 0) : 0;
    node.hidden = combo < 2;
    if (combo >= 2) node.textContent = '连击 ×' + combo;
  }

  function startQuestTimer() {
    clearQuestTimer();
    var session = state.quest;
    var limit = session ? levelTimer(session.level) : 0;
    if (!session || !limit) return;
    session.timerLeft = limit;
    var node = $('quest-timer');
    if (node) { node.hidden = false; node.textContent = limit + 's'; }
    questTimerId = setInterval(function () {
      var current = state.quest;
      if (!current || current.done || current.answered) { clearQuestTimer(); return; }
      current.timerLeft -= 1;
      var label = $('quest-timer');
      if (label) label.textContent = Math.max(0, current.timerLeft) + 's';
      if (current.timerLeft <= 0) {
        clearQuestTimer();
        timeoutQuest();
      }
    }, 1000);
  }

  function renderQuestion() {
    var session = state.quest;
    if (!session || session.done) return;
    var question = session.questions[session.index];
    if (!question) { finishQuest(); return; }
    var type = QUEST_TYPES.filter(function (item) { return item.id === question.type; })[0] || QUEST_TYPES[0];

    $('quest-kind').textContent = type.label;
    $('quest-counter').textContent = (session.index + 1) + ' / ' + session.questions.length;
    $('quest-hearts').textContent = heartsText(session);
    renderCombo(session);
    var percent = Math.round((session.index / session.questions.length) * 100);
    $('quest-progress-fill').style.width = percent + '%';

    var promptNode = $('quest-prompt');
    if (question.type === 'listen') {
      promptNode.textContent = '听一听，选出这个词';
      promptNode.className = 'quest-prompt';
      $('quest-listen').hidden = false;
    } else if (question.type === 'zh2en') {
      promptNode.textContent = question.chinese;
      promptNode.className = 'quest-prompt zh';
      $('quest-listen').hidden = true;
    } else {
      promptNode.textContent = question.english;
      promptNode.className = 'quest-prompt';
      $('quest-listen').hidden = true;
    }

    $('quest-options').innerHTML = question.options.map(function (option, index) {
      return '<button class="option" type="button" data-option="' + index + '">' + esc(option.text) + '</button>';
    }).join('');
    $('quest-feedback').hidden = true;
    $('quest-feedback').className = 'quest-feedback';
    $('btn-quest-next').hidden = true;
    session.answered = false;
    startQuestTimer();
  }

  function answerTextOf(question) {
    return question.type === 'en2zh' ? question.chinese : question.english;
  }

  function settleQuestion(index, timedOut) {
    var session = state.quest;
    if (!session || session.done || session.answered) return;
    var question = session.questions[session.index];
    var option = index === null ? null : question.options[index];
    if (!timedOut && !option) return;
    session.answered = true;
    clearQuestTimer();

    var buttons = Array.prototype.slice.call(document.querySelectorAll('#quest-options .option'));
    buttons.forEach(function (node, at) {
      node.disabled = true;
      if (question.options[at].correct) node.classList.add('correct');
      else if (at === index) node.classList.add('wrong');
    });

    var feedback = $('quest-feedback');
    feedback.hidden = false;
    var right = !timedOut && option.correct === true;
    var comboBonus = false;
    if (right) {
      session.correct += 1;
      session.combo = Number(session.combo || 0) + 1;
      if (session.combo > Number(session.bestCombo || 0)) session.bestCombo = session.combo;
      feedback.className = 'quest-feedback good';
      feedback.textContent = '答对了 +1' + (session.combo >= 2 ? '　连击 ×' + session.combo : '');
      // 连对 3 题回一颗心（不超过开局的心数），给长时间闯关一点回血
      if (session.combo % 3 === 0 && !session.unlimited && session.hearts < (session.maxHearts || 3)) {
        session.hearts += 1;
        comboBonus = true;
        feedback.textContent += '，回 1 颗心';
      }
      if (question.type === 'listen') {
        var entry = batchEntry(question.entryId);
        if (entry) questSpeak(entry);
      }
    } else {
      session.wrong += 1;
      session.combo = 0;
      if (session.wrongIds.indexOf(question.entryId) < 0) session.wrongIds.push(question.entryId);
      if (!session.unlimited) session.hearts = Math.max(0, session.hearts - 1);
      var wrongEntry = batchEntry(question.entryId);
      if (wrongEntry) recordMistake(wrongEntry);
      feedback.className = 'quest-feedback bad';
      feedback.textContent = (timedOut ? '时间到了，' : '') + '答案是：' + answerTextOf(question);
    }
    $('quest-hearts').textContent = heartsText(session);
    renderCombo(session);
    $('quest-progress-fill').style.width = Math.round(((session.index + 1) / session.questions.length) * 100) + '%';

    if (!session.unlimited && session.hearts === 0) {
      session.done = true;
      session.failed = true;
      setTimeout(function () { finishQuest(); }, 600);
      return;
    }
    var next = $('btn-quest-next');
    next.hidden = false;
    next.textContent = session.index + 1 >= session.questions.length ? '看结果' : '继续';
  }

  function answerQuest(index) {
    settleQuestion(index, false);
  }

  function timeoutQuest() {
    settleQuestion(null, true);
  }

  function nextQuest() {
    var session = state.quest;
    if (!session || session.done) return;
    clearQuestTimer();
    session.index += 1;
    if (session.index >= session.questions.length) { finishQuest(); return; }
    renderQuestion();
    var question = session.questions[session.index];
    if (question && question.type === 'listen') {
      var entry = batchEntry(question.entryId);
      if (entry) questSpeak(entry);
    }
  }

  function finishQuest() {
    var session = state.quest;
    if (!session) return;
    clearQuestTimer();

    // 错题重练：这一轮没打完就还有错题，先用错题再出一轮（只重练一次，机会数重置）
    if (!session.replayed && !session.failed && session.level && session.level.replayWrong &&
        session.wrongIds && session.wrongIds.length > 0) {
      var again = questionsFrom(session.level, session.wrongIds);
      if (again.length > 0) {
        var retryHearts = levelHearts(session.level);
        state.quest = {
          level: session.level,
          questions: again,
          index: 0,
          correct: 0,
          wrong: 0,
          hearts: retryHearts,
          maxHearts: retryHearts,
          unlimited: retryHearts === 0,
          wrongIds: [],
          combo: 0,
          bestCombo: 0,
          answered: false,
          done: false,
          replayed: true,
          practice: true,
        };
        renderQuest();
        toast('错题再练一遍（' + again.length + ' 题）');
        return;
      }
    }

    session.done = true;
    var total = session.questions.length;
    var answered = session.correct + session.wrong;
    var accuracy = answered === 0 ? 0 : Math.round((session.correct / answered) * 100);
    var stars = session.failed || session.hearts === 0 ? 0 : (accuracy >= 90 ? 3 : accuracy >= 70 ? 2 : accuracy > 0 ? 1 : 0);
    var level = session.level;
    if (level) {
      if (stars > Number(level.bestStars || 0)) level.bestStars = stars;
      if (accuracy > Number(level.bestScore || 0)) level.bestScore = accuracy;
    }
    save();

    $('quest-result').hidden = false;
    $('quest-play').hidden = true;
    $('quest-stars').innerHTML = [1, 2, 3].map(function (index) {
      return '<span class="' + (index <= stars ? '' : 'off') + '">★</span>';
    }).join('');
    $('quest-correct').textContent = session.correct;
    $('quest-wrong').textContent = session.wrong;
    var prefix = session.practice ? '错题重练 ' + total + ' 题：' : '共 ' + total + ' 题，';
    $('quest-result-note').textContent = (!session.unlimited && session.hearts === 0)
      ? '机会用完了：答对 ' + session.correct + ' / ' + total + '，再挑战一次吧。'
      : prefix + '答对率 ' + accuracy + '%' + (stars === 3 ? '，满星！' : '');
    renderQuestList();
  }

  function closeQuest() {
    clearQuestTimer();
    state.quest = null;
    renderQuest();
  }

  /* ------------------------------ 启动 ------------------------------ */

  load();
  bind();
  fillSettings();
  applyEngine();
  setTab('list');
  render();

  $('platform').textContent = (function () {
    try { return Native.platformInfo(); } catch (error) { return 'Android · WebView'; }
  })();

  var bootTries = 0;
  (function waitForTts() {
    bootTries += 1;
    var ready = false;
    try { ready = !!(window.Native && Native.ready && Native.ready()); } catch (error) { ready = false; }
    if (ready) { window.__ttsReady(true); return; }
    if (bootTries >= 12) { window.__ttsReady(false); return; }
    setTimeout(waitForTts, 500);
  })();
})();
