const { app, BrowserWindow, ipcMain } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');

const DEFAULT_STATE = {
  refreshSeconds: 60,
  compact: false,
  showCurrentValue: true,
  displayMode: 'glass',
  accentColor: 'green',
  holdings: []
};

const COMMON_CRYPTO_SYMBOLS = new Set([
  'AAVE',
  'ADA',
  'ALGO',
  'ATOM',
  'AVAX',
  'BCH',
  'BTC',
  'DOGE',
  'DOT',
  'ETC',
  'ETH',
  'FIL',
  'LINK',
  'LTC',
  'MATIC',
  'NEAR',
  'OP',
  'PEPE',
  'SHIB',
  'SOL',
  'SUI',
  'UNI',
  'USDC',
  'USDT',
  'XLM',
  'XRP'
]);

let mainWindow;
let expandedBounds = null;
let apiServer = null;
let apiServerInfo = null;

function getStatePath() {
  return path.join(app.getPath('userData'), 'portfolio.json');
}

function getApiTokenPath() {
  return path.join(app.getPath('userData'), 'api-token.txt');
}

async function getApiToken() {
  try {
    return (await fs.readFile(getApiTokenPath(), 'utf8')).trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const token = crypto.randomBytes(24).toString('hex');
    await fs.mkdir(path.dirname(getApiTokenPath()), { recursive: true });
    await fs.writeFile(getApiTokenPath(), token, 'utf8');
    return token;
  }
}

async function loadState() {
  try {
    const raw = await fs.readFile(getStatePath(), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_STATE,
      ...parsed,
      holdings: Array.isArray(parsed.holdings) ? aggregateHoldings(parsed.holdings) : []
    };
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not load saved portfolio:', error.message);
    }
    return DEFAULT_STATE;
  }
}

async function saveState(state) {
  const nextState = {
    refreshSeconds: Number(state.refreshSeconds) || DEFAULT_STATE.refreshSeconds,
    compact: Boolean(state.compact),
    showCurrentValue: state.showCurrentValue !== false,
    displayMode: ['glass', 'counter', 'classic'].includes(state.displayMode) ? state.displayMode : DEFAULT_STATE.displayMode,
    accentColor: ['green', 'blue', 'gold', 'rose'].includes(state.accentColor) ? state.accentColor : DEFAULT_STATE.accentColor,
    holdings: Array.isArray(state.holdings) ? aggregateHoldings(state.holdings) : []
  };

  await fs.mkdir(path.dirname(getStatePath()), { recursive: true });
  await fs.writeFile(getStatePath(), JSON.stringify(nextState, null, 2), 'utf8');
  return nextState;
}

function normalizeStockSymbol(symbol) {
  return String(symbol || '').trim().toUpperCase();
}

function normalizeCryptoProduct(symbol) {
  const normalized = String(symbol || '').trim().toUpperCase().replace('/', '-');
  if (normalized.includes('-')) return normalized;
  return `${normalized}-USD`;
}

function baseSymbol(symbol) {
  return String(symbol || '').trim().toUpperCase().replace('/', '-').split('-')[0];
}

function inferAssetType(holding) {
  if (holding.type === 'crypto') return 'crypto';
  const symbol = String(holding.symbol || '').trim().toUpperCase().replace('/', '-');
  if (symbol.includes('-USD') || symbol.includes('-USDC') || COMMON_CRYPTO_SYMBOLS.has(baseSymbol(symbol))) {
    return 'crypto';
  }
  return 'stock';
}

function normalizeHolding(holding) {
  const type = inferAssetType(holding || {});
  const rawSymbol = String(holding?.symbol || '').trim().toUpperCase().replace('/', '-');
  const symbol = type === 'crypto' ? baseSymbol(rawSymbol) : rawSymbol;

  return {
    ...holding,
    type,
    symbol
  };
}

