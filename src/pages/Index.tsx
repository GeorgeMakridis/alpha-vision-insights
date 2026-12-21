import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import AssetSelector from "@/components/AssetSelector";
import AssetInfoCard from "@/components/AssetInfoCard";
import AssetChart from "@/components/AssetChart";
import AssetVaRChart from "@/components/AssetVaRChart";
import VaRSummaryStatistics from "@/components/VaRSummaryStatistics";
import PortfolioAssetSelector from "@/components/PortfolioAssetSelector";
import PortfolioMetricsCard from "@/components/PortfolioMetricsCard";
import PortfolioAllocationChart from "@/components/PortfolioAllocationChart";
import PortfolioChart from "@/components/PortfolioChart";
import PortfolioVaRChart from "@/components/PortfolioVaRChart";
import AssetNewsHeadlines from "@/components/AssetNewsHeadlines";
import RiskChatbot from "@/components/RiskChatbot";
import ComplianceStrip from "@/components/legal/ComplianceStrip";
import ModelStatusBar from "@/components/layout/ModelStatusBar";
import SiteFooter from "@/components/layout/SiteFooter";
import { apiService } from "@/services/api";
import { TAGLINE } from "@/constants/legal";
import { BarChart, TrendingUp } from "lucide-react";

function weightsMatch(
  a: Record<string, number>,
  b: Record<string, number>
): boolean {
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => Math.abs((a[k] ?? 0) - (b[k] ?? 0)) < 1e-6);
}

