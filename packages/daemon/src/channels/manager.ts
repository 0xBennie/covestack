import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import type {
  Decision,
  RemoteChannelConfig,
  RemoteChannelId,
  ServerWsEvent,
} from '@coveworker/shared';
import { buildEnrichedEnv } from '../config.js';
import { mapChannelRow, type DbHandle } from '../db/database.js';
import { resolveDecisionRecord } from '../orchestrator/decisions.js';
import type { PmoOrchestrator } from '../orchestrator/pmo.js';

const execFileAsync = promisify(execFile);

/**
 * Proxy-aware HTTP JSON POST/GET via curl so macOS system proxy (scutil)
 * automatically applies to Telegram Bot API & Feishu Webhook calls.
 */
async function curlJson<T>(url: string, body?: unknown): Promise<T> {
  const args = ['-sS', '--max-time', '25', '-H', 'Content-Type: application/json'];
  if (body !== undefined) {
    args.push('-X', 'POST', '-d', JSON.stringify(body));
  }
  args.push(url);
  const { stdout } = await execFileAsync('curl', args, {
    env: buildEnrichedEnv(),
    maxBuffer: 4 * 1024 * 1024,
  });
  return JSON.parse(stdout) as T;
}

export class RemoteChannelManager {
  private tgTimer: NodeJS.Timeout | null = null;
  private tgOffset = 0;
  private pollingInFlight = false;

  constructor(
    private readonly db: DbHandle,
    private readonly pmo: PmoOrchestrator,
    private readonly daemonPort: number,
    private readonly broadcast: (event: ServerWsEvent) => void
  ) {}

  listChannels(): RemoteChannelConfig[] {
    const rows = this.db
      .prepare('SELECT * FROM remote_channels ORDER BY id ASC')
      .all() as Record<string, unknown>[];
    return rows.map(mapChannelRow);
  }

