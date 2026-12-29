// workspace 存储 v3（DSH 0.4.0 起）：workspace 记录不再带 path，目录在 defaultEnvironmentId
// 指向的 environment.resources[]（{ kind:'dir', path }）里。这里同时钉住旧形状不回退。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { inspectWorkspace } = await import('../src/workspace.mjs');

let n = 0;
function ok(name, cond, detail) {
  n += 1;
  assert.ok(cond, name + (detail ? ' :: ' + detail : ''));
}

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'healthkit-ws-v3-'));
const wsRoot = path.join(sandbox, 'ws');
fs.mkdirSync(wsRoot, { recursive: true });
fs.writeFileSync(path.join(wsRoot, 'notes.md'), 'x');
fs.writeFileSync(path.join(wsRoot, '_scratch.md'), 'x');
fs.writeFileSync(path.join(wsRoot, 'page.html'), 'x');
fs.writeFileSync(path.join(wsRoot, 'clip.mp3'), 'x');
const homes = [];
function writeWorkspace(shape) {
  const h = fs.mkdtempSync(path.join(sandbox, 'home-'));
  fs.mkdirSync(path.join(h, 'storages'), { recursive: true });
  fs.writeFileSync(path.join(h, 'storages', 'workspace.json'), JSON.stringify(shape));
  homes.push(h);
  return h;
}

try {
  // v3 真实形状：tables.workspaces / tables.environments
  const h3 = writeWorkspace({
    unit: { name: 'workspace', version: 3 },
    global: { defaultWorkspaceId: 'w1', workspaceIds: ['w1'] },
    tables: {
      workspaces: { w1: { title: 'default-workspace', defaultEnvironmentId: 'e1', sessionIds: [] } },
      environments: { e1: { resources: [{ kind: 'dir', path: wsRoot }] } },
    },
  });
  const r3 = inspectWorkspace(h3);
  ok('v3 能解析默认工作区', r3 && r3.workspace && r3.workspace.path === wsRoot, JSON.stringify(r3 && r3.workspace));
  ok('v3 标题来自 workspace 记录', r3 && r3.workspace.title === 'default-workspace', JSON.stringify(r3 && r3.workspace));
  ok('v3 能扫到根目录散件',
    r3 && r3.rootFileCount === 4 && r3.underscoreFiles === 1 && r3.mediaFiles.length === 1 && r3.strayHtml.length === 1,
    JSON.stringify(r3 && { root: r3.rootFileCount, u: r3.underscoreFiles, m: r3.mediaFiles, h: r3.strayHtml }));

  // 默认 id 失效时回退到 workspaceIds 里第一个能解析出目录的工作区
  const h3b = writeWorkspace({
    global: { defaultWorkspaceId: 'missing', workspaceIds: ['w2'] },
    tables: {
      workspaces: { w2: { title: 'second', defaultEnvironmentId: 'e2' } },
      environments: { e2: { resources: [{ kind: 'dir', path: wsRoot }] } },
    },
  });
  const r3b = inspectWorkspace(h3b);
  ok('v3 默认 id 失效时回退到可解析的工作区', r3b && r3b.workspace.path === wsRoot && r3b.workspace.title === 'second', JSON.stringify(r3b && r3b.workspace));

  // 多资源优先 kind=dir 的本地目录
  const h3c = writeWorkspace({
    global: { defaultWorkspaceId: 'w1' },
    tables: {
      workspaces: { w1: { title: 'multi', defaultEnvironmentId: 'e1' } },
      environments: { e1: { resources: [{ kind: 'url', path: 'https://example.com' }, { kind: 'dir', path: wsRoot }] } },
    },
  });
  const r3c = inspectWorkspace(h3c);
  ok('v3 多资源优先取 kind=dir 的本地目录', r3c && r3c.workspace.path === wsRoot, JSON.stringify(r3c && r3c.workspace));

  // 旧形状：workspace 记录直接带 path
  const h2 = writeWorkspace({
    global: { defaultWorkspaceId: 'w1' },
    tables: { workspaces: { w1: { title: 'legacy', path: wsRoot } } },
  });
  const r2 = inspectWorkspace(h2);
  ok('旧版直接带 path 的 workspace 形状仍可用', r2 && r2.workspace.path === wsRoot && r2.workspace.title === 'legacy', JSON.stringify(r2 && r2.workspace));

  const h0 = writeWorkspace({ global: {}, tables: {} });
  ok('空存储仍返回 null，不编默认目录', inspectWorkspace(h0) === null);
} finally {
  fs.rmSync(sandbox, { recursive: true, force: true });
}

console.log('workspace-v3: 通过（' + n + ' 项断言 · workspace 存储 v3 environments/resources 解析 + 旧形状兼容）');
