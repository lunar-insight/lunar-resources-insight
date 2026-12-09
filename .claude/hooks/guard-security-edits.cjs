// PreToolUse hook for Edit, Write and MultiEdit. When the edited file is one that
// scripts/check-hardening.cjs reads, the edit is applied to a temporary copy of those
// files and the check runs on it; the edit is denied when it adds a failing rule.
// Other edits get no decision, so the normal permission flow applies. On an error
// with a guarded file the edit is denied: a security file is not edited unchecked.
// Node built-ins only.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = process.env.CLAUDE_PROJECT_DIR || path.join(__dirname, '..', '..');
const checker = path.join(root, 'scripts', 'check-hardening.cjs');

function deny(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  }));
  process.exit(0);
}

function failures(dir) {
  try {
    execFileSync(process.execPath, [checker, dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return [];
  } catch (error) {
    if (typeof error.stdout !== 'string') throw error;
    return error.stdout.split('\n').filter((l) => l.startsWith('FAIL ')).map((l) => l.slice(5));
  }
}

function applyEdit(text, { old_string: from, new_string: to, replace_all: all }) {
  if (!text.includes(from)) return null;
  return all ? text.split(from).join(to) : text.replace(from, () => to);
}

let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  const payload = JSON.parse(input);
  const tool = payload.tool_name;
  const toolInput = payload.tool_input ?? {};
  if (!['Edit', 'Write', 'MultiEdit'].includes(tool) || !toolInput.file_path) process.exit(0);

  const relative = path.relative(root, path.resolve(root, toolInput.file_path)).split(path.sep).join('/');
  let guarded;
  try {
    guarded = execFileSync(process.execPath, [checker, '--files'], { encoding: 'utf8' }).trim().split('\n');
  } catch {
    // Without the checker no file is known to be guarded, so editing it must stay possible.
    process.exit(0);
  }
  // Windows paths are case-insensitive: NGINX.CONF is nginx.conf.
  const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  const target = guarded.find((file) => same(file, relative));
  if (!target) process.exit(0);

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-security-'));
  let reason = null;
  try {
    for (const file of guarded) {
      const from = path.join(root, file);
      if (!fs.existsSync(from)) continue;
      fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
      fs.copyFileSync(from, path.join(work, file));
    }
    const before = failures(work);

    const edited = path.join(work, target);
    let text = fs.existsSync(edited) ? fs.readFileSync(edited, 'utf8') : '';
    if (tool === 'Write') {
      text = toolInput.content ?? '';
    } else {
      const edits = tool === 'MultiEdit' ? toolInput.edits ?? [] : [toolInput];
      for (const edit of edits) {
        // An edit whose old text is absent fails in the tool itself; null leaves it to the tool.
        text = text === null ? null : applyEdit(text, edit);
      }
    }
    if (text !== null) {
      fs.mkdirSync(path.dirname(edited), { recursive: true });
      fs.writeFileSync(edited, text);
      const added = failures(work).filter((f) => !before.includes(f));
      if (added.length) {
        reason = `This edit would loosen a security setting (scripts/check-hardening.cjs): ${added.join('; ')}. `
          + 'Keep the setting, or ask the user to make this change by hand.';
      }
    }
  } catch (error) {
    reason = `The security check of this edit failed (${error.message}); the edit was not checked, so it is refused.`;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  if (reason) deny(reason);
  process.exit(0);
});
