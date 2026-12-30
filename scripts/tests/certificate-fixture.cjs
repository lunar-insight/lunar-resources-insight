// Runs scripts/make-dev-certificate.sh for the tests. Node built-ins only. `skip` holds
// a reason where the shell or OpenSSL is missing, as in the production build.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const script = path.join(__dirname, '..', 'make-dev-certificate.sh');
const found = command => spawnSync('sh', ['-c', `command -v ${command}`]).status === 0;
const skip = found('openssl') ? false : 'needs sh and openssl';

const runScript = (folder, env = {}) => spawnSync('sh', [script, folder], { encoding: 'utf8', env: { ...process.env, ...env } });

/** Makes a pair in a new or existing folder and returns the texts of its files. */
function makeCertificate(folder) {
  fs.mkdirSync(folder, { recursive: true });
  const { status, stderr } = runScript(folder);
  if (status !== 0) throw new Error(stderr);
  return readPair(folder);
}

const readPair = folder => ({
  cert: fs.readFileSync(path.join(folder, 'certificate.pem'), 'utf8'),
  key: fs.readFileSync(path.join(folder, 'key.pem'), 'utf8'),
});

module.exports = { found, makeCertificate, readPair, runScript, skip };
