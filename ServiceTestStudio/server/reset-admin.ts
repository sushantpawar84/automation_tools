/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
// Resets the default administrator ("admin") to the one-time default password, e.g. when every admin is locked out.
// Run with: npm run admin:reset   (the studio may keep running)
import { DEFAULT_ADMIN, resetDefaultAdmin } from './lib/auth.ts';
import { closeDatabase, dbFile } from './lib/db.ts';

await resetDefaultAdmin();
closeDatabase();
console.log(`Reset "${DEFAULT_ADMIN.username}" in ${dbFile()}: sign in with the one-time password "${DEFAULT_ADMIN.password}" and change it.`);
