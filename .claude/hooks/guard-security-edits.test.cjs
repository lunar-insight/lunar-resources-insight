// Tests guard-security-edits.cjs with PreToolUse payloads for edits of the guarded
// files and of other files. The hook reads the real repository files and must leave
// them unchanged. Node built-ins only.
//   node --test .claude/hooks/guard-security-edits.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const hook = path.join(__dirname, 'guard-security-edits.cjs');
const abs = (rel) => path.join(root, rel);
const win = (rel) => abs(rel).split('/').join('\\').replace(/^([A-Z]):/, (m, d) => `${d.toLowerCase()}:`);
const read = (rel) => fs.readFileSync(abs(rel), 'utf8');

function decision(tool_name, tool_input) {
  const r = spawnSync(process.execPath, [hook], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd: root }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
  });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout.trim()) return { decision: 'none' };
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  return { decision: out.permissionDecision, reason: out.permissionDecisionReason };
}

const guardedFiles = ['nginx.conf', '.npmrc', 'docker-compose.yml', 'scripts/deps.sh', 'scripts/firefox-bidi/locked.user.js', '.dockerignore'];
const snapshot = () => guardedFiles.map(read).join('\u0000');
const tempFolders = () => fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('guard-security-')).length;
const initial = { files: snapshot(), temp: tempFolders() };

const denied = [
  ['CSP gets unsafe-eval', 'Edit', { file_path: win('nginx.conf'), old_string: "script-src 'self' 'wasm-unsafe-eval'", new_string: "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'" }, "script-src only 'self'"],
  ['install scripts on', 'Edit', { file_path: win('.npmrc'), old_string: 'ignore-scripts=true', new_string: 'ignore-scripts=false' }, 'ignore-scripts=true'],
  ['proxy port of the locked prefs changed', 'Edit', { file_path: win('scripts/firefox-bidi/locked.user.js'), old_string: '"network.proxy.http_port", 9', new_string: '"network.proxy.http_port", 8080' }, 'network.proxy.http_port = 9'],
  ['deps.sh mounts the home folder', 'Edit', { file_path: win('scripts/deps.sh'), old_string: '--network "$NET"', new_string: '--network "$NET" -v "$HOME:/home"' }, 'no mounts'],
  ['Write mounts the Docker socket', 'Write', { file_path: win('docker-compose.yml'), content: read('docker-compose.yml').replace('      - tiler-cache:/var/cache/nginx', '      - tiler-cache:/var/cache/nginx\n      - /var/run/docker.sock:/var/run/docker.sock') }, 'no Docker socket mounted'],
  ['Write empties .dockerignore', 'Write', { file_path: win('.dockerignore'), content: 'node_modules\n' }, 'excludes .env'],
  ['MultiEdit: harmless first edit, harmful second', 'MultiEdit', { file_path: win('nginx.conf'), edits: [{ old_string: '# SPA fallback', new_string: '# SPA' }, { old_string: "form-action 'none'", new_string: "form-action 'self'" }] }, "form-action 'none'"],
  ['replace_all removes every nosniff', 'Edit', { file_path: win('nginx.conf'), old_string: 'add_header X-Content-Type-Options "nosniff" always;', new_string: '', replace_all: true }, 'nosniff'],
  ['relative path', 'Edit', { file_path: 'nginx.conf', old_string: '    server_tokens off;\n', new_string: '' }, 'server_tokens off'],
  ['path through ..', 'Edit', { file_path: abs('scripts/../nginx.conf'), old_string: '    server_tokens off;\n', new_string: '' }, 'server_tokens off'],
];
if (process.platform === 'win32') {
  denied.push(['upper-case path on Windows', 'Edit', { file_path: abs('NGINX.CONF'), old_string: '    server_tokens off;\n', new_string: '' }, 'server_tokens off']);
}

for (const [name, tool, input, rule] of denied) {
  test(`denied: ${name}`, () => {
    const result = decision(tool, input);
    assert.equal(result.decision, 'deny');
    assert.ok(result.reason.includes(rule), result.reason);
  });
}

const allowed = [
  ['comment edit in nginx.conf', 'Edit', { file_path: abs('nginx.conf'), old_string: '# SPA fallback', new_string: '# Single-page app fallback' }],
  ['Write with unchanged content', 'Write', { file_path: win('docker-compose.yml'), content: read('docker-compose.yml') }],
  ['old text absent (the edit tool reports it)', 'Edit', { file_path: win('nginx.conf'), old_string: 'text that is not there', new_string: 'x' }],
  ['MultiEdit whose second old text is absent', 'MultiEdit', { file_path: win('nginx.conf'), edits: [{ old_string: "form-action 'none'", new_string: "form-action 'self'" }, { old_string: 'absent', new_string: 'x' }] }],
  ['file the check does not read', 'Edit', { file_path: win('src/index.tsx'), old_string: 'a', new_string: 'b' }],
  ['file outside the project', 'Write', { file_path: path.join(os.tmpdir(), 'x.txt'), content: 'x' }],
  ['a Bash call', 'Bash', { command: 'ls' }],
  ['no file path', 'Edit', {}],
];

for (const [name, tool, input] of allowed) {
  test(`no decision: ${name}`, () => {
    assert.equal(decision(tool, input).decision, 'none');
  });
}

test('the repository files are unchanged and no temporary folder is left', () => {
  assert.equal(snapshot(), initial.files);
  assert.equal(tempFolders(), initial.temp);
});
