/**
 * Converts an executable name into a safe shell function suffix.
 *
 * @param {string} executable - Executable name used by the shell.
 * @returns {string} Identifier suitable for a shell function suffix.
 */
export function shellIdentifier(executable: string): string {
  const normalized = executable.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[A-Za-z_]/.test(normalized) ? normalized : `_${normalized}`;
}

/**
 * Quotes a value for POSIX shell snippets.
 *
 * @param {string} value - Literal shell argument.
 * @returns {string} Quoted POSIX shell word.
 */
export function shellQuote(value: string): string {
  return `'${value.replaceAll('\'', `'"'"'`)}'`;
}

/**
 * Quotes a value for fish snippets.
 *
 * @param {string} value - Literal shell argument.
 * @returns {string} Quoted fish word.
 */
export function fishQuote(value: string): string {
  return `'${value.replaceAll('\\', '\\\\').replaceAll('\'', '\\\'')}'`;
}

/**
 * Quotes a value for PowerShell snippets.
 *
 * @param {string} value - Literal shell argument.
 * @returns {string} Quoted PowerShell argument.
 */
export function powerShellQuote(value: string): string {
  return `'${value.replaceAll('\'', '\'\'')}'`;
}
