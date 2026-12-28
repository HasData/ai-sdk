import { type Tool, tool } from 'ai';
import { z } from 'zod';
import { type HasDataOptions, request } from './client.js';
import { compact, fitResponse, truncateText } from './compact.js';

type Json = Record<string, any>;

const list = (value: unknown): Json[] => (Array.isArray(value) ? value : []);

const country = z.string().optional().describe('Two-letter country code to search from, for example us, gb or de');
const language = z.string().optional().describe('Language code of the results, for example en, de, pt-br or zh-cn');

const languageCode = (code?: string) => (code?.toLowerCase() === 'zh' ? 'zh-cn' : code?.toLowerCase());

export interface GoogleSearchInput {
  query: string;
  country?: string;
  language?: string;
  timeRange?: 'day' | 'week' | 'month' | 'year';
  page?: number;
}

export interface GoogleSearchResult {
  title: string;
  url: string;
  snippet?: string;
  date?: string;
}

export interface GoogleSearchOutput {
  /** What was cut to fit `maxCharacters`. */
  truncated?: string;
  results: GoogleSearchResult[];
  /** Direct answer Google shows above the results. */
  answer?: string;
  aiOverview?: { text: string; sources: { title?: string; url: string }[] };
  knowledgeGraph?: { title?: string; description?: string; facts?: Record<string, string> };
  relatedQuestions?: string[];
}

/** Text of nested blocks such as AI Overview paragraphs and lists. */
function blockText(blocks: unknown): string {
  return list(blocks)
    .map((block) => [block.title, block.snippet, blockText(block.list)].filter(Boolean).join('\n'))
    .filter(Boolean)
    .join('\n');
}

/** The first answer box: a short answer, a quoted snippet or a table. */
function answerText(boxes: unknown): string | undefined {
  const box = list(boxes)[0];
  if (!box) return undefined;
  const rows = [box.table?.headers, ...list(box.table?.rows)].filter(Array.isArray).map((row) => row.join(' | '));
  return [box.title, box.answer ?? box.snippet, box.detail, ...rows, box.link].filter(Boolean).join('\n') || undefined;
}

/** Live Google results: links, snippets, the direct answer and AI Overview. */
export function googleSearch(options: HasDataOptions = {}): Tool<GoogleSearchInput, GoogleSearchOutput> {
  return tool({
    description:
      options.description ??
      'Search Google and get live results: titles, URLs, snippets, the direct answer and AI Overview when Google shows them. ' +
        'Use it for current facts, news, products, companies and to find pages worth reading.',
    inputSchema: z.object({
      query: z.string().describe('Search query, Google operators such as site: work'),
      country,
      language,
      timeRange: z.enum(['day', 'week', 'month', 'year']).optional().describe('Only results from the last day, week, month or year'),
      page: z.number().int().min(1).optional().describe('Page of results, starts at 1'),
    }),
    execute: async ({ query, country, language, timeRange, page }: GoogleSearchInput, { abortSignal }): Promise<GoogleSearchOutput> => {
      const data = (await request(
        {
          method: 'GET',
          url: 'https://api.hasdata.com/scrape/google-light/serp',
          names: { query: 'q', country: 'gl', language: 'hl' },
        },
        {
          query,
          country: country?.toLowerCase(),
          language: languageCode(language),
          tbs: timeRange && `qdr:${timeRange[0]}`,
          start: page && page > 1 ? (page - 1) * 10 : undefined,
        },
        options,
        abortSignal,
      )) as Json;

      const overview = blockText(data.aiOverview?.textBlocks);
      const graph: Json | undefined = data.knowledgeGraph;
      const { results = [], ...extras } = compact<GoogleSearchOutput>({
        answer: answerText(data.answerBox),
        aiOverview: overview
          ? {
              text: overview,
              sources: list(data.aiOverview.references).map((source) => compact({ title: source.title, url: source.link })),
            }
          : undefined,
        knowledgeGraph:
          graph &&
          compact({
            title: graph.title,
            description: graph.description?.snippet,
            facts: Object.fromEntries(list(graph.attributes).map(({ name, value }) => [name, value])),
          }),
        results: list(data.organicResults).map((result) =>
          compact({ title: result.title, url: result.link, snippet: result.snippet, date: result.date }),
        ),
        relatedQuestions: list(data.relatedQuestions).map((item) => item.question),
      });
      return fitResponse({ ...extras, results }, options.maxCharacters) as GoogleSearchOutput;
    },
  });
}

export interface ScrapeWebPageInput {
  url: string;
}

export interface ScrapeWebPageOutput {
  url: string;
  /** HTTP status of the page itself. */
  statusCode?: number;
  title?: string;
  description?: string;
  /** The page as Markdown. */
  content: string;
  truncated?: string;
}

const WEB_SCRAPING = { method: 'POST', url: 'https://api.hasdata.com/scrape/web' } as const;

/** Any public web page or document (PDF, Word, Excel, PowerPoint) as Markdown. */
export function scrapeWebPage(options: HasDataOptions = {}): Tool<ScrapeWebPageInput, ScrapeWebPageOutput> {
  return tool({
    description:
      options.description ??
      'Read a public web page as Markdown, pages that need JavaScript included. ' +
        'PDF, Word, Excel and PowerPoint files are returned as text. Use it when you know the URL and need the content.',
    inputSchema: z.object({
      url: z.string().describe('Full URL of the page, with https://'),
    }),
    execute: async ({ url }: ScrapeWebPageInput, { abortSignal }): Promise<ScrapeWebPageOutput> => {
      const data = (await request(
        WEB_SCRAPING,
        { url, autoMode: true, extractMeta: true, outputFormat: ['markdown', 'json'] },
        options,
        abortSignal,
      )) as Json | string;
      // `params` may ask for one format, then the API returns the page itself
      const page: Json = typeof data === 'string' ? { markdown: data } : data;
      const markdown = String(page.markdown ?? page.text ?? page.content ?? '');
      const { text, truncated } = truncateText(markdown, options.maxCharacters);
      return compact<ScrapeWebPageOutput>({
        url,
        statusCode: page.statusCode,
        title: page.metadata?.title,
        description: page.metadata?.description,
        content: text || 'The page has no text.',
        truncated: truncated ? `first ${text.length} of ${markdown.length} characters` : undefined,
      });
    },
  });
}

