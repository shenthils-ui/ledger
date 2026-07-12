import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import App from './App.jsx';
import { rpc } from './api.js';
import './index.css';

registerSW({ immediate: true });

// Debug/verification hook: lets the Playwright acceptance script observe the
// engine state directly. Harmless in production; everything stays on-device.
window.__ledgerRpc = (method, args) => rpc(method, args);

const basename = import.meta.env.BASE_URL.replace(/\/$/, '');

createRoot(document.getElementById('root')).render(
  <BrowserRouter basename={basename}>
    <App />
  </BrowserRouter>,
);
