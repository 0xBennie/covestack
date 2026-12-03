import fs from 'node:fs';
import path from 'node:path';
import {
  detectRateLimitMessage,
  resolveBinary,
  runQuickProbe,
  spawnLineBuffered,
  type AdapterHealthResult,
  type AdapterRunOptions,
  type CliAdapter,
} from './base.js';

const AGY_FALLBACK_BINARIES = [
  '/Applications/Gemini.app/Contents/Helpers/agy',
  '/Applications/Antigravity.app/Contents/Helpers/agy',
];

const AGY_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const AGY_MODEL_EFFORT_SUFFIX_RE = /^(.*)-(low|medium|high|xhigh|max)$/i;

function isAgyBinary(bin: string): boolean {
  return path.basename(bin).toLowerCase() === 'agy';
}

export class GeminiAdapter implements CliAdapter {
  type = 'gemini' as const;
  private ensuredAgyMcpUrls = new Set<string>();

  private async ensureAgyHttpMcp(bin: string, mcpHttpUrl: string, envVars?: Record<string, string>): Promise<void> {
    let baseUrl = mcpHttpUrl;
    try {
      const parsed = new URL(mcpHttpUrl);
      baseUrl = `${parsed.origin}${parsed.pathname}`;
    } catch {
      return;
    }
    if (this.ensuredAgyMcpUrls.has(baseUrl)) return;
    this.ensuredAgyMcpUrls.add(baseUrl);
    try {
      await runQuickProbe(bin, ['mcp', 'add', '-t', 'http', 'coveworker', baseUrl], envVars, 3000);
    } catch {
      // Non-fatal if agy rejects duplicate or sandbox forbids config write
    }
  }

  private resolveGeminiOrAgy(engine: AdapterRunOptions['engine']): { bin: string | null; label: string } {
    const preferred = engine.binaryPath || 'agy';
    const primary = resolveBinary(preferred, engine.envVars);
    if (primary) return { bin: primary, label: isAgyBinary(primary) ? 'agy' : preferred };

    const agyOnPath = resolveBinary('agy', engine.envVars);
    if (agyOnPath) return { bin: agyOnPath, label: 'agy' };

    for (const appBin of AGY_FALLBACK_BINARIES) {
      if (fs.existsSync(appBin)) {
        return { bin: appBin, label: 'agy' };
      }
    }

    const geminiOnPath = resolveBinary('gemini', engine.envVars);
    if (geminiOnPath) return { bin: geminiOnPath, label: 'gemini' };

    return { bin: null, label: preferred };
  }

  async checkHealth(engine: AdapterRunOptions['engine']): Promise<AdapterHealthResult> {
    const { bin, label } = this.resolveGeminiOrAgy(engine);
    if (!bin) {
      return {
        status: 'missing',
        binaryPath: engine.binaryPath || 'agy',
        message: '未检测到 Antigravity / Gemini CLI',
        fixHint: '请安装 Gemini / Antigravity 桌面端或在设置中指向 agy 可执行路径',
      };
    }

    const probe = await runQuickProbe(bin, ['--version'], engine.envVars);
    if (probe.exitCode !== 0) {
      return {
        status: 'broken',
        binaryPath: bin,
        message: (probe.stderr || probe.errorMessage || 'CLI 探活失败').slice(0, 180),
        fixHint: `运行 ${label} --version 检查环境`,
      };
    }

    return {
      status: 'ok',
      binaryPath: bin,
      version: probe.stdout.trim().split('\n')[0] || 'ok',
      message: isAgyBinary(bin) ? 'Antigravity / Gemini CLI (agy) 已就绪' : `${label} CLI 已就绪`,
    };
  }

