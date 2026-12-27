/** Amounts are bigints in the smallest unit. Both "1.5" and "1,5" are accepted. */
export function parseUnits(text: string, decimals: number): bigint | null {
  const clean = text.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  const match = /^(\d+)(?:\.(\d*))?$/.exec(clean);
  if (!match || (match[2] ?? '').length > decimals) return null;
  return BigInt(match[1] + (match[2] ?? '').padEnd(decimals, '0'));
}

export function formatUnits(value: bigint, decimals: number, maxDigits = decimals): string {
  const sign = value < 0n ? '-' : '';
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const part = digits.slice(digits.length - decimals).slice(0, maxDigits).replace(/0+$/, '');
  return sign + whole.replace(/\B(?=(\d{3})+$)/g, '\u202f') + (part ? '.' + part : '');
}

export const ton = (value: bigint, maxDigits = 9) => formatUnits(value, 9, maxDigits);
