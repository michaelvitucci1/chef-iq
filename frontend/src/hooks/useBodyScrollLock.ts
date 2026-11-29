import { useEffect } from 'react';

/**
 * Stop the page behind a modal from scrolling while it's open. Without this,
 * mobile browsers scroll the page instead of the dialog once a swipe reaches
 * the dialog's edge.
 */
export const useBodyScrollLock = () => {
  useEffect(() => {
    const html = document.documentElement;
    const { body } = document;
    const prev = { html: html.style.overflow, body: body.style.overflow };
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    return () => {
      html.style.overflow = prev.html;
      body.style.overflow = prev.body;
    };
  }, []);
};