  private async runAttempt(
    bin: string,
    useAgy: boolean,
    options: AdapterRunOptions,
    resumeSessionId: string | null | undefined
  ): Promise<{
    code: number;
    accumulated: string;
    resultError: string;
    stderrLines: string[];
  }> {
    const fullPrompt =
      options.systemPrompt && !(useAgy && resumeSessionId)
        ? `[角色规范]\n${options.systemPrompt}\n\n[任务]\n${options.prompt}`
        : options.prompt;

    const args: string[] = ['-p', fullPrompt, '--output-format', 'stream-json'];
    let model = options.model || options.engine.defaultModel;
    const effort = (options.effort || options.engine.defaultEffort || '').toLowerCase();

    let appendEffortFlag = false;
    if (useAgy && model && model !== 'default') {
      const suffixMatch = model.match(AGY_MODEL_EFFORT_SUFFIX_RE);
      if (suffixMatch) {
        const [, baseModel, suffixEffort] = suffixMatch;
        if (effort && AGY_EFFORTS.has(effort) && effort !== suffixEffort.toLowerCase()) {
          const swappedModel = `${baseModel}-${effort}`;
          if (options.engine.availableModels.includes(swappedModel)) {
            model = swappedModel;
          }
        }
      } else if (effort && AGY_EFFORTS.has(effort)) {
        appendEffortFlag = true;
      }
    }

    if (model && model !== 'default') {
      args.push('--model', model);
    }

    if (useAgy) {
      if (options.cwd) {
        args.push('--add-dir', options.cwd);
      }
      if (appendEffortFlag) {
        args.push('--effort', effort);
      }

      const isReadOnly =
        options.permission === 'read_only' || options.permissionPreset === 'read_only';
      if (isReadOnly) {
        // agy --mode plan triggers /plan implementation_plan flow and denies read commands in headless mode;
        // use --mode auto with explicit write-tool deny rules and read/MCP allow rules instead.
        args.push('--mode', 'auto');
      } else {
        args.push('--mode', 'auto', '--dangerously-skip-permissions');
      }

      if (resumeSessionId) {
        args.push('--conversation', resumeSessionId);
      }

      if (options.mcpHttpUrl) {
        await this.ensureAgyHttpMcp(bin, options.mcpHttpUrl, options.engine.envVars);
      }

      const allowRules: string[] = [
        ...(options.mcpHttpUrl ? ['mcp(coveworker/*)', 'mcp(coveworker)'] : []),
        ...(isReadOnly
          ? [
              'command(rg *)',
              'command(grep *)',
              'command(find *)',
              'command(ls*)',
              'command(pwd)',
              'command(cat *)',
              'command(head *)',
              'command(tail *)',
              'command(sed *)',
              'command(wc *)',
              'command(tree*)',
              'command(git status*)',
              'command(git diff*)',
              'command(git log*)',
              'command(git show*)',
              'command(git branch*)',
              'command(git rev-parse*)',
            ]
          : []),
      ];
      const denyRules: string[] = isReadOnly
        ? [
            'write_to_file',
            'replace_file_content',
            'multi_replace_file_content',
            'write_file',
            'edit_file',
          ]
        : [];
      if (allowRules.length > 0 || denyRules.length > 0) {
        args.push(
          '--settings',
          JSON.stringify({
            permissions: {
              ...(allowRules.length > 0 ? { allow: allowRules } : {}),
              ...(denyRules.length > 0 ? { deny: denyRules } : {}),
            },
          })
        );
      }
    }

    let accumulated = '';
    let resultError = '';
    const stderrLines: string[] = [];
    const seenTraceSteps = new Set<string>();

    const code = await spawnLineBuffered({
      binary: bin,
      args,
      cwd: options.cwd,
      extraEnv: { ...(options.mcpEnv || {}), ...(options.engine.envVars || {}) },
      abortSignal: options.abortSignal,
      onStdoutLine: (line) => {
        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          if (typeof parsed.session_id === 'string') {
            options.onEvent({ type: 'session_id', sessionId: parsed.session_id });
          } else if (typeof parsed.conversation_id === 'string') {
            options.onEvent({ type: 'session_id', sessionId: parsed.conversation_id });
          }

          if (parsed.event === 'init') {
            options.onEvent({
              type: 'trace_step',
              kind: 'thinking',
              label: 'Antigravity 会话已连接',
            });
          } else if (parsed.event === 'step_update' && parsed.step_update && typeof parsed.step_update === 'object') {
            const su = parsed.step_update as Record<string, unknown>;
            const stepType = String(su.step_type || '');
            const stepIdx = String(su.step_index ?? '');
            const state = String(su.state || '');

            if (stepType === 'agent_response' && typeof su.text_delta === 'string' && su.text_delta) {
              accumulated += su.text_delta;
              options.onEvent({ type: 'text_delta', delta: su.text_delta });
            } else if (stepType === 'thought' || stepType === 'thinking') {
              const key = `thought-${stepIdx}`;
              if (!seenTraceSteps.has(key)) {
                seenTraceSteps.add(key);
                options.onEvent({
                  type: 'trace_step',
                  kind: 'thinking',
                  label: '正在深度思考',
                });
              }
            } else if (stepType && stepType !== 'user_input' && stepType !== 'agent_response') {
              const key = `${stepType}-${stepIdx}`;
              if (!seenTraceSteps.has(key) && (state === 'RUNNING' || state === 'DONE')) {
                seenTraceSteps.add(key);
                const toolName = typeof su.tool_name === 'string' && su.tool_name ? su.tool_name : stepType;
                const toolInfo =
                  su.tool_info && typeof su.tool_info === 'object'
                    ? (su.tool_info as Record<string, unknown>)
                    : null;
                const toolParams =
                  toolInfo?.parameters && typeof toolInfo.parameters === 'object'
                    ? (toolInfo.parameters as Record<string, unknown>)
                    : null;
                const detailCandidate =
                  (typeof toolParams?.CommandLine === 'string' && toolParams.CommandLine) ||
                  (typeof toolParams?.ServerName === 'string' && typeof toolParams?.ToolName === 'string'
                    ? `${toolParams.ServerName}/${toolParams.ToolName}`
                    : '') ||
                  (typeof toolParams?.Path === 'string' && toolParams.Path) ||
                  (typeof toolParams?.TargetFile === 'string' && toolParams.TargetFile) ||
                  (typeof toolParams?.AbsolutePath === 'string' && toolParams.AbsolutePath) ||
                  (typeof toolParams?.Url === 'string' && toolParams.Url) ||
                  (typeof toolParams?.Query === 'string' && toolParams.Query) ||
                  (typeof toolInfo?.command === 'string' && toolInfo.command) ||
                  (typeof su.file_path === 'string' && su.file_path) ||
                  (typeof su.path === 'string' && su.path) ||
                  (typeof su.command === 'string' && su.command) ||
                  (typeof su.mcp_tool_name === 'string' && su.mcp_tool_name) ||
                  (typeof su.title === 'string' && su.title) ||
                  (typeof su.summary === 'string' && su.summary) ||
                  '';
                const cleanDetail = detailCandidate
                  ? detailCandidate.replace(options.cwd + '/', '').replace(/\s+/g, ' ').trim().slice(0, 140)
                  : undefined;
                const friendlyLabel =
                  toolName === 'read_file'
                    ? '读取文件'
                    : toolName === 'call_mcp_tool'
                      ? '调用 MCP'
                      : toolName === 'run_command'
                        ? '运行命令'
                        : toolName === stepType
                          ? `执行 ${stepType}`
                          : `调用 ${toolName}`;
                options.onEvent({
                  type: 'trace_step',
                  kind: 'tool',
                  label: friendlyLabel,
                  detail: cleanDetail,
                });
              }
            }
          } else if (parsed.event === 'result' && parsed.result && typeof parsed.result === 'object') {
            const res = parsed.result as Record<string, unknown>;
            if (typeof res.conversation_id === 'string') {
              options.onEvent({ type: 'session_id', sessionId: res.conversation_id });
            }
            if (res.usage && typeof res.usage === 'object') {
              const u = res.usage as Record<string, unknown>;
              const rawInput = Number(u.input_tokens ?? 0);
              const cachedInput = Number(u.cache_read_tokens ?? 0);
              options.onEvent({
                type: 'usage',
                inputTokens: Math.max(0, rawInput - cachedInput),
                outputTokens: Number(u.output_tokens ?? 0),
              });
            }
            if (!accumulated && typeof res.response === 'string' && res.response) {
              accumulated = res.response;
              options.onEvent({ type: 'text_delta', delta: res.response });
            }
            if (!accumulated && Array.isArray(res.denied_actions) && res.denied_actions.length > 0) {
              const names = res.denied_actions
                .map((d) => (d && typeof d === 'object' ? String((d as Record<string, unknown>).action || '') : ''))
                .filter(Boolean)
                .join(', ');
              resultError = `无头模式权限被拒 (${names || 'tool'})，请检查引擎权限设置。`;
            }
            if (res.status === 'ERROR' || res.is_error === true) {
              const errMsg = typeof res.error === 'string' ? res.error : typeof res.response === 'string' ? res.response : '';
              if (errMsg) resultError = errMsg;
            }
          } else if (typeof parsed.content === 'string') {
            accumulated += parsed.content;
            options.onEvent({ type: 'text_delta', delta: parsed.content });
          } else if (typeof parsed.text === 'string') {
            accumulated += parsed.text;
            options.onEvent({ type: 'text_delta', delta: parsed.text });
          }
        } catch {
          accumulated += (accumulated ? '\n' : '') + line;
          options.onEvent({ type: 'text_delta', delta: line + '\n' });
        }
      },
      onStderrLine: (line) => {
        stderrLines.push(line);
        const rl = detectRateLimitMessage(line);
        if (rl.matched) {
          options.onEvent({ type: 'rate_limit', message: line, cooldownMs: rl.cooldownMs });
        }
      },
    });

