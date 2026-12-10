// AOPC 历史时点计算：按版本（或日期）过滤成绩，并套用当时的定数与当时的潜力值算法
// 依赖：versions.js（window.AOPC_SONG_VERSIONS）、chart_constants.js（window.AOPC_CHART_CONSTANTS）
// 纯逻辑、无 DOM 依赖，可单独在 Node 里跑测试
(function (root) {
  'use strict';

  const META = '$meta';
  const MODERN_FROM = '7.0.0';    // 新版整体算法（B50/60）起始版本
  const OLD_BANDS_FROM = '3.0.0'; // 单曲潜力值公式里 9.8M~9.95M 分段变化的分界

  function songTable() { return root.AOPC_SONG_VERSIONS || {}; }
  function constTable() { return root.AOPC_CHART_CONSTANTS || {}; }

  // ---------- 版本号 ----------

  // "6.14.10" -> [6, 14, 10]；非法 -> null
  function parseVer(text) {
    if (typeof text !== 'string') return null;
    const parts = text.split('.');
    if (parts.length !== 3) return null;
    const out = [];
    for (let i = 0; i < 3; i++) {
      const n = parseInt(parts[i], 10);
      if (isNaN(n)) return null;
      out.push(n);
    }
    return out;
  }

  // a>b 正、a<b 负、相等 0、非法 null。必须分段按数字比：5.10.0 > 5.9.7、7.0.260 > 7.0.255
  function compare(a, b) {
    const pa = parseVer(a);
    const pb = parseVer(b);
    if (!pa || !pb) return null;
    for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
    return 0;
  }

  // ---------- 曲目版本 ----------

  // 该谱面的条目 [版本号, 版本日期]，难度自带优先，否则回退曲目级
  function chartItem(songId, difficulty) {
    const e = songTable()[songId];
    if (!e) return null;
    return e[String(difficulty)] || e.b || null;
  }

  function chartVersion(songId, difficulty) {
    const it = chartItem(songId, difficulty);
    return it ? it[0] : null;
  }

  function chartDate(songId, difficulty) {
    const it = chartItem(songId, difficulty);
    return it ? it[1] : null;
  }

  // 解禁日：只有「版本日 != 解禁日」的三首带 u（empireofwinter / filament / guardina）
  function chartUnlock(songId) {
    const e = songTable()[songId];
    return e && typeof e.u === 'string' ? e.u : null;
  }

  // 表里出现过的全部版本（升序），附发布日期，用于下拉与日期联动
  let versionListCache = null;
  function versions() {
    if (versionListCache) return versionListCache;
    const t = songTable();
    const dateOf = {};
    Object.keys(t).forEach(function (id) {
      if (id === META) return;
      const e = t[id];
      Object.keys(e).forEach(function (k) {
        if (k === 'u') return;              // u 是解禁日字符串，不是版本条目
        const it = e[k];
        if (!it || typeof it[0] !== 'string') return;
        const d = typeof it[1] === 'string' ? it[1] : null;
        if (!(it[0] in dateOf) || (d && (!dateOf[it[0]] || d < dateOf[it[0]]))) {
          dateOf[it[0]] = d;
        }
      });
    });
    const list = Object.keys(dateOf).map(function (v) { return [v, dateOf[v]]; });
    list.sort(function (a, b) { return compare(a[0], b[0]); });
    versionListCache = list;
    return list;
  }

  function listVersions() {
    return versions().map(function (x) { return x[0]; });
  }

  function versionToDate(version) {
    const list = versions();
    for (let i = 0; i < list.length; i++) if (list[i][0] === version) return list[i][1];
    return null;
  }

  // 日期 -> 版本：取发布日期不晚于该日期的最后一个版本
  // （只含"有新曲的补丁"；纯修 BUG 的补丁取前一个有曲版本，行为等价）
  function dateToVersion(dateStr) {
    if (!dateStr) return null;
    const list = versions();
    let best = null;
    for (let i = 0; i < list.length; i++) {
      if (list[i][1] && list[i][1] <= dateStr) best = list[i][0];
    }
    return best;
  }

  // 该谱面在分界版本时是否存在：true / false / null(版本未知)
  function existsAt(songId, difficulty, cutoff) {
    const v = chartVersion(songId, difficulty);
    if (!v) return null;
    if (!cutoff) return true;
    return compare(v, cutoff) <= 0;
  }

  // 分界版本时的定数：**只认 chart_constants 表**。
  // 取「版本 <= cutoff」的最后一条；cutoff 为空表示当前版本，即取表里最后一条。
  // 表里没有这个谱面（或 cutoff 早于它上线）才回退成绩文件的定数，并标记 missing 让调用方提示。
  const warnedInvalid = {};

  function constantAt(songId, difficulty, cutoff, currentConstant) {
    const e = constTable()[songId];
    const seq = e && e[String(difficulty)];
    if (!seq || !seq.length) return { constant: currentConstant, historical: false, missing: true };

    let best = null;
    for (let i = 0; i < seq.length; i++) {
      const ver = seq[i][0];

      // 手改容错：版本号必须是三段数字，否则跳过并告警（不静默采用）
      if (parseVer(ver) === null) {
        if (!warnedInvalid[ver]) {
          warnedInvalid[ver] = true;
          if (typeof console !== 'undefined' && console.warn) {
            console.warn('[AOPC] chart_constants 里有非法版本号：' + songId + '[' + difficulty + '] = ' + ver
              + '（应为 "7.0.0" 这种三段数字），该条目已忽略');
          }
        }
        continue;
      }

      if (cutoff && compare(ver, cutoff) > 0) continue;
      best = seq[i][1];
    }

    if (best === null) return { constant: currentConstant, historical: false, missing: true };
    return { constant: best, historical: true, missing: false };
  }

  // 表里是否已经有 7.0.0 及之后的条目（没有就说明现代版本的定数还没补进表）
  let modernFlagCache = null;
  function hasModernConstants() {
    if (modernFlagCache !== null) return modernFlagCache;
    const t = constTable();
    let found = false;
    const ids = Object.keys(t);
    for (let i = 0; i < ids.length && !found; i++) {
      if (ids[i] === META) continue;
      const e = t[ids[i]];
      const keys = Object.keys(e);
      for (let j = 0; j < keys.length; j++) {
        const seq = e[keys[j]];
        for (let k = 0; k < seq.length; k++) {
          if (compare(seq[k][0], MODERN_FROM) >= 0) { found = true; break; }
        }
        if (found) break;
      }
    }
    modernFlagCache = found;
    return found;
  }

  // ---------- 单曲潜力值 ----------
  // score   本次分数
  // constant 该时点的定数
  // cutoff  分界版本（决定用哪一版公式）；空 = 当前
  // cleared 是否通关（ClearType !== 0）
  function singlePotential(score, constant, cutoff, cleared) {
    const modern = cutoff ? compare(cutoff, MODERN_FROM) >= 0 : true;
    const oldBands = cutoff ? compare(cutoff, OLD_BANDS_FROM) < 0 : false;

    let value;

    if (score >= 10000000) {
      value = constant + 2;
    } else if (oldBands) {
      // v1.1.0 ~ v2.6.2：9.95M / 9.8M 两段
      if (score >= 9950000) value = constant + 1.5 + (score - 9950000) / 100000;
      else if (score >= 9800000) value = constant + 1 + (score - 9800000) / 400000;
      else value = Math.max(0, constant + (score - 9500000) / 300000);
    } else {
      // v3.0.0 起：9.8M 一段
      if (score >= 9800000) value = constant + 1 + (score - 9800000) / 200000;
      else value = Math.max(0, constant + (score - 9500000) / 300000);
    }

    // v7.0.0 起通关奖励 +0.2
    if (modern && cleared) value += 0.2;

    return value;
  }

  // ---------- 按分界版本计算整体潜力值 ----------
  // rows: CSV 解析出的原始行（只用到 SongId / Difficulty / Score / Constant / ClearType）
  // cutoff: 分界版本号；空 = 不过滤、按当前算
  function computeAtCutoff(rows, cutoff, opts) {
    const pickDate = (opts && opts.date) || null;
    const modern = cutoff ? compare(cutoff, MODERN_FROM) >= 0 : true;
    const oldBands = cutoff ? compare(cutoff, OLD_BANDS_FROM) < 0 : false;

    const items = [];
    let dropped = 0;
    let unknown = 0;
    let historical = 0;
    let missing = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];

      const songId = row.SongId;
      const difficulty = parseInt(row.Difficulty, 10);
      const score = parseInt(row.Score, 10);
      const currentConstant = parseFloat(row.Constant);
      const clearType = parseInt(row.ClearType, 10);

      if (isNaN(difficulty) || isNaN(score) || isNaN(currentConstant) || isNaN(clearType)) continue;

      const exists = existsAt(songId, difficulty, cutoff);
      if (exists === false) { dropped++; continue; }

      // 「按日期」口径：这三首在该日期还没解禁，也要剔除
      if (pickDate) {
        const u = chartUnlock(songId);
        if (u && u > pickDate) { dropped++; continue; }
      }
      if (exists === null) unknown++;   // 版本表里没有这谱面：无法判断，按保留处理

      const c = constantAt(songId, difficulty, cutoff, currentConstant);
      if (c.historical) historical++;
      if (c.missing) missing++;

      items.push({
        songId: songId,
        difficulty: difficulty,
        score: score,
        constant: c.constant,
        currentConstant: currentConstant,
        historical: c.historical,
        clearType: clearType,
        potential: singlePotential(score, c.constant, cutoff, clearType !== 0)
      });
    }

    items.sort(function (a, b) { return b.potential - a.potential; });

    let ptt = 0;
    let denom = 0;

    if (modern) {
      // ((b1..b10)*2 + b11..b50) / 60，成绩不足时按实际有效槽位算分母（与工具原行为一致）
      const b50 = items.slice(0, 50);
      const top10 = b50.slice(0, 10);
      const rest = b50.slice(10);
      let t10 = 0;
      let rs = 0;
      for (let i = 0; i < top10.length; i++) t10 += top10[i].potential;
      for (let i = 0; i < rest.length; i++) rs += rest[i].potential;
      denom = Math.min(60, top10.length * 2 + rest.length);
      ptt = denom > 0 ? (t10 * 2 + rs) / denom : 0;
    } else {
      // 旧版 (B30 + R10) / 40。成绩文件里没有游玩时间，R10 一律取「该项规则下的最大值」：
      //   v3.0.0 起：R10 要求 10 个不同谱面 → 取前 10 名
      //   v3.0.0 前：R10 不要求不同谱面（同一谱面可重复计入）→ 上界是最高分的 10 次
      const b30 = items.slice(0, 30);
      let s30 = 0;
      for (let i = 0; i < b30.length; i++) s30 += b30[i].potential;

      let s10 = 0;
      let r10Count = 0;

      if (oldBands) {
        if (items.length > 0) {
          r10Count = 10;
          s10 = items[0].potential * 10;   // 最高的一首重复 10 次
        }
      } else {
        const r10 = items.slice(0, 10);
        r10Count = r10.length;
        for (let i = 0; i < r10.length; i++) s10 += r10[i].potential;
      }

      denom = Math.min(40, b30.length + r10Count);
      ptt = denom > 0 ? (s30 + s10) / denom : 0;
    }

    return {
      ptt: ptt,
      modern: modern,
      era: modern ? 'modern' : (oldBands ? 'legacy0' : 'legacy'),
      denom: denom,
      items: items,
      keptCount: items.length,
      droppedCount: dropped,
      unknownCount: unknown,
      historicalCount: historical,
      missingCount: missing
    };
  }

  root.AOPC_HISTORY = {
    parseVer: parseVer,
    compare: compare,
    chartItem: chartItem,
    chartVersion: chartVersion,
    chartDate: chartDate,
    chartUnlock: chartUnlock,
    versions: versions,
    listVersions: listVersions,
    versionToDate: versionToDate,
    dateToVersion: dateToVersion,
    existsAt: existsAt,
    constantAt: constantAt,
    hasModernConstants: hasModernConstants,
    singlePotential: singlePotential,
    computeAtCutoff: computeAtCutoff
  };
})(typeof window !== 'undefined' ? window : globalThis);
