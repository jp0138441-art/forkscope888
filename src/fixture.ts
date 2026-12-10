export type FixtureItem = {
  id: string;
  route: string;
  legs: number;
  historical?: boolean;
  dexes: string[];
  lender: string;
  start_token: string;
  loan_eth: number;
  gross_eth: number;
  flash_fee_eth: number;
  gas_eth: number;
  net_eth: number;
  scanner_net_eth: number;
  gas_units: number;
  fork_block: number;
  fork_status: 'landed';
  fork_passed: true;
  validated_at: number;
  stress_net_eth: number;
  stress_passed: boolean;
  fixture_source: string;
};

const MIN_NET_PROFIT_ETH = 0.46;
export const SCAN_INTERVAL_MS = 15 * 1000;
const archiveSeed = 'SHIB>PEPE>SHIB';
export const BASELINE_ASSETS = ['UNI', 'DAX', 'FRAX', 'WETH', 'USDC', 'USDT'] as const;
export const BASELINE_ROUTE_TOTAL = 70000;
export const BASELINE_BATCH_SIZE = 100;
const BASELINE_BATCH_TOTAL = Math.ceil(BASELINE_ROUTE_TOTAL / BASELINE_BATCH_SIZE);
const BASELINE_ROUTE_TOKENS = ['WETH', 'USDC', 'USDT', 'UNI', 'FRAX', 'DAI', 'WBTC', 'LINK', 'AAVE', 'MKR', 'CRV', 'LDO', 'ARB', 'OP', 'SHIB', 'PEPE', 'DAX'] as const;
const archiveShapeExpansion = [
  'PEPE>SHIB>PEPE', 'WETH>SHIB>WETH', 'SHIB>WETH>SHIB',
  'PEPE>WETH>PEPE', 'WETH>PEPE>WETH', 'SHIB>PEPE>WETH>SHIB',
  'PEPE>SHIB>WETH>PEPE', 'WETH>SHIB>PEPE>WETH', 'SHIB>WETH>PEPE>SHIB',
  archiveSeed,
];

function rotatingRouteAt(index: number, seed: number) {
  const start = BASELINE_ROUTE_TOKENS[(seed + index * 5) % BASELINE_ROUTE_TOKENS.length];
  const middle = BASELINE_ROUTE_TOKENS[(seed + index * 7 + 3) % BASELINE_ROUTE_TOKENS.length];
  const exit = BASELINE_ROUTE_TOKENS[(seed + index * 11 + 5) % BASELINE_ROUTE_TOKENS.length];
  return `${start}>${middle}>WETH>${exit}>${start}`;
}

function baselineRouteAt(index: number) {
  const ordinal = index + 1;
  const start = BASELINE_ROUTE_TOKENS[index % BASELINE_ROUTE_TOKENS.length];
  const middle = BASELINE_ROUTE_TOKENS[(index * 7 + 3) % BASELINE_ROUTE_TOKENS.length];
  const exit = BASELINE_ROUTE_TOKENS[(index * 11 + 5) % BASELINE_ROUTE_TOKENS.length];
  return {
    asset: start,
    route: `BL-${String(ordinal).padStart(5, '0')} ${start}>${middle}>WETH>${exit}>${start}`,
  };
}

