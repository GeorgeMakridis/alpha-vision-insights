# AlphaVision UI review

News rows show the publication date, source, signed FinBERT score, label and a direct route to LIME. The optional federated model stays on the time series. The news API does not return a separate federated score per article. Price, sentiment and volume use aligned panels with independent units and shared hover dates. The chart palette and money formatter are shared.

## Checks

Local Chrome used Vite and the existing FastAPI data loader in memory. Startup jobs were disabled to avoid writing VaR caches or running scheduled updates. External browser traffic was blocked. The two LIME states and assistant responses are simulations. The sample words illustrate the rendering and are not an inference about the displayed article.

- [x] Open and acknowledge the notice in a disposable browser profile. Inspect the dashboard, model status and disclaimer. Load About, Methodology, Disclaimer, Terms, Privacy, Licenses and the missing-route page.
- [x] Search and select MSFT. Load single-asset prices, news, risk metrics, VaR lines and backtesting. Toggle the visible VaR controls off and on. Verify chart paths and headline-count bars.
- [x] Open an explanation, display a simulated service failure, retry with illustrative word weights and dismiss the dialog.
- [x] Switch tabs, add a holding, toggle cash, reset draft weights, apply them and remove a holding. Capture the builder and allocation views.
- [x] Open the risk assistant, submit a simulated question, retry the identical payload after a 503, clear and close.
- [x] Check document width at 1440 and 375 px across captured views. The charts and tables retain their own containers.
- [x] Final lint, production build and TypeScript no-emit checks passed. The original baseline build passed but lint reported 22 errors. The next commit fixed frontend types and excluded the ignored files archive and Python virtual environment. Existing warnings include React Fast Refresh and bundle size.
- [ ] Real assistant and LIME responses, optional federated and intrinsic model services, external links and analytics delivery were not verified. No production service was contacted.
- [ ] Remaining checks include alternate periods, custom weight combinations, external legal links, model tooltips and a complete keyboard and WCAG audit.

The service layer also defines GET /health. Its changes are TypeScript annotations only. No backend change is needed for this UI. Per-headline federated attribution would require separate source data.

## Changed files

- UI_BASELINE.md
- UI_CHANGES.md
- docs/ui/after/about-1440.jpg
- docs/ui/after/about-375.jpg
- docs/ui/after/allocation-1440.jpg
- docs/ui/after/allocation-375.jpg
- docs/ui/after/asset-1440.jpg
- docs/ui/after/asset-375.jpg
- docs/ui/after/chat-1440.jpg
- docs/ui/after/chat-375.jpg
- docs/ui/after/disclaimer-1440.jpg
- docs/ui/after/disclaimer-375.jpg
- docs/ui/after/holdings-1440.jpg
- docs/ui/after/holdings-375.jpg
- docs/ui/after/licenses-1440.jpg
- docs/ui/after/licenses-375.jpg
- docs/ui/after/lime-1440.jpg
- docs/ui/after/lime-375.jpg
- docs/ui/after/methodology-1440.jpg
- docs/ui/after/methodology-375.jpg
- docs/ui/after/missing-1440.jpg
- docs/ui/after/missing-375.jpg
- docs/ui/after/notice-1440.jpg
- docs/ui/after/notice-375.jpg
- docs/ui/after/portfolio-1440.jpg
- docs/ui/after/portfolio-375.jpg
- docs/ui/after/privacy-1440.jpg
- docs/ui/after/privacy-375.jpg
- docs/ui/after/terms-1440.jpg
- docs/ui/after/terms-375.jpg
- docs/ui/after/words-1440.jpg
- docs/ui/after/words-375.jpg
- docs/ui/before/about-1440.jpg
- docs/ui/before/about-375.jpg
- docs/ui/before/allocation-1440.jpg
- docs/ui/before/allocation-375.jpg
- docs/ui/before/asset-1440.jpg
- docs/ui/before/asset-375.jpg
- docs/ui/before/chat-1440.jpg
- docs/ui/before/chat-375.jpg
- docs/ui/before/disclaimer-1440.jpg
- docs/ui/before/disclaimer-375.jpg
- docs/ui/before/holdings-1440.jpg
- docs/ui/before/holdings-375.jpg
- docs/ui/before/licenses-1440.jpg
- docs/ui/before/licenses-375.jpg
- docs/ui/before/lime-1440.jpg
- docs/ui/before/lime-375.jpg
- docs/ui/before/methodology-1440.jpg
- docs/ui/before/methodology-375.jpg
- docs/ui/before/missing-1440.jpg
- docs/ui/before/missing-375.jpg
- docs/ui/before/notice-1440.jpg
- docs/ui/before/notice-375.jpg
- docs/ui/before/portfolio-1440.jpg
- docs/ui/before/portfolio-375.jpg
- docs/ui/before/privacy-1440.jpg
- docs/ui/before/privacy-375.jpg
- docs/ui/before/terms-1440.jpg
- docs/ui/before/terms-375.jpg
- docs/ui/before/words-1440.jpg
- docs/ui/before/words-375.jpg
- eslint.config.js
- src/components/AssetChart.tsx
- src/components/AssetInfoCard.tsx
- src/components/AssetNewsHeadlines.tsx
- src/components/AssetVaRChart.tsx
- src/components/LimeWordHighlight.tsx
- src/components/NewsTrends.tsx
- src/components/PortfolioAssetSelector.tsx
- src/components/PortfolioChart.tsx
- src/components/PortfolioMetricsCard.tsx
- src/components/PortfolioVaRChart.tsx
- src/components/RiskChatbot.tsx
- src/components/SentimentPill.tsx
- src/components/VaRMetricsCard.tsx
- src/components/VaRSummaryStatistics.tsx
- src/components/layout/Section.tsx
- src/components/ui/card-gradient.tsx
- src/components/ui/command.tsx
- src/components/ui/textarea.tsx
- src/constants/chartTheme.ts
- src/constants/modelLabels.ts
- src/index.css
- src/pages/Index.tsx
- src/services/api.ts
- tailwind.config.ts

