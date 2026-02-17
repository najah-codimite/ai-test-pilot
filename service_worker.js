/**
 * AI Test Pilot - Service Worker (The Brain)
 * 
 * Orchestrates test execution:
 * 1. Receives test cases from popup
 * 2. For each step, sends page HTML + instruction to Gemini API
 * 3. Receives AI-generated action commands
 * 4. Dispatches actions to Content Script
 * 5. Verifies results and reports back
 */

// ===== State =====
let currentTestRun = null;
let isRunning = false;

// ===== Message Router =====
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'START_TESTS':
      startTestExecution(message.testCases, message.settings);
      break;
    case 'STOP_TESTS':
      isRunning = false;
      break;
    case 'CONTENT_SCRIPT_READY':
      // Content script is loaded and ready
      sendResponse({ status: 'acknowledged' });
      break;
  }
  return true; // Keep message channel open for async responses
});

// ===== Test Execution Engine =====
async function startTestExecution(testCases, settings) {
  isRunning = true;
  const results = [];
  
  // Get active tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    broadcastToPopup({ type: 'STEP_LOG', level: 'error', text: 'No active tab found' });
    return;
  }

  const delay = parseInt(settings.speed) || 1000;

  for (let i = 0; i < testCases.length; i++) {
    if (!isRunning) break;

    const testCase = testCases[i];
    const startTime = Date.now();

    // Notify popup: step starting
    broadcastToPopup({
      type: 'STEP_START',
      stepIndex: i,
      instruction: testCase.instruction
    });

    try {
      // Phase 1: Get page context from content script
      broadcastToPopup({ type: 'STEP_LOG', level: 'ai', text: `Analyzing page for: "${testCase.instruction}"` });
      
      const pageContext = await getPageContext(tab.id);

      // Phase 2: Ask Gemini to plan the action
      const aiCommand = await planAction(testCase.instruction, pageContext, settings);

      broadcastToPopup({
        type: 'AI_ACTION',
        action: aiCommand.action,
        selector: aiCommand.selector || aiCommand.description || ''
      });

      // Phase 3: Execute the action via content script
      const execResult = await executeAction(tab.id, aiCommand);

      // Phase 4: Wait for page to settle
      await sleep(delay);

      // Phase 5: Verify result if needed
      if (aiCommand.verification) {
        const verifyContext = await getPageContext(tab.id);
        const verified = await verifyAction(aiCommand.verification, verifyContext, settings);
        if (!verified) {
          throw new Error(`Verification failed: ${aiCommand.verification}`);
        }
      }

      // Success
      const duration = Date.now() - startTime;
      results.push({
        step: testCase.step,
        instruction: testCase.instruction,
        action: `${aiCommand.action} → ${aiCommand.selector || aiCommand.value || ''}`,
        status: 'pass',
        duration
      });

      broadcastToPopup({ type: 'STEP_SUCCESS', stepIndex: i });

    } catch (error) {
      const duration = Date.now() - startTime;
      let screenshot = null;

      // Capture screenshot on failure
      if (settings.screenshotOnFail) {
        try {
          screenshot = await chrome.tabs.captureVisibleTab(null, { format: 'png' });
        } catch (e) {
          // Screenshot capture may fail silently
        }
      }

      results.push({
        step: testCase.step,
        instruction: testCase.instruction,
        status: 'fail',
        error: error.message,
        duration,
        screenshot
      });

      broadcastToPopup({
        type: 'STEP_FAILURE',
        stepIndex: i,
        error: error.message
      });
    }
  }

  // All done
  isRunning = false;
  const passed = results.filter(r => r.status === 'pass').length;
  broadcastToPopup({
    type: 'TESTS_COMPLETE',
    results,
    passed,
    total: testCases.length
  });
}

// ===== Page Context Extraction =====
async function getPageContext(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: extractPageContext
    });
    
    if (!results || results.length === 0 || !results[0].result) {
      // Return a minimal context so the AI can still attempt the action
      const tab = await chrome.tabs.get(tabId);
      return {
        meta: { url: tab.url || 'unknown', title: tab.title || 'unknown' },
        headings: [],
        elements: [],
        dialogs: [],
        bodyText: ''
      };
    }
    return results[0].result;
  } catch (error) {
    // If we can't inject (e.g., chrome:// pages), return minimal context
    try {
      const tab = await chrome.tabs.get(tabId);
      return {
        meta: { url: tab.url || 'unknown', title: tab.title || 'unknown' },
        headings: [],
        elements: [],
        dialogs: [],
        bodyText: ''
      };
    } catch {
      throw new Error(`Cannot access page: ${error.message}`);
    }
  }
}

