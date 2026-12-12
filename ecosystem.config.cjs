module.exports = {
  apps: [
    {
      name: 'br-bullian-server',
      script: 'index.js',
      cwd: 'D:\\Pankaj\\Software\\Server',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production',
      },
    },
    {
      name: 'br-bullian-client',
      script: 'server.js',
      cwd: 'D:\\Pankaj\\Software\\client',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '300M',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
