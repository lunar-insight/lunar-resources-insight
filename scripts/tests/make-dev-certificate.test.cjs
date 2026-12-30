// Tests scripts/make-dev-certificate.sh in temporary folders. Node built-ins only.
//   node --test "scripts/tests/*.test.cjs"
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const { X509Certificate, createPrivateKey } = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeCertificate, readPair, runScript, skip } = require('./certificate-fixture.cjs');

const DAY_MS = 86400000;
let work;
beforeEach(() => { work = fs.mkdtempSync(path.join(os.tmpdir(), 'make-dev-certificate-test-')); });
afterEach(() => { fs.rmSync(work, { recursive: true, force: true }); });

const matches = ({ cert, key }) => new X509Certificate(cert).checkPrivateKey(createPrivateKey(key));

test('makes a certificate for localhost only, not an authority, for a year', { skip }, () => {
  const pair = makeCertificate(work);
  const certificate = new X509Certificate(pair.cert);
  assert.equal(certificate.subjectAltName, 'DNS:localhost');
  assert.equal(certificate.ca, false);
  assert.deepEqual(certificate.keyUsage, ['1.3.6.1.5.5.7.3.1']); // server authentication
  assert.equal(Math.round((Date.parse(certificate.validTo) - Date.now()) / DAY_MS), 365);
  assert.ok(matches(pair));
});

test('keeps a valid pair', { skip }, () => {
  const first = makeCertificate(work);
  const { status, stdout } = runScript(work);
  assert.equal(status, 0);
  assert.match(stdout, /certificate is valid: notAfter=/);
  assert.deepEqual(readPair(work), first);
});

const file = name => path.join(work, name);
for (const [name, spoil] of [
  ['about to expire', () => {
    const { status, stderr } = spawnSync('openssl', ['req', '-x509', '-key', file('key.pem'), '-subj', '/CN=localhost', '-days', '29', '-out', file('certificate.pem')], { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
    assert.equal(status, 0, stderr);
  }],
  ['without its key', () => fs.rmSync(file('key.pem'))],
  ['without its certificate', () => fs.rmSync(file('certificate.pem'))],
  ['with the key of another certificate', () => {
    makeCertificate(file('other'));
    fs.copyFileSync(file('other/key.pem'), file('key.pem'));
  }],
  ['with a damaged certificate', () => fs.writeFileSync(file('certificate.pem'), 'damaged')],
]) {
  test(`replaces a pair ${name}`, { skip }, () => {
    const first = makeCertificate(work);
    spoil();
    const pair = makeCertificate(work);
    assert.notEqual(pair.cert, first.cert);
    assert.notEqual(pair.key, first.key);
    assert.ok(matches(pair));
  });
}

test('shows the error of OpenSSL and writes nothing', { skip }, () => {
  const tools = file('tools');
  fs.mkdirSync(tools);
  fs.writeFileSync(path.join(tools, 'openssl'), '#!/bin/sh\necho "openssl is broken" >&2\nexit 1\n', { mode: 0o755 });
  const { status, stderr } = runScript(work, { PATH: `${tools}${path.delimiter}${process.env.PATH}` });
  assert.equal(status, 1);
  assert.match(stderr, /openssl is broken/);
  assert.deepEqual(fs.readdirSync(work), ['tools']);
});
