/**
 * Orb Efficiency Engine - Trim Module
 * Reduces token consumption by trimming unnecessary context
 */

/**
 * Trimming options for content
 */
export interface TrimOptions {
  maxTokens?: number;
  strategy?: 'tail' | 'head' | 'smart';
  preserveStructure?: boolean;
}

/**
 * Estimated token count (rough approximation: 1 token ~ 4 characters)
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Trim content from the tail (most recent)
 */
export function trimTail(text: string, maxTokens: number): string {
  const tokens = estimateTokens(text);
  if (tokens <= maxTokens) return text;

  const charsToRemove = Math.floor((tokens - maxTokens) * 4);
  return (
    text.slice(0, text.length - charsToRemove) + `\n\n... (trimmed ${tokens - maxTokens} tokens)`
  );
}

/**
 * Trim content from the head (oldest)
 */
export function trimHead(text: string, maxTokens: number): string {
  const tokens = estimateTokens(text);
  if (tokens <= maxTokens) return text;

  const charsToRemove = Math.floor((tokens - maxTokens) * 4);
  return `... (trimmed ${tokens - maxTokens} tokens)\n\n` + text.slice(charsToRemove);
}

/**
 * Smart trim - preserves structure and key information
 */
export function trimSmart(text: string, maxTokens: number): string {
  const lines = text.split('\n');
  const tokensPerLine = lines.map((line) => estimateTokens(line));

  let totalTokens = tokensPerLine.reduce((a, b) => a + b, 0);
  if (totalTokens <= maxTokens) return text;

  const result: string[] = [];
  let currentTokens = 0;

  // Keep first few lines
  let headLines = 0;
  while (headLines < lines.length && currentTokens + tokensPerLine[headLines] <= maxTokens / 2) {
    currentTokens += tokensPerLine[headLines];
    result.push(lines[headLines]);
    headLines++;
  }

  // Keep last few lines
  let tailLines = 0;
  while (
    tailLines < lines.length - headLines &&
    currentTokens + tokensPerLine[lines.length - 1 - tailLines] <= maxTokens
  ) {
    currentTokens += tokensPerLine[lines.length - 1 - tailLines];
    tailLines++;
  }

  // Add tail lines in reverse order
  for (let i = lines.length - 1; i >= lines.length - tailLines; i--) {
    result.push(lines[i]);
  }

  if (tailLines > 0) {
    result.push(`... (trimmed approximately ${totalTokens - currentTokens} tokens)`);
  }

  return result.join('\n');
}

/**
 * Trim content based on options
 */
export function trimContent(text: string, options: TrimOptions = {}): string {
  const maxTokens = options.maxTokens ?? 1000;

  switch (options.strategy) {
    case 'tail':
      return trimTail(text, maxTokens);
    case 'head':
      return trimHead(text, maxTokens);
    case 'smart':
    default:
      return trimSmart(text, maxTokens);
  }
}

/**
 * Trim array of items
 */
export function trimItems<T>(
  items: T[],
  maxTokens: number,
  toString: (item: T) => string = String,
): T[] {
  if (items.length === 0) return items;

  const lengths = items.map((item) => estimateTokens(toString(item)));
  let total = lengths.reduce((a, b) => a + b, 0);

  if (total <= maxTokens) return items;

  const result: T[] = [];
  let current = 0;

  // Keep first items
  for (let i = 0; i < items.length; i++) {
    if (current + lengths[i] > maxTokens / 2) break;
    current += lengths[i];
    result.push(items[i]);
  }

  // Add trimmed indicator and last items
  if (items.length > result.length) {
    result.push(items[items.length - 1]);
  }

  return result;
}