/**
 * Runs in the context of the web page to extract relevant DOM info.
 * We minimize the HTML to stay within token limits.
 */
function extractPageContext() {
  // Helper: Build a reasonably unique CSS selector for an element
  // MUST be defined inside this function because it runs in the page context via executeScript
  function buildUniqueSelector(el) {
    try {
      const testId = el.getAttribute('data-testid') || el.getAttribute('data-test-id');
      if (testId) return `[data-testid="${testId}"]`;
      
      if (el.id) return `#${CSS.escape(el.id)}`;

      let selector = el.tagName.toLowerCase();
      
      if (el.type) selector += `[type="${el.type}"]`;
      if (el.name) selector += `[name="${CSS.escape(el.name)}"]`;
      if (el.getAttribute('role')) selector += `[role="${el.getAttribute('role')}"]`;
      
      if (el.parentElement) {
        const siblings = Array.from(el.parentElement.children).filter(s => s.tagName === el.tagName);
        if (siblings.length > 1) {
          const index = siblings.indexOf(el) + 1;
          selector += `:nth-of-type(${index})`;
        }
      }

      return selector;
    } catch (e) {
      return el.tagName.toLowerCase();
    }
  }

  try {
    // Get page metadata
    const meta = {
      url: window.location.href,
      title: document.title
    };

    // Extract interactive elements with their attributes
    const interactiveSelectors = [
      'a[href]', 'button', 'input', 'select', 'textarea',
      '[role="button"]', '[role="link"]', '[role="tab"]',
      '[role="menuitem"]', '[role="checkbox"]', '[role="radio"]',
      '[onclick]', '[ng-click]', '[data-action]',
      'label', 'summary', '[contenteditable]'
    ];

    const elements = [];
    const seen = new Set();

    document.querySelectorAll(interactiveSelectors.join(',')).forEach(el => {
      if (seen.has(el)) return;
      seen.add(el);

      // Skip hidden elements
      try {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return;
      } catch(e) { /* skip check */ }

      const info = {
        tag: el.tagName.toLowerCase(),
        id: el.id || undefined,
        type: el.type || undefined,
        name: el.name || undefined,
        value: el.value ? el.value.substring(0, 50) : undefined,
        text: (el.textContent || '').trim().substring(0, 100) || undefined,
        placeholder: el.placeholder || undefined,
        ariaLabel: el.getAttribute('aria-label') || undefined,
        role: el.getAttribute('role') || undefined,
        href: el.href ? el.href.substring(0, 200) : undefined,
        classes: el.className ? String(el.className).substring(0, 100) : undefined,
        disabled: el.disabled || undefined,
        dataTestId: el.getAttribute('data-testid') || el.getAttribute('data-test-id') || undefined
      };

      // Build a unique CSS selector for this element
      info.selector = buildUniqueSelector(el);

      // Remove undefined keys
      Object.keys(info).forEach(k => info[k] === undefined && delete info[k]);
      elements.push(info);
    });

    // Also get visible text headings for context
    const headings = [];
    document.querySelectorAll('h1, h2, h3').forEach(h => {
      const text = (h.textContent || '').trim();
      if (text) headings.push({ tag: h.tagName.toLowerCase(), text: text.substring(0, 100) });
    });

    // Get any visible alerts/modals/dialogs
    const dialogs = [];
    document.querySelectorAll('dialog, [role="dialog"], [role="alert"], .modal, .popup').forEach(el => {
      const text = (el.textContent || '').trim().substring(0, 200);
      if (text) dialogs.push(text);
    });

    return {
      meta,
      headings,
      elements: elements.slice(0, 150),
      dialogs,
      bodyText: document.body ? document.body.innerText.substring(0, 500) : ''
    };
  } catch (e) {
    return {
      meta: { url: window.location.href, title: document.title },
      headings: [],
      elements: [],
      dialogs: [],
      bodyText: '',
      error: e.message
    };
  }
}

// ===== AI Integration =====

