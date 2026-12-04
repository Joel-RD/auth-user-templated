import { Prisma } from '@prisma/client';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export const notFoundHandler: RequestHandler = (_request, response) => {
  response.status(404).json({ code: 'NOT_FOUND', message: 'Route not found' });
};

interface BodyParserError extends Error {
  type?: string;
  status?: number;
}

export const errorHandler: ErrorRequestHandler = (error, request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }

  if (error instanceof ZodError) {
    response.status(400).json({
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
        code: issue.code,
      })),
    });
    return;
  }

  if (error instanceof AppError) {
    response.status(error.statusCode).json({
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    });
    return;
  }

  const bodyParserError = error as BodyParserError;
  if (bodyParserError?.type === 'entity.parse.failed') {
    response.status(400).json({ code: 'INVALID_JSON', message: 'Malformed JSON body' });
    return;
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    response.status(409).json({ code: 'CONFLICT', message: 'The resource already exists' });
    return;
  }

  if (bodyParserError?.type === 'entity.too.large') {
    response.status(413).json({ code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' });
    return;
  }

  logger.error(
    {
      error,
      method: request.method,
      path: request.path,
    },
    'Unhandled request error',
  );

  response.status(500).json({ code: 'INTERNAL_ERROR', message: 'Internal server error' });
};
