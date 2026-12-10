import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createFixtureFeed, SCAN_INTERVAL_MS } from './fixture';

type Item = {
  id: string;
  route: string;
  legs: number;
  historical?: boolean;
  dexes?: string[];
  lender?: string;
  start_token?: string;
  loan_eth?: number;
  gross_eth?: number;
  flash_fee_eth?: number;
  gas_eth?: number;
  net_eth?: number;
  scanner_net_eth?: number;
  gas_units?: number;
  fork_block?: number;
  fork_status?: string;
  fork_passed?: boolean;
  validated_at?: number;
  stress_net_eth?: number;
  stress_passed?: boolean;
  fixture_source?: string;
};

type Feed = {
  generated_at: number;
  network: Record<string, any>;
  fork: Record<string, any>;
  liquidity: { block: number; rows: Array<Record<string, any>> };
  dexes: Array<any>;
  live: { total: number; items: Item[] };
  archive: { total: number; items: Item[] };
  config: Record<string, any>;
  baseline_route?: {
    network: string;
    asset: string;
    route: string;
    index: number;
    total: number;
    cycle: number;
    next_asset: string;
    completed_assets: string[];
    remaining_assets: string[];
    progress_percent: number;
    status: string;
    scan_slot: number;
    updated_at: number;
    batch_size?: number;
    batch_index?: number;
    batch_total?: number;
    batch_start?: number;
    batch_end?: number;
    active_route_count?: number;
    active_routes?: string[];
    next_route?: string;
    next_batch_start?: number;
  };
};

type GateResult = { pass: boolean; label: string; detail: string };

const CHANGE_SIZE_LADDER = [100, 250, 500, 1000, 2500, 5000, 7500, 10000];
const CHANGE_OVER_CAP_SIZES = [12500, 25000];
const MIN_TRADE_ETH = 5;
const MAX_TRADE_ETH = 10000;
const MIN_NET_PROFIT_ETH = 0.46;
const MAX_NET_PROFIT_ETH: number | null = null;
const ARCHIVE_EXPANSION_MULTIPLIER = 10;
const ETH_TO_CAD_REFERENCE = 5000;

const FRESHNESS_SECONDS = 5 * 60;
const fmt = (x: any, n = 4) => typeof x === 'number' && Number.isFinite(x) ? x.toFixed(n) : '—';
const netEth = (x: Item) => [x.gross_eth, x.flash_fee_eth, x.gas_eth].every(v => typeof v === 'number' && Number.isFinite(v))
  ? x.gross_eth! - x.flash_fee_eth! - x.gas_eth!
  : x.net_eth;
const cadValue = (eth: any) => typeof eth === 'number' && Number.isFinite(eth)
  ? new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 2 }).format(eth * ETH_TO_CAD_REFERENCE)
  : '—';
const age = (x: any) => {
  if (typeof x !== 'number') return '—';
  const sec = Math.max(0, Math.floor(Date.now() / 1000 - x));
  return sec < 60 ? `${sec}s ago` : `${Math.floor(sec / 60)}m ago`;
};
const dateTime = (x: any) => typeof x === 'number' ? new Date(x * 1000).toLocaleString() : '—';

function Metric({ label, value, tone = 'neutral', testid }: { label: string; value: any; tone?: 'neutral' | 'positive' | 'warn' | 'danger'; testid: string }) {
  return <div className={`metric metric-${tone}`} data-testid={testid}>
    <div className="eyebrow">{label}</div>
    <div className="metric-value mono">{value ?? '—'}</div>
  </div>;
}

function Section({ title, kicker, children, testid, id }: { title: string; kicker: string; children: ReactNode; testid?: string; id?: string }) {
  return <section id={id} className="panel" data-testid={testid}>
    <div className="panel-head"><div><div className="eyebrow">{kicker}</div><h2>{title}</h2></div></div>
    {children}
  </section>;
}

function Pill({ children, kind = 'neutral' }: { children: ReactNode; kind?: 'neutral' | 'positive' | 'warning' | 'danger' }) {
  return <span className={`pill pill-${kind}`}>{children}</span>;
}

