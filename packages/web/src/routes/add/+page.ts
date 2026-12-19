import type { PageLoad } from './$types'
import { loadMetadata } from '#lib/loading.js'

export const load: PageLoad = () => {
  return { metadata: loadMetadata() }
}
