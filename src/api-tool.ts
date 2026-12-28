import { type Tool, tool } from 'ai';
import type { z } from 'zod';
import { type Endpoint, type HasDataOptions, request } from './client.js';
import { fitResponse } from './compact.js';

interface ApiDefinition<Input> extends Endpoint {
  description: string;
  inputSchema: z.ZodType<Input>;
}

/** Builds the tool of one generated endpoint. */
export function apiTool<Input extends object>(definition: ApiDefinition<Input>, options: HasDataOptions): Tool<Input, unknown> {
  const execute = async (input: Input, { abortSignal }: { abortSignal?: AbortSignal }): Promise<unknown> => {
    return fitResponse(await request(definition, input, options, abortSignal), options.maxCharacters);
  };
  // `tool` cannot infer a generic input, the public type is the annotation above
  return tool({
    description: options.description ?? definition.description,
    inputSchema: definition.inputSchema,
    execute,
  } as never) as unknown as Tool<Input, unknown>;
}
