import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { GeneratedFile } from '../types/workflow';
import { downloadSingleFile } from '../lib/zipExport';

interface CodeViewerProps {
  title?: string;
  subtitle?: string;
  code: string;
  language: 'yaml' | 'bash' | 'json' | 'markdown' | 'text';
  fileForDownload?: GeneratedFile;
  maxHeightClass?: string;
  showLineNumbers?: boolean;
  compact?: boolean;
}

function renderYamlLine(line: string): React.ReactNode {
  const commentIdx = line.indexOf('#');
  if (commentIdx !== -1 && line.trimStart().startsWith('#')) {
    return <span className="text-slate-500">{line}</span>;
  }

  const keyMatch = line.match(/^(\s*)(-\s+)?([A-Za-z0-9_.-]+)(:)(\s*)(.*)$/);
  if (keyMatch) {
    const [, indent, dash, key, colon, space, rest] = keyMatch;
    return (
      <>
        {indent}
        {dash && <span className="text-slate-400">{dash}</span>}
        <span className="text-sky-300">{key}</span>
        <span className="text-slate-500">{colon}</span>
        {space}
        {renderYamlValue(rest)}
      </>
    );
  }

  const listMatch = line.match(/^(\s*)(-\s+)(.*)$/);
  if (listMatch) {
    const [, indent, dash, rest] = listMatch;
    return (
      <>
        {indent}
        <span className="text-slate-400">{dash}</span>
        {renderYamlValue(rest)}
      </>
    );
  }

  return renderYamlValue(line);
}

function renderYamlValue(value: string): React.ReactNode {
  if (!value) return null;
  if (value.startsWith('"') || value.startsWith("'")) {
    return <span className="text-emerald-300">{value}</span>;
  }
  if (value.includes('${{')) {
    return <span className="text-amber-300">{value}</span>;
  }
  if (value === 'true' || value === 'false') {
    return <span className="text-violet-300">{value}</span>;
  }
  if (/^\d+(\.\d+)?$/.test(value.trim())) {
    return <span className="text-amber-300">{value}</span>;
  }
  return <span className="text-slate-200">{value}</span>;
}

function renderBashLine(line: string): React.ReactNode {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('#')) {
    return <span className="text-slate-500">{line}</span>;
  }
  // Highlight common command prefixes and flags cleanly
  const tokens = line.split(/(\s+)/);
  return tokens.map((tok, i) => {
    if (tok === 'ffmpeg' || tok === 'ffprobe' || tok === 'jq' || tok === 'zip' || tok === 'awk' || tok === 'curl' || tok === 'yt-dlp') {
      return (
        <span key={i} className="text-sky-300 font-medium">
          {tok}
        </span>
      );
    }
    if (/^(case|esac|if|then|elif|else|fi|for|in|do|done|local|return|exit|set)$/.test(tok)) {
      return (
        <span key={i} className="text-violet-300">
          {tok}
        </span>
      );
    }
    if (tok.startsWith('"') || tok.endsWith('"') || tok.startsWith("'")) {
      return (
        <span key={i} className="text-emerald-300">
          {tok}
        </span>
      );
    }
    if (/^-[a-zA-Z0-9:_-]+$/.test(tok)) {
      return (
        <span key={i} className="text-amber-300">
          {tok}
        </span>
      );
    }
    if (tok.includes('$')) {
      return (
        <span key={i} className="text-cyan-200">
          {tok}
        </span>
      );
    }
    return tok;
  });
}

function renderJsonLine(line: string): React.ReactNode {
  const match = line.match(/^(\s*)(".*?")(\s*:\s*)(.*)$/);
  if (!match) {
    return <span className="text-slate-300">{line}</span>;
  }
  const [, indent, key, sep, val] = match;
  let valClass = 'text-slate-300';
  if (val.startsWith('"')) valClass = 'text-emerald-300';
  else if (val.startsWith('true') || val.startsWith('false')) valClass = 'text-violet-300';
  else if (/^-?\d/.test(val)) valClass = 'text-amber-300';
  return (
    <>
      {indent}
      <span className="text-sky-300">{key}</span>
      <span className="text-slate-500">{sep}</span>
      <span className={valClass}>{val}</span>
    </>
  );
}

function renderMarkdownLine(line: string): React.ReactNode {
  if (line.startsWith('#')) {
    return <span className="text-sky-300 font-semibold">{line}</span>;
  }
  if (line.startsWith('|')) {
    return <span className="text-slate-300">{line}</span>;
  }
  if (line.trimStart().startsWith('- ')) {
    return <span className="text-emerald-200">{line}</span>;
  }
  if (line.startsWith('```')) {
    return <span className="text-violet-300">{line}</span>;
  }
  return <span className="text-slate-200">{line}</span>;
}

export function CodeViewer({
  title,
  subtitle,
  code,
  language,
  fileForDownload,
  maxHeightClass = 'max-h-[600px]',
  showLineNumbers = true,
  compact = false,
}: CodeViewerProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored in restricted clipboard contexts
    }
  };

  const lines = code.split('\n');

  const renderLine = (line: string) => {
    if (language === 'yaml') return renderYamlLine(line);
    if (language === 'bash') return renderBashLine(line);
    if (language === 'json') return renderJsonLine(line);
    if (language === 'markdown') return renderMarkdownLine(line);
    return <span className="text-slate-200">{line}</span>;
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950 overflow-hidden">
      {(title || fileForDownload) && (
        <div className="flex items-center justify-between gap-4 px-4 py-2.5 bg-slate-900 border-b border-slate-800">
          <div className="min-w-0 flex items-center gap-2.5">
            {title && (
              <span className="font-mono text-xs font-medium text-slate-100 truncate">
                {title}
              </span>
            )}
            {subtitle && (
              <>
                <span className="text-slate-600 text-xs" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs text-slate-400 truncate hidden sm:inline">
                  {subtitle}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-200 hover:text-white hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              aria-label="Copy code to clipboard"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
            {fileForDownload && (
              <button
                type="button"
                onClick={() => downloadSingleFile(fileForDownload)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-200 hover:text-white hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
                aria-label="Download this file"
              >
                <Download className="w-3.5 h-3.5" />
                <span>File</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className={`overflow-auto code-scroll ${maxHeightClass}`}>
        <pre
          className={`font-mono leading-relaxed ${
            compact ? 'text-[11.5px] p-3.5' : 'text-[12.5px] p-4'
          } m-0`}
        >
          <code>
            {lines.map((line, index) => (
              <div key={index} className="flex min-w-max hover:bg-slate-900/60">
                {showLineNumbers && (
                  <span className="select-none w-10 pr-4 text-right text-slate-600 tabular-nums shrink-0">
                    {index + 1}
                  </span>
                )}
                <span className="whitespace-pre pr-4">{renderLine(line)}</span>
              </div>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}