## Screenshots

| View | Desktop 1440 | Phone 375 |
|---|---|---|
| about | [before](docs/ui/before/about-1440.jpg) · [after](docs/ui/after/about-1440.jpg) | [before](docs/ui/before/about-375.jpg) · [after](docs/ui/after/about-375.jpg) |
| allocation | [before](docs/ui/before/allocation-1440.jpg) · [after](docs/ui/after/allocation-1440.jpg) | [before](docs/ui/before/allocation-375.jpg) · [after](docs/ui/after/allocation-375.jpg) |
| asset | [before](docs/ui/before/asset-1440.jpg) · [after](docs/ui/after/asset-1440.jpg) | [before](docs/ui/before/asset-375.jpg) · [after](docs/ui/after/asset-375.jpg) |
| chat | [before](docs/ui/before/chat-1440.jpg) · [after](docs/ui/after/chat-1440.jpg) | [before](docs/ui/before/chat-375.jpg) · [after](docs/ui/after/chat-375.jpg) |
| disclaimer | [before](docs/ui/before/disclaimer-1440.jpg) · [after](docs/ui/after/disclaimer-1440.jpg) | [before](docs/ui/before/disclaimer-375.jpg) · [after](docs/ui/after/disclaimer-375.jpg) |
| holdings | [before](docs/ui/before/holdings-1440.jpg) · [after](docs/ui/after/holdings-1440.jpg) | [before](docs/ui/before/holdings-375.jpg) · [after](docs/ui/after/holdings-375.jpg) |
| licenses | [before](docs/ui/before/licenses-1440.jpg) · [after](docs/ui/after/licenses-1440.jpg) | [before](docs/ui/before/licenses-375.jpg) · [after](docs/ui/after/licenses-375.jpg) |
| lime | [before](docs/ui/before/lime-1440.jpg) · [after](docs/ui/after/lime-1440.jpg) | [before](docs/ui/before/lime-375.jpg) · [after](docs/ui/after/lime-375.jpg) |
| methodology | [before](docs/ui/before/methodology-1440.jpg) · [after](docs/ui/after/methodology-1440.jpg) | [before](docs/ui/before/methodology-375.jpg) · [after](docs/ui/after/methodology-375.jpg) |
| missing | [before](docs/ui/before/missing-1440.jpg) · [after](docs/ui/after/missing-1440.jpg) | [before](docs/ui/before/missing-375.jpg) · [after](docs/ui/after/missing-375.jpg) |
| notice | [before](docs/ui/before/notice-1440.jpg) · [after](docs/ui/after/notice-1440.jpg) | [before](docs/ui/before/notice-375.jpg) · [after](docs/ui/after/notice-375.jpg) |
| portfolio | [before](docs/ui/before/portfolio-1440.jpg) · [after](docs/ui/after/portfolio-1440.jpg) | [before](docs/ui/before/portfolio-375.jpg) · [after](docs/ui/after/portfolio-375.jpg) |
| privacy | [before](docs/ui/before/privacy-1440.jpg) · [after](docs/ui/after/privacy-1440.jpg) | [before](docs/ui/before/privacy-375.jpg) · [after](docs/ui/after/privacy-375.jpg) |
| terms | [before](docs/ui/before/terms-1440.jpg) · [after](docs/ui/after/terms-1440.jpg) | [before](docs/ui/before/terms-375.jpg) · [after](docs/ui/after/terms-375.jpg) |
| words | [before](docs/ui/before/words-1440.jpg) · [after](docs/ui/after/words-1440.jpg) | [before](docs/ui/before/words-375.jpg) · [after](docs/ui/after/words-375.jpg) |

