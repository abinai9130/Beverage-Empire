import React from 'react';
import { createRoot } from 'react-dom/client';
import { PrivacyApp } from '../components/PrivacyApp';
import '../index.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PrivacyApp />
  </React.StrictMode>
);
