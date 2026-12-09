import { exec } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildEnrichedEnv } from '../config.js';

const MAX_FILE_READ_CHARS = 32_000;
const MAX_CMD_OUTPUT_CHARS = 16_000;

interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export function buildCodingTools(canWrite: boolean): ToolDefinition[] {
  const tools: ToolDefinition[] = [
    {
      name: 'list_files',
      description: 'List files and directories inside the workspace (relative to workspace root).',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Optional relative directory path (defaults to ".")',
          },
          maxDepth: {
            type: 'integer',
            description: 'Maximum directory depth (1 to 4, default 2)',
          },
        },
      },
    },
    {
      name: 'read_file',
      description: 'Read a text file inside the workspace with optional line range.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path to the file' },
          startLine: { type: 'integer', description: '1-based start line (optional)' },
          endLine: { type: 'integer', description: '1-based end line (optional)' },
        },
        required: ['path'],
      },
    },
    {
      name: 'search_files',
      description: 'Search for a text or regex pattern across files in the workspace.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Text or regular expression to search for' },
          path: { type: 'string', description: 'Optional relative subdirectory or file' },
        },
        required: ['pattern'],
      },
    },
  ];

  if (canWrite) {
    tools.push(
      {
        name: 'write_file',
        description:
          'Create a new file or overwrite an existing file inside the isolated workspace.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative file path inside workspace' },
            content: { type: 'string', description: 'Complete file contents to write' },
          },
          required: ['path', 'content'],
        },
      },
      {
        name: 'edit_file',
        description: 'Replace an exact target snippet in an existing workspace file.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative file path inside workspace' },
            oldText: { type: 'string', description: 'Exact existing text to replace' },
            newText: { type: 'string', description: 'Replacement text' },
          },
          required: ['path', 'oldText', 'newText'],
        },
      },
      {
        name: 'run_command',
        description:
          'Execute a shell command inside the isolated workspace (e.g. run tests, git status, typecheck).',
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: 'Shell command string to run' },
          },
          required: ['command'],
        },
      }
    );
  }

  return tools;
}

function resolveWorkspacePath(cwd: string, relOrAbs: string): string {
  const root = fs.realpathSync(cwd);
  const candidate = path.resolve(root, relOrAbs || '.');
  // Resolve each existing component before permitting nested new files.
  const relative = path.relative(root, candidate);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error(`Path escapes workspace root: ${relOrAbs}`);
  }
  let current = root;
  for (const component of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    if (!fs.lstatSync(current, { throwIfNoEntry: false })) break;
    current = fs.realpathSync(current);
    if (current !== root && !current.startsWith(root + path.sep)) {
      throw new Error(`Path escapes workspace root: ${relOrAbs}`);
    }
  }
  return candidate;
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', '.next', 'target', '__pycache__']);

function walkDirectory(root: string, dir: string, depth: number, maxDepth: number, out: string[]) {
  if (depth > maxDepth || out.length >= 300) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= 300) break;
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full);
    if (entry.isDirectory()) {
      out.push(`${rel}/`);
      if (depth < maxDepth) {
        walkDirectory(root, full, depth + 1, maxDepth, out);
      }
    } else {
      out.push(rel);
    }
  }
}

function searchWorkspaceFiles(root: string, targetDir: string, pattern: string): string {
  let regex: RegExp;
  try {
    regex = new RegExp(pattern, 'i');
  } catch {
    regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }

  const hits: string[] = [];
  const visit = (p: string) => {
    if (hits.length >= 120) return;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(p);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      const base = path.basename(p);
      if (p !== targetDir && IGNORED_DIRS.has(base)) return;
      for (const child of fs.readdirSync(p)) {
        visit(path.join(p, child));
        if (hits.length >= 120) break;
      }
      return;
    }
    if (!stat.isFile() || stat.size > 512_000) return;
    let content: string;
    try {
      content = fs.readFileSync(p, 'utf8');
    } catch {
      return;
    }
    if (content.includes('\u0000')) return;
    const rel = path.relative(root, p);
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (regex.test(lines[i])) {
        hits.push(`${rel}:${i + 1}: ${lines[i].slice(0, 200)}`);
        if (hits.length >= 120) break;
      }
    }
  };

  visit(targetDir);
  return hits.length > 0 ? hits.join('\n') : 'No matches found.';
}