## Initial single-asset backtest review (before backend correction)

Before [desktop](docs/ui/after/asset-1440.jpg) · [phone](docs/ui/after/asset-375.jpg). After [desktop](docs/ui/after/backtest-1440.jpg) · [phone](docs/ui/after/backtest-375.jpg). New captures use synthetic DEMO data in the isolated component.

- [x] Tested 95% and 99% selection, shared dates, reading guide, repetition warning and page width at 1440 and 375 px in Chrome.
- [x] Retained four models, sample counts, observed and expected breaches, LR, average excess loss, hints and disclaimer. Added directional Kupiec coverage, Christoffersen independence and mean pinball loss. Use 5% significance and warn below five expected breaches. Excluded rows break transitions. Flag 20 consecutive identical thresholds or a whole shorter sample of at least five.
- [x] Ran Node and backend tests, TypeScript, lint and production build. No endpoint or model changes.
- [ ] Live backend and unrelated views remain unverified in this review. Startup jobs may write to protected files.

### Local DeepVaR audit

At 843685b, backend/main.py indexes forecasts by origin and target. On 440 of 441 AAPL trading targets another row overwrote the intended row. The 95% threshold differed on 167. The stock series can also fall back to stale cached forecasts. Index by next_date only, omit targets without an observed trading return and compute breaches against the same realised return displayed in the chart. Do not shift weekend predictions onto Monday. Remove the provisional notice after validating the corrected service.

Across 49,358 saved forecasts, 15,291 targets did not match trading observations. The daily calendar includes forward-filled dates. The historical generator in backend/deepvar/deepar.py can reuse its last prediction when the forecast list runs out. AAPL has 364 identical initial daily 95% thresholds. Review rolling forecast origins before ranking models. No saved forecasts were changed.

A read-only target-date comparison for AAPL over the latest 60 trading observations still found zero 95% breaches versus three expected (approximate Kupiec p = 0.0131). The small sample limits inference.

## Corrected DeepVaR backtest

Local AAPL response for the last 252 trading days · [desktop](docs/ui/after/aligned-1440.jpg) · [phone](docs/ui/after/aligned-375.jpg)

The full backtest previously used one terminal evaluation forecast per ticker for all 364 transitions of a 365-day window. Full and incremental runs now predict each trading target separately with context ending on the preceding calendar day. The saved model still uses daily, forward-filled inputs. Weekend and holiday targets are excluded. The loader requires a unique one-day target with a realised return and ignores cached DeepVaR fields. The stock endpoints use revised feed prices and recalculate breaches against those observed returns. Missing forecasts appear as gaps. Portfolio thresholds require forecasts for every holding with nonzero weight.

The loader excludes legacy blocks with at least 364 consecutive calendar targets sharing both quantiles, mean and median. This removes the known invalid history in memory. It does not repair shorter fragments or backfill history. Keep the affected dates excluded unless a separate historical rebuild is approved and the model training cutoff is verified.

