import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Info,
  ShieldAlert,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import {
  SLOT_PORTFOLIO_ANALYST,
  streamPortfolioAnalystTurn,
} from '@/lib/nimi-adapter';
import {
  buildPortfolioReviewMessages,
  buildTradeParseMessages,
  parsePortfolioReviewHighlights,
  parseTradeActivityFromAi,
  SAMPLE_TRADE_NOTE,
} from '@/lib/nimi-analyst';
import { computeActivityTotal, createId, formatCurrency } from '@/lib/portfolio-math';
import type {
  Activity,
  PortfolioReviewHighlight,
  PortfolioSummary,
  TradeActivityDraft,
  WealthfolioWorkspace,
} from '@/lib/types';

interface AiAnalystDrawerProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly workspace: WealthfolioWorkspace;
  readonly summary: PortfolioSummary;
  readonly registerAbortHandler: (abortFn: (() => void) | null) => void;
  readonly onRecordParsedActivity: (activity: Activity) => void;
}

type AnalystMode = 'review' | 'trade';

export function AiAnalystDrawer({
  open,
  onClose,
  workspace,
  summary,
  registerAbortHandler,
  onRecordParsedActivity,
}: AiAnalystDrawerProps) {
  const [mode, setMode] = useState<AnalystMode>('review');
  const [focusPrompt, setFocusPrompt] = useState('');
  const [reviewRawText, setReviewRawText] = useState('');
  const [highlights, setHighlights] = useState<readonly PortfolioReviewHighlight[]>([]);

  const [tradeNote, setTradeNote] = useState('');
  const [tradeRawText, setTradeRawText] = useState('');
  const [parsedDraft, setParsedDraft] = useState<TradeActivityDraft | null>(null);
  const [recordedNotice, setRecordedNotice] = useState<string | null>(null);

  const [streaming, setStreaming] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const cancelInFlight = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  useEffect(() => {
    registerAbortHandler(cancelInFlight);
    return () => {
      cancelInFlight();
      registerAbortHandler(null);
    };
  }, [registerAbortHandler]);

  if (!open) return null;

  const handleRunReview = async () => {
    cancelInFlight();
    setErrorMessage(null);
    setReviewRawText('');
    setHighlights([]);

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);

    const messages = buildPortfolioReviewMessages(workspace, summary, focusPrompt);
    const result = await streamPortfolioAnalystTurn({
      feature: 'AI Portfolio Risk & Rebalance Review',
      messages,
      signal: controller.signal,
      onDelta: (_chunk, fullText) => {
        setReviewRawText(fullText);
      },
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
    }
    setStreaming(false);

    if (result.status === 'completed') {
      setReviewRawText(result.text);
      setHighlights(parsePortfolioReviewHighlights(result.text));
    } else if (result.status === 'connection-required') {
      setErrorMessage(
        'Connect to Nimi PC and choose a model for the portfolio_analyst slot in Nimi Center to run AI analysis.',
      );
    } else if (result.status === 'failed') {
      setErrorMessage(result.message);
    }
  };

  const handleParseTradeNote = async () => {
    if (!tradeNote.trim()) {
      setErrorMessage('Paste a brokerage trade or dividend confirmation note first.');
      return;
    }

    cancelInFlight();
    setErrorMessage(null);
    setRecordedNotice(null);
    setTradeRawText('');
    setParsedDraft(null);

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);

    const messages = buildTradeParseMessages(workspace, tradeNote, summary.asOfDate);
    const result = await streamPortfolioAnalystTurn({
      feature: 'AI Natural-Language Trade Logger',
      messages,
      signal: controller.signal,
      onDelta: (_chunk, fullText) => {
        setTradeRawText(fullText);
      },
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
    }
    setStreaming(false);

    if (result.status === 'completed') {
      setTradeRawText(result.text);
      const draft = parseTradeActivityFromAi(result.text, workspace, summary.asOfDate);
      if (draft) {
        setParsedDraft(draft);
      } else {
        setErrorMessage(
          'Could not extract a valid transaction from the AI response. Try adding ticker, quantity, and price.',
        );
      }
    } else if (result.status === 'connection-required') {
      setErrorMessage(
        'Connect to Nimi PC and choose a model for the portfolio_analyst slot in Nimi Center to parse trades.',
      );
    } else if (result.status === 'failed') {
      setErrorMessage(result.message);
    }
  };

  const handleRecordParsedDraft = () => {
    if (!parsedDraft) return;
    const newActivity: Activity = {
      id: createId('act'),
      accountId: parsedDraft.accountId,
      type: parsedDraft.type,
      date: parsedDraft.date,
      symbol: parsedDraft.symbol,
      name: parsedDraft.name,
      assetClass: parsedDraft.assetClass,
      quantity: parsedDraft.quantity,
      unitPrice: parsedDraft.unitPrice,
      fee: parsedDraft.fee,
      currency: parsedDraft.currency,
      notes: parsedDraft.notes || 'Logged via AI Trade Parser',
    };
    onRecordParsedActivity(newActivity);
    setRecordedNotice(
      `Recorded ${newActivity.type} ${newActivity.quantity} ${newActivity.symbol} (${formatCurrency(computeActivityTotal(newActivity), newActivity.currency)}) into ${parsedDraft.accountName}.`,
    );
    setParsedDraft(null);
    setTradeNote('');
  };

  const narrativeSummary = reviewRawText.replace(/```(?:json)?[\s\S]*?```/gi, '').trim();

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="AI Portfolio Analyst"
    >
      <div
        data-testid="wealthfolio-ai-drawer"
        className="flex h-full w-full max-w-xl flex-col border-l"
        style={{
          backgroundColor: 'var(--wf-surface)',
          borderColor: 'var(--wf-border)',
          boxShadow: 'var(--wf-shadow-overlay)',
        }}
      >
        {/* Drawer Header */}
        <div
          className="flex items-start justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--wf-border)' }}
        >
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4" style={{ color: 'var(--wf-gold)' }} />
              <h2 className="text-base font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
                AI Portfolio Analyst
              </h2>
            </div>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--wf-muted)' }}>
              On-demand Nimi Runtime analysis grounded in your local portfolio data.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5"
            style={{ color: 'var(--wf-muted)' }}
            aria-label="Close AI Portfolio Analyst"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Model Selector Pill (mounted ONLY inside this drawer) */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3"
          style={{
            borderColor: 'var(--wf-border)',
            backgroundColor: 'var(--wf-subtle)',
          }}
        >
          <span className="text-xs font-medium" style={{ color: 'var(--wf-muted)' }}>
            Analyst Model Slot
          </span>
          <nimi-model-pill slot-id={SLOT_PORTFOLIO_ANALYST}></nimi-model-pill>
        </div>

        {/* Mode Switcher */}
        <div className="border-b px-5 py-3" style={{ borderColor: 'var(--wf-border)' }}>
          <div
            className="grid grid-cols-2 gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--wf-subtle)' }}
          >
            <button
              type="button"
              data-testid="wealthfolio-ai-mode-review"
              onClick={() => {
                setMode('review');
                setErrorMessage(null);
              }}
              className="rounded-lg px-3 py-2 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: mode === 'review' ? 'var(--wf-surface-elevated)' : 'transparent',
                color: mode === 'review' ? 'var(--wf-fg)' : 'var(--wf-muted)',
                boxShadow: mode === 'review' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
              }}
            >
              Risk &amp; Rebalance Review
            </button>
            <button
              type="button"
              data-testid="wealthfolio-ai-mode-trade"
              onClick={() => {
                setMode('trade');
                setErrorMessage(null);
              }}
              className="rounded-lg px-3 py-2 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: mode === 'trade' ? 'var(--wf-surface-elevated)' : 'transparent',
                color: mode === 'trade' ? 'var(--wf-fg)' : 'var(--wf-muted)',
                boxShadow: mode === 'trade' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
              }}
            >
              Trade / Dividend Logger
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {errorMessage && (
            <div
              data-testid="wealthfolio-ai-error"
              className="wf-loss-pill flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {mode === 'review' ? (
            <div className="space-y-4">
              <div
                className="rounded-xl p-3.5"
                style={{
                  backgroundColor: 'var(--wf-subtle)',
                  border: '1px solid var(--wf-border)',
                }}
              >
                <div className="font-semibold" style={{ color: 'var(--wf-fg)' }}>
                  Live Portfolio Context Ready
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 tabular-nums" style={{ color: 'var(--wf-muted)' }}>
                  <span>Net Worth: {formatCurrency(summary.netWorth, summary.baseCurrency)}</span>
                  <span>Holdings: {summary.holdings.filter((h) => !h.isCash).length}</span>
                  <span>Dividends YTD: {formatCurrency(summary.dividendsYtd, summary.baseCurrency)}</span>
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                  Optional Focus Question
                </span>
                <input
                  type="text"
                  value={focusPrompt}
                  onChange={(e) => setFocusPrompt(e.target.value)}
                  placeholder="e.g. Where am I most concentrated, and which asset class should I rebalance first?"
                  className="wf-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="wealthfolio-ai-review-btn"
                  disabled={streaming}
                  onClick={() => void handleRunReview()}
                  className="wf-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {streaming ? 'Analyzing Portfolio...' : 'Run Risk & Rebalance Review'}
                </button>
                {streaming && (
                  <button
                    type="button"
                    onClick={cancelInFlight}
                    className="wf-btn-secondary inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-medium"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                )}
              </div>

              {narrativeSummary && (
                <div
                  data-testid="wealthfolio-ai-review-narrative"
                  className="rounded-xl p-4 leading-relaxed whitespace-pre-wrap"
                  style={{
                    backgroundColor: 'var(--wf-surface-elevated)',
                    border: '1px solid var(--wf-border)',
                    color: 'var(--wf-fg)',
                  }}
                >
                  {narrativeSummary}
                </div>
              )}

              {highlights.length > 0 && (
                <div className="space-y-2.5" data-testid="wealthfolio-ai-highlights">
                  <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--wf-muted)' }}>
                    Structured Risk &amp; Rebalance Highlights
                  </div>
                  {highlights.map((item, idx) => {
                    const pillClass =
                      item.severity === 'high'
                        ? 'wf-loss-pill'
                        : item.severity === 'medium'
                          ? 'wf-warn-pill'
                          : 'wf-gain-pill';
                    const Icon =
                      item.severity === 'high'
                        ? ShieldAlert
                        : item.severity === 'medium'
                          ? AlertTriangle
                          : Info;

                    return (
                      <div
                        key={item.title + idx}
                        data-testid="wealthfolio-ai-highlight-card"
                        className="rounded-xl p-3.5"
                        style={{
                          backgroundColor: 'var(--wf-surface-elevated)',
                          border: '1px solid var(--wf-border)',
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--wf-fg)' }}>
                            <Icon className="h-4 w-4 shrink-0" style={{ color: 'var(--wf-gold)' }} />
                            <span>{item.title}</span>
                          </div>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${pillClass}`}>
                            {item.category}
                          </span>
                        </div>
                        <p className="mt-1.5 leading-relaxed" style={{ color: 'var(--wf-muted)' }}>
                          {item.detail}
                        </p>
                        {item.action && (
                          <div
                            className="mt-2 rounded-lg px-2.5 py-1.5 font-medium"
                            style={{ backgroundColor: 'var(--wf-subtle)', color: 'var(--wf-fg)' }}
                          >
                            Next step: {item.action}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                    Paste Brokerage Trade or Dividend Confirmation
                  </span>
                  <button
                    type="button"
                    data-testid="wealthfolio-ai-sample-trade-btn"
                    onClick={() => {
                      setTradeNote(SAMPLE_TRADE_NOTE);
                      setErrorMessage(null);
                      setRecordedNotice(null);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline"
                    style={{ color: 'var(--wf-gold)' }}
                  >
                    <FileText className="h-3 w-3" />
                    Insert sample trade
                  </button>
                </div>
                <textarea
                  rows={4}
                  data-testid="wealthfolio-ai-trade-input"
                  value={tradeNote}
                  onChange={(e) => setTradeNote(e.target.value)}
                  placeholder='e.g. "Bought 12 shares of VTI at $284.50 in Vanguard Taxable Brokerage on 2026-12-10, $0 commission"'
                  className="wf-input w-full rounded-xl p-3 text-xs leading-relaxed"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="wealthfolio-ai-parse-trade-btn"
                  disabled={streaming}
                  onClick={() => void handleParseTradeNote()}
                  className="wf-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {streaming ? 'Parsing Confirmation...' : 'Parse Trade / Dividend'}
                </button>
                {streaming && (
                  <button
                    type="button"
                    onClick={cancelInFlight}
                    className="wf-btn-secondary inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-medium"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                )}
              </div>

              {recordedNotice && (
                <div className="wf-gain-pill flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{recordedNotice}</span>
                </div>
              )}

              {parsedDraft && (
                <div
                  data-testid="wealthfolio-ai-parsed-draft"
                  className="space-y-3 rounded-xl p-4"
                  style={{
                    backgroundColor: 'var(--wf-surface-elevated)',
                    border: '1px solid var(--wf-gold)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold" style={{ color: 'var(--wf-fg)' }}>
                      Parsed Transaction Preview
                    </span>
                    <span className="wf-gain-pill rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase">
                      {parsedDraft.type}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    <div>
                      <dt style={{ color: 'var(--wf-muted)' }}>Symbol / Asset</dt>
                      <dd className="font-semibold" style={{ color: 'var(--wf-fg)' }}>
                        {parsedDraft.symbol} · {parsedDraft.name}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ color: 'var(--wf-muted)' }}>Account</dt>
                      <dd className="font-semibold" style={{ color: 'var(--wf-fg)' }}>
                        {parsedDraft.accountName}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ color: 'var(--wf-muted)' }}>Date</dt>
                      <dd className="tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                        {parsedDraft.date}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ color: 'var(--wf-muted)' }}>Asset Class</dt>
                      <dd style={{ color: 'var(--wf-fg)' }}>{parsedDraft.assetClass}</dd>
                    </div>
                    <div>
                      <dt style={{ color: 'var(--wf-muted)' }}>Quantity × Unit Price</dt>
                      <dd className="tabular-nums font-medium" style={{ color: 'var(--wf-fg)' }}>
                        {parsedDraft.quantity} × {formatCurrency(parsedDraft.unitPrice, parsedDraft.currency)}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ color: 'var(--wf-muted)' }}>Net Total (incl. Fee)</dt>
                      <dd className="tabular-nums font-semibold" style={{ color: 'var(--wf-fg)' }}>
                        {formatCurrency(
                          computeActivityTotal({
                            type: parsedDraft.type,
                            quantity: parsedDraft.quantity,
                            unitPrice: parsedDraft.unitPrice,
                            fee: parsedDraft.fee,
                          }),
                          parsedDraft.currency,
                        )}
                      </dd>
                    </div>
                  </dl>

                  {parsedDraft.notes && (
                    <div className="text-[11px]" style={{ color: 'var(--wf-muted)' }}>
                      Notes: {parsedDraft.notes}
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setParsedDraft(null)}
                      className="wf-btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium"
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      data-testid="wealthfolio-ai-record-trade-btn"
                      onClick={handleRecordParsedDraft}
                      className="wf-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Record Activity
                    </button>
                  </div>
                </div>
              )}

              {!parsedDraft && tradeRawText && streaming && (
                <div
                  className="rounded-xl p-3 font-mono text-[11px] whitespace-pre-wrap"
                  style={{
                    backgroundColor: 'var(--wf-subtle)',
                    color: 'var(--wf-muted)',
                  }}
                >
                  {tradeRawText}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Informational Notice */}
        <div
          className="border-t px-5 py-3 text-[11px]"
          style={{
            borderColor: 'var(--wf-border)',
            backgroundColor: 'var(--wf-subtle)',
            color: 'var(--wf-muted)',
          }}
        >
          AI-generated portfolio insights and parsed entries are for informational use only and do not constitute financial or tax advice. Always review entries before recording.
        </div>
      </div>
    </div>
  );
}
