import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateText } from 'ai';
import * as aiTest from 'ai/test';
import {
  extractFromWebPage,
  googleMapsSearch,
  googleSearch,
  googleSerpLight,
  HasDataError,
  hasdataTools,
  redfinListing,
  scrapeWebPage,
} from '../dist/index.js';

/** A fetch that records requests and answers from the list, the last answer repeats. */
function fakeApi(...answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: new URL(url), ...init, body: init.body && JSON.parse(init.body) });
    const { status = 200, json, text } = answers[Math.min(calls.length, answers.length) - 1];
    return new Response(text ?? JSON.stringify(json) ?? '', {
      status,
      headers: { 'content-type': text === undefined ? 'application/json; charset=utf-8' : 'text/html' },
    });
  };
  return { calls, options: { apiKey: 'test-key', fetch } };
}

test('googleSearch sends the filters and returns a short result', async () => {
  const { calls, options } = fakeApi({
    json: {
      requestMetadata: { id: '1', html: 'https://files.example/1.html' },
      answerBox: [{ title: '100 US dollars =', answer: '93.75 Euro', table: { headers: ['USD', 'EUR'], rows: [['1', '0.94']] } }],
      knowledgeGraph: {
        title: 'Euro',
        description: { snippet: 'Currency', source: 'Wikipedia' },
        attributes: [{ name: 'Symbol', value: '€' }],
      },
      aiOverview: {
        textBlocks: [
          { type: 'paragraph', snippet: 'Intro' },
          { type: 'list', list: [{ title: 'First', snippet: 'one' }, { snippet: 'two' }] },
        ],
        references: [{ index: 0, title: 'Source', link: 'https://a.example' }],
      },
      organicResults: [{ position: 1, title: 'A', link: 'https://a.example', displayedLink: 'a.example', snippet: 'text' }],
      relatedQuestions: [{ question: 'Why?' }],
    },
  });
  const result = await googleSearch(options).execute({ query: '100 usd', country: 'US', language: 'zh', timeRange: 'week', page: 3 }, {});

  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), {
    q: '100 usd',
    gl: 'us',
    hl: 'zh-cn',
    tbs: 'qdr:w',
    start: '20',
  });
  assert.equal(calls[0].headers['x-api-key'], 'test-key');
  assert.equal(calls[0].headers['x-request-source'], 'ai-sdk');
  assert.deepEqual(result, {
    answer: '100 US dollars =\n93.75 Euro\nUSD | EUR\n1 | 0.94',
    knowledgeGraph: { title: 'Euro', description: 'Currency', facts: { Symbol: '€' } },
    aiOverview: { text: 'Intro\nFirst\none\ntwo', sources: [{ title: 'Source', url: 'https://a.example' }] },
    results: [{ title: 'A', url: 'https://a.example', snippet: 'text' }],
    relatedQuestions: ['Why?'],
  });
});

test('params from the developer win over the model', async () => {
  const { calls, options } = fakeApi({ json: { localResults: [] } });
  await googleMapsSearch({ ...options, params: { gl: 'de' } }).execute(
    { query: 'cafe', country: 'us', latitude: 52.5, longitude: 13.4 },
    {},
  );
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { q: 'cafe', gl: 'de', ll: '@52.5,13.4,14z' });
});

test('params win under the name of the tool and under the name of the API', async () => {
  const { calls, options } = fakeApi({ json: {} });
  const input = { keyword: '33321', type: 'forSale', price_max: 900_000, homeTypes: ['house'] };
  await redfinListing({ ...options, params: { price_max: 500_000, homeTypes: ['condo'] } }).execute(input, {});
  await redfinListing({ ...options, params: { 'price[max]': 500_000, 'homeTypes[]': ['condo'] } }).execute(input, {});
  for (const { url } of calls) {
    assert.deepEqual(url.searchParams.getAll('price[max]'), ['500000']);
    assert.deepEqual(url.searchParams.getAll('homeTypes[]'), ['condo']);
    assert.equal(url.searchParams.has('price_max'), false);
  }
});

test('scrapeWebPage reads a page the API returned as text', async () => {
  const { options } = fakeApi({ text: '# Hello' });
  const result = await scrapeWebPage({ ...options, params: { outputFormat: ['markdown'] } }).execute({ url: 'https://a.example' }, {});
  assert.equal(result.content, '# Hello');
});

test('scrapeWebPage says when the page was cut', async () => {
  const { options } = fakeApi({ json: { statusCode: 200, metadata: { title: 'T' }, markdown: 'x'.repeat(50) } });
  assert.deepEqual(await scrapeWebPage({ ...options, maxCharacters: 20 }).execute({ url: 'https://a.example' }, {}), {
    url: 'https://a.example',
    statusCode: 200,
    title: 'T',
    content: 'x'.repeat(20),
    truncated: 'first 20 of 50 characters',
  });
});

