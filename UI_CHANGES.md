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
