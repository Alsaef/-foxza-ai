// Pair catalogue. Display name (Bengali UI) -> OTCharts symbol per venue.
// OTC venue symbol format: EURUSD_otc ; forex venue: EURUSD (verify via /v1/symbols in Phase 2).

export interface PairInfo {
  name: string;
  category: string;
  otcSymbol: string | null;
  forexSymbol: string | null;
  pipSize: number;
}

const fx = (name: string, category: string): PairInfo => {
  const base = name.replace("/", "");
  return {
    name,
    category,
    otcSymbol: `${base}_otc`,
    forexSymbol: base,
    pipSize: name.includes("JPY") ? 0.01 : 0.0001,
  };
};

export const PAIRS: PairInfo[] = [
  ...["EUR/USD", "GBP/USD", "USD/JPY", "AUD/USD", "USD/CAD", "USD/CHF", "NZD/USD"].map((n) =>
    fx(n, "ফরেক্স মেজর"),
  ),
  ...[
    "EUR/GBP", "EUR/JPY", "GBP/JPY", "AUD/JPY", "AUD/CAD", "AUD/CHF", "CAD/JPY", "CHF/JPY",
    "EUR/AUD", "EUR/CAD", "EUR/CHF", "GBP/AUD", "GBP/CAD", "GBP/CHF", "NZD/JPY", "AUD/NZD",
    "CAD/CHF", "EUR/NZD", "GBP/NZD", "NZD/CAD", "NZD/CHF",
  ].map((n) => fx(n, "ফরেক্স ক্রস")),
  ...[
    "USD/BDT", "USD/INR", "USD/PKR", "USD/IDR", "USD/PHP", "USD/THB", "USD/SGD", "USD/ZAR",
    "USD/TRY", "USD/MXN", "USD/BRL", "USD/ARS", "USD/COP", "USD/EGP", "USD/NGN", "USD/DZD",
    "USD/CNH", "USD/RUB", "USD/VND", "USD/MYR", "USD/CLP", "USD/HKD",
  ].map((n) => fx(n, "এক্সোটিক")),
  { name: "Bitcoin", category: "ক্রিপ্টো", otcSymbol: "BTCUSD_otc", forexSymbol: "BTCUSD", pipSize: 1 },
  { name: "Ethereum", category: "ক্রিপ্টো", otcSymbol: "ETHUSD_otc", forexSymbol: "ETHUSD", pipSize: 0.1 },
  { name: "Litecoin", category: "ক্রিপ্টো", otcSymbol: "LTCUSD_otc", forexSymbol: "LTCUSD", pipSize: 0.01 },
  { name: "Ripple", category: "ক্রিপ্টো", otcSymbol: "XRPUSD_otc", forexSymbol: "XRPUSD", pipSize: 0.0001 },
  { name: "Solana", category: "ক্রিপ্টো", otcSymbol: "SOLUSD_otc", forexSymbol: "SOLUSD", pipSize: 0.01 },
  { name: "Dogecoin", category: "ক্রিপ্টো", otcSymbol: "DOGEUSD_otc", forexSymbol: "DOGEUSD", pipSize: 0.0001 },
  { name: "Cardano", category: "ক্রিপ্টো", otcSymbol: "ADAUSD_otc", forexSymbol: "ADAUSD", pipSize: 0.0001 },
  { name: "Polkadot", category: "ক্রিপ্টো", otcSymbol: "DOTUSD_otc", forexSymbol: "DOTUSD", pipSize: 0.001 },
  { name: "Chainlink", category: "ক্রিপ্টো", otcSymbol: "LINKUSD_otc", forexSymbol: "LINKUSD", pipSize: 0.001 },
  { name: "Toncoin", category: "ক্রিপ্টো", otcSymbol: "TONUSD_otc", forexSymbol: "TONUSD", pipSize: 0.001 },
  { name: "Avalanche", category: "ক্রিপ্টো", otcSymbol: "AVAXUSD_otc", forexSymbol: "AVAXUSD", pipSize: 0.001 },
  { name: "BNB", category: "ক্রিপ্টো", otcSymbol: "BNBUSD_otc", forexSymbol: "BNBUSD", pipSize: 0.01 },
  { name: "TRON", category: "ক্রিপ্টো", otcSymbol: "TRXUSD_otc", forexSymbol: "TRXUSD", pipSize: 0.0001 },
  { name: "Polygon", category: "ক্রিপ্টো", otcSymbol: "MATICUSD_otc", forexSymbol: "MATICUSD", pipSize: 0.0001 },
  { name: "Gold", category: "কমোডিটি", otcSymbol: "XAUUSD_otc", forexSymbol: "XAUUSD", pipSize: 0.1 },
  { name: "Silver", category: "কমোডিটি", otcSymbol: "XAGUSD_otc", forexSymbol: "XAGUSD", pipSize: 0.01 },
  { name: "Brent Oil", category: "কমোডিটি", otcSymbol: "UKOIL_otc", forexSymbol: "UKOIL", pipSize: 0.01 },
  { name: "WTI Oil", category: "কমোডিটি", otcSymbol: "USOIL_otc", forexSymbol: "USOIL", pipSize: 0.01 },
  { name: "Natural Gas", category: "কমোডিটি", otcSymbol: "NATGAS_otc", forexSymbol: "NATGAS", pipSize: 0.001 },
  { name: "Platinum", category: "কমোডিটি", otcSymbol: "XPTUSD_otc", forexSymbol: "XPTUSD", pipSize: 0.1 },
  { name: "Palladium", category: "কমোডিটি", otcSymbol: "XPDUSD_otc", forexSymbol: "XPDUSD", pipSize: 0.1 },
  ...[
    ["Apple", "#AAPL_otc"], ["Microsoft", "#MSFT_otc"], ["Tesla", "#TSLA_otc"], ["Amazon", "#AMZN_otc"],
    ["Google", "#GOOGL_otc"], ["Meta", "#META_otc"], ["Netflix", "#NFLX_otc"], ["Nvidia", "#NVDA_otc"],
    ["Intel", "#INTC_otc"], ["Boeing", "#BA_otc"], ["McDonald's", "#MCD_otc"], ["Coca-Cola", "#KO_otc"],
    ["Pfizer", "#PFE_otc"], ["Visa", "#V_otc"], ["Cisco", "#CSCO_otc"], ["Johnson & Johnson", "#JNJ_otc"],
  ].map(([name, sym]): PairInfo => ({
    name, category: "স্টক", otcSymbol: sym, forexSymbol: null, pipSize: 0.01,
  })),
];

export function findPair(name: string): PairInfo | undefined {
  const clean = name.replace(/\s+OTC$/i, "").trim().toLowerCase();
  return PAIRS.find((p) => p.name.toLowerCase() === clean);
}