const Index = () => {
  // Asset Analysis state
  const [selectedAsset, setSelectedAsset] = useState<string>("AAPL");
  const [selectedDays, setSelectedDays] = useState<number>(60); // Default period for charts and backtesting
  
  // Portfolio Analysis state
  const [selectedPortfolioAssets, setSelectedPortfolioAssets] = useState<string[]>([]);
  const [portfolioWeights, setPortfolioWeights] = useState<Record<string, number>>({});
  const [portfolioDays, setPortfolioDays] = useState<number>(60); // Default period for portfolio charts
  const [tempWeights, setTempWeights] = useState<Record<string, number>>({});
  const [includeCash, setIncludeCash] = useState<boolean>(false);
  const [appliedIncludeCash, setAppliedIncludeCash] = useState<boolean>(false);
  const [cashWeight, setCashWeight] = useState<number>(0);
  
  // API queries for data fetching
  const { data: stocksData, isLoading: stocksLoading } = useQuery({
    queryKey: ['stocks'],
    queryFn: () => apiService.getStocks(),
  });
  
  // Initialize with some default portfolio assets
  useEffect(() => {
    const defaultAssets = ["AAPL", "MSFT", "GOOGL"];
    setSelectedPortfolioAssets(defaultAssets);
    
    // Set equal weights initially
    const equalWeight = 1 / defaultAssets.length;
    const initialWeights: Record<string, number> = {};
    defaultAssets.forEach(ticker => {
      initialWeights[ticker] = equalWeight;
    });
    setPortfolioWeights(initialWeights);
    setTempWeights(initialWeights);
  }, []);
  
  // Handle asset selection - automatically add to portfolio
  const handleAssetSelect = (ticker: string) => {
    setSelectedAsset(ticker);
    
    // Automatically add to portfolio if not already included
    if (!selectedPortfolioAssets.includes(ticker)) {
      const newPortfolioAssets = [...selectedPortfolioAssets, ticker];
      setSelectedPortfolioAssets(newPortfolioAssets);

      const equalWeight = 1 / newPortfolioAssets.length;
      const newWeights: Record<string, number> = {};
      newPortfolioAssets.forEach((asset) => {
        newWeights[asset] = equalWeight;
      });
      setTempWeights(newWeights);
    }
  };
  
  // Handle portfolio asset selection
  const handlePortfolioAssetSelect = (ticker: string, selected: boolean) => {
    if (selected) {
      // Add the asset to the portfolio
      setSelectedPortfolioAssets(prev => {
        const newAssets = [...prev, ticker];
        
        // Update temp weights with equal distribution
        setTempWeights((prevWeights) => {
          const newWeights: Record<string, number> = {};
          const equalWeight = 1 / newAssets.length;
          newAssets.forEach((t) => {
            newWeights[t] = equalWeight;
          });
          return newWeights;
        });

        return newAssets;
      });
    } else {
      // Remove the asset from the portfolio
      setSelectedPortfolioAssets(prev => {
        const newAssets = prev.filter(t => t !== ticker);
        
        // Update temp weights
        setTempWeights((prevWeights) => {
          const newWeights: Record<string, number> = {};
          if (newAssets.length > 0) {
            const equalWeight = 1 / newAssets.length;
            newAssets.forEach((t) => {
              newWeights[t] = equalWeight;
            });
          }
          return newWeights;
        });

        return newAssets;
      });
    }
  };
  
  // Handle portfolio weight change (temporary, doesn't auto-normalize)
  const handleWeightChange = (ticker: string, weight: number) => {
    setTempWeights(prev => {
      const newWeights = { ...prev, [ticker]: weight / 100 }; // Store as decimal
      return newWeights;
    });
  };

  const handleApplyWeights = () => {
    const totalAllocated = Object.values(tempWeights).reduce((sum, w) => sum + w, 0);

    if (totalAllocated > 1) {
      alert(`Total allocation (${(totalAllocated * 100).toFixed(1)}%) exceeds 100%. Please adjust weights.`);
      return;
    }

    if (includeCash) {
      const applied: Record<string, number> = {};
      Object.keys(tempWeights).forEach((ticker) => {
        applied[ticker] = tempWeights[ticker];
      });
      setPortfolioWeights(applied);
      setCashWeight(Math.max(0, 1 - totalAllocated));
      setAppliedIncludeCash(true);
      return;
    }

    setAppliedIncludeCash(false);
    setCashWeight(0);

    if (totalAllocated <= 0) {
      alert("Please allocate at least some weight to your selected assets.");
      return;
    }

    const applied: Record<string, number> = {};
    if (Math.abs(totalAllocated - 1) < 1e-6) {
      Object.keys(tempWeights).forEach((ticker) => {
        applied[ticker] = tempWeights[ticker];
      });
    } else {
      Object.keys(tempWeights).forEach((ticker) => {
        applied[ticker] = tempWeights[ticker] / totalAllocated;
      });
      alert(
        `Allocated ${(totalAllocated * 100).toFixed(1)}% to equities; scaled to 100% invested for risk metrics.`
      );
    }
    setPortfolioWeights(applied);
  };

  const handleResetWeights = () => {
    if (selectedPortfolioAssets.length === 0) return;
    const equalWeight = 1 / selectedPortfolioAssets.length;
    const newTempWeights: Record<string, number> = {};
    selectedPortfolioAssets.forEach((ticker) => {
      newTempWeights[ticker] = equalWeight;
    });
    setTempWeights(newTempWeights);
  };

  const tempTotal = Object.values(tempWeights).reduce((sum, w) => sum + w, 0);
  const draftCashWeight = includeCash ? Math.max(0, 1 - tempTotal) : 0;
  const hasPendingChanges =
    !weightsMatch(tempWeights, portfolioWeights) ||
    includeCash !== appliedIncludeCash ||
    (appliedIncludeCash && Math.abs(cashWeight - draftCashWeight) > 1e-4);

  // Risk requests must use one applied snapshot while holdings are being edited.
  const appliedAssets = Object.keys(portfolioWeights);
  const pieWeights = hasPendingChanges ? tempWeights : portfolioWeights;
  const pieCashWeight = hasPendingChanges ? draftCashWeight : cashWeight;
  const pieIncludeCash = hasPendingChanges ? includeCash : appliedIncludeCash;

  return (
    <div className="min-h-screen bg-[#0a0e1a] text-slate-100 antialiased">
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#0a0e1a]/90 backdrop-blur supports-[backdrop-filter]:bg-[#0a0e1a]/75">
        <div className="container mx-auto flex max-w-7xl items-center justify-between gap-6 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-sky-500">
              <TrendingUp className="h-4 w-4 text-white" strokeWidth={2.5} />
            </div>
            <div className="leading-tight">
              <h1 className="text-base font-semibold tracking-tight text-slate-50">AlphaVision</h1>
              <p className="text-[11px] text-slate-500">S&amp;P 100 risk analytics · EXTRA-BRAIN</p>
            </div>
          </div>
          <p className="hidden max-w-md text-right text-xs text-slate-500 lg:block">{TAGLINE}</p>
        </div>
        <ModelStatusBar />
      </header>

      <ComplianceStrip />

      <main className="container mx-auto max-w-7xl px-4 py-8">
        <Tabs defaultValue="asset-analysis" className="space-y-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-slate-50">Risk analytics</h2>
              <p className="mt-1 text-sm text-slate-400">
                Value-at-Risk from statistical, deep-learning and neuromorphic (BCPNN) models, with explainable
                news sentiment.
              </p>
            </div>
            <TabsList className="h-10 border border-slate-800 bg-slate-900/80 p-1">
              <TabsTrigger
                value="asset-analysis"
                className="gap-2 px-4 data-[state=active]:bg-[var(--brand)] data-[state=active]:text-white"
              >
                <BarChart className="h-4 w-4" />
                Single asset
              </TabsTrigger>
              <TabsTrigger
                value="portfolio-analysis"
                className="gap-2 px-4 data-[state=active]:bg-[var(--brand)] data-[state=active]:text-white"
              >
                <TrendingUp className="h-4 w-4" />
                Portfolio
              </TabsTrigger>
            </TabsList>
          </div>

          {/* Asset Analysis Tab */}
          <TabsContent value="asset-analysis" className="mt-0 space-y-6">
            <AssetInfoCard
              ticker={selectedAsset}
              selector={<AssetSelector value={selectedAsset} onChange={handleAssetSelect} />}
            />
            
            <AssetVaRChart key={selectedAsset}
              ticker={selectedAsset} 
              days={selectedDays} 
              onDaysChange={setSelectedDays}
            />
            
            <VaRSummaryStatistics 
              ticker={selectedAsset} 
              days={selectedDays}
            />
            
            <AssetChart ticker={selectedAsset} days={selectedDays} onDaysChange={setSelectedDays} />
            
            <AssetNewsHeadlines ticker={selectedAsset} days={selectedDays} />
          </TabsContent>
          
          {/* Portfolio Analysis Tab */}
          <TabsContent value="portfolio-analysis" className="mt-0 space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-1">
                <PortfolioAssetSelector
                  selectedAssets={selectedPortfolioAssets}
                  weights={portfolioWeights}
                  tempWeights={tempWeights}
                  includeCash={includeCash}
                  hasPendingChanges={hasPendingChanges}
                  onSelectAsset={handlePortfolioAssetSelect}
                  onWeightChange={handleWeightChange}
                  onIncludeCashChange={setIncludeCash}
                  onApplyWeights={handleApplyWeights}
                  onResetWeights={handleResetWeights}
                />
              </div>
              
              <div className="lg:col-span-2 space-y-6">
                <PortfolioMetricsCard
                  days={portfolioDays}
                  selectedAssets={appliedAssets}
                  weights={portfolioWeights}
                  cashWeight={cashWeight}
                />
                
                <PortfolioAllocationChart
                  selectedAssets={selectedPortfolioAssets}
                  weights={pieWeights}
                  includeCash={pieIncludeCash}
                  cashWeight={pieCashWeight}
                  preview={hasPendingChanges}
                />
              </div>
            </div>
            
            <PortfolioVaRChart
              selectedAssets={appliedAssets}
              weights={portfolioWeights}
              cashWeight={cashWeight}
              days={portfolioDays}
              onDaysChange={setPortfolioDays}
            />
            
            <PortfolioChart
              onDaysChange={setPortfolioDays}
              selectedAssets={appliedAssets}
              weights={portfolioWeights}
              cashWeight={cashWeight}
              days={portfolioDays}
            />
          </TabsContent>
        </Tabs>
      </main>
      
      <SiteFooter />

      <RiskChatbot
        selectedAsset={selectedAsset}
        portfolioAssets={appliedAssets}
        portfolioWeights={portfolioWeights}
        cashWeight={cashWeight}
      />
    </div>
  );
};

export default Index;
