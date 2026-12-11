// Graf impor antar-modul untuk menegakkan batas arsitektur (lihat docs/RANCANGAN-MONOLITH-MODULAR.md).
// Dipakai oleh server/architecture/architecture.test.js; juga bisa dijalankan langsung untuk melihat baseline:
//   node server/architecture/graph.js
'use strict';

const fs = require('fs');
const path = require('path');

// Runtime data dan SQL bukan kode JS; hanya diabaikan pada level root server.
const ROOT_IGNORED_DIRS = new Set(['node_modules', 'data']);

// Modul bersama (core/) tidak wajib punya satu pintu masuk.
const SHARED_MODULES = new Set(['core', 'kernel', 'modules/kernel']);

const OPS_MODULES = new Set(['ops', 'modules/ops', 'modules/admin']);
const PLATFORM_MODULES = new Set(['bootstrap', 'index', 'platform', 'modules/platform']);

// Paket yang tidak boleh disentuh layer domain (I/O, transport, atau SDK eksternal).
const FORBIDDEN_PACKAGES = [
  'express',
  'pg',
  'socket.io',
  'socket.io-client',
  'multer',
  'nodemailer',
  'sharp',
  'aws-sdk',
  '@aws-sdk/'
];
const FORBIDDEN_BUILTINS = [
  'fs',
  'node:fs',
  'http',
  'node:http',
  'https',
  'node:https',
  'net',
  'node:net',
  'dgram',
  'node:dgram',
  'child_process',
  'node:child_process',
  'worker_threads',
  'node:worker_threads'
];

const REQUIRE_RE = /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;
const DYNAMIC_REQUIRE_RE = /\b(?:require|import)\(\s*(?!['")\s])/g;

// Buang komentar agar require yang dikomentari tidak dihitung sebagai dependensi.
function stripComments(source) {
  let out = '';
  let index = 0;
  let quote = null;
  let inLine = false;
  let inBlock = false;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (inLine) {
      if (char === '\n') {
        inLine = false;
        out += char;
      }
      index += 1;
      continue;
    }
    if (inBlock) {
      if (char === '*' && next === '/') {
        inBlock = false;
        index += 2;
        continue;
      }
      index += 1;
      continue;
    }
    if (quote) {
      out += char;
      if (char === '\\') {
        out += next || '';
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      index += 1;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      out += char;
      index += 1;
      continue;
    }
    if (char === '/' && next === '/') {
      inLine = true;
      index += 2;
      continue;
    }
    if (char === '/' && next === '*') {
      inBlock = true;
      index += 2;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

function listSourceFiles(rootDir) {
  const files = [];
  (function walk(dir, depth) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth === 0 && ROOT_IGNORED_DIRS.has(entry.name)) continue;
        walk(full, depth + 1);
        continue;
      }
      if (entry.isFile() && /\.(?:js|cjs|mjs)$/.test(entry.name) && !entry.name.endsWith('.test.js')) {
        files.push(full);
      }
    }
  })(rootDir, 0);
  return files.sort();
}

// Nama modul = segmen pertama di bawah root; server/modules/<x> dan server/modules/games/<x>
// diperlakukan sebagai modul tersendiri agar target arsitektur baru bisa diukur.
function moduleOf(rootDir, file) {
  const segments = path.relative(rootDir, file).split(path.sep);
  if (segments.length === 1) return segments[0].replace(/\.(?:js|cjs|mjs)$/, '');
  if (segments[0] === 'modules') {
    if (segments[1] === 'games' && segments.length > 2) return `modules/games/${segments[2]}`;
    return `modules/${segments[1]}`;
  }
  return segments[0];
}

function resolveRequire(fromFile, spec, fileSet) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [base, `${base}.js`, `${base}.cjs`, `${base}.mjs`, path.join(base, 'index.js')];
  const found = candidates.find(candidate => fileSet.has(candidate));
  if (found) return found;
  // Aset JSON sah diimpor walau tidak ikut dianalisis sebagai kode sumber.
  return fs.existsSync(`${base}.json`) ? `${base}.json` : null;
}

// Komponen kuat terhubung (Tarjan). Komponen berisi >1 modul berarti ada siklus.
function findCycleComponents(edges, nodes) {
  let index = 0;
  const stack = [];
  const onStack = new Set();
  const indices = new Map();
  const lowLinks = new Map();
  const components = [];

  function connect(node) {
    indices.set(node, index);
    lowLinks.set(node, index);
    index += 1;
    stack.push(node);
    onStack.add(node);

    for (const next of edges.get(node) || []) {
      if (!indices.has(next)) {
        connect(next);
        lowLinks.set(node, Math.min(lowLinks.get(node), lowLinks.get(next)));
      } else if (onStack.has(next)) {
        lowLinks.set(node, Math.min(lowLinks.get(node), indices.get(next)));
      }
    }

    if (lowLinks.get(node) === indices.get(node)) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      if (component.length > 1) components.push(component.sort());
    }
  }

  for (const node of [...nodes].sort()) {
    if (!indices.has(node)) connect(node);
  }
  return components.sort((a, b) => a.join(',').localeCompare(b.join(',')));
}

