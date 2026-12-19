import type { PageLoad } from './$types'
import { getItem } from '#lib/api.js'
import { loadMetadata, settle } from '#lib/loading.js'
import type { Item } from '#lib/types.js'

export const load: PageLoad = ({ params }) => {
  return {
    item: settle<Item | null>(getItem(params.itemId), null, 'Failed to load item'),
    metadata: loadMetadata()
  }
}