test('extractFromWebPage turns fields into extraction rules', async () => {
  const { calls, options } = fakeApi({ json: { statusCode: 200, aiResponse: { plans: ['Free'] } } });
  const fields = [
    { name: 'plans', type: 'list', description: 'Plan names' },
    { name: 'price', type: 'number', description: 'Price' },
  ];
  const result = await extractFromWebPage(options).execute({ url: 'https://a.example', fields }, {});
  assert.deepEqual(calls[0].body.aiExtractRules, {
    plans: { type: 'list', description: 'Plan names', output: 'string' },
    price: { type: 'number', description: 'Price' },
  });
  assert.deepEqual(result.data, { plans: ['Free'] });
});

test('generated tools restore the real parameter names and list format', async () => {
  const { calls, options } = fakeApi({ json: {} });
  await redfinListing(options).execute({ keyword: '33321', type: 'forSale', price_min: 100, homeTypes: ['house', 'condo'] }, {});
  await googleSerpLight(options).execute({ q: 'a', lr: ['lang_en', 'lang_de'] }, {});
  assert.equal(calls[0].url.searchParams.get('price[min]'), '100');
  assert.deepEqual(calls[0].url.searchParams.getAll('homeTypes[]'), ['house', 'condo']);
  assert.deepEqual(calls[1].url.searchParams.getAll('lr[]'), ['lang_en', 'lang_de']);
});

test('a long response loses list items and names what was cut', async () => {
  const items = Array.from({ length: 100 }, (_, position) => ({ position, text: 'y'.repeat(100) }));
  const { options } = fakeApi({ json: { requestMetadata: { id: '7', json: 'https://files.example/7' }, total: 100, items } });
  const result = await googleSerpLight({ ...options, maxCharacters: 5_000 }).execute({ q: 'a' }, {});

  assert.ok(JSON.stringify(result).length < 5_200);
  assert.ok(result.items.length > 20 && result.items.length < 50);
  assert.equal(result.items[0].position, 0);
  assert.equal(result.total, 100);
  assert.equal(result.requestId, '7');
  assert.equal(result.requestMetadata, undefined);
  assert.match(result.truncated, /items/);
});

test('results of any shape stay within maxCharacters', async () => {
  const quotes = (length) => '"\\n'.repeat(length / 2);
  const shapes = {
    'page with quotes and line breaks': { content: quotes(500_000), links: Array(50).fill('https://a.example'), emails: ['a@a.example', 'b@a.example'] },
    'two large places': { places: [1, 2].map((id) => ({ id, reviews: Array(300).fill('z'.repeat(100)) })) },
    list: Array.from({ length: 5_000 }, (_, id) => ({ id })),
    'many short fields': Object.fromEntries(Array.from({ length: 9_000 }, (_, id) => [`field${id}`, 'value'])),
  };
  for (const [name, json] of Object.entries(shapes)) {
    const result = await googleSerpLight(fakeApi({ json }).options).execute({ q: 'a' }, {});
    const { length } = JSON.stringify(result);
    assert.ok(length <= 40_000 && length > 15_000, `${name}: ${length}`);
    assert.ok(result.truncated, name);
    if (json.emails) assert.deepEqual([result.links, result.emails], [json.links, json.emails]);
    if (json.places) assert.equal(result.places.length, 2);
  }
  const organicResults = Array.from({ length: 50 }, (_, i) => ({ title: `T${i}`, link: 'https://a.example', snippet: 's'.repeat(100) }));
  const short = await googleSearch({ ...fakeApi({ json: { organicResults } }).options, maxCharacters: 2_000 }).execute({ query: 'a' }, {});
  assert.ok(JSON.stringify(short).length <= 2_000 && short.results.length > 3);
});

test('waits for a free slot when the plan limit is reached', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const busy = { status: 429, json: { code: 'concurrency_limit', message: 'Concurrency limit reached (1).' } };
  const { calls, options } = fakeApi(busy, busy, { json: { organicResults: [] } });
  const pending = googleSearch(options).execute({ query: 'a' }, {});
  while (calls.length < 3) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(20_000);
  }
  assert.deepEqual(await pending, { results: [] });
});

test('stops waiting when the run is aborted', async () => {
  const { calls, options } = fakeApi({ status: 429, json: { code: 'concurrency_limit' } });
  const controller = new AbortController();
  const pending = googleSearch(options).execute({ query: 'a' }, { abortSignal: controller.signal });
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls.length, 1);
});