export async function executeCodingTool(
  cwd: string,
  canWrite: boolean,
  name: string,
  args: Record<string, unknown>,
  abortSignal?: AbortSignal
): Promise<string> {
  const root = fs.realpathSync(cwd);

  if (name === 'list_files') {
    const target = resolveWorkspacePath(root, String(args.path || '.'));
    const maxDepth = Math.min(4, Math.max(1, Number(args.maxDepth) || 2));
    const list: string[] = [];
    walkDirectory(root, target, 1, maxDepth, list);
    return list.length > 0 ? list.join('\n') : '(empty directory)';
  }

  if (name === 'read_file') {
    const target = resolveWorkspacePath(root, String(args.path || ''));
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return `Error: File not found: ${String(args.path)}`;
    }
    const raw = fs.readFileSync(target, 'utf8');
    const lines = raw.split(/\r?\n/);
    const start = Math.max(1, Number(args.startLine) || 1);
    const end = Math.min(lines.length, Number(args.endLine) || lines.length);
    const numbered = lines
      .slice(start - 1, end)
      .map((line, idx) => `${start + idx}: ${line}`)
      .join('\n');
    return numbered.length > MAX_FILE_READ_CHARS
      ? `${numbered.slice(0, MAX_FILE_READ_CHARS)}\n...(truncated)`
      : numbered;
  }

  if (name === 'search_files') {
    const target = resolveWorkspacePath(root, String(args.path || '.'));
    return searchWorkspaceFiles(root, target, String(args.pattern || ''));
  }

  if (!canWrite) {
    return `Error: Tool "${name}" is disabled in read_only permission mode.`;
  }

  if (name === 'write_file') {
    const target = resolveWorkspacePath(root, String(args.path || ''));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const content = String(args.content ?? '');
    fs.writeFileSync(target, content, 'utf8');
    return `Wrote ${content.length} chars to ${path.relative(root, target)}`;
  }

  if (name === 'edit_file') {
    const target = resolveWorkspacePath(root, String(args.path || ''));
    if (!fs.existsSync(target)) {
      return `Error: File not found: ${String(args.path)}`;
    }
    const existing = fs.readFileSync(target, 'utf8');
    const oldText = String(args.oldText ?? '');
    const newText = String(args.newText ?? '');
    if (!oldText || !existing.includes(oldText)) {
      return `Error: oldText was not found verbatim in ${String(args.path)}. Call read_file first to check exact lines.`;
    }
    const updated = existing.replace(oldText, () => newText);
    fs.writeFileSync(target, updated, 'utf8');
    return `Updated ${path.relative(root, target)}`;
  }

  if (name === 'run_command') {
    const cmd = String(args.command || '').trim();
    if (!cmd) return 'Error: empty command';
    return await new Promise<string>((resolve) => {
      const child = exec(
        cmd,
        {
          cwd: root,
          env: buildEnrichedEnv(),
          timeout: 30_000,
          maxBuffer: 2 * 1024 * 1024,
        },
        (err, stdout, stderr) => {
          const combined = [
            stdout ? stdout.trimEnd() : '',
            stderr ? `[stderr]\n${stderr.trimEnd()}` : '',
            err ? `[exit ${err.code ?? 'error'}] ${err.message}` : '[exit 0]',
          ]
            .filter(Boolean)
            .join('\n');
          resolve(
            combined.length > MAX_CMD_OUTPUT_CHARS
              ? `${combined.slice(0, MAX_CMD_OUTPUT_CHARS)}\n...(truncated)`
              : combined
          );
        }
      );
      if (abortSignal) {
        const onAbort = () => child.kill('SIGTERM');
        if (abortSignal.aborted) onAbort();
        else abortSignal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  return `Error: Unknown tool "${name}"`;
}