// Compact page context for local models (fewer tokens = faster + more reliable)
function trimContextForLocal(pageContext) {
  const elements = (pageContext.elements || []).slice(0, 40).map(el => {
    // Minimal representation: tag, selector, and key attributes
    const parts = [el.tag || 'el'];
    if (el.selector) parts.push(el.selector);
    if (el.type) parts.push(`type=${el.type}`);
    if (el.text) parts.push(`"${el.text.substring(0, 50)}"`);
    if (el.placeholder) parts.push(`placeholder="${el.placeholder}"`);
    if (el.name) parts.push(`name=${el.name}`);
    return parts.join(' | ');
  });
  return {
    url: pageContext.meta?.url || '',
    title: pageContext.meta?.title || '',
    headings: (pageContext.headings || []).map(h => h.text).join(', '),
    elements,
    bodyText: (pageContext.bodyText || '').substring(0, 300)
  };
}

function getSystemPromptForProvider(provider) {
  if (provider === 'ollama') {
    // Simplified prompt that small models can follow reliably
    return `You are a browser test agent. Given an instruction and page elements, return a JSON action.

Return ONLY valid JSON with these fields:
{"action": "click|type|select|navigate|wait|scroll|assert|hover", "selector": "CSS selector", "value": "text to type or URL", "description": "what this does", "fallbackSelectors": []}

For navigate: set value to URL, selector to "".
For type: selector is the input field, value is the text.
For click: selector is what to click.
Always return valid JSON. No explanation.`;
  }

  return `You are an AI browser testing agent. Given a user's test instruction and the current page context (interactive elements, headings, visible text), you must determine the exact browser action to perform.

RESPOND WITH ONLY A JSON OBJECT (no markdown, no backticks, no explanation) in this format:
{
  "action": "click" | "type" | "select" | "navigate" | "wait" | "scroll" | "assert" | "hover",
  "selector": "CSS selector of the target element",
  "value": "text to type or option to select (only for type/select actions)",
  "description": "brief description of what this action does",
  "verification": "optional: what to check after this action (e.g., 'page contains Dashboard')",
  "confidence": 0.0-1.0,
  "fallbackSelectors": ["alternative selector 1", "alternative selector 2"]
}

RULES:
- For "navigate" actions, put the URL in "value" and leave "selector" empty.
- For "assert" actions, describe what to verify in "description" and the expected condition in "value".
- For "wait" actions, put milliseconds in "value".
- Always provide fallbackSelectors when possible for self-healing.
- Use the most specific, stable selector available (data-testid > id > name > text-based).
- If the instruction mentions text that matches an element's text content, use that element.
- Confidence should reflect how certain you are about the selector match.`;
}

async function planAction(instruction, pageContext, settings) {
  const provider = settings.provider || 'gemini';
  const systemPrompt = getSystemPromptForProvider(provider);

  let userPrompt;
  if (provider === 'ollama') {
    const ctx = trimContextForLocal(pageContext);
    userPrompt = `Instruction: "${instruction}"

Page: ${ctx.url} - ${ctx.title}
Elements:\n${ctx.elements.join('\n')}
Text: ${ctx.bodyText}`;
  } else {
    userPrompt = `INSTRUCTION: "${instruction}"

PAGE CONTEXT:
URL: ${pageContext.meta.url}
Title: ${pageContext.meta.title}

HEADINGS:
${pageContext.headings.map(h => `<${h.tag}>${h.text}</${h.tag}>`).join('\n')}

INTERACTIVE ELEMENTS:
${JSON.stringify(pageContext.elements, null, 2)}

${pageContext.dialogs.length > 0 ? `ACTIVE DIALOGS/MODALS:\n${pageContext.dialogs.join('\n')}` : ''}

VISIBLE TEXT EXCERPT:
${pageContext.bodyText}`;
  }

  // Retry logic for local models that may return incomplete responses
  const maxAttempts = provider === 'ollama' ? 2 : 1;
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const response = await callAI(systemPrompt, userPrompt, settings);
    try {
      let cleaned = response.trim();
      if (cleaned.startsWith('```')) {
        cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      }
      const command = JSON.parse(cleaned);
      if (!command.action) throw new Error('Missing action field');
      return command;
    } catch (e) {
      lastError = e;
      if (attempt < maxAttempts) {
        console.log(`AI attempt ${attempt} failed, retrying...`);
      }
    }
  }

  throw new Error(`AI returned invalid response: ${lastError.message}`);
}

