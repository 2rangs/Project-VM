import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { LangProvider } from './i18n/index.tsx';
import { GraphicsProvider } from './settings/graphics.tsx';
import './styles.css';
import './theme/valorant.css'; // management UI theme, loaded last (re-skins the shell classes)

createRoot(document.getElementById('root')!).render(
  <StrictMode><LangProvider><GraphicsProvider><App /></GraphicsProvider></LangProvider></StrictMode>,
);
