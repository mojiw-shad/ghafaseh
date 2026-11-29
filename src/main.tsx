import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './index.css';
import { useAppStore } from './store/useAppStore';

// Register Service Worker with prompt-based update (Section 12.5)
const updateSW = registerSW({
  onNeedRefresh() {
    useAppStore.getState().setSwUpdate(true, () => updateSW(true));
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