function aggregateHoldings(holdings) {
  const positions = new Map();

  for (const rawHolding of holdings || []) {
    const holding = normalizeHolding(rawHolding);
    if (!holding.symbol) continue;

    const quantity = Number(holding.quantity) || 0;
    const averageCost = Number(holding.averageCost) || 0;
    const keySymbol = holding.type === 'crypto'
      ? normalizeCryptoProduct(holding.symbol)
      : normalizeStockSymbol(holding.symbol);
    const key = `${holding.type}:${keySymbol}`;
    const existing = positions.get(key);

    if (!existing) {
      positions.set(key, {
        ...holding,
        quantity,
        averageCost
      });
      continue;
    }

    const totalQuantity = existing.quantity + quantity;
    const totalCost = (existing.quantity * existing.averageCost) + (quantity * averageCost);
    existing.quantity = totalQuantity;
    existing.averageCost = totalQuantity > 0 ? totalCost / totalQuantity : 0;
    existing.name = existing.name || holding.name || '';
  }

  return [...positions.values()];
}

function calculatePortfolio(holdings, quoteMap) {
  const positions = aggregateHoldings(holdings).map((holding) => {
    const type = inferAssetType(holding);
    const quoteSymbol = type === 'crypto'
      ? normalizeCryptoProduct(holding.symbol)
      : normalizeStockSymbol(holding.symbol);
    const quote = quoteMap?.[`${type}:${quoteSymbol}`] || null;
    const quantity = Number(holding.quantity) || 0;
    const averageCost = Number(holding.averageCost) || 0;
    const currentPrice = Number(quote?.price);
    const currentValue = Number.isFinite(currentPrice) ? quantity * currentPrice : 0;
    const costBasis = quantity * averageCost;
    const gainLoss = currentValue - costBasis;
    const gainLossPercent = costBasis > 0 ? (gainLoss / costBasis) * 100 : null;

    return {
      id: holding.id,
      type,
      symbol: holding.symbol,
      name: holding.name || '',
      quantity,
      averageCost,
      currentPrice: Number.isFinite(currentPrice) ? currentPrice : null,
      currentValue,
      costBasis,
      gainLoss,
      gainLossPercent,
      currency: quote?.currency || 'USD',
      quoteSource: quote?.source || null,
      quoteAsOf: quote?.asOf || null,
      quoteError: quote?.error || null
    };
  });

  const totals = positions.reduce((acc, position) => {
    acc.currentValue += position.currentValue;
    acc.costBasis += position.costBasis;
    return acc;
  }, { currentValue: 0, costBasis: 0 });
  totals.gainLoss = totals.currentValue - totals.costBasis;
  totals.gainLossPercent = totals.costBasis > 0 ? (totals.gainLoss / totals.costBasis) * 100 : null;

  return { totals, positions };
}

function writeJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  response.end(JSON.stringify(body, null, 2));
}

