/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import os from 'node:os';
import { config } from './config.ts';
import { createApp } from './app.ts';
import { DEFAULT_ADMIN, ensureDefaultAdmin } from './lib/auth.ts';
import { database, dbFile } from './lib/db.ts';

database();
const created = await ensureDefaultAdmin();
const app = createApp();
app.listen(config.port, config.host, () => {
  console.log(`Service Test Studio running at http://${config.host}:${config.port}`);
  if (config.host === '0.0.0.0') console.log(`Other machines can open http://${os.hostname()}:${config.port}`);
  console.log(`Database: ${dbFile()}`);
  console.log(`Allowed outbound hosts: ${config.allowedHosts.includes('*') ? 'all hosts and IP addresses' : config.allowedHosts.length ? config.allowedHosts.join(', ') : '(none)'}`);
  if (created) console.log(`Created the default administrator "${DEFAULT_ADMIN.username}" with the one-time password "${DEFAULT_ADMIN.password}". Sign in and change it.`);
});
