import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { apiService } from "@/services/api";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface AssetSelectorProps {
  value: string;
  onChange: (value: string) => void;
}

/** Searchable stock picker (ticker, name or sector). */
export default function AssetSelector({ value, onChange }: AssetSelectorProps) {
  const [open, setOpen] = useState(false);
  const { data, isLoading, error } = useQuery({ queryKey: ["stocks"], queryFn: () => apiService.getStocks() });
  const stocks = data?.stocks || [];
  const current = stocks.find((s) => s.ticker === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={isLoading || !!error}
          className="h-10 w-full justify-between gap-2 border-slate-700 bg-slate-900/80 text-left font-normal hover:bg-slate-800 sm:w-72"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Search className="h-4 w-4 shrink-0 text-slate-500" />
            {error ? (
              <span className="text-red-300">Stocks unavailable</span>
            ) : isLoading ? (
              <span className="text-slate-500">Loading stocks…</span>
            ) : (
              <span className="truncate">
                <span className="font-semibold text-slate-100">{value}</span>
                {current && <span className="ml-2 text-slate-400">{current.name}</span>}
              </span>
            )}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[18rem] p-0" align="end">
        <Command
          filter={(itemValue, search) => (itemValue.toLowerCase().includes(search.toLowerCase()) ? 1 : 0)}
        >
          <CommandInput placeholder="Search ticker, company or sector…" />
          <CommandList className="max-h-80">
            <CommandEmpty>No matching stock.</CommandEmpty>
            <CommandGroup>
              {stocks.map((s) => (
                <CommandItem
                  key={s.ticker}
                  value={`${s.ticker} ${s.name} ${s.sector}`}
                  onSelect={() => {
                    onChange(s.ticker);
                    setOpen(false);
                  }}
                  className="gap-2"
                >
                  <Check className={cn("h-4 w-4", s.ticker === value ? "opacity-100" : "opacity-0")} />
                  <span className="w-14 font-semibold">{s.ticker}</span>
                  <span className="flex-1 truncate text-muted-foreground">{s.name}</span>
                  <span className="hidden text-[11px] text-muted-foreground/70 sm:inline">{s.sector}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
