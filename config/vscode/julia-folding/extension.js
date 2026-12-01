// Folding ranges for Julia files.
//
// The Julia extension's language server reports no folding ranges, so VS Code
// folds Julia by indentation alone. Docstrings sit at the same indentation as
// the code they document and therefore never fold. Once any extension supplies
// folding ranges for a language, VS Code drops its indentation folds for it,
// so this provider returns both: the indentation folds VS Code would compute
// (with #region/#endregion markers) and one fold per """...""" string.
const vscode = require("vscode");

/**
 * Width of a line's leading whitespace, with tabs advancing to the next stop.
 *
 * @param {string} line  Text of one line.
 * @param {number} tabSize  Columns per tab stop.
 * @returns {number} Indentation width, or -1 for a blank line.
 */
function indentOf(line, tabSize) {
  let width = 0;
  for (const ch of line) {
    if (ch === " ") width += 1;
    else if (ch === "\t") width += tabSize - (width % tabSize);
    else return width;
  }
  return -1; // blank line
}

/**
 * Closes every open block indented at least `indent`, turning each block that
 * spans more than its first line into a fold.
 *
 * @param {Array<[number, number, number]>} open  Stack of open blocks, each
 *     [first line, indentation, last non-blank line inside]; popped in place.
 * @param {number} indent  Indentation of the line that ends the blocks.
 * @param {vscode.FoldingRange[]} ranges  Receives the new folds.
 */
function closeBlocks(open, indent, ranges) {
  while (open.length && open[open.length - 1][1] >= indent) {
    const [start, , last] = open.pop();
    if (last > start) ranges.push(new vscode.FoldingRange(start, last));
  }
}

/**
 * Indentation folds as VS Code computes them: a line starts a fold when the
 * lines after it are indented deeper, and the fold ends at the last of those
 * lines, so a closing `end` stays visible. Lines inside a triple-quoted
 * string count as blank, so an indented signature in a docstring starts no
 * fold of its own (VS Code keeps only one fold per start line).
 *
 * @param {string[]} lines  Text of the document, one entry per line.
 * @param {number} tabSize  Columns per tab stop.
 * @param {Set<number>} insideStrings  Lines strictly between the opening and
 *     closing line of a triple-quoted string.
 * @returns {vscode.FoldingRange[]} One fold per indented block.
 */
function indentationRanges(lines, tabSize, insideStrings) {
  const ranges = [];
  const open = [];
  for (let i = 0; i < lines.length; i++) {
    const indent = insideStrings.has(i) ? -1 : indentOf(lines[i], tabSize);
    if (indent < 0) continue;
    closeBlocks(open, indent, ranges);
    for (const block of open) block[2] = i;
    open.push([i, indent, i]);
  }
  closeBlocks(open, -1, ranges);
  return ranges;
}

/**
 * Folds between `#region` and `#endregion` comment lines, which may nest.
 *
 * @param {string[]} lines  Text of the document, one entry per line.
 * @returns {vscode.FoldingRange[]} One fold of kind Region per marker pair.
 */
function regionRanges(lines) {
  const ranges = [];
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*#region\b/.test(lines[i])) starts.push(i);
    else if (/^\s*#endregion\b/.test(lines[i]) && starts.length) {
      ranges.push(new vscode.FoldingRange(starts.pop(), i, vscode.FoldingRangeKind.Region));
    }
  }
  return ranges;
}

/**
 * One fold per multi-line triple-quoted string, which covers docstrings. A
 * line holding an odd number of triple quotes opens or closes a string; a
 * one-line docstring holds two. Comment lines outside strings are skipped.
 * The kind is Comment, so "Fold All Block Comments" folds docstrings too.
 *
 * @param {string[]} lines  Text of the document, one entry per line.
 * @returns {vscode.FoldingRange[]} Folds from the opening to the closing line.
 */
function tripleQuoteRanges(lines) {
  const ranges = [];
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (start < 0 && /^\s*#/.test(lines[i])) continue;
    const quotes = lines[i].split('"""').length - 1;
    if (quotes % 2 === 0) continue;
    if (start < 0) start = i;
    else {
      if (i > start) ranges.push(new vscode.FoldingRange(start, i, vscode.FoldingRangeKind.Comment));
      start = -1;
    }
  }
  return ranges;
}

/**
 * Lines strictly inside the given folds, without their first and last line.
 *
 * @param {vscode.FoldingRange[]} ranges  Folds, here those of strings.
 * @returns {Set<number>} Zero-based line numbers.
 */
function linesInside(ranges) {
  const inside = new Set();
  for (const r of ranges) for (let i = r.start + 1; i < r.end; i++) inside.add(i);
  return inside;
}

/**
 * Registers the folding provider for Julia documents.
 *
 * @param {vscode.ExtensionContext} context  Holds the registration for disposal.
 */
function activate(context) {
  const provider = {
    /**
     * All folds of a Julia document: indentation, regions and strings.
     *
     * @param {vscode.TextDocument} document  The document to fold.
     * @returns {vscode.FoldingRange[]} Folds in no particular order.
     */
    provideFoldingRanges(document) {
      const tabSize = vscode.workspace.getConfiguration("editor", document).get("tabSize", 4);
      const lines = [];
      for (let i = 0; i < document.lineCount; i++) lines.push(document.lineAt(i).text);
      const strings = tripleQuoteRanges(lines);
      return [
        ...indentationRanges(lines, tabSize, linesInside(strings)),
        ...regionRanges(lines),
        ...strings,
      ];
    },
  };
  context.subscriptions.push(
    vscode.languages.registerFoldingRangeProvider({ language: "julia" }, provider)
  );
}

module.exports = { activate, deactivate() {} };
