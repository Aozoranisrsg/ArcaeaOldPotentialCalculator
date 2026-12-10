(function() {
  'use strict';

  // 禁用浏览器「刷新后恢复滚动位置」的行为，避免打开页面就停在底部
  if ('scrollRestoration' in history) {
    history.scrollRestoration = 'manual';
  }

  const fileInput = document.getElementById('fileInput');
  const dropZone = document.getElementById('dropZone');
  const resultSection = document.getElementById('resultSection');
  const errorMsg = document.getElementById('errorMsg');

  // ---------- Yurisaki ----------
  const yurisakiCode = document.getElementById('yurisakiCode');
  const yurisakiBtn = document.getElementById('yurisakiBtn');
  const yurisakiStatus = document.getElementById('yurisakiStatus');

  const YURISAKI_PROXY = 'https://api.aozora.dpdns.org/';

  // ---------- 按版本（历史时点）计算 ----------
  const histVersion = document.getElementById('histVersion');
  const histDate = document.getElementById('histDate');
  const histResult = document.getElementById('histResult');
  const histDateNative = document.getElementById('histDateNative');
  const histDatePick = document.getElementById('histDatePick');

  // 把 2017/3/9、2017-03-09、2017年3月9日、20170309 统一成 2017-03-09
  // 解析失败返回空串
  function normalizeDateInput(raw) {
    const s = String(raw || '').trim();

    if (!s) return '';

    let m = s.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/);

    if (!m) m = s.match(/^(\d{4})(\d{2})(\d{2})$/);

    if (!m) return '';

    const y = +m[1];
    const mo = +m[2];
    const d = +m[3];

    if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';

    const pad = n => String(n).padStart(2, '0');

    return y + '-' + pad(mo) + '-' + pad(d);
  }

  // 只留数字，最多 8 位
  function dateDigits(s) {
    return String(s || '').replace(/\D/g, '').slice(0, 8);
  }

  // 8 位数字按「年-月-日」模板填进去：没输入的部分保留中文标签，连字符一直在
  // 0 位 → 年-月-日；1 位 → 2-月-日；4 位 → 2017-月-日；5 位 → 2017-0-日；8 位 → 2017-03-09
  function maskDate(digits) {
    const y = digits.slice(0, 4);
    const m = digits.slice(4, 6);
    const d = digits.slice(6, 8);

    return (y || '年') + '-' + (m || '月') + '-' + (d || '日');
  }

  // 把光标放到「前面已经有 n 个数字」的位置后面
  function caretAfterDigits(el, text, n) {
    let pos = 0;
    let seen = 0;

    while (pos < text.length && seen < n) {
      if (/\d/.test(text[pos])) seen++;
      pos++;
    }

    el.value = text;
    el.setSelectionRange(pos, pos);
  }

  // 应用一个日期（dateStr 为 YYYY-MM-DD；空 = 清空）
  function applyDateInput(dateStr) {
    appliedDate = dateStr || '';

    const digits = dateDigits(appliedDate);
    histDate.value = digits ? maskDate(digits) : '';

    histDateMode = appliedDate ? 'date' : 'version';

    const H = window.AOPC_HISTORY;
    const v = appliedDate && H ? H.dateToVersion(appliedDate) : null;

    if (v) {
      histVersion.value = v;
    } else {
      // 早于最早的版本：下拉不选中任何项（显示空白），而不是回落到「不过滤」
      histVersion.selectedIndex = -1;
    }

    refreshHistory();
  }

  // ---------- 功能标签切换 ----------
  const tabButtons = Array.from(document.querySelectorAll('.tab-btn'));
  const tabPages = Array.from(document.querySelectorAll('.tab-page'));

  // 最近一次解析出的成绩行（历史时点重算要用）
  let lastRows = null;

  // 分界是按「版本」选还是按「日期」选（按日期时要额外考虑解禁日）
  let histDateMode = 'version';

  // 最近一次生效的日期（YYYY-MM-DD，参与计算；输入框里显示的是掩码文本）
  let appliedDate = '';

  // 最近一次历史时点结果（出图用）
  let lastHistoryState = null;

  // 历史时点出图的样式状态（与旧版 b30 独立）
  // orient: 'portrait' | 'landscape'；overflow: 是否多画 overflow 那几行
  const histImgState = { orient: 'portrait', overflow: true };
  const histPreviewCache = new Map();

  // ---------- 事件绑定 ----------

  dropZone.addEventListener('click', () => fileInput.click());

  dropZone.addEventListener('dragover', e => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.add('dragover');
  });

  dropZone.addEventListener('dragleave', e => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.remove('dragover');
  });

  dropZone.addEventListener('drop', e => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.remove('dragover');

    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  fileInput.addEventListener('change', e => {
    const file = e.target.files[0];
    if (file) handleFile(file);
    fileInput.value = '';
  });

  // Yurisaki 输入框
  // 允许粘贴三种内容：短码(OITNXv) / 完整地址(https://aya.yurisaki.top/fs/export/*.zip) /
  // 机器人回复的整段消息。这里只清理空白与控制字符，合法性交给 parseYurisakiInput 判断。
  yurisakiCode.addEventListener('input', () => {
    yurisakiCode.value = yurisakiCode.value.replace(/[\s"'<>`]/g, '');
  });

  // 回车直接获取
  yurisakiCode.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      fetchYurisakiData();
    }
  });

  yurisakiBtn.addEventListener('click', fetchYurisakiData);

  // ---------- 通用处理 ----------

  function clearResultAndError() {
    errorMsg.style.display = 'none';
    errorMsg.textContent = '';

    resultSection.style.display = 'none';
    resultSection.innerHTML = '';
  }

  function showError(msg) {
    errorMsg.textContent = '⚠ ' + msg;
    errorMsg.style.display = 'block';
  }

  // ============================================================
  //  报错文案总表
  //  ★ 要手动修改任何报错文字，只改这一个对象即可，无需翻找代码 ★
  //  约定格式：一句话说明 + 「解决方法：……」收尾
  // ============================================================
  const MSG = {

    // ---------- 本地文件（显示在页面顶部 ⚠ 横幅）----------

    fileBadType:
      '不支持的文件格式。请拖入 Yurisaki 导出的整个 .zip 压缩包，或解压后拖入其中的 best_scores.csv 。',

    zipTooBig:
      '压缩包太大（超过 50 MB）。请确认拖入的是 Yurisaki 导出的成绩压缩包，它不会有这么大。',

    fileReadFailed:
      '读取文件时出错。请确认文件没有被其他程序占用，或重新下载压缩包。',

    csvNoData:
      'best_scores.csv 文件内没有成绩数据。请确认拖入了正确的 best_scores.csv，并检查 CSV 中是否有成绩数据（可以使用 Excel 打开）。如果确实没有成绩数据，请尝试更新成绩并重新导出',

    csvMissingCols: cols =>
      'best_scores.csv 文件缺少必要的列：' + cols + '。请确认拖入了真实的 best_scores.csv ，并确认使用了 Yurisaki 导出的原始文件，不要手动修改。',

    zipNoLib:
      '解压组件加载失败。请按 Ctrl+F5 刷新页面后重试。如果还不行，请将压缩包解压，只拖入 best_scores.csv。',

    zipBroken:
      '无法打开压缩包，文件可能已损坏。请尝试重新下载压缩包；或解压后拖入其中的 best_scores.csv。',

    zipNoEntry:
      '压缩包内未找到 best_scores.csv。请确认拖入的是 Yurisaki 导出的整个压缩包（里面应有三个 CSV文件）。',

    zipEntryReadFailed:
      '无法读取压缩包内的 best_scores.csv 文件。请尝试重新下载压缩包；或解压后拖入其中的 best_scores.csv。',

    zipEntryEmpty:
      'best_scores.csv 是空文件。请尝试更新成绩后重新导出。',

    // ---------- 在线获取（显示在 Yurisaki 面板）----------

    inputUnrecognized:
      '不要输入奇怪的东西哦。请输入 Yurisaki 回复的导出地址或网址，也可以将整段回复粘贴进来，工具会自己识别。',

    netFailed:
      '无法连接成绩服务。请检查网络或代理是否正常。也可以选择先下载压缩包再拖入。',

    emptyResponse:
      'Yurisaki 返回了一个空文件。请尝试获取新的导出地址或网址。',

    // Worker 返回的英文错误 → 中文（数组顺序有意义，先匹配到的胜出）
    workerRules: [
      [/^Origin not allowed: null/i,
        '此页面没有权限访问成绩服务。请从 https:// 开头的网址打开工具，不要双击本地 HTML 文件。'],
      [/^Origin not allowed:/i,
        '当前站点没有被授权。如果你自己部署了服务，请把域名加入白名单。'],
      [/^Invalid code$/i,
        '不要输入太长的内容哦。请尝试只输入导出地址或网址。'],
      [/^Invalid file token$/i,
        '这个地址不像 Yurisaki 导出的文件。请确认复制的是以 .zip 结尾的完整下载地址。'],
      [/^Missing code or file$/i,
        '没有收到导出地址或网址。请确认输入了导出地址或网址。'],
      [/^(Redirect without Location|Unexpected redirect|Too many redirects)/i,
        'Yurisaki 的下载地址跳转异常，可能刚改过结构。请稍等再试。如果一直失败，请尝试下载压缩包后直接拖入。'],
      [/^Upstream fetch failed$/i,
        '成绩服务暂时连不上 Yurisaki。请稍等再试，或尝试下载压缩包后直接拖入。'],
      [/^Method Not Allowed$/i,
        '请求方式不对。请刷新页面后重试。'],
    ],

    // 没匹配到 Worker 文案时的兜底（按 HTTP 状态码）
    status400:
      '成绩服务拒绝了这次请求。请稍等再试。如果一直失败，请尝试下载压缩包后直接拖入。',

    status404:
      '找不到对应的成绩文件，请确认输入了真实正确的导出地址或网址。',

    status5xx:
      '成绩服务暂时出错。请稍等再试。如果一直失败，请尝试下载压缩包后直接拖入。',

    statusOther: code =>
      '成绩服务返回了错误（代码 ' + code + '）。请稍等再试。如果一直失败，请尝试下载压缩包后直接拖入。',

    // ---------- 其他 ----------

    unknown:
      '处理时出错了。解决方法：刷新页面后重试，或重新下载成绩文件。',

    copyFailed:
      '复制失败。解决方法：手动拖选结果文字复制。',
  };

  // 我们自己的报错都是中文且已带"解决方法"；浏览器抛的英文异常换成玩家能看懂的话
  function friendly(err) {
    const msg = (err && err.message) || '';

    if (/[\u4e00-\u9fa5]/.test(msg)) return msg;

    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      return MSG.netFailed;
    }

    return MSG.unknown;
  }

  function friendlyWorkerError(text, status) {
    const t = String(text || '').trim();

    for (const [re, msg] of MSG.workerRules) {
      if (re.test(t)) return msg;
    }

    if (status === 400) return MSG.status400;
    if (status === 404) return MSG.status404;
    if (status >= 500) return MSG.status5xx;

    return MSG.statusOther(status);
  }

  // ---------- 本地文件处理：.csv / Yurisaki 导出的 .zip ----------

  const MAX_ZIP_BYTES = 50 * 1024 * 1024; // 50 MB，避免超大压缩包把页面卡死

  async function handleFile(file) {
    clearResultAndError();

    const name = (file.name || '').toLowerCase();

    try {
      // 1) Yurisaki 导出的整包：自动从中提取 best_scores.csv
      if (name.endsWith('.zip')) {
        if (file.size > MAX_ZIP_BYTES) {
          showError(MSG.zipTooBig);
          return;
        }

        const text = await extractBestScoresFromZip(file);

        // 压缩包文件名里带导出时间：Aozoranisrsg-2026-12-02-22-31-11.zip
        await processCSVText(text, file.name, file.name);
        return;
      }

      // 2) 单个 CSV
      if (name.endsWith('.csv')) {
        const text = await readFileAsText(file);
        await processCSVText(text, file.name);
        return;
      }

      showError(MSG.fileBadType);

    } catch (err) {
      showError(friendly(err));
    }
  }

  function readFileAsText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = e => {
        resolve(String(e.target.result).replace(/^\uFEFF/, ''));
      };

      reader.onerror = () => reject(new Error(MSG.fileReadFailed));

      reader.readAsText(file, 'UTF-8');
    });
  }

  // ---------- 曲目元数据（曲名） ----------
  // 由游戏 songlist 生成的静态表：
  // { [songId]: { en, ja?, "zh-Hans"?, "zh-Hant"?, ko?, d?: { [难度序号]: 专属曲名 } } }

  let songMeta = {};
  let songMetaPromise = null;

  function loadSongMeta() {
    if (songMetaPromise) return songMetaPromise;

    // songs.js 由 <script> 标签在 script.js 之前加载，已挂到 window.AOPC_SONGS
    // 这里保留 Promise 接口，调用方照常 await（双击 file:// 打开时同样可用）
    songMetaPromise = Promise.resolve()
      .then(() => {
        const data = window.AOPC_SONGS;

        if (!data) {
          throw new Error('songs.js 未加载');
        }

        songMeta = data;

        return songMeta;
      })
      .catch(err => {
        // 拿不到曲名表不影响算分，只是退回显示 SongId
        console.warn('[AOPC] 曲名表未加载，曲名将显示 SongId', err);
        songMeta = {};
        return songMeta;
      });

    return songMetaPromise;
  }

  // 难度专属曲名优先
  // 例：PRAGMATISM 的 BYD 难度叫 PRAGMATISM -RESURRECTION-
  function songTitle(songId, difficulty) {
    const m = songMeta[songId];

    if (!m) return songId;

    const diffTitle = m.d && m.d[String(difficulty)];

    return diffTitle || m.en || songId;
  }

  // 外文名（英文名下方那行）
  // 只取真正的非 ASCII 名称：songlist 里 zh-Hans / ko 有不少只是罗马音转写
  // （如 Anökumene → Anokumene、ω4 → w4），显示出来是噪音，一律跳过
  function songSubtitle(songId) {
    const m = songMeta[songId];

    if (!m) return '';

    const en = m.en || '';

    const candidates = [m.ja, m['zh-Hans'], m['zh-Hant'], m.ko, m.kr];

    for (const c of candidates) {
      if (!c || c === en) continue;

      // 纯 ASCII 的多半是转写，不是真外文名
      if (!/[^\x00-\x7F]/.test(c)) continue;

      return c;
    }

    return '';
  }

  // ---------- 统一 CSV 处理入口 ----------
  // 本地上传和 Yurisaki 获取最终都走这里

  async function processCSVText(text, fileName, exportFileName) {
    text = text.replace(/^\uFEFF/, '');

    // 曲名表是静态资源，先确保就绪；失败也不阻断流程
    await loadSongMeta();

    const rows = parseCSV(text);

    if (rows.length === 0) {
      throw new Error(MSG.csvNoData);
    }

    validateColumns(rows[0]);

    lastRows = rows;

    const result = computeOldPtt(rows);

    renderResult(result, fileName, exportFileName);

    // 成绩换了，历史时点的结果也要跟着重算
    refreshHistory();
  }

  // ---------- 导出时间 ----------

  // 从导出包文件名里取出导出时间
  // 例：Aozoranisrsg-2026-12-02-22-31-11.zip → "2026-12-02 22:31"
  function parseExportTime(fileName) {
    if (!fileName) return null;

    const m = String(fileName).match(
      /(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})/
    );

    if (!m) return null;

    const y = +m[1];
    const mo = +m[2];
    const d = +m[3];
    const h = +m[4];
    const mi = +m[5];
    const s = +m[6];

    // 用 Date 往返校验：顺便排除 2026-02-31 这类不存在的日期
    const dt = new Date(y, mo - 1, d, h, mi, s);

    if (
      dt.getFullYear() !== y || dt.getMonth() !== mo - 1 ||
      dt.getDate() !== d || dt.getHours() !== h ||
      dt.getMinutes() !== mi || dt.getSeconds() !== s
    ) {
      return null;
    }

    const pad = n => String(n).padStart(2, '0');

    return `${y}-${pad(mo)}-${pad(d)} ${pad(h)}:${pad(mi)}`;
  }

  // 「生成时间」与「数据导出时间」用同一种写法：YYYY-MM-DD HH:MM（只用 - 和 :）
  function fmtDateTime(d) {
    const pad = n => String(n).padStart(2, '0');

    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  // ---------- Yurisaki 输入解析 ----------

  // 短码 / 完整地址 / 整段消息 → { mode: 'code' | 'file', value } 或 null
  function parseYurisakiInput(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;

    // 1) 文本里含完整地址（用户可能把整段消息一起粘进来）
    const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);

    if (urlMatch) {
      let u;
      try { u = new URL(urlMatch[0]); } catch (_) { return null; }
      if (u.protocol !== 'https:') return null;

      // aya.yurisaki.top/fs/export/<文件名>.zip → 只取文件名
      if (u.hostname === 'aya.yurisaki.top') {
        const m = u.pathname.match(/^\/fs\/export\/([A-Za-z0-9._-]+)\.zip$/);
        return m ? { mode: 'file', value: m[1] } : null;
      }

      // u.yurisaki.top/<短码>
      if (u.hostname === 'u.yurisaki.top') {
        const c = u.pathname.replace(/^\/+/, '');
        return /^[A-Za-z0-9]+$/.test(c) ? { mode: 'code', value: c } : null;
      }

      return null;
    }

    // 2) 纯短码
    if (/^[A-Za-z0-9]+$/.test(text)) {
      return { mode: 'code', value: text };
    }

    // 3) 不含地址的整段消息：取结尾的字母数字串（如 “……地址：OITNXv”）
    const tail = text.match(/([A-Za-z0-9]{4,})\s*$/);
    if (tail) return { mode: 'code', value: tail[1] };

    return null;
  }

  // ---------- Yurisaki 导出码 ----------

  async function fetchYurisakiData() {
    clearResultAndError();

    const parsed = parseYurisakiInput(yurisakiCode.value);

    if (!parsed) {
      showYurisakiStatus(MSG.inputUnrecognized, true);
      return;
    }

    setYurisakiLoading(true);
    showYurisakiStatus('正在从 Yurisaki 获取成绩……', false);

    // 本次导出包的文件名（用于显示导出时间）；拿不到时为 null
    let exportFileName = null;

    try {
      const url =
        YURISAKI_PROXY + '?' +
        parsed.mode + '=' + encodeURIComponent(parsed.value);

      const response = await fetch(url);

      if (!response.ok) {
        let message = '';

        try {
          message = (await response.text()).trim();
        } catch (_) {}

        throw new Error(
          friendlyWorkerError(message, response.status)
        );
      }

      const contentType = response.headers.get('Content-Type') || '';

      // Worker 会把实际文件名放进 X-Export-File（需在 Worker 里 Expose 才能读到）
      // 读不到时退回：直链模式下文件名本来就在用户输入里
      exportFileName =
        response.headers.get('X-Export-File') ||
        (parsed.mode === 'file' ? parsed.value + '.zip' : null);

      // Worker 正常情况下应该返回 ZIP
      const blob = await response.blob();

      if (blob.size === 0) {
        throw new Error(MSG.emptyResponse);
      }

      showYurisakiStatus('正在读取成绩 ZIP……', false);

      const bestScoresText = await extractBestScoresFromZip(blob);

      showYurisakiStatus('正在计算旧版潜力值……', false);

      await processCSVText(
        bestScoresText,
        'Yurisaki 导出的 best_scores.csv',
        exportFileName
      );

      showYurisakiStatus('获取成功 ✓', false);

    } catch (err) {
      console.error('Yurisaki 获取失败:', err);

      showYurisakiStatus('获取失败：' + friendly(err), true);
    } finally {
      setYurisakiLoading(false);
    }
  }

  // ---------- 从 ZIP 中寻找 best_scores.csv ----------

  async function extractBestScoresFromZip(blob) {
    if (typeof JSZip === 'undefined') {
      throw new Error(MSG.zipNoLib);
    }

    let zip;

    try {
      zip = await JSZip.loadAsync(blob);
    } catch (err) {
      console.error('ZIP 解压失败:', err);
      throw new Error(MSG.zipBroken);
    }

    let bestScoresFile = null;

    // 不假设 ZIP 内部路径
    // 只要文件名最终是 best_scores.csv 就接受
    zip.forEach((relativePath, zipEntry) => {
      if (zipEntry.dir) return;

      const fileName = relativePath
        .split('/')
        .pop()
        .toLowerCase();

      if (fileName === 'best_scores.csv') {
        bestScoresFile = zipEntry;
      }
    });

    if (!bestScoresFile) {
      throw new Error(MSG.zipNoEntry);
    }

    let text;

    try {
      text = await bestScoresFile.async('text');
    } catch (err) {
      console.error('读取 best_scores.csv 失败:', err);
      throw new Error(MSG.zipEntryReadFailed);
    }

    if (!text.trim()) {
      throw new Error(MSG.zipEntryEmpty);
    }

    return text;
  }

  // ---------- Yurisaki 状态显示 ----------

  function showYurisakiStatus(message, isError) {
    yurisakiStatus.textContent = message;
    yurisakiStatus.classList.toggle('error', !!isError);
    yurisakiStatus.classList.toggle('success', !isError);
    yurisakiStatus.style.display = message ? 'block' : 'none';
  }

  function setYurisakiLoading(loading) {
    yurisakiBtn.disabled = loading;
    yurisakiCode.disabled = loading;

    if (loading) {
      yurisakiBtn.classList.add('loading');
      yurisakiBtn.innerHTML = '处理中…';
    } else {
      yurisakiBtn.classList.remove('loading');
      yurisakiBtn.innerHTML = '获取成绩 <b>→</b>';
      yurisakiCode.disabled = false;
    }
  }

  // ---------- CSV 解析 ----------

  function parseCSV(text) {
    const lines = text
      .split(/\r?\n/)
      .filter(l => l.trim().length > 0);

    if (lines.length < 2) return [];

    const header = parseLine(lines[0]).map(h => h.trim());

    const rows = [];

    for (let i = 1; i < lines.length; i++) {
      const cols = parseLine(lines[i]);

      if (cols.length < 2) continue;

      const obj = {};

      header.forEach((h, idx) => {
        obj[h] =
          (cols[idx] !== undefined ? cols[idx] : '').trim();
      });

      rows.push(obj);
    }

    return rows;
  }

  function parseLine(line) {
    const result = [];

    let cur = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];

      if (inQuotes) {

        if (ch === '"') {

          if (line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = false;
          }

        } else {
          cur += ch;
        }

      } else {

        if (ch === '"') {
          inQuotes = true;

        } else if (ch === ',') {
          result.push(cur);
          cur = '';

        } else {
          cur += ch;
        }
      }
    }

    result.push(cur);

    return result;
  }

  function validateColumns(row) {
    const required = [
      'SongId',
      'Difficulty',
      'Score',
      'Constant',
      'Potential',
      'ClearType'
    ];

    const missing = required.filter(c => !(c in row));

    if (missing.length > 0) {
      throw new Error(MSG.csvMissingCols(missing.join('、')));
    }
  }

  // ---------- 核心计算 ----------

  function computeOldPtt(rows) {
    const scores = [];

    for (const row of rows) {

      const songId = row.SongId;
      const difficulty = parseInt(row.Difficulty, 10);
      const score = parseInt(row.Score, 10);
      const constant = parseFloat(row.Constant);
      const newPotential = parseFloat(row.Potential);
      const clearType = parseInt(row.ClearType, 10);

      if (isNaN(newPotential) || isNaN(clearType)) {
        continue;
      }

      // ClearType: 0 = Track Lost（未通关），非 0 = 通关
      const isClear = clearType !== 0;

      // 新版单曲潜力值 = 旧版 + 0.2（仅通关时）
      // 旧版下限为 0
      const oldPotential =
        isClear
          ? Math.max(0, newPotential - 0.2)
          : newPotential;

      scores.push({
        songId,
        songName: songTitle(songId, difficulty),
        songNameAlt: songSubtitle(songId),
        difficulty,
        score,
        constant,
        newPotential,
        oldPotential,
        clearType,
        isClear
      });
    }

    // 按旧版单曲潜力值降序排列
    scores.sort(
      (a, b) => b.oldPotential - a.oldPotential
    );

    const b30 = scores.slice(0, 30);
    const r10 = scores.slice(0, 10);

    const b30Sum = b30.reduce(
      (s, x) => s + x.oldPotential,
      0
    );

    const r10Sum = r10.reduce(
      (s, x) => s + x.oldPotential,
      0
    );

    // 旧版公式：(B30 + R10) / 40
    // 成绩不足 40 个时，按实际有效槽位数计算
    const denominator =
      Math.min(40, b30.length + r10.length);

    const oldPtt =
      denominator > 0
        ? (b30Sum + r10Sum) / denominator
        : 0;

    // ---------- 新版潜力值 ----------
    // ((b1+…+b10)*2 + (b11+…+b50)) / 60
    // 用新版单曲潜力值，所以单独按 newPotential 排序（和旧版排序可能略有出入）
    const byNew = scores.slice().sort(
      (a, b) => b.newPotential - a.newPotential
    );

    const b50 = byNew.slice(0, 50);
    const newTop10 = b50.slice(0, 10);
    const newRest = b50.slice(10);

    const newTop10Sum = newTop10.reduce(
      (s, x) => s + x.newPotential,
      0
    );

    const newRestSum = newRest.reduce(
      (s, x) => s + x.newPotential,
      0
    );

    // 满员时前 10 各占 2 个槽、其余各占 1 个，共 60
    // 成绩不足 50 条时按实际槽位数算，避免低估
    const newDenominator =
      Math.min(60, newTop10.length * 2 + newRest.length);

    const newPtt =
      newDenominator > 0
        ? (newTop10Sum * 2 + newRestSum) / newDenominator
        : 0;

    return {
      scores,
      b30,
      r10,
      b30Sum,
      r10Sum,
      denominator,
      oldPtt,
      b50,
      newPtt,
      newTop10Sum,
      newRestSum,
      newDenominator,
      total: scores.length
    };
  }

  // ---------- 按版本（历史时点）计算 ----------

  function historySupported() {
    return typeof window.AOPC_HISTORY === 'object' && window.AOPC_HISTORY !== null;
  }

  function refreshHistory() {
    if (!histResult || !histVersion) return;

    if (!historySupported()) {
      lastHistoryState = null;
      histResult.innerHTML =
        '<div class="history-hint">缺少 versions.js / chart_constants.js / history.js，无法按版本计算</div>';
      return;
    }

    const H = AOPC_HISTORY;
    const cutoff = histVersion.value || null;

    // 版本 -> 日期 联动：只在「按版本选」时回填；按日期选时保留用户输入的日期
    if (cutoff && histDateMode === 'version') {
      const d = H.versionToDate(cutoff);
      const disp = d ? maskDate(dateDigits(d)) : '';

      if (disp && histDate.value !== disp) histDate.value = disp;
    }

    const pickDate = (histDateMode === 'date' && appliedDate) ? appliedDate : null;
    const effDate = pickDate || (cutoff ? H.versionToDate(cutoff) : null);

    // 指定的时间比现实还晚：只显示一句话
    const now = new Date();
    const todayStr =
      now.getFullYear() + '-' +
      String(now.getMonth() + 1).padStart(2, '0') + '-' +
      String(now.getDate()).padStart(2, '0');

    // 结果框里只放一段话（框本身保留，明细表/按钮/样式设置都不渲染）
    // msg 里的 \n 会被拆成多行
    const showBlocked = msg => {
      lastHistoryState = null;

      const lines = String(msg).split('\n');

      histResult.innerHTML =
        '<div class="result-card" style="display:flex;align-items:center;justify-content:center">' +
        '<div style="text-align:center;font-size:22px;font-weight:700;color:#706b98">' +
        lines.map(function (l) {
          return '<div>' + escapeHtml(l) + '</div>';
        }).join('') +
        '</div></div>';
    };

    if (effDate && effDate > todayStr) {
      showBlocked('你是未来人吗？');
      return;
    }

    // 游戏发布日（2017-03-09）之前：还没发布，倒数天数
    const RELEASE_DATE = '2017-03-09';

    if (effDate && effDate < RELEASE_DATE) {
      const days = Math.round(
        (Date.parse(RELEASE_DATE + 'T00:00:00Z') -
          Date.parse(effDate + 'T00:00:00Z')) / 86400000
      );

      showBlocked(
        '你来的真早！\n' +
        'Arcaea正在准备发布\n' +
        '请稍等' + days + '天'
      );
      return;
    }

    // v1.1.0 以前还没有潜力值系统
    const v110Date = H.versionToDate('1.1.0');
    const beforeV110 =
      (cutoff && H.compare(cutoff, '1.1.0') < 0) ||
      (pickDate && v110Date && pickDate < v110Date);

    if (beforeV110) {
      showBlocked('v1.1.0 以前没有潜力值系统哦');
      return;
    }

    if (!lastRows) {
      lastHistoryState = null;
      histResult.innerHTML =
        '<div class="history-hint">上传成绩后，这里会显示所选时点的潜力值</div>';
      return;
    }

    const r = H.computeAtCutoff(lastRows, cutoff, pickDate ? { date: pickDate } : null);

    const dateText = cutoff ? H.versionToDate(cutoff) : null;
    let label = cutoff
      ? 'v' + cutoff + (dateText ? ' （' + dateText + '） ' : '')
      : '不过滤（按当前版本计算）';

    // 定数表若还停在 7.0.0 之前，现代版本的结果会偏旧，必须显式提示
    const modernEra = !cutoff || H.compare(cutoff, '7.0.0') >= 0;
    const staleWarning = (modernEra && !H.hasModernConstants())
      ? '<div class="history-warn">定数表还缺 7.0.0 及之后的调整，这里会沿用 7.0.0 之前的定数，结果偏旧。</div>'
      : '';

    let alg;
    if (r.era === 'modern') {
      alg = '第三代算法（v7.0.0 至今）：（Best 50 + Best 10）/ 60';
    } else if (r.era === 'legacy0') {
      alg = '第一代算法（v1.1.0 ~ v2.6.2）：（Best 30 + Recent 10）/ 40，Recent 10 允许谱面重复计入';
    } else {
      alg = '第二代算法（v3.0.0 ~ v6.16.8）：（Best 30 + Recent 10）/ 40，Recent 10 不允许谱面重复计入';
    }

    // v7.0.0 起结果保留三位小数（去尾，不四舍五入）；之前保留两位
    const pttDecimals = r.era === 'modern' ? 3 : 2;
    const pttPow = Math.pow(10, pttDecimals);
    const pttText = (Math.floor(r.ptt * pttPow) / pttPow).toFixed(pttDecimals);

    const top = r.items.slice(0, r.modern ? 50 : 30);

    let rowsHtml = '';
    top.forEach((item, idx) => {
      const rank = idx + 1;
      const name = songTitle(item.songId, item.difficulty);
      const alt = songSubtitle(item.songId);
      const constHtml = item.constant.toFixed(1);

      rowsHtml += `
        <tr class="${rank <= 10 ? 'r10-row' : ''}">
          <td class="mono">${rank}</td>
          <td>${escapeHtml(name || item.songId)}${alt ? `<div class="song-alt">${escapeHtml(alt)}</div>` : ''}</td>
          <td><span class="diff-tag ${diffClass(item.difficulty, item.songId)}">${diffName(item.difficulty, item.songId)}</span></td>
          <td class="mono score-num">${fmtScore(item.score)}</td>
          <td class="mono">${constHtml}</td>
          <td class="mono" style="color:#00d4ff;font-weight:600">${item.potential.toFixed(4)}</td>
          <td class="${item.clearType !== 0 ? 'clear-yes' : 'clear-no'}">${item.clearType !== 0 ? '✓' : '—'}</td>
        </tr>`;
    });

    const legendLine = '<div class="legend-item"><span class="legend-dot r10"></span>前 10 名</div>';

    const subLine = '基于 ' + r.keptCount + ' 条成绩计算'
      + (cutoff ? ' · 剔除 ' + r.droppedCount + ' 条' : '');

    // 出图用的状态（取前 50 条成绩，按版式铺满网格）
    lastHistoryState = {
      ptt: r.ptt,
      exact: fmtExact(r.ptt),
      decimals: pttDecimals,
      label: label,
      headline: cutoff
        ? ('去掉 v' + cutoff + ' 之后的歌曲和谱面，你的潜力值还剩：')
        : ('当前版本全部歌曲和谱面，你的潜力值：'),
      alg: alg,
      meta: subLine,
      cutoff: cutoff,
      items: r.items.slice(0, 50).map(function (it) {
        return {
          songId: it.songId,
          difficulty: it.difficulty,
          score: it.score,
          constant: it.constant,
          potential: it.potential,
          songName: songTitle(it.songId, it.difficulty),
          songNameAlt: songSubtitle(it.songId)
        };
      })
    };

    histResult.innerHTML = `
      <div class="result-card">
        <div class="result-label">潜力值</div>
        <div class="result-value">${pttText}</div>
        <div class="result-compare">
          <span class="cmp-group">
            <span class="cmp-num">${fmtExact(r.ptt)}</span>
          </span>
        </div>
        <div class="result-sub">${escapeHtml(subLine)}</div>
        <div class="result-sub" style="color:#706b98">${escapeHtml(label)} · ${escapeHtml(alg)}</div>
        ${staleWarning}
      </div>

      <div class="table-card">
        <div class="table-header">
          <span>所选版本下的单曲成绩明细（按该时点潜力值排序）</span>
          <span class="badge">Top ${top.length}</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>#</th><th>曲目</th><th>难度</th><th>分数</th><th>定数</th><th>潜力值</th><th>通关</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        <div class="legend">${legendLine}</div>
      </div>

      <div class="btn-row">
        <button type="button" class="btn btn-secondary" id="histImageBtn">下载成绩图</button>
      </div>

      <div class="imgs-card">
        <button type="button" class="imgs-head" id="histImgsToggle" aria-expanded="false" aria-controls="histImgsBody">
          <span class="imgs-arrow" aria-hidden="true">›</span>
          <span>图片样式设置</span>
          <span class="imgs-summary" id="histImgsSummary"></span>
        </button>

        <div class="imgs-body" id="histImgsBody" hidden>
          <div class="imgs-group">
            <button type="button" class="imgs-opt" data-orient="portrait"><i class="imgs-box"></i>纵向</button>
            <button type="button" class="imgs-opt" data-orient="landscape"><i class="imgs-box"></i>横向</button>
          </div>
          <div class="imgs-group">
            <button type="button" class="imgs-opt" data-overflow="1"><i class="imgs-box"></i>显示 Overflow</button>
          </div>
          <div class="imgs-preview-title">预览</div>
          <div class="imgs-preview">
            <img id="histImgsPreview" alt="图片样式预览" hidden>
            <div class="imgs-note" id="histImgsNote"></div>
          </div>
        </div>
      </div>
    `;

    // ---------- 图片样式设置（历史页独立一套状态）----------
    const imgsToggle = document.getElementById('histImgsToggle');
    const imgsBody = document.getElementById('histImgsBody');
    const imgsPreview = document.getElementById('histImgsPreview');
    const imgsNote = document.getElementById('histImgsNote');
    const imgsSummary = document.getElementById('histImgsSummary');
    const orientBtns = histResult.querySelectorAll('.imgs-opt[data-orient]');
    const overflowBtn = histResult.querySelector('.imgs-opt[data-overflow]');

    // 换结果时清空上一次的预览缓存
    histPreviewCache.forEach(function (url) {
      if (url) URL.revokeObjectURL(url);
    });
    histPreviewCache.clear();

    let previewToken = 0;

    const renderPreviewNow = async () => {
      const style = styleOfImage(histImgState);
      const token = ++previewToken;
      const cached = histPreviewCache.get(style);

      if (cached) {
        imgsNote.textContent = '';
        imgsPreview.hidden = false;
        imgsPreview.src = cached;
        return;
      }

      imgsNote.textContent = '生成中…';
      imgsPreview.hidden = true;

      try {
        const url = await renderHistoryPreview(lastHistoryState, style);
        if (!url) throw new Error('empty blob');
        histPreviewCache.set(style, url);
        if (token !== previewToken) return;
        imgsPreview.src = url;
        imgsPreview.hidden = false;
        imgsNote.textContent = '';
      } catch (err) {
        console.error('[AOPC] 历史时点预览生成失败:', err);
        if (token === previewToken) {
          imgsNote.textContent = '预览生成失败，可以直接点「下载成绩图」';
        }
      }
    };

    const syncImgsSettings = () => {
      orientBtns.forEach(function (b) {
        const on = b.dataset.orient === histImgState.orient;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });

      overflowBtn.classList.toggle('on', histImgState.overflow);
      overflowBtn.setAttribute('aria-pressed', histImgState.overflow ? 'true' : 'false');

      imgsSummary.textContent =
        (histImgState.orient === 'portrait' ? '纵向' : '横向') +
        (histImgState.overflow ? ' · 含 Overflow' : ' · 不含 Overflow');

      if (!imgsBody.hidden) renderPreviewNow();
    };

    imgsToggle.addEventListener('click', () => {
      const open = imgsBody.hidden;
      imgsBody.hidden = !open;
      imgsToggle.classList.toggle('open', open);
      imgsToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) renderPreviewNow();
    });

    orientBtns.forEach(function (b) {
      b.addEventListener('click', () => {
        histImgState.orient = b.dataset.orient;
        syncImgsSettings();
      });
    });

    overflowBtn.addEventListener('click', () => {
      histImgState.overflow = !histImgState.overflow;
      syncImgsSettings();
    });

    syncImgsSettings();

    // 出图按钮（每次重渲染都要重新绑定；按当前样式出图）
    const imgBtn = document.getElementById('histImageBtn');

    if (imgBtn && lastHistoryState) {
      imgBtn.addEventListener('click', async () => {
        const text = imgBtn.textContent;
        imgBtn.disabled = true;
        imgBtn.textContent = '生成中…';

        try {
          await exportHistoryImage(lastHistoryState, styleOfImage(histImgState));
        } catch (e) {
          console.warn('[AOPC] 历史时点出图失败', e);
          alert(MSG.unknown);
        } finally {
          imgBtn.disabled = false;
          imgBtn.textContent = text;
        }
      });
    }
  }

  function initHistoryPanel() {
    if (!histVersion || !histDate) return;

    if (!historySupported()) {
      refreshHistory();
      return;
    }

    const H = AOPC_HISTORY;
    const list = H.listVersions();   // 升序

    let html = '<option value="">不过滤（当前）</option>';
    // 最新版本和「不过滤」算出来是同一个结果，不再单列
    for (let i = list.length - 2; i >= 0; i--) {
      const v = list[i];
      const d = H.versionToDate(v);
      html +=
        '<option value="' + escapeHtml(v) + '">v' + escapeHtml(v) +
        (d ? ' · ' + escapeHtml(d) : '') + '</option>';
    }
    histVersion.innerHTML = html;

    // 默认「不过滤」
    histVersion.value = '';

    histVersion.addEventListener('change', () => {
      histDateMode = 'version';
      appliedDate = '';

      // 切回「不过滤」时把日期清空，避免残留一个不生效的日期
      if (!histVersion.value) histDate.value = '';

      refreshHistory();
    });

    // 输入掩码：只收数字，最多 8 位，按「年-月-日」模板填进去
    histDate.addEventListener('input', () => {
      const raw = histDate.value;
      const caret = histDate.selectionStart || 0;
      const digitsBefore = raw.slice(0, caret).replace(/\D/g, '').length;

      const digits = dateDigits(raw);
      const text = digits ? maskDate(digits) : '';

      if (raw === text) return;

      // 光标按“前面有几个数字”放回去
      caretAfterDigits(histDate, text, Math.min(digitsBefore, digits.length));
    });

    // 退格落在「年-月-日」这类标签/连字符上时，顺手把前一位数字也删掉
    histDate.addEventListener('keydown', e => {
      if (e.key !== 'Backspace') return;

      const pos = histDate.selectionStart;

      if (pos !== histDate.selectionEnd || pos === 0) return;

      const prev = histDate.value[pos - 1];

      if (/\d/.test(prev)) return;

      e.preventDefault();

      const digits = dateDigits(histDate.value);
      const digitsBefore = histDate.value.slice(0, pos).replace(/\D/g, '').length;
      const cut = Math.max(0, digitsBefore - 1);
      const next = digits.slice(0, cut) + digits.slice(cut + 1);

      caretAfterDigits(histDate, maskDate(next), cut);
    });

    // 文本框里的日期：失焦 / 回车时解析并应用
    histDate.addEventListener('change', () => {
      const norm = normalizeDateInput(histDate.value);

      if (!norm) {
        // 解析失败：还原成当前选中版本的日期（没有就清空）
        const d = histVersion.value ? H.versionToDate(histVersion.value) : '';
        histDate.value = d ? maskDate(dateDigits(d)) : '';
        appliedDate = '';
        return;
      }

      applyDateInput(norm);
    });

    // 日历按钮：打开原生日期选择器
    histDatePick.addEventListener('click', () => {
      if (histDateNative && histDateNative.showPicker) {
        try {
          histDateNative.showPicker();
          return;
        } catch (e) {
          /* 某些环境不允许，退回 focus */
        }
      }

      if (histDateNative) {
        histDateNative.focus();
        histDateNative.click();
      }
    });

    // 原生选择器选了日期 -> 同步到文本框并应用
    if (histDateNative) {
      histDateNative.addEventListener('change', () => {
        const val = histDateNative.value;

        if (val) applyDateInput(val);
      });
    }

    refreshHistory();
  }

  // ---------- 功能页签切换 ----------
  // 旧版潜力值 / 历史版本潜力值共用同一份成绩（lastRows），切换只是显隐，不重新获取
  function initTabs() {
    const pageFor = { old: 'pageOld', hist: 'pageHist' };

    tabButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.tab;
        tabButtons.forEach(b => b.classList.toggle('is-active', b === btn));
        tabPages.forEach(p => {
          p.hidden = p.id !== pageFor[t];
        });
      });
    });
  }

  // ---------- 难度名称 ----------

  function diffName(d, songId) {

    // 针对特定歌曲的 Beyond 难度特殊处理
    if (
      d === 3 &&
      [
        'dreadarea',
        'cataclysmcry',
        'rivenpilgrim',
        'deinosphainein'
      ].includes(songId)
    ) {
      return 'INS';
    }

    return [
      'PST',
      'PRS',
      'FTR',
      'BYD',
      'ETR'
    ][d] || '?';
  }

  function diffClass(d, songId) {

    // 针对特定歌曲的 Beyond 难度特殊处理
    if (
      d === 3 &&
      [
        'dreadarea',
        'cataclysmcry',
        'rivenpilgrim',
        'deinosphainein'
      ].includes(songId)
    ) {
      return 'diff-inscribed';
    }

    return 'diff-' +
      (d >= 0 && d <= 4 ? d : 0);
  }

  function fmtScore(n) {
    return n.toLocaleString('en-US');
  }

  // 精确值统一格式：6 位小数并去掉结尾多余的 0
  // 网页结果框与 b30 出图共用同一个函数，保证两边显示完全一致
  function fmtExact(n) {
    let s = n.toFixed(6);

    if (s.indexOf('.') >= 0) {
      s = s.replace(/0+$/, '').replace(/\.$/, '');
    }

    return s;
  }

  // ===== b30 图片导出 START（放弃功能时整段删除本区块及其下方 END 之间）=====

  // ---------- b30 图片导出（卡片版，多种版式）----------
  // b30：竖版 3×10，b1~b30
  // b33：竖版 3×11，b1~b30 + OVERFLOW(b31~b33)
  // w30：横版 5×6，b1~b30，无 overflow
  // w50：横版 5×10，b1~b50；前十行里的后四行（rank 31~50）算 overflow
  // 每种样式的画布尺寸/行列数/卡片高度都在下面的 IMG_STYLES 里

  // 与 style.css 里的 .diff-* 完全对应，改颜色时两边一起改
  const DIFF_HEX = {
    'diff-0': '#46C9DF',
    'diff-1': '#B2CD4D',
    'diff-2': '#AA438B',
    'diff-3': '#C20513',
    'diff-4': '#8770A3',
    'diff-inscribed': '#222274'
  };

  const IMG_SCALE = 2;     // 导出倍率：逻辑尺寸 × 2
  const GRID_PAD_MIN = 56; // 左右页边距下限（5 列版按剩余空间自动居中，会比它略大）

  const GRID_GAP_X = 16;   // 卡片横向间距
  const GRID_GAP_Y = 14;   // 卡片纵向间距
  const FOOT_GAP = 20;     // 最后一行卡片底部 → 页脚分隔线
  const CARD_PAD = 12;     // 卡片内边距

  // 每种版式的画布、行列、卡片高度、页眉排法与卡片内元素位置
  // 改版式只动这里。纵向必须正好填满：
  //   gridTop + rows*cardH + (rows-2)*gap + dividerH + FOOT_GAP + 页脚 ≈ canvasH
  const IMG_STYLES = {

    // ---------- 竖版 3 列 ----------
    b30: {
      label: '旧版b30',
      canvasW: 1200,
      canvasH: 1900,
      cols: 3,
      rows: 10,
      cardH: 136,
      gridTop: 312,
      header: 'portrait',   // 左对齐竖排页眉 + 一条分隔线
      overflowFrom: null,
      dividerH: 0,
      rankY: 26, nameY: 25, altY: 40, tagY: 46, tagH: 16,
      scoreY: 88, scoreSize: 22,
      pttY: 111, pttSize: 15, labelSize: 12, labelW: 30
    },

    b33: {
      label: '旧版b33',
      canvasW: 1200,
      canvasH: 1900,
      cols: 3,
      rows: 11,
      cardH: 120,
      gridTop: 312,
      header: 'portrait',
      overflowFrom: 10,     // 第 11 行（rank 31~33）是 overflow
      dividerH: 40,
      rankY: 24, nameY: 23, altY: 37, tagY: 42, tagH: 15,
      scoreY: 78, scoreSize: 21,
      pttY: 99, pttSize: 14, labelSize: 11, labelW: 28
    },

    // ---------- 横版 5 列（画布尺寸参照 Yurisaki 的样式）----------
    // 两个横版的卡片尺寸完全一致（370×170），w30 的画布高度就按 6 行来算
    w30: {
      label: '旧版b30-5x6',
      canvasW: 2029,
      canvasH: 1438,
      cols: 5,
      rows: 6,
      cardH: 170,
      gridTop: 236,
      header: 'band',       // 左右分栏的顶部横栏，与网格之间不画分隔线
      overflowFrom: null,
      dividerH: 0,
      rankY: 28, nameY: 27, altY: 44, tagY: 51, tagH: 17,
      scoreY: 104, scoreSize: 24,
      pttY: 132, pttSize: 16, labelSize: 13, labelW: 32
    },

    w50: {
      label: '旧版b50-5x10',
      canvasW: 2029,
      canvasH: 2204,
      cols: 5,
      rows: 10,
      cardH: 170,
      gridTop: 236,
      header: 'band',
      overflowFrom: 6,      // 第 7~10 行（rank 31~50）是 overflow
      dividerH: 44,
      rankY: 28, nameY: 27, altY: 44, tagY: 51, tagH: 17,
      scoreY: 104, scoreSize: 24,
      pttY: 132, pttSize: 16, labelSize: 13, labelW: 32
    }
  };

  // 图片样式设置的状态（改一次管到下次刷新，跨多次上传保留）
  // orient: 'portrait' | 'landscape'；overflow: 是否多画 overflow 那几行
  const imgStyleState = { orient: 'portrait', overflow: true };

  // 设置栏预览的缓存：style -> objectURL（换新成绩时整体清空并 revoke）
  const previewCache = new Map();

  // 状态 → IMG_STYLES 的 key
  function styleOfImage(state) {
    if (state.orient === 'landscape') {
      return state.overflow ? 'w50' : 'w30';
    }

    return state.overflow ? 'b33' : 'b30';
  }

  // 超长文本截断加省略号
  function fitText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;

    let s = String(text);

    while (s.length > 1 && ctx.measureText(s + '…').width > maxWidth) {
      s = s.slice(0, -1);
    }

    return s + '…';
  }

  // ---------- 曲绘雪碧图 ----------
  // 626 张曲绘拼成一张 jackets.jpg（64px 一格），一次加载、全局复用
  // 曲绘都是 lowiro 的资产，仅作小尺寸引用；拿不到就退回占位方块

  let jacketSprite = null;
  let jacketSpritePromise = null;

  function spriteMeta() {
    const meta = (window.AOPC_SONGS || {})['$meta'];

    return (meta && meta.sprite) || null;
  }

  function loadJacketSprite() {
    if (jacketSpritePromise) return jacketSpritePromise;

    const sp = spriteMeta();

    // file:// 双击打开时，本地图片会让画布进入「污染」状态，toBlob 直接抛错
    // 与其让整个导出失败，不如这种场景干脆不画曲绘
    if (!sp || location.protocol === 'file:') {
      jacketSpritePromise = Promise.resolve(null);
      return jacketSpritePromise;
    }

    jacketSpritePromise = new Promise(resolve => {
      const img = new Image();

      img.onload = () => {
        jacketSprite = img;
        resolve(img);
      };

      img.onerror = () => {
        console.warn('[AOPC] 曲绘雪碧图加载失败，将使用占位方块');
        resolve(null);
      };

      img.src = sp.file;
    });

    return jacketSpritePromise;
  }

  // 取某首歌某个难度在雪碧图里的位置；难度专属曲绘优先
  function jacketSpec(songId, difficulty) {
    const sp = spriteMeta();
    const m = songMeta[songId];

    if (!jacketSprite || !sp || !m || !m.j) return null;

    const key = String(difficulty);
    const cell = m.j[key] !== undefined ? m.j[key] : m.j.b;

    if (cell === undefined || cell === null) return null;

    return {
      img: jacketSprite,
      sx: (cell % sp.cols) * sp.cell,
      sy: Math.floor(cell / sp.cols) * sp.cell,
      sw: sp.cell,
      sh: sp.cell
    };
  }

  // ---------- 图片字体 ----------
  // 这些字体都是从本地自托管的（OFL / 游戏同款），必须先加载完再画，
  // 否则 canvas 会静默退回系统字体，各平台出图就不一致了

  let imageFontsPromise = null;

  function loadImageFonts() {
    if (imageFontsPromise) return imageFontsPromise;

    const specs = [
      '300 22px "AOPC Urbanist"',
      '200 84px "AOPC Exo"',
      '700 15px "AOPC Exo"',
      '400 12px "AOPC Exo"',
      '12px "AOPC JP"'
    ];

    imageFontsPromise = Promise.all(
      specs.map(s => {
        try {
          return document.fonts.load(s).catch(() => null);
        } catch (_) {
          return Promise.resolve(null);
        }
      })
    )
      .then(() => document.fonts.ready)
      .catch(() => null);

    return imageFontsPromise;
  }

  // 画曲绘：spec 存在就画雪碧图切片，否则画菱形占位
  function drawJacket(ctx, x, y, size, spec) {
    if (spec && spec.img) {
      ctx.drawImage(
        spec.img,
        spec.sx, spec.sy, spec.sw, spec.sh,
        x, y, size, size
      );
    } else {
      ctx.fillStyle = '#dfe3e3';
      ctx.fillRect(x, y, size, size);

      // 菱形占位标记（沿用站点的菱形视觉语言）
      const cx = x + size / 2;
      const cy = y + size / 2;
      const r = size * 0.17;

      ctx.strokeStyle = 'rgba(112,105,151,.38)';
      ctx.lineWidth = 1;

      ctx.beginPath();
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(72,70,96,.18)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
  }

  // ---------- 绘制（导出图与设置栏预览共用同一套代码）----------
  // ctx 已按 scale 缩放，这里全部按逻辑坐标画
  function paintB30Image(ctx, L, items, result, exportTime) {
    const { oldPtt, newPtt } = result;

    const COLS = L.cols;
    const ROWS = L.rows;
    const CARD_H = L.cardH;

    // 卡片宽度按画布宽度等分，整块网格水平居中（5 列版会比 56px 边距略宽一点）
    const CARD_W = Math.floor(
      (L.canvasW - GRID_PAD_MIN * 2 - GRID_GAP_X * (COLS - 1)) / COLS
    );
    const GRID_W = COLS * CARD_W + GRID_GAP_X * (COLS - 1);
    const PAD = Math.round((L.canvasW - GRID_W) / 2);
    const RIGHT = PAD + GRID_W;

    // 中文 / 英文 UI 文字：系统字体
    const SANS = '"Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
    // 分数：Urbanist 300（替代游戏里的 GeosansLight）
    const SCORE = '"AOPC Urbanist", ' + SANS;
    // 潜力值（总 / 单曲）、定数、排名：Exo（游戏同款，OFL）
    const NUM = '"AOPC Exo", ' + SANS;
    // 日文：L2（游戏同款）
    const JP = '"AOPC JP", "Microsoft YaHei", sans-serif';

    // ---------- 背景 ----------
    ctx.fillStyle = '#e9eded';
    ctx.fillRect(0, 0, L.canvasW, L.canvasH);

    // ---------- 顶部 ----------
    const generatedAt = fmtDateTime(new Date());

    // 下面一行三段：旧版精确值 | 变化量（新减旧） | 新版潜力值
    // 两个潜力值都保留 6 位小数并去掉结尾多余的 0（fmtExact 与网页结果框共用）
    const diffPtt = newPtt - oldPtt;

    const diffText =
      (diffPtt >= 0 ? '+' : '-') + fmtExact(Math.abs(diffPtt));

    const oldText = fmtExact(oldPtt);
    const newText = fmtExact(newPtt);

    const drawCompare = y => {
      const GAP = 26;
      const MARK_GAP = 6;
      let infoX = PAD;

      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';

      // 左端标记「旧」（中文，走 SANS 字体栈，避免依赖字体回退）
      ctx.font = '14px ' + SANS;
      ctx.fillStyle = '#9a99a8';
      ctx.fillText('旧', infoX, y);
      infoX += ctx.measureText('旧').width + MARK_GAP;

      ctx.font = '14px ' + NUM;
      ctx.fillStyle = '#77778a';
      ctx.fillText(oldText, infoX, y);
      infoX += ctx.measureText(oldText).width + GAP;

      // 变化量：正 #2F9197 / 负 #8D2E3D
      ctx.fillStyle = diffPtt >= 0 ? '#2f9197' : '#8d2e3d';
      ctx.fillText(diffText, infoX, y);
      infoX += ctx.measureText(diffText).width + GAP;

      ctx.fillStyle = '#77778a';
      ctx.fillText(newText, infoX, y);
      infoX += ctx.measureText(newText).width + MARK_GAP;

      // 右端标记「新」
      ctx.font = '14px ' + SANS;
      ctx.fillStyle = '#9a99a8';
      ctx.fillText('新', infoX, y);
    };

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    if (L.header === 'band') {
      // 横版：标题 + 大数字 + 对比行，两个时间排在对比行下方同一行（横向排列）
      // 与网格之间不画分隔线
      ctx.fillStyle = '#706b98';
      ctx.font = '700 13px ' + SANS;
      ctx.fillText('旧版潜力值', PAD, 58);

      ctx.fillStyle = '#45445d';
      ctx.font = '200 84px ' + NUM;
      ctx.fillText((Math.floor(oldPtt * 100) / 100).toFixed(2), PAD - 4, 146);

      drawCompare(180);

      // 下面一行：数据导出时间 · 生成时间（横向并排，同一种日期格式）
      let tx2 = PAD;
      const TIME_GAP = 26;

      ctx.textAlign = 'left';
      ctx.font = '14px ' + SANS;
      ctx.fillStyle = '#a2a3af';

      if (exportTime) {
        const t = '数据导出时间 ' + exportTime;
        ctx.fillText(t, tx2, 208);
        tx2 += ctx.measureText(t).width + TIME_GAP;
      }

      ctx.fillText('生成时间 ' + generatedAt, tx2, 208);
    } else {
      // 竖版：左对齐竖排
      ctx.fillStyle = '#706b98';
      ctx.font = '700 13px ' + SANS;
      ctx.fillText('旧版潜力值', PAD, 82);

      ctx.fillStyle = '#45445d';
      ctx.font = '200 84px ' + NUM;
      ctx.fillText((Math.floor(oldPtt * 100) / 100).toFixed(2), PAD - 4, 176);

      drawCompare(210);

      let infoY = 238;

      ctx.fillStyle = '#a2a3af';
      ctx.font = '14px ' + SANS;

      if (exportTime) {
        ctx.fillText('数据导出时间 ' + exportTime, PAD, infoY);
        infoY += 24;
      }

      ctx.fillText('生成时间 ' + generatedAt, PAD, infoY);

      // 分隔线
      ctx.fillStyle = 'rgba(72,70,96,.18)';
      ctx.fillRect(PAD, 284, GRID_W, 1);
    }

    // ---------- 卡片网格 ----------
    const JACKET = CARD_H - CARD_PAD * 2;          // 曲绘边长（正方形）
    const TEXT_X_OFF = CARD_PAD + JACKET + 12;     // 文字区左偏移
    const TEXT_W = CARD_W - TEXT_X_OFF - CARD_PAD; // 文字区可用宽度

    // 第 row 行卡片的顶边 y（overflow 起始行要往下让出 OVERFLOW 分隔线的位置）
    const rowY = row => {
      let y = L.gridTop + row * (CARD_H + GRID_GAP_Y);

      if (L.overflowFrom !== null && row >= L.overflowFrom) {
        y += L.dividerH - GRID_GAP_Y;
      }

      return y;
    };

    // overflow 前最后一行与 overflow 第一行之间的 OVERFLOW 分隔线：
    // 左端文字、右边一直拉到右侧页边距，字 + 线总宽与整行卡片同宽
    // 成绩不够撑起 overflow 时（例如只有 30 条）就不画，免得空一行
    if (L.overflowFrom !== null && items.length > L.overflowFrom * COLS) {
      const blockTop = rowY(L.overflowFrom - 1) + CARD_H;
      const lineY = blockTop + Math.round(L.dividerH / 2);

      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';

      // Urbanist 300（与出图里的分数同一字族）
      ctx.font = '300 12px ' + SCORE;
      ctx.fillStyle = '#9a99a8';
      ctx.fillText('OVERFLOW', PAD, lineY + 4);

      const labelW = ctx.measureText('OVERFLOW').width;
      const lineStart = PAD + labelW + 12;

      ctx.fillStyle = 'rgba(72,70,96,.18)';
      ctx.fillRect(lineStart, lineY, RIGHT - lineStart, 1);
    }

    for (let i = 0; i < COLS * ROWS; i++) {
      const item = items[i];
      if (!item) continue;

      const col = i % COLS;
      const row = Math.floor(i / COLS);

      const x = PAD + col * (CARD_W + GRID_GAP_X);
      const y = rowY(row);

      const rank = i + 1;
      const isR10 = rank <= 10;
      const diffColor =
        DIFF_HEX[diffClass(item.difficulty, item.songId)] || '#6f6a91';

      // 卡片底
      ctx.fillStyle = isR10 ? '#f0eef7' : '#f4f6f5';
      ctx.fillRect(x, y, CARD_W, CARD_H);

      // 左侧难度色条
      ctx.fillStyle = diffColor;
      ctx.fillRect(x, y, 4, CARD_H);

      // 卡片描边
      ctx.strokeStyle = 'rgba(72,70,96,.18)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, CARD_W - 1, CARD_H - 1);

      // 曲绘（拿不到就画占位）
      drawJacket(
        ctx, x + CARD_PAD, y + CARD_PAD, JACKET,
        jacketSpec(item.songId, item.difficulty)
      );

      const tx = x + TEXT_X_OFF;

      // 排名（右上）
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'right';
      ctx.font = '700 12px ' + NUM;
      ctx.fillStyle = isR10 ? '#706b98' : '#a2a3af';
      ctx.fillText('#' + String(rank).padStart(2, '0'), x + CARD_W - CARD_PAD, y + L.rankY);

      // 曲名：一行放得下就用 15px；放不下换成 13px 两行，尽量显示完整
      ctx.textAlign = 'left';
      ctx.fillStyle = item.isClear ? '#45445d' : '#8b8a9c';

      // 曲名：英文名一行；有外文名则在下方补一行小字，两者都超长截断
      ctx.textAlign = 'left';
      ctx.font = '15px ' + SANS;
      ctx.fillStyle = item.isClear ? '#45445d' : '#8b8a9c';
      ctx.fillText(
        fitText(ctx, item.songName || item.songId, TEXT_W - 34),
        tx, y + L.nameY
      );

      if (item.songNameAlt) {
        // 第二行没有排名占位，可以用满整条文字宽度
        ctx.fillStyle = '#9a99a8';
        ctx.font = '12px ' + JP;
        ctx.fillText(
          fitText(ctx, item.songNameAlt, TEXT_W),
          tx, y + L.altY
        );
      }

      // 难度标签
      const tagW = 38;
      const tagH = L.tagH;
      const tagY = y + L.tagY;

      ctx.fillStyle = diffColor;
      ctx.fillRect(tx, tagY, tagW, tagH);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 10px ' + NUM;
      ctx.textAlign = 'center';
      ctx.fillText(diffName(item.difficulty, item.songId), tx + tagW / 2, tagY + tagH - 4);

      // 定数
      ctx.textAlign = 'left';
      ctx.fillStyle = '#77778a';
      ctx.font = '12px ' + NUM;
      ctx.fillText(item.constant.toFixed(1), tx + tagW + 8, tagY + tagH - 4);

      // 分数（主视觉）
      ctx.fillStyle = '#45445d';
      ctx.font = '300 ' + L.scoreSize + 'px ' + SCORE;
      ctx.fillText(fmtScore(item.score), tx, y + L.scoreY);

      // 底部一行：旧版（主） / 新版（对照）
      ctx.textAlign = 'left';

      const LABEL_W = L.labelW;

      ctx.fillStyle = '#b9b8c8';
      ctx.font = L.labelSize + 'px ' + SANS;
      ctx.fillText('旧版', tx, y + L.pttY);

      ctx.fillStyle = '#706b98';
      ctx.font = '700 ' + L.pttSize + 'px ' + NUM;
      ctx.fillText(item.oldPotential.toFixed(4), tx + LABEL_W, y + L.pttY);

      const oldW = ctx.measureText(item.oldPotential.toFixed(4)).width;

      ctx.fillStyle = '#c2c1cf';
      ctx.font = L.labelSize + 'px ' + SANS;
      ctx.fillText('新版', tx + LABEL_W + oldW + 14, y + L.pttY);

      ctx.fillStyle = '#a2a3af';
      ctx.font = L.labelSize + 'px ' + NUM;
      ctx.fillText(
        item.newPotential.toFixed(4),
        tx + LABEL_W + oldW + 14 + LABEL_W, y + L.pttY
      );
    }

    // ---------- 页脚 ----------
    const footY = rowY(ROWS - 1) + CARD_H + FOOT_GAP;

    ctx.fillStyle = 'rgba(72,70,96,.18)';
    ctx.fillRect(PAD, footY, GRID_W, 1);

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#a2a3af';
    ctx.font = '13px ' + SANS;
    ctx.fillText('aopc.aozora.dpdns.org', RIGHT, footY + 28);
  }

  // 建画布 → 绘制 → 返回 canvas
  // scale：导出用 IMG_SCALE（2 倍图），设置栏预览用 1（逻辑尺寸就够清楚）
  async function makeImageCanvas(result, exportTime, style, scale) {
    const L = IMG_STYLES[style] || IMG_STYLES.b30;

    // 取前 rows*cols 条成绩（3×10 用不到后面的，其他样式各自取够）
    const items = (result.scores || result.b30).slice(0, L.rows * L.cols);

    // 曲绘雪碧图和字体都要先就绪才能画（拿不到就用占位/系统字体，不阻断）
    await Promise.all([loadJacketSprite(), loadImageFonts()]);

    const canvas = document.createElement('canvas');

    canvas.width = Math.round(L.canvasW * scale);
    canvas.height = Math.round(L.canvasH * scale);

    const ctx = canvas.getContext('2d');

    ctx.scale(scale, scale);
    paintB30Image(ctx, L, items, result, exportTime);

    return canvas;
  }

  // ---------- 导出：2 倍图，JPEG ----------
  async function renderB30Image(result, exportTime, style) {
    const L = IMG_STYLES[style] || IMG_STYLES.b30;
    const canvas = await makeImageCanvas(result, exportTime, style, IMG_SCALE);

    // 用 JPEG 而不是 PNG：曲绘是照片类内容，PNG 会把 1 MB 撑到 3 MB 以上
    const stamp = exportTime
      ? exportTime.replace(/[ :]/g, '-')
      : String(Date.now());

    const name =
      L.label + '-' + (Math.floor(result.oldPtt * 100) / 100).toFixed(2) +
      '-' + stamp + '.jpg';

    canvas.toBlob(blob => {
      if (!blob) {
        alert(MSG.unknown);
        return;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');

      a.href = url;
      a.download = name;

      document.body.appendChild(a);
      a.click();
      a.remove();

      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }, 'image/jpeg', 0.92);
  }

  // ---------- 预览：1 倍图，按当前用户的成绩实时渲染 ----------
  // 返回 objectURL（由调用方缓存并在下次上传时 revoke）
  async function renderImagePreview(result, exportTime, style) {
    const canvas = await makeImageCanvas(result, exportTime, style, 1);

    return new Promise(resolve => {
      canvas.toBlob(
        blob => resolve(blob ? URL.createObjectURL(blob) : null),
        'image/jpeg', 0.9
      );
    });
  }

  // ===== b30 图片导出 END =====

  // ---------- 历史时点图片导出 ----------
  // 复用 b30 出图的曲绘雪碧图、图片字体、DIFF_HEX、drawJacket、fitText、fmtScore、fmtExact
  // st = { ptt, exact, label, alg, meta, cutoff, items }
  // L = IMG_STYLES 里的一套版式（b30 / b33 / w30 / w50），与旧版出图共用同一批尺寸
  function paintHistoryImage(ctx, L, st) {
    const SANS = '"Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
    const SCORE = '"AOPC Urbanist", ' + SANS;
    const NUM = '"AOPC Exo", ' + SANS;
    const JP = '"AOPC JP", "Microsoft YaHei", sans-serif';

    // v7.0.0 起 3 位小数（去尾），之前 2 位
    const dec = st.decimals || 2;
    const pttPow = Math.pow(10, dec);
    const pttText = (Math.floor(st.ptt * pttPow) / pttPow).toFixed(dec);

    const CARD_W = Math.floor(
      (L.canvasW - GRID_PAD_MIN * 2 - GRID_GAP_X * (L.cols - 1)) / L.cols
    );
    const GRID_W = L.cols * CARD_W + GRID_GAP_X * (L.cols - 1);
    const PAD = Math.round((L.canvasW - GRID_W) / 2);
    const RIGHT = PAD + GRID_W;

    ctx.fillStyle = '#e9eded';
    ctx.fillRect(0, 0, L.canvasW, L.canvasH);

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    // 页眉：竖版左对齐竖排；横版压成上方横栏（与旧版出图同款）
    if (L.header === 'band') {
      ctx.fillStyle = '#706b98';
      ctx.font = '14px ' + SANS;
      ctx.fillText(st.headline, PAD, 78);

      ctx.fillStyle = '#45445d';
      ctx.font = '200 84px ' + NUM;
      ctx.fillText(pttText, PAD - 4, 156);

      ctx.fillStyle = '#77778a';
      ctx.font = '14px ' + NUM;
      ctx.fillText(st.exact, PAD, 188);
      const exactW1 = ctx.measureText(st.exact).width;

      ctx.fillStyle = '#a2a3af';
      ctx.font = '12px ' + SANS;
      ctx.fillText(st.alg, PAD + exactW1 + 16, 188);

      ctx.fillStyle = '#a2a3af';
      ctx.font = '13px ' + SANS;
      ctx.fillText(st.meta, PAD, 214);
    } else {
      ctx.fillStyle = '#706b98';
      ctx.font = '14px ' + SANS;
      ctx.fillText(st.headline, PAD, 112);

      ctx.fillStyle = '#45445d';
      ctx.font = '200 84px ' + NUM;
      ctx.fillText(pttText, PAD - 4, 200);

      ctx.fillStyle = '#77778a';
      ctx.font = '14px ' + NUM;
      ctx.fillText(st.exact, PAD, 232);
      const exactW2 = ctx.measureText(st.exact).width;

      ctx.fillStyle = '#a2a3af';
      ctx.font = '12px ' + SANS;
      ctx.fillText(st.alg, PAD + exactW2 + 16, 232);

      ctx.fillStyle = '#a2a3af';
      ctx.font = '14px ' + SANS;
      ctx.fillText(st.meta, PAD, 258);

      ctx.fillStyle = 'rgba(72,70,96,.18)';
      ctx.fillRect(PAD, 292, GRID_W, 1);
    }

    // 卡片网格
    const JACKET = L.cardH - CARD_PAD * 2;
    const TX = CARD_PAD + JACKET + 12;
    const TW = CARD_W - TX - CARD_PAD;

    // 第 row 行卡片顶边 y（overflow 起始行往下让出 OVERFLOW 分隔线）
    const rowY = row => {
      let y = L.gridTop + row * (L.cardH + GRID_GAP_Y);
      if (L.overflowFrom !== null && row >= L.overflowFrom) {
        y += L.dividerH - GRID_GAP_Y;
      }
      return y;
    };

    // OVERFLOW 分隔线（成绩不足撑起 overflow 时不画，免得空一行）
    if (L.overflowFrom !== null && st.items.length > L.overflowFrom * L.cols) {
      const blockTop = rowY(L.overflowFrom - 1) + L.cardH;
      const lineY = blockTop + Math.round(L.dividerH / 2);

      ctx.textAlign = 'left';
      ctx.font = '300 12px ' + SCORE;
      ctx.fillStyle = '#9a99a8';
      ctx.fillText('OVERFLOW', PAD, lineY + 4);

      const labelW = ctx.measureText('OVERFLOW').width;
      const lineStart = PAD + labelW + 12;

      ctx.fillStyle = 'rgba(72,70,96,.18)';
      ctx.fillRect(lineStart, lineY, RIGHT - lineStart, 1);
    }

    for (let i = 0; i < L.cols * L.rows; i++) {
      const item = st.items[i];
      if (!item) continue;

      const col = i % L.cols;
      const row = Math.floor(i / L.cols);
      const x = PAD + col * (CARD_W + GRID_GAP_X);
      const y = rowY(row);
      const rank = i + 1;
      const isTop = rank <= 10;
      const diffColor = DIFF_HEX[diffClass(item.difficulty, item.songId)] || '#6f6a91';

      ctx.fillStyle = isTop ? '#f0eef7' : '#f4f6f5';
      ctx.fillRect(x, y, CARD_W, L.cardH);
      ctx.fillStyle = diffColor;
      ctx.fillRect(x, y, 4, L.cardH);
      ctx.strokeStyle = 'rgba(72,70,96,.18)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, CARD_W - 1, L.cardH - 1);

      drawJacket(ctx, x + 12, y + 12, JACKET, jacketSpec(item.songId, item.difficulty));

      const tx = x + TX;

      ctx.textAlign = 'right';
      ctx.font = '700 12px ' + NUM;
      ctx.fillStyle = isTop ? '#706b98' : '#a2a3af';
      ctx.fillText('#' + String(rank).padStart(2, '0'), x + CARD_W - 12, y + L.rankY);

      ctx.textAlign = 'left';
      ctx.font = '15px ' + SANS;
      ctx.fillStyle = '#45445d';
      ctx.fillText(fitText(ctx, item.songName || item.songId, TW - 34), tx, y + L.nameY);

      if (item.songNameAlt) {
        ctx.fillStyle = '#9a99a8';
        ctx.font = '12px ' + JP;
        ctx.fillText(fitText(ctx, item.songNameAlt, TW), tx, y + L.altY);
      }

      const tagW = 38;
      const tagH = L.tagH;
      const tagY = y + L.tagY;
      ctx.fillStyle = diffColor;
      ctx.fillRect(tx, tagY, tagW, tagH);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 10px ' + NUM;
      ctx.textAlign = 'center';
      ctx.fillText(diffName(item.difficulty, item.songId), tx + tagW / 2, tagY + tagH - 4);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#77778a';
      ctx.font = '12px ' + NUM;
      ctx.fillText(item.constant.toFixed(1), tx + tagW + 8, tagY + tagH - 4);

      ctx.fillStyle = '#45445d';
      ctx.font = '300 ' + L.scoreSize + 'px ' + SCORE;
      ctx.fillText(fmtScore(item.score), tx, y + L.scoreY);

      ctx.fillStyle = '#b9b8c8';
      ctx.font = L.labelSize + 'px ' + SANS;
      ctx.fillText('潜力值', tx, y + L.pttY);
      const labelW = ctx.measureText('潜力值').width;

      ctx.fillStyle = '#706b98';
      ctx.font = '700 ' + L.pttSize + 'px ' + NUM;
      ctx.fillText(item.potential.toFixed(4), tx + labelW + 8, y + L.pttY);
    }

    // 页脚
    const footY = rowY(L.rows - 1) + L.cardH + FOOT_GAP;
    ctx.fillStyle = 'rgba(72,70,96,.18)';
    ctx.fillRect(PAD, footY, GRID_W, 1);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#a2a3af';
    ctx.font = '13px ' + SANS;
    ctx.fillText('aopc.aozora.dpdns.org', RIGHT, footY + 28);
  }

  // 建画布（导出 2 倍 / 预览 1 倍）
  async function makeHistoryCanvas(st, style, scale) {
    const L = IMG_STYLES[style] || IMG_STYLES.b30;

    await Promise.all([loadJacketSprite(), loadImageFonts()]);

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(L.canvasW * scale);
    canvas.height = Math.round(L.canvasH * scale);

    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    paintHistoryImage(ctx, L, st);

    return canvas;
  }

  async function exportHistoryImage(st, style) {
    const canvas = await makeHistoryCanvas(st, style, IMG_SCALE);

    const dec = st.decimals || 2;
    const pttPow = Math.pow(10, dec);
    const pttText = (Math.floor(st.ptt * pttPow) / pttPow).toFixed(dec);

    const name = '历史时点-' + (st.cutoff || '当前') + '-' + pttText + '.jpg';

    canvas.toBlob(blob => {
      if (!blob) {
        alert(MSG.unknown);
        return;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;

      document.body.appendChild(a);
      a.click();
      a.remove();

      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }, 'image/jpeg', 0.92);
  }

  // 设置栏预览：1 倍图，返回 objectURL
  async function renderHistoryPreview(st, style) {
    const canvas = await makeHistoryCanvas(st, style, 1);

    return new Promise(resolve => {
      canvas.toBlob(
        blob => resolve(blob ? URL.createObjectURL(blob) : null),
        'image/jpeg', 0.9
      );
    });
  }

  // ---------- 渲染 ----------

  function renderResult(result, fileName, exportFileName) {

    const exportTime = parseExportTime(exportFileName);

    const {
      b30,
      r10,
      b30Sum,
      r10Sum,
      denominator,
      oldPtt,
      newPtt,
      total
    } = result;

    // 精确值一行：旧 <旧版> 变化量 新版 <新>，与 b30 出图完全同一版式
    const diffPtt = newPtt - oldPtt;
    const diffText =
      (diffPtt >= 0 ? '+' : '-') + fmtExact(Math.abs(diffPtt));

    let html = `
      <div class="result-card">

        <div class="result-label">
          旧版潜力值
        </div>

        <div class="result-value">
          ${(Math.floor(oldPtt * 100) / 100).toFixed(2)}
        </div>

        <div class="result-compare">
          <span class="cmp-group">
            <span class="cmp-mark">旧</span>
            <span class="cmp-num">${fmtExact(oldPtt)}</span>
          </span>

          <span class="cmp-diff ${diffPtt >= 0 ? 'up' : 'down'}">${diffText}</span>

          <span class="cmp-group">
            <span class="cmp-num">${fmtExact(newPtt)}</span>
            <span class="cmp-mark">新</span>
          </span>
        </div>

        <div class="result-sub">
          基于 ${b30.length} 条成绩计算
        </div>

        ${exportTime ? `
        <div class="result-sub" style="color:#706b98">
          数据导出时间：${escapeHtml(exportTime)}
        </div>` : ''}

      </div>

      <div class="table-card">

        <div class="table-header">

          <span>
            单曲成绩明细（按旧版潜力值排序）
          </span>

          <span class="badge">
            Top ${b30.length}
          </span>

        </div>

        <div class="table-wrap">

          <table>

            <thead>

              <tr>
                <th>#</th>
                <th>曲目</th>
                <th>难度</th>
                <th>分数</th>
                <th>定数</th>
                <th>新版 ptt</th>
                <th>旧版 ptt</th>
                <th>通关</th>
              </tr>

            </thead>

            <tbody>
    `;

    b30.forEach((item, idx) => {

      const rank = idx + 1;
      const isR10 = rank <= 10;

      html += `
        <tr class="${isR10 ? 'r10-row' : ''}">

          <td class="mono">
            ${rank}
          </td>

          <td>
            ${escapeHtml(item.songName || item.songId)}${
              item.songNameAlt
                ? `<div class="song-alt">${escapeHtml(item.songNameAlt)}</div>`
                : ''
            }
          </td>

          <td>
            <span class="diff-tag ${diffClass(
              item.difficulty,
              item.songId
            )}">
              ${diffName(
                item.difficulty,
                item.songId
              )}
            </span>
          </td>

          <td class="mono score-num">
            ${fmtScore(item.score)}
          </td>

          <td class="mono">
            ${item.constant.toFixed(1)}
          </td>

          <td
            class="mono"
            style="color:#8888aa"
          >
            ${item.newPotential.toFixed(4)}
          </td>

          <td
            class="mono"
            style="color:#00d4ff;font-weight:600"
          >
            ${item.oldPotential.toFixed(4)}
          </td>

          <td class="${
            item.isClear
              ? 'clear-yes'
              : 'clear-no'
          }">
            ${
              item.isClear
                ? '✓'
                : '—'
            }
          </td>

        </tr>
      `;
    });

    html += `
            </tbody>

          </table>

        </div>

        <div class="legend">

          <div class="legend-item">
            <span class="legend-dot r10"></span>
            前 10 名（R10，同时计入 B30）
          </div>

          <div class="legend-item">
            <span class="legend-dot b30"></span>
            第 11~30 名（仅计入 B30）
          </div>

        </div>

      </div>

      <div class="btn-row">

        <button
          class="btn btn-primary"
          id="copyBtn"
        >
          复制结果
        </button>

        <button
          class="btn btn-secondary"
          id="resetBtn"
        >
          重新上传
        </button>

        <!-- ===== 图片导出 START（放弃功能时删除本块）===== -->
        <button
          class="btn btn-secondary"
          id="scoreImageBtn"
        >
          下载成绩图
        </button>
        <!-- ===== 图片导出 END ===== -->

      </div>

      <!-- ===== 图片样式设置 START（放弃功能时整段删除）===== -->
      <div class="imgs-card">

        <button
          type="button"
          class="imgs-head"
          id="imgsToggle"
          aria-expanded="false"
          aria-controls="imgsBody"
        >
          <span class="imgs-arrow" aria-hidden="true">›</span>
          <span>图片样式设置</span>
          <span class="imgs-summary" id="imgsSummary"></span>
        </button>

        <div class="imgs-body" id="imgsBody" hidden>

          <div class="imgs-group">
            <button type="button" class="imgs-opt" data-orient="portrait">
              <i class="imgs-box"></i>纵向
            </button>
            <button type="button" class="imgs-opt" data-orient="landscape">
              <i class="imgs-box"></i>横向
            </button>
          </div>

          <div class="imgs-group">
            <button type="button" class="imgs-opt" data-overflow="1">
              <i class="imgs-box"></i>显示 Overflow
            </button>
          </div>

          <div class="imgs-preview-title">预览</div>

          <div class="imgs-preview">
            <img id="imgsPreview" alt="图片样式预览" hidden>
            <div class="imgs-note" id="imgsNote"></div>
          </div>

        </div>
      </div>
      <!-- ===== 图片样式设置 END ===== -->
    `;

    resultSection.innerHTML = html;
    resultSection.style.display = 'block';

    // ---------- 复制 ----------

    document
      .getElementById('copyBtn')
      .addEventListener('click', () => {

        // 只复制两个精确值 + 导出时间（没有导出时间就两行）
        const lines = [
          `旧版潜力值：${oldPtt.toFixed(6)}`,
          `新版潜力值：${newPtt.toFixed(6)}`
        ];

        if (exportTime) {
          lines.push(`数据导出时间：${exportTime}`);
        }

        const text = lines.join('\n');

        navigator.clipboard
          .writeText(text)
          .then(() => {

            const btn =
              document.getElementById('copyBtn');

            const orig =
              btn.textContent;

            btn.textContent =
              '已复制 ✓';

            setTimeout(() => {
              btn.textContent = orig;
            }, 1500);

          })
          .catch(() => {
            alert(MSG.copyFailed);
          });
      });

    // ===== 图片导出 START（放弃功能时整段删除）=====

    // ---------- 图片样式设置 ----------
    const imgsToggle = document.getElementById('imgsToggle');
    const imgsBody = document.getElementById('imgsBody');
    const imgsPreview = document.getElementById('imgsPreview');
    const imgsNote = document.getElementById('imgsNote');
    const imgsSummary = document.getElementById('imgsSummary');
    const orientBtns = document.querySelectorAll('.imgs-opt[data-orient]');
    const overflowBtn = document.querySelector('.imgs-opt[data-overflow]');

    // 预览按「当前这份成绩」实时渲染，换版式不重画已画过的
    // 每次重新出结果都会清空（旧数据不能留在预览里）
    previewCache.forEach(url => {
      if (url) URL.revokeObjectURL(url);
    });
    previewCache.clear();

    let previewToken = 0;

    const renderPreviewNow = async () => {
      const style = styleOfImage(imgStyleState);
      const token = ++previewToken;

      const cached = previewCache.get(style);

      if (cached) {
        imgsNote.textContent = '';
        imgsPreview.hidden = false;
        imgsPreview.src = cached;
        return;
      }

      imgsNote.textContent = '生成中…';
      imgsPreview.hidden = true;

      try {
        const url = await renderImagePreview(result, exportTime, style);

        if (!url) throw new Error('empty blob');

        previewCache.set(style, url);

        // 等待期间用户又切了别的版式：这次结果丢掉
        if (token !== previewToken) return;

        imgsPreview.src = url;
        imgsPreview.hidden = false;
        imgsNote.textContent = '';
      } catch (err) {
        console.error('[AOPC] 预览生成失败:', err);

        if (token === previewToken) {
          imgsNote.textContent = '预览生成失败，可以直接点「下载成绩图」';
        }
      }
    };

    // 选中态 → 勾选框样式、右上角摘要文字、预览图
    const syncImgsSettings = () => {
      orientBtns.forEach(b => {
        const on = b.dataset.orient === imgStyleState.orient;

        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });

      overflowBtn.classList.toggle('on', imgStyleState.overflow);
      overflowBtn.setAttribute(
        'aria-pressed', imgStyleState.overflow ? 'true' : 'false'
      );

      imgsSummary.textContent =
        (imgStyleState.orient === 'portrait' ? '纵向' : '横向') +
        (imgStyleState.overflow ? ' · 含 Overflow' : ' · 不含 Overflow');

      // 收着的时候不渲染，省得白跑一遍绘制
      if (!imgsBody.hidden) renderPreviewNow();
    };

    // 「>」随展开状态旋转；展开时才渲染预览（首次会连曲绘雪碧图一起加载）
    imgsToggle.addEventListener('click', () => {
      const open = imgsBody.hidden;

      imgsBody.hidden = !open;
      imgsToggle.classList.toggle('open', open);
      imgsToggle.setAttribute('aria-expanded', open ? 'true' : 'false');

      if (open) renderPreviewNow();
    });

    // 纵向 / 横向：同一个状态字段，天然互斥
    orientBtns.forEach(b => {
      b.addEventListener('click', () => {
        imgStyleState.orient = b.dataset.orient;
        syncImgsSettings();
      });
    });

    overflowBtn.addEventListener('click', () => {
      imgStyleState.overflow = !imgStyleState.overflow;
      syncImgsSettings();
    });

    syncImgsSettings();

    // ---------- 下载 ----------
    document
      .getElementById('scoreImageBtn')
      .addEventListener('click', async () => {
        const btn = document.getElementById('scoreImageBtn');
        const label = btn.textContent;

        // 首次点击要先下载曲绘雪碧图（约 800 KB），给个反馈免得以为没反应
        btn.disabled = true;
        btn.textContent = '生成中…';

        try {
          await renderB30Image(result, exportTime, styleOfImage(imgStyleState));
        } catch (err) {
          console.error('[AOPC] 生成图片失败:', err);
          alert(MSG.unknown);
        } finally {
          btn.disabled = false;
          btn.textContent = label;
        }
      });

    // ===== 图片导出 END =====

    // ---------- 重置 ----------

    document
      .getElementById('resetBtn')
      .addEventListener('click', () => {

        resultSection.style.display = 'none';
        resultSection.innerHTML = '';

        // 历史时点的成绩也要一起清掉
        lastRows = null;
        refreshHistory();

        errorMsg.style.display = 'none';
        errorMsg.textContent = '';

        yurisakiStatus.style.display = 'none';
        yurisakiStatus.textContent = '';

        yurisakiCode.value = '';

        window.scrollTo({
          top: 0,
          behavior: 'smooth'
        });
      });
  }

  function escapeHtml(str) {
    return String(str).replace(
      /[&<>"']/g,
      c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[c])
    );
  }

  // ---------- 启动 ----------
  // 页面一打开就把曲名表拉下来，玩家拖文件时通常已经就绪
  loadSongMeta();

  // 版本下拉在页面加载时就可用（不依赖成绩）
  initHistoryPanel();

  // 旧版潜力值 / 历史版本潜力值 两个页签切换
  initTabs();

  // ---------- 开发辅助：网址后加 ?debug 即可在控制台查看全部报错文案 ----------
  if (/(?:^|[?&])debug(?:=|&|$)/.test(location.search)) {
    window.AOPC_MESSAGES = function () {
      var out = [];

      Object.keys(MSG).forEach(function (key) {
        var val = MSG[key];

        if (typeof val === 'function') {
          out.push({ key: key, 匹配说明: '(动态文案，调用时传参)', 文案: '' });
        } else if (Array.isArray(val)) {
          val.forEach(function (pair, i) {
            out.push({
              key: key + '[' + i + ']',
              匹配说明: String(pair[0]),
              文案: pair[1]
            });
          });
        } else {
          out.push({ key: key, 匹配说明: '', 文案: val });
        }
      });

      console.table(out);
      return out;
    };

    console.log(
      '%c[AOPC] 报错文案调试已启用：控制台执行 AOPC_MESSAGES() 查看全部文案',
      'color:#83bfc2'
    );
  }

})();