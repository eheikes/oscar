import type { PageLoad } from './$types'
import { getItems } from '#lib/api.js'
import { loadMetadata, settle } from '#lib/loading.js'
import type { GetItemsParams } from '#lib/types.js'

export const load: PageLoad = ({ url }) => {
  const selectedType = url.searchParams.get('type') ?? ''
  const selectedLabels = url.searchParams.getAll('label')
  const selectedSearch = url.searchParams.get('search') ?? ''
  const selectedIncludeDeleted = url.searchParams.get('includeDeleted') === 'true'
  const selectedIncludeIncompleteParents = url.searchParams.get('includeIncompleteParents') === 'true'

  const orderByParam = url.searchParams.get('orderBy')
  const selectedOrderBy: NonNullable<GetItemsParams['orderBy']> = orderByParam === 'createdAt' || orderByParam === 'random' ? orderByParam : 'due'

  const orderDirParam = url.searchParams.get('orderDir')
  const selectedOrderDir: NonNullable<GetItemsParams['orderDir']> = orderDirParam === 'desc' ? 'desc' : 'asc'

  const parsedCount = parseInt(url.searchParams.get('count') ?? '25', 10)
  const selectedCount = Number.isNaN(parsedCount) || parsedCount <= 0 ? 25 : parsedCount

  const hasFilters = url.searchParams.toString().length > 0

  const metadata = loadMetadata()
  const items = settle(getItems({
    count: selectedCount,
    orderBy: selectedOrderBy,
    orderDir: selectedOrderDir,
    type: selectedType !== '' ? selectedType : undefined,
    label: selectedLabels.length > 0 ? selectedLabels : undefined,
    search: selectedSearch !== '' ? selectedSearch : undefined,
    includeDeleted: selectedIncludeDeleted
  }), [], 'Failed to load items')

  return {
    items,
    metadata,
    hasFilters,
    selectedType,
    selectedLabels,
    selectedSearch,
    selectedIncludeDeleted,
    selectedIncludeIncompleteParents,
    selectedOrderBy,
    selectedOrderDir,
    selectedCount
  }
}
