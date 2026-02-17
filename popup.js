/**
 * AI Test Pilot - Popup Controller
 * Manages the popup UI: file upload, test execution, results display, settings.
 */

document.addEventListener('DOMContentLoaded', () => {
  // ===== Tab Navigation =====
  const tabs = document.querySelectorAll('.tab');
  const tabContents = document.querySelectorAll('.tab-content');

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      tabContents.forEach(tc => tc.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
    });
  });

  // ===== State =====
  let testCases = [];
  let isRunning = false;

  // ===== DOM References =====
  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('fileInput');
  const browseBtn = document.getElementById('browseBtn');
  const manualSteps = document.getElementById('manualSteps');
  const loadTestsBtn = document.getElementById('loadTestsBtn');
  const testInfo = document.getElementById('testInfo');
  const testCaseList = document.getElementById('testCaseList');
  const runAllBtn = document.getElementById('runAllBtn');
  const stopBtn = document.getElementById('stopBtn');
  const progressContainer = document.getElementById('progressContainer');
  const progressFill = document.getElementById('progressFill');
  const progressText = document.getElementById('progressText');
  const executionLog = document.getElementById('executionLog');
  const resultsContainer = document.getElementById('resultsContainer');
  const providerSelect = document.getElementById('providerSelect');
  const apiKeyInput = document.getElementById('apiKeyInput');
  const apiKeyGroup = document.getElementById('apiKeyGroup');
  const ollamaUrlInput = document.getElementById('ollamaUrlInput');
  const ollamaUrlGroup = document.getElementById('ollamaUrlGroup');
  const modelSelect = document.getElementById('modelSelect');
  const speedSelect = document.getElementById('speedSelect');
  const screenshotToggle = document.getElementById('screenshotToggle');
  const selfHealToggle = document.getElementById('selfHealToggle');
  const saveSettingsBtn = document.getElementById('saveSettingsBtn');

  // ===== Provider/Model UI Definitions =====
  const GEMINI_MODELS = [
    { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash (Recommended)' },
    { value: 'gemini-2.0-flash-lite', label: 'Gemini 2.0 Flash Lite (Faster)' },
    { value: 'gemini-2.5-pro-preview-05-06', label: 'Gemini 2.5 Pro (Most Capable)' }
  ];
  const OLLAMA_MODELS = [
    { value: 'gemma3:4b', label: 'Gemma 3 4B (Recommended for 8GB RAM)' },
    { value: 'gemma3:1b', label: 'Gemma 3 1B (Fastest, lightest)' },
    { value: 'gemma3:12b', label: 'Gemma 3 12B (Needs 16GB+ RAM)' }
  ];

  function updateProviderUI(provider) {
    const isOllama = provider === 'ollama';
    apiKeyGroup.style.display = isOllama ? 'none' : '';
    ollamaUrlGroup.style.display = isOllama ? '' : 'none';

    const models = isOllama ? OLLAMA_MODELS : GEMINI_MODELS;
    modelSelect.innerHTML = models.map(m =>
      `<option value="${m.value}">${m.label}</option>`
    ).join('');
  }

  providerSelect.addEventListener('change', () => {
    updateProviderUI(providerSelect.value);
  });

  // ===== Load Settings =====
  chrome.storage.local.get(['apiKey', 'model', 'speed', 'screenshotOnFail', 'selfHeal', 'provider', 'ollamaUrl'], (data) => {
    const provider = data.provider || 'gemini';
    providerSelect.value = provider;
    updateProviderUI(provider);

    if (data.apiKey) apiKeyInput.value = data.apiKey;
    if (data.ollamaUrl) ollamaUrlInput.value = data.ollamaUrl;
    if (data.model) modelSelect.value = data.model;
    if (data.speed) speedSelect.value = data.speed;
    if (data.screenshotOnFail !== undefined) screenshotToggle.checked = data.screenshotOnFail;
    if (data.selfHeal !== undefined) selfHealToggle.checked = data.selfHeal;
  });

  // ===== File Upload =====
  browseBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });

  dropZone.addEventListener('click', () => fileInput.click());

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });

  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('dragover');
  });

  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) handleFile(fileInput.files[0]);
  });

  function handleFile(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target.result;
      const fileType = TestParser.detectFileType(file.name);
      try {
        testCases = TestParser.parse(content, fileType);
        manualSteps.value = testCases.map((tc, i) => `${i + 1}. ${tc.instruction}`).join('\n');
        displayTestCases();
        addLog('info', `Loaded ${testCases.length} test steps from ${file.name}`);
      } catch (err) {
        addLog('error', `Failed to parse file: ${err.message}`);
      }
    };
    reader.readAsText(file);
  }

  // ===== Load Manual Steps =====
  loadTestsBtn.addEventListener('click', () => {
    const text = manualSteps.value.trim();
    if (!text) {
      addLog('warn', 'No test steps entered');
      return;
    }
    try {
      testCases = TestParser.parseText(text);
      displayTestCases();
      // Switch to Execute tab
      tabs.forEach(t => t.classList.remove('active'));
      tabContents.forEach(tc => tc.classList.remove('active'));
      document.querySelector('[data-tab="execute"]').classList.add('active');
      document.getElementById('tab-execute').classList.add('active');
      addLog('info', `Loaded ${testCases.length} test steps`);
    } catch (err) {
      addLog('error', `Failed to parse steps: ${err.message}`);
    }
  });

  // ===== Display Test Cases =====
  function displayTestCases() {
    if (testCases.length === 0) {
      testInfo.innerHTML = '<p class="no-tests">No test cases loaded. Upload a file first.</p>';
      testCaseList.innerHTML = '';
      runAllBtn.disabled = true;
      return;
    }

    testInfo.innerHTML = `<p><strong>${testCases.length}</strong> test steps loaded and ready to execute.</p>`;
    runAllBtn.disabled = false;

    testCaseList.innerHTML = testCases.map((tc, i) => `
      <div class="test-step pending" id="step-${i}">
        <span class="step-number">${tc.step}</span>
        <span class="step-text" title="${escapeHtml(tc.instruction)}">${escapeHtml(tc.instruction)}</span>
        <span class="step-status">⏳</span>
      </div>
    `).join('');
  }

  // ===== Run Tests =====
  runAllBtn.addEventListener('click', async () => {
    if (testCases.length === 0) return;

    // Check provider settings
    const settings = await getSettings();
    const provider = settings.provider || 'gemini';
    if (provider === 'gemini' && !settings.apiKey) {
      addLog('error', 'Please set your Gemini API key in Settings');
      tabs.forEach(t => t.classList.remove('active'));
      tabContents.forEach(tc => tc.classList.remove('active'));
      document.querySelector('[data-tab="settings"]').classList.add('active');
      document.getElementById('tab-settings').classList.add('active');
      return;
    }

    isRunning = true;
    runAllBtn.disabled = true;
    stopBtn.disabled = false;
    progressContainer.hidden = false;
    executionLog.innerHTML = '';

    addLog('info', '🚀 Starting test execution...');

    // Send test cases to service worker
    chrome.runtime.sendMessage({
      type: 'START_TESTS',
      testCases: testCases,
      settings: settings
    });
  });

  stopBtn.addEventListener('click', () => {
    isRunning = false;
    chrome.runtime.sendMessage({ type: 'STOP_TESTS' });
    addLog('warn', '⏹ Test execution stopped by user');
    runAllBtn.disabled = false;
    stopBtn.disabled = true;
  });

  // ===== Listen for Messages from Service Worker =====
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.type) {
      case 'STEP_START':
        updateStepUI(message.stepIndex, 'running', '🔄');
        addLog('ai', `Step ${message.stepIndex + 1}: ${message.instruction}`);
        updateProgress(message.stepIndex, testCases.length);
        break;

      case 'STEP_SUCCESS':
        updateStepUI(message.stepIndex, 'success', '✅');
        addLog('success', `Step ${message.stepIndex + 1}: Passed`);
        updateProgress(message.stepIndex + 1, testCases.length);
        break;

      case 'STEP_FAILURE':
        updateStepUI(message.stepIndex, 'failed', '❌');
        addLog('error', `Step ${message.stepIndex + 1}: Failed — ${message.error}`);
        updateProgress(message.stepIndex + 1, testCases.length);
        break;

      case 'STEP_LOG':
        addLog(message.level || 'info', message.text);
        break;

      case 'TESTS_COMPLETE':
        isRunning = false;
        runAllBtn.disabled = false;
        stopBtn.disabled = true;
        addLog('info', `✅ Execution complete. ${message.passed}/${message.total} passed.`);
        displayResults(message.results);
        break;

      case 'AI_ACTION':
        addLog('ai', `AI → ${message.action} on "${message.selector}"`);
        break;
    }
  });

  // ===== UI Helpers =====
  function updateStepUI(index, className, statusIcon) {
    const stepEl = document.getElementById(`step-${index}`);
    if (!stepEl) return;
    stepEl.className = `test-step ${className}`;
    stepEl.querySelector('.step-status').textContent = statusIcon;
    // Scroll into view
    stepEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function updateProgress(current, total) {
    const pct = Math.round((current / total) * 100);
    progressFill.style.width = `${pct}%`;
    progressText.textContent = `${current} / ${total} steps completed`;
  }

  function addLog(level, text) {
    const time = new Date().toLocaleTimeString('en-US', { 
      hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' 
    });
    const entry = document.createElement('div');
    entry.className = `log-entry ${level}`;
    entry.innerHTML = `<span class="log-time">${time}</span><span>${escapeHtml(text)}</span>`;
    executionLog.appendChild(entry);
    executionLog.scrollTop = executionLog.scrollHeight;
  }

  function displayResults(results) {
    if (!results || results.length === 0) {
      resultsContainer.innerHTML = '<p class="no-results">No results yet.</p>';
      return;
    }

    const passed = results.filter(r => r.status === 'pass').length;
    const failed = results.filter(r => r.status === 'fail').length;

    let html = `
      <div class="results-summary">
        <div class="summary-stat">
          <div class="stat-value total">${results.length}</div>
          <div class="stat-label">Total</div>
        </div>
        <div class="summary-stat">
          <div class="stat-value passed">${passed}</div>
          <div class="stat-label">Passed</div>
        </div>
        <div class="summary-stat">
          <div class="stat-value failed">${failed}</div>
          <div class="stat-label">Failed</div>
        </div>
      </div>
    `;

    for (const r of results) {
      html += `
        <div class="result-card ${r.status}">
          <div class="result-header">
            <span class="result-title">Step ${r.step}: ${escapeHtml(r.instruction)}</span>
            <span class="result-badge ${r.status}">${r.status}</span>
          </div>
          <div class="result-details">
            ${r.action ? `Action: ${escapeHtml(r.action)}` : ''}
            ${r.error ? `<br>Error: ${escapeHtml(r.error)}` : ''}
            ${r.duration ? `<br>Duration: ${r.duration}ms` : ''}
          </div>
          ${r.screenshot ? `
            <div class="result-screenshot">
              <img src="${r.screenshot}" alt="Screenshot of failure">
            </div>
          ` : ''}
        </div>
      `;
    }

    resultsContainer.innerHTML = html;

    // Show download bar
    document.getElementById('downloadBar').hidden = false;
    // Store results for download
    window._lastResults = results;

    // Switch to results tab
    tabs.forEach(t => t.classList.remove('active'));
    tabContents.forEach(tc => tc.classList.remove('active'));
    document.querySelector('[data-tab="results"]').classList.add('active');
    document.getElementById('tab-results').classList.add('active');
  }

  // ===== Settings =====
  saveSettingsBtn.addEventListener('click', () => {
    const settings = {
      provider: providerSelect.value,
      apiKey: apiKeyInput.value.trim(),
      ollamaUrl: ollamaUrlInput.value.trim() || 'http://localhost:11434',
      model: modelSelect.value,
      speed: speedSelect.value,
      screenshotOnFail: screenshotToggle.checked,
      selfHeal: selfHealToggle.checked
    };
    chrome.storage.local.set(settings, () => {
      saveSettingsBtn.textContent = '✓ Saved!';
      setTimeout(() => { saveSettingsBtn.textContent = 'Save Settings'; }, 2000);
    });
  });

  async function getSettings() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['apiKey', 'model', 'speed', 'screenshotOnFail', 'selfHeal', 'provider', 'ollamaUrl'], resolve);
    });
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // ===== Report Download =====
  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function getTimestamp() {
    const d = new Date();
    return `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}_${String(d.getHours()).padStart(2,'0')}${String(d.getMinutes()).padStart(2,'0')}`;
  }

  document.getElementById('downloadJSON').addEventListener('click', () => {
    const results = window._lastResults;
    if (!results) return;
    const report = {
      generatedAt: new Date().toISOString(),
      summary: {
        total: results.length,
        passed: results.filter(r => r.status === 'pass').length,
        failed: results.filter(r => r.status === 'fail').length
      },
      results: results.map(r => ({ ...r, screenshot: undefined }))
    };
    downloadFile(JSON.stringify(report, null, 2), `test-report_${getTimestamp()}.json`, 'application/json');
  });

  document.getElementById('downloadCSV').addEventListener('click', () => {
    const results = window._lastResults;
    if (!results) return;
    const headers = 'Step,Instruction,Status,Action,Error,Duration (ms)';
    const rows = results.map(r =>
      [r.step, `"${(r.instruction||'').replace(/"/g,'""')}"`, r.status, `"${(r.action||'').replace(/"/g,'""')}"`, `"${(r.error||'').replace(/"/g,'""')}"`, r.duration || ''].join(',')
    );
    downloadFile([headers, ...rows].join('\n'), `test-report_${getTimestamp()}.csv`, 'text/csv');
  });

  document.getElementById('downloadHTML').addEventListener('click', () => {
    const results = window._lastResults;
    if (!results) return;
    const passed = results.filter(r => r.status === 'pass').length;
    const failed = results.filter(r => r.status === 'fail').length;
    const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><title>AI Test Pilot Report</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:800px;margin:40px auto;padding:0 20px;color:#1a1a2e;background:#f8fafc;}
  h1{font-size:24px;} .meta{color:#666;font-size:13px;margin-bottom:24px;}
  .summary{display:flex;gap:16px;margin-bottom:24px;}
  .stat{background:white;border-radius:10px;padding:16px 24px;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,0.08);flex:1;}
  .stat .num{font-size:28px;font-weight:700;} .stat .lbl{font-size:12px;color:#888;margin-top:2px;}
  .num.total{color:#4F46E5;} .num.pass{color:#22C55E;} .num.fail{color:#EF4444;}
  table{width:100%;border-collapse:collapse;background:white;border-radius:10px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,0.08);}
  th{background:#4F46E5;color:white;padding:10px 14px;text-align:left;font-size:13px;}
  td{padding:10px 14px;border-bottom:1px solid #eee;font-size:13px;}
  tr:last-child td{border:none;}
  .badge{padding:3px 10px;border-radius:10px;font-size:11px;font-weight:600;text-transform:uppercase;}
  .badge.pass{background:#DCFCE7;color:#166534;} .badge.fail{background:#FEE2E2;color:#991B1B;}
  .error{color:#EF4444;font-size:12px;margin-top:4px;}
  .screenshot{max-width:100%;margin-top:8px;border-radius:6px;border:1px solid #e5e7eb;}
</style></head><body>
<h1>AI Test Pilot — Test Report</h1>
<p class="meta">Generated: ${new Date().toLocaleString()} | Total: ${results.length} | Passed: ${passed} | Failed: ${failed}</p>
<div class="summary">
  <div class="stat"><div class="num total">${results.length}</div><div class="lbl">Total</div></div>
  <div class="stat"><div class="num pass">${passed}</div><div class="lbl">Passed</div></div>
  <div class="stat"><div class="num fail">${failed}</div><div class="lbl">Failed</div></div>
</div>
<table><thead><tr><th>#</th><th>Instruction</th><th>Status</th><th>Action</th><th>Duration</th></tr></thead><tbody>
${results.map(r => `<tr>
  <td>${r.step}</td>
  <td>${escapeHtml(r.instruction)}${r.error ? `<div class="error">${escapeHtml(r.error)}</div>` : ''}${r.screenshot ? `<img class="screenshot" src="${r.screenshot}">` : ''}</td>
  <td><span class="badge ${r.status}">${r.status}</span></td>
  <td>${escapeHtml(r.action || '-')}</td>
  <td>${r.duration ? r.duration + 'ms' : '-'}</td>
</tr>`).join('\n')}
</tbody></table></body></html>`;
    downloadFile(html, `test-report_${getTimestamp()}.html`, 'text/html');
  });
});
