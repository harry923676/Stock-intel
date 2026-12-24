import { useEffect, useState } from 'react';
import { ExternalLink, Loader2, Send } from 'lucide-react';
import { formatDateTime } from '../lib/quantEngine';
import type { NewsIntelligenceEvent, TimeZoneCode } from '../types/market';
import { SafeMarkdown } from './ui/Helpers';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
  sources?: Array<{ url: string; title?: string }>;
  checkedAt?: string;
}

const SUGGESTED_PROMPTS = [
  'Which Indian NSE stocks tend to benefit when Brent crude oil falls?',
  'Check the latest verified RBI monetary policy stance and bank impact.',
  'Is HDFC Bank deposit growth and LDR trend improving in recent quarters?',
  'What risks could invalidate a positive defence sector order forecast?',
];

interface AssistantViewProps {
  events: NewsIntelligenceEvent[];
  initialSymbol?: string;
  timeZone: TimeZoneCode;
}

export function AssistantView({ events, initialSymbol = '', timeZone }: AssistantViewProps) {
  const [symbol, setSymbol] = useState(initialSymbol);
  useEffect(() => {
    setSymbol(initialSymbol);
  }, [initialSymbol]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Ask any research question about Indian equities (NSE/BSE), macro indicators, corporate filings, or news verification. Responses search live web sources via Google Search grounding and cite clickable references with timestamps.',
      checkedAt: new Date().toISOString(),
    },
  ]);

  const sendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const resp = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          contextSymbol: symbol || undefined,
          timeZone,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Research request failed.');
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: data.answer,
          sources: data.sources ?? [],
          checkedAt: data.checkedAt,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'error',
          content: err instanceof Error ? err.message : 'Unable to reach research assistant.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-[#F8FAFC]">
            AI Research Assistant
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-[#94A3B8]">
            Grounded market analysis separating verified facts, reasoning, and uncertainties.
          </p>
        </div>
        <select
          aria-label="Stock context for assistant"
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          className="min-h-[40px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC]"
        >
          <option value="">All NSE/BSE &amp; Macro</option>
          {symbol && !events.some((ev) => ev.symbol === symbol) && (
            <option value={symbol}>Focus: {symbol}</option>
          )}
          {events.map((ev) => (
            <option key={ev.symbol} value={ev.symbol}>
              Focus: {ev.symbol}
            </option>
          ))}
        </select>
      </div>

      {/* Quick Prompts */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {SUGGESTED_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => void sendQuestion(prompt)}
            disabled={loading}
            className="text-left p-3 text-xs rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-700 dark:text-slate-300 hover:border-[#3B82F6] transition-colors disabled:opacity-60 cursor-pointer"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Conversation Feed */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] flex flex-col min-h-[380px] overflow-hidden">
        <div className="flex-1 p-4 sm:p-5 space-y-5 overflow-y-auto max-h-[55vh] thin-scroll">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[92%] sm:max-w-[85%] rounded-xl px-4 py-3 ${
                  msg.role === 'user'
                    ? 'bg-[#3B82F6] text-white text-sm'
                    : msg.role === 'error'
                    ? 'border border-red-500/40 bg-red-50 dark:bg-[#EF4444]/10 text-red-700 dark:text-[#EF4444] text-sm'
                    : 'bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#253249]'
                }`}
              >
                {msg.role === 'assistant' ? (
                  <SafeMarkdown text={msg.content} />
                ) : (
                  <p>{msg.content}</p>
                )}

                {msg.sources && msg.sources.length > 0 && (
                  <div className="mt-3 pt-2.5 border-t border-slate-200 dark:border-[#253249]">
                    <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Sources ({msg.sources.length})
                    </p>
                    <ul className="space-y-1">
                      {msg.sources.map((s) => (
                        <li key={s.url}>
                          <a
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-[#3B82F6] hover:underline break-all"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{s.title || s.url}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {msg.checkedAt && (
                  <p className="mt-2 font-mono text-[10px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
                    {formatDateTime(msg.checkedAt, timeZone)}
                  </p>
                )}
              </div>
            </div>
          ))}
          {loading && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-[#94A3B8] px-1">
              <Loader2 className="w-4 h-4 animate-spin text-[#3B82F6]" aria-hidden="true" />
              <span>Searching official and financial news sources...</span>
            </div>
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          className="p-3 sm:p-4 border-t border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#111827] flex items-center gap-2"
        >
          <label htmlFor="assistant-input" className="sr-only">
            Ask a financial research question
          </label>
          <input
            id="assistant-input"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about a stock, policy, filing, or macro catalyst..."
            className="flex-1 min-h-[44px] px-3.5 text-sm rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
          />
          <button
            type="submit"
            disabled={loading || input.trim().length < 3}
            className="min-h-[44px] px-4 inline-flex items-center gap-1.5 text-sm font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 disabled:opacity-50 text-white shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
            <span className="hidden sm:inline">Ask</span>
          </button>
        </form>
      </div>
    </div>
  );
}
