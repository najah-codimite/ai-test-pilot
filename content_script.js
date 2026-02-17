/**
 * AI Test Pilot - Content Script
 * 
 * This script is injected into every page. It:
 * 1. Listens for action commands from the service worker
 * 2. Provides page context on demand
 * 3. Manages visual highlights during test execution
 * 
 * Note: Most DOM actions are executed via chrome.scripting.executeScript
 * from the service worker. This content script handles persistent state
 * and message forwarding.
 */

(() => {
  // Prevent double initialization
  if (window.__aiTestPilotInitialized) return;
  window.__aiTestPilotInitialized = true;

  // ===== Notify Service Worker that content script is ready =====
  chrome.runtime.sendMessage({ type: 'CONTENT_SCRIPT_READY' }).catch(() => {});

  // ===== Listen for direct messages =====
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.type) {
      case 'GET_PAGE_CONTEXT':
        sendResponse(getPageContext());
        break;

      case 'EXECUTE_ACTION':
        const result = executeAction(message.command);
        sendResponse(result);
        break;

      case 'CLEAR_HIGHLIGHTS':
        clearAllHighlights();
        sendResponse({ success: true });
        break;

      case 'PING':
        sendResponse({ status: 'alive' });
        break;
    }
    return true;
  });

  // ===== Page Context Extraction =====
  function getPageContext() {
    return {
      url: window.location.href,
      title: document.title,
      readyState: document.readyState
    };
  }

  // ===== Action Execution =====
  function executeAction(command) {
    try {
      const element = findElement(command.selector, command.fallbackSelectors);
      if (!element && command.action !== 'navigate' && command.action !== 'wait' && command.action !== 'assert') {
        return { error: `Element not found: ${command.selector}` };
      }

      switch (command.action) {
        case 'click':
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
          highlightElement(element, 'CLICK');
          element.click();
          return { success: true };

        case 'type':
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
          highlightElement(element, 'TYPE');
          element.focus();
          element.value = command.value || '';
          element.dispatchEvent(new Event('input', { bubbles: true }));
          element.dispatchEvent(new Event('change', { bubbles: true }));
          return { success: true };

        default:
          return { error: `Unhandled action: ${command.action}` };
      }
    } catch (err) {
      return { error: err.message };
    }
  }

  // ===== Element Finder with Self-Healing =====
  function findElement(selector, fallbacks = []) {
    let el = null;
    try { el = document.querySelector(selector); } catch(e) {}
    
    if (!el && fallbacks) {
      for (const fb of fallbacks) {
        try { el = document.querySelector(fb); } catch(e) {}
        if (el) break;
      }
    }
    return el;
  }

  // ===== Visual Highlights =====
  function highlightElement(element, action) {
    element.classList.add('aitestpilot-highlight');
    element.setAttribute('data-aitestpilot-action', action);
    
    setTimeout(() => {
      element.classList.remove('aitestpilot-highlight');
      element.classList.add('aitestpilot-highlight-success');
      setTimeout(() => {
        element.classList.remove('aitestpilot-highlight-success');
        element.removeAttribute('data-aitestpilot-action');
      }, 1500);
    }, 1500);
  }

  function clearAllHighlights() {
    document.querySelectorAll('.aitestpilot-highlight, .aitestpilot-highlight-success, .aitestpilot-highlight-error')
      .forEach(el => {
        el.classList.remove('aitestpilot-highlight', 'aitestpilot-highlight-success', 'aitestpilot-highlight-error');
        el.removeAttribute('data-aitestpilot-action');
      });
    document.querySelectorAll('.aitestpilot-overlay').forEach(el => el.remove());
  }

  console.log('[AI Test Pilot] Content script loaded on', window.location.href);
})();