function buildModuleGraph(rootDir = path.join(__dirname, '..')) {
  const files = listSourceFiles(rootDir);
  const fileSet = new Set(files);
  const modules = new Set(files.map(file => moduleOf(rootDir, file)));
  const rel = file => path.relative(rootDir, file).split(path.sep).join('/');

  const imports = [];
  const unresolved = [];
  const dynamicRequires = [];
  const crossModule = [];

  for (const file of files) {
    const source = stripComments(fs.readFileSync(file, 'utf8'));

    for (const match of source.matchAll(DYNAMIC_REQUIRE_RE)) {
      dynamicRequires.push({ from: rel(file), snippet: source.slice(match.index, match.index + 40).trim() });
    }

    for (const match of source.matchAll(REQUIRE_RE)) {
      const spec = match[1];
      if (!spec.startsWith('.')) continue; // paket npm, bukan batas modul internal
      const resolved = resolveRequire(file, spec, fileSet);
      if (!resolved) {
        unresolved.push({ from: rel(file), spec });
        continue;
      }
      const entry = { from: rel(file), to: rel(resolved), spec };
      imports.push(entry);
      const fromModule = moduleOf(rootDir, file);
      const toModule = moduleOf(rootDir, resolved);
      if (fromModule !== toModule) crossModule.push({ ...entry, fromModule, toModule });
    }
  }

  const edges = new Map();
  for (const moduleName of modules) edges.set(moduleName, new Set());
  for (const entry of crossModule) edges.get(entry.fromModule).add(entry.toModule);

  const publicEntry = new Map();
  for (const moduleName of modules) {
    const candidate = path.join(rootDir, moduleName, 'index.js');
    if (fileSet.has(candidate)) publicEntry.set(moduleName, rel(candidate));
  }

  // Impor lintas modul non-kernel dicatat per pasangan file: ratchet paling ketat.
  const pairList = entries => [...new Set(entries)].sort();

  const crossModuleImports = pairList(
    crossModule
      .filter(entry => !SHARED_MODULES.has(entry.toModule))
      .map(entry => `${entry.from} -> ${entry.to}`)
  );

  const internalImports = pairList(
    crossModule
      .filter(entry => !SHARED_MODULES.has(entry.toModule))
      .filter(entry => publicEntry.has(entry.toModule) && entry.to !== publicEntry.get(entry.toModule))
      .map(entry => `${entry.from} -> ${entry.to}`)
  );

  const opsInboundFromDomains = pairList(
    crossModule
      .filter(entry => OPS_MODULES.has(entry.toModule))
      .filter(entry => !OPS_MODULES.has(entry.fromModule))
      .filter(entry => !PLATFORM_MODULES.has(entry.fromModule))
      .map(entry => `${entry.from} -> ${entry.to}`)
  );

  return {
    rootDir,
    modules,
    edges,
    imports,
    crossModule,
    crossModuleImports,
    internalImports,
    opsInboundFromDomains,
    unresolved,
    dynamicRequires,
    cycles: findCycleComponents(edges, modules),
    publicEntry
  };
}

