import { env } from '../config/env.js';

type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const priority: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

const configuredLevel = env.LOG_LEVEL as LogLevel;

function errorShape(error: Error): Record<string, unknown> {
  return { name: error.name, message: error.message, stack: error.stack };
}

function normalize(value: unknown): unknown {
  if (value instanceof Error) return errorShape(value);
  if (Array.isArray(value)) return value.map(normalize);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item)]));
  }
  return value;
}

function write(level: Exclude<LogLevel, 'silent'>, context: unknown, message: string): void {
  if (priority[level] < priority[configuredLevel] || env.NODE_ENV === 'test') return;

  const details =
    context instanceof Error
      ? { error: errorShape(context) }
      : context !== null && typeof context === 'object'
        ? (normalize(context) as Record<string, unknown>)
        : { context: normalize(context) };

  const record = {
    level,
    time: new Date().toISOString(),
    ...details,
    message,
  };

  const line = JSON.stringify(record);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (context: unknown, message: string) => write('debug', context, message),
  info: (context: unknown, message: string) => write('info', context, message),
  warn: (context: unknown, message: string) => write('warn', context, message),
  error: (context: unknown, message: string) => write('error', context, message),
};
