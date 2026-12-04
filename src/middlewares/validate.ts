import type { RequestHandler } from 'express';
import type { ZodTypeAny } from 'zod';

export interface ValidationSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export function validate(schemas: ValidationSchemas): RequestHandler {
  return (request, _response, next) => {
    try {
      const validated: NonNullable<Express.Request['validated']> = {
        ...(request.validated ?? {}),
      };

      if (schemas.body) {
        validated.body = schemas.body.parse(request.body);
        request.body = validated.body;
      }
      if (schemas.query) {
        // Express 5 exposes req.query as a getter, so validated data lives on
        // req.validated.query instead of mutating the original object.
        validated.query = schemas.query.parse(request.query);
      }
      if (schemas.params) {
        validated.params = schemas.params.parse(request.params);
        request.params = validated.params as Record<string, string>;
      }

      request.validated = validated;
      next();
    } catch (error) {
      next(error);
    }
  };
}
