# Portfolio Widget

Always-on-top Windows portfolio widget for tracking stocks and crypto from manually entered holdings.

## Features

- Compact always-on-top Electron widget
- Stock quotes from Yahoo Finance
- Crypto spot quotes from Coinbase
- Aggregates duplicate assets into one position
- Weighted average cost calculation
- Current value, gain/loss, and percent gain/loss
- Counter-only mode that collapses the native window
- Glass, counter, and classic display styles
- Accent color picker
- Hide/show value privacy toggle
- Read-only local API for agents

## Run

```powershell
npm install
npm start
```

## Development Checks

```powershell
npm run check
npm audit --omit=dev
```

## Local Agent API

The app starts a read-only API on `127.0.0.1:48732` while the widget is running.

The bearer token is generated locally and stored at:

```text
%APPDATA%\portfolio-widget\api-token.txt
```

Example:

```powershell
$token = Get-Content -Raw "$env:APPDATA\portfolio-widget\api-token.txt"
Invoke-RestMethod `
  -Uri "http://127.0.0.1:48732/api/portfolio" `
  -Headers @{ Authorization = "Bearer $($token.Trim())" }
```

Endpoints:

- `GET /api/health`
- `GET /api/portfolio`

## Data Model

Holdings are stored locally in:

```text
%APPDATA%\portfolio-widget\portfolio.json
```

The widget does not connect to brokerage accounts yet. Quantities and average costs are user-entered. Current prices are fetched from public quote endpoints.

## Notes

For automatic brokerage or exchange sync, add integrations such as Plaid/SnapTrade for investment accounts or exchange-specific APIs such as Coinbase Advanced Trade.
