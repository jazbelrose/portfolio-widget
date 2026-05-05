const api = window.portfolioWidget;

const state = {
  refreshSeconds: 60,
  compact: false,
  showCurrentValue: true,
  displayMode: 'glass',
  accentColor: 'green',
  holdings: []
};

let prices = {};
let editingId = null;
let refreshTimer = null;
let appliedWindowMode = null;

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

const els = {
  shell: document.querySelector('.widget-shell'),
  totalValue: document.querySelector('#totalValue'),
  gainLoss: document.querySelector('#gainLoss'),
  lastUpdated: document.querySelector('#lastUpdated'),
  assetList: document.querySelector('#assetList'),
  emptyState: document.querySelector('#emptyState'),
  settingsButton: document.querySelector('#settingsButton'),
  settingsMenu: document.querySelector('#settingsMenu'),
  refreshMenuButton: document.querySelector('#refreshMenuButton'),
  addMenuButton: document.querySelector('#addMenuButton'),
  visibilityMenuButton: document.querySelector('#visibilityMenuButton'),
  displayModeMenuButton: document.querySelector('#displayModeMenuButton'),
  colorSwatches: document.querySelectorAll('.color-swatch'),
  pinMenuButton: document.querySelector('#pinMenuButton'),
  minimizeMenuButton: document.querySelector('#minimizeMenuButton'),
  closeMenuButton: document.querySelector('#closeMenuButton'),
  form: document.querySelector('#assetForm'),
  formTitle: document.querySelector('#formTitle'),
  cancelButton: document.querySelector('#cancelButton'),
  deleteButton: document.querySelector('#deleteButton'),
  typeInput: document.querySelector('#typeInput'),
  symbolInput: document.querySelector('#symbolInput'),
  quantityInput: document.querySelector('#quantityInput'),
  costInput: document.querySelector('#costInput'),
  nameInput: document.querySelector('#nameInput')
};

const DISPLAY_MODES = ['glass', 'counter', 'classic'];
const ACCENT_COLORS = ['green', 'blue', 'gold', 'rose'];

function currency(value, code = 'USD') {
  if (!Number.isFinite(value)) return '--';

  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: code,
    maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2
  }).format(value);
}

