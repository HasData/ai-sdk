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