// Layer domain (server/modules/**/domain/**) harus murni: tanpa I/O, tanpa keluar dari layer-nya.
function domainDirOf(modulesRoot, file) {
  const segments = path.relative(modulesRoot, file).split(path.sep);
  const domainIndex = segments.indexOf('domain');
  if (domainIndex === -1) return null;
  return path.join(modulesRoot, ...segments.slice(0, domainIndex + 1));
}

function isForbiddenPackage(spec) {
  if (FORBIDDEN_BUILTINS.includes(spec)) return true;
  return FORBIDDEN_PACKAGES.some(pkg => (pkg.endsWith('/') ? spec.startsWith(pkg) : spec === pkg || spec.startsWith(`${pkg}/`)));
}

function findDomainLayerViolations(rootDir) {
  const modulesDir = path.join(rootDir, 'modules');
  if (!fs.existsSync(modulesDir)) return [];
  const violations = [];
  for (const file of listSourceFiles(modulesDir)) {
    const domainDir = domainDirOf(modulesDir, file);
    if (!domainDir) continue;
    const source = stripComments(fs.readFileSync(file, 'utf8'));
    for (const match of source.matchAll(REQUIRE_RE)) {
      const spec = match[1];
      const from = path.relative(rootDir, file).split(path.sep).join('/');
      if (!spec.startsWith('.')) {
        if (isForbiddenPackage(spec)) {
          violations.push({ from, spec, reason: 'domain mengimpor dependensi I/O' });
        }
        continue;
      }
      const resolved = path.resolve(path.dirname(file), spec);
      const withinDomain = resolved === domainDir || resolved.startsWith(`${domainDir}${path.sep}`);
      const withinKernel = /(?:^|[/\\])kernel(?:[/\\]|$)/.test(path.relative(rootDir, resolved));
      if (!withinDomain && !withinKernel) {
        violations.push({ from, spec, reason: 'domain mengimpor keluar layer domain/kernel' });
      }
    }
  }
  return violations;
}

// core/ adalah infrastruktur bersama: tidak boleh mengimpor file di server/ di luar core/
// (modules/, domain, lib/, dan lainnya). Paket npm tetap boleh.
function findCoreBoundaryViolations(rootDir) {
  const coreDir = path.join(rootDir, 'core');
  if (!fs.existsSync(coreDir)) return [];
  const violations = [];
  for (const file of listSourceFiles(coreDir)) {
    const source = stripComments(fs.readFileSync(file, 'utf8'));
    for (const match of source.matchAll(REQUIRE_RE)) {
      const spec = match[1];
      if (!spec.startsWith('.')) continue;
      const resolved = path.resolve(path.dirname(file), spec);
      const withinCore = resolved === coreDir || resolved.startsWith(`${coreDir}${path.sep}`);
      if (!withinCore) {
        violations.push({
          from: path.relative(rootDir, file).split(path.sep).join('/'),
          spec,
          reason: 'core mengimpor keluar core/'
        });
      }
    }
  }
  return violations;
}

module.exports = {
  buildModuleGraph,
  findDomainLayerViolations,
  findCoreBoundaryViolations,
  moduleOf,
  listSourceFiles,
  stripComments,
  SHARED_MODULES,
  OPS_MODULES,
  PLATFORM_MODULES
};

if (require.main === module) {
  const graph = buildModuleGraph();
  const out = {
    modules: graph.modules.size,
    edges: [...graph.edges].reduce((sum, [, to]) => sum + to.size, 0),
    unresolved: graph.unresolved,
    dynamicRequires: graph.dynamicRequires,
    cycles: graph.cycles,
    crossModuleImports: graph.crossModuleImports,
    internalImports: graph.internalImports,
    opsInboundFromDomains: graph.opsInboundFromDomains,
    domainLayerViolations: findDomainLayerViolations(graph.rootDir),
    coreBoundaryViolations: findCoreBoundaryViolations(graph.rootDir)
  };
  console.log(JSON.stringify(out, null, 2));
}
