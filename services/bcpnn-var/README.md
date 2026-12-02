# BCPNN VaR API

Serves the EXTRA-BRAIN UC2 Value-at-Risk BCPNN (KTH release `uc2-var-sp100-a-warm0-o1`)
to AlphaVision. The image is built **from** `bxai-backend` (extra-brain-intrinsic), so the
model code is byte-identical; only VaR forecasts are served here (explanations stay in bxai).

Values match bxai's precomputed results to 6 decimals (checked on AAPL windows ending
2019-12-31, 2020-03-31 and 2025-02-21).

## Run

```bash
# 1. bxai image (once):  cd ../extra-brain-intrinsic && docker compose build backend
# 2. in AlphaVision's .env:
#      COMPOSE_PROFILES=bcpnn
#      BCPNN_VOLUME=/path/to/xai-volume
#      BCPNN_VAR_API_URL=http://bcpnn-var:8000
docker compose up -d --build bcpnn-var
```

The backend's `post_start.sh` and daily scheduler run `compute_bcpnn_var.py`, which writes
`backend/data/bcpnn_var_results/bcpnn_var_dashboard.csv` (same layout as DeepVaR's file).
The first run backfills `BCPNN_VAR_BACKFILL_DAYS` (default 260) per ticker, about 75 s per
ticker on CPU; after that, one new day per ticker takes well under a second.

## API

Conventions: VaR is a **negative percentage** (−2.38 = a 2.38 % one-day loss), like DeepVaR.
A window is the 252 daily log returns up to and including `as_of`; its VaR forecasts the
next trading day.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/health` | | `{status, model_available, model_loaded, window}` |
| POST | `/var-series` | `{ticker?, log_returns[], dates[], start?}` | `{series: [{as_of, var95, var99}]}` |
| POST | `/calculate-var` | `{returns[], confidence_level: 0.95\|0.99, returns_are_log?}` | `{var, var_pct}` |

`/var-series` takes up to 2000 windows per call. Set `BCPNN_API_KEY` to require an `api_key`
field. The ~2 GB model loads on first use (~30 s) and is freed after
`BCPNN_IDLE_UNLOAD_S` idle seconds (default 900).
