// File-backed variant store. One JSON file, read on boot, written on change.
// Good enough for a single-operator visual tool; swap for a DB later if needed.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Store, Variant } from './types.js';

const DATA_FILE = resolve(process.cwd(), 'data/variants.json');

let cache: Store | null = null;

async function load(): Promise<Store> {
  if (cache) return cache;
  try {
    const raw = await readFile(DATA_FILE, 'utf8');
    cache = JSON.parse(raw) as Store;
  } catch {
    cache = {};
  }
  return cache;
}

async function persist(store: Store): Promise<void> {
  await mkdir(dirname(DATA_FILE), { recursive: true });
  await writeFile(DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
}

export async function listVariants(url: string): Promise<Variant[]> {
  const store = await load();
  return store[url] ?? [];
}

export async function createVariant(
  url: string,
  data: Omit<Variant, 'id' | 'createdAt' | 'url'>,
): Promise<Variant> {
  const store = await load();
  const variant: Variant = {
    id: randomUUID(),
    createdAt: Date.now(),
    url,
    ...data,
  };
  (store[url] ??= []).push(variant);
  await persist(store);
  return variant;
}

export async function deleteVariant(url: string, id: string): Promise<boolean> {
  const store = await load();
  const list = store[url];
  if (!list) return false;
  const next = list.filter((v) => v.id !== id);
  if (next.length === list.length) return false;
  store[url] = next;
  await persist(store);
  return true;
}

/** Pick a variant for a user given their traffic weights, or null for control. */
export function pickVariant(variants: Variant[], roll: number): Variant | null {
  let acc = 0;
  for (const v of variants) {
    acc += v.traffic;
    if (roll < acc) return v;
  }
  return null;
}