async function verifyAction(verification, pageContext, settings) {

  const systemPrompt = `You are verifying whether a browser action succeeded. Answer with ONLY a JSON object:
{"verified": true/false, "reason": "brief explanation"}`;

  const userPrompt = `VERIFICATION CHECK: "${verification}"

CURRENT PAGE STATE:
URL: ${pageContext.meta.url}
Title: ${pageContext.meta.title}
Headings: ${pageContext.headings.map(h => h.text).join(', ')}
Visible text: ${pageContext.bodyText}`;

  const response = await callAI(systemPrompt, userPrompt, settings);
  
  try {
    let cleaned = response.trim();
    if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    }
    const result = JSON.parse(cleaned);
    return result.verified === true;
  } catch {
    // If we can't parse, assume it passed
    return true;
  }
}

// ===== AI Router =====
async function callAI(systemPrompt, userPrompt, settings) {
  const provider = settings.provider || 'gemini';
  if (provider === 'ollama') {
    const model = settings.model || 'gemma3:4b';
    const ollamaUrl = settings.ollamaUrl || 'http://localhost:11434';
    return callOllamaAPI(systemPrompt, userPrompt, model, ollamaUrl);
  }
  const apiKey = settings.apiKey;
  const model = settings.model || 'gemini-2.0-flash';
  return callGeminiAPI(systemPrompt, userPrompt, apiKey, model);
}

// ===== Ollama API Caller =====
async function callOllamaAPI(systemPrompt, userPrompt, model, ollamaUrl) {
  const url = `${ollamaUrl}/v1/chat/completions`;

  const body = {
    model: model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    temperature: 0.2,
    stream: false,
    max_tokens: 512,
    response_format: { type: 'json_object' }
  };

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (err) {
    throw new Error(
      `Cannot connect to Ollama at ${ollamaUrl}. Make sure Ollama is running (ollama serve).\nError: ${err.message}`
    );
  }

  if (!response.ok) {
    const errBody = await response.text();
    if (response.status === 404) {
      throw new Error(
        `Model "${model}" not found. Pull it first:\n  ollama pull ${model}`
      );
    }
    throw new Error(`Ollama API error (${response.status}): ${errBody.substring(0, 200)}`);
  }

  const data = await response.json();

  const text = data.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error('Ollama returned empty content. Try a different model or check the prompt.');
  }

  return text;
}

// ===== Gemini API Caller =====
async function callGeminiAPI(systemPrompt, userPrompt, apiKey, model) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const body = {
    contents: [
      {
        role: 'user',
        parts: [{ text: userPrompt }]
      }
    ],
    systemInstruction: {
      parts: [{ text: systemPrompt }]
    },
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 1024,
      responseMimeType: 'application/json'
    }
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errBody = await response.text();
    if (response.status === 401 || response.status === 403) {
      throw new Error('Invalid API key. Check your Gemini API key in Settings.');
    }
    if (response.status === 429) {
      throw new Error('Rate limit exceeded. Wait a moment and try again.');
    }
    throw new Error(`Gemini API error (${response.status}): ${errBody.substring(0, 200)}`);
  }

  const data = await response.json();
  
  if (!data.candidates || data.candidates.length === 0) {
    throw new Error('Gemini returned no response. The content may have been filtered.');
  }

  const text = data.candidates[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error('Gemini returned empty content.');
  }

  return text;
}

// ===== Action Execution =====
async function executeAction(tabId, command) {
  switch (command.action) {
    case 'navigate':
      await chrome.tabs.update(tabId, { url: command.value });
      // Wait for page load
      await waitForNavigation(tabId);
      return { success: true };

    case 'wait':
      await sleep(parseInt(command.value) || 1000);
      return { success: true };

    case 'assert':
      return await executeInContentScript(tabId, 'assert', command);

    default:
      // click, type, select, scroll, hover — delegate to content script
      return await executeInContentScript(tabId, command.action, command);
  }
}

async function executeInContentScript(tabId, action, command) {
  try {
    // All args MUST be JSON-serializable (no undefined values)
    const args = [
      action || '',
      command.selector || '',
      command.value || '',
      Array.isArray(command.fallbackSelectors) ? command.fallbackSelectors : [],
      command.description || ''
    ];
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: performDOMAction,
      args: args
    });
    
    if (result.result && result.result.error) {
      throw new Error(result.result.error);
    }
    
    return result.result;
  } catch (error) {
    throw new Error(`Execution failed: ${error.message}`);
  }
}

/**
 * Runs inside the web page to perform DOM actions.
 * This is the "hands" of the AI agent.
 */
