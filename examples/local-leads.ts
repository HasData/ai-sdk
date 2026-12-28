import { extractFromWebPage, googleMapsSearch } from '@hasdata/ai-sdk';
import { generateText, isStepCount } from 'ai';

const { text } = await generateText({
  model: 'openai/gpt-6.2-sol',
  prompt: 'Find three dentists in Austin, TX and get the contact email from each website. Answer with a table.',
  tools: {
    googleMapsSearch: googleMapsSearch({ params: { gl: 'us' } }),
    extractFromWebPage: extractFromWebPage(),
  },
  stopWhen: isStepCount(8),
});

console.log(text);
