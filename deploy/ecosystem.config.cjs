// PM2 Process Manager Configuration for https://erp.aiatlasindia.com
// IMPORTANT: Keep instances=1 (fork mode) so SQLite WAL writes stay serialized in a single Node process.
module.exports = {
  apps: [
    {
      name: 'erp-aiatlasindia-api',
      cwd: '/opt/erp-aiatlasindia/backend',
      script: 'src/index.ts',
      interpreter: 'node',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_memory_restart: '512M',
      env_production: {
        NODE_ENV: 'production',
        ENV_FILE: '/etc/erp-aiatlasindia/backend.env',
        HOST: '127.0.0.1',
        PORT: '3001',
        TRUST_PROXY: 'true',
        PUBLIC_DOMAIN: 'https://erp.aiatlasindia.com',
        API_BASE_URL: 'https://erp.aiatlasindia.com',
        CORS_ALLOWED_ORIGINS: 'https://erp.aiatlasindia.com,https://www.erp.aiatlasindia.com,https://erp-aiatlasindia.vercel.app',
        DATABASE_PATH: '/var/lib/erp-aiatlasindia/erp_atlas.db',
        FRONTEND_DIST_DIR: '/opt/erp-aiatlasindia/frontend/dist',
        AUTH_REQUIRED: 'true',
        RATE_LIMIT_WINDOW_MS: '60000',
        RATE_LIMIT_MAX: '300',
        RATE_LIMIT_AUTH_MAX: '20',
      },
      out_file: '/var/log/erp-aiatlasindia/api-out.log',
      error_file: '/var/log/erp-aiatlasindia/api-error.log',
      merge_logs: true,
      time: false,
      kill_timeout: 5000,
    },
  ],
};
