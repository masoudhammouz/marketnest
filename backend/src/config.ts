import { config as loadEnv } from 'dotenv';

// `--full` on the command line (npm run full:*) uses backend/.env.full: the local WSL server with
// shopdb_full, the demo database. Without it, backend/.env (the shared Azure server) as before.
loadEnv({ path: process.argv.includes('--full') ? '.env.full' : '.env', quiet: true });

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === '') throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  db: {
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 3306),
    user: required('DB_USER', 'app'),
    password: process.env.DB_PASSWORD ?? 'app',
    database: process.env.DB_NAME ?? 'shopdb',
    connectionLimit: Number(process.env.DB_POOL_SIZE ?? 10),
    // MySQL 8 users (caching_sha2_password) need the server's RSA key on a non-TLS connection.
    // Fine for a local server; never turn this on for a database across a network.
    allowPublicKeyRetrieval: ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST ?? '127.0.0.1'),
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  },
  jwt: {
    secret: required('JWT_SECRET', process.env.NODE_ENV === 'production' ? undefined : 'dev-only-change-me'),
    expiresIn: process.env.JWT_EXPIRES_IN ?? '2h',
  },
  // Product search: SEARCH_ENGINE=es sends /api/catalog/search to Elasticsearch (with a fallback to MySQL FULLTEXT)
  search: {
    engine: process.env.SEARCH_ENGINE === 'es' ? ('es' as const) : ('mysql' as const),
    esUrl: (process.env.ES_URL ?? 'http://localhost:9200').replace(/\/+$/, ''),
    index: process.env.ES_PRODUCTS_INDEX ?? 'mn-products', // an alias: es-sync builds a new index and switches it in
    timeoutMs: Number(process.env.ES_TIMEOUT_MS ?? 2000),
  },
  auth: {
    bcryptCost: Number(process.env.BCRYPT_COST ?? 10),
    maxFailedLogins: 5,
    lockMinutes: 15,
  },
};