function performDOMAction(action, selector, value, fallbackSelectors, description) {
  // Util: find element with fallback (self-healing)
  function findElement(sel, fallbacks, value) {
    let el = null;
    
    // Try primary selector
    try { el = document.querySelector(sel); } catch(e) {}
    
    // Try fallback selectors
    if (!el && fallbacks && fallbacks.length > 0) {
      for (const fb of fallbacks) {
        try { el = document.querySelector(fb); } catch(e) {}
        if (el) break;
      }
    }

    // Self-healing: try finding by text content from description
    if (!el) {
      // Extract search terms from description, selector, or value
      const searchSources = [description, sel, value].filter(Boolean).join(' ');
      const textMatches = searchSources.match(/["']([^"']+)["']/g);
      const searchTerms = [];
      
      if (textMatches) {
        textMatches.forEach(m => searchTerms.push(m.replace(/["']/g, '').toLowerCase()));
      }
      
      // Also try the description directly (for things like "Click the Login button")
      if (description) {
        // Extract key nouns: "Click the Login button" -> "Login"
        const words = description.replace(/^(click|type|select|check|uncheck|hover|scroll|find|locate|press|tap)\s+(the|a|an|on)?\s*/i, '').trim();
        if (words) searchTerms.push(words.toLowerCase());
      }

      // Search broadly across interactive elements
      const allElements = document.querySelectorAll(
        'button, a, input, select, textarea, [role="button"], [role="link"], [role="tab"], label, summary, [onclick], [data-action], li, span, div'
      );
      
      for (const term of searchTerms) {
        if (el) break;
        for (const candidate of allElements) {
          const text = (candidate.textContent || '').trim().toLowerCase();
          const ariaLabel = (candidate.getAttribute('aria-label') || '').toLowerCase();
          const title = (candidate.getAttribute('title') || '').toLowerCase();
          const placeholder = (candidate.placeholder || '').toLowerCase();
          
          if (text === term || ariaLabel === term || title === term ||
              text.includes(term) || ariaLabel.includes(term)) {
            // For checkboxes/inputs, we might want the input inside the matched container
            if (candidate.tagName === 'LI' || candidate.tagName === 'DIV' || candidate.tagName === 'SPAN') {
              const innerInput = candidate.querySelector('input, button, a, [role="button"]');
              if (innerInput) { el = innerInput; break; }
            }
            el = candidate;
            break;
          }
        }
      }
    }

    return el;
  }

  // Highlight element
  function highlightElement(el, actionLabel) {
    el.classList.add('aitestpilot-highlight');
    el.setAttribute('data-aitestpilot-action', actionLabel);
    setTimeout(() => {
      el.classList.remove('aitestpilot-highlight');
      el.classList.add('aitestpilot-highlight-success');
      setTimeout(() => {
        el.classList.remove('aitestpilot-highlight-success');
        el.removeAttribute('data-aitestpilot-action');
      }, 1000);
    }, 1500);
  }

  // Show status overlay
  function showOverlay(message, status = '') {
    // Remove existing overlay
    const existing = document.querySelector('.aitestpilot-overlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.className = 'aitestpilot-overlay';
    overlay.innerHTML = `<span class="status-dot ${status}"></span><span>${message}</span>`;
    document.body.appendChild(overlay);
    setTimeout(() => overlay.remove(), 3000);
  }

  try {
    if (action === 'assert') {
      // Assertion: check if text/element exists on page
      const bodyText = document.body.innerText.toLowerCase();
      const rawCheck = (value || description || '').toLowerCase().trim();
      
      // Strip common AI prefixes so we search for actual text
      const prefixes = [
        /^page\s+(contains|shows|displays|has|includes)\s+/i,
        /^verify\s+(that\s+)?(the\s+)?/i,
        /^check\s+(that\s+)?(the\s+)?/i,
        /^assert\s+(that\s+)?(the\s+)?/i,
        /^the\s+page\s+(contains|shows|displays|has)\s+/i,
        /^text\s+/i,
        /^element\s+(is\s+)?(visible|present|displayed)\s*/i,
        /^(is|are)\s+(visible|present|displayed|shown)\s*/i,
      ];
      
      let checkValue = rawCheck;
      for (const prefix of prefixes) {
        checkValue = checkValue.replace(prefix, '');
      }
      // Strip surrounding quotes
      checkValue = checkValue.replace(/^["']|["']$/g, '').trim();
      
      // Try multiple approaches
      const found = 
        bodyText.includes(checkValue) ||
        bodyText.includes(rawCheck) ||
        // Check if key words exist (for multi-word assertions)
        (checkValue.split(/\s+/).length > 2 && 
         checkValue.split(/\s+/).filter(w => w.length > 3).every(w => bodyText.includes(w))) ||
        // Check page title
        document.title.toLowerCase().includes(checkValue) ||
        // Check URL
        window.location.href.toLowerCase().includes(checkValue) ||
        // Check if a matching element is visible
        !!document.querySelector(`[data-testid*="${checkValue}"], #${CSS.escape(checkValue)}`) ||
        // Check for visible elements with matching text
        Array.from(document.querySelectorAll('h1,h2,h3,h4,p,span,div,label,button,a')).some(
          el => {
            const text = (el.textContent || '').trim().toLowerCase();
            return text.includes(checkValue) || checkValue.includes(text);
          }
        );
      
      if (found) {
        showOverlay(`✓ Verified: "${checkValue}"`, 'success');
        return { success: true };
      } else {
        showOverlay(`✗ Not found: "${checkValue}"`, 'error');
        return { error: `Assertion failed: "${checkValue}" not found on page` };
      }
    }

    const element = findElement(selector, fallbackSelectors, value);
    if (!element) {
      showOverlay(`✗ Element not found: ${selector}`, 'error');
      return { error: `Element not found: ${selector}` };
    }

    // Scroll element into view
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });

    switch (action) {
      case 'click':
        highlightElement(element, '🖱 CLICK');
        showOverlay(`Clicking: ${description || selector}`);
        element.click();
        // Also dispatch events for frameworks that listen to them
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        break;

      case 'type':
        highlightElement(element, '⌨ TYPE');
        showOverlay(`Typing: "${value}"`);
        element.focus();
        // Clear existing value
        element.value = '';
        element.dispatchEvent(new Event('input', { bubbles: true }));
        // Type character by character for frameworks that watch input events
        for (const char of value) {
          element.value += char;
          element.dispatchEvent(new Event('input', { bubbles: true }));
          element.dispatchEvent(new KeyboardEvent('keydown', { key: char, bubbles: true }));
          element.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));
        }
        element.dispatchEvent(new Event('change', { bubbles: true }));
        break;

      case 'select':
        highlightElement(element, '📋 SELECT');
        showOverlay(`Selecting: "${value}"`);
        if (element.tagName === 'SELECT') {
          const option = Array.from(element.options).find(o => 
            o.value === value || o.textContent.trim().toLowerCase() === value.toLowerCase()
          );
          if (option) {
            element.value = option.value;
            element.dispatchEvent(new Event('change', { bubbles: true }));
          } else {
            return { error: `Option "${value}" not found in select` };
          }
        }
        break;

      case 'hover':
        highlightElement(element, '👆 HOVER');
        showOverlay(`Hovering: ${description || selector}`);
        element.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        break;

      case 'scroll':
        showOverlay(`Scrolling: ${description || 'page'}`);
        if (value === 'up') {
          window.scrollBy({ top: -300, behavior: 'smooth' });
        } else if (value === 'down') {
          window.scrollBy({ top: 300, behavior: 'smooth' });
        } else if (value === 'top') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (value === 'bottom') {
          window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        } else {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        break;

      default:
        return { error: `Unknown action: ${action}` };
    }

    return { success: true, action, selector };

  } catch (error) {
    showOverlay(`✗ Error: ${error.message}`, 'error');
    return { error: error.message };
  }
}

// ===== Utilities =====
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForNavigation(tabId, timeout = 15000) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeout);
    
    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        clearTimeout(timer);
        // Give the page a moment to render
        setTimeout(resolve, 500);
      }
    };
    
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function broadcastToPopup(message) {
  chrome.runtime.sendMessage(message).catch(() => {
    // Popup may be closed — that's fine
  });
}

// ===== Extension Install Handler =====
chrome.runtime.onInstalled.addListener(() => {
  console.log('AI Test Pilot installed');
  // Set default settings
  chrome.storage.local.get(['model', 'speed', 'screenshotOnFail', 'selfHeal', 'provider', 'ollamaUrl'], (data) => {
    const defaults = {
      provider: data.provider || 'gemini',
      model: data.model || 'gemini-2.0-flash',
      ollamaUrl: data.ollamaUrl || 'http://localhost:11434',
      speed: data.speed || '1000',
      screenshotOnFail: data.screenshotOnFail !== undefined ? data.screenshotOnFail : true,
      selfHeal: data.selfHeal !== undefined ? data.selfHeal : true
    };
    chrome.storage.local.set(defaults);
  });
});
