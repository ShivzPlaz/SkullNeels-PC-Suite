import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/jetbrains-mono/800.css';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/plus-jakarta-sans/800.css';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import App from './App';
import './index.css';

import RideTransitionHost from './components/gaming/RideTransitionHost';

const isNativeElectronRuntime =
  typeof window !== 'undefined' &&
  typeof window.electronAPI !== 'undefined' &&
  window.electronAPI?.__isWebPreviewShim !== true &&
  window.electronAPI?.__isWebPreview !== true;

const isStandaloneRideOverlay =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('rideOverlay') === '1';

if (typeof document !== 'undefined' && isNativeElectronRuntime && !isStandaloneRideOverlay) {
  document.documentElement.dataset.electronFrameless = 'true';
}

function renderApp() {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      {isStandaloneRideOverlay ? <RideTransitionHost standalone /> : <App />}
    </React.StrictMode>
  );
}

if (isNativeElectronRuntime || isStandaloneRideOverlay) {
  renderApp();
} else {
  import('./utils/webElectronShim.mjs')
    .then(({ installWebElectronShim }) => {
      installWebElectronShim();
      renderApp();
    })
    .catch((err) => {
      console.error('Failed to load web electron shim:', err);
      renderApp();
    });
}
