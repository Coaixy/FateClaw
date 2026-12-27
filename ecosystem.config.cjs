module.exports = {
  apps: [
    {
      name: 'fateclaw',
      script: 'apps/api/dist/app/index.js',
      cwd: __dirname,
      env_file: '.env',
      node_args: '--enable-source-maps',
      autorestart: true,
      max_restarts: 10,
      restart_delay: 3000,
      kill_timeout: 45000,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      error_file: 'logs/error.log',
      out_file: 'logs/out.log',
      merge_logs: true,
      max_memory_restart: '1G',
    },
  ],
};
