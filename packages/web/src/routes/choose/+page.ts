import type { PageLoad } from './$types'
import { getNextItems } from '#lib/api.js'
import { loadMetadata, settle } from '#lib/loading.js'

export const load: PageLoad = ({ url }) => {
  const selectedType = url.searchParams.get('type') ?? ''
  const parsedCount = parseInt(url.searchParams.get('count') ?? '1', 10)
  const selectedCount = Number.isNaN(parsedCount) || parsedCount <= 0 ? 1 : parsedCount
  const selectedLabels = url.searchParams.getAll('label')

  const metadata = loadMetadata()

  // Nothing to fetch until a type is chosen.
  const results = selectedType !== ''
    ? settle(getNextItems({
      type: selectedType,
      count: selectedCount,
      // For getNextItems, the API expects a single label, so we pass the first one if multiple selected
      label: selectedLabels.length > 0 ? selectedLabels[0] : undefined
    }), [], 'Failed to fetch items')
    : null

  return { metadata, results, selectedType, selectedCount, selectedLabels }
}
