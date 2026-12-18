import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { instructions } from './meeting.js';

const schema = fileURLToPath(new URL('./schema.json', import.meta.url));

function executable() {
  if (process.env.CODEX_BIN) return process.env.CODEX_BIN;
  if (process.platform !== 'win32') return 'codex';
  // npm installs a .cmd shim on Windows. Run the native binary without a shell.
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  const base = join(process.env.APPDATA || '', 'npm/node_modules/@openai/codex',
    'node_modules/@openai', 'codex-win32-' + process.arch, 'vendor', arch + '-pc-windows-msvc');
  return [join(base, 'bin/codex.exe'), join(base, 'codex/codex.exe')].find(existsSync) || 'codex.exe';
}

export async function summarize(text, signal) {
  const cwd = await mkdtemp(join(tmpdir(), 'itogi-'));
  const args = [
    'exec', '--ignore-user-config', '--ephemeral', '--skip-git-repo-check',
    '--sandbox', 'read-only', '--output-schema', schema,
    '--model', process.env.CODEX_MODEL || 'gpt-6.3-astra',
    '-c', 'model_reasoning_effort="low"', '-c', 'web_search="disabled"',
    '-c', 'approval_policy="never"', '-c', 'project_doc_max_bytes=0',
    ...['shell_tool', 'unified_exec', 'apps', 'plugins', 'memories', 'multi_agent']
      .flatMap(name => ['--disable', name]),
    '-'
  ];
  try {
    const response = await new Promise((resolve, reject) => {
      const child = spawn(executable(), args, {
        cwd, signal, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
      });
      let output = '';
      let limited = false;
      child.stdout.setEncoding('utf8').on('data', chunk => {
        output += chunk;
        if (output.length > 200000) child.kill();
      });
      // Diagnostics can contain the transcript. Never forward or record them.
      child.stderr.on('data', chunk => {
        if (/usage limit|rate limit exceeded|quota exceeded/i.test(chunk)) limited = true;
      });
      child.on('error', reject);
      child.stdin.on('error', reject);
      child.on('close', code => {
        if (code === 0) resolve(output);
        else reject(new Error(limited ? 'LIMIT' : 'CLI'));
      });
      child.stdin.end(instructions + '\n' + JSON.stringify({ transcript: text }));
    });
    return JSON.parse(response);
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}
