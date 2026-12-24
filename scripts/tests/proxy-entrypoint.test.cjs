// Tests proxy-entrypoint.sh on a copy whose container folders are temporary ones. Node
// built-ins only.
//   node --test "scripts/tests/*.test.cjs"
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { found } = require('./certificate-fixture.cjs');

const skip = found('envsubst') ? false : 'needs sh and envsubst';
const source = path.join(__dirname, '..', '..', 'proxy-entrypoint.sh');
const FILES = ['certificate.pem', 'key.pem'];

let work;
const file = name => path.join(work, ...name.split('/'));
beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-entrypoint-test-'));
  const folder = work.split(path.sep).join('/');
  const script = fs.readFileSync(source, 'utf8').replaceAll('/etc/nginx', `${folder}/nginx`).replaceAll('/var/cache/nginx', `${folder}/cache`);
  fs.writeFileSync(file('entrypoint.sh'), script);
  for (const name of ['nginx/tls', 'nginx/templates']) fs.mkdirSync(file(name), { recursive: true });
  fs.writeFileSync(file('nginx/templates/default.conf.template'), 'server ${PROXY_TEST_NAME} $request_uri;\n');
  for (const name of FILES) fs.writeFileSync(file(`nginx/tls/${name}`), 'pem');
});
afterEach(() => { fs.rmSync(work, { recursive: true, force: true }); });

const start = () => spawnSync('sh', [file('entrypoint.sh'), 'echo', 'nginx started'], {
  encoding: 'utf8', env: { ...process.env, PROXY_TEST_NAME: 'filled' },
});

test('fills the template and starts nginx', { skip }, () => {
  const { status, stdout, stderr } = start();
  assert.deepEqual([status, stdout], [0, 'nginx started\n'], stderr);
  assert.equal(fs.readFileSync(file('nginx/conf.d/default.conf'), 'utf8').replaceAll('\r', ''), 'server filled $request_uri;\n');
});

for (const name of FILES) {
  test(`without ${name}, says what to run and stops with status 0`, { skip }, () => {
    fs.rmSync(file(`nginx/tls/${name}`));
    const { status, stdout } = start();
    assert.equal(status, 0);
    assert.match(stdout, new RegExp(`dev-certificate/${name} is missing`));
    assert.match(stdout, /docker compose up certificate/);
    assert.doesNotMatch(stdout, /nginx started/);
  });
}
