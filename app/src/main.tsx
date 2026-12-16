import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ThemePaletteProvider, applyPaletteToCssVars } from './theme/palette';
import './index.css';

applyPaletteToCssVars();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemePaletteProvider>
      <App />
    </ThemePaletteProvider>
  </React.StrictMode>
);