    return { code, accumulated, resultError, stderrLines };
  }

  async run(options: AdapterRunOptions): Promise<string> {
    const { bin } = this.resolveGeminiOrAgy(options.engine);
    if (!bin) {
      throw new Error('Antigravity / Gemini CLI 未安装');
    }

    const useAgy = isAgyBinary(bin);
    let attempt = await this.runAttempt(bin, useAgy, options, options.resumeSessionId);
    const combinedErr = `${attempt.resultError}\n${attempt.stderrLines.join('\n')}`;

    if (
      options.resumeSessionId &&
      !options.abortSignal?.aborted &&
      !attempt.accumulated &&
      /(conversation .* not found|session .* not found|context canceled)/i.test(combinedErr)
    ) {
      options.onEvent({
        type: 'trace_step',
        kind: 'warning',
        label: '原对话线程已过期或属于其他引擎，自动开启新对话',
      });
      attempt = await this.runAttempt(bin, useAgy, options, null);
    }

    if ((attempt.code !== 0 || attempt.resultError) && !attempt.accumulated) {
      throw new Error(
        attempt.resultError || attempt.stderrLines.join('\n') || `Antigravity CLI exited with code ${attempt.code}`
      );
    }

    options.onEvent({ type: 'done', finalText: attempt.accumulated });
    return attempt.accumulated;
  }
}