test('gives up at timeoutMs and says what it was waiting for', async () => {
  const never = (_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  await assert.rejects(googleSearch({ apiKey: 'k', fetch: never, timeoutMs: 20 }).execute({ query: 'a' }, {}), {
    name: 'HasDataError',
    message: /did not answer in time/,
  });
  const { options } = fakeApi({ status: 429, json: { code: 'concurrency_limit' } });
  await assert.rejects(googleSearch({ ...options, timeoutMs: 50 }).execute({ query: 'a' }, {}), { code: 'concurrency_limit' });
});

test('a broken key never gets into the error the model reads', async () => {
  const call = (apiKey) => googleSearch({ apiKey }).execute({ query: 'a' }, {});
  await assert.rejects(call('sec\nret'), (error) => error instanceof HasDataError && !/sec|ret\b/.test(error.message.replace('retry', '')));
});

test('errors carry the reason, the status and what to do', async () => {
  const call = (answer) => googleSearch(fakeApi(answer).options).execute({ query: 'a' }, {});
  await assert.rejects(call({ status: 401, json: { message: 'Unauthorized' } }), (error) => {
    assert.ok(error instanceof HasDataError);
    assert.equal(error.status, 401);
    assert.match(error.message, /Do not retry/);
    return true;
  });
  await assert.rejects(call({ status: 403, json: { code: 'not_enough_credits' } }), { code: 'not_enough_credits', message: /out of credits/ });
  await assert.rejects(call({ status: 422, json: { errors: [{ field: 'gl', message: 'enum validation failed' }] } }), {
    message: /country: enum validation failed/,
  });
  await assert.rejects(call({ status: 400, json: { errorMessage: 'Invalid api response' } }), { message: /Retry once/ });
  await assert.rejects(call({ status: 200, text: undefined, json: undefined }), { name: 'HasDataError', message: /cut off/ });
  await assert.rejects(call({ status: 500, json: { requestMetadata: { id: '9' }, errorMessage: 'timeout' } }), {
    requestId: '9',
    message: /timeout/,
  });
});

test('asks for a key only when a tool is called', async (t) => {
  const saved = process.env.HASDATA_API_KEY;
  delete process.env.HASDATA_API_KEY;
  t.after(() => saved !== undefined && (process.env.HASDATA_API_KEY = saved));
  await assert.rejects(hasdataTools().googleSearch.execute({ query: 'a' }, {}), /HASDATA_API_KEY/);
});

// The mock model was renamed in every major version of the SDK
const MockModel = aiTest.MockLanguageModelV4 ?? aiTest.MockLanguageModelV3 ?? aiTest.MockLanguageModelV2;

async function runWithModel(tools, input) {
  const { version } = await import('ai/package.json', { with: { type: 'json' } }).then((pkg) => pkg.default);
  const legacy = version.startsWith('5.');
  const usage = legacy
    ? { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
    : { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
  const finish = (reason) => (legacy ? reason : { unified: reason, raw: reason });
  const toolName = Object.keys(tools)[0];
  const steps = [
    {
      content: [{ type: 'tool-call', toolCallId: 'call', toolName, input: JSON.stringify(input) }],
      finishReason: finish('tool-calls'),
    },
    { content: [{ type: 'text', text: 'done' }], finishReason: finish('stop') },
  ];
  const prompts = [];
  const model = new MockModel({
    doGenerate: async (options) => {
      prompts.push(options);
      return { ...steps[prompts.length - 1], usage, warnings: [] };
    },
  });
  const { text } = await generateText({ model, tools, prompt: 'go', stopWhen: ({ steps }) => steps.length === 3 });
  return { text, tool: prompts[0].tools[0], answer: prompts[1].prompt.at(-1).content[0].output };
}

test('generateText runs the tool and hands the result to the model', async () => {
  const { options } = fakeApi({ json: { organicResults: [{ title: 'A', link: 'https://a.example' }] } });
  const { text, tool, answer } = await runWithModel({ googleSearch: googleSearch(options) }, { query: 'a' });
  assert.equal(text, 'done');
  assert.deepEqual(tool.inputSchema.required, ['query']);
  assert.deepEqual(answer, { type: 'json', value: { results: [{ title: 'A', url: 'https://a.example' }] } });
});

test('the model reads the reason of a failed call and goes on', async () => {
  const { options } = fakeApi({ status: 403, json: { code: 'not_enough_credits' } });
  const { text, answer } = await runWithModel({ googleSearch: googleSearch(options) }, { query: 'a' });
  assert.equal(text, 'done');
  assert.equal(answer.type, 'error-text');
  assert.match(answer.value, /out of credits/);
});

test('every property name fits what model providers accept', async () => {
  const { options } = fakeApi({ json: {} });
  const { tool } = await runWithModel({ redfinListing: redfinListing(options) }, { keyword: '33321', type: 'forSale' });
  for (const name of Object.keys(tool.inputSchema.properties)) assert.match(name, /^[a-zA-Z0-9_-]{1,64}$/);
});
