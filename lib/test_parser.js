/**
 * AI Test Pilot - Test Case Parser
 * Parses CSV, JSON, and plain text test files into a uniform format.
 */

const TestParser = {
  /**
   * Parse file content based on type
   * @param {string} content - Raw file content
   * @param {string} fileType - File extension (csv, json, txt)
   * @returns {Array<{step: number, instruction: string}>}
   */
  parse(content, fileType) {
    switch (fileType.toLowerCase()) {
      case 'json': return this.parseJSON(content);
      case 'csv': return this.parseCSV(content);
      case 'txt':
      default: return this.parseText(content);
    }
  },

  /**
   * Parse JSON test cases
   * Supports formats:
   *   - Array of strings: ["Click login", "Type username"]
   *   - Array of objects: [{"step": "Click login"}, ...]
   *   - Object with "steps" key: {"steps": [...]}
   */
  parseJSON(content) {
    try {
      const data = JSON.parse(content);
      let steps = [];

      if (Array.isArray(data)) {
        steps = data;
      } else if (data.steps && Array.isArray(data.steps)) {
        steps = data.steps;
      } else if (data.testCases && Array.isArray(data.testCases)) {
        // Flatten all test cases
        steps = data.testCases.flatMap(tc => {
          if (typeof tc === 'string') return tc;
          if (tc.steps) return tc.steps;
          if (tc.instruction) return tc.instruction;
          if (tc.step) return tc.step;
          return String(tc);
        });
      } else {
        throw new Error('Unrecognized JSON format');
      }

      return steps.map((s, i) => ({
        step: i + 1,
        instruction: typeof s === 'string' ? s.trim() : (s.instruction || s.step || s.action || String(s)).trim()
      })).filter(s => s.instruction.length > 0);
    } catch (e) {
      throw new Error(`Invalid JSON: ${e.message}`);
    }
  },

  /**
   * Parse CSV test cases
   * Expected columns: step (optional), instruction/action/description
   */
  parseCSV(content) {
    const lines = content.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length === 0) throw new Error('Empty CSV file');

    // Detect header
    const firstLine = lines[0].toLowerCase();
    const hasHeader = firstLine.includes('step') || firstLine.includes('instruction') || 
                      firstLine.includes('action') || firstLine.includes('description');
    
    const dataLines = hasHeader ? lines.slice(1) : lines;
    const steps = [];

    for (const line of dataLines) {
      // Simple CSV parse (handles quoted fields)
      const fields = this._parseCSVLine(line);
      if (fields.length === 0) continue;

      // If single column, treat as instruction
      // If multiple columns, take the last non-empty one as instruction
      let instruction = '';
      if (fields.length === 1) {
        instruction = fields[0];
      } else {
        // Try to find the instruction column (usually 2nd or last)
        instruction = fields.slice(1).find(f => f.trim().length > 0) || fields[0];
      }

      instruction = instruction.trim();
      if (instruction.length > 0) {
        steps.push({
          step: steps.length + 1,
          instruction
        });
      }
    }

    return steps;
  },

  /**
   * Parse plain text test cases (one step per line)
   * Strips leading numbers, bullets, dashes
   */
  parseText(content) {
    const lines = content.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    const steps = [];

    for (const line of lines) {
      // Skip comment lines
      if (line.startsWith('#') || line.startsWith('//')) continue;

      // Strip leading numbering: "1.", "1)", "Step 1:", "- ", "* "
      let instruction = line
        .replace(/^(\d+[\.\)]\s*)/i, '')
        .replace(/^(step\s*\d+[:\.\)]\s*)/i, '')
        .replace(/^[-*•]\s*/, '')
        .trim();

      if (instruction.length > 0) {
        steps.push({
          step: steps.length + 1,
          instruction
        });
      }
    }

    return steps;
  },

  /**
   * Simple CSV line parser that handles quoted fields
   */
  _parseCSVLine(line) {
    const fields = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        fields.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    fields.push(current.trim());
    return fields;
  },

  /**
   * Detect file type from filename
   */
  detectFileType(filename) {
    const ext = filename.split('.').pop().toLowerCase();
    if (['json'].includes(ext)) return 'json';
    if (['csv'].includes(ext)) return 'csv';
    return 'txt';
  }
};

// Export for use in popup
if (typeof module !== 'undefined') {
  module.exports = TestParser;
}
