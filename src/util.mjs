import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

export function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}
export function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }
export function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return fallback; }
}
export function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } }
export function listDirs(p) {
  try { return fs.readdirSync(p, { withFileTypes: true }).filter(function (d) { return d.isDirectory(); }).map(function (d) { return d.name; }); }
  catch (e) { return []; }
}
export function listFiles(p) {
  try { return fs.readdirSync(p, { withFileTypes: true }).filter(function (d) { return d.isFile(); }).map(function (d) { return d.name; }); }
  catch (e) { return []; }
}
export function loadYaml(home) {
  var candidates = [];
  var profs = listDirs(path.join(home, 'profiles'));
  for (var i = 0; i < profs.length; i++) candidates.push(path.join(home, 'profiles', profs[i], 'package.json'));
  candidates.push(path.join(process.cwd(), 'package.json'));
  for (var j = 0; j < candidates.length; j++) {
    try { var req = createRequire(candidates[j]); return req('yaml'); } catch (e) { /* try next */ }
  }
  return null;
}
// 2026-12-02 反哺 #8：zip 解压产物常带 DOS 占位 mtime（1980-01-01 / 1985-10-26），
// 本机 trash 里就有 1985-10-26 的文件，daysAgo 算出「15012 天前」（41 年）直接印在面板上。
// 早于 1990-01-01 或晚于「现在」的 mtime 一律视为占位/时钟错乱，不参与「最老文件年龄」。
const MIN_PLAUSIBLE_MTIME = Date.UTC(1990, 0, 1);
export function walk(root, opts) {
  opts = opts || {};
  var maxDepth = opts.maxDepth || 4;
  var skipNM = opts.skipNodeModules !== false;
  var bytes = 0, files = 0, oldest = null, truncated = false, implausible = 0, deepSkipped = 0;
  var stack = [[root, 0]];
  var now = Date.now();
  while (stack.length) {
    var item = stack.pop(); var dir = item[0]; var depth = item[1];
    var ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (var i = 0; i < ents.length; i++) {
      var e = ents[i];
      if (skipNM && e.name === 'node_modules') continue;
      var fp = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < maxDepth) stack.push([fp, depth + 1]);
        else { truncated = true; deepSkipped++; }
      }
      else if (e.isFile()) {
        try {
          var st = fs.statSync(fp); bytes += st.size; files++;
          if (st.mtimeMs < MIN_PLAUSIBLE_MTIME || st.mtimeMs > now) implausible++;
          else if (oldest === null || st.mtimeMs < oldest) oldest = st.mtimeMs;
        } catch (e2) { /* skip */ }
      }
    }
  }
  // truncated 的真实含义是「目录深度超过 maxDepth，有些子目录没走进去」，不是文件数超限。
  // deepSkipped 记有多少个目录因此被跳过，渲染层用它说人话。
  return { bytes: bytes, files: files, oldest: oldest, truncated: truncated, implausible: implausible, deepSkipped: deepSkipped };
}
export function daysAgo(ms) {
  if (!ms) return null;
  var age = Math.floor((Date.now() - ms) / 86400000);
  if (age > 36500 || age < 0) return null;
  return age;
}
export function pct(a, b) { return b === 0 ? 0 : Math.round((a / b) * 1000) / 10; }
