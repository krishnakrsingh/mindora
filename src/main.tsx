import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { initDesktopConnection } from './services/http';
import './styles/index.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);

// In the Tauri desktop build, wait (briefly) for the shell to hand us the
// sidecar connection before first render so no API call races backend start.
// In the browser this resolves immediately and dev behavior is unchanged.
void initDesktopConnection().finally(() => {
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
});
