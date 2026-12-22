/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
// Resets the default administrator ("admin") to a new one-time password, e.g. when every admin is locked out.
// Run with: npm run admin:reset   (the studio may keep running; STS_ADMIN_PASSWORD sets the password instead of a random one)
import { DEFAULT_ADMIN, resetDefaultAdmin } from './lib/auth.ts';
import { closeDatabase, dbFile } from './lib/db.ts';

const password = await resetDefaultAdmin();
closeDatabase();
console.log(`Reset "${DEFAULT_ADMIN.username}" in ${dbFile()}: sign in with the one-time password ${process.env.STS_ADMIN_PASSWORD ? '(the value of STS_ADMIN_PASSWORD)' : `"${password}"`} and change it.`);
