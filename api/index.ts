import 'dotenv/config';
import { Request, Response } from 'express';
import { createApiApp } from '../src/app.ts';

const app = createApiApp();

app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

export default app;
