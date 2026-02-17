# AI Test Pilot — Documentation

## What It Is

AI Test Pilot is a zero-code Chrome extension that lets you write test steps in plain English and have an AI (Gemini) execute them automatically in your browser. No Selenium, no Playwright, no code.

---

## Capabilities

### Test Case Input
- **CSV files** — Upload structured test steps with columns for step number and instruction
- **JSON files** — Supports arrays of strings, arrays of objects, or nested `steps`/`testCases` keys
- **Plain text** — Paste or type steps directly, one per line (auto-strips numbering, bullets, dashes)
- **Drag & drop** — Drop files directly onto the upload zone

### Supported Actions
The AI can translate your instructions into these browser actions:

| Action | Description | Example Instruction |
|--------|-------------|-------------------|
| **click** | Click any element (button, link, checkbox, etc.) | "Click the Login button" |
| **type** | Type text into input fields, textareas | "Type 'admin' in the username field" |
| **select** | Choose an option from a dropdown | "Select 'High' from the priority dropdown" |
| **navigate** | Go to a URL | "Navigate to https://example.com" |
| **assert** | Verify text or elements exist on the page | "Verify the Dashboard page loads" |
| **hover** | Hover over an element | "Hover over the menu item" |
| **scroll** | Scroll up, down, to top, bottom, or to an element | "Scroll down on the page" |
| **wait** | Pause execution for a specified time | "Wait 2 seconds" |

### Self-Healing Selectors
- If the primary CSS selector fails, the AI provides **fallback selectors** that are tried automatically
- If all selectors fail, the extension does a **text-based search** across the page to find the element by its visible text, aria-label, or title
- For container elements (like list items), it drills into child interactive elements

### Live Visual Feedback
- **Blue highlight** on elements being interacted with, with a label showing the action (CLICK, TYPE, etc.)
- **Green highlight** on success
- **Red highlight** on failure
- **Floating overlay** in the bottom-right corner showing current action status

### Reporting
- **Results dashboard** with pass/fail summary, per-step details, error messages, and duration
- **Screenshot capture** on failure (captures the visible tab)
- **Download reports** in three formats:
  - **HTML** — Standalone styled report with embedded screenshots, viewable in any browser
  - **JSON** — Machine-readable structured data
  - **CSV** — Spreadsheet-compatible format

### Settings
- Configurable **AI model** (Gemini 2.0 Flash, Flash Lite, 2.5 Pro)
- Adjustable **execution speed** (500ms, 1s, 2s delay between steps)
- Toggle **screenshot capture** on/off
- Toggle **self-healing selectors** on/off

---

## Limitations

### Cannot Do

| Limitation | Reason |
|-----------|--------|
| **CAPTCHAs / reCAPTCHA** | AI cannot solve visual or interactive CAPTCHAs. Mark these as out of scope in your tests. |
| **Two-Factor Authentication (2FA)** | Cannot receive or enter SMS/TOTP codes |
| **File upload dialogs** | Cannot interact with the native OS file picker (`<input type="file">` click opens a system dialog the extension can't control) |
| **Browser-native dialogs** | `alert()`, `confirm()`, `prompt()` — these block the page and the content script can't interact with them |
| **Cross-origin iframes** | Chrome extensions cannot inject scripts into iframes from a different domain without explicit host permissions for that domain |
| **Chrome internal pages** | Cannot run on `chrome://`, `chrome-extension://`, `edge://`, `about:` pages |
| **PDF viewers** | Cannot interact with content inside Chrome's built-in PDF viewer |
| **Canvas / WebGL content** | Cannot click on elements rendered inside `<canvas>` — there are no DOM elements to select |
| **Shadow DOM (closed)** | Cannot access elements inside closed shadow roots |
| **Drag and drop** | Cannot simulate native drag-and-drop interactions |
| **Right-click / context menus** | Cannot open or interact with browser context menus |
| **Multiple tabs/windows** | Tests run on the single active tab; cannot orchestrate actions across multiple tabs or popup windows |
| **Download verification** | Cannot verify that a file was downloaded or inspect its contents |
| **Clipboard operations** | Cannot read from or write to the clipboard |
| **Browser back/forward** | Can navigate to URLs but cannot simulate browser back/forward button clicks |

### Known Constraints

| Constraint | Details |
|-----------|---------|
| **AI accuracy ~85-95%** | The AI may occasionally pick the wrong element, especially on complex pages with many similar elements. Self-healing mitigates this but doesn't guarantee 100% accuracy. |
| **Token limits** | Page context is truncated (max 150 interactive elements, 500 chars of body text) to stay within API limits. Very large pages may lose context. |
| **Speed** | Each step requires an API call to Gemini (~1-3 seconds per step). Not suitable for performance testing or running thousands of steps. |
| **API rate limits** | Gemini free tier has low requests-per-minute. Paid API key recommended for serious use. |
| **Cost** | Each step costs API tokens. Gemini 2.0 Flash is cheap (~$0.001/step) but costs add up at scale. |
| **Single-page apps (SPA)** | Navigation within SPAs (React, Vue, Angular) works, but the extension re-scrapes the DOM after each action. Rapidly changing UIs may cause timing issues. |
| **Dynamic content** | Elements loaded after AJAX calls may not be present when the AI analyzes the page. Use "wait" steps if needed. |
| **No test data persistence** | Test cases and results are not saved between sessions (stored only in popup memory). Closing the popup loses results. |
| **Assertion intelligence** | Assertions check for text presence on the page. They cannot verify visual appearance, CSS properties, element positioning, or computed styles. |
| **Determinism** | AI responses may vary between runs. The same test case might produce slightly different selectors each time, though the outcome should be the same. |
| **Privacy** | Page HTML excerpts are sent to Google's Gemini API for processing. Do not use on pages containing sensitive data (passwords, PII, financial info) unless you trust the API provider. |

### Framework-Specific Notes

| Framework | Compatibility |
|-----------|--------------|
| **Static HTML** | Fully compatible |
| **React** | Works well; dispatches synthetic events for compatibility |
| **Vue** | Works well; input events trigger Vue's reactivity |
| **Angular** | Works; may need slower execution speed for change detection |
| **Svelte** | Works well |
| **jQuery** | Fully compatible |
| **Web Components (open shadow DOM)** | Partially supported — can access elements in open shadow roots |
| **Web Components (closed shadow DOM)** | Not supported |

---

## Best Practices

1. **Be specific** — "Click the blue Submit button at the bottom of the form" works better than "Click submit"
2. **Use data-testid** — If you control the app, add `data-testid` attributes. The AI prioritizes these.
3. **Add wait steps** — After navigation or AJAX calls, add "Wait 2 seconds" before the next action
4. **Keep steps atomic** — One action per step. Don't combine "Navigate to page and click login"
5. **Start simple** — Test with 3-5 steps first before writing 25-step test suites
6. **Use assertions** — Add "Verify..." steps after important actions to catch failures early
7. **Set execution speed to Slow** — For complex SPAs, use 2s delay to let the UI settle

---

## Requirements

- **Chrome** 110+ (Manifest V3 support)
- **Gemini API key** — Free tier available at [aistudio.google.com/apikey](https://aistudio.google.com/apikey)
- **Internet connection** — Required for Gemini API calls
