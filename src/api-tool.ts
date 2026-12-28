import { type Tool, tool } from 'ai';
import type { z } from 'zod';
import { type Endpoint, type HasDataOptions, request } from './client.js';
import { fitResponse } from './compact.js';

interface ApiDefinition<Input> extends Endpoint {
  description: string;
  inputSchema: z.ZodType<Input>;
  /** Model-facing names of parameters whose real names, such as `price[min]`, model providers reject. */
  renamed?: Record<string, string>;
}

/** Builds the tool of one generated endpoint. */
export function apiTool<Input extends object>(definition: ApiDefinition<Input>, options: HasDataOptions): Tool<Input, unknown> {
  const { renamed = {} } = definition;
  const execute = async (input: Input, { abortSignal }: { abortSignal?: AbortSignal }): Promise<unknown> => {
    const params = Object.fromEntries(Object.entries(input).map(([name, value]) => [renamed[name] ?? name, value]));
    return fitResponse(await request(definition, params, options, abortSignal), options.maxCharacters);
  };
  // `tool` cannot infer a generic input, the public type is the annotation above
  return tool({
    description: options.description ?? definition.description,
    inputSchema: definition.inputSchema,
    execute,
  } as never) as unknown as Tool<Input, unknown>;
}
