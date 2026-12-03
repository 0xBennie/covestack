import React from 'react';
import { Activity, Cpu } from 'lucide-react';
import { useCoveStore } from '../store/useCoveStore';

export const BottomQuotaBar: React.FC = () => {
  const { quotas, workers, daemonOnline, setActiveNav } = useCoveStore();

  const activeWorkers = workers.reduce((sum, w) => sum + w.activeRunCount, 0);
  const visibleQuotas = quotas.filter((q) => q.engineType !== 'mock').slice(0, 4);

  return (
    <footer
      onClick={() => setActiveNav('engines')}
      title="点击查看所有引擎健康与额度降级策略"
      className="flex h-7 shrink-0 cursor-pointer items-center justify-between border-t border-[var(--cw-border)] bg-[var(--cw-sidebar)] px-4 text-[11px] text-[var(--cw-text-muted)] backdrop-blur-md transition hover:text-[var(--cw-text)]"
    >
      <div className="flex items-center gap-4 overflow-x-auto">
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <Cpu className="h-3 w-3 text-[var(--cw-text-faint)]" />
          <span>额度窗</span>
        </span>
        {visibleQuotas.map((q) => {
          const warn = q.window3hPercent >= 80 || q.status === 'rate_limited';
          const statusDot =
            q.status === 'ok'
              ? 'bg-emerald-400'
              : q.status === 'rate_limited'
                ? 'bg-amber-400'
                : q.status === 'broken'
                  ? 'bg-rose-400'
                  : 'bg-slate-500/60';
          return (
            <span
              key={q.engineId}
              className={`flex items-center gap-1.5 whitespace-nowrap ${
                warn ? 'text-amber-400' : ''
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
              <span className="font-medium">{q.engineName.split(' ')[0]}</span>
              <span className="tabular-nums opacity-80">
                {q.window3hPercent}% 3h · {q.window7dPercent}% 7d
              </span>
            </span>
          );
        })}
      </div>

      <div className="flex items-center gap-3 whitespace-nowrap">
        <span className="flex items-center gap-1.5">
          <Activity className="h-3 w-3 text-emerald-400" />
          <span>{activeWorkers > 0 ? `正在协同 ${activeWorkers} 项` : 'Worker 待命中'}</span>
        </span>
        <span className="opacity-60">·</span>
        <span>{daemonOnline ? 'Daemon 24/7 在线' : '离线重连中'}</span>
      </div>
    </footer>
  );
};
