import React, { useState } from 'react';
import { Check, Copy, Cpu } from 'lucide-react';

interface MarkdownContentProps {
  content: string;
}

type Segment =
  | { kind: 'text'; value: string }
  | { kind: 'code'; lang: string; value: string };

function splitCodeFences(raw: string): Segment[] {
  const segments: Segment[] = [];
  const regex = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', value: raw.slice(lastIndex, match.index) });
    }
    segments.push({
      kind: 'code',
      lang: (match[1] || 'text').toLowerCase(),
      value: match[2].replace(/\n$/, '')
    });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < raw.length) {
    segments.push({ kind: 'text', value: raw.slice(lastIndex) });
  }
  return segments;
}

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-white/[0.08] text-sky-200 font-mono text-[12px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

const CodeBlock: React.FC<{ lang: string; value: string }> = ({ lang, value }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  if (lang === 'xcode-delegate') {
    return (
      <div className="my-2 rounded-xl bg-[#191922] border border-[#258cf4]/30 px-3 py-2 text-[12px]">
        <div className="flex items-center gap-1.5 text-sky-300 font-medium mb-1">
          <Cpu className="w-3.5 h-3.5" />
          <span>Orkestra Şefi Görev Dağıtım Planı</span>
        </div>
        <pre className="font-mono text-[11px] text-zinc-300 overflow-x-auto whitespace-pre-wrap">
          {value}
        </pre>
      </div>
    );
  }

  return (
    <div className="my-2.5 rounded-xl bg-[#0a0a0d] border border-white/[0.08] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-white/[0.03] border-b border-white/[0.06]">
        <span className="text-[10.5px] font-mono uppercase text-zinc-400">{lang || 'code'}</span>
        <button
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white transition-colors"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
        </button>
      </div>
      <pre className="p-3 text-[12px] font-mono leading-relaxed overflow-x-auto text-zinc-200">
        {lang === 'diff'
          ? value.split('\n').map((line, idx) => {
              const cls = line.startsWith('+')
                ? 'text-emerald-300'
                : line.startsWith('-')
                  ? 'text-red-300'
                  : line.startsWith('@@')
                    ? 'text-purple-300'
                    : 'text-zinc-300';
              return (
                <div key={idx} className={cls}>
                  {line}
                </div>
              );
            })
          : value}
      </pre>
    </div>
  );
};

export const MarkdownContent: React.FC<MarkdownContentProps> = ({ content }) => {
  const segments = splitCodeFences(content);

  return (
    <div className="space-y-1.5 text-[13.5px] text-zinc-200 leading-relaxed break-words">
      {segments.map((seg, sIdx) => {
        if (seg.kind === 'code') {
          return <CodeBlock key={sIdx} lang={seg.lang} value={seg.value} />;
        }

        const lines = seg.value.split('\n');
        return (
          <div key={sIdx} className="space-y-1">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={lIdx} className="h-1.5" />;

              if (trimmed.startsWith('### ')) {
                return (
                  <h4 key={lIdx} className="text-[13.5px] font-semibold text-white pt-2">
                    {renderInline(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h3 key={lIdx} className="text-[14.5px] font-semibold text-white pt-2.5">
                    {renderInline(trimmed.slice(3))}
                  </h3>
                );
              }
              if (trimmed.startsWith('# ')) {
                return (
                  <h2 key={lIdx} className="text-[15.5px] font-semibold text-white pt-2.5">
                    {renderInline(trimmed.slice(2))}
                  </h2>
                );
              }
              if (trimmed.startsWith('> ')) {
                return (
                  <blockquote
                    key={lIdx}
                    className="border-l-2 border-[#258cf4]/50 pl-3 py-0.5 text-zinc-300 bg-white/[0.02] rounded-r"
                  >
                    {renderInline(trimmed.slice(2))}
                  </blockquote>
                );
              }
              if (/^[-*]\s+/.test(trimmed)) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pl-1">
                    <span className="text-zinc-500 mt-0.5">•</span>
                    <span className="flex-1">{renderInline(trimmed.replace(/^[-*]\s+/, ''))}</span>
                  </div>
                );
              }
              const numMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
              if (numMatch) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pl-1">
                    <span className="text-zinc-500 font-mono text-[12px] mt-0.5">{numMatch[1]}.</span>
                    <span className="flex-1">{renderInline(numMatch[2])}</span>
                  </div>
                );
              }
              return <p key={lIdx}>{renderInline(line)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
};
