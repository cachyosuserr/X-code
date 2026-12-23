import React, { useState } from 'react';
import { Check, Copy, Cpu, ExternalLink } from 'lucide-react';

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

const INLINE_TOKEN_RE = /(`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\n]+\*)/g;

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(INLINE_TOKEN_RE);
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
    const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      return (
        <button
          key={idx}
          type="button"
          onClick={() => void window.xcodeApi.openExternal(href)}
          title={href}
          className="inline-flex items-center gap-0.5 text-sky-400 hover:text-sky-300 underline underline-offset-2"
        >
          <span>{label}</span>
          <ExternalLink className="w-3 h-3 inline shrink-0" />
        </button>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
      return (
        <del key={idx} className="text-zinc-500">
          {part.slice(2, -2)}
        </del>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic text-zinc-100">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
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

function renderTextSegment(value: string): React.ReactNode[] {
  const lines = value.split('\n');
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Markdown table block
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      nodes.push(
        <div key={`tbl-${i}`} className="my-2 overflow-x-auto rounded-lg border border-white/[0.08]">
          <table className="w-full border-collapse text-[12px] text-left">
            <thead className="bg-white/[0.04] text-zinc-200">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-3 py-1.5 border-b border-white/[0.08] font-semibold">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-white/[0.02]">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-1.5 text-zinc-300">
                      {renderInline(row[cIdx] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (!trimmed) {
      nodes.push(<div key={i} className="h-1.5" />);
    } else if (/^[-*_]{3,}$/.test(trimmed)) {
      nodes.push(<hr key={i} className="my-2 border-white/[0.08]" />);
    } else if (trimmed.startsWith('### ')) {
      nodes.push(
        <h4 key={i} className="text-[13.5px] font-semibold text-white pt-2">
          {renderInline(trimmed.slice(4))}
        </h4>
      );
    } else if (trimmed.startsWith('## ')) {
      nodes.push(
        <h3 key={i} className="text-[14.5px] font-semibold text-white pt-2.5">
          {renderInline(trimmed.slice(3))}
        </h3>
      );
    } else if (trimmed.startsWith('# ')) {
      nodes.push(
        <h2 key={i} className="text-[15.5px] font-semibold text-white pt-2.5">
          {renderInline(trimmed.slice(2))}
        </h2>
      );
    } else if (trimmed.startsWith('> ')) {
      nodes.push(
        <blockquote
          key={i}
          className="border-l-2 border-[#258cf4]/50 pl-3 py-0.5 text-zinc-300 bg-white/[0.02] rounded-r"
        >
          {renderInline(trimmed.slice(2))}
        </blockquote>
      );
    } else if (/^[-*]\s+/.test(trimmed)) {
      nodes.push(
        <div key={i} className="flex items-start gap-2 pl-1">
          <span className="text-zinc-500 mt-0.5">•</span>
          <span className="flex-1">{renderInline(trimmed.replace(/^[-*]\s+/, ''))}</span>
        </div>
      );
    } else {
      const numMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
      if (numMatch) {
        nodes.push(
          <div key={i} className="flex items-start gap-2 pl-1">
            <span className="text-zinc-500 font-mono text-[12px] mt-0.5">{numMatch[1]}.</span>
            <span className="flex-1">{renderInline(numMatch[2])}</span>
          </div>
        );
      } else {
        nodes.push(<p key={i}>{renderInline(line)}</p>);
      }
    }
    i++;
  }

  return nodes;
}

export const MarkdownContent: React.FC<MarkdownContentProps> = ({ content }) => {
  const segments = splitCodeFences(content);

  return (
    <div className="space-y-1.5 text-[13.5px] text-zinc-200 leading-relaxed break-words">
      {segments.map((seg, sIdx) => {
        if (seg.kind === 'code') {
          return <CodeBlock key={sIdx} lang={seg.lang} value={seg.value} />;
        }
        return (
          <div key={sIdx} className="space-y-1">
            {renderTextSegment(seg.value)}
          </div>
        );
      })}
    </div>
  );
};