function percent(value) {
  if (!Number.isFinite(value)) return '';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function signedCurrency(value) {
  if (!Number.isFinite(value)) return '$0.00';
  const formatted = currency(Math.abs(value));
  return `${value >= 0 ? '+' : '-'}${formatted}`;
}

function moneyText(value, code = 'USD') {
  return state.showCurrentValue ? currency(value, code) : '****';
}

function signedMoneyText(value) {
  return state.showCurrentValue ? signedCurrency(value) : '****';
}

function applyDisplayMode() {
  const mode = DISPLAY_MODES.includes(state.displayMode) ? state.displayMode : 'glass';
  const accentColor = ACCENT_COLORS.includes(state.accentColor) ? state.accentColor : 'green';
  els.shell.classList.toggle('mode-glass', mode === 'glass');
  els.shell.classList.toggle('mode-counter', mode === 'counter');
  els.shell.classList.toggle('mode-classic', mode === 'classic');
  for (const color of ACCENT_COLORS) {
    els.shell.classList.toggle(`accent-${color}`, color === accentColor);
  }
  els.displayModeMenuButton.classList.toggle('active', mode !== 'glass');
  els.displayModeMenuButton.lastChild.textContent = ` Display: ${capitalize(mode)}`;
  els.visibilityMenuButton.classList.toggle('active', !state.showCurrentValue);
  els.visibilityMenuButton.lastChild.textContent = state.showCurrentValue ? ' Hide values' : ' Show values';
  for (const swatch of els.colorSwatches) {
    swatch.classList.toggle('active', swatch.dataset.accent === accentColor);
  }
}

function capitalize(value) {
  return String(value || '').charAt(0).toUpperCase() + String(value || '').slice(1);
}

function setMenuOpen(open) {
  els.settingsMenu.classList.toggle('hidden', !open);
  els.settingsButton.classList.toggle('active', open);
  els.settingsButton.setAttribute('aria-expanded', String(open));
}

function closeMenu() {
  setMenuOpen(false);
}

async function applyWindowMode() {
  const mode = DISPLAY_MODES.includes(state.displayMode) ? state.displayMode : 'glass';
  if (mode === appliedWindowMode) return;
  appliedWindowMode = mode;
  await api.setDisplayMode(mode);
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

  return {
    ...holding,
    type,
    symbol: type === 'crypto' ? baseSymbol(rawSymbol) : rawSymbol
  };
}

function aggregateHoldings(holdings) {
  const positions = new Map();

  for (const rawHolding of holdings || []) {
    const holding = normalizeHolding(rawHolding);
    if (!holding.symbol) continue;

    const quantity = Number(holding.quantity) || 0;
    const averageCost = Number(holding.averageCost) || 0;
    const key = assetKey(holding);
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

function assetKey(holding) {
  const type = inferAssetType(holding);
  const symbol = String(holding.symbol || '').trim().toUpperCase().replace('/', '-');
  const normalizedSymbol = type === 'crypto' && !symbol.includes('-') ? `${symbol}-USD` : symbol;
  return `${type}:${normalizedSymbol}`;
}

function getQuote(holding) {
  return prices[assetKey(holding)] || null;
}

function holdingStats(holding) {
  const quote = getQuote(holding);
  const quantity = Number(holding.quantity) || 0;
  const averageCost = Number(holding.averageCost) || 0;
  const price = Number(quote?.price);
  const value = Number.isFinite(price) ? quantity * price : 0;
  const costBasis = quantity * averageCost;
  const gain = value - costBasis;
  const gainPercent = costBasis > 0 ? (gain / costBasis) * 100 : null;

  return { quote, quantity, averageCost, price, value, costBasis, gain, gainPercent };
}

function latestQuoteTime() {
  const times = Object.values(prices)
    .map((quote) => quote.asOf)
    .filter((time) => Number.isFinite(time));
  return times.length ? Math.max(...times) : null;
}

function render() {
  const totals = state.holdings.reduce((acc, holding) => {
    const stats = holdingStats(holding);
    acc.value += stats.value;
    acc.cost += stats.costBasis;
    return acc;
  }, { value: 0, cost: 0 });

  const totalGain = totals.value - totals.cost;
  const totalGainPercent = totals.cost > 0 ? (totalGain / totals.cost) * 100 : null;
  applyDisplayMode();
  els.totalValue.textContent = moneyText(totals.value);
  els.gainLoss.textContent = `${signedMoneyText(totalGain)} ${state.showCurrentValue && totalGainPercent !== null ? percent(totalGainPercent) : ''}`;
  els.gainLoss.classList.toggle('positive', totalGain >= 0);
  els.gainLoss.classList.toggle('negative', totalGain < 0);

  const quoteTime = latestQuoteTime();
  els.lastUpdated.textContent = quoteTime
    ? new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(quoteTime)
    : 'Not synced';

  els.emptyState.classList.toggle('hidden', state.holdings.length > 0);
  els.assetList.innerHTML = '';

  for (const holding of state.holdings) {
    const stats = holdingStats(holding);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'asset-card';
    button.addEventListener('click', () => openForm(holding.id));

    const displayName = holding.name?.trim() || holding.symbol.toUpperCase();
    const type = inferAssetType(holding);
    const symbol = type === 'crypto'
      ? baseSymbol(holding.symbol)
      : String(holding.symbol).toUpperCase();
    const quoteLabel = stats.quote?.error
      ? stats.quote.error
      : `${moneyText(stats.price, stats.quote?.currency || 'USD')} ${stats.quote?.marketState || ''}`;

    button.innerHTML = `
      <div>
        <div class="asset-name">${escapeHtml(displayName)}</div>
        <div class="asset-symbol">${escapeHtml(symbol)} · ${type === 'crypto' ? 'Crypto' : 'Stock'}</div>
      </div>
      <div>
        <div class="asset-value">${moneyText(stats.value, stats.quote?.currency || 'USD')}</div>
        <div class="asset-price">${escapeHtml(quoteLabel)}</div>
      </div>
      <div class="asset-meta">${stats.quantity} @ ${moneyText(stats.averageCost)}</div>
      <div class="asset-change ${stats.gain >= 0 ? 'positive' : 'negative'}">${signedMoneyText(stats.gain)} ${state.showCurrentValue && stats.gainPercent !== null ? percent(stats.gainPercent) : ''}</div>
    `;
    els.assetList.append(button);
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

async function persist() {
  state.holdings = aggregateHoldings(state.holdings);
  const saved = await api.saveState(state);
  state.refreshSeconds = saved.refreshSeconds;
  state.compact = saved.compact;
  state.showCurrentValue = saved.showCurrentValue !== false;
  state.displayMode = DISPLAY_MODES.includes(saved.displayMode) ? saved.displayMode : 'glass';
  state.accentColor = ACCENT_COLORS.includes(saved.accentColor) ? saved.accentColor : 'green';
  state.holdings = aggregateHoldings(saved.holdings);
}

async function refreshPrices() {
  if (!state.holdings.length) {
    prices = {};
    render();
    return;
  }

  els.shell.classList.add('syncing');
    els.refreshMenuButton.disabled = true;

  try {
    prices = await api.fetchPrices(state.holdings);
  } finally {
    els.refreshMenuButton.disabled = false;
    els.shell.classList.remove('syncing');
    render();
  }
}

function scheduleRefresh() {
  clearInterval(refreshTimer);
  const interval = Math.max(30, Number(state.refreshSeconds) || 60) * 1000;
  refreshTimer = setInterval(refreshPrices, interval);
}

function openForm(id = null) {
  editingId = id;
  const holding = state.holdings.find((item) => item.id === id);

  els.formTitle.textContent = holding ? 'Edit asset' : 'Add asset';
  els.deleteButton.classList.toggle('hidden', !holding);
  els.typeInput.value = holding ? inferAssetType(holding) : 'stock';
  els.symbolInput.value = holding?.symbol || '';
  els.quantityInput.value = holding?.quantity ?? '';
  els.costInput.value = holding?.averageCost ?? '';
  els.nameInput.value = holding?.name || '';
  els.form.classList.remove('hidden');
  els.symbolInput.focus();
}

function closeForm() {
  editingId = null;
  els.form.classList.add('hidden');
  els.form.reset();
}

function readFormHolding() {
  const symbol = els.symbolInput.value.trim().toUpperCase().replace('/', '-');
  const quantity = Number(els.quantityInput.value);
  const averageCost = Number(els.costInput.value);

  if (!symbol || !Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(averageCost) || averageCost < 0) {
    return null;
  }

  return {
    id: editingId || crypto.randomUUID(),
    type: els.typeInput.value === 'crypto' || COMMON_CRYPTO_SYMBOLS.has(baseSymbol(symbol)) ? 'crypto' : 'stock',
    symbol,
    quantity,
    averageCost,
    name: els.nameInput.value.trim()
  };
}

async function init() {
  const saved = await api.loadState();
  state.refreshSeconds = saved.refreshSeconds;
  state.compact = saved.compact;
  state.showCurrentValue = saved.showCurrentValue !== false;
  state.displayMode = DISPLAY_MODES.includes(saved.displayMode) ? saved.displayMode : 'glass';
  state.accentColor = ACCENT_COLORS.includes(saved.accentColor) ? saved.accentColor : 'green';
  state.holdings = aggregateHoldings(saved.holdings);

  const normalizedSaved = JSON.stringify(saved.holdings) !== JSON.stringify(state.holdings);
  if (normalizedSaved) {
    await persist();
  }

  els.settingsButton.addEventListener('click', (event) => {
    event.stopPropagation();
    setMenuOpen(els.settingsMenu.classList.contains('hidden'));
  });
  els.settingsMenu.addEventListener('click', (event) => event.stopPropagation());
  document.addEventListener('click', closeMenu);
  els.refreshMenuButton.addEventListener('click', async () => {
    closeMenu();
    await refreshPrices();
  });
  els.addMenuButton.addEventListener('click', () => {
    closeMenu();
    openForm();
  });
  els.visibilityMenuButton.addEventListener('click', async () => {
    state.showCurrentValue = !state.showCurrentValue;
    await persist();
    render();
  });
  els.displayModeMenuButton.addEventListener('click', async () => {
    const currentIndex = DISPLAY_MODES.indexOf(state.displayMode);
    state.displayMode = DISPLAY_MODES[(currentIndex + 1) % DISPLAY_MODES.length];
    await persist();
    await applyWindowMode();
    render();
  });
  for (const swatch of els.colorSwatches) {
    swatch.addEventListener('click', async () => {
      state.accentColor = ACCENT_COLORS.includes(swatch.dataset.accent) ? swatch.dataset.accent : 'green';
      await persist();
      render();
    });
  }
  els.cancelButton.addEventListener('click', closeForm);
  els.minimizeMenuButton.addEventListener('click', () => {
    closeMenu();
    api.minimize();
  });
  els.closeMenuButton.addEventListener('click', () => api.close());
  els.pinMenuButton.addEventListener('click', async () => {
    const enabled = await api.setAlwaysOnTop(!els.pinMenuButton.classList.contains('active'));
    els.pinMenuButton.classList.toggle('active', enabled);
  });

  els.deleteButton.addEventListener('click', async () => {
    state.holdings = state.holdings.filter((holding) => holding.id !== editingId);
    await persist();
    closeForm();
    await refreshPrices();
  });

  els.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const holding = readFormHolding();
    if (!holding) return;

    const existingIndex = state.holdings.findIndex((item) => item.id === holding.id);
    if (existingIndex >= 0) {
      state.holdings.splice(existingIndex, 1, holding);
    } else {
      state.holdings.push(holding);
    }

    await persist();
    closeForm();
    await refreshPrices();
  });

  render();
  await applyWindowMode();
  scheduleRefresh();
  await refreshPrices();
}

init().catch((error) => {
  console.error(error);
  els.lastUpdated.textContent = 'Startup error';
});
