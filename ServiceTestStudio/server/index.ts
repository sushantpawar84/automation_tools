/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import os from 'node:os';
import { config } from './config.ts';
import { createApp } from './app.ts';
import { DEFAULT_ADMIN, ensureDefaultAdmin } from './lib/auth.ts';
import { database, dbFile } from './lib/db.ts';

database();
const initialPassword = await ensureDefaultAdmin();
const app = createApp();
app.listen(config.port, config.host, () => {
  console.log(`Service Test Studio running at http://${config.host}:${config.port}`);
  if (config.host === '0.0.0.0') console.log(`Other machines can open http://${os.hostname()}:${config.port}`);
  console.log(`Database: ${dbFile()}`);
  console.log(`Allowed outbound hosts: ${config.allowedHosts.includes('*') ? 'all hosts and IP addresses (except loopback, link-local and cloud metadata addresses)' : config.allowedHosts.length ? config.allowedHosts.join(', ') : '(none)'}`);
  if (!config.secureCookies && config.host !== '127.0.0.1') console.log('Note: passwords and session cookies travel unencrypted over plain HTTP. Serve the studio behind HTTPS and set STS_SECURE_COOKIES=1.');
  if (initialPassword) {
    console.log(`Created the administrator "${DEFAULT_ADMIN.username}". One-time password: ${process.env.STS_ADMIN_PASSWORD ? '(the value of STS_ADMIN_PASSWORD)' : initialPassword}`);
    console.log('Sign in and change it now; it is shown only once.');
  }
});
