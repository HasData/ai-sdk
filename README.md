# Web Search and Scraping Tools for the Vercel AI SDK

Give your AI SDK agent live Google results, any web page as Markdown, fields extracted by AI, Google Maps places and 90+ more web data APIs from [HasData](https://hasdata.com/?utm_source=github&utm_medium=syndication&utm_campaign=ai-sdk).

[Get an API key](https://app.hasdata.com/sign-up?utm_source=github&utm_medium=syndication&utm_campaign=ai-sdk) | [Documentation](https://docs.hasdata.com/ai-sdk?utm_source=github&utm_medium=syndication&utm_campaign=ai-sdk)

## Install

```bash
npm install @hasdata/ai-sdk ai zod
```

Works with AI SDK 5, 6 and 7. The package is ESM only. Set the key as `HASDATA_API_KEY`, or pass `{ apiKey }` to a tool.

## Quick start

```ts
import { googleSearch, scrapeWebPage } from '@hasdata/ai-sdk';
import { generateText, isStepCount } from 'ai';

const { text } = await generateText({
  model: 'openai/gpt-6.2-sol',
  prompt: 'What changed in the latest stable Node.js release? Name your sources.',
  tools: {
    googleSearch: googleSearch(),
    scrapeWebPage: scrapeWebPage(),
  },
  stopWhen: isStepCount(5),
});

console.log(text);
```

In AI SDK 5 and 6, use `stepCountIs(5)` instead of `isStepCount(5)`.

## Main tools

These four return short results made for a model, not the full API response.

| Tool | What the model gets |
| --- | --- |
| `googleSearch` | Titles, URLs, snippets, the direct answer and AI Overview from live Google results |
| `scrapeWebPage` | A web page, PDF or Office file as Markdown |
| `extractFromWebPage` | The fields the model asks for, as JSON |
| `googleMapsSearch` | Places with address, phone, website, rating and coordinates |

`hasdataTools()` returns all four at once:

```ts
const { text } = await generateText({ model, prompt, tools: hasdataTools(), stopWhen: isStepCount(5) });
```

## Tools for single sites

Every other HasData API is a tool too, with all its parameters. Import only what the agent needs: each tool adds its schema to the prompt, and the ones you do not import stay out of your bundle.

```ts
import { amazonProduct, youtubeTranscript, zillowListing } from '@hasdata/ai-sdk';

const tools = {
  amazonProduct: amazonProduct(),
  youtubeTranscript: youtubeTranscript(),
  zillowListing: zillowListing({ params: { type: 'forSale' } }),
};
```

| Data | Tools |
| --- | --- |
| Google Search | `googleSerp`, `googleSerpLight`, `googleAiMode`, `googleNews`, `googleImages`, `googleShortVideos`, `googleEvents`, `googleTrends`, `googleFinance` |
| Google Shopping, Maps, Travel, Scholar | `googleShopping`, `googleMaps`, `googleMapsPlace`, `googleMapsReviews`, `googleFlights`, `googleHotels`, `googleScholar` |
| Other search engines and assistants | `bingSerp`, `duckduckgo`, `baiduSerp`, `naverSerp`, `chatGptChat`, `googleGemini` |
| Shops | `amazonProduct`, `amazonSearch`, `amazonSeller`, `walmartProduct`, `walmartSearch`, `shopifyProducts`, `tiktokShopProduct` |
| Social | `youtubeSearch`, `youtubeVideo`, `youtubeTranscript`, `tiktokSearch`, `tiktokProfile`, `instagramProfile`, `instagramPosts`, `facebookProfile` |
| Real estate and travel | `zillowListing`, `zillowProperty`, `redfinListing`, `airbnbListing`, `bookingSearch`, `tripadvisorSearch`, `skyscannerFlights` |
| Business and jobs | `yelpSearch`, `yellowpagesSearch`, `trustpilotReviews`, `indeedListing`, `glassdoorListing`, `glassdoorReviews` |
| Any website | `webScraping`, `webMap` |

The list in your editor's autocomplete is complete: 95 tools, generated from the [public API catalogue](https://api.hasdata.com/apis).

## Options

Every tool takes the same options:

| Option | What it does |
| --- | --- |
| `apiKey` | HasData API key. Default: `HASDATA_API_KEY` |
| `params` | Request parameters you fix yourself, for example `{ gl: 'de' }`. The model cannot change them |
| `maxCharacters` | Longest result, 40,000 by default. Long lists lose items from the end, and `truncated` tells the model what was cut |
| `timeoutMs` | How long one call may take, 300,000 by default |
| `description` | Your own tool description for the model |

## Errors

A failed call throws a `HasDataError` with `status`, `code` and `requestId`. The AI SDK passes its message to the model, and the message says what to do next, so the agent does not repeat a call that cannot work:

- **401**: the API key is wrong or missing.
- **403** with the code `not_enough_credits`: the workspace is out of credits.
- **422**: a parameter is wrong. The message names it, and the model can fix it and call again.
- **429**: more parallel calls than your plan allows. The tool waits for a free slot and tries again by itself until `timeoutMs`.

The API does not charge for failed requests. A call you abort, or one that runs past `timeoutMs`, may still finish on our side and be charged.

## Free plan

The free plan includes 1,000 credits every month, no credit card required. See [plans and pricing](https://hasdata.com/prices?utm_source=github&utm_medium=syndication&utm_campaign=ai-sdk).

## License

MIT
