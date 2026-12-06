import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { authenticate } from './auth/middleware.js';
import { errorHandler, notFound } from './lib/errors.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { merchantRouter } from './routes/merchant.js';
import { catalogRouter } from './routes/catalog.js';
import { cartRouter } from './routes/cart.js';
import { ordersRouter } from './routes/orders.js';

export const app = express();

app.set('trust proxy', 'loopback');
app.use(helmet());
app.use(cors({ origin: config.corsOrigin }));
app.use(express.json({ limit: '100kb' }));
app.use(authenticate); // sets req.user when a valid token is sent; visitors pass through

app.get('/api/health', async (_req, res) => {
  const [rows] = await pool.query('SELECT VERSION() AS mysql, DATABASE() AS db');
  res.json({ ok: true, ...(rows as { mysql: string; db: string }[])[0] });
});

app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api/merchant', merchantRouter);
app.use('/api/catalog', catalogRouter);
app.use('/api/cart', cartRouter);
app.use('/api/orders', ordersRouter);

app.use(notFound);
app.use(errorHandler);