- [x] Validated 14,567 retained ticker/date pairs against local prices and forecast targets at both levels. The loader excluded 28,392 repeated rows across 78 tickers before filtering out remaining non-trading targets.
- [x] Replayed the affected interval in memory using the saved model for 76 tickers with complete current price histories. Each had 250 trading targets, at least 249 distinct 95% thresholds and 250 distinct 99% thresholds. This verifies the prediction path, not historical training independence.
- [x] Compared cached and freshly calculated stock API results for AAPL and MSFT over 60 and 252 days. Tested weighted portfolios, missing targets, duplicate dates, stale snapshots, health under load and rolling contexts. All 17 backend tests and four frontend statistics tests passed with the declared Lightning package supplied temporarily.
- [x] Verified confidence switching, shared dates, guide and page width in isolated Chrome using the local ASGI response at both widths. AAPL at 95% had 2 breaches over 191 eligible observations, with 9.55 expected. The latest 60 trading days still had zero.
- [ ] Production, scheduled training, data writes and unrelated live workflows were outside this local verification. No files in the data or model directories were regenerated.

## UC2 explanations, sentiment and risk periods · 21 December 2026

Before [stock](docs/ui/after/asset-1440.jpg) · [phone](docs/ui/after/asset-375.jpg). After [intrinsic desktop](docs/ui/after/uc2-intrinsic-1440.jpg) · [intrinsic phone](docs/ui/after/uc2-intrinsic-375.jpg) · [portfolio desktop](docs/ui/after/uc2-portfolio-1440.jpg) · [portfolio phone](docs/ui/after/uc2-portfolio-375.jpg).

### Local verification

- [x] Tested real KTH UC2 weights and the intrinsic adapter in process with local prices, using Python 3.9 compatible type annotations in the test harness. AAPL and MSFT windows ending 14 and 15 December yielded four distinct input digests. Both quantiles matched the saved 15 and 16 December forecasts within 0.000001 percentage points. All three PNGs rendered. The client now sends just returns and dates. The UI requests the preceding trading day, checks both quantiles and shows the target and window end separately.
- [x] Tested the built dashboard at 1440 and 375 px against a loopback backend with startup jobs disabled. A deliberately incorrect explanation was rejected. Retry succeeded. Checked missing BCPNN chart points, 95/99% selection, shared dates, LIME dialog, draft removal, applied 50/50 AAPL and MSFT weights and both portfolio quantiles against chart responses. Period controls agreed on 10, 42 and 251 trading observations for 14, 60 and 365 calendar days. API request shapes remain unchanged. Performance metrics still use full history. The portfolio threshold is the existing weighted constituent estimate.
- [x] Ran 22 backend tests, six frontend tests, TypeScript, lint and production build. Nine existing lint warnings remain. Browser tests supplied controlled responses for external LIME and federated scores. No production changes, training or persistent data updates.

### Federated sentiment validation before rollout

The local feature schema and reference training code use Negative, Neutral, Positive in that order. On 752 local AAPL, MSFT and GOOGL articles, 691 previously omitted the headline. Including it raised median active features from 35 to 46. No input had zero active features. This does not establish the cause of the positive distribution. Sentiment now uses a trailing five-trading-day mean, omits missing scores and cannot pull later news into earlier points. The native service serializes access to its shared simulator and scratch files.

- [ ] The local system lacks the CUDA runtime and federated checkpoint. On a GPU test instance, confirm the served checkpoint and feature schema match training. Inspect raw results before averaging. Submit the same texts alone, in a batch and in reverse order. Compare labels, known feature counts, probabilities and signed scores. Use a labelled sample to assess model quality. Do not shift scores to force a balanced distribution.

Example read-only inference request inside the test environment with UC2_SENTIMENT_URL configured:

~~~sh
curl -fsS "$UC2_SENTIMENT_URL/predict" -H 'Content-Type: application/json' \
  -d '{"texts":["The company reported record profits and raised its outlook.","The company scheduled its annual meeting for Tuesday.","The company reported a major loss and cut its outlook."]}'
~~~

For Kubernetes, rebuild the AlphaVision frontend, backend and UC2 sentiment consumer. The BXAI resolver and the BCPNN VaR image were unchanged. Check two consecutive forecast windows after rollout. Historical forecasts may disagree if an upstream price revision changed the input. The UI withholds inconsistent explanations.
