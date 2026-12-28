import React from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { StorefrontApp } from '../components/StorefrontApp';
import '../index.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <StorefrontApp />
    </MotionConfig>
  </React.StrictMode>
);