  getChannel(id: RemoteChannelId): RemoteChannelConfig | null {
    const row = this.db
      .prepare('SELECT * FROM remote_channels WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapChannelRow(row) : null;
  }

  start(): void {
    const tg = this.getChannel('telegram');
    if (tg?.enabled && tg.config.botToken) {
      this.startTelegramLoop();
    }
  }

  stop(): void {
    if (this.tgTimer) {
      clearInterval(this.tgTimer);
      this.tgTimer = null;
    }
  }

  updateChannel(
    id: RemoteChannelId,
    patch: { enabled?: boolean; config?: RemoteChannelConfig['config'] }
  ): RemoteChannelConfig {
    const prev = this.getChannel(id);
    if (!prev) throw new Error(`Unknown channel: ${id}`);
    const nextEnabled = patch.enabled ?? prev.enabled;
    const nextConfig = { ...prev.config, ...(patch.config || {}) };
    const nextStatus = nextEnabled ? 'connected' : 'disconnected';
    const nextMsg = nextEnabled
      ? id === 'telegram'
        ? nextConfig.botToken
          ? 'Telegram 长连接轮询已启用'
          : '已启用，请填写 Bot Token'
        : nextConfig.webhookUrl
          ? '飞书交互卡片通道已就绪'
          : '已启用，请填写 Webhook URL'
      : '未启用';

    this.db
      .prepare(
        `UPDATE remote_channels SET enabled = ?, status = ?, status_message = ?, config = ?, updated_at = ? WHERE id = ?`
      )
      .run(nextEnabled ? 1 : 0, nextStatus, nextMsg, JSON.stringify(nextConfig), Date.now(), id);

    if (id === 'telegram') {
      this.stop();
      if (nextEnabled && nextConfig.botToken) {
        this.startTelegramLoop();
      }
    }

    const updated = this.getChannel(id)!;
    this.broadcast({ type: 'channel:updated', payload: { channels: this.listChannels() } });
    return updated;
  }

  private setChannelStatus(
    id: RemoteChannelId,
    status: RemoteChannelConfig['status'],
    message: string
  ): void {
    this.db
      .prepare(`UPDATE remote_channels SET status = ?, status_message = ?, updated_at = ? WHERE id = ?`)
      .run(status, message, Date.now(), id);
    this.broadcast({ type: 'channel:updated', payload: { channels: this.listChannels() } });
  }

  async notifyDecision(decision: Decision): Promise<void> {
    const channels = this.listChannels().filter((c) => c.enabled);
    for (const ch of channels) {
      try {
        if (ch.id === 'telegram' && ch.config.botToken && ch.config.chatId) {
          await this.sendTelegramDecision(ch.config.botToken, ch.config.chatId, decision);
        } else if (ch.id === 'feishu' && ch.config.webhookUrl) {
          await this.sendFeishuDecision(ch.config.webhookUrl, decision);
        }
      } catch (err) {
        this.setChannelStatus(
          ch.id,
          'error',
          err instanceof Error ? err.message.slice(0, 120) : '推送失败'
        );
      }
    }
  }

  async sendTestMessage(id: RemoteChannelId): Promise<{ ok: boolean; message: string }> {
    const ch = this.getChannel(id);
    if (!ch) throw new Error(`Unknown channel: ${id}`);

    const sampleDecision: Decision = {
      id: 'dec-test-ping',
      projectId: 'proj-coveworker',
      title: 'CoveWorker 远程拍板通道连通测试',
      summary: '这是一条来自本机 24/7 CoveWorker Daemon 的验证卡片，收到即表示你可以随时远程拍板和给 PMO 发指令。',
      recommendation: 'opt-ok',
      options: [
        { id: 'opt-ok', label: '确认收到', consequence: '验证双向连接正常' },
      ],
      riskType: 'normal',
      status: 'pending',
      createdAt: Date.now(),
    };

    try {
      if (id === 'telegram') {
        if (!ch.config.botToken || !ch.config.chatId) {
          throw new Error('请先填写 Telegram Bot Token 与 Chat ID');
        }
        await this.sendTelegramDecision(ch.config.botToken, ch.config.chatId, sampleDecision);
        this.setChannelStatus('telegram', 'connected', '测试卡片发送成功');
        return { ok: true, message: 'Telegram 测试卡片发送成功' };
      }

      if (!ch.config.webhookUrl) {
        throw new Error('请先填写飞书机器人 Webhook URL');
      }
      await this.sendFeishuDecision(ch.config.webhookUrl, sampleDecision);
      this.setChannelStatus('feishu', 'connected', '飞书卡片发送成功');
      return { ok: true, message: '飞书测试卡片发送成功' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setChannelStatus(id, 'error', msg.slice(0, 140));
      return { ok: false, message: msg };
    }
  }

  private async sendTelegramDecision(
    botToken: string,
    chatId: string,
    decision: Decision
  ): Promise<void> {
    const rec = decision.options.find((o) => o.id === decision.recommendation);
    const text = [
      `🧭 *CoveWorker 待你拍板*`,
      `*${decision.title}*`,
      '',
      decision.summary.slice(0, 1200),
      rec ? `\n💡 *PMO 推荐*：${rec.label}` : '',
      `\n控制台：http://localhost:${this.daemonPort}`,
    ]
      .filter(Boolean)
      .join('\n');

    const res = await curlJson<{ ok: boolean; description?: string }>(
      `https://api.telegram.org/bot${botToken}/sendMessage`,
      {
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ 批准执行', callback_data: `dec:${decision.id}:approved` },
              { text: '🔄 退回修改', callback_data: `dec:${decision.id}:revised` },
              { text: '❌ 驳回', callback_data: `dec:${decision.id}:rejected` },
            ],
          ],
        },
      }
    );
    if (!res.ok) {
      throw new Error(res.description || 'Telegram API error');
    }
  }

  private async sendFeishuDecision(webhookUrl: string, decision: Decision): Promise<void> {
    const rec = decision.options.find((o) => o.id === decision.recommendation);
    const cardPayload = {
      msg_type: 'interactive',
      card: {
        header: {
          template: decision.riskType === 'db_destructive' ? 'red' : 'blue',
          title: { tag: 'plain_text', content: `CoveWorker 待拍板 · ${decision.title}` },
        },
        elements: [
          {
            tag: 'markdown',
            content: `${decision.summary.slice(0, 1400)}${rec ? `\n\n**PMO 推荐**：${rec.label}` : ''}`,
          },
          {
            tag: 'action',
            actions: [
              {
                tag: 'button',
                text: { tag: 'plain_text', content: '批准执行' },
                type: 'primary',
                value: { decisionId: decision.id, status: 'approved' },
              },
              {
                tag: 'button',
                text: { tag: 'plain_text', content: '退回修改' },
                type: 'default',
                value: { decisionId: decision.id, status: 'revised' },
              },
              {
                tag: 'button',
                text: { tag: 'plain_text', content: '打开工作台' },
                url: `http://localhost:${this.daemonPort}`,
                type: 'default',
              },
            ],
          },
        ],
      },
    };
    const res = await curlJson<{ code?: number; msg?: string; StatusCode?: number }>(
      webhookUrl,
      cardPayload
    );
    if ((res.code !== undefined && res.code !== 0) || (res.StatusCode !== undefined && res.StatusCode !== 0)) {
      throw new Error(res.msg || 'Feishu webhook returned error');
    }
  }

  private startTelegramLoop(): void {
    this.tgTimer = setInterval(() => {
      void this.pollTelegramOnce();
    }, 3500);
    this.tgTimer.unref?.();
  }

  private async pollTelegramOnce(): Promise<void> {
    if (this.pollingInFlight) return;
    const tg = this.getChannel('telegram');
    if (!tg?.enabled || !tg.config.botToken) return;

    this.pollingInFlight = true;
    try {
      const data = await curlJson<{
        ok: boolean;
        result?: Array<{
          update_id: number;
          callback_query?: {
            id: string;
            data?: string;
            message?: { chat?: { id: number | string } };
          };
          message?: {
            chat?: { id: number | string };
            text?: string;
          };
        }>;
      }>(`https://api.telegram.org/bot${tg.config.botToken}/getUpdates?offset=${this.tgOffset}&timeout=1`);

      if (!data.ok || !Array.isArray(data.result)) return;

      for (const upd of data.result) {
        this.tgOffset = Math.max(this.tgOffset, upd.update_id + 1);
        if (upd.callback_query?.data?.startsWith('dec:')) {
          const [, decisionId, action] = upd.callback_query.data.split(':');
          if (
            decisionId &&
            (action === 'approved' || action === 'revised' || action === 'rejected')
          ) {
            resolveDecisionRecord(this.db, this.broadcast, decisionId, { status: action });
            await curlJson(`https://api.telegram.org/bot${tg.config.botToken}/answerCallbackQuery`, {
              callback_query_id: upd.callback_query.id,
              text: `已记录拍板：${action}`,
            });
          }
        } else if (upd.message?.text && upd.message.chat?.id) {
          const chatId = String(upd.message.chat.id);
          const text = upd.message.text.trim();
          const proj = this.db
            .prepare('SELECT id FROM projects ORDER BY created_at ASC LIMIT 1')
            .get() as { id: string } | undefined;
          if (!proj) continue;

          if (text.startsWith('/idea ')) {
            const ideaText = text.slice('/idea '.length).trim();
            if (ideaText) {
              const now = Date.now();
              this.db
                .prepare(
                  `INSERT INTO ideas (id, project_id, content, status, created_at, updated_at)
                   VALUES (?, ?, ?, 'inbox', ?, ?)`
                )
                .run(`idea-${randomUUID().slice(0, 8)}`, proj.id, ideaText, now, now);
              this.broadcast({ type: 'idea:updated', payload: { projectId: proj.id } });
              await curlJson(`https://api.telegram.org/bot${tg.config.botToken}/sendMessage`, {
                chat_id: chatId,
                text: `💡 已收入项目灵感表：${ideaText}`,
              });
            }
          } else if (!text.startsWith('/')) {
            const sess = this.db
              .prepare(
                `SELECT id FROM sessions WHERE project_id = ? AND mode = 'pmo_chat' ORDER BY updated_at DESC LIMIT 1`
              )
              .get(proj.id) as { id: string } | undefined;
            if (sess) {
              const result = await this.pmo.handleChat(sess.id, { content: text });
              const reply = result.assistantMessages.map((m) => m.content).join('\n\n') || '已处理';
              await curlJson(`https://api.telegram.org/bot${tg.config.botToken}/sendMessage`, {
                chat_id: chatId,
                text: reply.slice(0, 3500),
              });
            }
          }
        }
      }
    } catch {
      // transient network poll errors ignored quietly
    } finally {
      this.pollingInFlight = false;
    }
  }
}