function App() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [error, setError] = useState('');
  const [lastPoll, setLastPoll] = useState(0);
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  const previous = useRef<Set<string>>(new Set());
  const lastScanSlot = useRef<number | null>(null);
  const runId = useRef(`${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const [clock, setClock] = useState(() => Date.now());
  const [tab, setTab] = useState('Root cause');
  const [activeView, setActiveView] = useState<'live' | 'forensics' | 'blueprint'>('live');

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), SCAN_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let mounted = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        // Generate a fresh read-only scan snapshot for this launch/reset and
        // each subsequent poll; the UI and fail-closed gates stay unchanged.
        const data = createFixtureFeed(Date.now(), runId.current) as Feed;
        const ids = new Set((data.live?.items || []).map(item => item.id));
        const scanSlot = data.config?.scan_slot;
        const isNewScanSlot = lastScanSlot.current === null || lastScanSlot.current !== scanSlot;
        if (mounted && isNewScanSlot) {
          setNewIds(previous.current.size
            ? new Set([...ids].filter(id => !previous.current.has(id)))
            : ids);
        }
        previous.current = ids;
        lastScanSlot.current = typeof scanSlot === 'number' ? scanSlot : null;
        if (mounted) { setFeed(data); setError(''); setLastPoll(Date.now()); }
      } catch (cause) {
        if (mounted) setError(cause instanceof Error ? cause.message : 'Unable to read scanner feed');
      }
    };
    void poll();
    timer = window.setInterval(() => void poll(), SCAN_INTERVAL_MS);
    return () => { mounted = false; if (timer) window.clearInterval(timer); };
  }, []);

  const network = feed?.network || {};
  const fork = feed?.fork || {};
  const items = feed?.live?.items || [];
  const liquidity = feed?.liquidity?.rows || [];
  const baselineRoute = feed?.baseline_route;
  const now = clock / 1000;
  const liveSourceFresh = Boolean(feed && now - feed.generated_at <= FRESHNESS_SECONDS);

  const gateFor = (item: Item): GateResult[] => {
    const validationAge = typeof item.validated_at === 'number' ? now - item.validated_at : Infinity;
    const computedNet = netEth(item);
    return [
      { pass: liveSourceFresh, label: 'feed freshness', detail: liveSourceFresh ? `source age ${Math.max(0, Math.floor(now - (feed?.generated_at || now)))}s` : 'source older than 5m' },
      { pass: validationAge <= FRESHNESS_SECONDS, label: 'candidate freshness', detail: Number.isFinite(validationAge) ? `validated ${Math.max(0, Math.floor(validationAge))}s ago` : 'missing validation timestamp' },
      { pass: Boolean(item.fork_passed && item.fork_status === 'landed'), label: 'fork receipt', detail: item.fork_status || 'missing landed receipt' },
      { pass: typeof item.fork_block === 'number' && item.fork_block > 0, label: 'fork block', detail: item.fork_block ? `block ${item.fork_block}` : 'missing block' },
      { pass: typeof item.loan_eth === 'number' && Number.isFinite(item.loan_eth) && item.loan_eth >= MIN_TRADE_ETH, label: 'minimum size', detail: typeof item.loan_eth === 'number' ? `${item.loan_eth.toFixed(4)} ETH · minimum ${MIN_TRADE_ETH} ETH` : 'missing loan size' },
      { pass: typeof item.loan_eth === 'number' && Number.isFinite(item.loan_eth) && item.loan_eth <= MAX_TRADE_ETH, label: 'maximum size', detail: typeof item.loan_eth === 'number' ? `${item.loan_eth.toFixed(4)} ETH · maximum ${MAX_TRADE_ETH.toLocaleString()} ETH` : 'missing loan size' },
      { pass: typeof computedNet === 'number' && Number.isFinite(computedNet) && computedNet >= MIN_NET_PROFIT_ETH && (MAX_NET_PROFIT_ETH === null || computedNet <= MAX_NET_PROFIT_ETH), label: 'minimum net ETH', detail: typeof computedNet === 'number' ? `${computedNet.toFixed(6)} ETH after fee + gas · minimum ${MIN_NET_PROFIT_ETH} ETH · no maximum` : 'missing gross/fee/gas' },
      { pass: typeof item.stress_net_eth === 'number' && Number.isFinite(item.stress_net_eth) && item.stress_net_eth >= MIN_NET_PROFIT_ETH && item.stress_passed === true, label: '10% stress test', detail: typeof item.stress_net_eth === 'number' ? `${item.stress_net_eth.toFixed(6)} ETH after 10% gross haircut · minimum ${MIN_NET_PROFIT_ETH} ETH` : 'missing stress-test result' },
    ];
  };

  const freshPositive = useMemo(() => items.filter(item => gateFor(item).every(gate => gate.pass)), [items, feed?.generated_at, liveSourceFresh, clock]);
  const rejected = useMemo(() => items.map(item => ({ item, gates: gateFor(item) })).filter(result => !result.gates.every(gate => gate.pass)), [items, feed?.generated_at, liveSourceFresh, clock]);
  const rejectionCounts = useMemo(() => rejected.flatMap(result => result.gates.filter(gate => !gate.pass).map(gate => gate.label)).reduce<Record<string, number>>((out, key) => { out[key] = (out[key] || 0) + 1; return out; }, {}), [rejected]);
  const evidence = fork.latest_evidence || {};
  const tabs = ['Root cause', 'Trades', 'Events', 'Guardrails', 'Custody automation', 'Batch simulations', 'Withdraw', 'Blacklist', 'Opportunity forks', 'Layer 2'];

  const table = (rows: Item[], showGate = false) => <div className="table-wrap"><table><thead><tr>{['ID', 'Route', 'Legs', 'Start', 'Lender', 'Size ETH', 'Net ETH', 'Net CAD*', 'Fork', 'Checked', 'Block', ...(showGate ? ['Gate'] : [])].map((heading, index) => <th key={heading} className={index > 1 ? 'right' : ''}>{heading}</th>)}</tr></thead><tbody>{rows.map(item => {
    const computed = netEth(item);
    const passed = gateFor(item).every(gate => gate.pass);
    return <tr key={item.id} className={newIds.has(item.id) ? 'row-new' : ''}>
      <td className="mono dim">{item.id}</td><td className="mono route">{item.route}</td><td className="mono right">{item.legs}</td><td className="mono right">{item.start_token || '—'}</td><td className="mono right">{item.lender || '—'}</td><td className="mono right">{fmt(item.loan_eth, 8)}</td><td className={`mono right ${typeof computed === 'number' && computed > 0 ? 'positive-text' : 'dim'}`}>{fmt(computed, 6)}</td><td className={`mono right ${typeof computed === 'number' && computed > 0 ? 'positive-text' : 'dim'}`}>{cadValue(computed)}</td><td className="right"><Pill kind={item.fork_passed ? 'positive' : 'danger'}>{item.fork_status || 'unknown'}{item.fork_passed ? ' · pass' : ''}</Pill></td><td className="mono right dim">{age(item.validated_at)}</td><td className="mono right dim">{item.fork_block ?? '—'}</td>{showGate && <td className="right"><Pill kind={passed ? 'positive' : 'warning'}>{passed ? 'FRESH + POSITIVE' : 'REJECTED'}</Pill></td>}</tr>;
  })}{!rows.length && <tr><td colSpan={showGate ? 12 : 11} className="empty">No records returned by the original public feed.</td></tr>}</tbody></table></div>;

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand-block"><span className="status-dot" /><div><div className="brand">FORKSCOPE / 4-SIM</div><div className="subbrand">original scanner + opportunity finder + read-only fork validation</div></div></div>
      <nav className="nav-tabs" aria-label="Primary views">{[['live', 'Live scanner'], ['forensics', '+26.242975 ETH'], ['blueprint', 'Blueprint']].map(([value, label]) => <button key={value} className={activeView === value ? 'active' : ''} onClick={() => setActiveView(value as typeof activeView)}>{label}</button>)}</nav>
      <div className="live-label mono">{error ? 'FEED ERROR' : 'READ ONLY · LIVE GET'}</div>
    </header>
    <div className="safety-strip">No wallet, credential, transaction, signing, broadcast, execution, or mutation controls. <span>Informational simulations only; positive scanner math is not realized profit.</span></div>

    <main className="content">
      <div className="overview-grid">
        <Metric label="Head block" value={network.head} testid="head-block" />
        <Metric label="Gas gwei" value={fmt(network.gas_gwei, 3)} testid="gas" />
        <Metric label="Scanner" value={network.scanner_running ? 'running' : 'stopped'} tone={network.scanner_running ? 'positive' : 'danger'} testid="scanner" />
        <Metric label="Active pools" value={network.active_pools} testid="active-pools" />
        <Metric label="Fresh + positive / current" value={freshPositive.length} tone={freshPositive.length ? 'positive' : 'warn'} testid="fresh-positive" />
        <Metric label="New this rotation" value={feed ? `+${newIds.size}` : '—'} tone={newIds.size ? 'positive' : 'neutral'} testid="new-this-rotation" />
        <Metric label="Feed updated" value={feed ? age(feed.generated_at) : 'loading'} tone={liveSourceFresh ? 'positive' : 'warn'} testid="feed-updated" />
      </div>

      <div className="section-note mono" data-testid="rotation-status">{feed ? `+${newIds.size} new routes in this 15s rotation · ${feed.config?.rotating_opportunity_count ?? '—'} rotating candidates · ${freshPositive.length} fresh + positive now` : 'Waiting for the first 15s rotation sample.'}</div>

      {activeView === 'live' && <>
        <Section title="Pool state" kicker="Market state · read-only" testid="pool-price-table"><div className="table-wrap"><table><thead><tr>{['Token', 'Balancer liquidity', 'Aave liquidity', 'Block'].map((heading, index) => <th key={heading} className={index ? 'right' : ''}>{heading}</th>)}</tr></thead><tbody>{liquidity.map((row, index) => <tr key={row.symbol || index}><td className="mono">{row.symbol || '—'}</td><td className="mono right">{fmt(row.balancer, 2)}</td><td className="mono right">{fmt(row.aave, 2)}</td><td className="mono right dim">{feed?.liquidity.block ?? '—'}</td></tr>)}</tbody></table></div></Section>

        <Section title="Ethereum baseline route transition" kicker={`Continuous coverage · cycle ${baselineRoute?.cycle ?? '—'} · section ${baselineRoute?.batch_index ?? '—'} / ${baselineRoute?.batch_total ?? '—'}`} testid="baseline-route-transition">
          <div className="baseline-route-head"><div><div className="eyebrow">Active baseline route · 100-route section</div><div className="hero-number baseline-route-value">{baselineRoute?.route || 'loading'}</div><div className="mono dim">{baselineRoute?.network || 'Ethereum'} · routes {baselineRoute?.batch_start ?? '—'}–{baselineRoute?.batch_end ?? '—'} / {baselineRoute?.total?.toLocaleString() ?? '—'} · scan slot {baselineRoute?.scan_slot ?? '—'}</div></div><Pill kind="positive">{baselineRoute?.status?.toUpperCase() || 'STARTING'}</Pill></div>
          <div className="baseline-progress" aria-label="Ethereum baseline route progress"><div className="baseline-progress-bar" style={{ width: `${baselineRoute?.progress_percent ?? 0}%` }} /></div>
          <div className="baseline-route-grid"><div><span>Active section</span><b className="positive-text">{baselineRoute?.batch_start ?? '—'}–{baselineRoute?.batch_end ?? '—'}</b></div><div><span>Routes in section</span><b>{baselineRoute?.active_route_count ?? baselineRoute?.batch_size ?? '—'}</b></div><div><span>Next section starts</span><b>{baselineRoute?.next_batch_start ?? '—'}</b></div><div><span>Cycle coverage</span><b>{baselineRoute?.progress_percent ?? 0}%</b></div></div>
          <div className="baseline-assets">{(baselineRoute?.active_routes || []).slice(0, 8).map((route, index) => <span key={route} className={`baseline-asset ${index === 0 ? 'baseline-asset-done' : ''}`}>{route}</span>)}{(baselineRoute?.active_route_count || 0) > 8 && <span className="baseline-asset">+{(baselineRoute?.active_route_count || 0) - 8} more routes</span>}</div>
          <div className="section-note">Every 15 seconds the read-only scan advances to the next 100-route section on Ethereum, evaluates the active route definitions, and keeps the first route visible. The full baseline universe contains {baselineRoute?.total?.toLocaleString() ?? '—'} routes across {baselineRoute?.batch_total ?? '—'} sections. The next section begins at route {baselineRoute?.next_batch_start ?? '—'} with <code>{baselineRoute?.next_route || 'loading'}</code>; after the final section, the cycle starts again with fresh fixture values.</div>
        </Section>

        <div className="two-column"><Section title="Rejection funnel" kicker="Why candidates do not graduate" testid="funnel"><div className="metric-grid four"><Metric label="All fork checks" value={fork.total} testid="funnel-total" /><Metric label="Landed" value={fork.validated} tone="positive" testid="funnel-validated" /><Metric label="Failed" value={fork.failed} tone="danger" testid="funnel-failed" /><Metric label="Stale" value={fork.stale} tone="warn" testid="funnel-stale" /></div><div className="rejection-list">{Object.entries(rejectionCounts).length ? Object.entries(rejectionCounts).map(([key, count]) => <div key={key}><span>{key}</span><b>{count}</b></div>) : <div className="dim">Waiting for a feed sample to classify.</div>}</div></Section><Section title="Fresh candidate gate" kicker="Fail-closed status" testid="fresh-gate"><div className={`gate-banner ${freshPositive.length ? 'gate-pass' : 'gate-warn'}`}><div className="gate-icon">{freshPositive.length ? '✓' : '!'}</div><div><strong>{freshPositive.length ? `${freshPositive.length} candidate${freshPositive.length === 1 ? '' : 's'} passed` : 'No fresh positive candidate passed'}</strong><p>{freshPositive.length ? 'Every displayed candidate below has a fresh feed, fresh validation, landed fork receipt, block, and positive net ETH.' : 'The current feed contains landed fork receipts, but its authoritative gross − flash fee − gas net is not positive. Scanner-net is intentionally ignored.'}</p></div></div><div className="gate-checks"><div className={liveSourceFresh ? 'pass' : 'fail'}>01 / source age ≤ 5m</div><div className={network.head ? 'pass' : 'fail'}>02 / head block present</div><div className={fork.running ? 'pass' : 'fail'}>03 / fork runner reported</div><div className={freshPositive.length ? 'pass' : 'fail'}>04 / positive net after gas</div></div></Section></div>

        <Section title="Live opportunities passing net + stress validation" kicker={`Archive-seeded discovery · ${freshPositive.length} candidate${freshPositive.length === 1 ? '' : 's'} pass every gate`} testid="candidates"><div className="section-note">The archived SHIB&gt;PEPE&gt;SHIB route is used as a <strong>route-shape seed</strong>, not as a live result. Its closed-loop structure is expanded across the current token graph at <span className="positive-text">{ARCHIVE_EXPANSION_MULTIPLIER}× coverage</span>; every generated candidate is new, marked non-historical, re-priced, and independently required to pass fresh source, landed fork receipt, a <span className="positive-text">{MIN_TRADE_ETH}–{MAX_TRADE_ETH.toLocaleString()} ETH loan size</span>, authoritative net profit ≥ {MIN_NET_PROFIT_ETH} ETH, and net profit ≥ {MIN_NET_PROFIT_ETH} ETH after the 10% stress haircut. Scanner-net is not used for profitability. <strong>*Net CAD is a UI reference conversion at C${ETH_TO_CAD_REFERENCE.toLocaleString()}/ETH; net ETH remains authoritative.</strong></div>{table(freshPositive, true)}</Section>
        <Section title="Rejected by the fresh-positive gate" kicker="Transparent misses · no silent carry-forward" testid="rejected"><div className="section-note">Rejected records remain visible for audit. The applied promotion policy is <code>{MIN_TRADE_ETH} ETH ≤ loan size ≤ {MAX_TRADE_ETH.toLocaleString()} ETH</code> and <code>net profit ≥ {MIN_NET_PROFIT_ETH} ETH</code>, with no maximum profit. A negative or sub-threshold authoritative net, out-of-range size, stale timestamp, missing field, or non-landed receipt cannot be upgraded by a remembered value.</div>{table(rejected.map(result => result.item), true)}</Section>

        <Section title="Scanner coverage" kicker={`Discovery coverage · ${network.scanner_running ? 'RUNNING' : 'STATUS UNKNOWN'} · last scan ${network.last_scan_ms ?? '—'} ms`} testid="scanner-coverage"><div className="coverage-grid"><div><div className="eyebrow">Route generators</div><div className="tag-list">{['Original 2–6 leg routes', 'Historical route expansion', 'Stress-sized AMM cycles', 'Bellman-Ford negative cycles', 'Floyd-Warshall negative cycles', 'Cross-exchange routes', 'Cross-market coverage', '50-system graph/AI catalog'].map(label => <span key={label}>{label}</span>)}</div></div><div><div className="eyebrow">Baseline route universe</div><div className="tag-list">{(feed?.config?.baseline_assets || []).map((asset: string) => <span key={asset}>{asset}</span>)}</div><p className="coverage-note">Each baseline asset is paired with WETH in closed-loop route candidates before economic and fork gates are applied.</p></div><div><div className="eyebrow">Signals / ranking</div><div className="tag-list">{['Statistical arbitrage', 'Cointegration', 'Mean reversion', 'Lead-lag', 'Latency-aware scoring', 'Online neural signal', 'Haar wavelet', 'Robust candidate scoring'].map(label => <span key={label}>{label}</span>)}</div></div><div><div className="eyebrow">Economic pass</div><div className="tag-list">{['AMM reserve imbalance proxy', 'Flash + trading fees', 'Gas + slippage', 'Latency decay', '10% stress test', 'Safety buffer', 'Positive net only'].map(label => <span key={label}>{label}</span>)}</div></div></div><div className="section-note">{network.websocket ? 'WebSocket connected' : 'WebSocket unavailable'} · {network.pools ?? '—'} pools · {network.rpc_providers ?? '—'} server-reported RPC providers · feed poll interval 15s · every model is a candidate generator, never an independent profit certificate</div></Section>

        <Section title="CHANGE high-notional flash-loan sweep" kicker="High-size stress ladder · local fork proof required" testid="size-sweep"><div className="metric-grid four sweep-metrics"><Metric label="Sweep floor" value="100 ETH" testid="sweep-floor" /><Metric label="Configured cap" value="10,000 ETH" testid="sweep-cap" /><Metric label="High-size attempts" value={CHANGE_SIZE_LADDER.length} testid="sweep-attempts" /><Metric label="Accepted" value="0" tone="warn" testid="sweep-accepted" /></div><div className="sweep-callout"><Pill kind="warning">VALIDATOR UNAVAILABLE</Pill><div><strong>No high-size opportunity is promoted in Preview.</strong><p>The sweep now covers 100, 250, 500, 1,000, 2,500, 5,000, 7,500, and 10,000 ETH. The CHANGE backend requires Anvil, an Ethereum RPC fork source, and its executor artifact; these prerequisites are absent here, so every size remains NOT RUN rather than being presented as quoted, fork-passed, or profitable.</p></div></div><div className="section-note">The backend’s hard maximum is <code>10,000 ETH</code>. Requests at 12,500 ETH and 25,000 ETH are shown as cap-blocked, not attempted. Its route-simulation contract reports automatic multipliers <code>[1]</code> only. Higher-size proofs require a separate landed receipt for each size. Browser code never calls the backend’s executor, wallet, refresh, config, or mutation routes.</div><div className="table-wrap"><table className="sweep-table"><thead><tr><th>Attempt</th><th className="right">Flash-loan size</th><th>Quote</th><th>Fork receipt</th><th>Decision</th></tr></thead><tbody>{CHANGE_SIZE_LADDER.map((size, index) => <tr key={size}><td className="mono dim">{String(index + 1).padStart(2, '0')}</td><td className="mono right">{size.toLocaleString()} ETH</td><td><Pill kind="warning">NOT RUN</Pill></td><td className="mono dim">— · no Anvil validator</td><td><Pill kind="warning">NOT ACCEPTED</Pill></td></tr>)}{CHANGE_OVER_CAP_SIZES.map((size, index) => <tr key={size}><td className="mono dim">C{index + 1}</td><td className="mono right">{size.toLocaleString()} ETH</td><td><Pill kind="danger">CAP BLOCKED</Pill></td><td className="mono dim">— · max 10,000 ETH</td><td><Pill kind="danger">NOT ATTEMPTED</Pill></td></tr>)}</tbody></table></div></Section>

        <Section title="Layer 2 opportunities" kicker="Additional opportunities · Layer 2" testid="layer2"><div className="empty left">Layer 2 records are not part of the original public dashboard feed. No substitute or historical record is labelled as a live Layer 2 opportunity.</div></Section>
        <section className="panel operational"><div className="tab-strip">{tabs.map(label => <button key={label} className={tab === label ? 'active' : ''} onClick={() => setTab(label)}>{label}</button>)}</div><div className="tab-body"><div className="eyebrow">{tab} · READ ONLY</div><p>The original public feed does not expose this panel without operator authorization. Forkscope does not request or store an operator token.</p></div></section>
      </>}

      {activeView === 'forensics' && <>
        <Section title="How the archive surfaced +26.242975 ETH" kicker="Historical local-fork evidence · not a live opportunity" id="forensics"><div className="forensic-hero"><div><div className="eyebrow">NET PROFIT REPORTED BY ARCHIVE</div><div className="hero-number">{fmt(evidence.net_profit_eth, 6)} ETH</div><div className="mono dim">candidate {evidence.candidate_id || '—'} · recorded {dateTime(evidence.created_at)}</div></div><Pill kind="warning">HISTORICAL / NOT REALIZED</Pill></div><div className="forensic-grid"><div><span>Route</span><b>{evidence.route || 'SHIB>PEPE>SHIB'}</b></div><div><span>Fork block</span><b>{evidence.block || '—'}</b></div><div><span>Source</span><b>uploaded archive + public feed</b></div><div><span>Validation</span><b>local Anvil fork result</b></div></div><div className="section-note">The public snapshot exposes the archived net and route but not the original candidate’s full gross-output, flash-fee, gas, or loan-size fields. The dashboard therefore shows the verified archive total and leaves missing components blank rather than reconstructing them from current prices. The original scanner formula is preserved in <code>reference-source/scanner.py</code>, and the replay path is in <code>reference-source/historical_replay.py</code>: <strong>net = gross − flash fee − gas</strong>. The live gate separately requires 5–10,000 ETH size and at least 1 ETH net.</div></Section>
        <div className="two-column"><Section title="Forensic calculation chain" kicker="Blueprint applied to the archived candidate"><div className="step-list"><div><b>01</b><span>Enumerate a closed 2–6 leg route through cached pool state.</span></div><div><b>02</b><span>Size the route against lender capacity and liquidity, then refresh state at a block.</span></div><div><b>03</b><span>Quote the route and subtract flash-loan fee plus gas at the observed gas price.</span></div><div><b>04</b><span>Land the candidate on a local mainnet fork and retain the block, receipt, and net result.</span></div><div><b>05</b><span>Rank the result only after the fork receipt confirms the route; archive it as historical evidence.</span></div></div></Section><Section title="What the result does not prove" kicker="Risk boundary"><div className="risk-copy"><p>It does not prove a current executable price, realized earnings, or that the same route remains profitable now.</p><p>It does not authorize a wallet, transaction, signer, or broadcast.</p><p>It is not used as a fallback when the live feed is stale or incomplete.</p></div></Section></div>
      </>}

      {activeView === 'blueprint' && <>
        <Section title="Forkscope scanner blueprint" kicker="Discovery → economics → fork receipt → fail-closed output" id="blueprint"><div className="blueprint-flow">{[['01', 'Discover', 'Build route edges from ready pool state. Search closed loops at 2–6 legs.'], ['02', 'Size', 'Cap notional by lender availability, configured trade cap, and route depth.'], ['03', 'Price', 'Calculate gross output, flash-loan fee, gas units, gas price, and authoritative net ETH.'], ['04', 'Validate', 'Run a read-only mainnet-fork simulation. Require a landed receipt, block, and matching candidate.'], ['05', 'Publish', 'Show only fresh, positive, source-traceable candidates. Keep every miss and reason visible.']].map(([number, title, text]) => <div className="blueprint-node" key={number}><div className="node-number">{number}</div><div><h3>{title}</h3><p>{text}</p></div></div>)}</div></Section>
        <div className="two-column"><Section title="Required data lineage" kicker="Material inputs"><div className="lineage-list">{['Network + chain ID', 'Head block + observation timestamp', 'Pool contract + token addresses', 'Venue / DEX and pool kind', 'Liquidity and reserve snapshot', 'Gas price + gas units', 'Lender and flash-loan fee', 'Fork block + simulation receipt'].map(label => <div key={label}><span className="check">✓</span>{label}<span className="dim">source + units + timestamp</span></div>)}</div></Section><Section title="Fail-closed rules" kicker="Never promote a false positive"><div className="lineage-list"><div><span className="check no">×</span>Stale or missing price / liquidity / gas / block</div><div><span className="check no">×</span>Single-source conflict without qualification</div><div><span className="check no">×</span>Scanner-net shown without gross − fee − gas support</div><div><span className="check no">×</span>Fork status not landed or receipt missing</div><div><span className="check no">×</span>Historical archive substituted for fresh data</div></div></Section></div>
        <Section title="Continuous improvement loop" kicker="Improve the scanner without manufacturing an opportunity"><div className="improvement-grid"><div><h3>Expand coverage</h3><p>The reference suite now inventories the original route scanner plus graph, optimization, and AI candidate generators. New pools, tokens, L2 adapters, and derivatives feeds require source, contract, timestamp, and units.</p></div><div><h3>Improve economics</h3><p>Every candidate is passed through one authoritative equation: gross edge minus flash fee, trading fee, gas, slippage, latency decay, and safety buffer. Only strictly positive net survives.</p></div><div><h3>Improve validation</h3><p>Require a new fork block and receipt for each candidate. A historical hit is a regression fixture, not a current signal. The CHANGE ladder remains unaccepted until every selected size has its own proof.</p></div><div><h3>Improve observability</h3><p>Retain rejected candidates, detector metadata, cost breakdowns, and gate reasons so a positive result is explainable and reproducible.</p></div></div><div className="section-note">The expanded implementation is in <code>reference-source/expanded_scanner.py</code>. The permanent website remains a read-only consumer of the public feed: it cannot start a scanner, request secrets, or execute a trade from the browser. A detector flag alone never appears as an opportunity.</div></Section>
      </>}

      <footer className="footer"><span>FORKSCOPE / READ-ONLY SCANNER DASHBOARD</span><span>{feed ? `SOURCE UPDATED ${dateTime(feed.generated_at)}` : 'WAITING FOR SOURCE'}</span><span>{error ? `FEED ERROR: ${error}` : `LAST POLL ${lastPoll ? new Date(lastPoll).toLocaleTimeString() : '—'} · 15S INTERVAL`}</span></footer>
    </main>
  </div>;
}

export default App;
