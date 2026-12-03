import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

interface MarkdownContentProps {
  content: string;
  className?: string;
}

const CodeBlock: React.FC<{
  language?: string;
  code: string;
}> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard error
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-2xl border border-[var(--cw-border)] bg-[var(--cw-code-bg)]">
      <div className="flex items-center justify-between border-b border-[var(--cw-border)] bg-[var(--cw-card-soft)] px-3.5 py-1.5 text-[11px] text-[var(--cw-text-faint)]">
        <span className="font-mono uppercase tracking-wider">{language || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-[var(--cw-text-muted)] transition hover:bg-[var(--cw-surface-hover)] hover:text-[var(--cw-text)]"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-400">已复制</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="!m-0 overflow-x-auto !border-0 !bg-transparent px-4 py-3 font-mono text-[12px] leading-relaxed text-[var(--cw-text)]">
        <code className="!bg-transparent !p-0">{code}</code>
      </pre>
    </div>
  );
};

export const MarkdownContent: React.FC<MarkdownContentProps> = ({ content, className = '' }) => {
  return (
    <div className={`cw-markdown text-[13.5px] leading-[1.72] text-[var(--cw-text)] ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-5 mb-2.5 text-[18px] font-semibold tracking-tight text-[var(--cw-text)] first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-4.5 mb-2 text-[15.5px] font-semibold tracking-tight text-[var(--cw-text)] first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-4 mb-1.5 text-[14px] font-semibold text-[var(--cw-text)] first:mt-0">
              {children}
            </h3>
          ),
          p: ({ children }) => (
            <p className="my-2.5 leading-[1.72] text-[var(--cw-text)] first:mt-0 last:mb-0">
              {children}
            </p>
          ),
          ul: ({ children }) => (
            <ul className="my-2.5 list-disc space-y-1.5 pl-5 marker:text-[var(--cw-text-faint)]">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-2.5 list-decimal space-y-1.5 pl-5 marker:text-[var(--cw-text-faint)]">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-[1.68]">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-3 rounded-r-xl border-l-[3px] border-sky-400/65 bg-[var(--cw-card-soft)] px-3.5 py-2.5 text-[13px] text-[var(--cw-text-muted)]">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-4 border-t border-[var(--cw-border)]" />,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-sky-400 underline decoration-sky-400/35 underline-offset-2 transition hover:text-sky-300 hover:decoration-sky-300"
            >
              {children}
            </a>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-[var(--cw-text)]">{children}</strong>
          ),
          table: ({ children }) => (
            <div className="my-3.5 overflow-x-auto rounded-2xl border border-[var(--cw-border)] bg-[var(--cw-surface)]/65">
              <table className="w-full border-collapse text-left text-[12.5px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-[var(--cw-border)] bg-[var(--cw-card-soft)] text-[11.5px] font-semibold text-[var(--cw-text-muted)]">
              {children}
            </thead>
          ),
          tbody: ({ children }) => (
            <tbody className="divide-y divide-[var(--cw-border)]">{children}</tbody>
          ),
          tr: ({ children }) => (
            <tr className="transition-colors hover:bg-[var(--cw-surface-hover)]/60">{children}</tr>
          ),
          th: ({ children }) => (
            <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap text-[var(--cw-text-muted)]">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-3.5 py-2.5 align-top leading-relaxed text-[var(--cw-text)]">
              {children}
            </td>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className: codeClassName, children, ...props }) => {
            const match = /language-([\w-]+)/.exec(codeClassName || '');
            const rawText = String(children ?? '').replace(/\n$/, '');
            const isBlock = Boolean(match) || rawText.includes('\n');
            if (isBlock) {
              return <CodeBlock language={match?.[1]} code={rawText} />;
            }
            return (
              <code
                {...props}
                className="rounded-md border border-[var(--cw-border)] bg-[var(--cw-card-soft)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--cw-inline-code)]"
              >
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
