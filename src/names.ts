// Names the person gives to addresses. They stay in this browser: nobody else sees them, and nothing in an order depends on them.
import {useEffect, useState} from 'preact/hooks';
import type {Address} from '@ton/core';
import {read, write} from './saved';

const KEY = 'multisig.names';
export const NAME_MAX = 32;
const listeners = new Set<() => void>();
const all = (): Record<string, string> => {
  const saved = read<unknown>(KEY, {});
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Record<string, string> : {};
};
/** Hidden characters could make two names look the same. */
export const cleanName = (text: string) => [...text.replace(/[\p{C}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, NAME_MAX).join('');

export function nameOf(address: Address): string {
  const all_ = all(), key = address.toRawString();
  return Object.hasOwn(all_, key) && typeof all_[key] === 'string' ? cleanName(all_[key]) : '';
}
export function setName(address: Address, text: string) {
  const {[address.toRawString()]: _, ...rest} = all(), name = cleanName(text);
  write(KEY, name ? {...rest, [address.toRawString()]: name} : rest);
  listeners.forEach(x => x());
}

/** The name, kept current in every place that shows this address and in other tabs. */
export function useName(address: Address | null): string {
  const [, redraw] = useState(0);
  useEffect(() => {
    const news = () => redraw(n => n + 1);
    const other = (e: StorageEvent) => { if (e.key === KEY) news(); };
    listeners.add(news);
    addEventListener('storage', other);
    return () => { listeners.delete(news); removeEventListener('storage', other); };
  }, []);
  return address ? nameOf(address) : '';
}
