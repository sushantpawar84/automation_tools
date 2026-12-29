/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './src/App.tsx';
import { SessionGate } from './src/session.tsx';
import { AppStateProvider, LIBRARY_PREFIX } from './src/state.tsx';
import './src/styles.css';
import './src/themes.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionGate>
      {/* Re-created when an administrator switches user, so no data of the previous user stays on screen. */}
      {(ownerId, userId) => (
        <AppStateProvider key={ownerId} libraryKey={`${LIBRARY_PREFIX}${userId}:${ownerId}`}>
          <App />
        </AppStateProvider>
      )}
    </SessionGate>
  </StrictMode>,
);
