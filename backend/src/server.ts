import { app } from './app.js';
import { config } from './config.js';
import { pool } from './db/pool.js';

const server = app.listen(config.port, () => {
  console.log(`MarketNest API on http://localhost:${config.port}  (database ${config.db.database})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => pool.end().then(() => process.exit(0))));
}
