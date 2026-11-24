import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/leaderboard.css';
import { BoardApp } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BoardApp />
  </StrictMode>,
);
