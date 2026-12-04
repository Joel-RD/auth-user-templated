import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { toPublicUser } from './users.service.js';

export const usersRouter = Router();

usersRouter.get('/me', authenticate, (request, response) => {
  response.status(200).json({ user: toPublicUser(request.user!) });
});