export interface ExtractFromWebPageInput {
  url: string;
  fields: { name: string; type: 'string' | 'number' | 'boolean' | 'list'; description: string }[];
}

export interface ExtractFromWebPageOutput {
  /** What was cut to fit `maxCharacters`. */
  truncated?: string;
  url: string;
  /** HTTP status of the page itself. */
  statusCode: number;
  data: Record<string, unknown>;
}

/** Named fields from a web page, found by AI on the HasData side. */
export function extractFromWebPage(options: HasDataOptions = {}): Tool<ExtractFromWebPageInput, ExtractFromWebPageOutput> {
  return tool({
    description:
      options.description ??
      'Get specific fields from a web page as JSON, for example price, author or a list of plan names. ' +
        'Use it instead of reading the whole page when you know which facts you need.',
    inputSchema: z.object({
      url: z.string().describe('Full URL of the page, with https://'),
      fields: z
        .array(
          z.object({
            name: z.string().describe('Name of the field in the result, in camelCase'),
            type: z.enum(['string', 'number', 'boolean', 'list']).describe('list is a list of strings'),
            description: z.string().describe('What to put in the field'),
          }),
        )
        .min(1)
        .describe('Fields to find on the page'),
    }),
    execute: async ({ url, fields }: ExtractFromWebPageInput, { abortSignal }): Promise<ExtractFromWebPageOutput> => {
      const data = (await request(
        WEB_SCRAPING,
        {
          url,
          autoMode: true,
          outputFormat: ['json'],
          aiExtractRules: Object.fromEntries(
            fields.map(({ name, type, description }) => [
              name,
              { type, description, ...(type === 'list' ? { output: 'string' } : {}) },
            ]),
          ),
        },
        options,
        abortSignal,
      )) as Json;
      return fitResponse(
        { url, statusCode: data.statusCode, data: data.aiResponse ?? {} },
        options.maxCharacters,
      ) as ExtractFromWebPageOutput;
    },
  });
}

export interface GoogleMapsSearchInput {
  query: string;
  latitude?: number;
  longitude?: number;
  country?: string;
  language?: string;
}

export interface GoogleMapsPlace {
  title: string;
  /** Pass it to `googleMapsPlace` or `googleMapsReviews` for more about the place. */
  placeId?: string;
  type?: string;
  address?: string;
  phone?: string;
  website?: string;
  rating?: number;
  reviews?: number;
  price?: string;
  openState?: string;
  description?: string;
  latitude?: number;
  longitude?: number;
}

export interface GoogleMapsSearchOutput {
  /** What was cut to fit `maxCharacters`. */
  truncated?: string;
  places: GoogleMapsPlace[];
}

/** Places on Google Maps with contacts, ratings and coordinates. */
export function googleMapsSearch(options: HasDataOptions = {}): Tool<GoogleMapsSearchInput, GoogleMapsSearchOutput> {
  return tool({
    description:
      options.description ??
      'Find businesses and places on Google Maps: name, address, phone, website, rating, number of reviews and opening status.',
    inputSchema: z.object({
      query: z.string().describe('What to find, with the place name when you have no coordinates: "coffee shops in Austin, TX"'),
      latitude: z.number().optional().describe('Latitude of the search center, only together with longitude'),
      longitude: z.number().optional().describe('Longitude of the search center, only together with latitude'),
      country,
      language,
    }),
    execute: async ({ query, latitude, longitude, country, language }: GoogleMapsSearchInput, { abortSignal }): Promise<GoogleMapsSearchOutput> => {
      const data = (await request(
        {
          method: 'GET',
          url: 'https://api.hasdata.com/scrape/google-maps/search',
          names: { query: 'q', country: 'gl', language: 'hl' },
        },
        {
          query,
          ll: latitude !== undefined && longitude !== undefined ? `@${latitude},${longitude},14z` : undefined,
          country: country?.toLowerCase(),
          language: languageCode(language),
        },
        options,
        abortSignal,
      )) as Json;
      const places = list(data.localResults).map((place) =>
          compact({
            title: place.title,
            placeId: place.placeId,
            type: place.type,
            address: place.address,
            phone: place.phone,
            website: place.website,
            rating: place.rating,
            reviews: place.reviews,
            price: place.price,
            openState: place.openState,
            description: place.description,
            latitude: place.gpsCoordinates?.latitude,
            longitude: place.gpsCoordinates?.longitude,
          }),
        );
      return fitResponse({ places }, options.maxCharacters) as GoogleMapsSearchOutput;
    },
  });
}

/** The four main tools under their own names, ready to pass as `tools`. */
export function hasdataTools(options: Omit<HasDataOptions, 'params' | 'description'> = {}) {
  return {
    googleSearch: googleSearch(options),
    scrapeWebPage: scrapeWebPage(options),
    extractFromWebPage: extractFromWebPage(options),
    googleMapsSearch: googleMapsSearch(options),
  };
}
