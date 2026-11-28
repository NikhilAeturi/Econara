import { ExchangeRateQuote, IExchangeRateProvider } from "./types";

export class MemoryExchangeRateProvider implements IExchangeRateProvider {
  private readonly quotes = new Map<string, ExchangeRateQuote>();

  constructor(initialQuotes?: ExchangeRateQuote[]) {
    // Setup default realistic market rates
    const now = new Date().toISOString();
    this.setRate("EUR", "USD", 1.0850, "ecb_reference", now);
    this.setRate("GBP", "USD", 1.2720, "boe_reference", now);
    this.setRate("JPY", "USD", 0.0065, "boj_reference", now);
    this.setRate("CHF", "USD", 1.1350, "snb_reference", now);

    if (initialQuotes) {
      for (const q of initialQuotes) {
        this.quotes.set(`${q.fromCurrency.toUpperCase()}:${q.toCurrency.toUpperCase()}`, q);
      }
    }
  }

  public setRate(
    fromCurrency: string,
    toCurrency: string,
    rate: number,
    source = "manual",
    timestamp = new Date().toISOString()
  ): ExchangeRateQuote {
    const from = fromCurrency.toUpperCase();
    const to = toCurrency.toUpperCase();
    const quote: ExchangeRateQuote = {
      fromCurrency: from,
      toCurrency: to,
      rate,
      source,
      timestamp,
    };

    this.quotes.set(`${from}:${to}`, quote);

    // Also set reverse rate if not explicitly set
    if (rate > 0) {
      const reverseKey = `${to}:${from}`;
      if (!this.quotes.has(reverseKey)) {
        this.quotes.set(reverseKey, {
          fromCurrency: to,
          toCurrency: from,
          rate: 1 / rate,
          source: `${source}_reciprocal`,
          timestamp,
        });
      }
    }

    return quote;
  }

  public async getRate(
    fromCurrency: string,
    toCurrency: string,
    timestamp?: string
  ): Promise<ExchangeRateQuote> {
    const from = fromCurrency.toUpperCase();
    const to = toCurrency.toUpperCase();

    if (from === to) {
      return {
        fromCurrency: from,
        toCurrency: to,
        rate: 1.0,
        source: "identity",
        timestamp: timestamp || new Date().toISOString(),
      };
    }

    const key = `${from}:${to}`;
    const quote = this.quotes.get(key);
    if (quote) {
      return quote;
    }

    // Check reciprocal
    const reverseKey = `${to}:${from}`;
    const reverseQuote = this.quotes.get(reverseKey);
    if (reverseQuote && reverseQuote.rate > 0) {
      return {
        fromCurrency: from,
        toCurrency: to,
        rate: 1 / reverseQuote.rate,
        source: `${reverseQuote.source}_derived`,
        timestamp: timestamp || reverseQuote.timestamp,
      };
    }

    throw new Error(`No exchange rate found for currency pair ${from}/${to}`);
  }

  public async convert(
    amount: number,
    fromCurrency: string,
    toCurrency: string,
    timestamp?: string
  ): Promise<{ convertedAmount: number; quote: ExchangeRateQuote }> {
    const quote = await this.getRate(fromCurrency, toCurrency, timestamp);
    const convertedAmount = amount * quote.rate;
    return { convertedAmount, quote };
  }
}
