import path from 'node:path';
import { readJson, listDirs, listFiles } from './util.mjs';

function toArray(v) {
  if (!v) return null;
  if (Array.isArray(v)) return v;
  if (typeof v === 'object') return Object.keys(v).map(function (k) { var o = v[k]; if (o && typeof o === 'object') { if (!o.id) o.id = k; return o; } return null; }).filter(Boolean);
  return null;
}
function byId(j, id) {
  if (!id) return null;
  var keys = Object.keys(j);
  for (var i = 0; i < keys.length; i++) {
    var v = j[keys[i]];
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      var rec = v[id];
      if (rec && typeof rec === 'object' && (rec.path || rec.dir || rec.root || rec.cwd || rec.workspacePath)) return rec;
    }
  }
  return null;
}
function directPath(rec) {
  if (!rec || typeof rec !== 'object') return null;
  var p = rec.path || rec.dir || rec.root || rec.cwd || rec.workspacePath;
  return (typeof p === 'string' && p) ? p : null;
}
// workspace 存储 v3（DSH 0.4.0 起）：目录不在 workspace 记录上，而在它引用的 environment 的 resources 里。
// resources[] 形如 { kind: 'dir', path: '...' }；多资源时优先本地目录。
function resourcesPath(env) {
  if (!env || typeof env !== 'object') return null;
  var res = Array.isArray(env.resources) ? env.resources : [];
  var usable = res.filter(function (r) { return r && typeof r === 'object' && typeof r.path === 'string' && r.path; });
  var dir = usable.filter(function (r) { return r.kind === 'dir'; })[0] || usable[0];
  return dir ? dir.path : directPath(env);
}
function resolveRecord(j, rec, id) {
  if (!rec || typeof rec !== 'object') return null;
  var p = directPath(rec);
  var tables = (j && j.tables && typeof j.tables === 'object') ? j.tables : {};
  var envs = (tables.environments && typeof tables.environments === 'object') ? tables.environments : {};
  if (!p && rec.defaultEnvironmentId && envs[rec.defaultEnvironmentId]) p = resourcesPath(envs[rec.defaultEnvironmentId]);
  if (!p && rec.environmentId && envs[rec.environmentId]) p = resourcesPath(envs[rec.environmentId]);
  if (!p && rec.environment && typeof rec.environment === 'object') p = resourcesPath(rec.environment);
  if (!p && Array.isArray(rec.resources)) p = resourcesPath(rec);
  if (!p) return null;
  return { title: rec.title || rec.name || id || null, path: p };
}

function pickWorkspace(home) {
  var j = readJson(path.join(home, 'storages', 'workspace.json'), null);
  if (!j) return null;
  var g = j.global || {};
  var tables = (j.tables && typeof j.tables === 'object') ? j.tables : {};
  var defId = g.defaultWorkspaceId || j.activeId || j.current || null;
  var rec = byId(j, defId) || (j.tables && byId(j.tables, defId));
  if (rec) {
    var direct = resolveRecord(j, rec, defId);
    if (direct) return direct;
  }
  // v3：tables.workspaces[id].defaultEnvironmentId → tables.environments[envId].resources[].path
  if (defId) {
    var maps = [tables.workspaces, tables.workspace, j.workspaces, j.workspace];
    for (var m = 0; m < maps.length; m++) {
      var map = maps[m];
      if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
      var r = resolveRecord(j, map[defId], defId);
      if (r) return r;
    }
  }
  // 默认 id 缺失/指向坏记录时，按 workspaceIds 顺序回退到第一个能解析出目录的工作区。
  var wmap = (tables.workspaces && typeof tables.workspaces === 'object' && !Array.isArray(tables.workspaces)) ? tables.workspaces : null;
  if (wmap) {
    var order = Array.isArray(g.workspaceIds) ? g.workspaceIds : Object.keys(wmap);
    for (var k = 0; k < order.length; k++) {
      var rr = resolveRecord(j, wmap[order[k]], order[k]);
      if (rr) return rr;
    }
  }
  // 更早的数组/列表形状（直接带 path 的 workspace 记录）
  var arr = toArray(j) || toArray(j.list) || toArray(j.workspaces) || toArray(j.items) || toArray(j.registry);
  if (!arr || !arr.length) return null;
  var withPath = arr.filter(function (w) { return w && (w.path || w.dir || w.root || w.cwd || w.workspacePath); });
  if (!withPath.length) return null;
  var activeId = j.activeId || j.current || j.defaultId || null;
  var def = withPath.filter(function (w) { return w.default === true || w.isDefault === true || (activeId && w.id === activeId); })[0];
  var w0 = def || withPath[0];
  return { title: w0.title || w0.name || w0.id || null, path: w0.path || w0.dir || w0.root || w0.cwd || w0.workspacePath };
}

export function inspectWorkspace(home) {
  var ws = pickWorkspace(home);
  if (!ws) return null;
  var rootFiles = listFiles(ws.path);
  var bigMedia = rootFiles.filter(function (f) { return /[.](mp3|mp4|wav|zip|tar|gz|7z|iso)$/i.test(f); });
  var underscore = rootFiles.filter(function (f) { return f.charAt(0) === '_'; });
  var strayHtml = rootFiles.filter(function (f) { return /[.]html?$/i.test(f); });
  var pluginRepos = [];
  var dirs = listDirs(ws.path);
  for (var i = 0; i < dirs.length; i++) {
    var pj = readJson(path.join(ws.path, dirs[i], 'package.json'), null);
    if (pj && pj.dsh) pluginRepos.push(dirs[i]);
  }
  return { workspace: ws, rootFileCount: rootFiles.length, mediaFiles: bigMedia,
           underscoreFiles: underscore.length,
           // 2026-12-03（用户原则「精确清单」）：只给数量的话，用户还得自己去根目录数——
           // 名单本来就在手上，留着它才能渲染成「归档这几个文件」。
           underscoreNames: underscore,
           strayHtml: strayHtml,
           pluginRepos: pluginRepos, pycache: dirs.indexOf('__pycache__') !== -1 };
}
