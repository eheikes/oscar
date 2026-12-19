import { getLabels, getTypes } from './api.js'
import type { ItemType, Label } from './types.js'

// Page load functions start their requests without waiting for them, and
// return the promises, so the page (and the nav) can render right away.
// The page shows a spinner until the promises settle. To keep that simple,
// these promises never reject: failures become an error message instead.

export interface Metadata {
  types: ItemType[]
  labels: Label[]
}

export interface Loaded<T> {
  value: T
  error: string
}

// The item types and labels. Not having them is non-fatal (the IDs are shown instead).
export async function loadMetadata (): Promise<Metadata> {
  try {
    const [types, labels] = await Promise.all([getTypes(), getLabels()])
    return { types, labels }
  } catch {
    return { types: [], labels: [] }
  }
}

// Turns a request into a promise of its result or its error message.
export async function settle<T> (request: Promise<T>, fallback: T, errorMessage: string): Promise<Loaded<T>> {
  try {
    return { value: await request, error: '' }
  } catch (err) {
    return { value: fallback, error: err instanceof Error ? err.message : errorMessage }
  }
}