async function startLocalApiServer() {
  if (apiServer) return apiServerInfo;

  const token = await getApiToken();
  const preferredPort = 48732;

  apiServer = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host}`);
      const authHeader = request.headers.authorization || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const queryToken = url.searchParams.get('token') || '';

      if (request.method !== 'GET') {
        writeJson(response, 405, { error: 'Method not allowed' });
        return;
      }

      if (url.pathname === '/api/health') {
        writeJson(response, 200, { ok: true, service: 'portfolio-widget' });
        return;
      }

      if (bearerToken !== token && queryToken !== token) {
        writeJson(response, 401, { error: 'Unauthorized' });
        return;
      }

      if (url.pathname === '/api/portfolio') {
        const state = await loadState();
        const quoteMap = await fetchPrices(state.holdings);
        const portfolio = calculatePortfolio(state.holdings, quoteMap);
        writeJson(response, 200, {
          asOf: new Date().toISOString(),
          refreshSeconds: state.refreshSeconds,
          ...portfolio
        });
        return;
      }

      writeJson(response, 404, { error: 'Not found' });
    } catch (error) {
      writeJson(response, 500, { error: error.message || 'Server error' });
    }
  });

  await new Promise((resolve, reject) => {
    apiServer.once('error', reject);
    apiServer.listen(preferredPort, '127.0.0.1', resolve);
  });

  apiServerInfo = {
    url: `http://127.0.0.1:${preferredPort}`,
    tokenPath: getApiTokenPath()
  };
  console.log(`Portfolio local API listening at ${apiServerInfo.url}`);
  return apiServerInfo;
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        'user-agent': 'portfolio-widget/0.1'
      }
    });

    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }

    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchStockQuote(symbol) {
  const cleanSymbol = normalizeStockSymbol(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(cleanSymbol)}?interval=1m&range=1d`;
  const json = await fetchJson(url);
  const result = json?.chart?.result?.[0];
  const meta = result?.meta || {};
  const quote = result?.indicators?.quote?.[0] || {};
  const closes = Array.isArray(quote.close) ? quote.close.filter((value) => Number.isFinite(value)) : [];
  const price = Number(meta.regularMarketPrice ?? closes.at(-1));

  if (!Number.isFinite(price)) {
    throw new Error('No stock price returned');
  }

  return {
    symbol: cleanSymbol,
    price,
    currency: meta.currency || 'USD',
    source: 'Yahoo Finance',
    marketState: meta.marketState || '',
    previousClose: Number(meta.chartPreviousClose) || null,
    asOf: Date.now()
  };
}

async function fetchCryptoQuote(symbol) {
  const product = normalizeCryptoProduct(symbol);
  const url = `https://api.coinbase.com/v2/prices/${encodeURIComponent(product)}/spot`;
  const json = await fetchJson(url);
  const price = Number(json?.data?.amount);

  if (!Number.isFinite(price)) {
    throw new Error('No crypto price returned');
  }

  return {
    symbol: product,
    price,
    currency: json?.data?.currency || product.split('-')[1] || 'USD',
    source: 'Coinbase',
    marketState: '24/7',
    previousClose: null,
    asOf: Date.now()
  };
}

async function fetchPrices(holdings) {
  const uniqueAssets = new Map();

  for (const holding of holdings || []) {
    const type = inferAssetType(holding);
    const keySymbol = type === 'crypto'
      ? normalizeCryptoProduct(holding.symbol)
      : normalizeStockSymbol(holding.symbol);

    if (keySymbol) {
      uniqueAssets.set(`${type}:${keySymbol}`, { type, symbol: keySymbol });
    }
  }

  const results = {};
  await Promise.all([...uniqueAssets.entries()].map(async ([key, asset]) => {
    try {
      results[key] = asset.type === 'crypto'
        ? await fetchCryptoQuote(asset.symbol)
        : await fetchStockQuote(asset.symbol);
    } catch (error) {
      results[key] = {
        symbol: asset.symbol,
        error: error.message || 'Price unavailable',
        asOf: Date.now()
      };
    }
  }));

  return results;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 380,
    height: 610,
    minWidth: 320,
    minHeight: 420,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));
}

function applyWindowDisplayMode(mode) {
  if (!mainWindow) return null;

  if (mode === 'counter') {
    const currentBounds = mainWindow.getBounds();
    if (currentBounds.height > 220) {
      expandedBounds = currentBounds;
    }

    mainWindow.setMinimumSize(260, 128);
    mainWindow.setSize(Math.min(Math.max(currentBounds.width, 300), 380), 154, true);
    return mainWindow.getBounds();
  }

  mainWindow.setMinimumSize(320, 420);
  if (expandedBounds) {
    mainWindow.setBounds(expandedBounds, true);
  } else {
    mainWindow.setSize(380, 610, true);
  }

  return mainWindow.getBounds();
}

app.whenReady().then(() => {
  ipcMain.handle('state:load', loadState);
  ipcMain.handle('state:save', (_event, state) => saveState(state));
  ipcMain.handle('prices:fetch', (_event, holdings) => fetchPrices(holdings));
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:alwaysOnTop', (_event, enabled) => {
    mainWindow?.setAlwaysOnTop(Boolean(enabled));
    return mainWindow?.isAlwaysOnTop() ?? false;
  });
  ipcMain.handle('window:displayMode', (_event, mode) => applyWindowDisplayMode(mode));

  startLocalApiServer().catch((error) => {
    console.warn('Could not start local API:', error.message);
  });
  createWindow();
});

app.on('window-all-closed', () => {
  apiServer?.close();
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