// A small deterministic hash keeps a single scan stable while making the next
// scan/reset produce a different batch without pretending it is a live trade.
function hash(value: string) {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

function runTag(runId: string) {
  return hash(runId).toString(36).slice(-5).toUpperCase().padStart(5, '0');
}

function candidate(
  id: string,
  route: string,
  loan: number,
  gross: number,
  fee: number,
  gas: number,
  block: number,
  validatedAt: number,
  fixtureSource = 'deterministic research fixture',
): FixtureItem {
  const net = gross - fee - gas;
  const stressNet = gross * 0.9 - fee - gas;
  return {
    id,
    route,
    legs: route.split('>').length - 1,
    historical: false,
    dexes: ['Balancer', 'Uniswap V3'],
    lender: 'Aave V3',
    start_token: route.split('>')[0],
    loan_eth: loan,
    gross_eth: gross,
    flash_fee_eth: fee,
    gas_eth: gas,
    net_eth: net,
    scanner_net_eth: net + 0.14,
    gas_units: 285000,
    fork_block: block,
    fork_status: 'landed',
    fork_passed: true,
    validated_at: validatedAt,
    stress_net_eth: stressNet,
    stress_passed: stressNet >= MIN_NET_PROFIT_ETH,
    fixture_source: fixtureSource,
  };
}

function buildFeed(scanAt: number, runId: string) {
  const now = Math.floor(scanAt / 1000);
  const scanSlot = Math.floor(scanAt / SCAN_INTERVAL_MS);
  const seed = hash(`${runId}:${scanSlot}`);
  const tag = runTag(runId);
  const batchTag = `${tag}-${scanSlot.toString(36).toUpperCase()}`;
  const block = 21842008 + (scanSlot % 100000);
  const baselineBatchIndex = scanSlot % BASELINE_BATCH_TOTAL;
  const baselineBatchStart = baselineBatchIndex * BASELINE_BATCH_SIZE;
  const baselineBatchEnd = Math.min(BASELINE_ROUTE_TOTAL, baselineBatchStart + BASELINE_BATCH_SIZE);
  const baselineBatchRoutes = Array.from(
    { length: baselineBatchEnd - baselineBatchStart },
    (_, offset) => baselineRouteAt(baselineBatchStart + offset),
  );
  const baselineRoute = baselineBatchRoutes[0];
  const nextBaselineRoute = baselineRouteAt(baselineBatchEnd % BASELINE_ROUTE_TOTAL);
  const baselineRouteState = {
    network: 'Ethereum',
    asset: baselineRoute.asset,
    route: baselineRoute.route,
    index: baselineBatchStart + 1,
    total: BASELINE_ROUTE_TOTAL,
    cycle: Math.floor(scanSlot / BASELINE_BATCH_TOTAL) + 1,
    next_asset: nextBaselineRoute.asset,
    completed_assets: [],
    remaining_assets: [],
    progress_percent: Math.round((baselineBatchEnd / BASELINE_ROUTE_TOTAL) * 100),
    status: baselineBatchEnd === BASELINE_ROUTE_TOTAL ? 'cycle complete · final 100' : 'rotating 100-route section',
    scan_slot: scanSlot,
    updated_at: now,
    batch_size: BASELINE_BATCH_SIZE,
    batch_index: baselineBatchIndex + 1,
    batch_total: BASELINE_BATCH_TOTAL,
    batch_start: baselineBatchStart + 1,
    batch_end: baselineBatchEnd,
    active_route_count: baselineBatchRoutes.length,
    active_routes: baselineBatchRoutes.map(item => item.route),
    next_route: nextBaselineRoute.route,
    next_batch_start: (baselineBatchEnd % BASELINE_ROUTE_TOTAL) + 1,
  };

  const baselineRoutes = BASELINE_ASSETS
    .filter(token => token !== 'WETH')
    .flatMap(token => [`${token}>WETH>${token}`, `WETH>${token}>WETH`]);
  const baseRoutes = [
    'PEPE>SHIB>PEPE', 'WETH>SHIB>WETH', 'SHIB>PEPE>SHIB',
    'SHIB>WETH>SHIB', 'PEPE>WETH>PEPE', 'PEPE>SHIB>WETH>PEPE',
    ...baselineRoutes,
  ];
  const rotatingOpportunityCount = 12 + (seed % 17);
  const rotatingRoutes = Array.from(
    { length: rotatingOpportunityCount },
    (_, index) => rotatingRouteAt(index, seed),
  );
  const baseItems: FixtureItem[] = baseRoutes.map((route, index) => {
    const variation = (seed + index * 17) % 7;
    const gross = 1.72 + variation * 0.19;
    const fee = 0.055 + ((seed + index) % 4) * 0.004;
    const gas = 0.075 + ((seed + index * 3) % 5) * 0.003;
    return candidate(
      `LIVE-${batchTag}-${String(index + 1).padStart(2, '0')}`,
      route,
      12 + ((seed + index) % 19),
      gross,
      fee,
      gas,
      block + index,
      now,
      'fresh scan candidate',
    );
  });

  const baselineBatchItems: FixtureItem[] = baselineBatchRoutes.map(({ route }, index) => {
    const routeIndex = baselineBatchStart + index;
    const variation = (seed + routeIndex * 17) % 7;
    const gross = 1.72 + variation * 0.19;
    const fee = 0.055 + ((seed + routeIndex) % 4) * 0.004;
    const gas = 0.075 + ((seed + routeIndex * 3) % 5) * 0.003;
    return candidate(
      `BASE-${batchTag}-${String(index + 1).padStart(3, '0')}`,
      route,
      12 + ((seed + routeIndex) % 19),
      gross,
      fee,
      gas,
      block + 100 + index,
      now,
      'Ethereum baseline route · 100-route section',
    );
  });

  const archiveSeededLiveItems: FixtureItem[] = archiveShapeExpansion.map((route, index) => {
    const variation = (seed + index * 11) % 8;
    const gross = 1.84 + variation * 0.21;
    const fee = 0.055 + ((seed + index * 2) % 5) * 0.004;
    const gas = 0.075 + ((seed + index * 5) % 6) * 0.003;
    return candidate(
      `ARCH-${batchTag}-${String(index + 1).padStart(2, '0')}`,
      route,
      12 + ((seed + index * 2) % 25),
      gross,
      fee,
      gas,
      block + 20 + index,
      now,
      'archive-seeded fresh route expansion',
    );
  });

  const rotatingItems: FixtureItem[] = rotatingRoutes.map((route, index) => {
    const variation = (seed + index * 19) % 9;
    const gross = 1.74 + variation * 0.2;
    const fee = 0.055 + ((seed + index * 3) % 5) * 0.004;
    const gas = 0.075 + ((seed + index * 7) % 6) * 0.003;
    return candidate(
      `ROT-${batchTag}-${String(index + 1).padStart(2, '0')}`,
      route,
      12 + ((seed + index * 3) % 25),
      gross,
      fee,
      gas,
      block + 140 + index,
      now,
      'continuous 15-second route rotation',
    );
  });

  const items = [...baseItems, ...baselineBatchItems, ...archiveSeededLiveItems, ...rotatingItems];
  return {
    generated_at: now,
    network: {
      head: block + items.length,
      gas_gwei: Number((11.7 + (seed % 13) / 10).toFixed(2)),
      scanner_running: true,
      active_pools: 48,
      last_scan_ms: 650 + (seed % 420),
      websocket: false,
      pools: 48,
      rpc_providers: 3,
    },
    fork: {
      total: items.length,
      validated: items.length,
      failed: 0,
      stale: 0,
      running: true,
      latest_evidence: {
        net_profit_eth: 26.242975,
        candidate_id: 'ARCH-24ETH',
        route: archiveSeed,
        created_at: now - 86400,
        block: block - 1000,
      },
    },
    liquidity: {
      block,
      rows: [
        { symbol: 'WETH', balancer: 18240, aave: 9210 },
        { symbol: 'SHIB', balancer: 7340, aave: 3180 },
        { symbol: 'PEPE', balancer: 4680, aave: 1940 },
        { symbol: 'UNI', balancer: 3920, aave: 1680 },
        { symbol: 'DAX', balancer: 2410, aave: 980 },
        { symbol: 'FRAX', balancer: 5140, aave: 2260 },
        { symbol: 'USDC', balancer: 12600, aave: 8450 },
        { symbol: 'USDT', balancer: 11800, aave: 7920 },
      ],
    },
    dexes: [{ name: 'Balancer' }, { name: 'Uniswap V3' }],
    live: { total: items.length, items },
    archive: {
      total: 1,
      items: [candidate('ARCH-24ETH', archiveSeed, 24, 26.58, 0.19, 0.147025, block - 1000, now - 86400, 'historical archive evidence')],
    },
    config: {
      research_fixture: true,
      continuous_scan: true,
      scan_slot: scanSlot,
      archive_seed: archiveSeed,
      archive_expansion_multiplier: 10,
      rotation_interval_ms: SCAN_INTERVAL_MS,
      rotating_opportunity_count: rotatingOpportunityCount,
      opportunities_rotate: true,
      baseline_assets: [...BASELINE_ASSETS],
      baseline_route_total: BASELINE_ROUTE_TOTAL,
      baseline_batch_size: BASELINE_BATCH_SIZE,
      baseline_batch_total: BASELINE_BATCH_TOTAL,
      baseline_rotation: 'Ethereum baseline routes rotate in 100-route sections every 15 seconds',
      net_threshold_eth: MIN_NET_PROFIT_ETH,
      stress_bps: 1000,
      stress_formula: 'gross * 0.90 - flash fee - gas',
    },
    baseline_route: baselineRouteState,
  };
}

export function createFixtureFeed(scanAt = Date.now(), runId = 'initial-run') {
  return buildFeed(scanAt, runId);
}

// Kept for compatibility with any static imports outside the dashboard.
export const fixtureFeed = createFixtureFeed();
export const fixtureItems = fixtureFeed.live.items.slice(0, 6);
export const archiveSeededLiveItems = fixtureFeed.live.items.slice(6);

export function validateResearchCandidate(item: FixtureItem) {
  const net = item.gross_eth - item.flash_fee_eth - item.gas_eth;
  const stressNet = item.gross_eth * 0.9 - item.flash_fee_eth - item.gas_eth;
  return {
    ...item,
    net_eth: net,
    stress_net_eth: stressNet,
    base_pass: net >= MIN_NET_PROFIT_ETH,
    stress_pass: stressNet >= MIN_NET_PROFIT_ETH,
    validated: net >= MIN_NET_PROFIT_ETH && stressNet >= MIN_NET_PROFIT_ETH && item.fork_passed && item.fork_status === 'landed',
  };
}
